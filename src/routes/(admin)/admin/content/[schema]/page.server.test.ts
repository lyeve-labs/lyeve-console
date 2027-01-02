import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';
import type { Cookies } from '@sveltejs/kit';

// The real session client, so every read goes through the event's fetch with
// the session's headers.
vi.mock('#lib/server/authz.ts', async (importOriginal) => {
	const original = await importOriginal<typeof import('#lib/server/authz.ts')>();
	return { ...original, requireUser: vi.fn(async () => ({ id: 'u1' })), exactParse: vi.fn(original.exactParse) };
});

const rest = vi.hoisted(() => ({
	getSchemas: vi.fn(async () => [{ name: 'posts', display_name: 'Posts' }]),
	getSchema: vi.fn(async () => ({ name: 'posts', display_name: 'Posts', fields: [] })),
}));
vi.mock('@lyeve-labs/client-rest', () => rest);

// The definitions the list resolves its view against: the listed type as the
// definition read answers it, and the related types and access a test sets.
const definitions = vi.hoisted(() => ({
	related: {} as Record<string, unknown>,
	access: {} as Record<string, unknown>,
}));
vi.mock('#lib/server/list-definitions.ts', () => ({
	readListDefinitions: vi.fn(async (_event: unknown, name: string) => ({
		def: await rest.getSchema(),
		defs: { ...definitions.related },
		access: { ...definitions.access },
	})),
}));

beforeEach(() => {
	definitions.related = {};
	definitions.access = {};
});

import { ApiError } from '@lyeve-labs/client';
import { isHttpError, isRedirect } from '@sveltejs/kit';
import { actions, load } from './+page.server';
import { exactParse } from '#lib/server/authz.ts';

/**
 * The load's own return type is widened by the framework to include void, so
 * every read of a returned field trips the type checker. The shape asserted
 * here is the one the page consumes.
 */
type Loaded = {
	items: { ok: true; value: { data: Record<string, unknown> }[] } | { ok: false; gate: { state: string } };
	schemas: { ok: boolean };
	limit: number;
	offset: number;
	total: number;
};

function mockCookies(initial: Record<string, string> = {}): Cookies {
	return {
		get: vi.fn((name: string) => initial[name] ?? undefined),
		set: vi.fn(),
		delete: vi.fn(),
		getAll: vi.fn(() => []),
		serialize: vi.fn(() => ''),
	} as unknown as Cookies;
}

function rows(count: number, from = 0) {
	return Array.from({ length: count }, (_, i) => ({
		id: `e${from + i}`,
		title: `Entry ${from + i}`,
		body: { headline: `h${from + i}` },
		status: 'published',
		created_at: '2026-01-01T00:00:00Z',
		updated_at: '2026-01-02T00:00:00Z',
	}));
}

async function runLoad(query: string, body: unknown) {
	const fetch = vi.fn(
		async () =>
			new Response(JSON.stringify(body), {
				status: 200,
				headers: { 'content-type': 'application/json' },
			}),
	);
	const result = (await load({
		fetch,
		cookies: mockCookies({ '__Host-sys_session': 'tok' }),
		parent: async () => ({}),
		params: { schema: 'posts' },
		url: new URL(`http://localhost/admin/content/posts${query}`),
	} as never)) as unknown as Loaded;
	return { fetch, result };
}

/** The `limit=` value of the single content listing request the load makes. */
function requestedLimit(fetch: { mock: { calls: unknown[][] } }): number {
	const requested = new URL(String((fetch.mock.calls[0] as unknown[])[0]), 'http://localhost');
	return Number(requested.searchParams.get('limit'));
}

// The engine answers list endpoints through httpx.Paginated, whose envelope is
// {"data", "total_count", "limit", "offset"}. The load keeps the count, because
// items.length is the size of the page rather than of the collection.
describe('content listing reads the collection total from the envelope', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('takes total from total_count, not from the number of rows', async () => {
		const { result } = await runLoad('?limit=100', {
			data: rows(100),
			total_count: 4000,
			limit: 100,
			offset: 0,
		});

		expect(result.total).toBe(4000);
		expect(result.items.ok && result.items.value).toHaveLength(100);
	});

	it('keeps the envelope total on a later page', async () => {
		const { result } = await runLoad('?limit=100&offset=300', {
			data: rows(100, 300),
			total_count: 4000,
			limit: 100,
			offset: 300,
		});

		expect(result.total).toBe(4000);
		expect(result.offset).toBe(300);
	});

	it('never reports a total below the rows already paged past', async () => {
		// A response carrying no count would otherwise fall back to the page
		// length, which is smaller than the offset the reader already passed.
		const { result } = await runLoad('?limit=100&offset=300', { data: rows(100, 300) });

		expect(result.total).toBe(400);
	});

	it.each([
		[503, 'unavailable'],
		[500, 'error'],
		[403, 'forbidden'],
	])('draws a gate, never an empty collection, when the listing answers %i', async (status, state) => {
		const fetch = vi.fn(async () => new Response('nope', { status }));
		const result = (await load({
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
			parent: async () => ({}),
			params: { schema: 'posts' },
			url: new URL('http://localhost/admin/content/posts'),
		} as never)) as unknown as Loaded;

		expect(result.items).toMatchObject({ ok: false, gate: { state } });
		expect(result.total).toBe(0);
	});

	it('sends a page past the end back to the last page that holds rows', async () => {
		const pending = load({
			fetch: vi.fn(async () => new Response(JSON.stringify({ data: [], total_count: 120 }), { status: 200 })),
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
			parent: async () => ({}),
			params: { schema: 'posts' },
			url: new URL('http://localhost/admin/content/posts?limit=50&offset=500'),
		} as never);

		const thrown = await Promise.resolve(pending).catch((err: unknown) => err);
		expect(isRedirect(thrown)).toBe(true);
		expect((thrown as { location: string }).location).toBe('/admin/content/posts?limit=50&offset=100');
	});
});

describe('content listing reads its collection', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('answers 404 only when the engine says the collection does not exist', async () => {
		rest.getSchema.mockRejectedValueOnce(new ApiError(404, 'not found'));
		const thrown = await runLoad('', { data: [] }).catch((err: unknown) => err);
		expect(isHttpError(thrown) && thrown.status).toBe(404);
		// The error page shows the message only when it is a sentence.
		expect(isHttpError(thrown) && thrown.body.message).toBe('This content type no longer exists.');
	});

	it('reports an outage as an outage, not as a missing collection', async () => {
		rest.getSchema.mockRejectedValueOnce(new ApiError(503, 'unavailable'));
		const thrown = await runLoad('', { data: [] }).catch((err: unknown) => err);
		expect(isHttpError(thrown) && thrown.status).toBe(503);
	});

	it('keeps the picker read apart from the entries read', async () => {
		rest.getSchemas.mockRejectedValueOnce(new ApiError(503, 'unavailable'));
		const { result } = await runLoad('', { data: rows(2), total_count: 2 });
		expect(result.schemas.ok).toBe(false);
		expect(result.items.ok).toBe(true);
	});

	it('asks the listing for the status the URL names, and ignores one it does not know', async () => {
		rest.getSchema.mockResolvedValue({ name: 'posts', display_name: 'Posts', fields: [], with_draft_publish: true } as never);
		const { fetch, result } = await runLoad('?status=draft', { data: [], total_count: 0 });
		expect(new URL(String((fetch.mock.calls[0] as unknown[])[0]), 'http://localhost').searchParams.get('status')).toBe('draft');
		expect((result as unknown as { status: string | null }).status).toBe('draft');

		const other = await runLoad('?status=famous', { data: [], total_count: 0 });
		expect(new URL(String((other.fetch.mock.calls[0] as unknown[])[0]), 'http://localhost').searchParams.has('status')).toBe(false);
		rest.getSchema.mockResolvedValue({ name: 'posts', display_name: 'Posts', fields: [] });
	});

	it('sends no status for a content type without draft and publish', async () => {
		const { fetch, result } = await runLoad('?status=draft', { data: [], total_count: 0 });
		expect(new URL(String((fetch.mock.calls[0] as unknown[])[0]), 'http://localhost').searchParams.has('status')).toBe(false);
		expect((result as unknown as { status: string | null }).status).toBeNull();
	});

	it('reads the listing as the session', async () => {
		const { fetch } = await runLoad('', { data: [], total_count: 0 });
		const init = (fetch.mock.calls[0] as unknown[])[1] as RequestInit;
		expect(init.headers).toMatchObject({ Authorization: 'Bearer tok' });
	});
});

// reqparse.MaxPageLimit is 500 and ParsePagination clamps an over-limit request
// rather than rejecting it, so asking for more comes back silently truncated.
describe('content listing clamps the page size to the server maximum', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('clamps a request above the server maximum to 500', async () => {
		const { fetch, result } = await runLoad('?limit=1000', {
			data: rows(500),
			total_count: 4000,
		});

		expect(requestedLimit(fetch)).toBe(500);
		expect(result.limit).toBe(500);
	});

	it('asks for exactly the limit, with no has-more probe row', async () => {
		const { fetch, result } = await runLoad('?limit=100', { data: rows(100), total_count: 4000 });

		expect(requestedLimit(fetch)).toBe(100);
		expect(result.items.ok && result.items.value).toHaveLength(100);
	});

	it('asks for exactly 500 at the top of the range, never 501', async () => {
		// A limit+1 probe here would ask for 501, which the server clamps to
		// 500. A full page would then look short and report no next page.
		const { fetch } = await runLoad('?limit=500', { data: rows(500), total_count: 4000 });

		expect(requestedLimit(fetch)).toBe(500);
	});

	it('falls back to 100 when no limit is given', async () => {
		const { fetch, result } = await runLoad('', { data: rows(100), total_count: 4000 });

		expect(requestedLimit(fetch)).toBe(100);
		expect(result.limit).toBe(100);
	});

	it('floors a negative limit at one, so no request carries a negative page size', async () => {
		const { fetch, result } = await runLoad('?limit=-5', { data: rows(1), total_count: 4000 });

		expect(requestedLimit(fetch)).toBe(1);
		expect(result.limit).toBe(1);
	});
});

describe('content listing, an integer past 2^53', () => {
	it('shows the stored digits of an integer field, and a json number as a number', async () => {
		rest.getSchema.mockResolvedValueOnce({
			name: 'posts',
			display_name: 'Posts',
			fields: [
				{ name: 'views', field_type: 'integer' },
				{ name: 'stats', field_type: 'json' },
			],
		} as never);
		const raw =
			'{"data":[{"id":"e1","title":"One","status":"published","created_at":"","updated_at":"",' +
			'"body":{"views":9007199254740993,"stats":{"big":1790000000000000000}}}],"total_count":1}';
		const fetch = vi.fn(async () => new Response(raw, { status: 200, headers: { 'content-type': 'application/json' } }));
		const result = (await load({
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
			parent: async () => ({}),
			params: { schema: 'posts' },
			url: new URL('http://localhost/admin/content/posts'),
		} as never)) as unknown as Loaded;

		if (!result.items.ok) throw new Error('the listing failed');
		expect(result.items.value[0].data.views).toBe('9007199254740993');
		expect(result.items.value[0].data.stats).toEqual({ big: 1790000000000000000 });
	});

	it('reads the page a second time only when an integer column shows', async () => {
		rest.getSchema.mockResolvedValue({
			name: 'posts',
			display_name: 'Posts',
			fields: [
				{ name: 'headline', field_type: 'text' },
				{ name: 'views', field_type: 'integer' },
			],
		} as never);
		await runLoad('?columns=headline', { data: rows(3), total_count: 3 });
		expect(exactParse).not.toHaveBeenCalled();
		await runLoad('?columns=views', { data: rows(3), total_count: 3 });
		expect(exactParse).toHaveBeenCalledTimes(1);
		rest.getSchema.mockResolvedValue({ name: 'posts', display_name: 'Posts', fields: [] });
	});
});

// A link to an author is stored as the author's id. The table shows the
// author's title instead, read once for the linked content type.
describe('content listing names linked entries', () => {
	// Entry ids, which are the only ids a read by id sends.
	const A1 = '0a1d5c3e-2b4f-4c6a-8e9d-1f2a3b4c5d6e';
	const MISSING = '7c8d9e0f-1a2b-4c3d-9e4f-5a6b7c8d9e0f';

	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('replaces a linked id with the linked entry and its title', async () => {
		rest.getSchema.mockResolvedValueOnce({
			name: 'posts',
			display_name: 'Posts',
			fields: [
				{ name: 'headline', field_type: 'text' },
				{ name: 'author', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'author' },
			],
		} as never);
		const posts = {
			data: [
				{ ...rows(1)[0], body: { headline: 'h', author: A1 } },
				{ ...rows(1, 1)[0], body: { headline: 'h', author: MISSING } },
			],
			total_count: 2,
		};
		const authors = { data: [{ id: A1, title: 'Ada Park', created_at: '', updated_at: '' }], total_count: 1 };
		const fetch = vi.fn(async (input: string | URL | Request) => {
			const u = new URL(String(input), 'http://localhost');
			const body = u.searchParams.get('schema') === 'author' ? authors : posts;
			return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
		});
		const result = (await load({
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
			parent: async () => ({}),
			params: { schema: 'posts' },
			url: new URL('http://localhost/admin/content/posts'),
		} as never)) as unknown as Loaded;

		if (!result.items.ok) throw new Error('the listing failed');
		expect(result.items.value[0].data.author).toEqual({ id: A1, title: 'Ada Park' });
		expect(result.items.value[1].data.author).toBe(MISSING);
		const authorReads = fetch.mock.calls.filter((c) => String(c[0]).includes('schema=author'));
		expect(authorReads).toHaveLength(1);
	});

	it('titles a linked entry however far down its content type it sits', async () => {
		rest.getSchema.mockResolvedValueOnce({
			name: 'posts',
			display_name: 'Posts',
			fields: [{ name: 'author', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'author' }],
		} as never);
		const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
		const far = uuid(950);
		const posts = { data: [{ ...rows(1)[0], body: { author: far } }], total_count: 1 };
		const fetch = vi.fn(async (input: string | URL | Request) => {
			const u = new URL(String(input), 'http://localhost');
			let body: unknown = posts;
			if (u.searchParams.get('schema') === 'author') {
				const wanted = u.searchParams.getAll('filters[id][in]');
				// A page of the author list, capped where the engine caps it, never reaches the 950th author.
				const page = Array.from({ length: Math.min(Number(u.searchParams.get('limit')), 500) }, (_, i) => ({ id: uuid(i), title: `Author ${i}` }));
				body = { data: wanted.length ? wanted.map((id) => ({ id, title: 'Far Author' })) : page, total_count: 1000 };
			}
			return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
		});
		const result = (await load({
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
			params: { schema: 'posts' },
			url: new URL('http://localhost/admin/content/posts'),
		} as never)) as unknown as Loaded;

		if (!result.items.ok) throw new Error('the listing failed');
		expect(result.items.value[0].data.author).toEqual({ id: far, title: 'Far Author' });
		const authorReads = fetch.mock.calls.map((c) => new URL(String(c[0]), 'http://localhost')).filter((u) => u.searchParams.get('schema') === 'author');
		expect(authorReads.map((u) => u.searchParams.getAll('filters[id][in]'))).toEqual([[far]]);
	});

	it('reads a link stored under its key column, the way the console form writes it', async () => {
		rest.getSchema.mockResolvedValueOnce({
			name: 'posts',
			display_name: 'Posts',
			fields: [
				{ name: 'author', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'author' },
				{ name: 'editor', field_type: 'relation', relation_to: 'author', relation_fk_name: 'edited_by' },
			],
		} as never);
		const posts = {
			data: [
				{ ...rows(1)[0], body: { author_id: A1, edited_by: A1 } },
				{ ...rows(1, 1)[0], body: { author: A1 } },
				{ ...rows(1, 2)[0], body: { author_id: MISSING } },
				{ ...rows(1, 3)[0], body: { author_id: '', author: A1 } },
				{ ...rows(1, 4)[0], body: { author_id: MISSING, author: { id: 'b2', title: 'Bo Lee' } } },
			],
			total_count: 5,
		};
		const authors = { data: [{ id: A1, title: 'Ada Park', created_at: '', updated_at: '' }], total_count: 1 };
		const fetch = vi.fn(async (input: string | URL | Request) => {
			const u = new URL(String(input), 'http://localhost');
			const body = u.searchParams.get('schema') === 'author' ? authors : posts;
			return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
		});
		const result = (await load({
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
			parent: async () => ({}),
			params: { schema: 'posts' },
			url: new URL('http://localhost/admin/content/posts'),
		} as never)) as unknown as Loaded;

		if (!result.items.ok) throw new Error('the listing failed');
		const [byKey, byName, unknown, blankKey, carried] = result.items.value;
		expect(byKey.data.author).toEqual({ id: A1, title: 'Ada Park' });
		expect(byKey.data.editor).toEqual({ id: A1, title: 'Ada Park' });
		expect(byName.data.author).toEqual({ id: A1, title: 'Ada Park' });
		expect(unknown.data.author).toBe(MISSING);
		expect(blankKey.data.author).toEqual({ id: A1, title: 'Ada Park' });
		expect(carried.data.author).toEqual({ id: 'b2', title: 'Bo Lee' });
	});

	it('runs none of the layouts above the list on a filter, a sort or a page turn', async () => {
		const parent = vi.fn(async () => ({}));
		const fetch = vi.fn(
			async () => new Response(JSON.stringify({ data: rows(3), total_count: 3 }), { status: 200, headers: { 'content-type': 'application/json' } }),
		);
		await load({
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
			parent,
			params: { schema: 'posts' },
			url: new URL('http://localhost/admin/content/posts?filters[headline][contains]=a&sort=-updated_at&offset=100'),
			request: new Request('http://localhost/admin/content/posts'),
		} as never);
		expect(parent).not.toHaveBeenCalled();
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it('sends each row with only what the table draws', async () => {
		rest.getSchema.mockResolvedValueOnce({
			name: 'posts',
			display_name: 'Posts',
			fields: [
				{ name: 'name', field_type: 'text' },
				{ name: 'headline', field_type: 'text' },
				{ name: 'body', field_type: 'richtext' },
				{ name: 'author', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'author' },
			],
		} as never);
		const posts = {
			data: [{ ...rows(1)[0], slug: 'first', body: { name: 'First', headline: 'h', body: '<p>long</p>'.repeat(500), author: A1, slug: 'first' } }],
			total_count: 1,
		};
		const fetch = vi.fn(
			async () => new Response(JSON.stringify(posts), { status: 200, headers: { 'content-type': 'application/json' } }),
		);
		const result = (await load({
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
			params: { schema: 'posts' },
			url: new URL('http://localhost/admin/content/posts?columns=headline'),
		} as never)) as unknown as Loaded;

		if (!result.items.ok) throw new Error('the listing failed');
		expect(result.items.value[0].data).toEqual({ name: 'First', headline: 'h', slug: 'first', title: 'Entry 0', _status: 'published' });
		// The author column is not on screen, so no author is read to title it.
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it('reads nothing more when no row links anywhere', async () => {
		const { fetch } = await runLoad('', { data: rows(3), total_count: 3 });
		expect(fetch).toHaveBeenCalledTimes(1);
	});
});

describe('deleting an entry', () => {
	function json(body: unknown, status: number): Response {
		return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
	}

	function deleteEvent(answer: () => Promise<Response>, id = 'e/1') {
		const calls: { method: string; path: string }[] = [];
		const fetch = vi.fn(async (path: string, init?: RequestInit) => {
			calls.push({ method: init?.method ?? 'GET', path });
			return answer();
		}) as unknown as typeof globalThis.fetch;
		const fd = new FormData();
		fd.set('confirmed', 'yes');
		fd.set('id', id);
		const event = {
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok', '__Host-csrf': 'csrf' }),
			parent: async () => ({}),
			params: { schema: 'posts' },
			request: { formData: async () => fd, clone: () => ({ formData: async () => fd }) },
		} as never;
		return { event, calls };
	}

	it('deletes the entry it names, with the id encoded', async () => {
		const { event, calls } = deleteEvent(async () => new Response(null, { status: 204 }));
		const out = await actions.delete(event);
		expect(out).toEqual({ ok: true });
		expect(calls).toEqual([{ method: 'DELETE', path: '/api/admin/content/e%2F1' }]);
	});

	it('relays the reason the plugin refused', async () => {
		const { event } = deleteEvent(async () => json({ error: 'entry is referenced by another entry', code: 'conflict' }, 409));
		const out = (await actions.delete(event)) as { status: number; data: { error: string } };
		expect(out.status).toBe(400);
		expect(out.data.error).toBe('entry is referenced by another entry');
	});

	it('relays the role refusal the engine sends', async () => {
		const { event } = deleteEvent(async () => json({ error: 'insufficient permissions', code: 'forbidden' }, 403));
		const out = (await actions.delete(event)) as { status: number; data: { error: string } };
		expect(out.data.error).toBe('insufficient permissions');
	});

	it('keeps outage detail out of the message', async () => {
		const { event } = deleteEvent(async () => json({ error: 'pq: connection refused' }, 503));
		const out = (await actions.delete(event)) as { status: number; data: { error: string } };
		expect(out.data.error).toBe('Check whether your change was saved, then try again.');
	});
});


describe('content listing reads its view', () => {
	const typed = {
		name: 'posts',
		display_name: 'Posts',
		with_draft_publish: true,
		fields: [
			{ name: 'headline', field_type: 'text' },
			{ name: 'price', field_type: 'decimal' },
			{ name: 'featured', field_type: 'boolean' },
			{ name: 'launch', field_type: 'date' },
			{ name: 'author', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'author' },
			{ name: 'cover', field_type: 'media' },
		],
	};

	beforeEach(() => {
		vi.clearAllMocks();
		rest.getSchema.mockResolvedValue(typed as never);
	});

	afterEach(() => {
		rest.getSchema.mockResolvedValue({ name: 'posts', display_name: 'Posts', fields: [] });
	});

	async function viewLoad(
		query: string,
		cookies: Record<string, string> = {},
		answer?: () => Response,
		method = 'GET',
		relatedSchemas: Record<string, unknown> = {},
		access: Record<string, unknown> = {},
	) {
		definitions.related = relatedSchemas;
		definitions.access = access;
		const fetch = vi.fn(
			async (_input: string | URL | Request) =>
				answer?.() ??
				new Response(JSON.stringify({ data: rows(1), total_count: 1 }), {
					status: 200,
					headers: { 'content-type': 'application/json' },
				}),
		);
		const pending = load({
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok', ...cookies }),
			parent: async () => ({}),
			params: { schema: 'posts' },
			url: new URL(`http://localhost/admin/content/posts${query}`),
			request: new Request(`http://localhost/admin/content/posts${query}`, { method }),
		} as never);
		const outcome = await Promise.resolve(pending).catch((err: unknown) => err);
		return { fetch, outcome };
	}

	/** The query of the one request that lists this content type's entries. */
	function listing(fetch: { mock: { calls: unknown[][] } }): URLSearchParams {
		const call = fetch.mock.calls
			.map((c) => new URL(String(c[0]), 'http://localhost'))
			.find((u) => u.searchParams.get('schema') === 'posts');
		if (!call) throw new Error('the entries were not listed');
		return call.searchParams;
	}

	it('forwards a condition of every operator family, the search, the match and the order', async () => {
		const { fetch } = await viewLoad(
			'?filters[headline][contains]=launch&filters[price][gte]=9.5&filters[featured]=true' +
				'&filters[launch][lt]=2026-01-01&filters[created_at][gt]=2026-01-01T00:00:00Z' +
				'&filters[author][in]=a1&filters[author][in]=a2&filters[cover][empty]=false' +
				'&match=any&q=%20spring%20&sort=-price',
		);
		const sent = listing(fetch);
		expect(sent.get('filters[headline][contains]')).toBe('launch');
		expect(sent.get('filters[price][gte]')).toBe('9.5');
		expect(sent.get('filters[featured][eq]')).toBe('true');
		expect(sent.get('filters[launch][lt]')).toBe('2026-01-01');
		expect(sent.get('filters[created_at][gt]')).toBe('2026-01-01T00:00:00Z');
		expect(sent.getAll('filters[author][in]')).toEqual(['a1', 'a2']);
		expect(sent.get('filters[cover][empty]')).toBe('false');
		expect(sent.get('match')).toBe('any');
		expect(sent.get('q')).toBe('spring');
		expect(sent.get('sort')).toBe('-price');
	});

	it('drops a condition the content type no longer allows, and an order it cannot sort by', async () => {
		const { fetch, outcome } = await viewLoad(
			'?filters[removed]=x&filters[headline][gt]=x&filters[price][eq]=cheap&filters[featured][contains]=t' +
				'&filters[headline][eq]=kept&sort=cover',
		);
		const sent = listing(fetch);
		const filters = [...sent.keys()].filter((k) => k.startsWith('filters['));
		expect(filters).toEqual(['filters[headline][eq]']);
		expect(sent.has('sort')).toBe(false);
		expect((outcome as { view: { filters: unknown[] } }).view.filters).toEqual([
			{ key: 'headline', op: 'eq', values: ['kept'] },
		]);
	});

	it('asks exactly what it asked before when no view is chosen', async () => {
		const { fetch } = await viewLoad('');
		expect([...listing(fetch).keys()].sort()).toEqual(['limit', 'offset', 'schema']);
	});

	it('draws a refused filter as a failure, never as an empty list', async () => {
		const { outcome } = await viewLoad('?filters[headline][contains]=x', {}, () =>
			new Response(JSON.stringify({ error: 'unknown filter', code: 'bad_request' }), {
				status: 400,
				headers: { 'content-type': 'application/json' },
			}),
		);
		expect((outcome as Loaded).items).toEqual({
			ok: false,
			gate: { state: 'error', message: 'Could not load entries with these filters. Change or clear the filters.' },
		});
	});

	it('draws a filter on a field the rules hide as a refused filter, not as a refused type', async () => {
		const { outcome } = await viewLoad('?filters[headline][contains]=x', {}, () =>
			new Response(
				JSON.stringify({ error: 'a filter or sort names a field this caller cannot read', code: 'forbidden' }),
				{ status: 403, headers: { 'content-type': 'application/json' } },
			),
		);
		expect((outcome as Loaded).items).toEqual({
			ok: false,
			gate: { state: 'error', message: 'Could not load entries with these filters. Change or clear the filters.' },
		});
	});

	it('draws a refused content type as a refusal', async () => {
		const { outcome } = await viewLoad('', {}, () =>
			new Response(JSON.stringify({ error: 'permission denied', code: 'forbidden' }), {
				status: 403,
				headers: { 'content-type': 'application/json' },
			}),
		);
		expect((outcome as Loaded).items).toEqual({ ok: false, gate: { state: 'forbidden' } });
	});

	it('leaves a field the rules hide out of the view, so the list never asks for it', async () => {
		const access = { posts: { hidden: ['price'], actions: ['read'] } };
		const { fetch, outcome } = await viewLoad(
			'?filters[price][gte]=9.5&filters[headline][contains]=a&sort=-price&columns=price,headline',
			{},
			undefined,
			'GET',
			{},
			access,
		);
		const sent = listing(fetch);
		expect(sent.get('filters[price][gte]')).toBeNull();
		expect(sent.get('filters[headline][contains]')).toBe('a');
		expect(sent.get('sort')).not.toBe('-price');
		const loaded = outcome as unknown as {
			schemaDef: { fields: { name: string }[] };
			view: { columns: string[] };
			access: unknown;
		};
		expect(loaded.schemaDef.fields.map((f) => f.name)).not.toContain('price');
		expect(loaded.view.columns).toEqual(['headline']);
		expect(loaded.access).toEqual({ hidden: ['price'], actions: ['read'] });
	});

	it('takes the access the listed entries report over the one read before', async () => {
		const reported = [{ ...rows(1)[0], hidden_fields: ['headline'], allowed_actions: ['read', 'update'] }];
		const { outcome } = await viewLoad('', {}, () =>
			new Response(JSON.stringify({ data: reported, total_count: 1 }), {
				status: 200,
				headers: { 'content-type': 'application/json' },
			}),
		);
		const loaded = outcome as unknown as { schemaDef: { fields: { name: string }[] }; access: unknown };
		expect(loaded.schemaDef.fields.map((f) => f.name)).not.toContain('headline');
		expect(loaded.access).toEqual({ hidden: ['headline'], actions: ['read', 'update'] });
	});

	it('opens the remembered view by a redirect, keeping the search and the page', async () => {
		const { fetch, outcome } = await viewLoad('?q=spring&offset=200', {
			lyeve_entry_view: 'filters[headline][contains]=launch&sort=-price&columns=headline',
		});
		expect(isRedirect(outcome)).toBe(true);
		const target = new URL((outcome as { location: string }).location, 'http://localhost');
		expect((outcome as { status: number }).status).toBe(307);
		expect(target.pathname).toBe('/admin/content/posts');
		expect(target.searchParams.get('filters[headline][contains]')).toBe('launch');
		expect(target.searchParams.get('sort')).toBe('-price');
		expect(target.searchParams.get('columns')).toBe('headline');
		expect(target.searchParams.get('limit')).toBe('100');
		expect(target.searchParams.get('q')).toBe('spring');
		expect(target.searchParams.get('offset')).toBe('200');
		// The entries are read once, on the page the redirect lands on.
		expect(fetch).not.toHaveBeenCalled();
	});

	const people = {
		name: 'author',
		fields: [
			{ name: 'name', field_type: 'text' },
			{ name: 'company', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'companies' },
		],
	};
	const companies = { name: 'companies', fields: [{ name: 'name', field_type: 'text' }] };

	describe('the titles of the entries a relation filter holds', () => {
		const held = '3f2b1c9a-7d4e-4a11-9c3d-0b1e5c6a7f80';
		const listedHeld = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
		type Held = { titles: Record<string, string>; failed: string[] };

		/**
		 * A load beside the layout's first page. The id-filtered read answers
		 * `filtered`, or finds the held entry when it is unset, and a read by id
		 * answers `status`.
		 */
		async function heldLoad(status: number, filtered?: { status: number; body: unknown }) {
			const fetch = vi.fn(async (input: string | URL | Request) => {
				const url = new URL(String(input), 'http://localhost');
				const wanted = url.searchParams.getAll('filters[id][in]');
				let body: unknown;
				let answered = 200;
				if (url.pathname !== '/api/admin/content') {
					body = status === 200 ? { id: url.pathname.split('/').pop(), title: 'Grace' } : { error: 'x' };
					answered = status;
				} else if (wanted.length === 0) {
					body = { data: rows(1), total_count: 1 };
				} else if (filtered) {
					body = filtered.body;
					answered = filtered.status;
				} else {
					body = { data: wanted.filter((id) => id === held).map((id) => ({ id, title: 'Grace' })) };
				}
				return new Response(JSON.stringify(body), { status: answered, headers: { 'content-type': 'application/json' } });
			});
			const outcome = (await load({
				fetch,
				cookies: mockCookies({ '__Host-sys_session': 'tok' }),
				parent: async () => ({}),
				params: { schema: 'posts' },
				url: new URL(`http://localhost/admin/content/posts?filters[author][in]=${held}&filters[author][in]=${listedHeld}`),
				request: new Request('http://localhost/admin/content/posts'),
			} as never)) as unknown as { filterTitles: Promise<Held> };
			await outcome.filterTitles;
			const urls = () => fetch.mock.calls.map((c) => new URL(String(c[0]), 'http://localhost'));
			const byId = () => urls().filter((u) => u.pathname !== '/api/admin/content').map((u) => u.pathname);
			const filters = () =>
				urls()
					.map((u) => u.searchParams.getAll('filters[id][in]'))
					.filter((wanted) => wanted.length > 0);
			return { outcome, byId, filters };
		}

		it('streams them, read in one id-filtered read', async () => {
			const { outcome, byId, filters } = await heldLoad(200);
			expect(outcome.filterTitles).toBeInstanceOf(Promise);
			expect(await outcome.filterTitles).toEqual({ titles: { [held]: 'Grace' }, failed: [] });
			expect(filters()).toEqual([[held, listedHeld]]);
			expect(byId()).toEqual([]);
		});

		it('leaves an entry the id filter does not find as a bare id', async () => {
			const { outcome } = await heldLoad(200, { status: 200, body: { data: [] } });
			expect(await outcome.filterTitles).toEqual({ titles: {}, failed: [] });
		});

		it('names the content type whose entries could not be read', async () => {
			const { outcome, byId } = await heldLoad(200, { status: 503, body: { error: 'x' } });
			expect(await outcome.filterTitles).toEqual({ titles: {}, failed: ['author'] });
			expect(byId()).toEqual([]);
		});

		describe('on an engine whose content list has no id filter', () => {
			const lacking = { status: 400, body: { error: 'unknown filter key: id' } };

			it('reads the held entry by id instead', async () => {
				const { outcome, byId } = await heldLoad(200, lacking);
				expect(await outcome.filterTitles).toEqual({ titles: { [held]: 'Grace', [listedHeld]: 'Grace' }, failed: [] });
				expect(byId()).toEqual([`/api/admin/content/${held}`, `/api/admin/content/${listedHeld}`]);
			});

			it('leaves an entry that no longer exists as a bare id', async () => {
				const { outcome } = await heldLoad(404, lacking);
				expect(await outcome.filterTitles).toEqual({ titles: {}, failed: [] });
			});

			it('names the content type whose entries could not be read', async () => {
				const { outcome } = await heldLoad(503, lacking);
				expect(await outcome.filterTitles).toEqual({ titles: {}, failed: ['author'] });
			});
		});
	});

	it('forwards a condition on a field of a related entry', async () => {
		const { fetch } = await viewLoad(
			'?filters[author.name][contains]=Ann&filters[author.company.name][eq]=Acme',
			{},
			undefined,
			'GET',
			{ posts: typed, author: people, companies },
		);
		const sent = listing(fetch);
		expect(sent.get('filters[author.name][contains]')).toBe('Ann');
		expect(sent.get('filters[author.company.name][eq]')).toBe('Acme');
	});

	it('drops a remembered path into a content type that was deleted, and keeps the rest', async () => {
		const { outcome } = await viewLoad(
			'',
			{ lyeve_entry_view: 'filters[author.company.name][eq]=Acme&filters[author.name][contains]=Ann' },
			undefined,
			'GET',
			{ posts: typed, author: people },
		);
		expect(isRedirect(outcome)).toBe(true);
		const target = new URL((outcome as { location: string }).location, 'http://localhost');
		const filters = [...target.searchParams.keys()].filter((k) => k.startsWith('filters['));
		expect(filters).toEqual(['filters[author.name][contains]']);
	});

	it('lets the URL win over the remembered view', async () => {
		const { fetch, outcome } = await viewLoad('?sort=headline', {
			lyeve_entry_view: 'filters[headline][contains]=launch',
		});
		expect(isRedirect(outcome)).toBe(false);
		const sent = listing(fetch);
		expect(sent.get('sort')).toBe('headline');
		expect([...sent.keys()].some((k) => k.startsWith('filters['))).toBe(false);
	});

	it('leaves a posted form where it is, so the action it posted to runs', async () => {
		const { outcome } = await viewLoad('', { lyeve_entry_view: 'sort=-price' }, undefined, 'POST');
		expect(isRedirect(outcome)).toBe(false);
		expect((outcome as Loaded).items.ok).toBe(true);
	});

	it('sends a text value as typed and refuses one that is only spaces', async () => {
		const { fetch } = await viewLoad('?filters[headline][contains]=%20launch%20&filters[headline][ne]=%20%20');
		const sent = listing(fetch);
		expect(sent.get('filters[headline][contains]')).toBe(' launch ');
		expect(sent.has('filters[headline][ne]')).toBe(false);
	});

	it('reads no relation choices while listing, however many relations the content type has', async () => {
		rest.getSchema.mockResolvedValue({
			...typed,
			fields: [...typed.fields, { name: 'editor', field_type: 'relation', relation_type: 'has_many', relation_to: 'people' }],
		} as never);
		const { fetch } = await viewLoad('');
		// rows(1) links nowhere, so only the listing itself is read.
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(listing(fetch).get('schema')).toBe('posts');
	});

	it('opens the plain list when the remembered view names only what is gone', async () => {
		const { outcome } = await viewLoad('', { lyeve_entry_view: 'filters[removed]=x&sort=removed' });
		expect(isRedirect(outcome)).toBe(false);
		expect((outcome as Loaded).items.ok).toBe(true);
	});
});

describe('content listing resolves a key the way the admin list does', () => {
	const named = {
		name: 'orders',
		display_name: 'Orders',
		with_draft_publish: true,
		fields: [
			{ name: 'status', field_type: 'text' },
			{ name: 'published_at', field_type: 'datetime' },
			{ name: 'tags', field_type: 'relation', relation_type: 'many_to_many', relation_to: 'tag' },
		],
	};

	beforeEach(() => {
		vi.clearAllMocks();
		rest.getSchema.mockResolvedValue(named as never);
	});

	afterEach(() => {
		rest.getSchema.mockResolvedValue({ name: 'posts', display_name: 'Posts', fields: [] });
	});

	it('filters and sorts a field named status or published_at by its name, and a to-many relation by its ids', async () => {
		const tags = { data: [{ id: 't1', title: 'Urgent', created_at: '', updated_at: '' }], total_count: 1 };
		const fetch = vi.fn(async (input: string | URL | Request) => {
			const u = new URL(String(input), 'http://localhost');
			const body = u.searchParams.get('schema') === 'tag' ? tags : { data: rows(1), total_count: 1 };
			return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
		});
		const result = (await load({
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
			parent: async () => ({}),
			params: { schema: 'orders' },
			url: new URL(
				'http://localhost/admin/content/orders?filters[status][eq]=open&filters[published_at][gte]=2026-01-01T00:00:00Z' +
					'&filters[tags][in]=t1&sort=-status',
			),
		} as never)) as unknown as { related: Record<string, unknown[]> };

		const sent = fetch.mock.calls
			.map((c) => new URL(String(c[0]), 'http://localhost').searchParams)
			.find((p) => p.get('schema') === 'orders');
		expect(sent?.get('filters[status][eq]')).toBe('open');
		expect(sent?.get('filters[published_at][gte]')).toBe('2026-01-01T00:00:00Z');
		expect(sent?.getAll('filters[tags][in]')).toEqual(['t1']);
		expect(sent?.get('sort')).toBe('-status');
		expect(result).not.toHaveProperty('related');
	});
});

// A to-many link made through the relationships endpoint is not in the body,
// so the list sends it beside the body, and the cell counts both.
describe('content listing counts the links a body does not hold', () => {
	const linked = {
		name: 'posts',
		display_name: 'Posts',
		fields: [
			{ name: 'tags', field_type: 'relation', relation_type: 'has_many', relation_to: 'tag' },
			{ name: 'author', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'people' },
		],
	};

	beforeEach(() => {
		vi.clearAllMocks();
		rest.getSchema.mockResolvedValue(linked as never);
	});

	afterEach(() => {
		rest.getSchema.mockResolvedValue({ name: 'posts', display_name: 'Posts', fields: [] });
	});

	it('joins the linked ids to the ids the body holds, once each', async () => {
		const { result } = await runLoad('', {
			data: [
				{ ...rows(1)[0], body: {}, links: { tags: ['t1', 't2'], author: ['a9'] } },
				{ ...rows(1, 1)[0], body: { tags: ['t1'] }, links: { tags: ['t1', 't2'] } },
			],
			total_count: 2,
		});

		if (!result.items.ok) throw new Error('the listing failed');
		expect(result.items.value[0].data.tags).toEqual(['t1', 't2']);
		expect(result.items.value[1].data.tags).toEqual(['t1', 't2']);
		// A belongs_to link lives in the body, so a links entry for one is not read.
		expect(result.items.value[0].data.author).toBeUndefined();
	});

	it('keeps the body as it is when the engine sends no links', async () => {
		const { result } = await runLoad('', { data: [{ ...rows(1)[0], body: { tags: ['t1'] } }], total_count: 1 });

		if (!result.items.ok) throw new Error('the listing failed');
		expect(result.items.value[0].data.tags).toEqual(['t1']);
	});

	it('leaves a relation unset when the entry has no links and the body holds no list', async () => {
		const { result } = await runLoad('', {
			data: [
				{ ...rows(1)[0], body: {}, links: { tags: [] } },
				{ ...rows(1, 1)[0], body: { tags: [] }, links: { tags: [] } },
			],
			total_count: 2,
		});

		if (!result.items.ok) throw new Error('the listing failed');
		expect(result.items.value[0].data).not.toHaveProperty('tags');
		expect(result.items.value[1].data.tags).toEqual([]);
	});
});
