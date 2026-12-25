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

/** The opening tag of every Table in a file, with the text of its head's last heading. */
function tables(src: string): { tag: string; last: string; line: number }[] {
	const found: { tag: string; last: string; line: number }[] = [];
	for (const m of src.matchAll(/<Table\b/g)) {
		let i = m.index + m[0].length;
		let depth = 0;
		while (i < src.length && !(src[i] === '>' && depth === 0)) {
			if (src[i] === '{') depth++;
			else if (src[i] === '}') depth--;
			i++;
		}
		const tag = src.slice(m.index, i + 1);
		const head = src.slice(i, src.indexOf('</Table>', i)).match(/<thead[\s\S]*?<\/thead>/)?.[0] ?? '';
		const headings = [...head.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((h) => h[1].replace(/<[^>]+>/g, '').trim());
		found.push({ tag, last: headings.at(-1) ?? '', line: src.slice(0, m.index).split('\n').length });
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
});
