import { describe, expect, it, vi } from 'vitest';

import { actions, load } from './+page.server';

function json(body: unknown, status = 200): Response {
	return new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const ADMIN = { id: 'u0', email: 'admin@example.com', roles: ['admin'], tenant_id: 'default' };
const SITES = { data: [{ id: 's2', body: { name: 'Portal' } }, { id: 's1', body: { name: 'Agency' } }], total_count: 2 };
const ADA = { id: 'm1', address: 'ada@acme.test', disabled: false, joined_at: '2026-12-01T00:00:00Z' };
const BOB = { ...ADA, id: 'm2', address: 'bob@acme.test' };
const ACME = { id: 'o1', name: 'Acme', accounts: 1, created_at: '2026-12-01T00:00:00Z' };
const INVITATION = {
	id: 'i1',
	address: 'eve@acme.test',
	organization_id: 'o1',
	invited_by: 'u0',
	invited_by_address: 'admin@example.com',
	created_at: '2026-12-01T00:00:00Z',
	expires_at: '2026-12-08T00:00:00Z',
};
const CEILING = { error: 'cap_exceeded', cap: 'example.members', limit: 7, current: 7, upgrade_url: 'https://example.com/plans' };
const LOCKED = { error: 'payment_required', plugin: 'example', feature: 'feature:example', upgrade_url: 'https://example.com/plans' };
const S1 = '/api/admin/builder/sites/s1';

/** What an engine with every route behind the page answers for one site. */
const ROUTES: Record<string, unknown> = {
	'GET /api/admin/auth/me': ADMIN,
	'GET /api/admin/content': SITES,
	[`GET ${S1}/members`]: { data: [ADA, BOB], total: 2 },
	[`GET ${S1}/invitations`]: { data: [INVITATION], total: 1 },
	[`GET ${S1}/member-settings`]: { site: 's1', sign_up: false },
	[`GET ${S1}/member-types`]: { site: 's1', types: [{ name: 'ticket', reads_whole: false }] },
	'GET /api/admin/schemas': [
		{ name: 'ticket', display_name: 'Tickets', with_owner: true },
		{ name: 'article', display_name: 'Articles' },
		{ name: 'lyeve_builder_pages', display_name: 'Pages' },
	],
	'GET /api/admin/organizations': { organizations: [ACME], total: 1 },
	'GET /api/admin/organizations/o1/members': { members: [{ id: 'm1', email: 'ada@acme.test' }], total: 1 },
};

/** An event whose fetch answers by method and path and records every call. */
function event(routes: Record<string, unknown> = {}, fields: [string, string][] = [], search = '') {
	const calls: { method: string; path: string; query: string; body: unknown }[] = [];
	const answers: Record<string, unknown> = { ...ROUTES, ...routes };
	const fetch = vi.fn(async (url: string, init?: RequestInit) => {
		const { pathname: path, search: query } = new URL(String(url), 'http://localhost');
		const method = init?.method ?? 'GET';
		calls.push({ method, path, query, body: init?.body ? JSON.parse(String(init.body)) : undefined });
		const hit = answers[`${method} ${path}`];
		if (hit instanceof Error) throw hit;
		if (hit instanceof Response) return hit.clone();
		return hit === undefined ? json({ error: 'not found' }, 404) : json(hit);
	});
	const form = new FormData();
	for (const [name, value] of fields) form.append(name, value);
	return {
		calls,
		wrote: () => calls.filter((c) => c.method !== 'GET').map((c) => ({ call: `${c.method} ${c.path}`, body: c.body })),
		event: {
			fetch,
			cookies: { get: vi.fn(() => 'tok'), set: vi.fn(), delete: vi.fn(), getAll: vi.fn(() => []), serialize: vi.fn(() => '') },
			params: {},
			url: new URL(`http://localhost/admin/site-members${search}`),
			request: new Request('http://localhost', { method: 'POST', body: form }),
		} as never,
	};
}

type Loaded = {
	open: {
		site: { id: string };
		members: { page: number; list: unknown };
		memberOrganizations: Promise<unknown> | null;
		invitations: { list: { ok: boolean; value: { rows: Record<string, unknown>[] } } };
		openable: { value: unknown[] };
		organizations: unknown[];
		organizationsFailed: boolean;
	};
};
const opened = async (ev: never) => ((await load(ev)) as unknown as Loaded).open;

describe('the site members page', () => {
	it('opens the first site by name, and the one the address names', async () => {
		expect((await opened(event().event)).site.id).toBe('s1');
		const other = event({ 'GET /api/admin/builder/sites/s2/members': { data: [], total: 0 } }, [], '?site=s2');
		expect((await opened(other.event)).site.id).toBe('s2');
		await expect(load(event({}, [], '?site=gone').event)).rejects.toMatchObject({ status: 404, body: { message: 'This site no longer exists.' } });
	});

	it('refuses a role the engine refuses, before it reads anything', async () => {
		const { event: ev, calls } = event({ 'GET /api/admin/auth/me': { ...ADMIN, roles: ['editor'] } });
		await expect(load(ev)).rejects.toMatchObject({ status: 403, body: { message: 'Only an admin or a super admin can open this page.' } });
		expect(calls.map((c) => c.path)).toEqual(['/api/admin/auth/me']);
	});

	it('opens no site when the tenant has none, and keeps a failed read apart from that', async () => {
		expect(await load(event({ 'GET /api/admin/content': { data: [], total_count: 0 } }).event)).toEqual({ sites: { ok: true, value: [] }, open: null });
		expect(await load(event({ 'GET /api/admin/content': json({ error: 'down' }, 503) }).event)).toMatchObject({
			sites: { ok: false, gate: { state: 'unavailable' } },
			open: null,
		});
	});

	it('says when the engine lacks the member routes', async () => {
		const open = await opened(event({ [`GET ${S1}/members`]: json({ error: 'not found' }, 404) }).event);
		expect(open.members.list).toMatchObject({ ok: false, gate: { state: 'absent' } });
	});

	it('finds the organization of each member without holding the page for it', async () => {
		const { event: ev } = event();
		expect(await (await opened(ev)).memberOrganizations).toEqual({ ok: true, value: { of: { m1: 'o1' }, complete: true } });
	});

	it('reads the accounts of no organization that has none', async () => {
		const { event: ev, calls } = event({ 'GET /api/admin/organizations': { organizations: [{ ...ACME, accounts: 0 }], total: 1 } });
		expect(await (await opened(ev)).memberOrganizations).toEqual({ ok: true, value: { of: {}, complete: true } });
		expect(calls.some((c) => c.path.endsWith('/o1/members'))).toBe(false);
	});

	it('stops looking for organizations at a ceiling and says some may be missing', async () => {
		const many = Array.from({ length: 60 }, (_, n) => ({ ...ACME, id: `x${n}`, name: `X${n}` }));
		const answers = Object.fromEntries(many.map((o) => [`GET /api/admin/organizations/${o.id}/members`, { members: [], total: 0 }]));
		const { event: ev, calls } = event({ 'GET /api/admin/organizations': { organizations: many, total: 60 }, ...answers });
		expect(await (await opened(ev)).memberOrganizations).toMatchObject({ value: { complete: false } });
		expect(calls.filter((c) => c.path.startsWith('/api/admin/organizations/')).length).toBe(48);
	});

	it('reads one page of a large organization, and says some may be missing', async () => {
		const page = Array.from({ length: 500 }, (_, n) => ({ id: `x${n}`, email: `x${n}@acme.test` }));
		const { event: ev, calls } = event({ 'GET /api/admin/organizations/o1/members': { members: page, total: 900 } });
		expect(await (await opened(ev)).memberOrganizations).toEqual({ ok: true, value: { of: {}, complete: false } });
		expect(calls.filter((c) => c.path === '/api/admin/organizations/o1/members').map((c) => c.query)).toEqual(['?limit=500&offset=0']);
	});

	it('takes an organization deleted since the list was read as one with no accounts', async () => {
		const gone = { ...ACME, id: 'o2', name: 'Gone' };
		const { event: ev } = event({ 'GET /api/admin/organizations': { organizations: [gone, ACME], total: 2 } });
		expect(await (await opened(ev)).memberOrganizations).toEqual({ ok: true, value: { of: { m1: 'o1' }, complete: true } });
	});

	it('names the organization of an invitation and marks an expired one', async () => {
		const later = { ...INVITATION, id: 'i2', organization_id: null, expires_at: '2999-01-01T00:00:00Z' };
		const { event: ev } = event({ [`GET ${S1}/invitations`]: { data: [INVITATION, later], total: 2 } });
		expect((await opened(ev)).invitations.list.value.rows).toMatchObject([
			{ id: 'i1', organization: 'Acme', expired: true },
			{ id: 'i2', organization: null, expired: false },
		]);
	});

	it('names the reader as the sender of their own invitation when the engine cannot', async () => {
		const unnamed = { ...INVITATION, invited_by_address: '' };
		const { event: ev } = event({ [`GET ${S1}/invitations`]: { data: [unnamed, { ...unnamed, id: 'i2', invited_by: 'u9' }], total: 2 } });
		expect((await opened(ev)).invitations.list.value.rows.map((r) => r.invited_by_address)).toEqual(['admin@example.com', '']);
	});

	it('offers no organization on an engine without them, and says when they did not load', async () => {
		const without = await opened(event({ 'GET /api/admin/organizations': json({ error: 'not found' }, 404) }).event);
		expect(without).toMatchObject({ organizations: [], organizationsFailed: false, memberOrganizations: null });
		const failed = await opened(event({ 'GET /api/admin/organizations': json({ error: 'down' }, 503) }).event);
		expect(failed).toMatchObject({ organizations: [], organizationsFailed: true, memberOrganizations: null });
	});

	it("offers the tenant's own content types, with whether an entry has an owner", async () => {
		expect((await opened(event().event)).openable.value).toEqual([
			{ name: 'article', label: 'Articles', owned: false },
			{ name: 'ticket', label: 'Tickets', owned: true },
		]);
	});

	it('pages each list by itself, and goes back from a page past the end', async () => {
		const { event: ev, calls } = event({}, [], '?site=s1&invitations=1&members=1');
		await load(ev);
		expect(calls.find((c) => c.path === `${S1}/members`)?.query).toBe('?limit=50&offset=0');
		const past = event({ [`GET ${S1}/members`]: { data: [], total: 60 } }, [], '?site=s1&members=9&invitations=1');
		await expect(load(past.event)).rejects.toMatchObject({ status: 307, location: '/admin/site-members?site=s1&members=2&invitations=1' });
	});
});

describe('inviting a person', () => {
	const POST = `POST ${S1}/invitations`;
	const fields: [string, string][] = [['site', 's1'], ['address', ' eve@acme.test '], ['organization', 'o1']];

	it('sends the address and the organization, and none when none was chosen', async () => {
		const sent = event({ [POST]: json(INVITATION, 201) }, fields);
		expect(await actions.invite(sent.event)).toBeUndefined();
		expect(sent.wrote()).toEqual([{ call: POST, body: { address: 'eve@acme.test', organization_id: 'o1' } }]);
		const bare = event({ [POST]: json(INVITATION, 201) }, fields.slice(0, 2));
		await actions.invite(bare.event);
		expect(bare.wrote()[0].body).toEqual({ address: 'eve@acme.test' });
	});

	it('asks for an address before it asks the engine', async () => {
		const { event: ev, wrote } = event({}, [['site', 's1']]);
		expect(await actions.invite(ev)).toMatchObject({ status: 400, data: { action: 'invite', fields: { address: 'Enter an email address.' } } });
		expect(wrote()).toEqual([]);
	});

	it.each([
		['an address staff hold', json({ error: 'Invite another address.', code: 'address_taken' }, 409), 'address', 'Invite another address.'],
		['a member', json({ error: 'Already a member.', code: 'already_member' }, 409), 'address', 'Already a member.'],
		['an address that is none', json({ error: 'Enter an email address.', code: 'field_invalid', field: 'address' }, 422), 'address', 'Enter an email address.'],
		['an unknown organization', json({ error: 'No organization has this id.', code: 'field_invalid', field: 'organization_id' }, 422), 'organization', 'No organization has this id.'],
	])('puts the refusal of %s on its field', async (_what, answer, field, message) => {
		expect(await actions.invite(event({ [POST]: answer }, fields).event)).toMatchObject({ data: { action: 'invite', fields: { [field]: message } } });
	});

	it('returns the ceiling with its count, and the license refusal of an organization', async () => {
		expect(await actions.invite(event({ [POST]: json(CEILING, 402) }, fields).event)).toMatchObject({
			status: 402,
			data: { action: 'invite', refused: { kind: 'cap', limit: 7, current: 7 } },
		});
		expect(await actions.invite(event({ [POST]: json(LOCKED, 402) }, fields).event)).toMatchObject({
			status: 402,
			data: { action: 'invite', refused: { kind: 'feature' }, fields: { organization: 'Choose No organization to invite this person without one.' } },
		});
	});

	it.each([
		['no mail provider', json({ error: 'This engine cannot send mail yet.', code: 'mail_not_configured' }, 409), 'This engine cannot send mail yet.'],
		['too many invitations', json({ error: 'Too many invitations were sent.', code: 'rate_limited' }, 429), 'Too many invitations were sent.'],
		['a deleted site', json({ error: 'x', code: 'entry_not_found' }, 404), 'This site no longer exists.'],
		['an engine without the route', json({ error: 'x' }, 404), 'Site members need a newer version of the builder plugin.'],
		['a mail that did not go out', json({ error: 'smtp 10.0.0.1 refused', code: 'mail_failed' }, 503), 'Could not send the invitation. Try again.'],
		['an outage', json({ error: 'down' }, 503), 'Could not confirm the invitation was sent. Check whether it is in the list, then try again.'],
	])('says what stopped it for %s', async (_what, answer, error) => {
		expect(await actions.invite(event({ [POST]: answer }, fields).event)).toMatchObject({ data: { action: 'invite', error } });
	});

	it('says how long to wait after too many invitations, when the engine says it', async () => {
		const limited = new Response(JSON.stringify({ error: 'Later.', code: 'rate_limited' }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '130' } });
		for (const name of ['invite', 'resend'] as const) {
			expect(await actions[name](event({ [POST]: limited }, fields).event)).toMatchObject({
				status: 429,
				data: { action: name, error: 'Too many invitations were sent. Try again in 3 minutes.' },
			});
		}
	});

	it("links to the site's settings when it has no address to mail a link from", async () => {
		const missing = json({ error: 'This site has no production address.', code: 'site_address_missing' }, 409);
		expect(await actions.invite(event({ [POST]: missing }, fields).event)).toMatchObject({
			data: { error: 'This site has no production address.', siteSettings: 'https://builder.lyeve.com/sites/s1/settings' },
		});
	});

	it.each([
		['was deleted', json({ error: 'No organization has this id.', code: 'field_invalid', field: 'organization_id' }, 422)],
		['is not in the license', json(LOCKED, 402)],
	])('says what to do with an invitation whose organization %s', async (_what, answer) => {
		expect(await actions.resend(event({ [POST]: answer }, fields).event)).toMatchObject({
			status: 422,
			data: { action: 'resend', error: expect.stringContaining('Revoke the invitation, then invite the person again.') },
		});
	});

	it('sends an invitation again under its own name, so its failure shows above the list', async () => {
		const sent = event({ [POST]: json(INVITATION, 201) }, fields);
		expect(await actions.resend(sent.event)).toBeUndefined();
		expect(sent.wrote()[0].body).toEqual({ address: 'eve@acme.test', organization_id: 'o1' });
		const taken = json({ error: 'Invite another address.', code: 'address_taken' }, 409);
		expect(await actions.resend(event({ [POST]: taken }, fields).event)).toMatchObject({ data: { action: 'resend', error: 'Invite another address.' } });
		const unsent = json({ error: 'x', code: 'mail_failed' }, 503);
		expect(await actions.resend(event({ [POST]: unsent }, fields).event)).toMatchObject({
			data: { error: 'Could not send the invitation again, and its earlier link no longer works. Invite the person again.' },
		});
	});
});

describe('the writes that ask first', () => {
	const yes: [string, string] = ['confirmed', 'yes'];
	const STATE = `PUT ${S1}/members/m1/state`;
	const REVOKE = `DELETE ${S1}/invitations/i1`;

	it.each([
		['revoke', [['site', 's1'], ['id', 'i1']], { [REVOKE]: json(null, 204) }, { call: REVOKE, body: undefined }],
		['disable', [['site', 's1'], ['member', 'm1']], { [STATE]: { disabled: true } }, { call: STATE, body: { disabled: true } }],
		['signUp', [['site', 's1'], ['sign_up', 'on']], { [`PUT ${S1}/member-settings`]: {} }, { call: `PUT ${S1}/member-settings`, body: { sign_up: true } }],
	] as [string, [string, string][], Record<string, unknown>, unknown][])('%s runs only once the reader agreed', async (name, fields, routes, write) => {
		const asks = event(routes, fields);
		expect(await actions[name](asks.event)).toMatchObject({ unconfirmed: { question: expect.any(String), detail: expect.any(String) } });
		expect(asks.wrote()).toEqual([]);
		const agreed = event(routes, [...fields, yes]);
		expect(await actions[name](agreed.event)).toBeUndefined();
		expect(agreed.wrote()).toEqual([write]);
	});

	it('turns sign-up off and enables a member without a question', async () => {
		const off = event({ [`PUT ${S1}/member-settings`]: {} }, [['site', 's1']]);
		expect(await actions.signUp(off.event)).toBeUndefined();
		expect(off.wrote()[0].body).toEqual({ sign_up: false });
		const on = event({ [STATE]: {} }, [['site', 's1'], ['member', 'm1']]);
		expect(await actions.enable(on.event)).toBeUndefined();
		expect(on.wrote()[0].body).toEqual({ disabled: false });
	});

	it.each([
		['the ceiling', json(CEILING, 402), { status: 402, data: { refused: { kind: 'cap', limit: 7, current: 7 } } }],
		['an account being erased', json({ error: 'This data is being erased.', code: 'member_erasing' }, 409), { data: { error: 'This data is being erased.' } }],
		['a member who is gone', json({ error: 'x', code: 'member_not_found' }, 404), { status: 404, data: { error: 'This person is no longer a member of this site.' } }],
		['an outage', json({ error: 'down' }, 503), { status: 503, data: { error: 'Could not confirm the member was enabled. Check the list, then try again.' } }],
	])('says why a member was not enabled at %s', async (_what, answer, said) => {
		expect(await actions.enable(event({ [STATE]: answer }, [['site', 's1'], ['member', 'm1']]).event)).toMatchObject(said);
	});

	it('says when an invitation was already used or revoked', async () => {
		const { event: ev } = event({ [REVOKE]: json({ error: 'x', code: 'invitation_not_found' }, 404) }, [['site', 's1'], ['id', 'i1'], yes]);
		expect(await actions.revoke(ev)).toMatchObject({ status: 404, data: { action: 'revoke', error: 'This invitation no longer exists.' } });
	});
});

describe('the content types open to members', () => {
	const PUT = `PUT ${S1}/member-types`;

	it('saves the whole list, an empty one included', async () => {
		const two = event({ [PUT]: {} }, [['site', 's1'], ['types', 'ticket'], ['types', 'article']]);
		expect(await actions.types(two.event)).toBeUndefined();
		expect(two.wrote()).toEqual([{ call: PUT, body: { types: ['ticket', 'article'] } }]);
		const none = event({ [PUT]: {} }, [['site', 's1']]);
		await actions.types(none.event);
		expect(none.wrote()[0].body).toEqual({ types: [] });
	});

	it('puts a refused type on the field', async () => {
		const refusal = json({ error: 'No such content type.', code: 'settings_invalid', field: 'types' }, 422);
		expect(await actions.types(event({ [PUT]: refusal }, [['site', 's1'], ['types', 'gone']]).event)).toMatchObject({
			data: { action: 'types', fields: { types: 'No such content type.' } },
		});
	});

	it('refuses every write to a role the engine refuses', async () => {
		for (const name of ['invite', 'resend', 'enable', 'types', 'disable', 'revoke', 'signUp'] as const) {
			const { event: ev, wrote } = event({ 'GET /api/admin/auth/me': { ...ADMIN, roles: ['editor'] } }, [['site', 's1'], ['address', 'a@b.co'], ['sign_up', 'on'], ['confirmed', 'yes']]);
			await expect(actions[name](ev)).rejects.toMatchObject({ status: 403 });
			expect(wrote()).toEqual([]);
		}
	});
});
