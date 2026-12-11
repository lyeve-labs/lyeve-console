import { describe, expect, it, vi } from 'vitest';
import { isHttpError } from '@sveltejs/kit';
import { GET } from './+server';
import { MAX_QUERY } from '#lib/server/relation-choices.ts';
import { OUTAGE } from '#lib/outage.ts';

const ORIGIN = 'http://localhost';

/** Cookies holding a session, or none when `signedIn` is false. */
function cookies(signedIn = true) {
	return { get: vi.fn((name: string) => (signedIn && name === '__Host-sys_session' ? 'tok' : undefined)) };
}

function event(fetch: typeof globalThis.fetch, query: string, signedIn = true) {
	const url = new URL(`${ORIGIN}/admin/content/relation-search${query}`);
	return { request: new Request(url), url, cookies: cookies(signedIn), fetch } as never;
}

const engine = (status: number, body: unknown) =>
	vi.fn(
		async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
	) as unknown as typeof globalThis.fetch & { mock: { calls: [string, RequestInit][] } };

/** The status the route threw, or the response's own when it answered. */
async function statusOf(run: Response | Promise<Response>): Promise<{ status: number; message?: string }> {
	try {
		const res = await run;
		return { status: res.status };
	} catch (err) {
		if (!isHttpError(err)) throw err;
		return { status: err.status, message: err.body.message };
	}
}

describe('relation search route', () => {
	it('reads one page of matches as the person, and returns only the id and the title', async () => {
		const fetch = engine(200, {
			data: [
				{ id: 'a1', title: 'Ada', body: { bio: 'secret' } },
				{ id: 'a2', body: {} },
			],
			total_count: 2,
		});
		const res = await GET(event(fetch, '?type=author&q=%20ad%20'));

		expect(await res.json()).toEqual({ items: [{ id: 'a1', title: 'Ada' }, { id: 'a2', title: '' }] });
		expect(res.headers.get('cache-control')).toBe('no-store');
		const [path, init] = fetch.mock.calls[0];
		const sent = new URL(path, ORIGIN);
		expect(sent.pathname).toBe('/api/admin/content');
		expect(Object.fromEntries(sent.searchParams)).toEqual({ schema: 'author', q: 'ad', limit: '50', offset: '0' });
		expect(new Headers(init.headers).get('authorization')).toBe('Bearer tok');
	});

	it('hands the browser request signal to the engine call, so a canceled search stops there too', async () => {
		const fetch = engine(200, { data: [] });
		const e = event(fetch, '?type=author&q=ad') as unknown as { request: Request };
		await GET(e as never);
		const signal = fetch.mock.calls[0][1].signal as AbortSignal;
		expect(signal).toBeDefined();
		expect(signal.aborted).toBe(false);
		const abort = new AbortController();
		const canceled = { ...e, request: new Request(e.request.url, { signal: abort.signal }) };
		abort.abort();
		await Promise.resolve(GET(canceled as never)).catch(() => undefined);
		expect((fetch.mock.calls[1][1].signal as AbortSignal).aborted).toBe(true);
	});

	it('refuses a request with no session before asking the engine', async () => {
		const fetch = engine(200, { data: [] });
		expect(await statusOf(GET(event(fetch, '?type=author&q=ad', false)))).toMatchObject({ status: 401 });
		expect(fetch).not.toHaveBeenCalled();
	});

	it.each([
		['no type', '?q=ad'],
		['a type that is not a name', '?type=author%3Fstatus%3Ddraft&q=ad'],
		['no query', '?type=author'],
		['a blank query', '?type=author&q=%20%20'],
		['a query past the cap', `?type=author&q=${'a'.repeat(MAX_QUERY + 1)}`],
	])('refuses %s before asking the engine', async (_, query) => {
		const fetch = engine(200, { data: [] });
		expect(await statusOf(GET(event(fetch, query)))).toMatchObject({ status: 400 });
		expect(fetch).not.toHaveBeenCalled();
	});

	it('takes a query at the cap', async () => {
		const fetch = engine(200, { data: [] });
		const res = await GET(event(fetch, `?type=author&q=${'a'.repeat(MAX_QUERY)}`));
		expect(res.status).toBe(200);
	});

	it.each([
		[401, 401],
		[403, 403],
		[404, 404],
		[429, 429],
		[500, 502],
		[502, 503],
		[503, 503],
	])('answers an engine %i with %i and a sentence of its own', async (status, answered) => {
		const fetch = engine(status, { error: 'pq: relation "sys_content_entries" does not exist', code: 'x' });
		const out = await statusOf(GET(event(fetch, '?type=author&q=ad')));
		expect(out.status).toBe(answered);
		expect(out.message).not.toContain('pq:');
	});

	it('answers an engine that did not answer as an outage', async () => {
		const fetch = vi.fn(async () => {
			throw new TypeError('fetch failed');
		}) as unknown as typeof globalThis.fetch;
		expect(await statusOf(GET(event(fetch, '?type=author&q=ad')))).toEqual({ status: 503, message: OUTAGE.title });
	});
});
