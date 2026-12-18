import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Cookies } from '@sveltejs/kit';

const rest = vi.hoisted(() => ({
	getSchema: vi.fn(async (name: string): Promise<unknown> => ({ name, fields: [] })),
	getSchemas: vi.fn(async (): Promise<unknown> => []),
}));
vi.mock('@lyeve-labs/client-rest', () => rest);

import { load } from './+layout.server';
import { load as pageLoad } from './+page.server';

const LIST = '/(admin)/admin/content/[schema]';

const posts = {
	name: 'posts',
	fields: [
		{ name: 'headline', field_type: 'text' },
		{ name: 'author', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'people' },
		{ name: 'reviewers', field_type: 'relation', relation_type: 'many_to_many', relation_to: 'people' },
		{ name: 'parent', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'posts' },
		{ name: 'tags', field_type: 'relation', relation_type: 'has_many', relation_to: 'tag' },
	],
};

function cookies(): Cookies {
	const jar: Record<string, string> = { '__Host-sys_session': 'tok' };
	return { get: (name: string) => jar[name], getAll: () => [], set: vi.fn(), delete: vi.fn(), serialize: vi.fn() } as unknown as Cookies;
}

function listed(input: string | URL | Request): Response {
	const u = new URL(String(input), 'http://localhost');
	const schema = u.searchParams.get('schema');
	const body = { data: [{ id: `${schema}-1`, title: `First ${schema}` }], total_count: schema === 'people' ? 900 : 1 };
	return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

/**
 * An address that records each read SvelteKit tracks. A server load reruns
 * when a URL property it read changes, and SvelteKit tracks href, pathname,
 * search, toString, toJSON and every searchParams read
 * (`make_trackable` in @sveltejs/kit's utils/url.js). The scheme is not
 * tracked, and the session client reads only that.
 */
function trackedUrl(href: string, reads: string[]): URL {
	const url = new URL(href);
	return new Proxy(url, {
		get(target, key) {
			if (['href', 'pathname', 'search', 'searchParams', 'toString', 'toJSON'].includes(String(key))) {
				reads.push(String(key));
			}
			const value = Reflect.get(target, key);
			return typeof value === 'function' ? value.bind(target) : value;
		},
	});
}

function event(routeId: string, fetch: typeof globalThis.fetch, reads: string[] = []) {
	return {
		fetch,
		cookies: cookies(),
		params: { schema: 'posts' },
		route: { id: routeId },
		url: trackedUrl('http://localhost/admin/content/posts?filters[headline][contains]=a&sort=title', reads),
	} as never;
}

type Choices = Record<string, { items: { id: string }[]; total: number; failed: boolean }> | null;

describe('the entry list layout reads the relation filter choices', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		rest.getSchema.mockImplementation(async (name: string) => {
			if (name === 'posts') return posts;
			// Tags is a has_many, so its type carries the key that points back.
			if (name === 'tag') return { name, fields: [{ name: 'post', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'posts' }] };
			return { name, fields: [] };
		});
	});

	it('reads each related content type once, however many fields point at it', async () => {
		const fetch = vi.fn(async (input: string | URL | Request) => listed(input));
		const data = (await load(event(LIST, fetch as never))) as { relationChoices: Promise<Choices> };
		const choices = await data.relationChoices;

		const asked = fetch.mock.calls.map((c) => new URL(String(c[0]), 'http://localhost'));
		const lists = asked.filter((u) => u.pathname === '/api/admin/content').map((u) => u.searchParams.get('schema'));
		expect(lists.sort()).toEqual(['people', 'posts', 'tag']);
		// A first page per type, never the whole collection.
		expect(asked.filter((u) => u.pathname === '/api/admin/content').map((u) => u.searchParams.get('limit'))).toEqual(['50', '50', '50']);
		// Each type's access is read once too, before any entry.
		const rights = asked
			.filter((u) => u.pathname === '/api/admin/content/access')
			.map((u) => u.searchParams.get('schema'));
		expect(rights.sort()).toEqual(['people', 'posts', 'tag']);
		expect(choices?.people).toMatchObject({ total: 900, failed: false, items: [{ id: 'people-1' }] });
		expect(choices?.posts).toMatchObject({ total: 1, failed: false });
		// Each related definition is read once, for the filter paths, and the list
		// has no assistant, so no entry carries a label for one.
		expect(rest.getSchema.mock.calls.map((c) => c[0]).sort()).toEqual(['people', 'posts', 'tag']);
		expect(choices?.people).not.toHaveProperty('assistantLabels');
	});

	it('returns the choices unawaited, so the list streams before they arrive', async () => {
		let release: (r: Response) => void = () => {};
		// The access reads answer, because the definitions wait for them.
		const fetch = vi.fn((input: string | URL | Request) =>
			String(input).includes('/content/access?')
				? Promise.resolve(listed(input))
				: new Promise<Response>((resolve) => (release = resolve)),
		);
		const data = (await load(event(LIST, fetch as never))) as unknown as { relationChoices: Promise<Choices> };

		expect(data.relationChoices).toBeInstanceOf(Promise);
		release(new Response('{}'));
	});

	it('depends on the content type and the route, never on the address', async () => {
		const reads: string[] = [];
		const fetch = vi.fn(async (input: string | URL | Request) => listed(input));
		const data = (await load(event(LIST, fetch as never, reads))) as { relationChoices: Promise<Choices> };
		await data.relationChoices;

		expect(reads).toEqual([]);
	});

	it('reads nothing for the entry pages under the list', async () => {
		const fetch = vi.fn(async (input: string | URL | Request) => listed(input));
		for (const route of [`${LIST}/[id]`, `${LIST}/new`]) {
			expect(await load(event(route, fetch as never))).toEqual({});
		}
		expect(fetch).not.toHaveBeenCalled();
		expect(rest.getSchema).not.toHaveBeenCalled();
	});

	it('says the choices failed, rather than offering none, when a read fails', async () => {
		const fetch = vi.fn(async (input: string | URL | Request) =>
			String(input).includes('schema=tag') ? new Response('nope', { status: 503 }) : listed(input),
		);
		const data = (await load(event(LIST, fetch as never))) as { relationChoices: Promise<Choices> };
		const choices = await data.relationChoices;
		expect(choices?.tag).toEqual({ items: [], total: 0, failed: true });

		rest.getSchema.mockRejectedValueOnce(new Error('down'));
		const unread = (await load(event(LIST, fetch as never))) as { relationChoices: Promise<Choices> };
		expect(await unread.relationChoices).toBeNull();
	});
});

describe('the entry list layout and its page share one read of the definitions', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		rest.getSchema.mockImplementation(async (name: string) => (name === 'posts' ? posts : { name, fields: [] }));
	});

	it('reads each definition and each access once in a request that runs both', async () => {
		const fetch = vi.fn(async (input: string | URL | Request) => listed(input));
		const request = new Request('http://localhost/admin/content/posts');
		const shared = (routeId: string) => ({ ...(event(routeId, fetch as never) as object), request, parent: async () => ({}) }) as never;
		const [layout] = await Promise.all([load(shared(LIST)), pageLoad(shared(LIST))]);
		await (layout as { relationChoices: Promise<Choices> }).relationChoices;

		expect(rest.getSchema.mock.calls.map((c) => c[0]).sort()).toEqual(['people', 'posts', 'tag']);
		const rights = fetch.mock.calls
			.map((c) => new URL(String(c[0]), 'http://localhost'))
			.filter((u) => u.pathname === '/api/admin/content/access')
			.map((u) => u.searchParams.get('schema'));
		expect(rights.sort()).toEqual(['people', 'posts', 'tag']);
	});
});

describe('the entry list layout reads the definitions a filter path reaches', () => {
	const defs: Record<string, unknown> = {
		posts: {
			name: 'posts',
			fields: [
				{ name: 'author', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'people' },
				{ name: 'tags', field_type: 'relation', relation_type: 'many_to_many', relation_to: 'tag' },
			],
		},
		people: {
			name: 'people',
			fields: [
				{ name: 'name', field_type: 'text' },
				{ name: 'company', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'companies' },
				{ name: 'mentor', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'people' },
			],
		},
		tag: { name: 'tag', fields: [{ name: 'slug', field_type: 'text' }] },
		companies: {
			name: 'companies',
			fields: [
				{ name: 'name', field_type: 'text' },
				{ name: 'country', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'countries' },
			],
		},
	};

	beforeEach(() => {
		vi.clearAllMocks();
		rest.getSchema.mockImplementation(async (name: string) => {
			if (name in defs) return defs[name];
			throw new Error('down');
		});
	});

	it('reads each type two relations deep once, and no further', async () => {
		const fetch = vi.fn(async (input: string | URL | Request) => listed(input));
		const data = (await load(event(LIST, fetch as never))) as {
			relatedSchemas: Record<string, unknown>;
			relationChoices: Promise<Choices>;
		};

		expect(rest.getSchema.mock.calls.map((c) => c[0]).sort()).toEqual(['companies', 'people', 'posts', 'tag']);
		expect(Object.keys(data.relatedSchemas).sort()).toEqual(['companies', 'people', 'posts', 'tag']);
		// Author, Company is a path that ends on a relation, so its entries are offered.
		const choices = await data.relationChoices;
		expect(Object.keys(choices ?? {}).sort()).toEqual(['companies', 'people', 'tag']);
	});

	it('leaves out a type whose definition read fails, and still returns the rest', async () => {
		const fetch = vi.fn(async (input: string | URL | Request) => listed(input));
		rest.getSchema.mockImplementation(async (name: string) => {
			if (name === 'people') throw new Error('refused');
			return defs[name];
		});
		const data = (await load(event(LIST, fetch as never))) as { relatedSchemas: Record<string, unknown> };

		expect(Object.keys(data.relatedSchemas).sort()).toEqual(['posts', 'tag']);
	});
});

describe('the entry list layout reads what the rules let the reader do', () => {
	const defs: Record<string, unknown> = {
		posts: {
			name: 'posts',
			fields: [
				{ name: 'headline', field_type: 'text' },
				{ name: 'secret', field_type: 'text' },
				{ name: 'author', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'people' },
				{ name: 'vault', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'vaults' },
			],
		},
		people: { name: 'people', fields: [{ name: 'name', field_type: 'text' }, { name: 'salary', field_type: 'number' }] },
		vaults: { name: 'vaults', fields: [{ name: 'code', field_type: 'text' }] },
	};
	const reported: Record<string, { hidden_fields: string[]; allowed_actions: string[] }> = {
		posts: { hidden_fields: ['secret'], allowed_actions: ['read', 'update'] },
		people: { hidden_fields: ['salary'], allowed_actions: ['read'] },
		// A rule that grants create alone: the type answers, and cannot be read.
		vaults: { hidden_fields: [], allowed_actions: ['create'] },
	};

	beforeEach(() => {
		vi.clearAllMocks();
		rest.getSchema.mockImplementation(async (name: string) => defs[name]);
	});

	function answer(input: string | URL | Request): Response {
		const url = new URL(String(input), 'http://localhost');
		const schema = url.searchParams.get('schema') ?? '';
		const body =
			url.pathname === '/api/admin/content/access'
				? { schema, ...reported[schema] }
				: { data: [{ id: `${schema}-1`, title: 'One' }], total_count: 1 };
		return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
	}

	it('takes hidden fields out of each definition and leaves out a type the reader may not read', async () => {
		const fetch = vi.fn(async (input: string | URL | Request) => answer(input));
		const data = (await load(event(LIST, fetch as never))) as {
			relatedSchemas: Record<string, { fields: { name: string }[] }>;
			access: Record<string, unknown>;
			relationChoices: Promise<Choices>;
		};

		expect(data.relatedSchemas.posts.fields.map((f) => f.name)).toEqual(['headline', 'author', 'vault']);
		expect(data.relatedSchemas.people.fields.map((f) => f.name)).toEqual(['name']);
		expect(data.relatedSchemas).not.toHaveProperty('vaults');
		expect(data.access.posts).toEqual({ hidden: ['secret'], actions: ['read', 'update'] });
		await data.relationChoices;
	});

	it('reads the access of a type with no entry, and keeps the list drawing when the read fails', async () => {
		const empty = vi.fn(async (input: string | URL | Request) => {
			const url = new URL(String(input), 'http://localhost');
			if (url.pathname === '/api/admin/content/access' && url.searchParams.get('schema') === 'people') {
				return new Response('{"error":"database error"}', { status: 503 });
			}
			const body =
				url.pathname === '/api/admin/content/access'
					? { schema: url.searchParams.get('schema'), allowed_actions: ['read'], hidden_fields: [] }
					: { data: [], total_count: 0 };
			return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
		});
		const data = (await load(event(LIST, empty as never))) as {
			relatedSchemas: Record<string, unknown>;
			access: Record<string, unknown>;
			relationChoices: Promise<Choices>;
		};

		expect(data.access.posts).toEqual({ hidden: [], actions: ['read'] });
		expect(data.access.people).toEqual({ hidden: [], actions: null });
		expect(data.relatedSchemas).toHaveProperty('people');
		await data.relationChoices;
	});
});
