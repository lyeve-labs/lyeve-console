import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/*
 * A link inside a sentence is underlined at rest through one class,
 * `link-inline`, because color alone does not mark it among the words around
 * it (WCAG 1.4.1). A link that is underlined only under a pointer passes a
 * look with a mouse and fails a reader who cannot tell the colors apart.
 *
 * Running text is read as a paragraph or an Alert the link sits in. A link on
 * a line of its own, in a list or a table cell, is not running text.
 */
const TEXT_OPEN = /<(p|Alert)\b/g;
const TEXT_CLOSE = /<\/(p|Alert)>/g;

function lastIndex(src: string, re: RegExp, before: number): number {
	let at = -1;
	for (const m of src.slice(0, before).matchAll(re)) at = m.index ?? at;
	return at;
}

/** Every link inside running text whose class underlines it only on hover. */
function hoverOnlyLinks(src: string): string[] {
	const found: string[] = [];
	for (const m of src.matchAll(/<a\b[^>]*\bclass="([^"]*)"[^>]*>/g)) {
		const at = m.index ?? 0;
		const inText = lastIndex(src, TEXT_OPEN, at) > lastIndex(src, TEXT_CLOSE, at);
		const classes = m[1].split(/\s+/);
		if (inText && classes.includes('hover:underline') && !classes.includes('underline')) {
			found.push(`line ${src.slice(0, at).split('\n').length}: ${m[0].slice(0, 80)}`);
		}
	}
	return found;
}

describe('links in running text', () => {
	it('finds a hover-only underline inside a sentence', () => {
		const src = '<p>Create one on the <a href="/x" class="text-brand hover:underline">Users</a> page.</p>';
		expect(hoverOnlyLinks(src)).toHaveLength(1);
	});

	it('leaves a link on a line of its own alone', () => {
		const src = '<p>Done.</p>\n<a href="/x" class="text-brand hover:underline">Open flows</a>';
		expect(hoverOnlyLinks(src)).toEqual([]);
	});

	it('are underlined at rest on every screen', () => {
		const files = globSync('src/**/*.svelte').filter((f) => !f.includes('canvas/editors/'));
		const found = files.flatMap((f) => hoverOnlyLinks(readFileSync(f, 'utf8')).map((hit) => `${f} ${hit}`));
		expect(found).toEqual([]);
	});
});
