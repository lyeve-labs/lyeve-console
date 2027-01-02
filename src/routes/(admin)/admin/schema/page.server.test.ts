import { describe, expect, it, vi } from 'vitest';
import type { Cookies } from '@sveltejs/kit';
import { actions, load, ssr } from './+page.server';
import { OTHER_TENANT } from '#lib/session.ts';
import { signedIn } from '#lib/server/test-support/signed-in.ts';

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function mockCookies(): Cookies {
	return {
		get: vi.fn((name: string) => (name === 'csrf' ? 'csrf-token' : 'tok')),
		set: vi.fn(),
		delete: vi.fn(),
		getAll: vi.fn(() => []),
		serialize: vi.fn(() => ''),
	} as unknown as Cookies;
}

type Route = (url: string, init?: RequestInit) => Response | Promise<Response>;

/** A fetch that answers by path, recording every call. */
function fetchFor(routes: Record<string, Route>) {
	const calls: { url: string; init?: RequestInit }[] = [];
	const fetch = vi.fn(async (url: string, init?: RequestInit) => {
		const asked = String(url);
		calls.push({ url: asked, init });
		if (asked.includes('/auth/me')) return json({ id: 'u1', roles: ['super_admin'], disabled: false });
		for (const [needle, route] of Object.entries(routes)) {
			if (asked.includes(needle)) return route(asked, init);
		}
		return json({ error: 'no route' }, 404);
	}) as unknown as typeof globalThis.fetch;
	return { fetch, calls };
}

const presets = [
	{ id: 'notes', name: 'Notes', description: 'Short notes and their tags.', schemas: [{ name: 'notes', fields: [] }, { name: 'note_tags', fields: [] }] },
];

function loadEvent(routes: Record<string, Route>, roles: string[] = ['super_admin']) {
	const { fetch, calls } = fetchFor(routes);
	return {
		calls,
		event: {
			fetch: signedIn(fetch, { roles }),
			cookies: mockCookies(),
		} as never,
	};
}

function actionEvent(routes: Record<string, Route>, id: string) {
	const { fetch, calls } = fetchFor(routes);
	const form = new FormData();
	form.set('tenant', '');
	form.set('id', id);
	return {
		calls,
		event: {
			fetch,
			cookies: mockCookies(),
			request: { formData: async () => form },
			url: new URL('http://localhost/admin/schema'),
			params: {},
		} as never,
	};
}

type Loaded = {
	schemas: { name: string }[];
	presets: { id: string }[];
	presetsGate: { state: string } | null;
	loadGate: { state: string } | null;
	canvas: { licensed: boolean };
};

const schemaRoutes: Record<string, Route> = {
	'/api/admin/schemas/presets': () => json({ presets }),
	'/api/admin/schemas/canvas-layout': () => json({ positions: {}, licensed: false }),
	'/api/admin/schemas/batch-stats': () => json([{ name: 'posts', rows: 3, table: 'posts', last_updated: null }]),
	'/api/admin/schemas': () => json([{ name: 'posts', display_name: 'Posts', fields: [] }]),
};

describe('admin/schema rendering', () => {
	it('renders in the browser only, so the server build carries no schema diagram', () => {
		expect(ssr).toBe(false);
	});
});

describe('admin/schema load', () => {
	it('reads the presets beside the schemas', async () => {
		const { event } = loadEvent(schemaRoutes);
		const out = (await load(event)) as unknown as Loaded;
		expect(out.schemas.map((s) => s.name)).toEqual(['posts']);
		expect(out.presets.map((p) => p.id)).toEqual(['notes']);
		expect(out.presetsGate).toBeNull();
	});

	it('keeps the page when the presets route is missing, and says so when it fails', async () => {
		const missing = loadEvent({ ...schemaRoutes, '/api/admin/schemas/presets': () => json({ error: 'not found' }, 404) });
		const withoutRoute = (await load(missing.event)) as unknown as Loaded;
		expect(withoutRoute.presets).toEqual([]);
		expect(withoutRoute.presetsGate).toEqual({ state: 'absent' });

		const failing = loadEvent({ ...schemaRoutes, '/api/admin/schemas/presets': () => json({ error: 'db down' }, 503) });
		const failed = (await load(failing.event)) as unknown as Loaded;
		expect(failed.presets).toEqual([]);
		expect(failed.presetsGate).toEqual({ state: 'unavailable' });
	});

	it('keeps a failed schema list as a gate rather than an empty list', async () => {
		const { event } = loadEvent({ '/api/admin/schemas': () => json({ error: 'slow down' }, 429) });
		const out = (await load(event)) as unknown as Loaded;
		expect(out.loadGate).toEqual({ state: 'busy' });
		// The canvas is not drawn either, and says why rather than blaming the license.
		expect((out as unknown as { canvasGate: unknown }).canvasGate).toEqual({ state: 'busy' });
	});

	it('keeps the public delivery mark and private fields as the engine sent them', async () => {
		const marked = { name: 'posts', display_name: 'Posts', public_delivery: true, fields: [{ name: 'notes', field_type: 'text', private: true }] };
		const { event } = loadEvent({ ...schemaRoutes, '/api/admin/schemas': () => json([marked]) });
		const out = (await load(event)) as unknown as Loaded;
		expect(out.schemas).toEqual([marked]);
	});

	it('answers no gate for a list it read', async () => {
		const { event } = loadEvent(schemaRoutes);
		const out = (await load(event)) as unknown as Loaded;
		expect(out.loadGate).toBeNull();
		expect('loadError' in out).toBe(false);
	});

	it('reads neither the presets nor the canvas for a role that cannot use them', async () => {
		const { event, calls } = loadEvent(schemaRoutes, ['editor']);
		const out = (await load(event)) as unknown as Loaded;
		expect(out.schemas.map((s) => s.name)).toEqual(['posts']);
		expect(out.presetsGate).toBeNull();
		expect(out.presets).toEqual([]);
		expect(out.canvas.licensed).toBe(false);
		// The layout route admits an admin only, so the canvas says the role
		// cannot open it rather than that the license leaves it out.
		expect((out as unknown as { canvasGate: unknown }).canvasGate).toEqual({ state: 'forbidden' });
		expect(calls.some((c) => c.url.includes('/presets') || c.url.includes('/canvas-layout'))).toBe(false);
	});
});

describe('admin/schema load reads what this install allows', () => {
	type Allowed = { canSavePresets: boolean; canvas: { positions: Record<string, unknown>; licensed: boolean } };

	it('takes the canvas and the preset save from the plugin', async () => {
		const { event } = loadEvent({
			...schemaRoutes,
			'/api/admin/schemas/presets': () => json({ presets, can_save: true }),
			'/api/admin/schemas/canvas-layout': () => json({ positions: { posts: { x: 10, y: 20 }, bad: { x: 'a' } }, licensed: true }),
		});
		const out = (await load(event)) as unknown as Allowed;
		expect(out.canSavePresets).toBe(true);
		expect(out.canvas).toEqual({ positions: { posts: { x: 10, y: 20 } }, licensed: true });
	});

	it('draws no canvas and offers no save when the plugin does not say so', async () => {
		const { event } = loadEvent({ ...schemaRoutes, '/api/admin/schemas/canvas-layout': () => json({ error: 'db down' }, 503) });
		const out = (await load(event)) as unknown as Allowed & { canvasGate: unknown };
		expect(out.canSavePresets).toBe(false);
		expect(out.canvas).toEqual({ positions: {}, licensed: false });
		// An outage is kept as one, never drawn as a license without the canvas.
		expect(out.canvasGate).toEqual({ state: 'unavailable' });
	});

	it('answers no canvas gate for a layout it read', async () => {
		const { event } = loadEvent(schemaRoutes);
		const out = (await load(event)) as unknown as { canvasGate: unknown };
		expect(out.canvasGate).toBeNull();
	});
});

describe('admin/schema layout action', () => {
	it('sends the whole layout and keeps only real positions', async () => {
		const { event, calls } = formEvent(
			{ '/api/admin/schemas/canvas-layout': () => json({ positions: {} }) },
			{ positions: JSON.stringify({ posts: { x: 1, y: 2 }, junk: 'x' }) },
		);
		expect(await actions.saveLayout(event)).toEqual({ layoutSaved: true });
		const put = calls.find((c) => c.url.endsWith('/api/admin/schemas/canvas-layout'));
		expect(put?.init?.method).toBe('PUT');
		expect(JSON.parse(String(put?.init?.body))).toEqual({ positions: { posts: { x: 1, y: 2 } } });
	});

	it('relays the license refusal', async () => {
		const { event } = formEvent(
			{ '/api/admin/schemas/canvas-layout': () => json({ error: 'payment_required', plugin: 'schema', feature: 'feature:example_feature' }, 402) },
			{ positions: '{}' },
		);
		expect(await actions.saveLayout(event)).toMatchObject({ status: 402, data: { refused: { kind: 'feature' } } });
	});
});

describe('admin/schema preset action', () => {
	it('posts the preset id and answers with the schemas the engine created', async () => {
		const { event, calls } = actionEvent(
			{ '/api/admin/schemas/presets/notes': () => json({ created: ['notes', 'note_tags'] }, 201) },
			'notes'
		);
		const out = await actions.preset(event);
		expect(out).toEqual({ preset: 'notes', created: ['notes', 'note_tags'] });
		const post = calls.find((c) => c.url.includes('/api/admin/schemas/presets/notes'));
		expect(post?.init?.method).toBe('POST');
	});

	it('relays a 409 beside the preset it refused', async () => {
		const { event } = actionEvent(
			{ '/api/admin/schemas/presets/notes': () => json({ error: 'schema "notes" already exists', code: 'conflict' }, 409) },
			'notes'
		);
		const out = await actions.preset(event);
		expect(out).toMatchObject({ status: 409, data: { action: 'preset', error: 'schema "notes" already exists', preset: 'notes' } });
	});

	it('names an unknown preset as one the install does not ship', async () => {
		const { event } = actionEvent({ '/api/admin/schemas/presets/blog': () => json({ error: 'not found' }, 404) }, 'blog');
		const out = await actions.preset(event);
		expect(out).toMatchObject({ status: 404, data: { error: 'This preset is not included in this build.', preset: 'blog' } });
	});

	it('refuses a role the plugin refuses before asking the engine', async () => {
		const calls: string[] = [];
		const fetch = vi.fn(async (url: string) => {
			calls.push(String(url));
			if (String(url).includes('/auth/me')) return json({ id: 'u2', roles: ['editor'], disabled: false });
			return json({ created: ['notes'] }, 201);
		}) as unknown as typeof globalThis.fetch;
		const form = new FormData();
		form.set('tenant', '');
		form.set('id', 'notes');
		const event = {
			fetch,
			cookies: mockCookies(),
			request: { formData: async () => form },
			url: new URL('http://localhost/admin/schema'),
			params: {},
		} as never;

		await expect(actions.preset(event)).rejects.toMatchObject({ status: 403 });
		expect(calls.filter((c) => c.includes('/presets'))).toEqual([]);
	});

	it('refuses an empty id before asking the engine', async () => {
		const { event, calls } = actionEvent({}, '');
		const out = await actions.preset(event);
		expect(out).toMatchObject({ status: 400 });
		expect(calls.filter((c) => c.url.includes('/presets'))).toEqual([]);
	});
});

function formEvent(routes: Record<string, Route>, fields: Record<string, string>) {
	const { fetch, calls } = fetchFor(routes);
	const form = new FormData();
	form.set('tenant', '');
	for (const [k, v] of Object.entries(fields)) form.set(k, v);
	return {
		calls,
		event: {
			fetch,
			cookies: mockCookies(),
			request: { formData: async () => form },
			url: new URL('http://localhost/admin/schema'),
			params: {},
		} as never,
	};
}

const posts = { name: 'posts', display_name: 'Posts', fields: [{ name: 'headline', field_type: 'text', required: false, unique: false, indexed: false }] };

describe('admin/schema save action', () => {
	it('renames the field through the rename route before it saves the definition', async () => {
		const { event, calls } = formEvent(
			{
				'/fields/title/rename': () => json({ schema: 'posts', old_field: 'title', new_field: 'headline' }),
				'/api/admin/schemas': () => json(posts),
			},
			{ schema: JSON.stringify(posts), original: 'posts', renames: JSON.stringify([{ from: 'title', to: 'headline' }]) },
		);
		const out = await actions.save(event);
		expect(out).toEqual({ scope: 'save', saved: posts });
		const writes = calls.filter((c) => c.init?.method === 'PUT' || c.init?.method === 'POST');
		expect(writes.map((c) => `${c.init?.method} ${new URL(c.url, 'http://x').pathname}`)).toEqual([
			'PUT /api/admin/schemas/posts/fields/title/rename',
			'POST /api/admin/schemas',
		]);
		expect(JSON.parse(String(writes[0].init?.body))).toEqual({ new_name: 'headline' });
	});

	it('says which renames already ran when the save after them fails', async () => {
		const { event } = formEvent(
			{
				'/fields/title/rename': () => json({}),
				'/api/admin/schemas': () => json({ error: 'invalid schema: field "x"', code: 'http_422' }, 422),
			},
			{ schema: JSON.stringify(posts), original: 'posts', renames: JSON.stringify([{ from: 'title', to: 'headline' }]) },
		);
		const out = (await actions.save(event)) as { status: number; data: { error: string; renamed: unknown[] } };
		expect(out.status).toBe(422);
		expect(out.data.error).toBe('invalid schema: field "x" These fields were renamed: title to headline.');
		expect(out.data.renamed).toEqual([{ from: 'title', to: 'headline' }]);
	});

	it('names the version it opened on the first write, and each version a rename answered on the next', async () => {
		const { event, calls } = formEvent(
			{
				'/fields/title/rename': () => json({ schema: 'posts', old_field: 'title', new_field: 'headline', version: 'v2' }),
				'/fields/body/rename': () => json({ schema: 'posts', old_field: 'body', new_field: 'text', version: 'v3' }),
				'/api/admin/schemas': () => json({ ...posts, version: 'v4' }),
			},
			{
				schema: JSON.stringify(posts),
				original: 'posts',
				version: 'v1',
				renames: JSON.stringify([
					{ from: 'title', to: 'headline' },
					{ from: 'body', to: 'text' },
				]),
			},
		);
		const out = await actions.save(event);
		expect(out).toEqual({ scope: 'save', saved: { ...posts, version: 'v4' } });
		const writes = calls.filter((c) => c.init?.method === 'PUT' || c.init?.method === 'POST');
		expect(writes.map((c) => new Headers(c.init?.headers).get('If-Match'))).toEqual(['"v1"', '"v2"', '"v3"']);
	});

	it('says the content type changed since it was opened, in its own words, when the engine refuses the version', async () => {
		const { event } = formEvent(
			{
				'/fields/title/rename': () => json({ version: 'v2' }),
				'/api/admin/schemas': () => json({ error: 'the schema changed since the version this write was sent with', code: 'SCHEMA_VERSION_MISMATCH' }, 412),
			},
			{ schema: JSON.stringify(posts), original: 'posts', version: 'v1', renames: JSON.stringify([{ from: 'title', to: 'headline' }]) },
		);
		const out = (await actions.save(event)) as { status: number; data: { error: string; stale: boolean; version: string; renamed: unknown[] } };
		expect(out.status).toBe(412);
		expect(out.data.stale).toBe(true);
		expect(out.data.error).toBe(
			'Someone changed this content type after you opened it. Reload it to see the latest version, then make your change again. These fields were renamed: title to headline.',
		);
		expect(out.data.version).toBe('v2');
		expect(out.data.renamed).toEqual([{ from: 'title', to: 'headline' }]);
	});

	it('stops at a rename the engine refuses for the version, before the definition is sent', async () => {
		const { event, calls } = formEvent(
			{
				'/fields/title/rename': () => json({ error: 'the schema changed', code: 'SCHEMA_VERSION_MISMATCH' }, 412),
				'/api/admin/schemas': () => json(posts),
			},
			{ schema: JSON.stringify(posts), original: 'posts', version: 'v1', renames: JSON.stringify([{ from: 'title', to: 'headline' }]) },
		);
		const out = (await actions.save(event)) as { status: number; data: { error: string; stale: boolean } };
		expect(out.status).toBe(412);
		expect(out.data.stale).toBe(true);
		expect(out.data.error).toBe('Someone changed this content type after you opened it. Reload it to see the latest version, then make your change again.');
		expect(calls.filter((c) => c.init?.method === 'POST')).toEqual([]);
	});

	it('creates a new content type only, never over one of the same name', async () => {
		const { event, calls } = formEvent({ '/api/admin/schemas': () => json({ ...posts, version: 'v1' }) }, { schema: JSON.stringify(posts), original: '', renames: '[]' });
		const out = await actions.save(event);
		expect(out).toEqual({ scope: 'save', saved: { ...posts, version: 'v1' } });
		const post = calls.find((c) => c.init?.method === 'POST');
		expect(new Headers(post?.init?.headers).get('If-None-Match')).toBe('*');
		expect(new Headers(post?.init?.headers).get('If-Match')).toBeNull();
	});

	it('says a content type of that name exists when the engine refuses the create', async () => {
		const { event } = formEvent(
			{ '/api/admin/schemas': () => json({ error: 'a schema of this name exists', code: 'SCHEMA_EXISTS' }, 412) },
			{ schema: JSON.stringify(posts), original: '', renames: '[]' },
		);
		const out = (await actions.save(event)) as { status: number; data: { error: string; stale: boolean } };
		expect(out.status).toBe(412);
		expect(out.data.error).toBe('A content type named posts already exists. Open it from the list, or give this one another machine name.');
		expect(out.data.stale).toBe(false);
	});

	it('passes on the code and params that say where a refused definition is', async () => {
		const refused = { error: 'invalid content type: field "title": validation error: option "a" is listed twice', code: 'SCHEMA_DEFINITION_INVALID', params: { field: 'title', key: 'options' } };
		const { event } = formEvent({ '/api/admin/schemas': () => json(refused, 422) }, { schema: JSON.stringify(posts), original: 'posts', renames: '[]' });
		const out = (await actions.save(event)) as { status: number; data: { error: string; code: string; params: unknown } };
		expect(out.status).toBe(422);
		expect(out.data.error).toBe(refused.error);
		expect(out.data.code).toBe('SCHEMA_DEFINITION_INVALID');
		expect(out.data.params).toEqual({ field: 'title', key: 'options' });
	});

	it('sends the owner setting, and passes on why the engine refuses it', async () => {
		const owned = { ...posts, with_owner: true };
		const fields = { schema: JSON.stringify(owned), original: 'posts', renames: '[]' };
		const taken = formEvent({ '/api/admin/schemas': () => json(owned) }, fields);
		await actions.save(taken.event);
		expect(JSON.parse(String(taken.calls.find((c) => c.init?.method === 'POST')?.init?.body)).with_owner).toBe(true);
		for (const error of [
			'A content type that keeps an owner on each entry cannot be open to public delivery, which cannot tell whose entries a visitor may see. Turn off with_owner or public_delivery.',
			'A content type that keeps an organization on each entry has to keep its owner too. Turn on with_owner, or turn off with_organization.',
		]) {
			const { event } = formEvent({ '/api/admin/schemas': () => json({ error, code: 'SCHEMA_DEFINITION_INVALID' }, 422) }, fields);
			const out = (await actions.save(event)) as { status: number; data: { error: string } };
			expect(out.status).toBe(422);
			expect(out.data.error).toBe(error);
		}
	});

	it('sends the public delivery mark and a private field as the builder set them', async () => {
		const marked = { ...posts, public_delivery: true, fields: [{ ...posts.fields[0], private: true }] };
		const { event, calls } = formEvent({ '/api/admin/schemas': () => json(marked) }, { schema: JSON.stringify(marked), original: 'posts', renames: '[]' });
		const out = await actions.save(event);
		expect(out).toEqual({ scope: 'save', saved: marked });
		const post = calls.find((c) => c.init?.method === 'POST');
		const sent = JSON.parse(String(post?.init?.body));
		expect(sent.public_delivery).toBe(true);
		expect(sent.fields[0].private).toBe(true);
	});

	it('refuses a machine name edited in the definition of a saved schema', async () => {
		const { event, calls } = formEvent({}, { schema: JSON.stringify(posts), original: 'articles', renames: '[]' });
		const out = (await actions.save(event)) as { status: number };
		expect(out.status).toBe(400);
		expect(calls.filter((c) => c.init?.method === 'POST')).toEqual([]);
	});

	it('repeats a save once when another instance holds the DDL lock', async () => {
		vi.useFakeTimers();
		try {
			let tries = 0;
			const { event } = formEvent(
				{
					'/api/admin/schemas': () => (++tries === 1 ? json({ error: 'another instance is applying DDL' }, 503) : json(posts)),
				},
				{ schema: JSON.stringify(posts), original: '', renames: '[]' },
			);
			const pending = actions.save(event);
			await vi.advanceTimersByTimeAsync(1000);
			expect(await pending).toEqual({ scope: 'save', saved: posts });
			expect(tries).toBe(2);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('admin/schema preview, delete and rename actions', () => {
	it('answers the statements a save would run', async () => {
		const statements = [{ description: 'add column', sql: 'ALTER TABLE _posts ADD headline TEXT' }];
		const { event } = formEvent({ '/preview-ddl': () => json({ statements }) }, { schema: JSON.stringify(posts), intent: 'save' });
		expect(await actions.preview(event)).toEqual({ scope: 'preview', intent: 'save', statements });
	});

	it('hides a server failure behind a sentence', async () => {
		const { event } = formEvent({ '/api/admin/schemas/posts': () => json({ error: 'pq: relation missing' }, 500) }, { name: 'posts' });
		const out = (await actions.delete(event)) as { data: { error: string } };
		expect(out.data.error).toBe('Check whether your change was saved, then try again.');
	});

	it('moves the table through the rename route', async () => {
		const renamed = { ...posts, name: 'articles' };
		const { event, calls } = formEvent({ '/posts/rename': () => json(renamed) }, { from: 'posts', to: 'articles' });
		expect(await actions.rename(event)).toEqual({ scope: 'rename', from: 'posts', saved: renamed });
		expect(calls.some((c) => c.init?.method === 'PUT' && c.url.includes('/api/admin/schemas/posts/rename'))).toBe(true);
	});
});

describe('admin/schema preview of a save with renames', () => {
	it('asks the engine about the renamed fields under their old names', async () => {
		const { event, calls } = formEvent(
			{ '/preview-ddl': () => json({ statements: [] }) },
			{ schema: JSON.stringify(posts), intent: 'save', renames: JSON.stringify([{ from: 'title', to: 'headline' }]) },
		);
		expect(await actions.preview(event)).toEqual({ scope: 'preview', intent: 'save', statements: [] });
		const sent = JSON.parse(String(calls.find((c) => c.url.includes('/preview-ddl'))?.init?.body));
		expect(sent.fields.map((f: { name: string }) => f.name)).toEqual(['title']);
	});
});

describe('admin/schema history and queued changes', () => {
	it('reads the history of one schema', async () => {
		const entries = [{ version: 2, description: 'drop column sku', up_sql: 'ALTER TABLE _posts DROP COLUMN sku', state: 'pending', created_at: '2026-09-24T00:00:00Z' }];
		const { event } = formEvent({ '/posts/history': () => json({ entries, pending: 1, limit: 200 }) }, { name: 'posts' });
		expect(await actions.history(event)).toEqual({ scope: 'history', name: 'posts', entries, pending: 1, limit: 200 });
	});

	it('says so when the engine serves no history route', async () => {
		const { event } = formEvent({ '/posts/history': () => json({ error: 'not found' }, 404) }, { name: 'posts' });
		const out = (await actions.history(event)) as { status: number; data: { error: string } };
		expect(out.status).toBe(404);
		expect(out.data.error).toBe('There is no saved content type named posts, so it has no history.');
	});

	it('applies the queue for that schema only', async () => {
		const { event, calls } = formEvent({ '/posts/apply-pending': () => json({ applied: 2, canceled: 1 }) }, { name: 'posts' });
		expect(await actions.applyPending(event)).toEqual({ scope: 'applyPending', name: 'posts', applied: 2, canceled: 1 });
		expect(calls.some((c) => c.init?.method === 'POST' && c.url.includes('/api/admin/schemas/posts/apply-pending'))).toBe(true);
	});
});

describe('admin/schema import', () => {
	const plan = { schemas: [{ name: 'articles', action: 'create', ddl: ['CREATE TABLE _articles (...)'] }] };

	it('asks for the plan first and sends the paste with its source', async () => {
		const { event, calls } = formEvent(
			{ '/api/admin/schemas/import': () => json({ applied: false, plan, notes: [], renamed: {} }) },
			{ text: '{"schemas":[]}', source: 'strapi', apply: 'false' },
		);
		const out = await actions.import(event);
		expect(out).toEqual({ scope: 'import', applied: false, plan, renamed: {}, notes: [] });
		const post = calls.find((c) => c.url.includes('/api/admin/schemas/import'));
		expect(post?.url).toContain('from=strapi');
		expect(post?.url).not.toContain('apply=true');
		expect((post?.init?.headers as Record<string, string>)['Content-Type']).toBe('application/json');
	});

	it('runs the plan when asked to apply', async () => {
		const { event, calls } = formEvent(
			{ '/api/admin/schemas/import': () => json({ applied: true, plan }) },
			{ text: 'schemas: []', source: 'lyeve', apply: 'true' },
		);
		expect(await actions.import(event)).toMatchObject({ applied: true });
		expect(calls.find((c) => c.url.includes('/import'))?.url).toContain('apply=true');
	});

	it('relays what the engine says is wrong with the file and hides a server failure', async () => {
		const bad = formEvent({ '/api/admin/schemas/import': () => json({ error: 'line 3: unknown field_type "strng"', code: 'unprocessable_entity' }, 422) }, { text: 'x', source: 'lyeve' });
		expect(((await actions.import(bad.event)) as { data: { error: string } }).data.error).toBe('line 3: unknown field_type "strng"');
		const broken = formEvent({ '/api/admin/schemas/import': () => json({ error: 'pq: deadlock' }, 500) }, { text: 'x', source: 'lyeve' });
		expect(((await actions.import(broken.event)) as { data: { error: string } }).data.error).toBe('Could not import the definitions. Try again.');
		const proxy = formEvent({ '/api/admin/schemas/import': () => json({ error: 'blocked by gateway policy 7' }, 403) }, { text: 'x', source: 'lyeve' });
		expect(((await actions.import(proxy.event)) as { data: { error: string } }).data.error).toBe('Could not import the definitions. Try again.');
	});

	it('claims nothing about the content types when the answer to an applied import is lost', async () => {
		const sent = { text: 'x', source: 'lyeve', apply: 'true' };
		const unsure = 'Check whether the content types were imported, then try again.';
		const broken = formEvent({ '/api/admin/schemas/import': () => json({ error: 'pq: deadlock' }, 500) }, sent);
		expect(await actions.import(broken.event)).toMatchObject({ status: 500, data: { scope: 'import', error: unsure } });
		const dropped = formEvent({ '/api/admin/schemas/import': () => Promise.reject(new TypeError('fetch failed')) }, sent);
		expect(await actions.import(dropped.event)).toMatchObject({ status: 502, data: { scope: 'import', error: unsure } });
	});

	it.each([
		['a body that is not JSON', () => new Response('<html>gateway</html>', { status: 200 })],
		['JSON that holds no object', () => json(null)],
		['no plan', () => json({ applied: true })],
		['a plan with no list', () => json({ applied: true, plan: { schemas: null } })],
	])('claims nothing about the content types when a success holds %s', async (_, reply) => {
		const check = formEvent({ '/api/admin/schemas/import': reply }, { text: 'x', source: 'lyeve' });
		expect(await actions.import(check.event)).toMatchObject({ status: 502, data: { scope: 'import', error: 'Could not import the definitions. Try again.' } });
		const run = formEvent({ '/api/admin/schemas/import': reply }, { text: 'x', source: 'lyeve', apply: 'true' });
		expect(await actions.import(run.event)).toMatchObject({ status: 502, data: { scope: 'import', error: 'Check whether the content types were imported, then try again.' } });
	});

	it('refuses an empty form and an unknown source before calling the engine', async () => {
		const empty = formEvent({}, { source: 'lyeve' });
		expect(((await actions.import(empty.event)) as { status: number }).status).toBe(400);
		const odd = formEvent({}, { text: 'x', source: 'drupal' });
		expect(((await actions.import(odd.event)) as { status: number }).status).toBe(400);
		expect([...empty.calls, ...odd.calls].filter((c) => c.url.includes('/import'))).toEqual([]);
	});
});

describe('admin/schema load streams the row counts', () => {
	const twoTypes = () => json([{ name: 'posts', fields: [] }, { name: 'pages', fields: [] }]);

	it('answers the schemas before the counts, and leaves out a count the answer does not hold', async () => {
		const { event, calls } = loadEvent({
			'/api/admin/schemas/presets': () => json({ presets: [] }),
			'/api/admin/schemas/batch-stats': () => json([{ name: 'posts', rows: 3, table: 'posts', last_updated: null }]),
			'/api/admin/schemas': twoTypes,
		});
		const out = (await load(event)) as unknown as { rowCounts: Promise<Record<string, number>>; isSuperAdmin: boolean };
		expect(out.rowCounts).toBeInstanceOf(Promise);
		expect(await out.rowCounts).toEqual({ posts: 3 });
		expect(out.isSuperAdmin).toBe(true);
		// One read counts every type, and no type is asked for its own stats.
		const stats = calls.filter((c) => c.url.includes('stats'));
		expect(stats).toHaveLength(1);
		expect(new URL(stats[0].url, 'http://localhost').searchParams.get('names')).toBe('posts,pages');
	});

	it('shows no counts when the batch read fails, never a zero', async () => {
		const { event } = loadEvent({
			'/api/admin/schemas/presets': () => json({ presets: [] }),
			'/api/admin/schemas/batch-stats': () => json({ error: 'x' }, 503),
			'/api/admin/schemas': twoTypes,
		});
		const out = (await load(event)) as unknown as { rowCounts: Promise<Record<string, number>> };
		expect(await out.rowCounts).toEqual({});
	});
});

describe('admin/schema saved presets', () => {
	it('saves a preset from a URL and sends only the URL', async () => {
		const { event, calls } = formEvent(
			{ '/api/admin/schemas/presets': () => json({ id: 'blog', name: 'Blog', schemas: [], source: 'saved' }, 201) },
			{ url: 'https://example.com/blog.json' },
		);
		const out = await actions.savePreset(event);
		expect(out).toEqual({ savedPreset: 'blog' });
		const post = calls.find((c) => c.url.endsWith('/api/admin/schemas/presets'));
		expect(post?.init?.method).toBe('POST');
		expect(JSON.parse(String(post?.init?.body))).toEqual({ url: 'https://example.com/blog.json' });
	});

	it('saves a pasted document as the document', async () => {
		const { event, calls } = formEvent(
			{ '/api/admin/schemas/presets': () => json({ id: 'blog', name: 'Blog', schemas: [] }, 201) },
			{ document: 'id: blog' },
		);
		await actions.savePreset(event);
		const post = calls.find((c) => c.url.endsWith('/api/admin/schemas/presets'));
		expect(JSON.parse(String(post?.init?.body))).toEqual({ document: 'id: blog' });
	});

	it('refuses nothing, and both, before asking the engine', async () => {
		for (const fields of [{}, { url: 'https://example.com/x', document: '{}' }] as Record<string, string>[]) {
			const { event, calls } = formEvent({}, fields);
			expect(await actions.savePreset(event)).toMatchObject({ status: 400 });
			expect(calls.filter((c) => c.url.includes('/presets'))).toEqual([]);
		}
	});

	it('names a built-in id and an unreachable URL for what they are', async () => {
		const clash = formEvent({ '/api/admin/schemas/presets': () => json({ error: 'a built-in preset already uses that id' }, 409) }, { document: '{}' });
		expect(await actions.savePreset(clash.event)).toMatchObject({ status: 409, data: { saveError: expect.stringContaining('built-in') } });
		const gone = formEvent({ '/api/admin/schemas/presets': () => json({ error: 'bad gateway' }, 502) }, { url: 'https://example.com/x' });
		expect(await actions.savePreset(gone.event)).toMatchObject({ status: 502 });
	});

	it('relays the license refusal of a save', async () => {
		const { event } = formEvent(
			{ '/api/admin/schemas/presets': () => json({ error: 'payment_required', plugin: 'schema', feature: 'feature:example_feature' }, 402) },
			{ url: 'https://example.com/blog.json' },
		);
		expect(await actions.savePreset(event)).toMatchObject({ status: 402, data: { refused: { kind: 'feature' }, saveError: expect.any(String) } });
	});

	it('deletes a saved preset by id', async () => {
		const { event, calls } = formEvent({ '/api/admin/schemas/presets/blog': () => new Response(null, { status: 204 }) }, { id: 'blog' });
		expect(await actions.deletePreset(event)).toEqual({ deletedPreset: 'blog' });
		expect(calls.find((c) => c.url.includes('/presets/blog'))?.init?.method).toBe('DELETE');
	});
});

function fileEvent(routes: Record<string, Route>, file?: File, text?: string) {
	const { fetch, calls } = fetchFor(routes);
	const form = new FormData();
	form.set('tenant', '');
	if (file) form.set('file', file);
	if (text !== undefined) form.set('text', text);
	return {
		calls,
		event: {
			fetch,
			cookies: mockCookies(),
			request: { formData: async () => form },
			url: new URL('http://localhost/admin/schema'),
			params: {},
		} as never,
	};
}

describe('admin/schema preset import', () => {
	const IMPORT = '/api/admin/schemas/presets/import';
	const yaml = new File(['id: notes\nschemas:\n  - name: notes\n'], 'notes.yaml', { type: 'application/yaml' });

	it('sends the file text as the document and answers with what was created', async () => {
		const { event, calls } = fileEvent({ [IMPORT]: () => json({ created: ['notes', 'note_tags'] }, 201) }, yaml);
		expect(await actions.importPreset(event)).toEqual({ importedPreset: ['notes', 'note_tags'] });
		const post = calls.find((c) => c.url.endsWith(IMPORT));
		expect(post?.init?.method).toBe('POST');
		expect(JSON.parse(String(post?.init?.body))).toEqual({ document: 'id: notes\nschemas:\n  - name: notes\n' });
	});

	it('puts a 409 and a 422 on the file field in the API words', async () => {
		const clash = fileEvent({ [IMPORT]: () => json({ error: 'content type "notes" already exists', code: 'conflict' }, 409) }, yaml);
		expect(await actions.importPreset(clash.event)).toMatchObject({
			status: 409,
			data: { importError: 'content type "notes" already exists', importField: 'file' },
		});
		const invalid = fileEvent({ [IMPORT]: () => json({ error: 'a preset creates at most 20 content types', code: 'validation_failed' }, 422) }, yaml);
		expect(await actions.importPreset(invalid.event)).toMatchObject({
			status: 422,
			data: { importError: 'a preset creates at most 20 content types', importField: 'file' },
		});
	});

	it('keeps a 5xx and a dropped connection in its own words and claims nothing', async () => {
		const uncertain = "Check whether the preset's content types were created, then try again.";
		const down = fileEvent({ [IMPORT]: () => new Response('<html>Bad Gateway</html>', { status: 502 }) }, yaml);
		expect(await actions.importPreset(down.event)).toMatchObject({ status: 502, data: { importError: uncertain, importField: '' } });
		const dropped = fileEvent(
			{
				[IMPORT]: () => {
					throw new TypeError('fetch failed');
				},
			},
			yaml,
		);
		expect(await actions.importPreset(dropped.event)).toMatchObject({ status: 502, data: { importError: uncertain } });
	});

	it('refuses no file and a file over 1 MB before asking the engine', async () => {
		const none = fileEvent({});
		expect(await actions.importPreset(none.event)).toMatchObject({ status: 400, data: { importError: 'Paste a preset or choose a file.', importField: '' } });
		const blank = fileEvent({}, undefined, '  \n ');
		expect(await actions.importPreset(blank.event)).toMatchObject({ status: 400, data: { importError: 'Paste a preset or choose a file.' } });
		const big = fileEvent({}, new File([new Uint8Array(1024 * 1024 + 1)], 'big.json'));
		expect(await actions.importPreset(big.event)).toMatchObject({ status: 413, data: { importError: 'Choose a file of 1 MB or less.', importField: 'file' } });
		expect([...none.calls, ...blank.calls, ...big.calls].filter((c) => c.url.includes('/presets'))).toEqual([]);
	});

	it('sends a pasted preset trimmed and puts its refusal on the paste field', async () => {
		const { event, calls } = fileEvent({ [IMPORT]: () => json({ created: ['notes'] }, 201) }, undefined, '\n{"id":"notes"}\n  ');
		expect(await actions.importPreset(event)).toEqual({ importedPreset: ['notes'] });
		const post = calls.find((c) => c.url.endsWith(IMPORT));
		expect(JSON.parse(String(post?.init?.body))).toEqual({ document: '{"id":"notes"}' });
		const clash = fileEvent({ [IMPORT]: () => json({ error: 'content type "notes" already exists', code: 'conflict' }, 409) }, undefined, 'id: notes\n');
		expect(await actions.importPreset(clash.event)).toMatchObject({
			status: 409,
			data: { importError: 'content type "notes" already exists', importField: 'text' },
		});
	});

	it('sends the file and ignores the paste when both are sent', async () => {
		const { event, calls } = fileEvent({ [IMPORT]: () => json({ created: ['notes'] }, 201) }, yaml, 'id: pasted\n');
		expect(await actions.importPreset(event)).toEqual({ importedPreset: ['notes'] });
		const post = calls.find((c) => c.url.endsWith(IMPORT));
		expect(JSON.parse(String(post?.init?.body))).toEqual({ document: 'id: notes\nschemas:\n  - name: notes\n' });
	});

	it('measures a paste in bytes and refuses one over 1 MB before asking the engine', async () => {
		// Each é is two bytes in UTF-8, so this paste is under the limit in
		// characters and over it in bytes.
		const big = fileEvent({}, undefined, 'é'.repeat(512 * 1024 + 1));
		expect(await actions.importPreset(big.event)).toMatchObject({ status: 413, data: { importError: 'Paste a preset of 1 MB or less.', importField: 'text' } });
		expect(big.calls.filter((c) => c.url.includes('/presets'))).toEqual([]);
	});

	it('refuses a paste over 1 MB without parsing it', async () => {
		const parse = vi.spyOn(JSON, 'parse');
		try {
			const paste = `{"id":"${'a'.repeat(1024 * 1024)}"}`;
			const big = fileEvent({}, undefined, paste);
			expect(await actions.importPreset(big.event)).toMatchObject({ status: 413, data: { importField: 'text' } });
			expect(parse.mock.calls.filter(([text]) => text === paste)).toEqual([]);
		} finally {
			parse.mockRestore();
		}
	});
});

describe('admin/schema save that got no answer', () => {
	it('tells the page whether the write may have landed', async () => {
		const save = (answer: Route) => actions.save(formEvent({ '/api/admin/schemas': answer }, { schema: JSON.stringify(posts), original: 'posts' }).event);
		expect(await save(() => json({ error: 'db down' }, 500))).toMatchObject({ data: { unanswered: true } });
		expect(await save(() => { throw new Error('reset'); })).toMatchObject({ data: { unanswered: true } });
		expect(await save(() => json({ error: 'no', code: 'SCHEMA_INVALID' }, 422))).toMatchObject({ status: 422, data: { unanswered: false } });
	});
});

describe('admin/schema writes from a page opened for another tenant', () => {
	const schema = JSON.stringify(posts);
	/** Every action that changes something, with a form it would otherwise carry out. */
	const writes: [keyof typeof actions, Record<string, string>][] = [
		['save', { schema, original: 'posts', version: 'v1' }],
		['delete', { name: 'posts' }],
		['rename', { from: 'posts', to: 'articles' }],
		['applyPending', { name: 'posts' }],
		['import', { source: 'lyeve', text: '{"schemas":[]}', apply: 'true' }],
		['preset', { id: 'notes' }],
		['savePreset', { document: 'id: notes' }],
		['importPreset', { text: 'id: notes' }],
		['deletePreset', { id: 'notes' }],
		['saveLayout', { positions: '{}' }],
	];

	/** Posts to an action as the account that holds the session now, which acts in `tenant_id`. */
	async function post(action: keyof typeof actions, fields: Record<string, string>, me: Record<string, unknown>) {
		const asked: string[] = [];
		const fetch = signedIn((async (url: string) => {
			asked.push(String(url));
			return json({ plan: { schemas: [] } });
		}) as unknown as typeof globalThis.fetch, { id: 'u2', roles: ['super_admin'], ...me });
		const form = new FormData();
		for (const [k, v] of Object.entries(fields)) form.set(k, v);
		const event = { fetch, cookies: mockCookies(), request: { formData: async () => form }, url: new URL('http://localhost/admin/schema'), params: {} } as never;
		const answer = (await actions[action](event)) as { status?: number; data?: Record<string, unknown> };
		const said = answer.data ?? {};
		return { asked, status: answer.status, said: said.error ?? said.saveError ?? said.importError ?? said.layoutError };
	}

	it('covers every action but the two that only read', () => {
		expect([...writes.map(([name]) => name), 'history', 'preview'].sort()).toEqual(Object.keys(actions).sort());
	});

	it.each(writes)('refuses %s before it asks the engine for anything', async (action, fields) => {
		for (const [opened, now] of [['harbor', 'lagoon'], ['harbor', ''], ['', 'lagoon']])
			expect(await post(action, { ...fields, tenant: opened }, { tenant_id: now }), `${opened} then ${now}`).toEqual({ asked: [], status: 409, said: OTHER_TENANT });
	});

	it.each(writes)('refuses %s from a form that names no tenant', async (action, fields) => {
		const { asked, said } = await post(action, fields, { tenant_id: 'harbor' });
		expect(asked).toEqual([]);
		expect(said).toBe('This form is missing its tenant. Reload the page and try again.');
	});

	it.each(writes)('carries out %s for any account of the same tenant, or of none', async (action, fields) => {
		for (const me of [{ tenant_id: 'harbor' }, { id: 'a-colleague', tenant_id: 'harbor' }, { tenant_id: '' }, {}]) {
			const { asked, said } = await post(action, { ...fields, tenant: 'tenant_id' in me ? String(me.tenant_id) : '' }, me);
			expect(asked.length).toBeGreaterThan(0);
			expect(said).toBeUndefined();
		}
	});

	it('hands the page the tenant the session acts in', async () => {
		for (const [me, tenant] of [[{ tenant_id: 'harbor' }, 'harbor'], [{}, '']] as const) {
			const { fetch } = fetchFor(schemaRoutes);
			const out = await load({ fetch: signedIn(fetch, { roles: ['admin'], ...me }), cookies: mockCookies() } as never);
			expect(out).toMatchObject({ tenant });
		}
	});
});
