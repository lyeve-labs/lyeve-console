import { describe, expect, it, vi } from 'vitest';
import type { HttpClient } from '@lyeve-labs/client';
import { readSchemaStats, STATS_BATCH, STATS_QUERY_LIMIT } from './schema-stats';

function clientFor(answer: (names: string[]) => unknown) {
	const asked: string[][] = [];
	const queries: string[] = [];
	const get = vi.fn(async (path: string) => {
		queries.push(path.slice(path.indexOf('?') + 1));
		const names = (new URL(path, 'http://localhost').searchParams.get('names') ?? '').split(',');
		asked.push(names);
		return answer(names);
	});
	return { client: { get } as unknown as HttpClient, asked, queries };
}

const names = (n: number) => Array.from({ length: n }, (_, i) => `type_${i}`);

describe('readSchemaStats', () => {
	it('asks two hundred types a request and merges the answers', async () => {
		const { client, asked } = clientFor((batch) => batch.map((name) => ({ name, rows: 1, table: name, last_updated: null })));
		const out = await readSchemaStats(client, names(450));
		expect(asked.map((b) => b.length)).toEqual([STATS_BATCH, STATS_BATCH, 50]);
		expect(Object.keys(out)).toHaveLength(450);
		expect(out.type_449).toEqual({ rows: 1, last_updated: null });
	});

	it('closes a request before its query passes the length limit, and loses no name', async () => {
		// Sixty characters a name: two hundred of them would make a 12 KB query.
		const long = Array.from({ length: 200 }, (_, i) => `type_${String(i).padStart(3, '0')}_${'x'.repeat(51)}`);
		const { client, asked, queries } = clientFor((batch) => batch.map((name) => ({ name, rows: 1, table: name })));
		const out = await readSchemaStats(client, long);
		expect(asked.length).toBeGreaterThan(1);
		for (const q of queries) expect(q.length - 'names='.length).toBeLessThanOrEqual(STATS_QUERY_LIMIT);
		expect(asked.flat()).toEqual(long);
		expect(Object.keys(out)).toHaveLength(200);
	});

	it('leaves out the types of a request that failed and keeps the rest', async () => {
		const { client } = clientFor((batch) => {
			if (batch[0] === 'type_0') throw new Error('unavailable');
			return batch.map((name) => ({ name, rows: 2, table: name }));
		});
		const out = await readSchemaStats(client, names(201));
		expect(out).toEqual({ type_200: { rows: 2, last_updated: undefined } });
	});
});
