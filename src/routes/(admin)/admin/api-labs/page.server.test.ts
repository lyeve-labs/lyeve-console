import { describe, it, expect, vi } from 'vitest';

import { actions, load } from './+page.server';
import { headerOf, json, mockCookies, OPENAPI, sendEvent } from './lab-events.test-support';

/*
 * The engine enforces double-submit CSRF on a cookie-authenticated write.
 * event.fetch forwards the browser's cookies on a same-origin subrequest, so
 * the engine sees its own session cookie and applies that check. A lab that
 * does not echo the token has every write refused with 403 "csrf token
 * required", which reads as the route rejecting the request rather than the
 * lab never having been allowed to make it.
 *
 * A mocked fetch answers whatever it is told to, so only the real CSRF check
 * shows a missing token. These cases pin the header itself.
 */
describe('a lab write echoes the CSRF token', () => {
	it('sends X-CSRF-Token on a REST write', async () => {
		const { sent, event } = sendEvent({
			endpoint: 'POST /api/v1/content/{schema}',
			p_schema: 'post',
			body: '{"title":"x"}',
			confirmed: 'yes',
		});

		await actions.rest(event);

		const write = sent.find((s) => s.init.method === 'POST' && s.url.includes('/content/'));
		expect(write, 'the write never went out').toBeDefined();
		expect(headerOf(write!.init, 'X-CSRF-Token')).toBe('csrf-value');
	});
});

describe('a REST request whose answer was lost', () => {
	const said = async (lost: () => Promise<Response>) => {
		const { event } = sendEvent({ endpoint: 'POST /api/v1/content/{schema}', p_schema: 'post', body: '{}', confirmed: 'yes' });
		const held = event as unknown as { fetch: typeof globalThis.fetch };
		const base = held.fetch;
		held.fetch = (async (url: string, init?: RequestInit) => (init?.method === 'POST' ? lost() : base(url, init))) as typeof globalThis.fetch;
		return ((await actions.rest(event)) as { data: { error: string } }).data.error;
	};

	it('claims nothing about a write the engine may have run', async () => {
		expect(await said(() => Promise.reject(new TypeError('fetch failed')))).toBe('Check whether your change was saved, then try again.');
		expect(await said(() => Promise.reject(new DOMException('late', 'TimeoutError')))).toBe(
			'The request timed out after 20 seconds. Check whether your change was saved, then try again.',
		);
	});

	it('says so too when the connection drops inside the answer', async () => {
		const cut = new ReadableStream({ start: (c) => c.error(new TypeError('terminated')) });
		expect(await said(async () => new Response(cut, { status: 201 }))).toBe('Check whether your change was saved, then try again.');
	});
});

describe('admin/api-labs REST load', () => {
	// The endpoint list is the REST lab's alone, and the gRPC status is the
	// gRPC lab's, so this load asks for nothing else.
	it('reads the endpoint list and nothing of the gRPC listener', async () => {
		const asked: string[] = [];
		const fetch = vi.fn(async (url: string) => {
			asked.push(String(url));
			return json(OPENAPI);
		}) as unknown as typeof globalThis.fetch;
		const d = (await load({ fetch, cookies: mockCookies(null), url: new URL('http://x/admin/api-labs') } as never)) as {
			endpoints: { id: string }[];
			source: string;
		};
		expect(d.source).toBe('engine');
		expect(d.endpoints.map((e) => e.id)).toContain('POST /api/v1/content/{schema}');
		expect(asked.some((u) => u.includes('grpc/status'))).toBe(false);
	});
});
