import { describe, expect, it, vi } from 'vitest';
import type { HttpClient } from '@lyeve-labs/client';
import { readSchemaStats, STATS_BATCH } from './schema-stats';

function clientFor(answer: (names: string[]) => unknown) {
	const asked: string[][] = [];
	const get = vi.fn(async (path: string) => {
		const names = (new URL(path, 'http://localhost').searchParams.get('names') ?? '').split(',');
		asked.push(names);
		return answer(names);
	});
	return { client: { get } as unknown as HttpClient, asked };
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

	it('leaves out the types of a request that failed and keeps the rest', async () => {
		const { client } = clientFor((batch) => {
			if (batch[0] === 'type_0') throw new Error('unavailable');
			return batch.map((name) => ({ name, rows: 2, table: name }));
		});
		const out = await readSchemaStats(client, names(201));
		expect(out).toEqual({ type_200: { rows: 2, last_updated: undefined } });
	});
});
