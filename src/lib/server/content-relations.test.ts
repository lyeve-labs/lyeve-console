import { describe, expect, it, vi } from 'vitest';

vi.mock('#lib/server/authz.ts', () => ({ authedHeaders: () => ({ Authorization: 'Bearer tok' }) }));

import { readEntryLinks, setEntryRelations, setRelations, RelationWriteError } from './content-relations';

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

describe('a many_to_many field with more links than one read returns', () => {
	const held = Array.from({ length: 1003 }, (_, i) => ({ id: `r${i}`, target_id: `t${i}` }));
	/** One page of `held` as the list route answers it: `hidden` rows are left out of the page and of its count. */
	const page = (url: string, hidden = 0) => {
		const q = new URL(url, 'http://localhost').searchParams;
		const offset = Number(q.get('offset'));
		const rows = held.slice(offset, offset + Number(q.get('limit')));
		const shown = offset === 0 ? rows.slice(hidden) : rows;
		return { data: shown, total_count: held.length - (rows.length - shown.length) };
	};
	const tags = { name: 'tags', field_type: 'relation', relation_type: 'many_to_many' };
	function longField() {
		const fetch = vi.fn(async (url: string, init?: RequestInit) => {
			if ((init?.method ?? 'GET') === 'GET') return json(page(url));
			return init?.method === 'POST' ? json({}, 201) : new Response(null, { status: 204 });
		});
		const writes = () => fetch.mock.calls.filter(([, init]) => init?.method).map(([url, init]) => `${init?.method} ${url}`);
		return { event: { fetch, cookies: { get: () => 'tok' } } as never, writes };
	}

	it('removes a link held past the first read', async () => {
		const { event, writes } = longField();
		await setRelations(event, 'e1', 'tags', { add: [], remove: ['t1002'] });
		expect(writes()).toEqual(['DELETE /api/admin/content/e1/relationships/r1002']);
	});

	it('does not add a link again that is held past the first read', async () => {
		const { event, writes } = longField();
		await setRelations(event, 'e1', 'tags', { add: ['t700'], remove: [] });
		expect(writes()).toEqual([]);
	});

	it('changes nothing when a later read fails', async () => {
		const fetch = vi.fn(async (url: string) => (url.includes('offset=0') ? json(page(url)) : json({ error: 'x' }, 503)));
		const event = { fetch, cookies: { get: () => 'tok' } } as never;
		await expect(setRelations(event, 'e1', 'tags', { add: ['new'], remove: ['t1'] })).rejects.toThrow(
			'Could not load the links in tags. Reload the page to try again.',
		);
		expect(fetch.mock.calls.every((call) => (call as unknown[])[1] === undefined || !((call as unknown[])[1] as RequestInit).method)).toBe(true);
	});

	it('shows a link once when a link added between two reads moves it to the next page', async () => {
		const get = vi.fn(async (url: string) => (url.includes('offset=0') ? { data: held.slice(0, 500), total_count: 501 } : { data: held.slice(499, 501), total_count: 502 }));
		const { links } = await readEntryLinks({ get } as never, 'e1', [tags] as never);
		expect(links.tags).toEqual(held.slice(0, 501).map((r) => r.target_id));
	});

	it('shows every link in the editor, past a page the reader may see only part of', async () => {
		const get = vi.fn(async (url: string) => page(url, 5));
		const { links, failed } = await readEntryLinks({ get } as never, 'e1', [tags] as never);
		expect(failed).toEqual([]);
		expect(links.tags).toEqual(held.slice(5).map((r) => r.target_id));
		expect(get).toHaveBeenCalledTimes(3);
	});
});

describe('a link somebody else removed first', () => {
	it('counts as removed when the delete finds it gone', async () => {
		const { event } = eventWith([{ id: 'r1', target_id: 't1' }], () => 404);
		expect(await setEntryRelations(event, 'e1', { tags: { add: [], remove: ['t1'] } })).toBeNull();
	});

	it('still names a link that could not be added because its entry is gone', async () => {
		const { event } = eventWith([], () => 404);
		expect(await setEntryRelations(event, 'e1', { tags: { add: ['t1'], remove: [] } })).toBe('Could not add 1 link in tags.');
	});
});
