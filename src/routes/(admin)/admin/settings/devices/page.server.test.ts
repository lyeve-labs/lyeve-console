import { describe, expect, it, vi } from 'vitest';

vi.mock('#lib/server/authz.ts', async () => {
	const { createClient } = await vi.importActual<typeof import('@lyeve-labs/client')>('@lyeve-labs/client');
	return { authedClient: (event: { fetch: typeof fetch }) => createClient(event.fetch) };
});

import { actions, load } from './+page.server';

function event(body: unknown, search: string) {
	return {
		fetch: vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })),
		url: new URL(`http://admin/admin/settings/devices${search}`),
		request: new Request('http://admin/admin/settings/devices'),
		parent: async () => ({ plugins: { state: 'named', running: ['device-fingerprint'], withheld: [] } }),
	} as never;
}

describe('devices load', () => {
	it('sends a page past the end back to the last page that holds devices', async () => {
		await expect(load(event({ data: [], total_count: 30 }, '?offset=100&limit=25'))).rejects.toMatchObject({
			status: 307,
			location: '/admin/settings/devices?offset=25&limit=25',
		});
	});

	it('stays on the first page when there is no device at all', async () => {
		const out = (await load(event({ data: [], total_count: 0 }, ''))) as { devices: unknown[] };
		expect(out.devices).toEqual([]);
	});

	it('sends the search to the engine and back to the page', async () => {
		const ev = event({ data: [], total_count: 0 }, '?q=edge');
		const out = (await load(ev)) as { q: string };
		const asked = new URL(String((ev as { fetch: { mock: { calls: unknown[][] } } }).fetch.mock.calls[0][0]), 'http://e');
		expect(asked.searchParams.get('q')).toBe('edge');
		expect(out.q).toBe('edge');
	});

	it('cuts a search past 200 characters before sending it', async () => {
		const ev = event({ data: [], total_count: 0 }, `?q=${'a'.repeat(201)}`);
		const out = (await load(ev)) as { q: string };
		expect(String((ev as { fetch: { mock: { calls: unknown[][] } } }).fetch.mock.calls[0][0])).toMatch(/[?&]q=a{200}(&|$)/);
		expect(out.q).toBe('a'.repeat(200));
	});
});

const CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

/** Reads the page from `agent`, over an engine that holds `held` and searches it as the plugin does. */
async function readFrom(agent: string, held: { id: string; label: string; user_agent: string }[], search: string, failFrom = Infinity) {
	const asked: URL[] = [];
	const fetch = vi.fn(async (url: string) => {
		const at = new URL(String(url), 'http://e');
		asked.push(at);
		if (asked.length >= failFrom) return new Response(JSON.stringify({ error: 'down' }), { status: 503 });
		const q = (at.searchParams.get('q') ?? '').toLowerCase();
		const kept = held.filter((d) => `${d.label}\n${d.user_agent}`.toLowerCase().includes(q));
		const from = Number(at.searchParams.get('offset') ?? 0);
		const rows = kept.slice(from, from + Number(at.searchParams.get('limit')));
		return new Response(JSON.stringify({ data: rows, total_count: kept.length }), { status: 200, headers: { 'content-type': 'application/json' } });
	});
	const out = (await load({
		fetch,
		url: new URL(`http://admin/admin/settings/devices${search}`),
		request: new Request('http://admin/admin/settings/devices', { headers: { 'user-agent': agent } }),
		parent: async () => ({ plugins: { state: 'named', running: ['device-fingerprint'], withheld: [] } }),
	} as never)) as { devices: { id: string }[]; thisDevice: { id: string } | null; gate: { state: string } };
	return { out, asked };
}

describe('the device this one looks like', () => {
	const laptop = { id: 'd1', label: 'Work laptop', user_agent: CHROME };
	const phone = { id: 'd2', label: 'Phone', user_agent: 'Mozilla/5.0 (Android 16) Firefox/140.0' };

	it('is found on the list without a second read', async () => {
		const { out, asked } = await readFrom(CHROME, [phone, laptop], '');
		expect(out.thisDevice?.id).toBe('d1');
		expect(asked).toHaveLength(1);
	});

	it('is not looked for again when the whole list lacks it', async () => {
		const { out, asked } = await readFrom(CHROME, [phone], '');
		expect(out.thisDevice).toBeNull();
		expect(asked).toHaveLength(1);
	});

	it('is found while a search hides it', async () => {
		const { out } = await readFrom(CHROME, [phone, laptop], '?q=phone');
		expect(out.devices.map((d) => d.id)).toEqual(['d2']);
		expect(out.thisDevice?.id).toBe('d1');
	});

	it.each(['?limit=1', '?limit=1&offset=1'])('is found on another page of the list at %s', async (search) => {
		const { out } = await readFrom(CHROME, search.includes('offset') ? [laptop, phone] : [phone, laptop], search);
		expect(out.devices.map((d) => d.id)).toEqual(['d2']);
		expect(out.thisDevice?.id).toBe('d1');
	});

	// One browser trusted on two networks is two devices with one user agent.
	it('is the same device whatever the search keeps', async () => {
		const home = { id: 'home', label: 'Home', user_agent: CHROME };
		const office = { id: 'office', label: 'Office', user_agent: CHROME };
		for (const search of ['', '?q=office', '?limit=1&offset=1']) {
			const { out } = await readFrom(CHROME, [home, office], search);
			expect(out.thisDevice?.id, search).toBe('home');
		}
	});

	// The engine refuses a search over 200 characters.
	it('is found by a user agent longer than a search may be', async () => {
		const long = `${CHROME} ${'x'.repeat(200)}`;
		const { out, asked } = await readFrom(long, [phone, laptop, { ...laptop, id: 'd3', user_agent: long }], '?q=phone');
		expect(asked[1].searchParams.get('q')).toHaveLength(200);
		expect(out.thisDevice?.id).toBe('d3');
	});

	it('is unknown, with the list still shown, when that read fails', async () => {
		const { out } = await readFrom(CHROME, [phone, laptop], '?q=phone', 2);
		expect(out.thisDevice).toBeNull();
		expect(out.gate.state).toBe('ok');
		expect(out.devices).toHaveLength(1);
	});
});

type Call = { method: string; path: string; body: unknown };
type Failure = { status: number; data: { error: string } };

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/** An action event against a fake engine that records each request and answers it with `reply`. */
function write(fields: Record<string, string>, reply: Response = json({})) {
	const calls: Call[] = [];
	const fetch = vi.fn(async (url: string, init?: RequestInit) => {
		calls.push({ method: init?.method ?? 'GET', path: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined });
		return reply.clone();
	});
	const form = new FormData();
	form.set('confirmed', 'yes');
	for (const [k, v] of Object.entries(fields)) form.set(k, v);
	const url = new URL('http://admin/admin/settings/devices');
	return { calls, event: { fetch, url, request: new Request(url, { method: 'POST', body: form }) } as never };
}

const OUTAGE = json({ error: 'dial tcp 10.0.0.4:5432: connection refused' }, 503);

// Each reader trusts and forgets their own devices, so neither write checks a role.
describe('device writes', () => {
	it('trusts this device under the name the reader gave it', async () => {
		const { event, calls } = write({ label: ' Work laptop ' });
		expect(await actions.trust(event)).toEqual({ trusted: 'Work laptop' });
		expect(calls).toEqual([{ method: 'POST', path: '/api/admin/devices/trust', body: { label: 'Work laptop' } }]);
	});

	it('asks for a name before it trusts anything', async () => {
		const { event, calls } = write({ label: ' ' });
		expect(((await actions.trust(event)) as Failure).data.error).toBe('Enter a name for this device.');
		expect(calls).toEqual([]);
	});

	it('forgets the named device', async () => {
		const { event, calls } = write({ id: 'd1' });
		expect(await actions.untrust(event)).toEqual({ removed: 'd1' });
		expect(calls).toEqual([{ method: 'POST', path: '/api/admin/devices/d1/untrust', body: {} }]);
	});

	it('names nothing to forget without a request', async () => {
		const { event, calls } = write({});
		expect(((await actions.untrust(event)) as Failure).data.error).toBe('This form is missing its device. Reload the page and try again.');
		expect(calls).toEqual([]);
	});

	it.each(['trust', 'untrust'] as const)('relays the engine refusal on %s', async (name) => {
		const { event } = write({ label: 'Laptop', id: 'd1' }, json({ error: 'device limit reached', code: 'conflict' }, 409));
		const out = (await actions[name](event)) as Failure;
		expect(out.data.error).toBe('device limit reached');
	});

	it.each([
		['trust', 'Check whether your change was saved, then try again.'],
		['untrust', 'Check whether your change was saved, then try again.'],
	] as const)('keeps outage detail off the page on %s', async (name, sentence) => {
		const { event } = write({ label: 'Laptop', id: 'd1' }, OUTAGE);
		expect(((await actions[name](event)) as Failure).data.error).toBe(sentence);
	});
});
