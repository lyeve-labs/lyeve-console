import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cookies } from '@sveltejs/kit';

vi.mock('#lib/server/authz.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/server/authz.ts')>()),
	requireUser: vi.fn(async () => ({ id: 'u1' })),
}));

const definition = vi.hoisted(() => ({ fields: [] as unknown[] }));
vi.mock('#lib/server/list-definitions.ts', () => ({
	readListDefinitions: vi.fn(async () => ({ def: { name: 'posts', fields: definition.fields }, defs: {}, access: {} })),
}));

import { actions } from './+page.server';

const FIELDS = [
	{ name: 'title', field_type: 'text' },
	{ name: 'stage', field_type: 'text', options: ['draft', 'review', 'published'] },
	{ name: 'views', field_type: 'integer' },
	{ name: 'tags', field_type: 'relation', relation_type: 'many_to_many', relation_to: 'tag' },
	{ name: 'author', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'people' },
];

beforeEach(() => {
	definition.fields = FIELDS;
});

function json(body: string | object, status = 200): Response {
	return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' },
	});
}

const STORED = '{"id":"e1","schema":"posts","title":"Launch","body":{"title":"Launch","stage":"draft","views":9007199254740993,"tags":["t1"],"author_id":"p1"}}';

/** Posts one move, with the entry read as `stored` and the write answered by `write`. */
async function move(values: Record<string, string>, { stored = () => json(STORED), write = () => json({}) } = {}) {
	const jar: Record<string, string> = { '__Host-sys_session': 'tok', '__Host-csrf': 'csrf' };
	const writes: { path: string; body: unknown }[] = [];
	const conditions: (string | null)[] = [];
	const fetch = vi.fn(async (path: string, init?: RequestInit) => {
		if ((init?.method ?? 'GET') === 'GET') return stored();
		writes.push({ path: `${init?.method} ${path}`, body: JSON.parse(String(init?.body)) });
		conditions.push(new Headers(init?.headers).get('If-Match'));
		return write();
	});
	const form = new FormData();
	for (const [name, value] of Object.entries(values)) form.set(name, value);
	const out = (await actions.moveEntry({
		fetch,
		cookies: { get: (n: string) => jar[n], set: vi.fn(), delete: vi.fn(), getAll: () => [], serialize: () => '' } as unknown as Cookies,
		params: { schema: 'posts' },
		url: new URL('http://localhost/admin/content/posts'),
		request: { formData: async () => form },
	} as never)) as { status?: number; data?: { error: string }; moved?: string };
	return { out, writes, conditions };
}

const TO_REVIEW = { id: 'e1', field: 'stage', from: 'draft', to: 'review' };

describe('moving an entry on the board', () => {
	it('writes the whole entry back with the one field changed', async () => {
		const { out, writes } = await move(TO_REVIEW);
		// The write replaces the body, so a field left out would be cleared. A
		// link kept beside the entry is refused in a body, and an integer past
		// 2^53 goes back as its digits.
		expect(writes).toEqual([
			{
				path: 'PUT /api/admin/content/e1',
				body: { body: { title: 'Launch', stage: 'review', views: '9007199254740993', author_id: 'p1' } },
			},
		]);
		expect(out).toEqual({ moved: 'e1' });
	});

	it('clears the field for the column with no value', async () => {
		const { writes } = await move({ ...TO_REVIEW, to: '' });
		expect((writes[0].body as { body: Record<string, unknown> }).body.stage).toBeNull();
	});

	it('hands back the sentence of a move the content type refuses', async () => {
		const message = 'The field "stage" cannot move from "draft" to "published".';
		const { out } = await move(
			{ ...TO_REVIEW, to: 'published' },
			{ write: () => json({ errors: [{ field: 'stage', code: 'SCHEMA_VALIDATION_TRANSITION', message }] }, 422) },
		);
		expect(out.status).toBe(422);
		expect(out.data?.error).toBe(message);
	});

	it('names another field the write was refused for', async () => {
		const { out } = await move(TO_REVIEW, { write: () => json({ errors: [{ field: 'views', message: 'is required' }] }, 422) });
		expect(out.data?.error).toBe('The entry was not saved. views: is required.');
	});

	it('writes nothing over a value someone else changed', async () => {
		const { out, writes } = await move({ ...TO_REVIEW, from: 'published' });
		expect(writes).toEqual([]);
		expect(out.data?.error).toBe('Someone changed this entry after you opened the board. Reload the page to see the latest version.');
	});

	it('writes only over the revision it read', async () => {
		const tagged = () => {
			const res = json(STORED);
			res.headers.set('ETag', '"12"');
			return res;
		};
		const { conditions } = await move(TO_REVIEW, { stored: tagged });
		expect(conditions).toEqual(['"12"']);
	});

	// An engine whose content plugin sends no tag moves as it always did.
	it('sends no condition when the read carried no tag', async () => {
		const { conditions } = await move(TO_REVIEW);
		expect(conditions).toEqual([null]);
	});

	it('says someone changed the entry when the write is refused for it', async () => {
		const { out } = await move(TO_REVIEW, { write: () => json({ error: 'precondition failed' }, 412) });
		expect(out.status).toBe(412);
		expect(out.data?.error).toBe('Someone changed this entry after you opened it. Reload it to see the latest version.');
	});

	it('says an entry that is gone no longer exists', async () => {
		const { out } = await move(TO_REVIEW, { stored: () => json({ error: 'content not found', code: 'NOT_FOUND' }, 404) });
		expect(out.data?.error).toBe('This entry no longer exists.');
	});

	// A 5xx can follow a write that landed, so the board is told nothing and
	// says to check.
	it('claims nothing about a write that got no clear answer', async () => {
		const { out } = await move(TO_REVIEW, { write: () => json({ error: 'pq: connection refused' }, 503) });
		expect(out.data?.error).toBe('');
	});

	it('refuses an entry of another content type', async () => {
		const { out, writes } = await move(TO_REVIEW, { stored: () => json({ id: 'e1', schema: 'pages', body: { stage: 'draft' } }) });
		expect(out.status).toBe(400);
		expect(out.data?.error).toBe('This entry belongs to another content type. Reload the page and try again.');
		expect(writes).toEqual([]);
	});

	it('refuses a field that cannot make a board', async () => {
		const { out, writes } = await move({ ...TO_REVIEW, field: 'title' });
		expect(out.status).toBe(400);
		expect(writes).toEqual([]);
	});
});
