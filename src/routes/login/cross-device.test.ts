import { beforeEach, describe, expect, it, vi } from 'vitest';
import { actions, load } from './+page.server';
import { resetRateLimitStore } from '#lib/server/rate-limit.ts';
import { BUSY, outageFor } from '#lib/outage.ts';

const PARENT = '367d5069-0c1d-4a53-9b0e-0d6f3f1f2a10';
const PAIRING = '9b0f6c1e-7a52-4a0c-8d55-1f1f7b6a2c33';
const EXPIRES = '2026-12-28T07:02:00.000Z';
const COOKIE = '__Host-cross_device_login';
const WAITING = { [COOKIE]: `${PARENT}.${Date.parse(EXPIRES)}` };
const COOKIE_ATTRS = { path: '/', httpOnly: true, secure: true, sameSite: 'strict' };
const START = 'POST /api/admin/auth/webauthn/cross-device/start';
const STATUS = `/api/admin/auth/webauthn/cross-device/${PARENT}/status`;

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

type Answer = () => Response | Promise<Response>;

function event(answers: Record<string, Answer>, cookies: Record<string, string> = {}, search = '') {
	const jar = { ...cookies };
	const fetch = vi.fn(async (url: string, _init?: RequestInit) => {
		const path = Object.keys(answers).find((p) => String(url).endsWith(p));
		return path ? answers[path]() : json([]);
	});
	return {
		fetch,
		jar,
		depends: vi.fn(),
		url: new URL(`https://console.example.com/login${search}`),
		getClientAddress: () => '127.0.0.1',
		cookies: {
			get: (name: string) => jar[name],
			set: vi.fn((name: string, value: string, _attrs?: object) => void (jar[name] = value)),
			delete: vi.fn((name: string, _attrs?: object) => void delete jar[name]),
		},
	};
}

function post(fields: Record<string, string>, answers: Record<string, Answer> = {}, cookies: Record<string, string> = {}) {
	const form = new FormData();
	for (const [k, v] of Object.entries(fields)) form.set(k, v);
	const ev = event(answers, cookies);
	return { ev, run: () => actions.default({ ...ev, request: { formData: async () => form } } as never) };
}

const wait = async (ev: ReturnType<typeof event>) =>
	((await load(ev as never)) as { crossDevice: unknown }).crossDevice;

const started = (qrcode_url = `https://console.example.com/login/cross-device?session=${PAIRING}`) => () =>
	json({ session_id: PARENT, qrcode_url, expires_at: EXPIRES });

beforeEach(() => {
	resetRateLimitStore();
	vi.unstubAllEnvs();
});

describe('offering a passkey on another device', () => {
	const listed = { '/sign-in-routes': () => json({ routes: [{ method: 'POST', path: START.slice(5) }] }) };
	const offered = async (answers: Record<string, Answer>) =>
		((await load(event(answers) as never)) as { crossDeviceOffered: boolean }).crossDeviceOffered;

	it('is offered when the engine lists the route', async () => {
		expect(await offered(listed)).toBe(true);
	});

	it('is not offered when the engine does not list the route, or keeps no list', async () => {
		expect(await offered({ '/sign-in-routes': () => json({ routes: [] }) })).toBe(false);
		expect(await offered({ '/sign-in-routes': () => json({}, 404) })).toBe(false);
	});

	it('is not offered or started on a console that asks for an organization', async () => {
		vi.stubEnv('SIGN_IN_ORGANIZATION', 'true');
		expect(await offered(listed)).toBe(false);
		const { ev, run } = post({ cross_device: 'start' }, { '/start': started() });
		expect(await run()).toMatchObject({ status: 400 });
		expect(ev.fetch).not.toHaveBeenCalled();
	});
});

describe('starting the sign-in', () => {
	it('keeps the id in a host-only cookie and gives the page none of it', async () => {
		const { ev, run } = post({ cross_device: 'start' }, { '/start': started() });

		const answer = await run();

		expect(answer).toBeUndefined();
		expect(ev.cookies.set).toHaveBeenCalledWith(COOKIE, expect.stringContaining(PARENT), {
			...COOKIE_ATTRS,
			expires: new Date('2026-12-28T07:03:00.000Z'),
		});
		const [url, init] = ev.fetch.mock.calls[0];
		expect(url).toBe('/api/admin/auth/webauthn/cross-device/start');
		expect(init).toMatchObject({ method: 'POST', body: undefined });
	});

	it('refuses a code that does not open the approval page', async () => {
		const { ev, run } = post(
			{ cross_device: 'start' },
			{ '/start': started(`https://localhost/api/admin/auth/webauthn/cross-device/complete?session_id=${PAIRING}`) }
		);
		expect(await run()).toMatchObject({ status: 400, data: { error: expect.stringContaining('newer version') } });
		expect(ev.cookies.set).not.toHaveBeenCalled();
	});

	it.each([
		['the engine has no console address', () => json({ error: 'cross-device sign-in needs the console address' }, 503), 503, outageFor('you cannot sign in with another device yet')],
		['the engine does not answer', () => Promise.reject(new TypeError('fetch failed')), 503, outageFor('you cannot sign in with another device yet')],
		['the engine refuses for the rate', () => json({ error: 'rate limited' }, 429), 429, BUSY.body],
		['the engine fails', () => json({ error: 'driver text' }, 500), 500, 'Could not start the sign-in on another device. Try again.'],
	])('says so when %s', async (_case, answer, status, error) => {
		const { ev, run } = post({ cross_device: 'start' }, { '/start': answer as Answer });
		expect(await run()).toMatchObject({ status, data: { error } });
		expect(ev.cookies.set).not.toHaveBeenCalled();
	});

	it('counts against the sign-in limit', async () => {
		for (let i = 0; i < 10; i++) await post({ cross_device: 'start' }, { '/start': started() }).run();
		const { ev, run } = post({ cross_device: 'start' }, { '/start': started() });
		expect(await run()).toMatchObject({ status: 429, data: { retryAfterMinutes: 1 } });
		expect(ev.fetch).not.toHaveBeenCalled();
	});

	it('forgets the wait when the reader goes back to the form', async () => {
		const { ev, run } = post({ cross_device: 'stop' }, {}, WAITING);
		expect(await run()).toBeUndefined();
		expect(ev.cookies.delete).toHaveBeenCalledWith(COOKIE, COOKIE_ATTRS);
		expect(ev.fetch).not.toHaveBeenCalled();
	});
});

describe('waiting for the approval', () => {
	it('says how long the code lasts and never carries the id', async () => {
		const ev = event({ [STATUS]: () => json({ status: 'pending' }) }, WAITING);

		const data = await load(ev as never);

		expect(data).toMatchObject({ crossDevice: { state: 'pending', expiresAt: EXPIRES } });
		expect(JSON.stringify(data)).not.toContain(PARENT);
		expect(ev.depends).toHaveBeenCalledWith('app:cross-device');
		// The wait is read every two seconds, so it asks for nothing else.
		expect(ev.fetch).toHaveBeenCalledTimes(1);
		expect(ev.cookies.delete).not.toHaveBeenCalled();
	});

	it('opens the session once approved and goes where a password sign-in goes', async () => {
		const ev = event(
			{ [STATUS]: () => json({ status: 'completed', token: 'tok', user_id: 'u1', email: 'a@b.co' }) },
			{ ...WAITING, '__Host-console_refresh': 'stale' },
			'?next=%2Fadmin%2Fcontent'
		);

		await expect(load(ev as never)).rejects.toMatchObject({ status: 302, location: '/admin/content' });

		expect(ev.jar['__Host-sys_session']).toBe('tok');
		expect(ev.jar[COOKIE]).toBeUndefined();
		// This sign-in answers no refresh token, so an older one must not renew it.
		expect(ev.jar['__Host-console_refresh']).toBeUndefined();
	});

	it.each([
		['expired', () => json({ status: 'expired' })],
		['is unknown to the engine', () => json({ error: 'session not found' }, 404)],
	])('drops the cookie when the code %s', async (_case, answer) => {
		const ev = event({ [STATUS]: answer }, WAITING);
		expect(await wait(ev)).toEqual({ state: 'expired' });
		expect(ev.jar[COOKIE]).toBeUndefined();
	});

	it('reports an account that cannot sign in on this host', async () => {
		const ev = event({ [STATUS]: () => json({ error: 'authentication failed' }, 401) }, WAITING);
		expect(await wait(ev)).toEqual({ state: 'refused' });
		expect(ev.jar[COOKIE]).toBeUndefined();
		expect(ev.jar['__Host-sys_session']).toBeUndefined();
	});

	it.each([
		['is unavailable', () => json({ error: 'db' }, 503), outageFor('this sign-in was not checked')],
		['does not answer', () => Promise.reject(new TypeError('fetch failed')), outageFor('this sign-in was not checked')],
		['refuses for the rate', () => json({}, 429), BUSY.body],
		['fails', () => json({ error: 'driver text' }, 500), 'Could not check this sign-in.'],
	])('keeps waiting and draws a failure when the engine %s', async (_case, answer, error) => {
		const ev = event({ [STATUS]: answer as Answer }, WAITING);
		expect(await wait(ev)).toEqual({ state: 'failed', error });
		expect(ev.jar[COOKIE]).toBeDefined();
	});

	it('puts nothing but a session id in the engine address', async () => {
		const ev = event({}, { [COOKIE]: `../users.${Date.parse(EXPIRES)}` });
		expect(await wait(ev)).toBeNull();
		expect(ev.fetch.mock.calls.some(([url]) => String(url).includes('cross-device'))).toBe(false);
	});

	// Another host under the same domain can set the plain name, with an id
	// from a sign-in of its own that this browser would then approve.
	it('never reads the status of a sign-in planted under the plain name', async () => {
		const ev = event({ [STATUS]: () => json({ status: 'pending' }) }, { cross_device_login: WAITING[COOKIE] });
		expect(await wait(ev)).toBeNull();
		expect(ev.fetch.mock.calls.some(([url]) => String(url).includes('cross-device/'))).toBe(false);
	});
});
