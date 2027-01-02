import { describe, expect, it, vi } from 'vitest';
import type { Cookies } from '@sveltejs/kit';
import { load } from './+page.server';
import { signedIn } from '#lib/server/test-support/signed-in.ts';

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const cookies = { get: () => 'tok', set: vi.fn(), delete: vi.fn(), getAll: () => [], serialize: () => '' } as unknown as Cookies;

/** A load event whose fetch answers each path with what `answer` returns. */
function event(answer: (path: string) => Response, search = '', plugins: unknown = { state: 'named', running: [], withheld: [] }) {
	return {
		fetch: signedIn(vi.fn(async (url: string) => answer(String(url))) as unknown as typeof fetch, { roles: ['super_admin'] }),
		cookies,
		url: new URL(`http://localhost/admin/api-keys${search}`),
		parent: async () => ({ plugins }),
	} as never;
}

type Loaded = Exclude<Awaited<ReturnType<typeof load>>, void>;

const key = { id: 'k1', name: 'deploy', roles: ['editor'], schemas: [], enabled: true };

describe('API keys load', () => {
	it('keeps a failed key read apart from an empty one', async () => {
		const out = (await load(event(() => json({ error: 'boom' }, 500)))) as Loaded;
		expect(out.keys).toEqual({ ok: false, gate: { state: 'error', message: expect.any(String) } });
	});

	it('sends a page past the end back to the last page that holds keys', async () => {
		const answer = (path: string) =>
			path.startsWith('/api/admin/api-keys') ? json({ data: [], total_count: 60 }) : json({});
		await expect(load(event(answer, '?offset=100&limit=50'))).rejects.toMatchObject({
			status: 307,
			location: '/admin/api-keys?offset=50&limit=50',
		});
	});

	it.each([
		['00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a1'],
		['not-an-id', ''],
	])('narrows the list to the creator %s names', async (sent, kept) => {
		const asked: string[] = [];
		const answer = (path: string) => (asked.push(path), path.startsWith('/api/admin/api-keys') ? json({ data: [], total_count: 0 }) : json({}));
		const out = await load(event(answer, `?created_by=${sent}`));
		const url = new URL(asked.find((p) => p.startsWith('/api/admin/api-keys'))!, 'http://e');
		expect(url.searchParams.get('created_by') ?? '').toBe(kept);
		expect(out).toMatchObject({ createdBy: kept });
	});

	it('sends the search and the status to the engine and back to the page', async () => {
		const asked: string[] = [];
		const answer = (path: string) => (asked.push(path), path.startsWith('/api/admin/api-keys') ? json({ data: [], total_count: 0 }) : json({}));
		const out = (await load(event(answer, '?q=deploy&status=revoked'))) as Loaded;
		const url = new URL(asked.find((p) => p.startsWith('/api/admin/api-keys'))!, 'http://e');
		expect(url.searchParams.get('q')).toBe('deploy');
		expect(url.searchParams.get('status')).toBe('revoked');
		expect(out).toMatchObject({ q: 'deploy', status: 'revoked' });
	});

	it('drops a status it does not offer and cuts a search past 200 characters', async () => {
		const asked: string[] = [];
		const answer = (path: string) => (asked.push(path), path.startsWith('/api/admin/api-keys') ? json({ data: [], total_count: 0 }) : json({}));
		const out = (await load(event(answer, `?status=expired&q=${'a'.repeat(201)}`))) as Loaded;
		const url = asked.find((p) => p.startsWith('/api/admin/api-keys'))!;
		expect(url).not.toContain('status=');
		expect(url).toMatch(/[?&]q=a{200}(&|$)/);
		expect(out).toMatchObject({ q: 'a'.repeat(200), status: '' });
	});

	it('marks the usage unknown when its read failed, and absent when the route is missing', async () => {
		const failing = (path: string) => {
			if (path.startsWith('/api/admin/api-keys')) return json({ data: [key], total_count: 1 });
			if (path.startsWith('/api/admin/usage')) return json({ error: 'down' }, 500);
			return json([]);
		};
		const out = (await load(event(failing))) as Loaded;
		expect(out.usageUnknown).toEqual(['k1']);

		const missing = (path: string) => {
			if (path.startsWith('/api/admin/api-keys')) return json({ data: [key], total_count: 1 });
			if (path.startsWith('/api/admin/usage')) return json({ error: 'not found' }, 404);
			return json([]);
		};
		const none = (await load(event(missing))) as Loaded;
		expect(none.usageUnknown).toEqual([]);
	});

	it('reads the usage of every key on the page in one request', async () => {
		const page = [key, { ...key, id: 'k2' }, { ...key, id: 'k3' }];
		const calls: string[] = [];
		const answer = (path: string) => {
			calls.push(path);
			if (path.startsWith('/api/admin/api-keys?')) return json({ data: page, total_count: 3 });
			if (path.startsWith('/api/admin/usage/api-keys?')) {
				return json([
					{ api_key_id: 'k1', requests: 5 },
					{ api_key_id: 'k3', requests: 9 },
				]);
			}
			return json([]);
		};
		const out = (await load(event(answer))) as Loaded;
		const usageCalls = calls.filter((p) => p.startsWith('/api/admin/usage'));
		expect(usageCalls).toHaveLength(1);
		expect(new URL(usageCalls[0], 'http://x').searchParams.get('ids')).toBe('k1,k2,k3');
		expect(out.usageMap.k1?.requests).toBe(5);
		expect(out.usageMap.k3?.requests).toBe(9);
		expect(out.usageMap.k2).toBeUndefined();
		expect(out.usageUnknown).toEqual([]);
	});

	it('reads no usage for an empty page', async () => {
		const calls: string[] = [];
		const answer = (path: string) => {
			calls.push(path);
			if (path.startsWith('/api/admin/api-keys?')) return json({ data: [], total_count: 0 });
			return json([]);
		};
		await load(event(answer));
		expect(calls.filter((p) => p.startsWith('/api/admin/usage'))).toEqual([]);
	});

	it('says when the schemas or the route catalog could not be read', async () => {
		const answer = (path: string) => {
			if (path.startsWith('/api/admin/api-keys?')) return json({ data: [key], total_count: 1 });
			if (path.startsWith('/api/admin/api-key-scopes')) return json({ error: 'down' }, 503);
			if (path.startsWith('/api/admin/schemas')) return json({ error: 'boom' }, 500);
			return json({});
		};
		const out = (await load(event(answer))) as Loaded;
		expect(out.catalogFailed).toBe(true);
		expect(out.schemasFailed).toBe(true);
	});

	it('says the route catalog could not be read when its answer has no route list', async () => {
		const answer = (path: string) => {
			if (path.startsWith('/api/admin/api-keys?')) return json({ data: [key], total_count: 1 });
			if (path.startsWith('/api/admin/api-key-scopes')) return json({ actions: ['read'] });
			return json([]);
		};
		const out = (await load(event(answer))) as Loaded;
		expect(out.catalog).toBeNull();
		expect(out.catalogFailed).toBe(true);
	});

	it('offers no catalog and says nothing when the engine does not serve one', async () => {
		const answer = (path: string) => {
			if (path.startsWith('/api/admin/api-keys?')) return json({ data: [key], total_count: 1 });
			if (path.startsWith('/api/admin/api-key-scopes')) return json({ error: 'not found' }, 404);
			return json([]);
		};
		const out = (await load(event(answer))) as Loaded;
		expect(out.catalogFailed).toBe(false);
	});
});

/** An action event whose engine knows the session's roles and answers the write with `reply`. */
function write(roles: string[], reply: () => Response | Promise<Response>) {
	const calls: { method: string; path: string }[] = [];
	const fetch = vi.fn(async (url: string, init?: RequestInit) => {
		const path = String(url);
		if (path.startsWith('/api/admin/auth/me')) return json({ id: 'u1', email: 'a@b.co', roles });
		calls.push({ method: init?.method ?? 'GET', path });
		return reply();
	}) as unknown as typeof globalThis.fetch;
	const form = new FormData();
	form.set('confirmed', 'yes');
	form.set('id', 'k1');
	const url = new URL('http://localhost/admin/api-keys');
	return { calls, event: { fetch, cookies, url, request: new Request(url, { method: 'POST', body: form }) } as never };
}

describe('API keys revoke and delete', () => {
	it.each([
		['revoke', 'POST', '/api/admin/api-keys/k1/revoke'],
		['delete', 'DELETE', '/api/admin/api-keys/k1'],
	] as const)('sends %s for the named key', async (name, method, path) => {
		const { actions } = await import('./+page.server');
		const { event, calls } = write(['super_admin'], () => json({}));
		const out = await actions[name](event);
		expect(out).toBeUndefined();
		expect(calls).toEqual([{ method, path }]);
	});

	it.each([
		['revoke', 'Check whether your change was saved, then try again.'],
		['delete', 'Check whether your change was saved, then try again.'],
	] as const)('names %s on a refusal and keeps outage detail off the page', async (name, fallback) => {
		const { actions } = await import('./+page.server');
		const refused = write(['super_admin'], () => json({ error: 'api key not found', code: 'not_found' }, 404));
		expect(await actions[name](refused.event)).toMatchObject({ status: 400, data: { action: name, error: 'api key not found' } });
		const down = write(['super_admin'], () => json({ error: 'dial tcp 10.0.0.4:5432: connection refused' }, 503));
		expect(await actions[name](down.event)).toMatchObject({ status: 400, data: { action: name, error: fallback } });
	});

	it.each(['revoke', 'delete'] as const)('holds %s to a super admin', async (name) => {
		const { actions } = await import('./+page.server');
		const { event, calls } = write(['admin'], () => json({}));
		await expect(actions[name](event)).rejects.toMatchObject({ status: 403 });
		expect(calls).toEqual([]);
	});
});

// A form posted without a script never sees the Roles field's warning, so
// the action is what stops a write the engine would refuse the key.
describe('API keys create', () => {
	it('refuses a content write on a key without a writing role, and names the roles field', async () => {
		const { actions } = await import('./+page.server');
		const calls: string[] = [];
		const fetch = vi.fn(async (url: string, init?: RequestInit) => {
			const path = String(url);
			if (path.startsWith('/api/admin/auth/me')) return json({ id: 'u1', email: 'a@b.co', roles: ['super_admin'] });
			calls.push(`${init?.method ?? 'GET'} ${path}`);
			return json({ raw_key: 'k', name: 'svc' });
		}) as unknown as typeof globalThis.fetch;
		const form = new FormData();
		form.set('name', 'svc');
		form.set('roles', 'viewer');
		form.set('scopes', 'content:create');
		const url = new URL('http://localhost/admin/api-keys');
		const out = await actions.create({ fetch, cookies, url, request: new Request(url, { method: 'POST', body: form }) } as never);
		expect(out).toMatchObject({ status: 400, data: { action: 'create', fields: { roles: expect.stringContaining('editor') } } });
		expect(calls).toEqual([]);
	});
});

// A key outlives the session that creates it, so the engine asks for a fresh
// code or password, and the form carries the answer and shows its refusal on
// the field.
describe('API keys create step-up', () => {
	function create(stepUp: Record<string, string>, engine: (body: Record<string, unknown>) => Response) {
		const sent: Record<string, unknown>[] = [];
		const fetch = vi.fn(async (url: string, init?: RequestInit) => {
			const path = String(url);
			if (path.startsWith('/api/admin/auth/me')) return json({ id: 'u1', email: 'a@b.co', roles: ['super_admin'] });
			const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
			sent.push(body);
			return engine(body);
		}) as unknown as typeof globalThis.fetch;
		const form = new FormData();
		form.set('name', 'svc');
		form.set('roles', 'viewer');
		form.set('scopes', 'content:read');
		for (const [k, v] of Object.entries(stepUp)) form.set(k, v);
		const url = new URL('http://localhost/admin/api-keys');
		return { sent, run: async () => (await import('./+page.server')).actions.create({ fetch, cookies, url, request: new Request(url, { method: 'POST', body: form }) } as never) };
	}

	it('says what to do about a key whose value was lost with the answer', async () => {
		const c = create({ step: 'password', password: 'pw' }, () => json({ error: 'upstream' }, 502));
		expect(await c.run()).toMatchObject({
			data: { action: 'create', error: 'Check whether the key is in the list. If it is, revoke it and create another, because its value is shown only once.' },
		});
	});

	it('asks for the password before it calls the engine', async () => {
		const c = create({ step: 'password' }, () => json({ raw_key: 'k', name: 'svc' }));
		expect(await c.run()).toMatchObject({ status: 400, data: { action: 'create', fields: { step_up: 'Enter your current password.' } } });
		expect(c.sent).toEqual([]);
	});

	it('sends the password with the key', async () => {
		const c = create({ step: 'password', password: 'pw' }, () => json({ raw_key: 'k', name: 'svc' }));
		expect(await c.run()).toMatchObject({ created: true, raw_key: 'k' });
		expect(c.sent[0]).toMatchObject({ name: 'svc', password: 'pw' });
	});

	it('switches to the code when the engine asks for one', async () => {
		const c = create({ step: 'password', password: 'pw' }, () => json({ error: 'mfa_code is required: this account has MFA enrolled.' }, 403));
		expect(await c.run()).toMatchObject({
			status: 403,
			data: { action: 'create', needsMfa: true, fields: { step_up: expect.stringContaining('authenticator app') } },
		});
	});

	it('shows a wrong password on the field', async () => {
		const c = create({ step: 'password', password: 'nope' }, () => json({ error: 'The password is not valid.' }, 403));
		expect(await c.run()).toMatchObject({ status: 403, data: { fields: { step_up: 'That password is not right.' } } });
	});

	it('sends a code from an account with two-factor authentication', async () => {
		const c = create({ step: 'mfa_code', mfa_code: ' 123456 ' }, () => json({ raw_key: 'k', name: 'svc' }));
		expect(await c.run()).toMatchObject({ created: true });
		expect(c.sent[0]).toMatchObject({ mfa_code: '123456' });
		expect(c.sent[0]).not.toHaveProperty('password');
	});
});

describe('API keys of sites', () => {
	it('marks a key bound to a site as its server key, by the site\'s name', async () => {
		const answer = (path: string) => {
			if (path.startsWith('/api/admin/api-keys?')) return json({ data: [key, { ...key, id: 'k2', name: 'other' }], total_count: 2 });
			if (path.startsWith('/api/admin/builder/server-keys')) return json({ server_keys: [{ site: 's1', key_id: 'k1', bound_at: '2026-11-18T09:00:00Z' }] });
			if (path.startsWith('/api/admin/content?')) return json({ data: [{ id: 's1', title: '', body: { name: 'Agency' } }], total_count: 1 });
			return json([]);
		};
		const out = (await load(event(answer, '', { state: 'named', running: ['builder'], withheld: [] }))) as Loaded;
		expect(out.serverKeySites).toEqual({ k1: 'Agency' });
	});

	it('marks a server key with no site name when the sites cannot be read', async () => {
		const answer = (path: string) => {
			if (path.startsWith('/api/admin/api-keys?')) return json({ data: [key], total_count: 1 });
			if (path.startsWith('/api/admin/builder/server-keys')) return json({ server_keys: [{ site: 's1', key_id: 'k1', bound_at: '2026-11-18T09:00:00Z' }] });
			if (path.startsWith('/api/admin/content?')) return json({ error: 'down' }, 503);
			return json([]);
		};
		const out = (await load(event(answer, '', { state: 'named', running: ['builder'], withheld: [] }))) as Loaded;
		expect(out.serverKeySites).toEqual({ k1: '' });
	});

	it('marks no key when the builder does not run', async () => {
		const calls: string[] = [];
		const answer = (path: string) => {
			calls.push(path);
			if (path.startsWith('/api/admin/api-keys?')) return json({ data: [key], total_count: 1 });
			return json([]);
		};
		const out = (await load(event(answer))) as Loaded;
		expect(out.serverKeySites).toEqual({});
		expect(calls.some((p) => p.startsWith('/api/admin/builder'))).toBe(false);
	});
});
