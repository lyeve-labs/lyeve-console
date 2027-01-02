import { describe, expect, it, vi } from 'vitest';
import { isHttpError, isRedirect } from '@sveltejs/kit';
import { HEAD } from './+server';

const URL_HERE = new URL('http://localhost/admin/session-check');

/** What the route answered or threw, for an engine that gives `answer` to every read. */
async function ask(answer: () => Promise<Response>) {
	const cookies = {
		get: vi.fn((name: string) => (name === '__Host-sys_session' ? 'tok' : undefined)),
		set: vi.fn(),
		delete: vi.fn(),
	};
	const event = { request: new Request(URL_HERE), url: URL_HERE, cookies, fetch: vi.fn(answer), locals: {} } as never;
	return Promise.resolve(HEAD(event)).catch((thrown: unknown) => thrown);
}

const engine = (status: number, body: unknown) => async () =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('session check route', () => {
	it('answers 204 with nothing to cache while the engine answers and the session stands', async () => {
		const res = (await ask(engine(200, { id: 'u1', email: 'ada@example.com', roles: ['editor'] }))) as Response;
		expect(res.status).toBe(204);
		expect(res.headers.get('cache-control')).toBe('no-store');
	});

	it.each([
		['refuses every read', engine(503, { error: 'down' })],
		['cannot be reached', () => Promise.reject(new TypeError('fetch failed'))],
	])('answers 503 when the engine %s', async (_why, answer) => {
		const thrown = await ask(answer);
		expect(isHttpError(thrown) && thrown.status).toBe(503);
	});

	it('sends an ended session to the sign-in page', async () => {
		expect(isRedirect(await ask(engine(401, { error: 'unauthorized' })))).toBe(true);
	});
});
