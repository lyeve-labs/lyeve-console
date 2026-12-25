import { existsSync, globSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * A Stat whose value changes while the page is open keeps tabular figures, so
 * each update draws every digit on the same advance and nothing beside the
 * value moves. The value stays in the sans family, because the mono family's
 * comma reads 22,943 as "22, 943". A value changes in place when its page
 * polls on an interval, invalidates its own data, or offers the refresh
 * button, which reloads the data without a navigation. A component counts as
 * live when the page in its directory does.
 */

const LIVE = /setInterval\(|\binvalidate\(|<RefreshButton\b|new EventSource\(|new WebSocket\(/;

/** The opening tag of every Stat in a file, brace aware. */
function stats(src: string): { tag: string; line: number }[] {
	const found: { tag: string; line: number }[] = [];
	for (const m of src.matchAll(/<Stat\b/g)) {
		let i = m.index + m[0].length;
		let depth = 0;
		while (i < src.length && !(src[i] === '>' && depth === 0)) {
			if (src[i] === '{') depth++;
			else if (src[i] === '}') depth--;
			i++;
		}
		found.push({ tag: src.slice(m.index, i + 1), line: src.slice(0, m.index).split('\n').length });
	}
	return found;
}

function live(file: string, src: string): boolean {
	if (LIVE.test(src)) return true;
	const page = join(dirname(file), '+page.svelte');
	return page !== file && existsSync(page) && LIVE.test(readFileSync(page, 'utf8'));
}

describe('live stat figures', () => {
	const files = globSync('src/**/*.svelte').filter((f) => readFileSync(f, 'utf8').includes('<Stat'));
	const liveFiles = files.filter((f) => live(f, readFileSync(f, 'utf8')));

	it('finds the pages whose stats change in place', () => {
		expect(liveFiles.length).toBeGreaterThan(0);
	});

	it('gives every stat that changes in place tabular figures', () => {
		const proportional: string[] = [];
		for (const file of liveFiles) {
			for (const s of stats(readFileSync(file, 'utf8'))) {
				const cls = s.tag.match(/\sclass=(?:"([^"]*)"|\{`([^`]*)`\})/);
				if (!/\btabular-nums\b/.test(cls?.[1] ?? cls?.[2] ?? '')) proportional.push(`${file}:${s.line}`);
			}
		}
		expect(proportional).toEqual([]);
	});
});
