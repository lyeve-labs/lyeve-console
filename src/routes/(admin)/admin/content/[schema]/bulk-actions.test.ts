import { describe, expect, it, vi } from 'vitest';
import type { Cookies } from '@sveltejs/kit';

vi.mock('#lib/server/authz.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/server/authz.ts')>()),
	requireUser: vi.fn(async () => ({ id: 'u1' })),
}));
vi.mock('@lyeve-labs/client-rest', () => ({ getSchemas: vi.fn(), getSchema: vi.fn() }));

import { actions } from './+page.server';

type Bulk = { bulk: { action: string; done: string[]; failed: { id: string; reason: string }[] } };

function json(body: unknown, status: number): Response {
	return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function cookies(): Cookies {
	const jar: Record<string, string> = { '__Host-sys_session': 'tok', '__Host-csrf': 'csrf' };
	return { get: (n: string) => jar[n], set: vi.fn(), delete: vi.fn(), getAll: () => [], serialize: () => '' } as unknown as Cookies;
}

/** A post naming `ids`, answered per entry by `answer`. */
function post(ids: string[], answer: (id: string, method: string, body: unknown) => Response | Promise<Response>, confirmed = true) {
	const calls: { method: string; path: string; body: unknown }[] = [];
	const fetch = vi.fn(async (path: string, init?: RequestInit) => {
		const method = init?.method ?? 'GET';
		const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
		calls.push({ method, path, body });
		return answer(decodeURIComponent(path.split('/').pop() ?? ''), method, body);
	}) as unknown as typeof globalThis.fetch;
	const fd = new FormData();
	if (confirmed) fd.set('confirmed', 'yes');
	for (const id of ids) fd.append('id', id);
	const event = {
		fetch,
		cookies: cookies(),
		params: { schema: 'posts' },
		url: new URL('http://localhost/admin/content/posts'),
		request: { formData: async () => fd, clone: () => ({ formData: async () => fd }) },
	} as never;
	return { event, calls };
}

describe('acting on the selected entries', () => {
	it('publishes each entry it names', async () => {
		const { event, calls } = post(['a', 'b/1'], () => json({}, 200));
		const out = (await actions.publishEntries(event)) as Bulk;
		expect(calls).toEqual([
			{ method: 'PUT', path: '/api/admin/content/a', body: { status: 'published' } },
			{ method: 'PUT', path: '/api/admin/content/b%2F1', body: { status: 'published' } },
		]);
		expect(out.bulk).toEqual({ action: 'publish', done: ['a', 'b/1'], failed: [] });
	});

	it('unpublishes each entry it names', async () => {
		const { event, calls } = post(['a'], () => json({}, 200));
		const out = (await actions.unpublishEntries(event)) as Bulk;
		expect(calls).toEqual([{ method: 'PUT', path: '/api/admin/content/a', body: { status: 'draft' } }]);
		expect(out.bulk.action).toBe('unpublish');
	});

	it('deletes each entry it names once the reader confirmed', async () => {
		const { event, calls } = post(['a', 'b'], () => new Response(null, { status: 204 }));
		const out = (await actions.deleteEntries(event)) as Bulk;
		expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['DELETE /api/admin/content/a', 'DELETE /api/admin/content/b']);
		expect(out.bulk.done).toEqual(['a', 'b']);
	});

	it('deletes nothing on a post the reader never confirmed', async () => {
		const { event, calls } = post(['a'], () => new Response(null, { status: 204 }), false);
		const out = (await actions.deleteEntries(event)) as { unconfirmed: { question: string } };
		expect(calls).toEqual([]);
		expect(out.unconfirmed.question).toBe('Delete these entries?');
	});

	it('reports each refused entry with the reason the engine gave, and still applies the rest', async () => {
		const { event, calls } = post(['a', 'b', 'c'], (id) =>
			id === 'b' ? json({ error: 'entry is referenced by another entry', code: 'conflict' }, 409) : json({}, 200),
		);
		const out = (await actions.publishEntries(event)) as Bulk;
		expect(calls).toHaveLength(3);
		expect(out.bulk.done).toEqual(['a', 'c']);
		expect(out.bulk.failed).toEqual([{ id: 'b', reason: 'entry is referenced by another entry' }]);
	});

	// A 5xx or a dropped connection can follow a write that landed, so the
	// sentence claims nothing and says how to find out.
	it('keeps outage detail out of an entry failure and says how to check it', async () => {
		const { event } = post(['a'], () => json({ error: 'pq: connection refused' }, 503));
		const out = (await actions.unpublishEntries(event)) as Bulk;
		expect(out.bulk.failed).toEqual([{ id: 'a', reason: 'Check whether it changed, then try again.' }]);
	});

	it('sends an entry named twice once', async () => {
		const { event, calls } = post(['a', 'a'], () => json({}, 200));
		await actions.publishEntries(event);
		expect(calls).toHaveLength(1);
	});

	it('keeps no more than four writes in flight at once', async () => {
		let open = 0;
		let most = 0;
		const ids = Array.from({ length: 10 }, (_, i) => `e${i}`);
		const { event, calls } = post(ids, async () => {
			open += 1;
			most = Math.max(most, open);
			await new Promise((r) => setTimeout(r, 5));
			open -= 1;
			return json({}, 200);
		});
		const out = (await actions.publishEntries(event)) as Bulk;
		expect(calls).toHaveLength(10);
		expect(most).toBe(4);
		expect(out.bulk.done).toHaveLength(10);
	});

	it('refuses a post that names more entries than a page holds, before any write', async () => {
		const ids = Array.from({ length: 501 }, (_, i) => `e${i}`);
		const { event, calls } = post(ids, () => json({}, 200));
		const out = (await actions.deleteEntries(event)) as { status: number; data: { error: string } };
		expect(calls).toEqual([]);
		expect(out.status).toBe(400);
		expect(out.data.error).toBe('Choose 500 entries or fewer.');
	});

	it('takes a full page of 500 entries', async () => {
		const ids = Array.from({ length: 500 }, (_, i) => `e${i}`);
		const { event, calls } = post(ids, () => json({}, 200));
		await actions.publishEntries(event);
		expect(calls).toHaveLength(500);
	});

	it('asks for entries when the post names none', async () => {
		const { event, calls } = post([], () => json({}, 200));
		const out = (await actions.publishEntries(event)) as { status: number; data: { error: string } };
		expect(calls).toEqual([]);
		expect(out.status).toBe(400);
		expect(out.data.error).toBe('Choose entries first.');
	});
});

describe('undoing a bulk publish', () => {
	/** An Undo of entries a and b, which the engine reads as `now`, with the statuses the form sends. */
	const send = async (now: Record<string, string>, statuses: string[], set: string[]) => {
		const { event, calls } = post(
			['a', 'b'],
			(id, method) => (method !== 'GET' ? json({}, 200) : id in now ? json({ id, status: now[id] }, 200) : json({ error: 'not found' }, 404)),
			false,
		);
		const fd = await (event as { request: { formData: () => Promise<FormData> } }).request.formData();
		for (const s of statuses) fd.append('status', s);
		for (const s of set) fd.append('set', s);
		return { out: await actions.restoreEntries(event), calls };
	};
	it('puts back the earlier status of each entry still in the status the publish set', async () => {
		const { out, calls } = await send({ a: 'published', b: 'published' }, ['draft', 'archived'], ['published', 'published']);
		expect(calls.filter((c) => c.method === 'PUT')).toEqual([
			{ method: 'PUT', path: '/api/admin/content/a', body: { status: 'draft' } },
			{ method: 'PUT', path: '/api/admin/content/b', body: { status: 'archived' } },
		]);
		expect((out as Bulk).bulk).toEqual({ action: 'restore', done: ['a', 'b'], failed: [] });
	});

	it('leaves an entry whose status changed since the publish, and says why', async () => {
		const { out, calls } = await send({ a: 'published', b: 'archived' }, ['draft', 'draft'], ['published', 'published']);
		expect(calls.filter((c) => c.method === 'PUT')).toEqual([{ method: 'PUT', path: '/api/admin/content/a', body: { status: 'draft' } }]);
		expect((out as Bulk).bulk).toEqual({
			action: 'restore',
			done: ['a'],
			failed: [{ id: 'b', reason: "Someone changed this entry's status after you published it." }],
		});
	});

	it('leaves an entry deleted since the publish, and says it no longer exists', async () => {
		const { out, calls } = await send({ a: 'published' }, ['draft', 'draft'], ['published', 'published']);
		expect(calls.filter((c) => c.method === 'PUT')).toEqual([{ method: 'PUT', path: '/api/admin/content/a', body: { status: 'draft' } }]);
		expect((out as Bulk).bulk.failed).toEqual([{ id: 'b', reason: 'This entry no longer exists.' }]);
	});

	it('refuses a post whose statuses do not match its entries, and writes nothing', async () => {
		const cases: [string[], string[]][] = [
			[['draft'], ['published', 'published']],
			[['draft', 'deleted'], ['published', 'published']],
			[['draft', 'draft'], ['published']],
		];
		for (const [statuses, set] of cases) {
			const { out, calls } = await send({}, statuses, set);
			const refused = out as { status: number; data: { error: string } };
			expect(refused.status).toBe(400);
			expect(refused.data.error).toBe('This form is missing the earlier statuses. Reload the page and try again.');
			expect(calls).toEqual([]);
		}
	});
});
