import { describe, expect, it, vi } from 'vitest';
import type { HttpClient } from '@lyeve-labs/client';
import {
	dashboardDays,
	dashboardPeriodLabel,
	getAiDashboard,
	getCapabilities,
	listProviders,
	retentionDays,
	listTranscripts,
	providerKindLabel,
	savePromptVersion,
	transcriptExportPath,
	transcriptTotals,
} from './ai';
import { fixtureProvider, fixtureTranscript } from '#lib/components/ai/test-support/fixtures.ts';

function client(answer: unknown) {
	const get = vi.fn(async () => answer);
	const post = vi.fn(async () => answer);
	return { client: { get, post, put: vi.fn(), patch: vi.fn(), delete: vi.fn() } as unknown as HttpClient, get, post };
}

describe('ai api paths', () => {
	it('reads an envelope or a bare array as one page', async () => {
		const enveloped = client({ data: [fixtureProvider], total: 7 });
		expect(await listProviders(enveloped.client, { limit: 10, offset: 20 })).toEqual({ rows: [fixtureProvider], total: 7, ceiling: null });
		expect(enveloped.get).toHaveBeenCalledWith('/api/admin/ai/providers?limit=10&offset=20');
		const bare = client([fixtureTranscript]);
		expect(await listTranscripts(bare.client, { kind: 'node', subject_id: '' })).toEqual({ rows: [fixtureTranscript], total: null });
		expect(bare.get).toHaveBeenCalledWith('/api/admin/ai/transcripts?kind=node');
	});

	it('reads the provider ceiling the list states, and none from an older plugin', async () => {
		const url = 'https://shop.example.com/pricing?skus=example-pro';
		const capped = client({ data: [], total_count: 0, limit: 10, offset: 0, provider_limit: 1, upgrade_url: url });
		expect((await listProviders(capped.client)).ceiling).toEqual({ limit: 1, upgradeUrl: url });
		const lifted = client({ data: [], total_count: 0, limit: 10, offset: 0, provider_limit: 0 });
		expect((await listProviders(lifted.client)).ceiling).toEqual({ limit: 0, upgradeUrl: '' });
		const older = client({ data: [], total_count: 0, limit: 10, offset: 0 });
		expect((await listProviders(older.client)).ceiling).toBeNull();
		const odd = client({ data: [], provider_limit: 'one' });
		expect((await listProviders(odd.client)).ceiling).toBeNull();
	});

	it('encodes the id and the model in a path', async () => {
		const c = client({});
		await getCapabilities(c.client, 'a b', 'meta/llama');
		expect(c.get).toHaveBeenCalledWith('/api/admin/ai/providers/a%20b/capabilities?model=meta%2Fllama');
		await savePromptVersion(c.client, 'flow_assistant', 'text');
		expect(c.post).toHaveBeenCalledWith('/api/admin/ai/prompts/flow_assistant', { body: 'text' });
		expect(transcriptExportPath('x/y', 'markdown')).toBe('/api/admin/ai/transcripts/x%2Fy/export?format=markdown');
	});

	it('sums tokens and cost over the messages and survives a bad cost string', () => {
		expect(transcriptTotals(fixtureTranscript.messages)).toEqual({ tokens_in: 120, tokens_out: 80, cost: 0.0011 });
		expect(transcriptTotals([{ ...fixtureTranscript.messages![1], cost_estimate: 'n/a' }])).toMatchObject({ cost: 0 });
		expect(transcriptTotals(undefined)).toEqual({ tokens_in: 0, tokens_out: 0, cost: 0 });
	});

	it('names the four kinds', () => {
		expect(['openai', 'anthropic', 'openai_compatible', 'anthropic_compatible', 'other'].map(providerKindLabel)).toEqual(['OpenAI', 'Anthropic', 'OpenAI-compatible', 'Anthropic-compatible', 'other']);
	});
});

describe('the transcript window', () => {
	it('writes a window of whole days in days', () => {
		expect(retentionDays('720h')).toBe('30 days');
		expect(retentionDays('24h')).toBe('1 day');
		expect(retentionDays('36h')).toBe('36h');
		expect(retentionDays('1h30m0s')).toBe('1h30m0s');
	});
});

describe('the spend period', () => {
	const base = { total_calls: 1, total_cost: '0', avg_latency_ms: 1, enabled_providers: 1, total_providers: 1 };

	it('asks for the calls since the start of the period', async () => {
		const answered = client(base);
		await getAiDashboard(answered.client, 7, new Date('2026-12-19T12:00:00Z'));
		expect(answered.get).toHaveBeenCalledWith('/api/admin/ai/dashboard?from=2026-12-12T12%3A00%3A00.000Z');
	});

	it.each([
		['', 30],
		['?days=7', 7],
		['?days=90', 90],
		['?days=365', 30],
		['?days=abc', 30],
	])('reads %s as %i days', (search, days) => {
		expect(dashboardDays(new URL(`http://localhost/admin/ai/providers${search}`))).toBe(days);
	});

	it('names the period the answer covers, and all time when it names none', () => {
		expect(dashboardPeriodLabel({ ...base, from: '2026-11-19T12:00:00.5Z', to: '2026-12-19T12:00:00Z' })).toBe('Last 30 days');
		expect(dashboardPeriodLabel({ ...base, from: '2026-12-18T12:00:00Z', to: '2026-12-19T12:00:00Z' })).toBe('Last day');
		expect(dashboardPeriodLabel(base)).toBe('All time');
	});
});
