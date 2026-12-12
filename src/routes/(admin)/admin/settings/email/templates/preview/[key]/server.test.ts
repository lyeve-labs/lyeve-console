import { describe, expect, it, vi } from 'vitest';
import { GET } from './+server';
import { SESSION_ENDED } from '#lib/session.ts';

const me = { id: 'u1', email: 'ada@example.com', role: 'admin' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function event(preview: () => Response | Promise<Response>, dest: string | null = 'iframe') {
	const fetch = vi.fn(async (url: string) => (url.includes('/preview') ? preview() : json(me)));
	const url = new URL('http://admin/admin/settings/email/templates/preview/password-reset');
	const request = new Request(url, { headers: dest === null ? {} : { 'sec-fetch-dest': dest } });
	return {
		fetch,
		ev: { fetch, url, request, params: { key: 'password-reset' }, cookies: { get: (n: string) => (n === '__Host-sys_session' ? 'tok' : undefined) } } as never,
	};
}

const rendered = () => json({ subject: 'Reset', html: '<style>p{color:red}</style><p>hi</p>' });

function framedFailure(res: Response) {
	expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
	expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
}

describe('email template preview route', () => {
	it('answers the rendered mail under a policy that allows its style element and nothing else', async () => {
		const { ev, fetch } = event(rendered);
		const res = await GET(ev);
		expect(await res.text()).toBe('<style>p{color:red}</style><p>hi</p>');
		expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
		const policy = res.headers.get('content-security-policy') ?? '';
		expect(policy).toContain("default-src 'none'");
		expect(policy).toContain("style-src 'unsafe-inline'");
		expect(policy).not.toContain('script-src');
		expect(policy).toContain("frame-ancestors 'self'");
		expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
		expect(res.headers.get('cache-control')).toBe('no-store');
		const call = fetch.mock.calls.find(([u]) => String(u).includes('/preview')) as unknown as [string, RequestInit];
		expect(call[0]).toContain('/key/password-reset/preview');
		expect(JSON.parse(String(call[1].body)).vars.name).toBe('Ada');
	});

	// Opened as a page, the mail would run under the console's address, where
	// a form in it could pass for the console's own.
	it('keeps the mail sandboxed with no form target and no base', async () => {
		const policy = (await GET(event(rendered).ev)).headers.get('content-security-policy') ?? '';
		expect(policy.split('; ')).toContain('sandbox');
		expect(policy).toContain("form-action 'none'");
		expect(policy).toContain("base-uri 'none'");
	});

	it.each([
		['no fetch destination', null],
		['a page load', 'document'],
	])('refuses %s', async (_name, dest) => {
		const { ev, fetch } = event(rendered, dest);
		await expect(GET(ev)).rejects.toMatchObject({ status: 404 });
		expect(fetch).not.toHaveBeenCalled();
	});

	it('sends a session the engine ended to sign in, inside the frame', async () => {
		const res = await GET(event(() => json({ error: 'unauthorized' }, 401)).ev);
		expect(res.status).toBe(401);
		expect(await res.text()).toBe(SESSION_ENDED);
		framedFailure(res);
	});

	it.each([
		['a template that is gone', 404, 404],
		['a refused role', 403, 403],
		['a refused rate', 429, 429],
		['an engine outage', 503, 503],
	])('keeps the status of %s and draws it inside the frame', async (_name, engine, status) => {
		const res = await GET(event(() => json({ error: 'refused' }, engine)).ev);
		expect(res.status).toBe(status);
		framedFailure(res);
	});

	it('answers an engine it cannot reach as an outage', async () => {
		const res = await GET(event(() => Promise.reject(new TypeError('fetch failed'))).ev);
		expect(res.status).toBe(503);
		framedFailure(res);
	});
});
