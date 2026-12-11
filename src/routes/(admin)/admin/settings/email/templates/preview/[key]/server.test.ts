import { describe, expect, it, vi } from 'vitest';
import { GET } from './+server';
import { SESSION_ENDED } from '#lib/session.ts';

const me = { id: 'u1', email: 'ada@example.com', role: 'admin' };

function event(preview: Response, key = 'password-reset') {
	const fetch = vi.fn(async (url: string) =>
		url.includes('/preview') ? preview : new Response(JSON.stringify(me), { headers: { 'content-type': 'application/json' } }),
	);
	const url = new URL(`http://admin/admin/settings/email/templates/preview/${key}`);
	return {
		fetch,
		ev: { fetch, url, params: { key }, cookies: { get: (n: string) => (n === '__Host-sys_session' ? 'tok' : undefined) } } as never,
	};
}

const rendered = (html: string) => new Response(JSON.stringify({ subject: 'Reset', html }), { headers: { 'content-type': 'application/json' } });

describe('email template preview route', () => {
	it('answers the rendered mail under a policy that allows its style element and nothing else', async () => {
		const { ev, fetch } = event(rendered('<style>p{color:red}</style><p>hi</p>'));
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

	it('sends a session the engine ended to sign in', async () => {
		const { ev } = event(new Response('{"error":"unauthorized"}', { status: 401, headers: { 'content-type': 'application/json' } }));
		await expect(GET(ev)).rejects.toMatchObject({ status: 401, body: { message: SESSION_ENDED } });
	});

	it('says a template that is gone is gone', async () => {
		const { ev } = event(new Response('{"error":"not found"}', { status: 404, headers: { 'content-type': 'application/json' } }));
		await expect(GET(ev)).rejects.toMatchObject({ status: 404 });
	});
});
