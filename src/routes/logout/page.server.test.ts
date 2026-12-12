import { describe, it, expect, vi } from 'vitest';
import type { Cookies } from '@sveltejs/kit';
import { actions } from './+page.server';
import { outageFor } from '#lib/outage.ts';

// helpers

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' },
	});
}

interface CookieStore {
	[key: string]: string;
}

function mockCookies(initial: CookieStore = {}): Cookies {
	const store = { ...initial };
	return {
		get: vi.fn((name: string) => store[name] ?? undefined),
		set: vi.fn((name: string, value: string, _opts?: object) => {
			store[name] = value;
		}),
		delete: vi.fn((name: string, _opts?: object) => {
			delete store[name];
		}),
		getAll: vi.fn(() => []),
		serialize: vi.fn(() => ''),
	} as unknown as Cookies;
}

function catchRedirect(fn: () => unknown): Promise<{ status: number; location: string }> {
	return Promise.resolve(fn()).then(
		() => {
			throw new Error('expected redirect but got success');
		},
		(e: unknown) => {
			const err = e as { status?: number; location?: string };
			if (err.status && err.location) return { status: err.status, location: err.location };
			throw e;
		}
	);
}

// tests

describe('logout/+page.server.ts actions.default', () => {
	it('deletes the session cookie and redirects to /login when logged in', async () => {
		const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
			json({ message: 'logged out' })
		) as unknown as typeof globalThis.fetch;
		const cookies = mockCookies({ '__Host-sys_session': 'session-token' });

		const r = await catchRedirect(() =>
			actions.default({ fetch, cookies } as never)
		);

		// Cleared with the attributes it was set with. Without Secure the browser
		// discards the deletion and the operator stays signed in after clicking
		// sign out.
		expect(cookies.delete).toHaveBeenCalledWith('__Host-sys_session', {
			path: '/',
			httpOnly: true,
			secure: true,
			sameSite: 'strict',
		});
		expect(r.status).toBe(302);
		expect(r.location).toBe('/login');
	});

	it('keeps the session and says so when the engine could not revoke it', async () => {
		// The engine answers 503 when it cannot end the session, and the tokens
		// then still work. Redirecting to the sign-in page would tell the person
		// they are signed out.
		const fetch = vi.fn(async () =>
			json({ error: 'The session could not be ended. Try again.', code: 'service_unavailable' }, 503)
		) as unknown as typeof globalThis.fetch;
		const cookies = mockCookies({ '__Host-sys_session': 'my-token', '__Host-console_refresh': 'refresh-1', '__Host-csrf': 'c1' });

		const result = await actions.default({ fetch, cookies } as never);

		expect(result).toMatchObject({ status: 503, data: { error: outageFor('you are still signed in') } });
		// The retry has to carry the same tokens, or the engine has nothing to revoke.
		expect(cookies.delete).not.toHaveBeenCalled();
		expect(cookies.get('__Host-sys_session')).toBe('my-token');
		expect(cookies.get('__Host-console_refresh')).toBe('refresh-1');
	});

	it('keeps the session when the engine never answered', async () => {
		const fetch = vi.fn(async () => {
			throw new TypeError('fetch failed');
		}) as unknown as typeof globalThis.fetch;
		const cookies = mockCookies({ '__Host-sys_session': 'session-token' });

		const result = await actions.default({ fetch, cookies } as never);

		expect(result).toMatchObject({ status: 503, data: { error: outageFor('you are still signed in') } });
		expect(cookies.delete).not.toHaveBeenCalled();
	});

	it('reports a refusal in its own words and keeps the session', async () => {
		const fetch = vi.fn(async () => json({ error: 'csrf token mismatch', code: 'forbidden' }, 403)) as unknown as typeof globalThis.fetch;
		const cookies = mockCookies({ '__Host-sys_session': 'session-token' });

		const result = await actions.default({ fetch, cookies } as never);

		expect(result).toMatchObject({ status: 403, data: { error: 'Could not sign you out. Try again.' } });
		expect(cookies.delete).not.toHaveBeenCalled();
	});

	it('signs out when the engine no longer accepts the tokens', async () => {
		const fetch = vi.fn(async () => json({ error: 'unauthorized' }, 401)) as unknown as typeof globalThis.fetch;
		const cookies = mockCookies({ '__Host-sys_session': 'session-token' });

		const r = await catchRedirect(() => actions.default({ fetch, cookies } as never));

		expect(cookies.get('__Host-sys_session')).toBeUndefined();
		expect(r).toEqual({ status: 302, location: '/login' });
	});

	it('redirects to /login even when there is no session cookie (no-op logout)', async () => {
		const fetch = vi.fn() as unknown as typeof globalThis.fetch;
		const cookies = mockCookies(); // no cookie

		const r = await catchRedirect(() =>
			actions.default({ fetch, cookies } as never)
		);

		// Should not call fetch (no token to revoke), but still redirect
		expect(r.status).toBe(302);
		expect(r.location).toBe('/login');
	});

	it('passes the Bearer token to the logout API call', async () => {
		const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
			json({ message: 'logged out' })
		) as unknown as typeof globalThis.fetch;
		const cookies = mockCookies({ '__Host-sys_session': 'my-token' });

		await catchRedirect(() =>
			actions.default({ fetch, cookies } as never)
		);

		// Verify the fetch was called with the Authorization header
		expect(fetch).toHaveBeenCalled();
		const callArgs = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
		const init = callArgs[1] as RequestInit;
		expect((init.headers as Record<string, string>).Authorization).toBe('Bearer my-token');
	});

	it('sends the refresh token so the engine revokes its family, and clears its cookie', async () => {
		const fetch = vi.fn(async (_url: string, _init: RequestInit) => json({})) as unknown as typeof globalThis.fetch;
		const cookies = mockCookies({ '__Host-sys_session': 'my-token', '__Host-console_refresh': 'refresh-1', '__Host-csrf': 'c1' });

		await catchRedirect(() => actions.default({ fetch, cookies } as never));

		const [url, init] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
		expect(url).toContain('/api/admin/auth/logout');
		expect(JSON.parse(String(init.body))).toEqual({ refresh_token: 'refresh-1' });
		// The engine applies its CSRF check to this call when it sees its own
		// session cookie, and a refused sign-out revokes nothing.
		expect((init.headers as Record<string, string>)['X-CSRF-Token']).toBe('c1');
		expect(cookies.delete).toHaveBeenCalledWith('__Host-console_refresh', expect.objectContaining({ path: '/', secure: true }));
	});
});

describe('logout clears the CSRF cookie itself', () => {
	// The engine clears its own CSRF cookie on logout, but only under the name
	// its own scheme setting gives it, and only when the call reaches it. A
	// cookie the console minted must not outlive the session either way.
	it('deletes the CSRF cookie when the engine no longer accepts the session', async () => {
		const fetch = vi.fn(async () => json({ error: 'unauthorized' }, 401)) as unknown as typeof globalThis.fetch;
		const cookies = mockCookies({ '__Host-sys_session': 'session-token', '__Host-csrf': 'minted' });

		await catchRedirect(() => actions.default({ fetch, cookies } as never));

		expect(cookies.delete).toHaveBeenCalledWith('__Host-csrf', expect.objectContaining({ path: '/', secure: true }));
		expect(cookies.get('__Host-csrf')).toBeUndefined();
	});

	it("deletes both names when the engine's name differs from the console's", async () => {
		const fetch = vi.fn(async () => json({ message: 'logged out' })) as unknown as typeof globalThis.fetch;
		const cookies = mockCookies({ '__Host-sys_session': 'session-token', '__Host-csrf': 'minted', csrf: 'engine' });

		await catchRedirect(() => actions.default({ fetch, cookies } as never));

		expect(cookies.get('__Host-csrf')).toBeUndefined();
		expect(cookies.get('csrf')).toBeUndefined();
	});

	it('deletes the plain name over plain HTTP', async () => {
		const fetch = vi.fn(async () => json({ message: 'logged out' })) as unknown as typeof globalThis.fetch;
		const cookies = mockCookies({ sys_session: 'session-token', csrf: 'minted' });
		const url = new URL('http://localhost:5173/logout');

		await catchRedirect(() => actions.default({ fetch, cookies, url } as never));

		expect(cookies.delete).toHaveBeenCalledWith('csrf', expect.objectContaining({ path: '/', secure: false }));
	});
});
