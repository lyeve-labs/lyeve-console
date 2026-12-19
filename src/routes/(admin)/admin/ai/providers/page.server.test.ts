import { describe, expect, it } from 'vitest';
import { actions, load } from './+page.server';
import { fixtureLocalProvider, fixtureProvider, fixtureSettings } from '#lib/components/ai/test-support/fixtures.ts';
import type { AiProvider } from '#lib/api/ai.ts';
import { actionEvent, formOf, json, loadEvent, refused, sentBody } from '#lib/components/ai/test-support/events.ts';

type Loaded = Exclude<Awaited<ReturnType<typeof load>>, void>;

describe('admin/ai/providers load', () => {
	it('lists the providers and reads the dashboard beside them', async () => {
		const { event, calls } = loadEvent({
			'/api/admin/ai/providers': () => json({ data: [fixtureProvider, fixtureLocalProvider], total: 2 }),
			'/api/admin/ai/dashboard': () => json({ total_calls: 3, total_cost: '0.01', avg_latency_ms: 200, enabled_providers: 1, total_providers: 2 }),
		});
		const out = (await load(event)) as Loaded;
		expect(out.gate).toEqual({ state: 'ok' });
		expect(out.providers.map((p: AiProvider) => p.name)).toEqual(['openai-primary', 'ollama']);
		expect(out.total).toBe(2);
		expect(out.dashboard?.enabled_providers).toBe(1);
		expect(calls[0].url).toContain('/api/admin/ai/providers?limit=51&offset=0');
	});

	it.each([
		['', 30],
		['?days=7', 7],
		['?days=12', 30],
	])('reads the dashboard over the period %s names', async (search, days) => {
		const { event, calls } = loadEvent(
			{
				'/api/admin/ai/providers': () => json({ data: [fixtureProvider], total: 1 }),
				'/api/admin/ai/dashboard': () => json({ total_calls: 3, total_cost: '0.01', avg_latency_ms: 200, enabled_providers: 1, total_providers: 1 }),
			},
			{ path: `/admin/ai/providers${search}` },
		);
		const out = (await load(event)) as Loaded;
		expect(out.days).toBe(days);
		const asked = new URL(calls.find((c) => c.url.includes('/dashboard'))!.url, 'http://localhost');
		const from = Date.parse(asked.searchParams.get('from') ?? '');
		expect(Math.round((Date.now() - from) / 86_400_000)).toBe(days);
	});

	it('stands without the dashboard', async () => {
		const { event } = loadEvent({
			'/api/admin/ai/providers': () => json({ data: [fixtureProvider], total: 1 }),
			'/api/admin/ai/dashboard': () => refused(500, 'boom'),
		});
		const out = (await load(event)) as Loaded;
		expect(out.providers).toHaveLength(1);
		expect(out.dashboard).toBeNull();
	});

	it.each([
		[402, 'locked'],
		[403, 'forbidden'],
		[404, 'off'],
		[503, 'no_provider'],
	])('sorts a %i into the %s state and reads nothing else', async (status, state) => {
		const { event, calls } = loadEvent({ '/api/admin/ai/providers': () => refused(status, status === 503 ? 'no enabled AI provider configured' : 'refused') });
		const out = (await load(event)) as Loaded;
		expect(out.gate.state).toBe(state);
		expect(out.providers).toEqual([]);
		expect(calls.some((c) => c.url.includes('/dashboard'))).toBe(false);
	});

	// An older plugin states no ceiling, and the page then shows none rather
	// than guess one. A create past the plugin's ceiling still draws its refusal.
	it('shows no ceiling when the list states none, whatever the entitlements withhold', async () => {
		const { event } = loadEvent(
			{ '/api/admin/ai/providers': () => json({ data: [fixtureProvider], total: 1 }), '/api/admin/ai/dashboard': () => refused(500, 'boom') },
			{ settings: { ...fixtureSettings, transcript_retention: { value: '720h', source: 'fixed', editable: false } }, withheld: ['example-pro'] },
		);
		const out = (await load(event)) as Loaded;
		expect(out.ceiling).toEqual({ limit: 0, upgradeUrl: '' });
	});

	it.each([
		['a capped tenant', { provider_limit: 2, upgrade_url: 'https://shop.example.com/pricing?skus=example-pro' }, { limit: 2, upgradeUrl: 'https://shop.example.com/pricing?skus=example-pro' }],
		['a lifted ceiling', { provider_limit: 0 }, { limit: 0, upgradeUrl: '' }],
	])('reads the ceiling the list states for %s', async (_name, stated, ceiling) => {
		const { event } = loadEvent(
			{
				'/api/admin/ai/providers': () => json({ data: [fixtureProvider], total: 1, ...stated }),
				'/api/admin/ai/dashboard': () => refused(500, 'boom'),
			},
		);
		const out = (await load(event)) as Loaded;
		expect(out.ceiling).toEqual(ceiling);
	});

	it('keeps the engine banner for a 500 and never its text', async () => {
		const { event } = loadEvent({ '/api/admin/ai/providers': () => refused(500, 'pq: connection refused') });
		const out = (await load(event)) as Loaded;
		expect(out.gate).toEqual({ state: 'error', message: expect.stringContaining('Could not load') });
		expect(JSON.stringify(out.gate)).not.toContain('pq:');
	});
});

describe('admin/ai/providers create', () => {
	it('posts the form as the plugin input and lands on the new row', async () => {
		const { event, calls } = actionEvent(
			{ '/api/admin/ai/providers': () => json({ ...fixtureProvider, id: 'new-id' }, 201) },
			formOf({ name: 'primary', kind: 'openai', api_key: 'sk-1', modalities: ['text', 'embed'], priority: '5', enabled: 'true' })
		);
		await expect(actions.create(event)).rejects.toMatchObject({ status: 303, location: '/admin/ai/providers/new-id' });
		expect(sentBody(calls, '/api/admin/ai/providers')).toMatchObject({ name: 'primary', kind: 'openai', api_key: 'sk-1', modalities: ['text', 'embed'], priority: 5 });
	});

	it('refuses a tenant admin before the engine is asked', async () => {
		const { event, calls } = actionEvent({}, formOf({ name: 'x', kind: 'openai', api_key: 'k', modalities: 'text' }), { roles: ['admin'] });
		await expect(actions.create(event)).rejects.toMatchObject({ status: 403 });
		expect(calls.some((c) => c.url.includes('/api/admin/ai/providers'))).toBe(false);
	});

	it('relays the plugin reason for a refused write', async () => {
		const { event } = actionEvent(
			{ '/api/admin/ai/providers': () => refused(400, 'base_url does not resolve to a public address; allow_private is required for a private one') },
			formOf({ name: 'local', kind: 'openai_compatible', base_url: 'http://10.0.0.5/v1', modalities: 'text' })
		);
		const out = await actions.create(event);
		expect(out).toMatchObject({ status: 400, data: { error: expect.stringContaining('allow_private is required') } });
	});

	it('returns the ceiling with the link the refusal carries', async () => {
		const url = 'https://shop.example.com/pricing?skus=example-pro&utm_campaign=ai.providers';
		const { event } = actionEvent(
			{ '/api/admin/ai/providers': () => json({ error: 'cap_exceeded', cap: 'ai.providers', limit: 1, current: 1, upgrade_url: url }, 402) },
			formOf({ name: 'x', kind: 'openai', api_key: 'k', modalities: 'text' })
		);
		expect(await actions.create(event)).toMatchObject({
			status: 402,
			data: {
				error: expect.stringContaining("You're using 1 of 1 AI providers"),
				refused: { kind: 'cap', cap: 'ai.providers', limit: 1, current: 1, upgradeUrl: url },
			},
		});
	});

	it('names the license on a 402', async () => {
		const { event } = actionEvent(
			{ '/api/admin/ai/providers': () => refused(402, 'payment_required') },
			formOf({ name: 'x', kind: 'openai', api_key: 'k', modalities: 'text' })
		);
		expect(await actions.create(event)).toMatchObject({ status: 400, data: { error: 'Your license does not include AI.' } });
	});
});
