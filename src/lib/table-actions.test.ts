import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/*
 * A table whose last column holds each row's actions passes `actions`, so the
 * kit pins that column to the end edge and a phone that scrolls the table
 * sideways keeps the controls in view. Without it the column scrolls off with
 * the data. The last heading names the column, visibly or for a screen reader
 * alone, and this reads every table whose last heading is one of those names.
 */

const ACTION_HEADINGS = /^(Actions|Row actions|Rule controls|Revoke|Export now|Retry)$/;

/**
 * Tables left unpinned, each for a reason its file states: a column so wide
 * that pinning it leaves a phone too little of the box for the data.
 */
const UNPINNED = new Set(['src/routes/(admin)/admin/webhooks/+page.svelte']);

type Token = { kind: 'open' | 'close' | 'self' | 'block' | 'expr' | 'text'; text: string; name: string };

/** Markup as tags, blocks, expressions and text, with comments dropped. Braces nest, so an arrow in an attribute stays in its tag. */
function tokenize(src: string): Token[] {
	const out: Token[] = [];
	let i = 0;
	while (i < src.length) {
		if (src.startsWith('<!--', i)) {
			i = src.indexOf('-->', i) + 3;
			continue;
		}
		if (src[i] === '<' && /[A-Za-z/]/.test(src[i + 1] ?? '')) {
			let j = i + 1;
			let depth = 0;
			while (j < src.length && !(src[j] === '>' && depth === 0)) {
				if (src[j] === '{') depth++;
				else if (src[j] === '}') depth--;
				j++;
			}
			const text = src.slice(i, j + 1);
			const kind = text.startsWith('</') ? 'close' : text.endsWith('/>') ? 'self' : 'open';
			out.push({ kind, text, name: text.match(/^<\/?([\w:.-]+)/)?.[1] ?? '' });
			i = j + 1;
			continue;
		}
		if (src[i] === '{') {
			let j = i + 1;
			let depth = 1;
			while (j < src.length && depth > 0) {
				if (src[j] === '{') depth++;
				else if (src[j] === '}') depth--;
				j++;
			}
			const text = src.slice(i, j);
			out.push({ kind: /^\{[#:/]/.test(text) ? 'block' : 'expr', text, name: '' });
			i = j;
			continue;
		}
		let j = i + 1;
		while (j < src.length && src[j] !== '<' && src[j] !== '{') j++;
		if (src.slice(i, j).trim()) out.push({ kind: 'text', text: src.slice(i, j), name: '' });
		i = j;
	}
	return out;
}

/** The condition of the `{#if}` that opens right before a cell, or null when the cell is drawn on every branch. */
function wrapCondition(row: Token[], cell: number): string | null {
	for (let i = cell - 1; i >= 0; i--) {
		const t = row[i];
		if (t.kind === 'close' && (t.name === 'td' || t.name === 'th')) return null;
		if (t.kind === 'block') return t.text.match(/^\{#if\s+([\s\S]*)\}$/)?.[1].trim() ?? null;
	}
	return null;
}

/**
 * The conditions every control in a cell sits under, joined with `||`, when
 * nothing in the cell is drawn outside an `{#if}` that has no `{:else}` and
 * no two of those blocks are a condition and its negation.
 */
function contentCondition(cell: Token[]): string | null {
	const inner = cell.filter((t) => t.kind !== 'open' && t.kind !== 'close' && !/^\{@(const|debug)\b/.test(t.text));
	const conditions: string[] = [];
	let depth = 0;
	for (const t of inner) {
		if (depth === 0) {
			const cond = t.text.match(/^\{#if\s+([\s\S]*)\}$/)?.[1].trim();
			if (!cond) return null;
			conditions.push(cond);
		}
		if (t.text.startsWith('{#if')) depth++;
		else if (t.text === '{/if}') depth--;
		else if (depth === 1 && /^\{:else\s*\}$/.test(t.text)) return null;
	}
	// A condition beside its own negation draws something on every row.
	if (conditions.some((c) => conditions.includes(`!${c}`))) return null;
	return conditions.length > 0 ? conditions.join(' || ') : null;
}

/**
 * Where a pinned table's last column fails to share one condition: the
 * heading's, the condition its body cells are drawn under, and the one passed
 * to `actions`. A cell whose controls all sit under a condition the heading
 * does not share leaves a reader without them a blank pinned strip.
 */
function unsharedConditions(tag: string, body: string): string[] {
	const problems: string[] = [];
	const head = body.match(/<thead[\s\S]*?<\/thead>/)?.[0] ?? '';
	const headTokens = tokenize(head);
	const lastTh = headTokens.findLastIndex((t) => t.kind === 'open' && t.name === 'th');
	const heading = lastTh < 0 ? null : wrapCondition(headTokens, lastTh);
	const passed = tag.match(/\sactions=\{([\s\S]*?)\}(?=[\s/>])/)?.[1].trim() ?? null;
	if (heading !== passed) problems.push(`heading drawn under ${heading ?? 'nothing'}, actions passed ${passed ?? 'always'}`);
	const tokens = tokenize(body.slice(body.indexOf('</thead>') + 1));
	let start = -1;
	for (let i = 0; i < tokens.length; i++) {
		const t = tokens[i];
		if (t.name !== 'tr') continue;
		if (t.kind === 'open') start = i;
		if (t.kind !== 'close' || start < 0) continue;
		const row = tokens.slice(start, i + 1);
		start = -1;
		const td = row.findLastIndex((c) => c.kind === 'open' && c.name === 'td');
		if (td < 0 || /\scolspan\b/.test(row[td].text)) continue;
		const end = row.findIndex((c, k) => k > td && c.kind === 'close' && c.name === 'td');
		const wrap = wrapCondition(row, td);
		const content = contentCondition(row.slice(td + 1, end));
		if (wrap !== heading) problems.push(`cell drawn under ${wrap ?? 'nothing'}, heading under ${heading ?? 'nothing'}`);
		else if (!heading && content) problems.push(`every control under ${content}, the heading under nothing`);
	}
	return problems;
}

/**
 * The last heading and the last cell of each row that still align or size
 * the pinned column by hand. The kit ends it, keeps it on one line and keeps
 * it as narrow as its controls, and a width of its own fights that.
 */
function handAligned(body: string): string[] {
	const found: string[] = [];
	const lastCells = tokenize(body).filter((t, i, all) => {
		if (t.kind !== 'open' || (t.name !== 'th' && t.name !== 'td') || /\scolspan\b/.test(t.text)) return false;
		const next = all.slice(i + 1).find((n) => n.kind === 'open' && (n.name === 'td' || n.name === 'th' || n.name === 'tr'));
		return !next || next.name === 'tr';
	});
	for (const t of lastCells) {
		if (/class="[^"]*\b(text-right|text-end|w-\d+)\b|data-cell="nowrap"/.test(t.text)) found.push(t.text.replace(/\s+/g, ' '));
	}
	return found;
}

/** The opening tag of every Table in a file, with the text of its head's last heading. */
function tables(src: string): { tag: string; body: string; last: string; line: number }[] {
	const found: { tag: string; body: string; last: string; line: number }[] = [];
	for (const m of src.matchAll(/<Table\b/g)) {
		let i = m.index + m[0].length;
		let depth = 0;
		while (i < src.length && !(src[i] === '>' && depth === 0)) {
			if (src[i] === '{') depth++;
			else if (src[i] === '}') depth--;
			i++;
		}
		const tag = src.slice(m.index, i + 1);
		const body = src.slice(i + 1, src.indexOf('</Table>', i));
		const head = body.match(/<thead[\s\S]*?<\/thead>/)?.[0] ?? '';
		const headings = [...head.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((h) => h[1].replace(/<[^>]+>/g, '').trim());
		found.push({ tag, body, last: headings.at(-1) ?? '', line: src.slice(0, m.index).split('\n').length });
	}
	return found;
}

describe('row actions columns', () => {
	it('pins the last column of every table whose last heading names row actions', () => {
		const unpinned: string[] = [];
		for (const file of globSync('src/**/*.svelte')) {
			for (const t of tables(readFileSync(file, 'utf8'))) {
				if (!ACTION_HEADINGS.test(t.last) || UNPINNED.has(file)) continue;
				const attrs = t.tag.replace(/\{[^}]*\}/g, '');
				if (!/\sactions(\s|=|>|\/)/.test(attrs)) unpinned.push(`${file}:${t.line}`);
			}
		}
		expect(unpinned).toEqual([]);
	});

	it('draws the pinned column only for a reader who has an action in it', () => {
		const blank: string[] = [];
		for (const file of globSync('src/**/*.svelte')) {
			for (const t of tables(readFileSync(file, 'utf8'))) {
				if (!/\sactions(\s|=|>|\/)/.test(t.tag.replace(/\{[^}]*\}/g, ''))) continue;
				for (const p of new Set(unsharedConditions(t.tag, t.body))) blank.push(`${file}:${t.line}: ${p}`);
			}
		}
		expect(blank).toEqual([]);
	});

	it('leaves the alignment and width of the pinned column to the kit', () => {
		const hand: string[] = [];
		for (const file of globSync('src/**/*.svelte')) {
			for (const t of tables(readFileSync(file, 'utf8'))) {
				if (!/\sactions(\s|=|>|\/)/.test(t.tag.replace(/\{[^}]*\}/g, ''))) continue;
				for (const cell of handAligned(t.body)) hand.push(`${file}:${t.line}: ${cell}`);
			}
		}
		expect(hand).toEqual([]);
	});
});

/**
 * The markup with each `{...}` expression replaced by a word, innermost first,
 * so the `>` of an arrow function inside an attribute ends no tag.
 */
function withoutExpressions(markup: string): string {
	let out = markup;
	for (let prev = ''; prev !== out; ) {
		prev = out;
		out = out.replace(/\{[^{}]*\}/g, 'EXPR');
	}
	return out;
}

/** Whether a pinned table's body cells hold a menu or a control that shows a hint. */
function opensOverRows(body: string): boolean {
	const rows = withoutExpressions(body.slice(body.indexOf('</thead>') + 1));
	return /<Dropdown\b|<Tooltip\b|<Popover\b|\shint=|<Button\b[^>]*\saria-label=/.test(rows);
}

describe('a pinned cell that opens over the rows', () => {
	// Each pinned cell is sticky, so it paints over the rows before it and
	// under the rows after it. A menu or a hint that opens from one would be
	// drawn under the next row's cell without the raise.
	it('raises its cell while it is hovered, focused or holds an open menu', () => {
		const flat: string[] = [];
		for (const file of globSync('src/**/*.svelte')) {
			for (const t of tables(readFileSync(file, 'utf8'))) {
				if (!/\sactions(\s|=|>|\/)/.test(t.tag.replace(/\{[^}]*\}/g, ''))) continue;
				if (opensOverRows(t.body) && !/\sclass=\{RAISE_PINNED_CELL\}/.test(t.tag)) flat.push(`${file}:${t.line}`);
			}
		}
		expect(flat).toEqual([]);
	});
});
