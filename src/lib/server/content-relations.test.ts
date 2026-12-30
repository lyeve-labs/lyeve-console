import { describe, expect, it, vi } from 'vitest';

vi.mock('#lib/server/authz.ts', () => ({ authedHeaders: () => ({ Authorization: 'Bearer tok' }) }));

import { setEntryRelations, setRelations, RelationWriteError } from './content-relations';

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/** An event whose fetch answers the read with `held` and each write with `write(method)`. */
function eventWith(held: { id: string; target_id: string }[], write: (method: string) => number) {
	const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
		const method = init?.method ?? 'GET';
		if (method === 'GET') return json({ data: held });
		const status = write(method);
		return status === 204 ? new Response(null, { status }) : json({ error: 'refused' }, status);
	});
	return { event: { fetch, cookies: { get: () => 'tok' } } as never, fetch };
}

describe('reconciling a many_to_many field', () => {
	it('reports a link the plugin refused to add', async () => {
		const { event } = eventWith([], () => 403);

		await expect(setRelations(event, 'e1', 'tags', { add: ['t1', 't2'], remove: [] })).rejects.toThrow(
			'Could not add 2 links in tags.',
		);
	});

	it('reports a link the plugin refused to remove', async () => {
		const { event } = eventWith([{ id: 'r1', target_id: 't1' }], () => 409);

		await expect(setRelations(event, 'e1', 'tags', { add: [], remove: ['t1'] })).rejects.toBeInstanceOf(RelationWriteError);
	});

	it('answers quietly when every write landed', async () => {
		const { event } = eventWith([{ id: 'r1', target_id: 't1' }], (method) => (method === 'POST' ? 201 : 204));

		await expect(setRelations(event, 'e1', 'tags', { add: ['t2'], remove: ['t1'] })).resolves.toBeUndefined();
	});

	it('leaves a link it was not told about, and one that is already right', async () => {
		const { event, fetch } = eventWith(
			[{ id: 'r1', target_id: 't1' }, { id: 'r2', target_id: 't2' }, { id: 'r3', target_id: 't3' }],
			(method) => (method === 'POST' ? 201 : 204),
		);

		await setRelations(event, 'e1', 'tags', { add: ['t2'], remove: ['t1', 'gone'] });

		const writes = fetch.mock.calls.filter(([, init]) => init?.method);
		expect(writes.map(([url, init]) => `${init?.method} ${url}`)).toEqual([
			'DELETE /api/admin/content/e1/relationships/r1',
		]);
	});

	it('claims nothing about a link whose answer was lost', async () => {
		const unsure = 'Check whether the links in tags were saved, then try again.';
		const down = eventWith([], () => 503);
		expect(await setEntryRelations(down.event, 'e1', { tags: { add: ['t1'], remove: [] } })).toBe(unsure);

		const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
			if (init?.method === 'POST') throw new TypeError('fetch failed');
			return json({ data: [] });
		});
		const dropped = { fetch, cookies: { get: () => 'tok' } } as never;
		expect(await setEntryRelations(dropped, 'e1', { tags: { add: ['t1'], remove: [] } })).toBe(unsure);
	});

	it('names a refused link beside one whose answer was lost', async () => {
		const { event } = eventWith([{ id: 'r1', target_id: 't1' }], (method) => (method === 'POST' ? 403 : 503));

		expect(await setEntryRelations(event, 'e1', { tags: { add: ['t2'], remove: ['t1'] } })).toBe(
			'Could not add 1 link in tags. Check whether the links in tags were saved, then try again.',
		);
	});

	it('names each field that did not save and keeps writing the others', async () => {
		const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
			if ((init?.method ?? 'GET') === 'GET') return json({ data: [] });
			return String(init?.body).includes('authors') ? json({ error: 'no' }, 403) : json({}, 201);
		});
		const event = { fetch, cookies: { get: () => 'tok' } } as never;

		const failed = await setEntryRelations(event, 'e1', {
			tags: { add: ['t1'], remove: [] },
			authors: { add: ['a1'], remove: [] },
		});

		expect(failed).toBe('Could not add 1 link in authors.');
		expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(2);
	});
});
