import { afterEach, describe, it, expect, vi } from 'vitest';
import type { Cookies } from '@sveltejs/kit';

// The session client is left real and runs over the event's fetch, so every
// read and write lands in one call log with the headers it would send. It
// throws on a non-2xx: a fake that resolved whatever the engine answered would
// turn a refused write into a passing test.
vi.mock('#lib/server/authz.ts', async (importOriginal) => ({
	...((await importOriginal()) as object),
	requireUser: vi.fn(async () => ({ id: 'u1', email: 'admin@test.invalid' }) as never),
	stripProtectedFields: vi.fn((v: unknown) => v)
}));

vi.mock('@lyeve-labs/client-rest', () => ({
	getSchema: vi.fn(async () => ({ name: 'article', with_draft_publish: true, fields: [] }))
}));

import { isHttpError } from '@sveltejs/kit';
import { load, actions } from './+page.server';
import { getSchema } from '@lyeve-labs/client-rest';
import { buildFromData, extractM2MRelations, serialize, valuesDigest, type LinkChanges } from '#lib/utils/content-form.ts';
import type { PluginSet } from '#lib/plugins.ts';
import type { Gate } from '#lib/api/gate.ts';

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' }
	});
}

function mockCookies(): Cookies {
	return {
		get: vi.fn((name: string) => (name === '__Host-csrf' ? 'csrf-tok' : 'token'))
	} as unknown as Cookies;
}

const entry = { id: 'e1', created_at: '', updated_at: '', title: 'One', body: {}, status: 'draft' };

/**
 * Route fetch by path so the three concurrent calls in load do not depend on
 * the order they resolve in.
 */
function fetchWith(revisionsBody: unknown, revisionsStatus = 200) {
	return vi.fn(async (path: string) => {
		if (path.includes('/revisions')) return json(revisionsBody, revisionsStatus);
		if (path.includes('/api/admin/content?')) return json({ data: [] });
		return json(entry);
	}) as unknown as typeof globalThis.fetch;
}

const none: PluginSet = { state: 'named', running: [], withheld: [] };
const localized: PluginSet = { state: 'named', running: ['localization'], withheld: [] };

async function loadWith(revisionsBody: unknown, revisionsStatus = 200, plugins = none) {
	return (await load({
		fetch: fetchWith(revisionsBody, revisionsStatus),
		cookies: mockCookies(),
		params: { schema: 'article', id: 'e1' },
		parent: async () => ({ plugins })
	} as never)) as { revisions: unknown[]; localization: unknown };
}

describe('content editor load, publishing', () => {
	it('lets an admin and a super admin publish, and no other role', async () => {
		const canPublish = async (roles: string[]) =>
			((await load({
				fetch: fetchWith({ data: [], total: 0 }),
				cookies: mockCookies(),
				params: { schema: 'article', id: 'e1' },
				parent: async () => ({ plugins: none, user: { roles } })
			} as never)) as { canPublish: boolean }).canPublish;
		expect(await canPublish(['admin'])).toBe(true);
		expect(await canPublish(['super_admin'])).toBe(true);
		expect(await canPublish(['editor'])).toBe(false);
		expect(await canPublish(['viewer'])).toBe(false);
	});
});

describe('content editor load, translations', () => {
	it('reads nothing from the localization plugin while it does not run', async () => {
		const fetchFn = fetchWith({ data: [], total: 0 });
		await load({
			fetch: fetchFn,
			cookies: mockCookies(),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({ plugins: none })
		} as never);
		const paths = (fetchFn as unknown as { mock: { calls: [string][] } }).mock.calls.map((c) => c[0]);
		expect(paths.some((p) => p.includes('/translations') || p.includes('/localization/'))).toBe(false);
		expect((await loadWith({ data: [], total: 0 })).localization).toBeNull();
	});

	it('loads the locales and the entry\'s translations while the plugin runs', async () => {
		const fetchFn = vi.fn(async (path: string) => {
			if (path.includes('/localization/locales')) {
				return json({ default_locale: 'en', enabled_locales: ['en', 'fr'] });
			}
			if (path.includes('/translations')) {
				return json({ data: [{ locale: 'fr', title: 'Un', body: {}, translation_status: 'outdated' }], total: 1 });
			}
			if (path.includes('/revisions')) return json({ data: [], total: 0 });
			return json(entry);
		}) as unknown as typeof globalThis.fetch;
		const result = (await load({
			fetch: fetchFn,
			cookies: mockCookies(),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({ plugins: localized })
		} as never)) as { localization: { locales: unknown; translations: { locale: string }[]; gate: Gate | null } };
		expect(result.localization.gate).toBeNull();
		expect(result.localization.locales).toEqual({ default_locale: 'en', enabled_locales: ['en', 'fr'], fallback_chain: [] });
		expect(result.localization.translations.map((t) => t.locale)).toEqual(['fr']);
	});

	it('keeps the panel when the list of plugins could not be read, so text typed in it stays', async () => {
		const result = await loadWith({ data: [], total: 0 }, 200, { state: 'unread' });
		expect(result.localization).not.toBeNull();
	});

	it.each([
		['an outage', 503, { state: 'unavailable' }],
		['a plugin that does not run', 404, { state: 'absent' }],
		['a role that may not read them', 403, { state: 'forbidden' }],
		['a failed read', 500, { state: 'error', message: 'Could not load translations.' }],
	])('keeps the panel and tells %s apart', async (_, status, gate) => {
		const fetchFn = vi.fn(async (path: string) => {
			if (path.includes('/localization/') || path.includes('/translations')) return json({ error: 'x' }, status);
			if (path.includes('/revisions')) return json({ data: [], total: 0 });
			return json(entry);
		}) as unknown as typeof globalThis.fetch;
		const result = (await load({
			fetch: fetchFn,
			cookies: mockCookies(),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({ plugins: localized })
		} as never)) as { localization: { gate: Gate | null } };
		expect(result.localization.gate).toEqual(gate);
	});
});

describe('content editor load, revisions', () => {
	it('unwraps the paginated envelope the endpoint answers with', async () => {
		const result = await loadWith({ data: [{ id: 'r2' }, { id: 'r1' }], total: 2 });

		// Handed through whole, the page reads `.length` off the envelope, finds
		// undefined, and renders no History control for any entry.
		expect(Array.isArray(result.revisions)).toBe(true);
		expect(result.revisions).toHaveLength(2);
	});

	it('accepts a bare array as well as the envelope', async () => {
		const result = await loadWith([{ id: 'r1' }]);
		expect(result.revisions).toHaveLength(1);
	});

	it('says the history could not be read rather than failing the page when the call errors', async () => {
		const result = (await loadWith({ error: 'nope' }, 503)) as unknown as { revisions: unknown[]; revisionsFailed: boolean };
		expect(result.revisions).toEqual([]);
		expect(result.revisionsFailed).toBe(true);
	});

	it('reports no revisions when the envelope carries none', async () => {
		const result = (await loadWith({ data: [], total: 0 })) as unknown as { revisions: unknown[]; revisionsFailed: boolean };
		expect(result.revisions).toEqual([]);
		expect(result.revisionsFailed).toBe(false);
	});
});

describe('content editor load, the entry read', () => {
	async function entryAnswering(status: number) {
		const fetchFn = vi.fn(async (path: string) => {
			if (path.includes('/revisions')) return json({ data: [] });
			if (path.includes('/api/admin/content?')) return json({ data: [] });
			return json({ error: 'x' }, status);
		}) as unknown as typeof globalThis.fetch;
		return Promise.resolve(
			load({
				fetch: fetchFn,
				cookies: mockCookies(),
				params: { schema: 'article', id: 'e1' },
				parent: async () => ({ plugins: none })
			} as never),
		).catch((err: unknown) => err);
	}

	// The load starts every read at once. When the entry read fails, the load
	// throws its own error, and a read derived from the entry that nobody
	// awaits by then rejects with no handler: a server-side unhandled
	// rejection on every missing entry.
	it('leaves no read unsettled when the entry read fails', async () => {
		const unhandled: unknown[] = [];
		const note = (reason: unknown) => unhandled.push(reason);
		process.on('unhandledRejection', note);
		try {
			await entryAnswering(404);
			await new Promise((resolve) => setImmediate(resolve));
		} finally {
			process.off('unhandledRejection', note);
		}
		expect(unhandled).toEqual([]);
	});

	// The form shows and saves the schema's fields, which live in the body.
	// Meta is kept beside them, so a meta key named like a field must not
	// stand in for that field's value, or a save would copy it into the body.
	it('fills the form from the body and never from meta', async () => {
		const stored = {
			...entry,
			body: { contact: 'ada@example.com', summary: 'Hello' },
			meta: { contact: 'from meta', seo_title: 'Home' },
		};
		const fetchFn = vi.fn(async (path: string) => {
			if (path.includes('/revisions')) return json({ data: [] });
			if (path.includes('/api/admin/content?')) return json({ data: [] });
			return json(stored);
		}) as unknown as typeof globalThis.fetch;
		const out = (await load({
			fetch: fetchFn,
			cookies: mockCookies(),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({ plugins: none }),
		} as never)) as { item: { data: Record<string, unknown> } };
		expect(out.item.data).toEqual({ contact: 'ada@example.com', summary: 'Hello', title: 'One', _status: 'draft' });
	});

	const copied = '00000000-0000-0000-0000-000000000000';
	it.each([
		['the copy got a suffix', copied, 'about-3f9a', { slug: 'about' }, ['slug'], 'about-3f9a'],
		['both hold one slug', copied, 'about', { slug: 'about' }, ['slug'], ''],
		['only spaces around the field set them apart', copied, 'about', { slug: ' about ' }, ['slug'], ''],
		['only the accent encoding sets them apart', copied, 'caf\u{e9}', { slug: 'cafe\u{301}' }, ['slug'], ''],
		['the field is empty', copied, 'about', { slug: '' }, ['slug'], ''],
		['the body has no slug', copied, 'about', {}, ['slug'], ''],
		['the field holds no text', copied, 'about', { slug: 7 }, ['slug'], ''],
		['the content type declares no slug', copied, 'about-3f9a', { slug: 'about' }, ['title'], ''],
		['the engine left the slug out', copied, undefined, { slug: 'about' }, ['slug'], ''],
		['the entry was made in the console', 'u1', 'about-x7k2p9', { slug: 'about' }, ['slug'], ''],
	])('reads the slug of a copy when %s', async (_case, created_by, slug, body, declared, copySlug) => {
		vi.mocked(getSchema).mockResolvedValueOnce({ name: 'article', fields: declared.map((name) => ({ name, field_type: 'text' })) } as never);
		const fetchFn = vi.fn(async (path: string) => {
			if (path.includes('/revisions')) return json({ data: [] });
			if (path.includes('/api/admin/content?')) return json({ data: [] });
			return json({ ...entry, created_by, slug, body });
		}) as unknown as typeof globalThis.fetch;
		const out = (await load({
			fetch: fetchFn,
			cookies: mockCookies(),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({ plugins: none }),
		} as never)) as { item: { copySlug: string } };
		expect(out.item.copySlug).toBe(copySlug);
	});

	it('answers 404 when the engine says the entry does not exist', async () => {
		const thrown = await entryAnswering(404);
		expect(isHttpError(thrown) && thrown.status).toBe(404);
		// The error page shows the message only when it is a sentence.
		expect(isHttpError(thrown) && thrown.body.message).toBe('This entry no longer exists.');
	});

	it('reports an outage as an outage, never as an entry that is not there', async () => {
		const thrown = await entryAnswering(503);
		expect(isHttpError(thrown) && thrown.status).toBe(503);
	});

	it('reports a refused role as a refusal', async () => {
		const thrown = await entryAnswering(403);
		expect(isHttpError(thrown) && thrown.status).toBe(403);
	});

	it('names the content type the rules refuse', async () => {
		vi.mocked(getSchema).mockResolvedValueOnce({ name: 'article', display_name: 'Articles', fields: [] } as never);
		const thrown = await entryAnswering(403);
		expect(isHttpError(thrown) && thrown.body.message).toBe(
			'Your role cannot open entries of Articles. Ask a super admin if you need it.',
		);
		expect(isHttpError(thrown) && thrown.body.subject).toBe('Articles');
	});

	it('leaves the fields the rules hide out of the form, and keeps the actions they allow', async () => {
		vi.mocked(getSchema).mockResolvedValueOnce({
			name: 'article',
			fields: [
				{ name: 'headline', field_type: 'text' },
				{ name: 'secret', field_type: 'text', required: true },
			],
		} as never);
		const masked = { ...entry, body: { headline: 'Hi' }, hidden_fields: ['secret'], allowed_actions: ['read'] };
		const fetchFn = vi.fn(async (path: string) => {
			if (path.includes('/revisions')) return json({ data: [] });
			if (path.includes('/api/admin/content?')) return json({ data: [] });
			return json(masked);
		}) as unknown as typeof globalThis.fetch;
		const out = (await load({
			fetch: fetchFn,
			cookies: mockCookies(),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({ plugins: none }),
		} as never)) as { schemaDef: { fields: { name: string }[] }; access: unknown };
		expect(out.schemaDef.fields.map((f) => f.name)).toEqual(['headline']);
		expect(out.access).toEqual({ hidden: ['secret'], actions: ['read'] });
	});

	it('reads the type\'s access beside the entry, and lets the entry\'s report decide the actions', async () => {
		vi.mocked(getSchema).mockResolvedValueOnce({
			name: 'article',
			fields: [
				{ name: 'headline', field_type: 'text' },
				{ name: 'secret', field_type: 'text' },
			],
		} as never);
		const paths: string[] = [];
		const fetchFn = vi.fn(async (path: string) => {
			paths.push(path);
			if (path.includes('/content/access?')) {
				return json({ schema: 'article', hidden_fields: ['secret'], allowed_actions: ['read', 'update'] });
			}
			if (path.includes('/revisions')) return json({ data: [] });
			if (path.includes('/api/admin/content?')) return json({ data: [] });
			return json({ ...entry, allowed_actions: ['read'] });
		}) as unknown as typeof globalThis.fetch;
		const out = (await load({
			fetch: fetchFn,
			cookies: mockCookies(),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({ plugins: none }),
		} as never)) as { schemaDef: { fields: { name: string }[] }; access: unknown };
		expect(paths.some((p) => p.endsWith('/api/admin/content/access?schema=article'))).toBe(true);
		expect(out.schemaDef.fields.map((f) => f.name)).toEqual(['headline']);
		expect(out.access).toEqual({ hidden: ['secret'], actions: ['read'] });
	});
});

/** An entry id, the nth of a run. */
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const authorAndTags = {
	name: 'article',
	fields: [
		{ name: 'author', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'author' },
		{ name: 'tags', field_type: 'relation', relation_type: 'many_to_many', relation_to: 'tag' },
	],
} as never;

const tagsOnly = {
	name: 'article',
	fields: [{ name: 'tags', field_type: 'relation', relation_type: 'many_to_many', relation_to: 'tag' }],
} as never;

const ids = (q: URLSearchParams) => q.getAll('filters[id][in]');

/**
 * The content engine for the pickers: a first page of one entry per related
 * type, the entries in `titles` found by the id filter or by id, and every
 * other id gone. `filter` and `byId` replace the answer of those reads, to
 * refuse them.
 */
function heldEngine(
	titles: Record<string, string>,
	{ filter, byId, delay = 0 }: { filter?: Response; byId?: Response; delay?: number } = {},
) {
	const lists: URLSearchParams[] = [];
	const read: string[] = [];
	let open = 0;
	let most = 0;
	const first: Record<string, { data: { id: string; title: string }[]; total_count: number }> = {
		author: { data: [{ id: 'a1', title: 'Ada' }], total_count: 900 },
		tag: { data: [{ id: 't1', title: 'One' }], total_count: 300 },
	};
	async function answer(path: string): Promise<Response | undefined> {
		const url = new URL(path, 'http://localhost');
		if (url.pathname === '/api/admin/content') {
			lists.push(url.searchParams);
			const wanted = ids(url.searchParams);
			if (wanted.length === 0) return json(first[url.searchParams.get('schema') ?? '']);
			if (filter) return filter.clone();
			// The engine answers its ids in lower case, whatever case they were asked in.
			const found = wanted.map((id) => id.toLowerCase()).filter((id) => id in titles);
			return json({ data: found.map((id) => ({ id, title: titles[id] })) });
		}
		const one = /^\/api\/admin\/content\/([0-9a-fA-F-]{36}|legacy-\d+)$/.exec(url.pathname)?.[1];
		if (!one) return undefined;
		read.push(one);
		open++;
		most = Math.max(most, open);
		if (delay) await new Promise((settle) => setTimeout(settle, delay));
		open--;
		if (byId) return byId.clone();
		return one in titles ? json({ id: one, title: titles[one] }) : json({ error: 'x' }, 404);
	}
	return { answer, lists: () => lists, byId: () => read, most: () => most };
}

/** The editor's fetch: the entry holds `links`, the to-one ones in its body and the rest as relationships. */
function linkedFetch(engine: ReturnType<typeof heldEngine>, links: Record<string, string | string[]>) {
	const body = Object.fromEntries(
		Object.entries(links).flatMap(([name, held]) => (typeof held === 'string' ? [[`${name}_id`, held]] : [])),
	);
	const related = Object.values(links)
		.flatMap((held) => (Array.isArray(held) ? held : []))
		.map((target_id, i) => ({ id: `r${i}`, target_id }));
	return vi.fn(async (path: string) => {
		const engineAnswer = await engine.answer(path);
		if (engineAnswer) return engineAnswer;
		if (path.includes('/relationships?')) return json({ data: related });
		if (path.includes('/revisions')) return json({ data: [] });
		return json({ ...entry, body });
	}) as unknown as typeof globalThis.fetch;
}

describe('content editor load, relation pickers', () => {
	it('says when a related collection is larger than the picker, and when its read failed', async () => {
		const { getSchema } = await import('@lyeve-labs/client-rest');
		vi.mocked(getSchema).mockResolvedValueOnce({
			name: 'article',
			fields: [
				{ name: 'author', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'author' },
				{ name: 'tags', field_type: 'relation', relation_type: 'many_to_many', relation_to: 'tag' },
			],
		} as never);
		const fetchFn = vi.fn(async (path: string) => {
			if (path.includes('schema=author')) return json({ data: [{ id: 'a1', title: 'Ada' }], total_count: 900 });
			if (path.includes('schema=tag')) return json({ error: 'x' }, 503);
			if (path.includes('/revisions')) return json({ data: [] });
			return json(entry);
		}) as unknown as typeof globalThis.fetch;
		const result = (await load({
			fetch: fetchFn,
			cookies: mockCookies(),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({ plugins: none })
		} as never)) as unknown as { relations: Record<string, { items: unknown[]; total: number; failed: boolean }> };

		expect(result.relations.author.total).toBe(900);
		expect(result.relations.author.items).toHaveLength(1);
		expect(result.relations.tag.failed).toBe(true);
	});

	it('reads a first page of 50 per related type, and the stored relations past it in one id-filtered read per type', async () => {
		const { getSchema } = await import('@lyeve-labs/client-rest');
		vi.mocked(getSchema).mockResolvedValueOnce(authorAndTags);
		const engine = heldEngine({ [uid(9)]: 'Grace', [uid(7)]: 'Seven' });
		const fetchFn = linkedFetch(engine, { author: uid(9), tags: [uid(7), 't1', uid(8)] });
		const result = (await load({
			fetch: fetchFn,
			cookies: mockCookies(),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({ plugins: none })
		} as never)) as unknown as {
			relations: Record<string, { items: { id: string; data: { title: string } }[]; total: number }>;
		};

		const lists = engine.lists();
		expect(lists.filter((q) => !q.has('filters[id][in]')).map((q) => Number(q.get('limit')))).toEqual([50, 50]);
		// One read per type for the links past the page, and none by id.
		expect(lists.filter((q) => q.get('schema') === 'author' && q.has('filters[id][in]')).map(ids)).toEqual([[uid(9)]]);
		expect(lists.filter((q) => q.get('schema') === 'tag' && q.has('filters[id][in]')).map(ids)).toEqual([[uid(7), uid(8)]]);
		expect(engine.byId()).toEqual([]);
		// The stored author and the stored tag outside the page keep their titles.
		expect(result.relations.author.items.map((e) => [e.id, e.data.title])).toEqual([['a1', 'Ada'], [uid(9), 'Grace']]);
		// One that no longer exists keeps its id, so the picker names it by its short id.
		expect(result.relations.tag.items.map((e) => [e.id, e.data.title])).toEqual([['t1', 'One'], [uid(7), 'Seven'], [uid(8), '']]);
		expect(result.relations.author.total).toBe(900);
	});

	it('reads the links past the page in chunks of 50 ids', async () => {
		const { getSchema } = await import('@lyeve-labs/client-rest');
		vi.mocked(getSchema).mockResolvedValueOnce(tagsOnly);
		const held = Array.from({ length: 120 }, (_, i) => uid(i));
		const engine = heldEngine(Object.fromEntries(held.map((id) => [id, `Tag ${id.slice(-3)}`])));
		const result = (await load({
			fetch: linkedFetch(engine, { tags: held }),
			cookies: mockCookies(),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({ plugins: none })
		} as never)) as unknown as { relations: Record<string, { items: { id: string; data: { title: string } }[] }> };

		const chunks = engine.lists().filter((q) => q.has('filters[id][in]'));
		expect(chunks.map((q) => ids(q).length)).toEqual([50, 50, 20]);
		expect(chunks.every((q) => q.get('limit') === '50')).toBe(true);
		expect(engine.byId()).toEqual([]);
		expect(result.relations.tag.items).toHaveLength(121);
		expect(result.relations.tag.items.find((e) => e.id === uid(119))?.data.title).toBe('Tag 119');
	});

	it('draws the choices as failed when the id-filtered read failed', async () => {
		const { getSchema } = await import('@lyeve-labs/client-rest');
		vi.mocked(getSchema).mockResolvedValueOnce(tagsOnly);
		const engine = heldEngine({}, { filter: json({ error: 'x' }, 503) });
		const result = (await load({
			fetch: linkedFetch(engine, { tags: [uid(8)] }),
			cookies: mockCookies(),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({ plugins: none })
		} as never)) as unknown as { relations: Record<string, { items: unknown[]; failed: boolean }> };

		expect(result.relations.tag).toEqual({ items: [], total: 0, failed: true });
		expect(engine.byId()).toEqual([]);
	});

	it('names the related type when the role may not view its entries', async () => {
		const { getSchema } = await import('@lyeve-labs/client-rest');
		const tags = { name: 'tag', display_name: 'Tags', fields: [] } as never;
		// The assistant's labels read the definition too.
		vi.mocked(getSchema).mockResolvedValueOnce(tagsOnly).mockResolvedValueOnce(tags).mockResolvedValueOnce(tags);
		const engine = heldEngine({}, { filter: json({ code: 'forbidden', error: 'permission denied' }, 403) });
		const result = (await load({
			fetch: linkedFetch(engine, { tags: [uid(8)] }),
			cookies: mockCookies(),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({ plugins: none })
		} as never)) as unknown as { relations: Record<string, unknown> };

		expect(result.relations.tag).toEqual({ items: [], total: 0, failed: true, refused: 'Tags' });
	});

	it('draws the choices as failed when the id filter refuses the ids for another reason, and reads none by id', async () => {
		const { getSchema } = await import('@lyeve-labs/client-rest');
		vi.mocked(getSchema).mockResolvedValueOnce(tagsOnly);
		const engine = heldEngine({}, { filter: json({ error: 'filters[id][in] takes at most 50 values' }, 400) });
		const result = (await load({
			fetch: linkedFetch(engine, { tags: [uid(8)] }),
			cookies: mockCookies(),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({ plugins: none })
		} as never)) as unknown as { relations: Record<string, { items: unknown[]; failed: boolean }> };

		expect(result.relations.tag).toEqual({ items: [], total: 0, failed: true });
		expect(engine.byId()).toEqual([]);
	});

	it('never sends a held id that is not an entry id, and names it by its id', async () => {
		const { getSchema } = await import('@lyeve-labs/client-rest');
		vi.mocked(getSchema).mockResolvedValueOnce(tagsOnly);
		const engine = heldEngine({ [uid(7)]: 'Seven' });
		const result = (await load({
			fetch: linkedFetch(engine, { tags: ['legacy-7', uid(7)] }),
			cookies: mockCookies(),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({ plugins: none })
		} as never)) as unknown as { relations: Record<string, { items: { id: string; data: { title: string } }[] }> };

		expect(engine.lists().filter((q) => q.has('filters[id][in]')).map(ids)).toEqual([[uid(7)]]);
		expect(engine.byId()).toEqual([]);
		expect(result.relations.tag.items.map((e) => [e.id, e.data.title])).toEqual([['t1', 'One'], ['legacy-7', ''], [uid(7), 'Seven']]);
	});

	it('keeps the title of a held id stored in upper case', async () => {
		const { getSchema } = await import('@lyeve-labs/client-rest');
		vi.mocked(getSchema).mockResolvedValueOnce(tagsOnly);
		const lower = 'abcdef00-0000-4000-8000-00000000000a';
		const engine = heldEngine({ [lower]: 'Ten' });
		const held = lower.toUpperCase();
		const result = (await load({
			fetch: linkedFetch(engine, { tags: [held] }),
			cookies: mockCookies(),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({ plugins: none })
		} as never)) as unknown as { relations: Record<string, { items: { id: string; data: { title: string } }[] }> };

		expect(engine.lists().filter((q) => q.has('filters[id][in]')).map(ids)).toEqual([[held]]);
		expect(result.relations.tag.items.find((e) => e.id === held)?.data.title).toBe('Ten');
	});

	describe('on an engine whose content list has no id filter', () => {
		const lacking = () => json({ error: 'unknown filter key: id' }, 400);

		it('reads the links past the page by id instead', async () => {
			const { getSchema } = await import('@lyeve-labs/client-rest');
			vi.mocked(getSchema).mockResolvedValueOnce(authorAndTags);
			const engine = heldEngine({ [uid(9)]: 'Grace', [uid(7)]: 'Seven' }, { filter: lacking() });
			const result = (await load({
				fetch: linkedFetch(engine, { author: uid(9), tags: [uid(7), 't1', uid(8), 'legacy-7'] }),
				cookies: mockCookies(),
				params: { schema: 'article', id: 'e1' },
				parent: async () => ({ plugins: none })
			} as never)) as unknown as {
				relations: Record<string, { items: { id: string; data: { title: string } }[] }>;
			};

			expect(engine.byId().sort()).toEqual([uid(7), uid(8), uid(9)].sort());
			expect(result.relations.author.items.map((e) => [e.id, e.data.title])).toEqual([['a1', 'Ada'], [uid(9), 'Grace']]);
			expect(result.relations.tag.items.map((e) => [e.id, e.data.title])).toEqual([
				['t1', 'One'],
				[uid(7), 'Seven'],
				[uid(8), ''],
				['legacy-7', ''],
			]);
		});

		it('reads at most 50 of them, a few at a time', async () => {
			const { getSchema } = await import('@lyeve-labs/client-rest');
			vi.mocked(getSchema).mockResolvedValueOnce(tagsOnly);
			const held = Array.from({ length: 120 }, (_, i) => uid(i));
			const engine = heldEngine(Object.fromEntries(held.map((id) => [id, `Tag ${id.slice(-3)}`])), {
				filter: lacking(),
				delay: 1,
			});
			const result = (await load({
				fetch: linkedFetch(engine, { tags: held }),
				cookies: mockCookies(),
				params: { schema: 'article', id: 'e1' },
				parent: async () => ({ plugins: none })
			} as never)) as unknown as {
				relations: Record<string, { items: { id: string; data: { title: string } }[] }>;
			};

			expect(engine.byId()).toHaveLength(50);
			expect(engine.most()).toBeLessThanOrEqual(8);
			// Every link still has an option, and the ones past the cap are named by id.
			const items = result.relations.tag.items;
			expect(items).toHaveLength(121);
			expect(items.find((e) => e.id === uid(0))?.data.title).toBe('Tag 000');
			expect(items.find((e) => e.id === uid(119))?.data.title).toBe('');
		});

		it('draws the choices as failed when a read by id failed', async () => {
			const { getSchema } = await import('@lyeve-labs/client-rest');
			vi.mocked(getSchema).mockResolvedValueOnce(tagsOnly);
			const engine = heldEngine({}, { filter: lacking(), byId: json({ error: 'x' }, 503) });
			const result = (await load({
				fetch: linkedFetch(engine, { tags: [uid(8)] }),
				cookies: mockCookies(),
				params: { schema: 'article', id: 'e1' },
				parent: async () => ({ plugins: none })
			} as never)) as unknown as { relations: Record<string, { items: unknown[]; failed: boolean }> };

			expect(result.relations.tag).toEqual({ items: [], total: 0, failed: true });
		});
	});

	it('hands the media picker null when the library could not be read', async () => {
		const { getSchema } = await import('@lyeve-labs/client-rest');
		vi.mocked(getSchema).mockResolvedValueOnce({
			name: 'article',
			fields: [{ name: 'cover', field_type: 'media' }],
		} as never);
		const fetchFn = vi.fn(async (path: string) => {
			if (path.includes('/api/admin/media')) return json({ error: 'x' }, 503);
			if (path.includes('/revisions')) return json({ data: [] });
			return json(entry);
		}) as unknown as typeof globalThis.fetch;
		const result = (await load({
			fetch: fetchFn,
			cookies: mockCookies(),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({ plugins: none })
		} as never)) as unknown as { mediaChoices: unknown };

		expect(result.mediaChoices).toBeNull();
	});

	it('asks for the media choices without waiting for the relation choices', async () => {
		const { getSchema } = await import('@lyeve-labs/client-rest');
		vi.mocked(getSchema).mockResolvedValueOnce({
			name: 'article',
			fields: [
				{ name: 'cover', field_type: 'media' },
				{ name: 'author', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'people' },
			],
		} as never);
		const seen: string[] = [];
		const fetchFn = vi.fn(async (path: string) => {
			if (path.includes('/api/admin/media')) {
				seen.push('media asked');
				return json({ data: [] });
			}
			if (path.includes('schema=people')) {
				await new Promise((resolve) => setTimeout(resolve, 20));
				seen.push('relation answered');
				return json({ data: [] });
			}
			if (path.includes('/revisions')) return json({ data: [] });
			return json(entry);
		}) as unknown as typeof globalThis.fetch;
		await load({
			fetch: fetchFn,
			cookies: mockCookies(),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({ plugins: none })
		} as never);

		expect(seen.indexOf('media asked')).toBeGreaterThanOrEqual(0);
		expect(seen.indexOf('media asked')).toBeLessThan(seen.indexOf('relation answered'));
	});

	it('flattens the row columns into the one data object the panel reads', async () => {
		// A revision carries title, body, meta and status as separate columns.
		// Passed through as they arrive, `data` is absent, and the panel's
		// summary calls Object.keys on it, which throws during hydration and
		// leaves the History control toggling nothing.
		const result = await loadWith({
			data: [
				{
					id: 'r1',
					revision_num: 2,
					created_at: '2026-01-01T00:00:00Z',
					created_by: 'u1',
					title: 'Two',
					body: { body: 'v2' },
					meta: { locale: 'en' },
					status: 'published'
				}
			],
			total: 1
		});

		expect(result.revisions[0]).toEqual({
			id: 'r1',
			revision_num: 2,
			created_at: '2026-01-01T00:00:00Z',
			created_by: 'u1',
			data: { body: 'v2', title: 'Two', locale: 'en', _status: 'published' }
		});
	});

	it('gives a row with no body an empty data object rather than none', async () => {
		const result = await loadWith({ data: [{ id: 'r1', revision_num: 1 }], total: 1 });
		const rev = result.revisions[0] as { data: Record<string, unknown> };
		expect(rev.data).toEqual({ _status: 'published' });
	});
});

// save: many_to_many reconcile

interface Call {
	method: string;
	path: string;
	body?: string;
	csrf?: string;
}

/**
 * A fetch that records what the action asked for and answers the relationship
 * listing with `held`.
 */
function relationFetch(held: { id: string; target_id: string }[]) {
	const calls: Call[] = [];
	const fn = vi.fn(async (path: string, init?: RequestInit) => {
		calls.push({
			method: init?.method ?? 'GET',
			path,
			body: typeof init?.body === 'string' ? init.body : undefined,
			csrf: (init?.headers as Record<string, string> | undefined)?.['X-CSRF-Token']
		});
		if (path.includes('/relationships?')) return json({ data: held, total: held.length });
		return json({ ok: true });
	}) as unknown as typeof globalThis.fetch;
	return { fn, calls };
}

function saveEvent(
	fetchFn: typeof globalThis.fetch,
	m2m: Record<string, LinkChanges>,
	address = 'http://localhost/admin/content/article/e1?/save',
) {
	const fd = new FormData();
	fd.set('data', JSON.stringify({ title: 'One' }));
	fd.set('m2m_relations', JSON.stringify(m2m));
	return {
		fetch: fetchFn,
		cookies: mockCookies(),
		url: new URL(address),
		params: { schema: 'article', id: 'e1' },
		request: { formData: async () => fd }
	} as never;
}

async function runSave(event: never) {
	// A successful save ends in a redirect, which SvelteKit throws.
	try {
		const result = await actions.save(event);
		return result as { data?: { error?: string } } | undefined;
	} catch (e) {
		const err = e as { status?: number; location?: string };
		if (err.status === 303) return undefined;
		throw e;
	}
}

describe('content editor load, many_to_many links', () => {
	const linked = {
		name: 'article',
		fields: [
			{ name: 'tags', field_type: 'relation', relation_type: 'many_to_many', relation_to: 'tag' },
			{ name: 'topics', field_type: 'relation', relation_type: 'many_to_many', relation_to: 'topic' },
		],
	};

	type Loaded = { item: { data: Record<string, unknown> }; linksFailed: string[] };

	async function loadLinks(answer: (field: string) => Response): Promise<Loaded> {
		vi.mocked(getSchema).mockResolvedValueOnce(linked as never);
		const fetchFn = vi.fn(async (path: string) => {
			const field = /\/relationships\?field=([^&]+)/.exec(path)?.[1];
			if (field) return answer(field);
			if (path.includes('/revisions')) return json({ data: [] });
			if (path.includes('/api/admin/content?')) return json({ data: [] });
			return json(entry);
		}) as unknown as typeof globalThis.fetch;
		return (await load({
			fetch: fetchFn,
			cookies: mockCookies(),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({ plugins: none })
		} as never)) as unknown as Loaded;
	}

	it('opens each many_to_many field with the links the entry holds', async () => {
		const result = await loadLinks((field) =>
			field === 'tags'
				? json({ data: [{ id: 'r1', target_id: 't2' }, { id: 'r2', target_id: 't1' }], total_count: 2 })
				: json({ data: [], total_count: 0 }),
		);

		// The body holds no link. A picker seeded from the body alone opens
		// empty, and the save that follows deletes every link the entry has.
		expect(result.item.data.tags).toEqual(['t2', 't1']);
		expect(result.item.data.topics).toEqual([]);
		expect(result.linksFailed).toEqual([]);
		const values = buildFromData(linked.fields as never, result.item.data);
		expect(extractM2MRelations(linked.fields as never, values)).toEqual([
			{ fieldName: 'tags', ids: ['t2', 't1'] },
			{ fieldName: 'topics', ids: [] },
		]);
	});

	it('names a field whose links could not be read and leaves its value unset', async () => {
		const result = await loadLinks((field) =>
			field === 'tags' ? json({ error: 'x' }, 503) : json({ data: [{ id: 'r3', target_id: 'p1' }] }),
		);

		expect(result.linksFailed).toEqual(['tags']);
		expect(result.item.data).not.toHaveProperty('tags');
		expect(result.item.data.topics).toEqual(['p1']);
	});

	it('names a field whose links came back in a shape it cannot read', async () => {
		const result = await loadLinks(() => json({ id: 'e1', body: {} }));

		expect(result.linksFailed).toEqual(['tags', 'topics']);
		expect(result.item.data).not.toHaveProperty('tags');
	});
});

describe('content editor load, has_one and has_many entries', () => {
	const posts = {
		name: 'posts',
		fields: [
			{ name: 'title', field_type: 'text' },
			{ name: 'comments', field_type: 'relation', relation_type: 'has_many', relation_to: 'comments' },
		],
	};
	const comments = {
		name: 'comments',
		fields: [{ name: 'post', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'posts' }],
	};

	type Inverse = Record<string, unknown>;

	afterEach(() => {
		vi.mocked(getSchema).mockImplementation(
			async () => ({ name: 'article', with_draft_publish: true, fields: [] }) as never,
		);
	});

	async function loadInverse(
		target: unknown,
		answer: (path: string) => Response,
		source: unknown = posts,
	): Promise<{ inverse: Inverse; paths: string[] }> {
		vi.mocked(getSchema).mockImplementation((async (name: string) => {
			if (name === 'posts') return source;
			if (target instanceof Error) throw target;
			return target;
		}) as never);
		const fetchFn = vi.fn(async (path: string) => {
			if (path.includes('schema=comments') && path.includes('filters')) return answer(path);
			if (path.includes('/revisions')) return json({ data: [] });
			if (path.includes('/api/admin/content?')) return json({ data: [] });
			return json(entry);
		});
		const result = (await load({
			fetch: fetchFn as unknown as typeof globalThis.fetch,
			cookies: mockCookies(),
			params: { schema: 'posts', id: 'p1' },
			parent: async () => ({ plugins: none })
		} as never)) as unknown as { inverse: Inverse };
		return { inverse: result.inverse, paths: fetchFn.mock.calls.map((c) => decodeURIComponent(String(c[0]))) };
	}

	it('reads the first entries that point back, through the belongs_to the target declares', async () => {
		const { inverse, paths } = await loadInverse(comments, () =>
			json({ data: [{ id: 'c1', title: 'First' }, { id: 'c2', body: { name: 'Second' } }], total_count: 45 }),
		);

		const read = paths.find((p) => p.includes('schema=comments') && p.includes('filters'));
		expect(read).toContain('filters[post][eq]=p1');
		expect(read).toContain('limit=20');
		expect(inverse.comments).toEqual({
			state: 'read',
			items: [
				{ id: 'c1', label: 'First', href: '/admin/content/comments/c1' },
				{ id: 'c2', label: 'Second', href: '/admin/content/comments/c2' },
			],
			total: 45,
			listHref: '/admin/content/comments?filters%5Bpost%5D%5Beq%5D=p1',
		});
	});

	it('reads only the newest entry of a has_one, the one populate serves', async () => {
		const withSummary = {
			name: 'posts',
			fields: [{ name: 'summary', field_type: 'relation', relation_type: 'has_one', relation_to: 'comments' }],
		};
		const { inverse, paths } = await loadInverse(
			comments,
			() => json({ data: [{ id: 'c2', title: 'New summary' }], total_count: 2 }),
			withSummary,
		);

		const read = paths.find((p) => p.includes('schema=comments') && p.includes('filters'));
		expect(read).toContain('filters[post][eq]=p1');
		expect(read).toContain('limit=1');
		expect(read).toContain('sort=-created_at');
		expect(inverse.summary).toEqual({
			state: 'read',
			items: [{ id: 'c2', label: 'New summary', href: '/admin/content/comments/c2' }],
			total: 1,
			listHref: null,
		});
	});

	it('links to the list only when there are more entries than it shows', async () => {
		const { inverse } = await loadInverse(comments, () => json({ data: [{ id: 'c1', title: 'First' }], total_count: 1 }));
		expect(inverse.comments).toMatchObject({ state: 'read', total: 1, listHref: null });
	});

	it('says a read that failed failed', async () => {
		const { inverse } = await loadInverse(comments, () => json({ error: 'x' }, 503));
		expect(inverse.comments).toEqual({ state: 'failed' });
	});

	// A reload cannot change what the reader's role may read, so the panel is
	// told the role refused and names the type.
	it('says the reader\'s role refused the entries of the target type', async () => {
		const { inverse } = await loadInverse({ ...comments, display_name: 'Comments' }, () => json({ error: 'forbidden' }, 403));
		expect(inverse.comments).toEqual({ state: 'forbidden', type: 'Comments' });
	});

	it('says the reader\'s role refused the target type itself', async () => {
		const { ApiError } = await import('@lyeve-labs/client');
		const { inverse } = await loadInverse(new ApiError(403, 'forbidden'), () => json({ data: [] }));
		expect(inverse.comments).toEqual({ state: 'forbidden', type: 'comments' });
	});

	it('says a target type that could not be read failed', async () => {
		const { ApiError } = await import('@lyeve-labs/client');
		const { inverse } = await loadInverse(new ApiError(503, 'down'), () => json({ data: [] }));
		expect(inverse.comments).toEqual({ state: 'failed' });
	});

	it('reads nothing for a relation with no key to read', async () => {
		const bare = { name: 'comments', fields: [{ name: 'title', field_type: 'text' }] };
		const { inverse, paths } = await loadInverse(bare, () => json({ data: [] }));
		expect(inverse.comments).toEqual({ state: 'unresolved' });
		expect(paths.some((p) => p.includes('schema=comments') && p.includes('filters'))).toBe(false);
	});
});

describe('content editor save, the way back', () => {
	it('returns to the list the entry was opened from, its view, search and page kept', async () => {
		const { fn } = relationFetch([]);
		const event = saveEvent(fn, {}, 'http://localhost/admin/content/article/e1?q=launch&status=draft&offset=50&/save');
		let location = '';
		try {
			await actions.save(event);
		} catch (e) {
			const err = e as { status?: number; location?: string };
			if (err.status !== 303) throw e;
			location = err.location ?? '';
		}
		expect(location).toBe('/admin/content/article?q=launch&status=draft&offset=50');
	});
});

describe('content editor save, many_to_many fields', () => {
	it('adds the newly selected targets and removes the deselected ones', async () => {
		const { fn, calls } = relationFetch([
			{ id: 'rel-keep', target_id: 't1' },
			{ id: 'rel-drop', target_id: 't2' }
		]);

		const failure = await runSave(saveEvent(fn, { tags: { add: ['t3'], remove: ['t2'] } }));
		expect(failure, 'a save carrying a many_to_many field must not fail').toBeUndefined();

		const deletes = calls.filter((c) => c.method === 'DELETE');
		expect(deletes.map((c) => c.path)).toEqual([
			'/api/admin/content/e1/relationships/rel-drop'
		]);

		// Both writes carry the double-submit token. Without it the engine answers
		// 403 to a same-origin call, and every save of a many_to_many field fails
		// for a reason that names the content route rather than the caller.
		for (const call of [...deletes, ...calls.filter((c) => c.method === 'POST')]) {
			expect(call.csrf, `${call.method} ${call.path} must carry the CSRF token`).toBe(
				'csrf-tok'
			);
		}

		const posts = calls.filter((c) => c.method === 'POST');
		expect(posts).toHaveLength(1);
		expect(JSON.parse(posts[0].body ?? '{}')).toMatchObject({
			target_id: 't3',
			field_name: 'tags',
			rel_type: 'many_to_many'
		});
	});

	it('never names a field where the route expects a relationship id', async () => {
		const { fn, calls } = relationFetch([]);
		await runSave(saveEvent(fn, { tags: { add: ['t1'], remove: [] } }));

		// A PUT of the whole set to .../relationships/tags answers `invalid UUID
		// for parameter "relID"` and fails every save of an entry carrying a
		// many_to_many field.
		expect(calls.some((c) => c.path.endsWith('/relationships/tags'))).toBe(false);
		expect(calls.some((c) => c.method === 'PUT' && c.path.includes('/relationships'))).toBe(false);
	});

	it('reports a link whose answer was lost instead of redirecting as a success', async () => {
		const fn = vi.fn(async (path: string, init?: RequestInit) => {
			if (path.includes('/relationships?')) return json({ data: [], total: 0 });
			if (init?.method === 'POST') return json({ error: 'failed to create relationship' }, 503);
			return json({ ok: true });
		}) as unknown as typeof globalThis.fetch;

		const failure = await runSave(saveEvent(fn, { tags: { add: ['t1'], remove: [] } }));

		expect(failure?.data?.error).toBe('Entry saved. Check whether the links in tags were saved, then try again.');
	});

	it('writes nothing for a link another client already added', async () => {
		const { fn, calls } = relationFetch([{ id: 'rel-1', target_id: 't1' }]);
		await runSave(saveEvent(fn, { tags: { add: ['t1'], remove: [] } }));

		expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(0);
		expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
	});
});


// restore: the rollback payload

/** A restore post. An enhanced one carries the header SvelteKit's enhance sends. */
function restoreEvent(fetchFn: typeof globalThis.fetch, revNum: string, enhanced = true) {
	const fd = new FormData();
	fd.set('rev_num', revNum);
	return {
		fetch: fetchFn,
		cookies: mockCookies(),
		url: new URL('http://localhost/admin/content/article/e1?/restore'),
		params: { schema: 'article', id: 'e1' },
		request: { formData: async () => fd, headers: new Headers(enhanced ? { 'x-sveltekit-action': 'true' } : {}) }
	} as never;
}

async function runRestore(event: never) {
	try {
		return (await actions.restore(event)) as { data?: { error?: string }; restored?: number } | undefined;
	} catch (e) {
		const err = e as { status?: number };
		if (err.status === 303) return undefined;
		throw e;
	}
}

describe('content editor save, a schema refusal', () => {
	// The plugin answers a value the schema refuses with an errors array and no
	// error key. Relayed as the client's message, the banner showed the JSON.
	it('marks each refused field and keeps the body out of the banner', async () => {
		const { getSchema } = await import('@lyeve-labs/client-rest');
		vi.mocked(getSchema).mockResolvedValueOnce({
			name: 'article',
			fields: [{ name: 'email', field_type: 'email' }],
		} as never);
		const errors = [{ field: 'email', message: 'must be a valid email', code: 'email', rule: 'email' }];
		const fn = vi.fn(async () => json({ errors }, 422)) as unknown as typeof globalThis.fetch;

		const failure = (await runSave(saveEvent(fn, {}))) as {
			status: number;
			data: { error: string; fieldErrors: Record<string, string> };
		};

		expect(failure.status).toBe(422);
		expect(failure.data.fieldErrors).toEqual({ email: 'must be a valid email' });
		expect(failure.data.error).toBe('Check the highlighted fields.');
	});
});

describe('content editor restore', () => {
	it('names the revision by its number under the key the route reads', async () => {
		const { fn, calls } = relationFetch([]);

		const outcome = await runRestore(restoreEvent(fn, '2'));
		expect(outcome, 'restoring a listed revision must not fail').toEqual({ restored: 2 });

		const rollback = calls.find((c) => c.path.endsWith('/rollback'));
		expect(rollback?.method).toBe('POST');
		// The route reads the sequence number under `to_revision` and no other
		// key.
		expect(JSON.parse(rollback?.body ?? '{}')).toEqual({ to_revision: 2 });
	});

	// Without scripts the browser shows the action's answer at the post's
	// address, and a reload there would restore again.
	it('redirects a post that was not enhanced back to the entry', async () => {
		const { fn } = relationFetch([]);
		const outcome = await runRestore(restoreEvent(fn, '2', false));
		expect(outcome).toBeUndefined();
	});

	it('refuses a submission that names no revision instead of calling rollback', async () => {
		const { fn, calls } = relationFetch([]);

		const failure = await runRestore(restoreEvent(fn, ''));
		expect(failure?.data?.error).toBeTruthy();
		expect(calls.some((c) => c.path.endsWith('/rollback'))).toBe(false);
	});
});

/**
 * Records the PUT payloads and answers every call with `status`.
 */
function putRecorder(status = 200) {
	const puts: { path: string; body: Record<string, unknown> }[] = [];
	const fn = (async (path: string, init?: RequestInit) => {
		if (init?.method === 'PUT') puts.push({ path, body: JSON.parse(String(init.body)) });
		return new Response(JSON.stringify({ ok: true }), {
			status,
			headers: { 'Content-Type': 'application/json' }
		});
	}) as unknown as typeof globalThis.fetch;
	return { fn, puts };
}

function titleSaveEvent(fetchFn: typeof globalThis.fetch) {
	const fd = new FormData();
	fd.set('data', JSON.stringify({ title: 'Edited', summary: 'kept in body' }));
	return {
		fetch: fetchFn,
		cookies: mockCookies(),
		url: new URL('http://localhost/admin/content/article/e1?/action'),
		params: { schema: 'article', id: 'e1' },
		request: { formData: async () => fd }
	} as never;
}

describe('content editor save, the title column', () => {
	it('sends title as the column and keeps it in the body the schema validates', async () => {
		const { fn, puts } = putRecorder();

		expect(await runSave(titleSaveEvent(fn))).toBeUndefined();

		const put = puts.find((c) => c.path.includes('/api/admin/content/e1'));
		expect(put, 'the save must PUT the entry').toBeDefined();

		// The load overlays the title column on top of body, so a title only in
		// body is written where nothing reads it and the edit vanishes on the
		// next render.
		expect(put!.body.title, 'title must be sent as the column the API declares').toBe('Edited');

		const body = put!.body.body as Record<string, unknown>;
		expect(body.summary, 'other fields still belong in body').toBe('kept in body');
		// The engine validates body against the schema, and title is one of the
		// schema's fields. Lifted out of body, a schema that declares it required
		// refuses the whole write and nothing is saved at all.
		expect(body.title, 'title is a schema field, so body must still carry it').toBe('Edited');
	});

	it('reports a failure rather than redirecting when the engine refuses the write', async () => {
		const { fn } = putRecorder(422);

		const failure = await runSave(titleSaveEvent(fn));

		expect(failure?.data?.error, 'a refused PUT must not read as a saved entry').toBeTruthy();
	});
});

function translationEvent(fetchFn: typeof globalThis.fetch, fields: Record<string, string>) {
	const fd = new FormData();
	for (const [k, v] of Object.entries(fields)) fd.set(k, v);
	return {
		fetch: fetchFn,
		cookies: mockCookies(),
		url: new URL('http://localhost/admin/content/article/e1?/action'),
		params: { schema: 'article', id: 'e1' },
		request: { formData: async () => fd }
	} as never;
}

async function runAction(name: 'saveTranslation' | 'markTranslated', event: never) {
	try {
		return (await actions[name](event)) as { status?: number; data?: { error?: string } } | undefined;
	} catch (e) {
		const err = e as { status?: number; location?: string };
		if (err.status === 303) return { status: 303, location: err.location } as never;
		throw e;
	}
}

describe('content editor translations', () => {
	it('creates the row for a locale that has none and updates one that exists', async () => {
		const { fn, calls } = relationFetch([]);
		const data = JSON.stringify({ title: 'Un', body: '<p>Salut</p>' });

		let out = await runAction('saveTranslation', translationEvent(fn, { locale: 'fr', exists: 'false', data }));
		expect(out).toMatchObject({ status: 303, location: '/admin/content/article/e1' });
		expect(calls.at(-1)).toMatchObject({ method: 'POST', path: '/api/admin/content/e1/translations' });
		expect(JSON.parse(calls.at(-1)?.body ?? '{}')).toEqual({
			locale: 'fr',
			title: 'Un',
			body: { title: 'Un', body: '<p>Salut</p>' }
		});

		out = await runAction('saveTranslation', translationEvent(fn, { locale: 'fr', exists: 'true', data }));
		expect(out).toMatchObject({ status: 303 });
		expect(calls.at(-1)).toMatchObject({ method: 'PUT', path: '/api/admin/content/e1/translations/fr' });
		// A save carries no status, so an outdated row stays outdated until marked.
		expect(JSON.parse(calls.at(-1)?.body ?? '{}')).not.toHaveProperty('translation_status');
	});

	// The plugin replaces the stored fields with the ones a save sends.
	it('keeps the stored fields the panel did not post, and removes one it posted empty', async () => {
		const kept = { summary: { doc: { type: 'doc' }, html: '<p>Bref</p>' }, note: '' };
		const calls: Call[] = [];
		const fn = vi.fn(async (path: string, init?: RequestInit) => {
			calls.push({ method: init?.method ?? 'GET', path, body: init?.body as string });
			return json({ locale: 'fr', title: 'Un', body: { title: 'Un', body: '<p>Salut</p>', teaser: 'Vieux', ...kept } });
		}) as unknown as typeof globalThis.fetch;
		const data = JSON.stringify({ title: 'Deux', body: '<p>Salut</p>', teaser: '' });

		const out = await runAction('saveTranslation', translationEvent(fn, { locale: 'fr', exists: 'true', data }));

		expect(out).toMatchObject({ status: 303 });
		expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
			'GET /api/admin/content/e1/translations/fr',
			'PUT /api/admin/content/e1/translations/fr',
		]);
		expect(JSON.parse(calls[1].body ?? '{}')).toEqual({ title: 'Deux', body: { title: 'Deux', body: '<p>Salut</p>', ...kept } });
	});

	it('writes nothing when the stored translation could not be read', async () => {
		const fn = vi.fn(async () => json({ error: 'down' }, 503)) as unknown as typeof globalThis.fetch;
		const out = await runAction('saveTranslation', translationEvent(fn, { locale: 'fr', exists: 'true', data: '{"title":"Un"}' }));
		expect(out).toMatchObject({ status: 400, data: { error: 'Could not save the translation. Try again.', translationLocale: 'fr' } });
		expect(vi.mocked(fn).mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual(['GET']);
	});

	it('marks a locale translated without sending its text', async () => {
		const { fn, calls } = relationFetch([]);
		const out = await runAction('markTranslated', translationEvent(fn, { locale: 'de' }));
		expect(out).toMatchObject({ status: 303 });
		expect(calls.at(-1)).toMatchObject({ method: 'PUT', path: '/api/admin/content/e1/translations/de' });
		expect(JSON.parse(calls.at(-1)?.body ?? '{}')).toEqual({ translation_status: 'translated' });
	});

	it('returns the refusal against the locale it was about', async () => {
		const fn = vi.fn(async () => json({ error: 'nope' }, 402)) as unknown as typeof globalThis.fetch;
		const out = await runAction('saveTranslation', translationEvent(fn, { locale: 'fr', exists: 'true', data: '{}' }));
		expect(out?.status).toBe(402);
		expect(out?.data).toMatchObject({ translationLocale: 'fr' });
		expect(out?.data?.error).toBeTruthy();
	});

	// The plugin refuses a new locale past its unlicensed ceiling with the bare code
	// cap_exceeded and the numbers beside it.
	it('reads the locale ceiling into its numbers instead of the bare code', async () => {
		const fn = vi.fn(async () =>
			json({ error: 'cap_exceeded', cap: 'locales', limit: 2, current: 2 }, 402)
		) as unknown as typeof globalThis.fetch;
		const out = await runAction('saveTranslation', translationEvent(fn, { locale: 'de', exists: 'false', data: JSON.stringify({ title: 'Eins' }) }));
		expect(out?.status).toBe(402);
		expect(out?.data?.error).toContain('2 of 2');
		expect(out?.data?.error).not.toContain('cap_exceeded');
		expect(out?.data).toMatchObject({ translationLocale: 'de' });
	});

	// The plugin refuses a new translation with no title. Left empty, the
	// locale's reader gets the source, so the first save sends the source title.
	it('sends the source title on the first save when the title was left empty', async () => {
		const calls: Call[] = [];
		const fn = vi.fn(async (path: string, init?: RequestInit) => {
			calls.push({ method: init?.method ?? 'GET', path, body: typeof init?.body === 'string' ? init.body : undefined });
			return path === '/api/admin/content/e1' ? json(entry) : json({ ok: true }, 201);
		}) as unknown as typeof globalThis.fetch;
		const out = await runAction(
			'saveTranslation',
			translationEvent(fn, { locale: 'fr', exists: 'false', data: JSON.stringify({ title: '', body: '<p>Salut</p>' }) })
		);
		expect(out).toMatchObject({ status: 303 });
		const post = calls.find((c) => c.method === 'POST');
		const sent = JSON.parse(post?.body ?? '{}');
		expect(sent).toMatchObject({ title: 'One', body: { body: '<p>Salut</p>' } });
		// An empty title in the body would be laid over the title column.
		expect(sent.body).not.toHaveProperty('title');
	});
});

describe('content editor load, releases', () => {
	function releasesFetch(membership: () => Response, paths: string[] = []) {
		return vi.fn(async (path: string) => {
			paths.push(path);
			if (path.includes('/api/admin/content/releases?') && path.includes('entry_id=e1')) return membership();
			if (path.includes('/api/admin/content/releases')) {
				return json({ data: [{ id: 'r1', name: 'Spring', status: 'draft' }, { id: 'r2', name: 'Summer', status: 'scheduled' }] });
			}
			if (path.includes('/revisions')) return json([]);
			if (path.includes('/api/admin/content?')) return json({ data: [] });
			return json(entry);
		}) as unknown as typeof globalThis.fetch;
	}

	async function releasesWith(membership: () => Response, paths: string[] = []) {
		const out = (await load({
			fetch: releasesFetch(membership, paths),
			cookies: mockCookies(),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({ plugins: none }),
		} as never)) as { releases: { open: unknown[]; holding: string[]; failed: boolean } | null };
		return out.releases;
	}

	// A release whose items could not be read was counted as one that does not
	// hold the entry, so Add to release offered a release that already held it.
	it('says the releases could not be read when the ones holding the entry could not', async () => {
		const releases = await releasesWith(() => json({ error: 'unavailable' }, 503));
		expect(releases).toMatchObject({ failed: true, holding: [] });
	});

	it('reads the releases holding the entry from the filtered list, never from each release', async () => {
		const paths: string[] = [];
		const releases = await releasesWith(
			() =>
				json({
					entry_id: 'e1',
					data: [
						{ id: 'r1', name: 'Spring', status: 'draft' },
						{ id: 'r9', name: 'Old', status: 'published' },
						{ id: 'r7', name: 'Beyond the open page', status: 'draft' },
					],
				}),
			paths,
		);
		expect(releases).toEqual({
			open: [
				{ id: 'r1', name: 'Spring', status: 'draft' },
				{ id: 'r2', name: 'Summer', status: 'scheduled' },
			],
			holding: ['r1'],
			failed: false,
		});
		const releaseReads = paths.filter((p) => p.includes('/api/admin/content/releases'));
		expect(releaseReads).toHaveLength(2);
		expect(releaseReads.some((p) => p.includes('entry_id=e1'))).toBe(true);
		expect(paths.some((p) => /\/api\/admin\/content\/releases\/[^?]/.test(p))).toBe(false);
	});

	// An engine whose content plugin predates the filter ignores entry_id and
	// answers every release. Read as membership, it would name them all.
	it('reads no membership from a list that does not name the entry it was narrowed to', async () => {
		for (const echo of [undefined, 'e2']) {
			const releases = await releasesWith(() =>
				json({ ...(echo ? { entry_id: echo } : {}), data: [{ id: 'r1', name: 'Spring', status: 'draft' }, { id: 'r2', name: 'Summer', status: 'scheduled' }] }),
			);
			expect(releases).toMatchObject({ failed: false, holding: [] });
		}
	});
});

describe('content editor load, mentions', () => {
	// The engine mails only accounts of the entry's own tenant and refuses a
	// comment that mentions anyone else, the first super admin included, who
	// belongs to no tenant. The directory a super admin reads holds them all.
	it('offers to mention only accounts of the entry\'s tenant, and still names every author', async () => {
		const fetchFn = vi.fn(async (path: string) => {
			if (path.includes('/api/admin/users')) {
				return json([
					{ id: 'setup', email: 'setup@test.invalid', tenant_id: '' },
					{ id: 'ana', email: 'ana@test.invalid', tenant_id: 't1' },
					{ id: 'bo', email: 'bo@test.invalid', tenant_id: 't2' },
				]);
			}
			if (path.includes('/comments')) return json({ data: [] });
			if (path.includes('/revisions')) return json([]);
			if (path.includes('/api/admin/content?')) return json({ data: [] });
			return json({ ...entry, tenant_id: 't1' });
		}) as unknown as typeof globalThis.fetch;
		const out = (await load({
			fetch: fetchFn,
			cookies: mockCookies(),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({ plugins: none }),
		} as never)) as { comments: { people: { id: string }[]; mentionable: { id: string }[] } };
		expect(out.comments.mentionable.map((p) => p.id)).toEqual(['ana']);
		expect(out.comments.people.map((p) => p.id)).toEqual(['setup', 'ana', 'bo']);
	});

	// The review plugin takes an account with no tenant in the default tenant,
	// and the content plugin still refuses to mention it.
	it('offers the account made at setup to a review in the default tenant, and not to a mention', async () => {
		const fetchFn = vi.fn(async (path: string) => {
			if (path.includes('/api/admin/users')) return json([{ id: 'setup', email: 'setup@test.invalid', tenant_id: '' }]);
			if (path.includes('/api/admin/tenant-members/default')) {
				return json({ members: [{ id: 'ana', email: 'ana@test.invalid', disabled: false, home: true, roles: ['editor'] }], total: 1 });
			}
			if (path.includes('/comments')) return json({ data: [] });
			if (path.includes('/revisions')) return json([]);
			if (path.includes('/api/admin/content?')) return json({ data: [] });
			if (path.includes('/api/admin/workflow') || path.includes('/api/admin/review')) return json({ error: 'not found' }, 404);
			return json({ ...entry, tenant_id: 'default' });
		}) as unknown as typeof globalThis.fetch;
		const out = (await load({
			fetch: fetchFn,
			cookies: mockCookies(),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({
				user: { id: 'setup', roles: ['super_admin'] },
				plugins: { state: 'named', running: ['multitenant', 'review'], withheld: [] },
			}),
		} as never)) as { comments: { mentionable: { id: string }[] }; review: { people: { id: string }[] } };
		expect(out.review.people.map((p) => p.id)).toEqual(['setup', 'ana']);
		expect(out.comments.mentionable.map((p) => p.id)).toEqual(['ana']);
	});

	// The directory is one page of every tenant's accounts, oldest first, so a
	// tenant created after two hundred others has none of its people on it.
	// The tenancy plugin lists the entry's tenant alone. A member whose home is
	// another tenant may act here, but the engine refuses to mention them.
	it('reads the entry\'s tenant from the tenancy plugin when the directory page holds none of it', async () => {
		const others = Array.from({ length: 200 }, (_, i) => ({ id: `o${i}`, email: `o${i}@test.invalid`, tenant_id: 't1' }));
		const fetchFn = vi.fn(async (path: string) => {
			if (path.includes('/api/admin/users')) return json(others);
			if (path.includes('/api/admin/tenant-members/late')) {
				return json({
					members: [
						{ id: 'ana', email: 'ana@test.invalid', disabled: false, home: true, roles: ['editor'] },
						{ id: 'guest', email: 'guest@test.invalid', disabled: false, home: false, roles: ['editor'] },
					],
					total: 2,
				});
			}
			if (path.includes('/comments')) return json({ data: [] });
			if (path.includes('/revisions')) return json([]);
			if (path.includes('/api/admin/content?')) return json({ data: [] });
			return json({ ...entry, tenant_id: 'late' });
		}) as unknown as typeof globalThis.fetch;
		const out = (await load({
			fetch: fetchFn,
			cookies: mockCookies(),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({ plugins: { state: 'named', running: ['multitenant'], withheld: [] } }),
		} as never)) as { comments: { people: { id: string }[]; mentionable: { id: string }[] } };
		expect(out.comments.mentionable.map((p) => p.id)).toEqual(['ana']);
		expect(out.comments.people.map((p) => p.id)).toContain('ana');
	});
});

describe('content editor, an integer past 2^53', () => {
	const fields = [
		{ name: 'title', field_type: 'text', required: false, unique: false, indexed: false },
		{ name: 'views', field_type: 'integer', required: false, unique: false, indexed: false },
		{ name: 'price', field_type: 'decimal', precision: 10, scale: 2, required: false, unique: false, indexed: false },
		{ name: 'stats', field_type: 'json', required: false, unique: false, indexed: false },
	] as const;
	const stored =
		'{"id":"e1","created_at":"","updated_at":"","title":"Old","status":"draft",' +
		'"body":{"title":"Old","views":9007199254740993,"price":"19.90","stats":{"big":1790000000000000000}}}';

	it('saves a title-only edit with the stored digits, and a json number stays a number', async () => {
		vi.mocked(getSchema).mockResolvedValueOnce({ name: 'article', fields: [...fields] } as never);
		const puts: string[] = [];
		const fetchFn = vi.fn(async (path: string, init?: RequestInit) => {
			if (init?.method === 'PUT') {
				puts.push(String(init.body));
				return json({ ok: true });
			}
			if (path.includes('/revisions')) {
				return new Response('{"data":[{"id":"r1","revision_num":1,"title":"Old","body":{"views":9007199254740993,"stats":{"big":1790000000000000000}}}],"total_count":1}');
			}
			if (path.includes('/api/admin/content?')) return json({ data: [] });
			return new Response(stored, { headers: { 'content-type': 'application/json' } });
		}) as unknown as typeof globalThis.fetch;
		const event = {
			fetch: fetchFn,
			cookies: mockCookies(),
			url: new URL('http://localhost/admin/content/article/e1'),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({ plugins: none }),
		};

		const page = (await load(event as never)) as {
			item: { data: Record<string, unknown> };
			revisions: { data: Record<string, unknown> }[];
		};
		expect(page.item.data.views).toBe('9007199254740993');
		expect(page.revisions[0].data.views).toBe('9007199254740993');

		const form = buildFromData([...fields], page.item.data);
		form.title = 'New';
		const fd = new FormData();
		fd.set('data', serialize([...fields], form));
		await runSave({ ...event, request: { formData: async () => fd } } as never);

		expect(puts).toEqual([
			'{"title":"New","body":{"title":"New","views":"9007199254740993","price":"19.90","stats":{"big":1790000000000000000}}}',
		]);
	});
});

describe('saving an entry someone changed since it was read', () => {
	const CHANGED = 'Someone changed this entry after you opened it. Reload it to see the latest version.';

	/** An engine that tags the entry's read with `tag`, answers each write with `write`, and logs the If-Match each write carries. */
	function taggedEngine(tag: string | null, write = () => json({ ok: true })) {
		const writes: (string | null)[] = [];
		const fn = vi.fn(async (path: string, init?: RequestInit) => {
			if ((init?.method ?? 'GET') !== 'GET') {
				writes.push(new Headers(init?.headers).get('If-Match'));
				return write();
			}
			if (path.includes('/revisions')) return json({ data: [] });
			if (path.includes('/api/admin/content?')) return json({ data: [] });
			const res = json(entry);
			if (tag) res.headers.set('ETag', tag);
			return res;
		}) as unknown as typeof globalThis.fetch;
		return { fn, writes };
	}

	function saveAt(fetchFn: typeof globalThis.fetch, etag?: string) {
		const event = saveEvent(fetchFn, {}) as unknown as { request: { formData: () => Promise<FormData> } };
		const sent = event.request.formData;
		event.request.formData = async () => {
			const fd = await sent();
			if (etag !== undefined) fd.set('etag', etag);
			return fd;
		};
		return event as never;
	}

	async function loaded(fetchFn: typeof globalThis.fetch) {
		return (await load({
			fetch: fetchFn,
			cookies: mockCookies(),
			params: { schema: 'article', id: 'e1' },
			parent: async () => ({ plugins: none }),
		} as never)) as { item: { etag?: string } };
	}

	it('carries the tag of the read from the load to the form', async () => {
		expect((await loaded(taggedEngine('"7"').fn)).item.etag).toBe('"7"');
		expect((await loaded(taggedEngine(null).fn)).item.etag).toBeUndefined();
	});

	it('writes only over the revision the form was opened on', async () => {
		const engine = taggedEngine('"7"');
		await runSave(saveAt(engine.fn, '"7"'));
		expect(engine.writes).toEqual(['"7"']);
	});

	// An engine whose content plugin sends no tag saves as it always did.
	it('sends no condition when the read carried no tag', async () => {
		for (const etag of [undefined, '']) {
			const engine = taggedEngine(null);
			await runSave(saveAt(engine.fn, etag));
			expect(engine.writes).toEqual([null]);
		}
	});

	// The first write moved the entry on, so the tag the form was opened with
	// would refuse the reader's own second try.
	it('returns the revision its own write made when a link then fails', async () => {
		const save = async (etag: string, stored: unknown) => {
			const fn = vi.fn(async (path: string, init?: RequestInit) => {
				if (path.includes('/relationships')) return json({ error: 'down' }, 503);
				return json(init?.method === 'PUT' ? stored : entry);
			}) as unknown as typeof globalThis.fetch;
			const event = saveAt(fn, etag) as unknown as { request: { formData: () => Promise<FormData> } };
			const sent = event.request.formData;
			event.request.formData = async () => {
				const fd = await sent();
				fd.set('m2m_relations', JSON.stringify({ tags: { add: ['t1'], remove: [] } }));
				return fd;
			};
			return (await actions.save(event as never)) as { status: number; data: { etag?: string } };
		};
		expect(await save('"7"', { ...entry, current_rev: 8 })).toMatchObject({
			status: 400,
			data: { etag: '"8"', triedLinks: { tags: { add: ['t1'], remove: [] } } },
		});
		expect(await save('"7"', { ...entry, current_rev: 7 }), 'a save that changed no field').toMatchObject({ data: { etag: '"7"' } });
		expect((await save('"7"', { ...entry, current_rev: 9 })).data, 'a revision somebody else made since').not.toHaveProperty('etag');
		expect((await save('"7"', entry)).data, 'an answer that names no revision').not.toHaveProperty('etag');
		expect((await save('', { ...entry, current_rev: 8 })).data, 'an engine that tags no read').not.toHaveProperty('etag');
	});

	it('says someone changed the entry when the write is refused for it', async () => {
		const engine = taggedEngine('"7"', () => json({ error: 'precondition failed' }, 412));
		const out = (await actions.save(saveAt(engine.fn, '"7"'))) as { status?: number; data?: { error?: string } };
		expect(out.status).toBe(412);
		expect(out.data?.error).toBe(CHANGED);
	});

	describe('after a save whose answer was lost', () => {
		const fields = [
			{ name: 'title', field_type: 'text' },
			{ name: 'starts', field_type: 'datetime' },
			{ name: 'extra', field_type: 'json' },
			{ name: 'secret', field_type: 'text' },
		];
		const mine = { title: 'Mine', starts: '2026-05-01T10:00:00.000Z', extra: { a: 1, b: 2 } };

		/** An engine at revision 8 that holds `stored`, and takes a write only over that revision. */
		function engineAt8(stored: Record<string, unknown>, read = 200) {
			const writes: (string | null)[] = [];
			const fn = vi.fn(async (_path: string, init?: RequestInit) => {
				if (init?.method === 'PUT') {
					const tag = new Headers(init.headers).get('If-Match');
					writes.push(tag);
					return tag === '"8"' ? json({ ...entry, current_rev: 9 }) : json({ error: 'the entry changed' }, 412);
				}
				const { title, ...body } = stored;
				const res = json(read === 200 ? { ...entry, title, body: { ...body, title } } : { error: 'down' }, read);
				if (read === 200) res.headers.set('ETag', '"8"');
				return res;
			}) as unknown as typeof globalThis.fetch;
			return { fn, writes };
		}

		async function saveAgain(fn: typeof globalThis.fetch, tried: Record<string, unknown>[], etag = '"7"') {
			vi.mocked(getSchema).mockResolvedValue({ name: 'article', fields } as never);
			const event = saveAt(fn, etag) as unknown as { request: { formData: () => Promise<FormData> } };
			const sent = event.request.formData;
			event.request.formData = async () => {
				const fd = await sent();
				for (const t of tried) fd.append('tried', valuesDigest(fields as never, t));
				return fd;
			};
			return (await runSave(event as never)) as { status?: number; data?: Record<string, unknown> } | undefined;
		}

		afterEach(() => {
			vi.mocked(getSchema).mockResolvedValue({ name: 'article', with_draft_publish: true, fields: [] } as never);
		});

		// The database gives an object's keys back in an order of its own, and a time in a form of its own.
		it('writes over the revision that save made', async () => {
			const engine = engineAt8({ title: 'Mine', starts: '2026-05-01T10:00:00Z', extra: { b: 2, a: 1 } });
			expect(await saveAgain(engine.fn, [{ title: 'Earlier' }, mine])).toBeUndefined();
			expect(engine.writes).toEqual(['"7"', '"8"']);
		});

		it.each([
			['changed a value that save wrote', { ...mine, title: 'Theirs' }],
			['set a value that save left empty', { ...mine, secret: 'Theirs' }],
			['wrote before that save, which never landed', { title: 'Theirs' }],
			['restored an older state of the database', { title: 'Theirs' }, '"12"'],
		])('writes nothing when somebody else %s', async (_what, stored, etag = '"7"') => {
			const engine = engineAt8(stored);
			const moved = 'This entry changed after you opened it. Reload it to see the latest version.';
			expect(await saveAgain(engine.fn, [mine], etag)).toMatchObject({ status: 412, data: { error: moved } });
			expect(engine.writes).toEqual([etag]);
		});

		// The entry is at 8. One write moved it from 7, or two from 6.
		it.each([
			['"6"', 1, ['"6"']],
			['"6"', 2, ['"6"', '"8"']],
			['"7"', 1, ['"7"', '"8"']],
		])('from revision %s after %i lost writes sends %j, so a value somebody else put back is kept', async (etag, lost, writes) => {
			const engine = engineAt8(mine);
			await saveAgain(engine.fn, Array.from({ length: lost }, () => mine), etag);
			expect(engine.writes).toEqual(writes);
		});

		it('keeps earlier values somebody else put back after a later save', async () => {
			const engine = engineAt8({ title: 'One' });
			expect(await saveAgain(engine.fn, [{ title: 'One' }, mine, mine], '"6"')).toMatchObject({ status: 412 });
			expect(engine.writes).toEqual(['"6"']);
		});

		it('claims nothing while the entry cannot be read to compare', async () => {
			const engine = engineAt8(mine, 503);
			expect(await saveAgain(engine.fn, [mine])).toMatchObject({ status: 400, data: { error: 'Check whether your change was saved, then try again.' } });
			expect(engine.writes).toEqual(['"7"']);
		});

		it('says which failure leaves the save unanswered', async () => {
			const refused = taggedEngine('"7"', () => json({ error: 'no', code: 'forbidden' }, 403));
			expect((await actions.save(saveAt(refused.fn, '"7"')) as { data: object }).data).not.toHaveProperty('unanswered');
			const lost = taggedEngine('"7"', () => json({ error: 'down' }, 503));
			expect(await actions.save(saveAt(lost.fn, '"7"'))).toMatchObject({ data: { unanswered: true } });
			expect(await actions.publish(saveAt(lost.fn))).toMatchObject({ data: { unanswered: true } });
			expect(await actions.unpublish(saveAt(lost.fn))).toMatchObject({ data: { unanswered: true } });
		});
	});
});
