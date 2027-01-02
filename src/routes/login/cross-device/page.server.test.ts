import { beforeEach, describe, expect, it, vi } from 'vitest';
import { actions, load } from './+page.server';
import { resetRateLimitStore } from '#lib/server/rate-limit.ts';
import { BUSY, outageFor } from '#lib/outage.ts';

const PAIRING = '9b0f6c1e-7a52-4a0c-8d55-1f1f7b6a2c33';
const LOGIN = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const DETAILS = {
	started_on: 'console.example.com',
	network: '203.0.113.0/24',
	started_at: '2026-12-28T07:00:00Z',
	expires_at: '2026-12-28T07:02:00Z',
};
const ENGINE = '/api/admin/auth/webauthn/cross-device';

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const unreached = () => Promise.reject(new TypeError('fetch failed'));

function event(answer: () => Response | Promise<Response>, session: string | null = PAIRING, fields: Record<string, string> = {}) {
	const form = new FormData();
	for (const [k, v] of Object.entries(fields)) form.set(k, v);
	const fetch = vi.fn(async (_url: string, _init?: RequestInit) => answer());
	const url = new URL('https://console.example.com/login/cross-device');
	if (session !== null) url.searchParams.set('session', session);
	return { fetch, url, getClientAddress: () => '127.0.0.1', request: { formData: async () => form } };
}

beforeEach(() => resetRateLimitStore());

describe('opening the address in the code', () => {
	it('reads who started the sign-in and begins nothing', async () => {
		const ev = event(() => json(DETAILS));
		expect(await load(ev as never)).toEqual({ view: { state: 'ready', session: PAIRING, details: DETAILS } });
		expect(ev.fetch).toHaveBeenCalledTimes(1);
		expect(ev.fetch.mock.calls[0][0]).toBe(`${ENGINE}/${PAIRING}/details`);
	});

	it.each([null, '', 'abc', '../users'])('reads %j as an expired code without asking the engine', async (session) => {
		const ev = event(() => json(DETAILS), session);
		expect(await load(ev as never)).toEqual({ view: { state: 'expired' } });
		expect(ev.fetch).not.toHaveBeenCalled();
	});

	it('reads a 404 as an expired code', async () => {
		expect(await load(event(() => json({ error: 'session not found' }, 404)) as never)).toEqual({ view: { state: 'expired' } });
	});

	it.each([
		['is unavailable', () => json({ error: 'db' }, 503), outageFor('this sign-in request did not load')],
		['does not answer', unreached, outageFor('this sign-in request did not load')],
		['refuses for the rate', () => json({}, 429), BUSY.body],
		['fails', () => json({ error: 'driver text' }, 500), 'Could not load this sign-in request.'],
	])('draws a failure and never an expired code when the engine %s', async (_case, answer, error) => {
		expect(await load(event(answer) as never)).toEqual({ view: { state: 'failed', session: PAIRING, error } });
	});
});

describe('asking for a challenge', () => {
	it('sends an empty body and hands the options back', async () => {
		const login = { session_id: LOGIN, options: { publicKey: { challenge: 'AAEC' } } };
		const ev = event(() => json(login));
		expect(await actions.begin(ev as never)).toEqual({ login });
		const [url, init] = ev.fetch.mock.calls[0];
		expect(url).toBe(`${ENGINE}/complete?session_id=${PAIRING}`);
		expect(init).toMatchObject({ method: 'POST', body: undefined });
	});

	it.each([
		['expired', () => json({}, 404), 404, { outcome: 'expired' }],
		['has had too many tries', () => json({}, 429), 429, { error: BUSY.body }],
		['cannot be checked', unreached, 503, { error: outageFor('this sign-in was not approved') }],
		['fails', () => json({ error: 'driver text' }, 500), 500, { error: 'Could not approve this sign-in. Try again.' }],
	])('reports a code that %s', async (_case, answer, status, data) => {
		expect(await actions.begin(event(answer) as never)).toMatchObject({ status, data });
	});
});

describe('sending the signed challenge', () => {
	const signed = { login: LOGIN, assertion: '{"id":"cred"}' };

	it('approves the sign-in', async () => {
		const ev = event(() => json({ status: 'completed' }), PAIRING, signed);
		expect(await actions.finish(ev as never)).toEqual({ outcome: 'approved' });
		const [url, init] = ev.fetch.mock.calls[0];
		expect(url).toBe(`${ENGINE}/complete?session_id=${PAIRING}&login_session_id=${LOGIN}`);
		expect(init).toMatchObject({ method: 'POST', body: '{"id":"cred"}' });
	});

	it.each([
		['a passkey that cannot sign in to that site', () => json({}, 401), 401, { outcome: 'refused' }],
		['a code that expired', () => json({}, 404), 404, { outcome: 'expired' }],
		['a code another passkey used', () => json({}, 409), 409, { outcome: 'expired' }],
		['an assertion that does not match', () => json({}, 422), 422, { error: 'Could not approve this sign-in. Try again.' }],
		['a refusal for the rate', () => json({}, 429), 429, { error: BUSY.body }],
		['a dropped connection', unreached, 503, { error: 'Check whether the other device is signed in, then try again.' }],
	])('reports %s', async (_case, answer, status, data) => {
		expect(await actions.finish(event(answer, PAIRING, signed) as never)).toMatchObject({ status, data });
	});

	it.each([
		['no assertion', { login: LOGIN }],
		['an assertion that is not an object', { login: LOGIN, assertion: '"cred"' }],
		['a login that is not a session id', { login: 'x', assertion: '{}' }],
	])('refuses %s without asking the engine', async (_case, fields) => {
		const ev = event(() => json({}), PAIRING, fields as Record<string, string>);
		expect(await actions.finish(ev as never)).toMatchObject({ status: 400 });
		expect(ev.fetch).not.toHaveBeenCalled();
	});

	it('counts against the sign-in limit', async () => {
		for (let i = 0; i < 10; i++) await actions.finish(event(() => json({}, 422), PAIRING, signed) as never);
		const ev = event(() => json({}), PAIRING, signed);
		expect(await actions.finish(ev as never)).toMatchObject({ status: 429, data: { error: BUSY.body } });
		expect(ev.fetch).not.toHaveBeenCalled();
	});
});
