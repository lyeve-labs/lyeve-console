import { describe, it, expect, vi } from 'vitest';
import type { Cookies } from '@sveltejs/kit';

// Mock requireRole so the action tests don't ask the engine for the session.
// The session client stays real and runs over the event's own fetch, which the
// tests stub, so every call carries the headers it would send.
vi.mock('#lib/server/authz.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/server/authz.ts')>()),
	requireRole: vi.fn(
		async () => ({ id: 'u1', email: 'admin@test.invalid', roles: ['super_admin'] }) as never
	),
}));

import { ApiError } from '@lyeve-labs/client';
import { load, actions } from './+page.server';
import { requireRole } from '#lib/server/authz.ts';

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

function mockEvent(overrides: Record<string, unknown> = {}) {
	return {
		getClientAddress: () => '127.0.0.1',
		...overrides,
	};
}

function form(data: Record<string, string>): FormData {
	const fd = new FormData();
	fd.set('confirmed', 'yes');
	for (const [k, v] of Object.entries(data)) fd.set(k, v);
	return fd;
}

// load

function accounts(count: number, from = 0) {
	return Array.from({ length: count }, (_, i) => ({
		id: `u${from + i}`,
		email: `user${from + i}@b.co`,
		roles: ['editor'],
	}));
}

/** A load event whose fetch answers with `rows` and records the URL asked for. */
function loadEvent(rows: unknown[], search = '') {
	const seen: string[] = [];
	const fetch = vi.fn(async (url: string, _init: RequestInit) => {
		seen.push(String(url));
		return json(rows);
	}) as unknown as typeof globalThis.fetch;

	return {
		seen,
		event: {
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
			url: new URL(`http://localhost/admin/users${search}`),
			parent: async () => ({ user: { roles: ['super_admin'] } }),
		} as never,
	};
}

/**
 * The load's declared return includes void, because the 403 path returns
 * through error(). Every case here is a success path, so the result is narrowed
 * once rather than at each assertion.
 */
type Loaded = Exclude<Awaited<ReturnType<typeof load>>, void>;
const run = async (event: never): Promise<Loaded> => (await load(event)) as Loaded;

describe('the accounts list', () => {
	it('lists the accounts for a super admin', async () => {
		const { event } = loadEvent([{ id: 'u1', email: 'a@b.co' }]);

		const result = await run(event);

		expect(result).toEqual({
			users: { ok: true, value: [{ id: 'u1', email: 'a@b.co' }] },
			limit: 25,
			offset: 0,
			q: '',
			role: '',
			hasMore: false,
			tenants: expect.any(Promise),
			customRoles: [],
			customRolesFailed: false,
			mfaEnrolled: false,
			waiting: [],
			waitingFailed: false,
		});
		expect(await result.tenants).toEqual({ ok: true, value: [] });
	});

	/** A load event whose waiting list answers with `waiting`, and every other read with no rows. */
	function waitingEvent(waiting: () => Response) {
		const fetch = vi.fn(async (url: string) =>
			String(url).includes('/api/admin/oauth-waiting-accounts') ? waiting() : json([])
		) as unknown as typeof globalThis.fetch;
		return {
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
			url: new URL('http://localhost/admin/users'),
			parent: async () => ({ user: { roles: ['super_admin'] } }),
		} as never;
	}

	it('marks the accounts the sign-in plugin lists as waiting', async () => {
		const result = await run(waitingEvent(() => json({ data: [{ id: 'u9', email: 'pat@acme.example', provider_name: 'google' }], total_count: 1 })));

		expect(result.waiting).toEqual(['u9']);
		expect(result.waitingFailed).toBe(false);
	});

	it('marks no account when the engine has no waiting list', async () => {
		const result = await run(waitingEvent(() => json({ error: 'not found' }, 404)));

		expect(result.waiting).toEqual([]);
		expect(result.waitingFailed).toBe(false);
	});

	it('marks no account and says so when the waiting list fails', async () => {
		const result = await run(waitingEvent(() => json({ error: 'database error' }, 503)));

		expect(result.waiting).toEqual([]);
		expect(result.waitingFailed).toBe(true);
	});

	it('does not ask for the waiting list when the sign-in plugin is not running', async () => {
		const fetch = vi.fn(async () => json([])) as unknown as typeof globalThis.fetch;
		const result = await run({
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
			url: new URL('http://localhost/admin/users'),
			parent: async () => ({ user: { roles: ['super_admin'] }, plugins: { state: 'named', running: [], withheld: [] } }),
		} as never);

		expect(result.waiting).toEqual([]);
		expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url)).some((url) => url.includes('oauth-waiting-accounts'))).toBe(false);
	});

	it('offers the roles the permission rules name beyond the built-in four', async () => {
		const fetch = vi.fn(async (url: string) =>
			String(url).includes('/api/admin/permissions')
				? json([{ role: 'reviewer' }, { role: 'editor' }, { role: 'reviewer' }])
				: json([])
		) as unknown as typeof globalThis.fetch;
		const event = {
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
			url: new URL('http://localhost/admin/users'),
			parent: async () => ({ user: { roles: ['super_admin'] } }),
		} as never;

		const result = await run(event);

		expect(result.customRoles).toEqual(['reviewer']);
		expect(result.customRolesFailed).toBe(false);
	});

	it('says the custom roles failed to load apart from an engine without rules', async () => {
		const answer = (status: number) =>
			vi.fn(async (url: string) =>
				String(url).includes('/api/admin/permissions') ? json({ error: 'x' }, status) : json([])
			) as unknown as typeof globalThis.fetch;
		const event = (status: number) =>
			({
				fetch: answer(status),
				cookies: mockCookies({ '__Host-sys_session': 'tok' }),
				url: new URL('http://localhost/admin/users'),
				parent: async () => ({ user: { roles: ['super_admin'] } }),
			}) as never;

		expect(await run(event(503))).toMatchObject({ customRoles: [], customRolesFailed: true });
		expect(await run(event(404))).toMatchObject({ customRoles: [], customRolesFailed: false });
	});

	it('sends the search and the role to the engine and back to the page', async () => {
		const { event, seen } = loadEvent([], '?q=ada&role=editor');

		const result = await run(event);

		const asked = new URL(seen.find((u) => u.includes('/api/admin/users?'))!, 'http://e');
		expect(asked.searchParams.get('q')).toBe('ada');
		expect(asked.searchParams.get('role')).toBe('editor');
		expect(result).toMatchObject({ q: 'ada', role: 'editor' });
	});

	it('drops a role it does not offer and cuts a search past 200 characters', async () => {
		const { event, seen } = loadEvent([], `?role=owner&q=${'a'.repeat(201)}`);

		const result = await run(event);

		const asked = seen.find((u) => u.includes('/api/admin/users?'))!;
		expect(asked).not.toContain('role=');
		expect(asked).toMatch(/[?&]q=a{200}(&|$)/);
		expect(result).toMatchObject({ q: 'a'.repeat(200), role: '' });
	});

	// The endpoint clamps at its own default and sends no row count, so a page
	// that asks for nothing shows the default page and reads as the whole list.
	it('asks for one row past the page so a next page can be offered', async () => {
		const { event, seen } = loadEvent(accounts(26));

		const result = await run(event);

		expect(seen[0]).toContain('limit=26');
		expect(seen[0]).toContain('offset=0');
		expect(result.hasMore).toBe(true);
		expect(result.users).toEqual({ ok: true, value: expect.any(Array) });
		expect(result.users.ok && result.users.value).toHaveLength(25);
	});

	it('reports no next page when the probe row does not come back', async () => {
		const { event } = loadEvent(accounts(25));

		const result = await run(event);

		expect(result.hasMore).toBe(false);
		expect(result.users).toEqual({ ok: true, value: expect.any(Array) });
		expect(result.users.ok && result.users.value).toHaveLength(25);
	});

	it('carries the requested offset and page size through to the engine', async () => {
		const { event, seen } = loadEvent(accounts(10, 50), '?limit=10&offset=50');

		const result = await run(event);

		expect(seen[0]).toContain('limit=11');
		expect(seen[0]).toContain('offset=50');
		expect(result.limit).toBe(10);
		expect(result.offset).toBe(50);
	});

	// The engine clamps a page at 200 rows, so a page of 200 would have its
	// probe row clamped away and the last page would always look like the last.
	it('keeps the page one row under the engine ceiling', async () => {
		const { event, seen } = loadEvent(accounts(200), '?limit=500');

		const result = await run(event);

		expect(result.limit).toBe(199);
		expect(seen[0]).toContain('limit=200');
	});

	// The pager numbers pages, so an offset between two boundaries snaps down
	// to the page that holds it rather than drawing rows the pager misnames.
	it('snaps an offset between two page boundaries to its page', async () => {
		const { event, seen } = loadEvent(accounts(10, 50), '?limit=10&offset=55');
		const result = (await load(event)) as { offset: number };
		expect(result.offset).toBe(50);
		expect(seen[0]).toContain('offset=50');
	});

	it('refuses a negative offset rather than passing it on', async () => {
		const { event, seen } = loadEvent(accounts(5), '?offset=-40');

		const result = await run(event);

		expect(result.offset).toBe(0);
		expect(seen[0]).toContain('offset=0');
	});

	it('reports an unreachable engine rather than an empty list', async () => {
		const fetch = vi.fn(async () => {
			throw new TypeError('fetch failed');
		}) as unknown as typeof globalThis.fetch;

		const result = await run({
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
			url: new URL('http://localhost/admin/users'),
			parent: async () => ({ user: { roles: ['super_admin'] } }),
		} as never);

		expect(result.users).toEqual({ ok: false, gate: { state: 'unavailable' } });
		expect(result.hasMore).toBe(false);
	});

	it('keeps a refused read apart from an empty one', async () => {
		const { event } = loadEvent([]);
		const failing = {
			...(event as Record<string, unknown>),
			fetch: vi.fn(async () => json({ error: 'boom' }, 500)) as unknown as typeof globalThis.fetch,
		};

		const result = await run(failing as never);

		expect(result.users.ok).toBe(false);
	});

	it('sends a page past the end back to the first page', async () => {
		const { event } = loadEvent([], '?offset=50&limit=25');

		const out = await catchRedirect(() => load(event));

		expect(out.status).toBe(307);
		expect(out.location).toBe('/admin/users?offset=0&limit=25');
	});

	it('throws 403 when user lacks super_admin role', async () => {
		const fetch = vi.fn() as unknown as typeof globalThis.fetch;
		const cookies = mockCookies({ '__Host-sys_session': 'tok' });

		await expect(
			load({
				fetch,
				cookies,
				url: new URL('http://localhost/admin/users'),
				parent: async () => ({ user: { roles: ['editor'] } }),
			} as never)
		).rejects.toThrow();
	});
});

// actions.create

describe('creating an account', () => {
	it('asks for the email on its field before calling the engine', async () => {
		const fetch = vi.fn() as never;
		const cookies = mockCookies({ '__Host-sys_session': 'tok' });

		const result = await actions.create(mockEvent({
			request: { formData: () => Promise.resolve(form({ password: 'password12345' })) } as never,
			fetch,
			cookies,
		}) as never);

		// The banner names no field, because the field messages are what say which
		// control was rejected and the two would otherwise say it twice.
		expect(result).toEqual({
			status: 400,
			data: {
				action: 'create',
				error: 'Check the highlighted fields.',
				fields: { email: 'Enter an email address.' },
			},
		});
	});

	it('asks for the password on its field before calling the engine', async () => {
		const fetch = vi.fn() as never;
		const cookies = mockCookies({ '__Host-sys_session': 'tok' });

		const result = await actions.create(mockEvent({
			request: { formData: () => Promise.resolve(form({ email: 'a@b.co' })) } as never,
			fetch,
			cookies,
		}) as never);

		expect(result).toEqual({
			status: 400,
			data: {
				action: 'create',
				error: 'Check the highlighted fields.',
				fields: { password: 'Enter a password.' },
			},
		});
	});

	// The engine's minimum is a setting an install may lower, so a short
	// password goes to the engine, which judges it and names its own rule.
	it('leaves the shortest password to the engine', async () => {
		const fetch = vi.fn(async (_url: string, _init: RequestInit) => json({ id: 'u1' })) as unknown as typeof globalThis.fetch;
		const cookies = mockCookies({ '__Host-sys_session': 'tok' });

		const result = await actions.create(mockEvent({
			request: { formData: () => Promise.resolve(form({ email: 'a@b.co', password: 'short' })) } as never,
			fetch,
			cookies,
		}) as never);

		expect(result).toEqual({ ok: true });
		expect(fetch).toHaveBeenCalled();
	});

	// The engine's hasher fails a password over 72 bytes with a 500 that names
	// no rule, so both forms refuse one on the field before sending it.
	it('refuses a new account password over 72 bytes before sending it', async () => {
		const fetch = vi.fn() as unknown as typeof globalThis.fetch;
		const long = 'é'.repeat(37);
		const result = (await actions.create(mockEvent({
			request: { formData: () => Promise.resolve(form({ email: 'a@b.co', password: long })) } as never,
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
		}) as never)) as { status: number; data: { fields: { password: string } } };
		expect(result.status).toBe(400);
		expect(result.data.fields.password).toMatch(/at most 72 bytes/);
		expect(fetch).not.toHaveBeenCalled();
	});

	// The engine's policy can be stricter than the length checked here. Its
	// 422 names the rule, and that sentence belongs on the password control.
	it('puts the engine password refusal on the password field', async () => {
		const fetch = vi.fn(async () =>
			json({ error: 'password must contain a digit', code: 'password_policy' }, 422)
		) as unknown as typeof globalThis.fetch;

		const result = await actions.create(mockEvent({
			request: { formData: () => Promise.resolve(form({ email: 'a@b.co', password: 'longenoughpassword' })) } as never,
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
		}) as never);

		expect(result).toEqual({
			status: 422,
			data: {
				action: 'create',
				error: 'Check the highlighted field.',
				fields: { password: 'password must contain a digit' },
			},
		});
	});

	it('puts a masked email on the email field, not on the password', async () => {
		const refused = { error: 'A field holds a masked value. Enter the value in full and save again.', code: 'masked_value', field: 'email', errors: [{ field: 'email', message: 'x', code: 'masked_value', rule: 'masked_value' }] };
		const fetch = vi.fn(async () => json(refused, 422)) as unknown as typeof globalThis.fetch;

		const result = await actions.create(mockEvent({
			request: { formData: () => Promise.resolve(form({ email: 'a@b', password: 'longenoughpassword' })) } as never,
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
		}) as never);

		expect(result).toMatchObject({ status: 422, data: { action: 'create', fields: { email: refused.error } } });
	});

	// The engine also answers 422 when its store refuses the address, which
	// the browser's email check can let through.
	it('puts the engine email refusal on the email field', async () => {
		const fetch = vi.fn(async () =>
			json({ error: 'email is not valid', code: 'VALIDATION_EMAIL' }, 422)
		) as unknown as typeof globalThis.fetch;

		const result = await actions.create(mockEvent({
			request: { formData: () => Promise.resolve(form({ email: 'a@b', password: 'longenoughpassword' })) } as never,
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
		}) as never);

		expect(result).toEqual({
			status: 422,
			data: {
				action: 'create',
				error: 'Check the highlighted field.',
				fields: { email: 'Enter a valid email address.' },
			},
		});
	});

	// A refusal that names neither field, such as a missing role, belongs to
	// the form and marks no control.
	it('puts any other engine refusal on the form', async () => {
		const fetch = vi.fn(async () =>
			json({ error: 'roles is required', code: 'VALIDATION_REQUIRED' }, 422)
		) as unknown as typeof globalThis.fetch;

		const result = await actions.create(mockEvent({
			request: { formData: () => Promise.resolve(form({ email: 'a@b.co', password: 'longenoughpassword' })) } as never,
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
		}) as never);

		expect(result).toEqual({ status: 422, data: { action: 'create', error: 'roles is required' } });
	});

	// The engine makes an account sent no role an editor, so the action names
	// the reading role instead.
	it('creates a viewer when the roles field is missing', async () => {
		const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
			json({ id: 'u1' })
		) as unknown as typeof globalThis.fetch;
		const cookies = mockCookies({ '__Host-sys_session': 'tok' });

		const result = await actions.create(mockEvent({
			request: { formData: () => Promise.resolve(form({ email: 'a@b.co', password: 'password12345' })) } as never,
			fetch,
			cookies,
		}) as never);

		expect(result).toEqual({ ok: true });
		const body = JSON.parse(String((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1]?.body));
		expect(body.roles).toEqual(['viewer']);
	});

	it('succeeds on a valid create with roles', async () => {
		const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
			json({ id: 'u1' })
		) as unknown as typeof globalThis.fetch;
		const cookies = mockCookies({ '__Host-sys_session': 'tok' });

		const result = await actions.create(mockEvent({
			request: {
				formData: () => Promise.resolve(form({ email: 'a@b.co', password: 'password12345', roles: 'admin,editor' })),
			} as never,
			fetch,
			cookies,
		}) as never);

		expect(result).toEqual({ ok: true });
	});
});

// actions.setPassword

/*
 * A super admin sets a password here. The engine judges the policy and ends
 * every session the account held. The action's job is to carry the refusal
 * to the control and nothing else.
 */
describe('setting an account password', () => {
	// The set is confirmed with the caller's own password, which most cases
	// here do not vary.
	function submit(fetch: unknown, data: Record<string, string>) {
		return actions.setPassword(mockEvent({
			request: { formData: () => Promise.resolve(form({ current_password: 'mine', ...data })) } as never,
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
		}) as never);
	}

	it('refuses a password over 72 bytes on its field before sending it', async () => {
		const fetch = vi.fn();
		const result = (await submit(fetch, { id: 'u1', new_password: 'é'.repeat(37) })) as {
			status: number;
			data: { fields: { new_password: string } };
		};
		expect(result.status).toBe(400);
		expect(result.data.fields.new_password).toMatch(/at most 72 bytes/);
		expect(fetch).not.toHaveBeenCalled();
	});

	it('puts the password to the account and answers ok', async () => {
		const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
			json({ id: 'u1', email: 'a@b.co', roles: ['editor'] })
		) as unknown as typeof globalThis.fetch;

		const result = await submit(fetch, { id: 'u1', new_password: 'correct horse battery', remove_passkeys: 'on' });

		expect(result).toEqual({ ok: true, passkeysRemoved: 0, keysLeft: null });
		const [url, init] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
		expect(url).toBe('/api/admin/users/u1/password');
		expect(init.method).toBe('PUT');
		expect(JSON.parse(String(init.body))).toEqual({ password: 'correct horse battery', remove_passkeys: true, current_password: 'mine' });
	});

	/** Answers the password write with an account of `tenant`, and the key read with `keys`. */
	function engine(tenant: string, keys: () => Response) {
		return vi.fn(async (url: string, _init?: RequestInit) =>
			String(url).startsWith('/api/admin/api-keys') ? keys() : json({ id: 'u1', tenant_id: tenant })
		);
	}
	const keyRead = (fetch: ReturnType<typeof engine>) => fetch.mock.calls.find(([url]) => String(url).startsWith('/api/admin/api-keys'));

	it('counts the active keys the account created in its own tenant', async () => {
		const fetch = engine('acme', () => json({ data: [{ id: 'k1', created_by: 'u1' }], total_count: 3 }));
		expect(await submit(fetch, { id: 'u1', new_password: 'correct horse battery' })).toMatchObject({
			ok: true,
			keysLeft: { state: 'found', count: 3, otherTenant: 'acme' },
		});
		const [url, init] = keyRead(fetch) ?? [];
		const sent = new URL(String(url), 'http://e').searchParams;
		expect(sent.get('created_by')).toBe('u1');
		expect(sent.get('status')).toBe('active');
		expect(new Headers(init?.headers).get('X-Tenant-ID')).toBe('acme');
	});

	it.each([
		['the account created none', () => json({ data: [], total_count: 0 }), null],
		['an older engine ignores the creator and lists every key', () => json({ data: [{ id: 'k1' }], total_count: 9 }), null],
		['the engine has no API keys', () => json({ error: 'not found' }, 404), null],
		['the read fails', () => json({ error: 'dial tcp' }, 503), { state: 'failed', otherTenant: '' }],
	])('reports the password as set when %s', async (_name, keys, keysLeft) => {
		expect(await submit(engine('', keys), { id: 'u1', new_password: 'correct horse battery' })).toEqual({ ok: true, passkeysRemoved: 0, keysLeft });
	});

	it('keeps the passkeys when the box is cleared, and answers how many a removal took', async () => {
		const keep = vi.fn(async () => json({ id: 'u1', passkeys_removed: 0 })) as unknown as typeof globalThis.fetch;
		await submit(keep, { id: 'u1', new_password: 'correct horse battery' });
		const [, init] = (keep as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
		expect(JSON.parse(String(init.body)).remove_passkeys).toBe(false);

		const remove = vi.fn(async () => json({ id: 'u1', passkeys_removed: 3 })) as unknown as typeof globalThis.fetch;
		expect(await submit(remove, { id: 'u1', new_password: 'correct horse battery', remove_passkeys: 'on' })).toEqual({
			ok: true,
			passkeysRemoved: 3,
			keysLeft: null,
		});
	});

	// The client above answers with the body whatever the status, so a refusal
	// is thrown the way the real client throws it: as the error the engine
	// wrote, with its status.
	function refusing(status: number, message: string, code: string): typeof globalThis.fetch {
		return vi.fn(async () => {
			throw new ApiError(status, message, { error: message, code });
		}) as unknown as typeof globalThis.fetch;
	}

	// The policy's refusal names the rule, and that sentence is what the
	// operator needs beside the control they are about to retype into.
	it('puts the engine refusal on the password control', async () => {
		const fetch = refusing(422, 'password must be at least 12 characters', 'http_422');

		const result = await submit(fetch, { id: 'u1', new_password: 'short' });

		expect(result).toEqual({
			status: 422,
			data: {
				action: 'setPassword',
				error: 'Check the highlighted field.',
				fields: { new_password: 'password must be at least 12 characters' },
			},
		});
	});

	it('relays an unknown account as the banner, not as a field message', async () => {
		const fetch = refusing(404, 'user not found', 'not_found');

		const result = await submit(fetch, { id: 'nope', new_password: 'correct horse battery' });

		expect(result).toEqual({ status: 400, data: { action: 'setPassword', error: 'user not found' } });
	});

	it('refuses an empty password before asking the engine', async () => {
		const fetch = vi.fn() as unknown as typeof globalThis.fetch;

		const result = await submit(fetch, { id: 'u1' });

		expect(result).toEqual({
			status: 400,
			data: { action: 'setPassword', error: 'Check the highlighted field.', fields: { new_password: 'Enter a password.' } },
		});
		expect(fetch).not.toHaveBeenCalled();
	});

	// The page is served to super admins only, and the action holds the
	// same line on its own: a crafted POST from any other role reaches no
	// engine route.
	it('refuses a caller without super_admin before any request is made', async () => {
		const fetch = vi.fn() as unknown as typeof globalThis.fetch;
		vi.mocked(requireRole).mockRejectedValueOnce(
			Object.assign(new Error('Requires one of roles: super_admin'), { status: 403 })
		);

		await expect(submit(fetch, { id: 'u1', new_password: 'correct horse battery' })).rejects.toMatchObject({
			status: 403,
		});
		expect(fetch).not.toHaveBeenCalled();
	});
});

describe('confirming a super admin write', () => {
	const cookies = () => mockCookies({ '__Host-sys_session': 'tok' });
	function post(action: keyof typeof actions, fetch: unknown, data: Record<string, string>) {
		return (actions[action] as (e: unknown) => unknown)(mockEvent({
			request: { formData: () => Promise.resolve(form(data)) } as never,
			fetch,
			cookies: cookies(),
		}));
	}
	const created = () =>
		vi.fn(async (_url: string, _init: RequestInit) => json({ id: 'u2', email: 'a@b.co', roles: ['super_admin'] })) as unknown as typeof globalThis.fetch;
	const missing = (action: string, message: string, needsMfa = false) => ({
		status: 400,
		data: { action, error: 'Check the highlighted fields.', fields: { step_up: message }, needsMfa },
	});

	it('asks for the password before creating a super admin', async () => {
		const fetch = vi.fn();
		const result = await post('create', fetch, { email: 'a@b.co', password: 'password12345', roles: 'super_admin' });
		expect(result).toEqual(missing('create', 'Enter your current password.'));
		expect(fetch).not.toHaveBeenCalled();
	});

	it('sends the code when the account uses two-factor authentication', async () => {
		const fetch = created();
		await post('create', fetch, { email: 'a@b.co', password: 'password12345', roles: 'super_admin', step: 'mfa_code', mfa_code: '123456' });
		const [, init] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
		expect(JSON.parse(String(init.body))).toMatchObject({ roles: ['super_admin'], mfa_code: '123456' });
	});

	it('creates an editor with no confirmation', async () => {
		const fetch = created();
		expect(await post('create', fetch, { email: 'a@b.co', password: 'password12345', roles: 'editor' })).toEqual({ ok: true });
		const [, init] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
		expect(JSON.parse(String(init.body))).not.toHaveProperty('current_password');
	});

	it('never leaves an account with no role, whatever the form says it held', async () => {
		const fetch = vi.fn();
		expect(await post('updateRoles', fetch, { id: 'u1' })).toMatchObject({
			status: 400,
			data: { action: 'updateRoles', fields: { roles: 'Choose at least one role.' } },
		});
		expect(fetch).not.toHaveBeenCalled();
	});

	it('asks for the code before granting super admin', async () => {
		const fetch = vi.fn();
		const result = await post('updateRoles', fetch, { id: 'u1', roles: 'super_admin', step: 'mfa_code' });
		expect(result).toEqual(missing('updateRoles', 'Enter the current code from your authenticator app.', true));
		expect(fetch).not.toHaveBeenCalled();
	});

	it('asks for the password before setting one', async () => {
		const fetch = vi.fn();
		const result = await post('setPassword', fetch, { id: 'u1', new_password: 'correct horse battery' });
		expect(result).toEqual(missing('setPassword', 'Enter your current password.'));
		expect(fetch).not.toHaveBeenCalled();
	});

	it('puts a wrong password on the confirmation field', async () => {
		const fetch = vi.fn(async () => {
			throw new ApiError(403, 'The password is not valid.', { error: 'The password is not valid.', code: 'forbidden' });
		});
		const result = await post('setPassword', fetch, { id: 'u1', new_password: 'correct horse battery', current_password: 'wrong' });
		expect(result).toEqual({
			status: 403,
			data: { action: 'setPassword', error: 'Check the highlighted fields.', fields: { step_up: 'That password is not right.' }, needsMfa: false },
		});
	});

	it('switches to the code when the engine asks for one', async () => {
		const fetch = vi.fn(async () => {
			const msg = 'mfa_code is required: this account has MFA enrolled.';
			throw new ApiError(403, msg, { error: msg, code: 'forbidden' });
		});
		const result = (await post('create', fetch, { email: 'a@b.co', password: 'password12345', roles: 'super_admin', current_password: 'mine' })) as {
			status: number;
			data: { needsMfa: boolean };
		};
		expect(result.status).toBe(403);
		expect(result.data.needsMfa).toBe(true);
	});
});

describe('the admin seat ceiling', () => {
	const seatsFull = (): typeof globalThis.fetch =>
		vi.fn(async () => {
			throw new ApiError(402, 'cap_exceeded', {
				error: 'cap_exceeded',
				cap: 'admin.seats',
				limit: 7,
				current: 7,
				upgrade_url: 'https://shop.example.com/pricing?utm_campaign=admin.seats',
			});
		}) as unknown as typeof globalThis.fetch;

	// The numbers and the link are the refusal's, so the page holds no ceiling
	// and no address of its own.
	const expected =
		"Every admin seat is taken. You're using 7 of 7, the most this engine allows. A license that allows more lifts the limit. Removing the admin role from an account also frees a seat. Editors and viewers take no seat.";
	const refused = { kind: 'cap', cap: 'admin.seats', limit: 7, current: 7, upgradeUrl: 'https://shop.example.com/pricing?utm_campaign=admin.seats' };

	it('says the seats are full when creating an admin is refused', async () => {
		const result = await actions.create(mockEvent({
			request: { formData: () => Promise.resolve(form({ email: 'a@b.co', password: 'password12345', roles: 'admin' })) } as never,
			fetch: seatsFull(),
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
		}) as never);

		expect(result).toEqual({ status: 402, data: { action: 'create', error: expected, refused } });
	});

	it('says the seats are full when a promotion is refused', async () => {
		const result = await actions.updateRoles(mockEvent({
			request: { formData: () => Promise.resolve(form({ id: 'u1', roles: 'admin' })) } as never,
			fetch: seatsFull(),
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
		}) as never);

		expect(result).toEqual({ status: 402, data: { action: 'updateRoles', error: expected, refused } });
	});

	it('leaves a refusal at another cap to the usual message', async () => {
		const result = (await actions.create(mockEvent({
			request: { formData: () => Promise.resolve(form({ email: 'a@b.co', password: 'password12345', roles: 'admin' })) } as never,
			fetch: vi.fn(async () => {
				throw new ApiError(402, 'cap_exceeded', { error: 'cap_exceeded', cap: 'example.items', limit: 4, current: 4 });
			}) as unknown as typeof globalThis.fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
		}) as never)) as { status: number; data: { error: string } };

		expect(result.status).toBe(402);
		expect(result.data.error).not.toContain('admin seat');
	});

	it('relays any other refusal', async () => {
		const result = await actions.updateRoles(mockEvent({
			request: { formData: () => Promise.resolve(form({ id: 'u1', roles: 'admin' })) } as never,
			fetch: vi.fn(async () => {
				throw new ApiError(404, 'user not found', { error: 'user not found', code: 'not_found' });
			}) as unknown as typeof globalThis.fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
		}) as never);

		expect(result).toEqual({ status: 400, data: { action: 'updateRoles', error: 'user not found' } });
	});
});

// An account belongs to one tenant. With several, the form names it and the
// engine is asked in that tenant.
describe('the tenant a new account belongs to', () => {
	it('offers the tenants the multitenant plugin lists, leaving out archived ones', async () => {
		const fetch = vi.fn(async (url: string) =>
			String(url).startsWith('/api/admin/tenants')
				? json({ data: [
						{ slug: 'acme', name: 'Acme', archived: false },
						{ slug: 'old', name: 'Old', archived: true },
					], total_count: 2 })
				: json([]),
		) as unknown as typeof globalThis.fetch;
		const out = (await load({
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
			url: new URL('http://localhost/admin/users'),
			parent: async () => ({ user: { roles: ['super_admin'] }, plugins: { state: 'named', running: ['multitenant'], withheld: [] } }),
		} as never)) as Loaded;
		expect(await out.tenants).toEqual({ ok: true, value: [{ slug: 'acme', name: 'Acme' }] });
	});

	it('returns the accounts without waiting for the tenants, which stream to the form', async () => {
		let release: (r: Response) => void = () => {};
		const fetch = vi.fn((url: string) =>
			String(url).startsWith('/api/admin/tenants')
				? new Promise<Response>((resolve) => (release = resolve))
				: Promise.resolve(json([{ id: 'u1', email: 'a@b.co' }])),
		) as unknown as typeof globalThis.fetch;
		const out = (await load({
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
			url: new URL('http://localhost/admin/users'),
			parent: async () => ({ user: { roles: ['super_admin'] }, plugins: { state: 'named', running: ['multitenant'], withheld: [] } }),
		} as never)) as Loaded;
		expect(out.users).toEqual({ ok: true, value: [{ id: 'u1', email: 'a@b.co' }] });
		expect(out.tenants).toBeInstanceOf(Promise);
		release(json({ data: [{ slug: 'acme', name: 'Acme', archived: false }], total_count: 1 }));
		expect(await out.tenants).toEqual({ ok: true, value: [{ slug: 'acme', name: 'Acme' }] });
	});

	it('asks for no tenants on an engine without the multitenant plugin', async () => {
		const seen: string[] = [];
		const fetch = vi.fn(async (url: string) => {
			seen.push(String(url));
			return json([]);
		}) as unknown as typeof globalThis.fetch;
		const out = (await load({
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
			url: new URL('http://localhost/admin/users'),
			parent: async () => ({ user: { roles: ['super_admin'] }, plugins: { state: 'named', running: [], withheld: [] } }),
		} as never)) as Loaded;
		expect(await out.tenants).toEqual({ ok: true, value: [] });
		expect(seen.some((u) => u.startsWith('/api/admin/tenants'))).toBe(false);
	});

	it('says the tenants could not be read rather than offering no choice', async () => {
		const fetch = vi.fn(async (url: string) =>
			String(url).startsWith('/api/admin/tenants') ? json({ error: 'down' }, 503) : json([]),
		) as unknown as typeof globalThis.fetch;
		const out = (await load({
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
			url: new URL('http://localhost/admin/users'),
			parent: async () => ({ user: { roles: ['super_admin'] }, plugins: { state: 'named', running: ['multitenant'], withheld: [] } }),
		} as never)) as Loaded;
		expect(await out.tenants).toEqual({ ok: false, gate: { state: 'unavailable' } });
		expect(out.users.ok).toBe(true);
	});

	it('creates the account in the tenant the form names', async () => {
		const calls: { url: string; headers: Record<string, string> }[] = [];
		const fetch = vi.fn(async (url: string, init?: RequestInit) => {
			calls.push({ url: String(url), headers: Object.fromEntries(new Headers(init?.headers).entries()) });
			return json({ id: 'n1', email: 'new@b.co', roles: ['editor'] }, 201);
		});
		const result = await actions.create(mockEvent({
			request: { formData: () => Promise.resolve(form({ email: 'new@b.co', password: 'password12345', tenant_id: 'acme', tenant_required: '1' })) } as never,
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
		}) as never);
		expect(result).toEqual({ ok: true });
		const post = calls.find((c) => c.url.endsWith('/api/admin/users'));
		expect(post?.headers['x-tenant-id']).toBe('acme');
		expect(post?.headers.authorization).toBe('Bearer tok');
	});

	it('asks for a tenant when the form offered a choice and none was made', async () => {
		const fetch = vi.fn();
		const result = await actions.create(mockEvent({
			request: { formData: () => Promise.resolve(form({ email: 'new@b.co', password: 'password12345', tenant_required: '1' })) } as never,
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
		}) as never);
		expect(result).toEqual({
			status: 400,
			data: { action: 'create', error: 'Check the highlighted fields.', fields: { tenant_id: 'Choose the tenant this account belongs to' } },
		});
		expect(fetch).not.toHaveBeenCalled();
	});
});


describe('deleting an account', () => {
	function remove(reply: () => Response | Promise<Response>, keys: () => Response = () => json({ data: [], total_count: 0 }), tenant = 't1') {
		const calls: { method: string; url: string; tenant: string | null }[] = [];
		const fetch = vi.fn(async (url: string, init?: RequestInit) => {
			calls.push({ method: init?.method ?? 'GET', url: String(url), tenant: new Headers(init?.headers).get('X-Tenant-ID') });
			return String(url).startsWith('/api/admin/api-keys') ? keys() : reply();
		}) as unknown as typeof globalThis.fetch;
		const posted = form({ id: 'u1', tenant_id: tenant });
		const event = mockEvent({
			request: { formData: async () => posted, clone: () => ({ formData: async () => posted }) } as never,
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
		});
		return { calls, run: () => actions.delete(event as never) };
	}

	it('deletes the named account', async () => {
		const { calls, run } = remove(() => new Response(null, { status: 204 }));
		expect(await run()).toEqual({ ok: true, keysLeft: null });
		expect(calls[0]).toMatchObject({ method: 'DELETE', url: '/api/admin/users/u1' });
	});

	// A key outlives the account that created it, so the answer counts them in
	// the tenant the account belonged to.
	it('counts the keys the account leaves working', async () => {
		const { calls, run } = remove(() => new Response(null, { status: 204 }), () => json({ data: [{ id: 'k1', created_by: 'u1' }], total_count: 2 }), 'acme');
		expect(await run()).toEqual({ ok: true, keysLeft: { state: 'found', count: 2, otherTenant: 'acme' } });
		expect(calls[1].url).toContain('created_by=u1');
		expect(calls[1].tenant).toBe('acme');
	});

	it('reports the account as deleted when its keys cannot be read', async () => {
		const { run } = remove(() => new Response(null, { status: 204 }), () => json({ error: 'dial tcp' }, 503), 'acme');
		expect(await run()).toEqual({ ok: true, keysLeft: { state: 'failed', otherTenant: 'acme' } });
	});

	it('reads no keys when the engine refuses the delete', async () => {
		const { calls, run } = remove(() => json({ error: 'cannot delete the last super admin', code: 'conflict' }, 409));
		await run();
		expect(calls).toHaveLength(1);
	});

	it('relays the engine refusal on the page', async () => {
		const { run } = remove(() => json({ error: 'cannot delete the last super admin', code: 'conflict' }, 409));
		expect(await run()).toEqual({ status: 400, data: { action: 'delete', error: 'cannot delete the last super admin' } });
	});

	it('keeps outage detail off the page', async () => {
		const { run } = remove(() => Promise.reject(new TypeError('fetch failed')));
		expect(await run()).toEqual({ status: 400, data: { action: 'delete', error: 'Check whether your change was saved, then try again.' } });
	});

	it('holds the delete to a super admin', async () => {
		vi.mocked(requireRole).mockRejectedValueOnce(Object.assign(new Error('Requires one of roles: super_admin'), { status: 403 }));
		const { calls, run } = remove(() => new Response(null, { status: 204 }));
		await expect(run()).rejects.toMatchObject({ status: 403 });
		expect(calls).toEqual([]);
	});
});

// An account a sign-in created with no role waits, disabled, for a super
// admin to give it roles and let it in.
describe('approving an account', () => {
	function approve(fetch: unknown, data: Record<string, string>) {
		return actions.approve(mockEvent({
			request: { formData: () => Promise.resolve(form(data)) } as never,
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
		}) as never);
	}
	const calls = (fetch: unknown) =>
		(fetch as ReturnType<typeof vi.fn>).mock.calls.map(([url, init]) => [
			String(url).replace(/^.*(\/api\/)/, '$1'),
			(init as RequestInit).method,
			JSON.parse(String((init as RequestInit).body)),
		]);

	it('sets the roles first and then enables the account', async () => {
		const fetch = vi.fn(async () => json({ id: 'u9', email: 'pat@acme.example', roles: ['editor'] }));
		expect(await approve(fetch, { id: 'u9', roles: 'editor' })).toEqual({ ok: true });
		expect(calls(fetch)).toEqual([
			['/api/admin/users/u9/roles', 'PUT', { roles: ['editor'] }],
			['/api/admin/users/u9/state', 'PUT', { disabled: false }],
		]);
	});

	it('asks for a role and sends nothing without one', async () => {
		const fetch = vi.fn();
		expect(await approve(fetch, { id: 'u9' })).toEqual({
			status: 400,
			data: { action: 'approve', error: 'Check the highlighted field.', fields: { roles: 'Choose at least one role.' } },
		});
		expect(fetch).not.toHaveBeenCalled();
	});

	it('leaves the account disabled when the roles are refused', async () => {
		const fetch = vi.fn(async () => {
			throw new ApiError(402, 'cap_exceeded', { error: 'cap_exceeded', cap: 'admin.seats', limit: 3, current: 3 });
		});
		const result = (await approve(fetch, { id: 'u9', roles: 'admin' })) as { status: number; data: { action: string } };
		expect(result.status).toBe(402);
		expect(result.data.action).toBe('approve');
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it('says the roles were saved when enabling fails, at the outage status', async () => {
		let call = 0;
		const fetch = vi.fn(async () => (call++ === 0 ? json({ id: 'u9', roles: ['viewer'] }) : json({ error: 'database error' }, 503)));
		expect(await approve(fetch, { id: 'u9', roles: 'viewer' })).toEqual({
			status: 503,
			data: { action: 'approve', error: 'The roles were saved. Check whether the account is enabled, then try again.', rolesSaved: true },
		});
	});

	it('enables an account that holds roles without touching them', async () => {
		const fetch = vi.fn(async () => json({ id: 'u9', roles: ['editor'], disabled: false }));
		const result = await actions.enable(mockEvent({
			request: { formData: () => Promise.resolve(form({ id: 'u9' })) } as never,
			fetch,
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
		}) as never);
		expect(result).toEqual({ ok: true });
		expect(calls(fetch)).toEqual([['/api/admin/users/u9/state', 'PUT', { disabled: false }]]);
	});

	it('reports a failed enable at the outage status', async () => {
		const result = await actions.enable(mockEvent({
			request: { formData: () => Promise.resolve(form({ id: 'u9' })) } as never,
			fetch: vi.fn(async () => json({ error: 'database error' }, 503)),
			cookies: mockCookies({ '__Host-sys_session': 'tok' }),
		}) as never);
		expect(result).toEqual({ status: 503, data: { action: 'enable', error: 'Check whether your change was saved, then try again.' } });
	});

	it('asks for the confirmation before granting super admin', async () => {
		const fetch = vi.fn();
		const result = await approve(fetch, { id: 'u9', roles: 'super_admin', step: 'password' });
		expect(result).toEqual({
			status: 400,
			data: { action: 'approve', error: 'Check the highlighted fields.', fields: { step_up: 'Enter your current password.' }, needsMfa: false },
		});
		expect(fetch).not.toHaveBeenCalled();
	});
});
