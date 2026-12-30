import { describe, expect, it, vi } from 'vitest';

import { actions as listActions, load as loadList } from './+page.server';
import { actions, load } from './[id]/+page.server';

function json(body: unknown, status = 200): Response {
	return new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const ACME = { id: 'o1', name: 'Acme', accounts: 1, created_at: '2026-12-01T00:00:00Z' };
const ADMIN = { id: 'u0', email: 'admin@example.com', roles: ['admin'], tenant_id: 'default' };
const SUPER = { ...ADMIN, roles: ['super_admin'] };
const LOCKED = { error: 'payment_required', plugin: 'example', feature: 'feature:example', upgrade_url: 'https://example.com/plans' };

/** An event whose fetch answers by method and path and records every call. */
function event(routes: Record<string, unknown>, fields?: Record<string, string>, search = '') {
	const calls: { method: string; path: string; query: string; body: unknown }[] = [];
	const fetch = vi.fn(async (url: string, init?: RequestInit) => {
		const { pathname: path, search: query } = new URL(String(url), 'http://localhost');
		const method = init?.method ?? 'GET';
		calls.push({ method, path, query, body: init?.body ? JSON.parse(String(init.body)) : undefined });
		const hit = ({ 'GET /api/admin/auth/me': ADMIN, ...routes } as Record<string, unknown>)[`${method} ${path}`];
		if (typeof hit === 'function') return json(hit(new URLSearchParams(query)));
		if (hit instanceof Response) return hit.clone();
		return hit === undefined ? json({ error: 'not found' }, 404) : json(hit);
	});
	const form = new FormData();
	for (const [name, value] of Object.entries(fields ?? {})) form.set(name, value);
	return {
		calls,
		wrote: () => calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`),
		event: {
			fetch,
			cookies: { get: vi.fn(() => 'tok'), set: vi.fn(), delete: vi.fn(), getAll: vi.fn(() => []), serialize: vi.fn(() => '') },
			params: { id: 'o1' },
			url: new URL(`http://localhost/admin/organizations${search}`),
			request: new Request('http://localhost', { method: 'POST', body: form }),
		} as never,
	};
}

describe('the organizations list', () => {
	it('reads a page for an admin', async () => {
		const { event: ev, calls } = event({ 'GET /api/admin/organizations': { organizations: [ACME], total: 1 } });
		expect(await loadList(ev)).toMatchObject({ organizations: { ok: true, value: { rows: [ACME], total: 1 } } });
		expect(calls.at(-1)?.query).toBe('?limit=50&offset=0');
	});

	it('refuses a role the engine refuses', async () => {
		const { event: ev, calls } = event({ 'GET /api/admin/auth/me': { ...ADMIN, roles: ['editor'] } });
		await expect(loadList(ev)).rejects.toMatchObject({ status: 403, body: { message: 'Only an admin or a super admin can open this page.' } });
		expect(calls.some((c) => c.path.includes('organizations'))).toBe(false);
	});

	it.each([
		['an engine without the routes', json({ error: 'not found' }, 404), 'absent'],
		['an outage', json({ error: 'down' }, 503), 'unavailable'],
	])('keeps %s apart from an empty list', async (_what, answer, state) => {
		const { event: ev } = event({ 'GET /api/admin/organizations': answer });
		expect(await loadList(ev)).toMatchObject({ organizations: { ok: false, gate: { state } } });
	});

	it('goes back to the last page from one past the end', async () => {
		const { event: ev } = event({ 'GET /api/admin/organizations': { organizations: [], total: 60 } }, undefined, '?limit=50&offset=100');
		await expect(loadList(ev)).rejects.toMatchObject({ status: 307, location: '/admin/organizations?limit=50&offset=50' });
	});
});

describe('changing an organization', () => {
	it('creates one under its trimmed name', async () => {
		const { event: ev, calls } = event({ 'POST /api/admin/organizations': json(ACME, 201) }, { name: ' Acme ' });
		expect(await listActions.create(ev)).toBeUndefined();
		expect(calls.at(-1)?.body).toEqual({ name: 'Acme' });
	});

	it.each([
		['an empty name', '  ', 'Enter a name.'],
		['a name over the limit', 'a'.repeat(201), 'Use at most 200 characters.'],
	])('refuses %s before it asks the engine', async (_what, name, message) => {
		const { event: ev, wrote } = event({}, { name });
		expect(await listActions.create(ev)).toMatchObject({ status: 400, data: { action: 'create', fields: { name: message } } });
		expect(wrote()).toEqual([]);
	});

	it('returns the license refusal the engine sent', async () => {
		const { event: ev } = event({ 'POST /api/admin/organizations': json(LOCKED, 402) }, { name: 'Acme' });
		expect(await listActions.create(ev)).toMatchObject({
			status: 402,
			data: { action: 'create', refused: { kind: 'feature', upgradeUrl: 'https://example.com/plans' } },
		});
	});

	it('renames one, and says when it is gone', async () => {
		const done = event({ 'PUT /api/admin/organizations/o1': json(null, 204) }, { id: 'o1', name: 'Globex' });
		expect(await listActions.rename(done.event)).toBeUndefined();
		expect(done.calls.at(-1)?.body).toEqual({ name: 'Globex' });
		const gone = event({}, { id: 'o1', name: 'Globex' });
		expect(await listActions.rename(gone.event)).toMatchObject({ status: 404, data: { error: 'This organization no longer exists.' } });
	});

	it('deletes only once the reader confirmed', async () => {
		const routes = { 'DELETE /api/admin/organizations/o1': json(null, 204) };
		const asked = event(routes, { id: 'o1' });
		expect(await listActions.delete(asked.event)).toMatchObject({ unconfirmed: { question: 'Delete this organization?' } });
		expect(asked.wrote()).toEqual([]);
		const agreed = event(routes, { id: 'o1', confirmed: 'yes' });
		expect(await listActions.delete(agreed.event)).toBeUndefined();
		expect(agreed.wrote()).toEqual(['DELETE /api/admin/organizations/o1']);
	});

	it('says to remove the accounts first when the engine refuses a delete with 409', async () => {
		const { event: ev } = event({ 'DELETE /api/admin/organizations/o1': json({ error: 'conflict' }, 409) }, { id: 'o1', confirmed: 'yes' });
		expect(await listActions.delete(ev)).toMatchObject({
			status: 409,
			data: { action: 'delete', error: 'This organization still has accounts. Remove them before you delete it.' },
		});
	});
});

describe('one organization', () => {
	const ADA = { id: 'u1', email: 'ada@acme.test', disabled: false, joined_at: '2026-12-02T00:00:00Z' };

	it('finds its name past the first page of the list', async () => {
		const other = (n: number) => ({ ...ACME, id: `x${n}`, name: `A${n}` });
		const { event: ev } = event({
			'GET /api/admin/organizations': (q: URLSearchParams) => ({
				organizations: q.get('offset') === '0' ? Array.from({ length: 500 }, (_, n) => other(n)) : [ACME],
				total: 501,
			}),
			'GET /api/admin/organizations/o1/members': { members: [ADA], total: 1 },
		});
		expect(await load(ev)).toMatchObject({ organization: ACME, accounts: { ok: true, value: { rows: [ADA], total: 1 } }, findsEveryAccount: false });
	});

	it('answers 404 for one the tenant does not have, and says so apart from an engine without the routes', async () => {
		const gone = event({ 'GET /api/admin/organizations': { organizations: [], total: 0 } });
		await expect(load(gone.event)).rejects.toMatchObject({ status: 404, body: { message: 'This organization no longer exists.' } });
		await expect(load(event({}).event)).rejects.toMatchObject({
			status: 404,
			body: { message: 'Organizations need a newer version of the multitenant plugin.' },
		});
	});
});

describe('adding an account', () => {
	const PUT = 'PUT /api/admin/organizations/o1/members/u1';
	const user = (id: string, tenant_id: string, email = 'ada@acme.test') => ({ id, email, tenant_id, roles: [], disabled: false });

	it('finds any account for a super admin, by its whole address', async () => {
		const { event: ev, calls, wrote } = event(
			{
				'GET /api/admin/auth/me': SUPER,
				'GET /api/admin/users': [user('u2', 'default', 'canada@acme.test'), user('u1', 'default')],
				[PUT]: json(null, 204),
			},
			{ email: ' Ada@acme.test ' },
		);
		expect(await actions.add(ev)).toBeUndefined();
		expect(calls.find((c) => c.path === '/api/admin/users')?.query).toContain('q=Ada%40acme.test');
		expect(wrote()).toEqual([PUT]);
	});

	it('takes the account whose home is this tenant when an address repeats', async () => {
		const { event: ev, wrote } = event(
			{ 'GET /api/admin/auth/me': SUPER, 'GET /api/admin/users': [user('u9', 'other'), user('u1', 'default')], [PUT]: json(null, 204) },
			{ email: 'ada@acme.test' },
		);
		expect(await actions.add(ev)).toBeUndefined();
		expect(wrote()).toEqual([PUT]);
	});

	it('adds nobody when it cannot tell which account an address means', async () => {
		const { event: ev, wrote } = event(
			{ 'GET /api/admin/auth/me': SUPER, 'GET /api/admin/users': [user('u8', 'other'), user('u9', 'third')] },
			{ email: 'ada@acme.test' },
		);
		expect(await actions.add(ev)).toMatchObject({ status: 409, data: { action: 'add', fields: { email: expect.stringContaining('More than one account') } } });
		expect(wrote()).toEqual([]);
	});

	const SITES = { 'GET /api/admin/content': { data: [{ id: 's1', body: { name: 'One' } }, { id: 's2', body: { name: 'Two' } }], total_count: 2 } };

	it("finds a member of any of the tenant's sites for an admin, who may not read the accounts", async () => {
		const { event: ev, calls, wrote } = event(
			{
				...SITES,
				'GET /api/admin/builder/sites/s1/members': { data: [{ id: 'u5', address: '' }], total: 1 },
				'GET /api/admin/builder/sites/s2/members': { data: [{ id: 'u1', address: 'ada@acme.test' }], total: 1 },
				[PUT]: json(null, 204),
			},
			{ email: 'Ada@acme.test' },
		);
		expect(await actions.add(ev)).toBeUndefined();
		expect(wrote()).toEqual([PUT]);
		expect(calls.some((c) => c.path === '/api/admin/users')).toBe(false);
	});

	it.each([
		['no site', {}],
		['sites without members', SITES],
	])('tells an admin on an engine with %s to ask a super admin', async (_what, routes) => {
		const { event: ev, wrote } = event(routes, { email: 'ada@acme.test' });
		expect(await actions.add(ev)).toMatchObject({ status: 404, data: { fields: { email: expect.stringContaining('Ask a super admin') } } });
		expect(wrote()).toEqual([]);
	});

	it('reports an outage of the lookup as a failure, never as an unknown address', async () => {
		const { event: ev } = event({ 'GET /api/admin/content': json({ error: 'down' }, 503) }, { email: 'ada@acme.test' });
		const result = (await actions.add(ev)) as { data: Record<string, unknown> };
		expect(result.data).toMatchObject({ action: 'add', error: 'Check whether your change was saved, then try again.' });
		expect(result.data.fields).toBeUndefined();
	});

	it.each([
		['an account outside the tenant', json({ error: 'not found' }, 404), { organizations: [ACME], total: 1 }, { fields: { email: 'No account in this tenant uses this address.' } }],
		['an organization deleted meanwhile', json({ error: 'not found' }, 404), { organizations: [], total: 0 }, { error: 'This organization no longer exists.' }],
		['either, when the list cannot be read', json({ error: 'not found' }, 404), json({ error: 'down' }, 503), { error: 'Could not add the account. Try again.' }],
		['a license that does not allow it', json(LOCKED, 402), undefined, { refused: { kind: 'feature' } }],
	])('says why the engine refused %s', async (_what, answer, organizations, said) => {
		const { event: ev } = event(
			{ 'GET /api/admin/auth/me': SUPER, 'GET /api/admin/users': [user('u1', 'default')], [PUT]: answer, 'GET /api/admin/organizations': organizations },
			{ email: 'ada@acme.test' },
		);
		expect(await actions.add(ev)).toMatchObject({ data: { action: 'add', ...said } });
	});
});

describe('removing an account', () => {
	const DELETE = 'DELETE /api/admin/organizations/o1/members/u1';

	it('removes it only once the reader confirmed', async () => {
		const asked = event({ [DELETE]: json(null, 204) }, { account: 'u1' });
		expect(await actions.remove(asked.event)).toMatchObject({ unconfirmed: { label: 'Remove' } });
		expect(asked.wrote()).toEqual([]);
		const agreed = event({ [DELETE]: json(null, 204) }, { account: 'u1', confirmed: 'yes' });
		expect(await actions.remove(agreed.event)).toBeUndefined();
		expect(agreed.wrote()).toEqual([DELETE]);
	});

	it('says when it is no longer there', async () => {
		const { event: ev } = event({}, { account: 'u1', confirmed: 'yes' });
		expect(await actions.remove(ev)).toMatchObject({ status: 404, data: { action: 'remove', error: 'This account is no longer in this organization.' } });
	});
});
