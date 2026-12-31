import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Cookies } from '@sveltejs/kit';

const client = vi.hoisted(() => ({
	post: vi.fn(async (_path: string, _body: unknown) => ({ id: 'e1' })),
}));

// Reads and writes share one session client, as they do in the load and the
// action. Writes land in `client` and reads in `reads`.
// The strip is the real one, so a test sees what reaches the engine.
vi.mock('#lib/server/authz.ts', async (importActual) => ({
	requireUser: vi.fn(async () => ({ id: 'u1' })),
	// The read of the type's access goes to `access`, so the other reads
	// keep their order in `reads`.
	authedClient: vi.fn(() => ({
		post: client.post,
		get: (path: string) => (path.includes('/content/access?') ? access.get(path) : reads.get(path)),
	})),
	stripProtectedFields: (await importActual<typeof import('#lib/server/authz.ts')>()).stripProtectedFields,
}));

/** actionError relays a 4xx reason only when the throw is the client's own
    error type, so the fake has to be that type. */
const { FakeApiError } = vi.hoisted(() => ({
	FakeApiError: class extends Error {
		status: number;
		constructor(message: string, status: number) {
			super(message);
			this.status = status;
		}
	},
}));
const reads = vi.hoisted(() => ({ get: vi.fn(async (_path: string): Promise<unknown> => ({})) }));
const EVERY_ACTION = { allowed_actions: ['create', 'delete', 'read', 'update'], hidden_fields: [] };
const access = vi.hoisted(() => ({ get: vi.fn(async (_path: string): Promise<unknown> => ({})) }));
vi.mock('@lyeve-labs/client', () => ({
	ApiError: FakeApiError,
}));

const rest = vi.hoisted(() => ({
	getSchema: vi.fn(async () => ({
		name: 'surveys',
		display_name: 'Surveys',
		fields: [
			{ name: 'title', field_type: 'text' },
			{ name: 'active', field_type: 'boolean' },
		],
	})),
}));
vi.mock('@lyeve-labs/client-rest', () => rest);

const relations = vi.hoisted(() => ({
	// Takes the event, not a fetch and a token: the CSRF header the write needs
	// is built from the event's cookies in one place.
	setEntryRelations: vi.fn(
		async (_event: unknown, _entryID: string, _byField: Record<string, LinkChanges>): Promise<string | null> => null,
	),
}));
vi.mock('#lib/server/content-relations.ts', () => relations);

import { isHttpError, isRedirect } from '@sveltejs/kit';
import { actions, load } from './+page.server';
import type { LinkChanges } from '#lib/utils/content-form.ts';

function cookies(): Cookies {
	return { get: vi.fn(() => 'tok') } as unknown as Cookies;
}

async function create(
	data: Record<string, unknown>,
	m2m?: Record<string, LinkChanges>,
	address = 'http://localhost/admin/content/surveys/new',
	slug = '',
	tried = '',
) {
	const form = new FormData();
	form.set('data', JSON.stringify(data));
	if (m2m) form.set('m2m_relations', JSON.stringify(m2m));
	if (slug) form.set('slug', slug);
	if (tried) form.set('tried', tried);
	const event = {
		url: new URL(address),
		request: { formData: async () => form },
		params: { schema: 'surveys' },
		fetch: vi.fn(),
		cookies: cookies(),
	};
	// A successful action ends in a redirect, which SvelteKit throws.
	try {
		return { result: await actions.default(event as never) };
	} catch (threw) {
		return { result: undefined, threw };
	}
}

beforeEach(() => {
	client.post.mockClear();
	relations.setEntryRelations.mockClear();
});

describe('creating a content entry', () => {
	/**
	 * Content has two stores. Everything else in this section reads the admin
	 * store. A create posted to the v1 routes would leave the listing it
	 * redirects to showing nothing, and the entry could never be opened again.
	 */
	it('writes to the store the rest of the section reads', async () => {
		await create({ title: 'Contact', active: false });
		expect(client.post).toHaveBeenCalledOnce();
		expect(client.post.mock.calls[0][0]).toBe('/api/admin/content');
	});

	it('sends the schema, an identity and the field values as the body', async () => {
		await create({ title: 'Contact', active: false });
		const body = client.post.mock.calls[0][1] as Record<string, unknown>;
		expect(body.schema).toBe('surveys');
		expect(body.title).toBe('Contact');
		expect(body.slug).toMatch(/^contact-/);
		expect(body.body).toEqual({ title: 'Contact', active: false });
	});

	it('keeps a false boolean in the body', async () => {
		// A field left at its default is a value the operator chose, not an
		// absence: the entry is inactive, and the row has to say so.
		await create({ title: 'Contact', active: false });
		const body = client.post.mock.calls[0][1] as { body: Record<string, unknown> };
		expect(body.body.active).toBe(false);
	});

	it('keeps the value of a field the schema names status', async () => {
		// An order's state is an ordinary field. The entry's own status is not
		// in the body, so the name guards nothing there.
		await create({ title: 'Order 7', status: 'shipped', system: 'north', created_by: 'Ana' });
		const body = client.post.mock.calls[0][1] as { body: Record<string, unknown> };
		expect(body.body).toEqual({ title: 'Order 7', status: 'shipped', system: 'north', created_by: 'Ana' });
	});

	it('leaves out the columns the engine writes itself', async () => {
		await create({ title: 'Order 7', id: 'x', _status: 'published', tenant_id: 't2', created_at: 't' });
		const body = client.post.mock.calls[0][1] as { body: Record<string, unknown> };
		expect(body.body).toEqual({ title: 'Order 7' });
	});

	it('names no status, so the store opens the entry as a draft', async () => {
		await create({ title: 'Contact' });
		expect(client.post.mock.calls[0][1]).not.toHaveProperty('status');
	});

	it('writes the relations against the id the admin store gave back', async () => {
		await create({ title: 'Contact' }, { tags: { add: ['t1', 't2'], remove: [] } });
		expect(relations.setEntryRelations).toHaveBeenCalledOnce();
		const [event, entryID, byField] = relations.setEntryRelations.mock.calls[0];
		// The event carries the session and CSRF cookies. Anything else here
		// sends Bearer alone, which the engine refuses with 403.
		expect(event).toHaveProperty('cookies');
		expect(entryID).toBe('e1');
		expect(byField).toEqual({ tags: { add: ['t1', 't2'], remove: [] } });
	});

	it('reports links the plugin refused instead of redirecting as a success', async () => {
		relations.setEntryRelations.mockResolvedValueOnce('In tags, 1 link could not be added.');
		const { result, threw } = await create({ title: 'Contact' }, { tags: { add: ['t1'], remove: [] } });
		expect(threw).toBeUndefined();
		const data = (result as { data: { error: string; created: string } }).data;
		expect(data.error).toContain('Entry created.');
		expect(data.error).toContain('In tags, 1 link could not be added.');
		expect(data.created).toBe('e1');
	});

	// The plugin answers a value the schema refuses with an errors array and no
	// error key, so the message the client carries is the raw body.
	it('reads a schema refusal into a message per field', async () => {
		const refusal = Object.assign(
			new FakeApiError('{"errors":[{"field":"title","message":"must be an email"}]}', 422),
			{ body: { errors: [{ field: 'title', message: 'must be an email', code: 'email', rule: 'email' }] } },
		);
		client.post.mockRejectedValueOnce(refusal);
		const { result } = await create({ title: 'Contact' });
		const failure = result as { status: number; data: { error: string; fieldErrors: Record<string, string> } };
		expect(failure.status).toBe(422);
		expect(failure.data.fieldErrors).toEqual({ title: 'must be an email' });
		expect(failure.data.error).toBe('Check the highlighted fields.');
		expect(failure.data.error).not.toContain('{');
	});

	it('relays the reason a create was refused', async () => {
		client.post.mockRejectedValueOnce(
			Object.assign(new FakeApiError('slug already in use', 409), { body: { error: 'slug already in use', code: 'conflict' } }),
		);
		const { result } = await create({ title: 'Contact' });
		expect(JSON.stringify(result)).toContain('slug already in use');
	});
});

/*
 * A role may create entries it cannot read. The editor the create would
 * redirect to refuses that role, so the action keeps it on the form and
 * says the entry was made.
 */
describe('creating an entry the role cannot read back', () => {
	it('stays on the form and says the entry was created', async () => {
		access.get.mockResolvedValueOnce({ schema: 'surveys', hidden_fields: [], allowed_actions: ['create'] });

		const { result, threw } = await create({ title: 'Contact', active: false });

		expect(threw).toBeUndefined();
		expect(client.post).toHaveBeenCalledOnce();
		expect(result).toEqual({ createdUnreadable: 'Entry created. Your role cannot open entries of Surveys.' });
	});

	it('returns to the list when the role may read the entry', async () => {
		access.get.mockResolvedValueOnce({ schema: 'surveys', ...EVERY_ACTION });

		const { threw } = await create({ title: 'Contact', active: false });

		expect(isRedirect(threw) && threw.location).toBe('/admin/content/surveys');
	});

	it('returns to the list the reader opened the form from, its search and page kept', async () => {
		access.get.mockResolvedValueOnce({ schema: 'surveys', ...EVERY_ACTION });

		const { threw } = await create(
			{ title: 'Contact', active: false },
			undefined,
			'http://localhost/admin/content/surveys/new?q=contact&status=draft&offset=50',
		);

		expect(isRedirect(threw) && threw.location).toBe('/admin/content/surveys?q=contact&status=draft&offset=50');
	});
});

describe('opening the new entry form', () => {
	const localizedSchema = { name: 'surveys', display_name: 'Surveys', with_localization: true, fields: [] };

	type Opened = {
		locales: { ok: boolean; value?: unknown } | null;
		relations: Record<string, { items: unknown[]; total: number; failed: boolean }>;
	};

	function open(running: string[], roles: string[] = ['admin']) {
		return Promise.resolve(
			load({
				fetch: vi.fn(),
				cookies: cookies(),
				params: { schema: 'surveys' },
				url: new URL('http://localhost/admin/content/surveys/new'),
				parent: async () => ({ plugins: { state: 'named', running, withheld: [] }, user: { id: 'u1', roles } }),
			} as never),
		) as Promise<Opened>;
	}

	const relatedSchema = {
		name: 'surveys',
		display_name: 'Surveys',
		fields: [{ name: 'author', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'author' }],
	};

	beforeEach(() => {
		reads.get.mockReset();
		access.get.mockReset();
		access.get.mockResolvedValue({ schema: 'surveys', ...EVERY_ACTION });
		rest.getSchema.mockClear();
	});

	const withSecret = {
		name: 'surveys',
		display_name: 'Surveys',
		fields: [
			{ name: 'title', field_type: 'text' },
			{ name: 'secret', field_type: 'text', required: true },
		],
	};

	it('leaves out of the form every field the rules hide', async () => {
		rest.getSchema.mockResolvedValueOnce(withSecret as never);
		access.get.mockResolvedValueOnce({ schema: 'surveys', hidden_fields: ['secret'], allowed_actions: ['create', 'read'] });

		const data = (await open([])) as unknown as { schemaDef: { fields: { name: string }[] } };

		expect(data.schemaDef.fields.map((f) => f.name)).toEqual(['title']);
	});

	it('refuses the form when the rules do not allow a create on the type', async () => {
		rest.getSchema.mockResolvedValueOnce(withSecret as never);
		access.get.mockResolvedValueOnce({ schema: 'surveys', hidden_fields: [], allowed_actions: ['read', 'update'] });

		const thrown = await open([]).catch((err: unknown) => err);

		expect(isHttpError(thrown) && thrown.status).toBe(403);
		expect(isHttpError(thrown) && thrown.body.message).toBe(
			'Your role cannot create entries of Surveys. Ask a super admin if you need it.',
		);
		expect(isHttpError(thrown) && thrown.body.subject).toBe('Surveys');
	});

	it('refuses the form when the rules allow nothing on the type', async () => {
		rest.getSchema.mockResolvedValueOnce(withSecret as never);
		access.get.mockResolvedValueOnce({ schema: 'surveys', hidden_fields: [], allowed_actions: [] });

		const thrown = await open([]).catch((err: unknown) => err);

		expect(isHttpError(thrown) && thrown.status).toBe(403);
	});

	it('opens the form for a role that may create entries it cannot read', async () => {
		rest.getSchema.mockResolvedValueOnce(withSecret as never);
		access.get.mockResolvedValueOnce({ schema: 'surveys', hidden_fields: [], allowed_actions: ['create'] });

		const data = (await open([])) as unknown as { schemaDef: { fields: { name: string }[] } };

		expect(data.schemaDef.fields.map((f) => f.name)).toEqual(['title', 'secret']);
		expect(new URL(String(access.get.mock.calls[0][0]), 'http://localhost').searchParams.get('schema')).toBe('surveys');
	});

	it('draws an outage of the rules as an outage that can be retried', async () => {
		rest.getSchema.mockResolvedValueOnce(withSecret as never);
		access.get.mockRejectedValueOnce(new FakeApiError('database error', 503));

		const thrown = await open([]).catch((err: unknown) => err);

		expect(isHttpError(thrown) && thrown.status).toBe(503);
	});

	it('opens the whole form for an engine that cannot say the access', async () => {
		rest.getSchema.mockResolvedValueOnce(withSecret as never);
		access.get.mockRejectedValueOnce(new FakeApiError('invalid id', 400));

		const data = (await open([])) as unknown as { schemaDef: { fields: { name: string }[] } };

		expect(data.schemaDef.fields.map((f) => f.name)).toEqual(['title', 'secret']);
	});

	it('opens a localized schema without the localization plugin, and offers no locale', async () => {
		rest.getSchema.mockResolvedValueOnce(localizedSchema as never);

		const data = await open([]);

		expect(data.locales).toBeNull();
		expect(reads.get).not.toHaveBeenCalled();
	});

	it('keeps the form when the locales cannot be read, and says so', async () => {
		rest.getSchema.mockResolvedValueOnce(localizedSchema as never);
		reads.get.mockRejectedValueOnce(new FakeApiError('down', 503));

		const data = await open(['localization']);

		expect(data.locales?.ok).toBe(false);
	});

	it('offers the enabled locales while the plugin runs', async () => {
		rest.getSchema.mockResolvedValueOnce(localizedSchema as never);
		reads.get.mockResolvedValueOnce({ default_locale: 'en', enabled_locales: ['en', 'fr'] });

		const data = await open(['localization']);

		expect(data.locales).toEqual({
			ok: true,
			value: [
				{ code: 'en', name: 'en', is_default: true },
				{ code: 'fr', name: 'fr', is_default: false },
			],
		});
	});

	it('hands the media picker null when the library could not be read', async () => {
		const withMedia = { name: 'surveys', display_name: 'Surveys', fields: [{ name: 'cover', field_type: 'media' }] };
		rest.getSchema.mockResolvedValueOnce(withMedia as never);
		reads.get.mockRejectedValueOnce(new FakeApiError('down', 503));
		const failed = (await open([])) as unknown as { mediaChoices: unknown };
		expect(failed.mediaChoices).toBeNull();

		rest.getSchema.mockResolvedValueOnce(withMedia as never);
		reads.get.mockResolvedValueOnce({ data: [] });
		const empty = (await open([])) as unknown as { mediaChoices: unknown };
		expect(empty.mediaChoices).toEqual([]);
	});

	it('reports an outage as an outage, not as a schema that is not there', async () => {
		rest.getSchema.mockRejectedValueOnce(new FakeApiError('down', 503) as never);

		const thrown = await open([]).catch((err: unknown) => err);

		expect(isHttpError(thrown) && thrown.status).toBe(503);
	});

	it('refuses an editor, whose Create the engine would refuse, before reading anything', async () => {
		const thrown = await open([], ['editor']).catch((err: unknown) => err);

		expect(isHttpError(thrown) && thrown.status).toBe(403);
		expect(rest.getSchema).not.toHaveBeenCalled();
	});

	it('reads each related collection from the admin store, one page of 50', async () => {
		rest.getSchema.mockResolvedValueOnce(relatedSchema as never);
		reads.get.mockResolvedValueOnce({ data: [{ id: 'a1', title: 'Ada' }], total_count: 900 });

		const data = await open([]);

		const asked = new URL(String(reads.get.mock.calls[0][0]), 'http://localhost');
		expect(asked.pathname).toBe('/api/admin/content');
		expect(asked.searchParams.get('schema')).toBe('author');
		expect(asked.searchParams.get('limit')).toBe('50');
		expect(data.relations.author).toMatchObject({ total: 900, failed: false });
		expect(data.relations.author.items).toHaveLength(1);
	});

	it('marks a related collection whose read failed, rather than calling it empty', async () => {
		rest.getSchema.mockResolvedValueOnce(relatedSchema as never);
		reads.get.mockRejectedValueOnce(new FakeApiError('down', 503));

		const data = await open([]);

		expect(data.relations.author).toEqual({ items: [], total: 0, failed: true });
	});
});

describe('a create sent again after a lost answer', () => {
	const NEW = 'http://localhost/admin/content/surveys/new';
	const taken = () => Object.assign(new FakeApiError('slug is already taken by another entry of this content type', 409), { body: { error: 'slug is already taken by another entry of this content type', code: 'conflict' } });
	type Failure = { status: number; data: Record<string, unknown> };

	it('says that the first answer was lost, so the form keeps its slug', async () => {
		client.post.mockRejectedValueOnce(new TypeError('fetch failed'));
		const { result } = await create({ title: 'Contact' }, undefined, NEW, 'contact-abc123');
		expect((result as Failure).data).toEqual({ error: 'Check whether your change was saved, then try again.', unanswered: true });
		expect(client.post.mock.calls[0][1]).toMatchObject({ slug: 'contact-abc123' });
	});

	it('links to the entry the first one made', async () => {
		client.post.mockRejectedValueOnce(taken());
		reads.get.mockResolvedValueOnce({ data: [{ id: 'e6', slug: 'x-contact-abc123' }, { id: 'e7', slug: 'contact-abc123' }] });
		const { result } = await create({ title: 'Contact us' }, undefined, NEW, 'contact-abc123');
		expect(reads.get).toHaveBeenLastCalledWith('/api/admin/content?schema=surveys&q=contact-abc123&limit=5');
		expect((result as Failure).data).toEqual({ error: 'This entry was already created. Open it to check what was saved.', created: 'e7' });
	});

	it.each([
		['a role that may not read it', () => reads.get.mockRejectedValueOnce(new FakeApiError('no', 403))],
		['a role the engine shows no draft', () => reads.get.mockResolvedValueOnce({ data: [] })],
		['an outage', () => reads.get.mockRejectedValueOnce(new FakeApiError('no', 503))],
	])('says that the entry was created when %s keeps it from being loaded', async (_what, answer) => {
		client.post.mockRejectedValueOnce(taken());
		answer();
		const { result } = await create({ title: 'Contact' }, undefined, NEW, 'contact-abc123');
		expect((result as Failure).data).toEqual({
			error: 'This entry was already created, but it could not be loaded. Try again, or reload the page to start a new one.',
		});
	});

	it.each([
		['no entry has the slug', () => reads.get.mockResolvedValueOnce({ data: [] })],
		['the entry could not be looked up', () => reads.get.mockRejectedValueOnce(new FakeApiError('no', 503))],
	])('relays a refusal about another unique field when %s', async (_what, answer) => {
		client.post.mockRejectedValueOnce(Object.assign(new FakeApiError('email is already in use', 409), { body: { error: 'email is already in use', code: 'conflict' } }));
		answer();
		const { result } = await create({ title: 'Contact' }, undefined, NEW, 'contact-abc123');
		expect((result as Failure).data).toEqual({ error: 'email is already in use' });
	});

	it('finds the entry of a type whose slug field was left empty', async () => {
		client.post.mockRejectedValueOnce(taken());
		reads.get.mockResolvedValueOnce({ data: [{ id: 'e7', slug: 'contact-abc123' }] });
		const { result } = await create({ title: 'Contact', slug: '' }, undefined, NEW, 'contact-abc123');
		expect(reads.get, 'a filter would read the empty field').toHaveBeenLastCalledWith('/api/admin/content?schema=surveys&q=contact-abc123&limit=5');
		expect((result as Failure).data.created).toBe('e7');
	});

	describe('with the slug the reader typed the first time', () => {
		const again = () => create({ title: 'Contact', slug: 'contact' }, undefined, NEW, '', 'contact');

		it('says that the first try may have made the entry, and names it', async () => {
			client.post.mockRejectedValueOnce(taken());
			reads.get.mockResolvedValueOnce({ data: [{ id: 'e7', slug: 'contact' }] });
			expect(((await again()).result as Failure).data).toEqual({
				error: 'An entry with this slug already exists. Your first try may have created it. Open it to check.',
				holder: 'e7',
			});
			expect(reads.get).toHaveBeenLastCalledWith('/api/admin/content?schema=surveys&filters%5Bslug%5D=contact&limit=5');
		});

		it('blames no other entry when it cannot be loaded', async () => {
			client.post.mockRejectedValueOnce(taken());
			reads.get.mockRejectedValueOnce(new FakeApiError('no', 403));
			expect(((await again()).result as Failure).data).toEqual({ error: 'An entry with this slug already exists. Your first try may have created it.' });
		});

		it('names no entry when the slug is taken in the tenant and none of this type has it', async () => {
			const elsewhere = 'slug is already taken in this tenant';
			client.post.mockRejectedValueOnce(Object.assign(new FakeApiError(elsewhere, 409), { body: { error: elsewhere, code: 'conflict' } }));
			reads.get.mockResolvedValueOnce({ data: [] });
			expect(((await again()).result as Failure).data).toEqual({ error: 'An entry with this slug already exists. Your first try may have created it.' });
		});

		it('relays that another content type has the slug', async () => {
			const other = 'slug is already taken by content type "pages"; a slug is unique per tenant, not per content type';
			client.post.mockRejectedValueOnce(Object.assign(new FakeApiError(other, 409), { body: { error: other, code: 'conflict' } }));
			reads.get.mockResolvedValueOnce({ data: [] });
			expect(((await again()).result as Failure).data).toEqual({ error: other });
		});
	});

	it('claims nothing about a typed slug on its first try', async () => {
		reads.get.mockClear();
		client.post.mockRejectedValueOnce(taken());
		const { result } = await create({ title: 'Contact', slug: 'contact' }, undefined, NEW, 'contact-abc123');
		expect(client.post.mock.calls[0][1]).toMatchObject({ slug: 'contact' });
		expect((result as Failure).data).toEqual({ error: 'slug is already taken by another entry of this content type' });
		expect(reads.get).not.toHaveBeenCalled();
	});
});
