import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cookies } from '@sveltejs/kit';

const posts = vi.hoisted(() => ({
	name: 'posts',
	display_name: 'Posts',
	fields: [
		{ name: 'title', field_type: 'text' },
		{ name: 'stage', field_type: 'text', options: ['draft', 'review'] },
		{ name: 'due', field_type: 'date' },
		{ name: 'notes', field_type: 'rich_text' },
	],
}));
vi.mock('@lyeve-labs/client-rest', () => ({ getSchemas: vi.fn(async () => [posts]), getSchema: vi.fn(async () => posts) }));
vi.mock('#lib/server/list-definitions.ts', () => ({
	readListDefinitions: vi.fn(async () => ({ def: posts, defs: { posts }, access: {} })),
}));

import { load } from './+page.server';

type Loaded = {
	items: { ok: true; value: { data: Record<string, unknown> }[] };
	total: number;
	offset: number;
	month: string | null;
	anyMatch: boolean | null;
	view: { layout?: { kind: string; field: string } };
};

const ROW = {
	id: 'e1',
	title: 'Launch',
	body: { title: 'Launch', stage: 'draft', due: '2026-12-24', notes: '<p>long</p>' },
	status: 'published',
	created_at: '2026-01-01T00:00:00Z',
	updated_at: '2026-01-02T00:00:00Z',
};

const listOf = (rows: unknown[]) =>
	new Response(JSON.stringify({ data: rows, total_count: rows.length ? 812 : 0 }), { status: 200, headers: { 'content-type': 'application/json' } });

async function open(query: string, saved?: string, answer: (url: URL) => Response = () => listOf([ROW])) {
	const fetch = vi.fn(async (url: string) => answer(new URL(url, 'http://localhost')));
	const jar: Record<string, string> = { '__Host-sys_session': 'tok', ...(saved ? { lyeve_entry_view: saved } : {}) };
	const loaded = (await load({
		fetch,
		cookies: { get: (n: string) => jar[n], set: vi.fn(), delete: vi.fn(), getAll: () => [], serialize: () => '' } as unknown as Cookies,
		params: { schema: 'posts' },
		request: { method: 'GET' },
		url: new URL(`http://localhost/admin/content/posts${query}`),
	} as never)) as unknown as Loaded;
	const asked = new URL(String(fetch.mock.calls.at(-1)?.[0]), 'http://localhost').searchParams;
	return { loaded, asked };
}

beforeEach(() => {
	vi.useFakeTimers({ now: new Date('2026-12-25T12:00:00Z'), toFake: ['Date'] });
	return () => vi.useRealTimers();
});

describe('the entries each layout reads', () => {
	it('leaves the table request as it is', async () => {
		const { loaded, asked } = await open('?limit=100&offset=200');
		expect(asked.toString()).toBe('schema=posts&limit=100&offset=200');
		expect(loaded.view.layout).toBeUndefined();
		expect(loaded.month).toBeNull();
	});

	it('reads the largest page for a board, from the start, with the field it groups by', async () => {
		const { loaded, asked } = await open('?layout=board&field=stage&columns=due&offset=200');
		expect(asked.get('limit')).toBe('500');
		expect(asked.get('offset')).toBe('0');
		expect(loaded.offset).toBe(0);
		expect(loaded.total).toBe(812);
		expect(loaded.items.value[0].data).toEqual({ title: 'Launch', stage: 'draft', _status: 'published' });
	});

	it('reads the days a calendar draws for the current month', async () => {
		const { loaded, asked } = await open('?layout=calendar&field=due');
		expect(loaded.month).toBe('2026-12');
		expect(asked.get('filters[due][gte]')).toBe('2026-11-29');
		expect(asked.get('filters[due][lt]')).toBe('2027-01-10');
		expect(loaded.items.value[0].data.due).toBe('2026-12-24');
	});

	it('reads the days of the month the address names', async () => {
		const { loaded, asked } = await open('?layout=calendar&field=due&month=2026-03');
		expect(loaded.month).toBe('2026-03');
		expect(asked.get('filters[due][gte]')).toBe('2026-03-01');
	});

	it('opens the table on a plain address, whatever the remembered view was', async () => {
		const { loaded, asked } = await open('', 'limit=100&layout=board&field=stage');
		expect(loaded.view.layout).toBeUndefined();
		expect(asked.get('limit')).toBe('100');
		await expect(open('', 'limit=100&sort=title&layout=board&field=stage')).rejects.toMatchObject({
			status: 307,
			location: '/admin/content/posts?limit=100&sort=title',
		});
	});

	it('asks whether the view holds any entry at all when the month has none', async () => {
		const days = (url: URL) => url.searchParams.has('filters[due][gte]');
		const { loaded, asked } = await open('?layout=calendar&field=due&filters[stage][eq]=draft', undefined, (url) => listOf(days(url) ? [] : [ROW]));
		expect(loaded.anyMatch).toBe(true);
		expect(asked.get('limit')).toBe('1');
		expect(asked.get('filters[stage][eq]')).toBe('draft');
		expect(asked.has('filters[due][gte]')).toBe(false);

		const none = await open('?layout=calendar&field=due', undefined, () => listOf([]));
		expect(none.loaded.anyMatch).toBe(false);
	});

	it('asks nothing more when the month has entries', async () => {
		const { loaded, asked } = await open('?layout=calendar&field=due');
		expect(loaded.anyMatch).toBeNull();
		expect(asked.has('filters[due][gte]')).toBe(true);
	});
});
