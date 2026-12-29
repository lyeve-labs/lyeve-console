import { describe, expect, it } from 'vitest';
import {
	activeProvider,
	brokenCredentials,
	providerLabel,
	providerState,
	providerTone,
	publiclyReadable,
	targetLabel,
	testMessage,
	testPassed,
	type StorageProvider,
	PROVIDER_FIELDS,
	providerValues,
} from './storage';

function provider(over: Partial<StorageProvider> = {}): StorageProvider {
	return {
		id: 's1',
		tenant_id: 'default',
		provider_type: 's3',
		name: 'Primary',
		region: 'eu-west-1',
		bucket: 'media',
		use_ssl: true,
		path_style: false,
		cost_weight: 1,
		priority: 1,
		enabled: true,
		local_public_unsigned: false,
		created_at: '2026-09-01T00:00:00Z',
		updated_at: '2026-09-01T00:00:00Z',
		...over,
	};
}

describe('which provider receives uploads', () => {
	const pick = (providers: StorageProvider[]) => activeProvider(providers, providers.map((p) => ({ provider_id: p.id, status: 'healthy' as const })));

	// Lowest priority number wins among usable providers, which nobody should
	// have to work out from a column of integers.
	it('picks the lowest priority that can actually take a write', () => {
		const providers = [
			provider({ id: 'a', priority: 5 }),
			provider({ id: 'b', priority: 1 }),
		];
		expect(pick(providers)?.id).toBe('b');
	});

	it('ranks a weighted provider by cost before priority, as the plugin does', () => {
		const providers = [
			provider({ id: 'first', priority: 1, cost_weight: 0.8 }),
			provider({ id: 'cheap', priority: 9, cost_weight: 0.2 }),
			provider({ id: 'unweighted', priority: 0, cost_weight: 0 }),
		];
		expect(pick(providers)?.id).toBe('cheap');
		expect(pick([provider({ id: 'a', priority: 4, cost_weight: 0 }), provider({ id: 'b', priority: 2, cost_weight: 0 })])?.id).toBe('b');
	});

	it('skips a provider whose credentials will not decrypt', () => {
		const providers = [
			provider({ id: 'broken', priority: 1, credentials_unavailable: true }),
			provider({ id: 'good', priority: 5 }),
		];
		expect(pick(providers)?.id).toBe('good');
	});

	it('skips a disabled provider, and reports none when nothing can take a write', () => {
		expect(pick([provider({ enabled: false })])).toBeNull();
		expect(pick([])).toBeNull();
	});

	// The list arrives oldest first, and the engine breaks a tie by id.
	it('gives a tie on priority or on cost to the lower id', () => {
		const tied = (cost_weight: number) => [provider({ id: 'b', priority: 0, cost_weight }), provider({ id: 'a', priority: 0, cost_weight })];
		expect(pick(tied(0))?.id).toBe('a');
		expect(pick(tied(2))?.id).toBe('a');
	});

	it('passes over a provider that is failing or not loaded', () => {
		const providers = [provider({ id: 'down', priority: 0 }), provider({ id: 'absent', priority: 1 }), provider({ id: 'up', priority: 2 })];
		const health = [{ provider_id: 'down', status: 'unhealthy' as const }, { provider_id: 'up', status: 'degraded' as const }];
		expect(activeProvider(providers, health)?.id).toBe('up');
		expect(activeProvider(providers.slice(0, 2), health)).toBeNull();
	});

	describe('for a tenant pinned to a region', () => {
		const pinned = (providers: StorageProvider[], region: string) =>
			activeProvider(providers, providers.map((p) => ({ provider_id: p.id, status: 'healthy' as const })), region)?.id;

		it('passes over a better provider in another region', () => {
			const providers = [provider({ id: 'us', priority: 0, region: 'us-east-1' }), provider({ id: 'eu', priority: 9, region: 'eu-west-1' })];
			expect(pinned(providers, 'eu-west-1')).toBe('eu');
			expect(pinned(providers, '')).toBe('us');
		});

		it('chooses by cost before priority inside the region, as the engine does', () => {
			const providers = [
				provider({ id: 'us', priority: 5, region: 'us-east-1', cost_weight: 0.5 }),
				provider({ id: 'first', priority: 0, region: 'eu-west-1', cost_weight: 0 }),
				provider({ id: 'cheap', priority: 9, region: 'eu-west-1', cost_weight: 1 }),
			];
			expect(pinned(providers, 'eu-west-1')).toBe('cheap');
		});

		it('names none when no provider is set to the region', () => {
			const providers = [provider({ id: 'us', region: 'us-east-1' }), provider({ id: 'none', region: undefined })];
			expect(pinned(providers, 'eu-west-1')).toBeUndefined();
		});

		it('names none while the only provider in the region is failing', () => {
			const providers = [provider({ id: 'us', region: 'us-east-1' }), provider({ id: 'eu', region: 'eu-west-1' })];
			const health = [{ provider_id: 'us', status: 'healthy' as const }, { provider_id: 'eu', status: 'unhealthy' as const }];
			expect(activeProvider(providers, health, 'eu-west-1')).toBeNull();
		});

		it('says on a row that its provider is outside the region, after any fault of its own', () => {
			const up = [{ provider_id: 'us', status: 'healthy' as const }];
			const us = provider({ id: 'us', region: 'us-east-1' });
			expect([providerTone(us, up, 'eu-west-1'), providerState(us, up, 'eu-west-1')]).toEqual(['warn', 'Outside eu-west-1']);
			expect(providerState(us, up, 'us-east-1')).toBe('Ready');
			expect(providerState(us, up)).toBe('Ready');
			expect(providerState(us, [], 'eu-west-1')).toBe('Not loaded');
			expect(providerState({ ...us, local_public_unsigned: true }, up, 'eu-west-1')).toBe('Serving unsigned URLs');
		});
	});

	it('still counts a provider with a failed check or two', () => {
		const providers = [provider({ id: 'shaky', priority: 0 }), provider({ id: 'steady', priority: 9 })];
		const health = [{ provider_id: 'shaky', status: 'degraded' as const }, { provider_id: 'steady', status: 'healthy' as const }];
		expect(activeProvider(providers, health)?.id).toBe('shaky');
	});

	it('prefers a checked provider, and names an unchecked one when it is all there is', () => {
		const providers = [provider({ id: 'new', priority: 0, cost_weight: 0.1 }), provider({ id: 'old', priority: 9, cost_weight: 0 })];
		const health = [{ provider_id: 'new', status: 'unknown' as const }, { provider_id: 'old', status: 'healthy' as const }];
		expect(activeProvider(providers, health)?.id).toBe('old');
		expect(activeProvider(providers.slice(0, 1), health)?.id).toBe('new');
	});
});

describe('providers that look fine and are not', () => {
	// A row whose secrets will not decrypt fails every upload, and the failure
	// surfaces as a media error far from this page.
	it('finds the ones whose credentials will not decrypt', () => {
		const providers = [provider(), provider({ id: 'x', credentials_unavailable: true })];
		expect(brokenCredentials(providers).map((p) => p.id)).toEqual(['x']);
		expect(providerTone(provider({ credentials_unavailable: true }))).toBe('danger');
		expect(providerState(provider({ credentials_unavailable: true }))).toContain('cannot be decrypted');
	});

	// Deliberate with a CDN in front of the directory, a data leak otherwise.
	it('finds the ones serving unsigned URLs', () => {
		const open = provider({ provider_type: 'local', local_public_unsigned: true });
		expect(publiclyReadable([open])).toHaveLength(1);
		expect(providerTone(open)).toBe('warn');
		expect(providerState(open)).toContain('unsigned');
	});

	it('names a provider that is out of use or not loaded', () => {
		const health = [{ provider_id: 'down', status: 'unhealthy' as const }, { provider_id: 'new', status: 'unknown' as const }];
		const state = (over: Partial<StorageProvider>) => [providerTone(provider(over), health), providerState(provider(over), health)];
		expect(state({ id: 'down' })).toEqual(['danger', 'Out of use after failed health checks']);
		expect(state({ id: 'absent' })).toEqual(['danger', 'Not loaded']);
		expect(state({ id: 'new' })).toEqual(['success', 'Ready']);
		expect(state({ id: 'absent', enabled: false })).toEqual(['neutral', 'Disabled']);
	});

	it('does not call a provider ready without a health report', () => {
		const state = (over: Partial<StorageProvider>) => [providerTone(provider(over), null), providerState(provider(over), null)];
		expect(state({})).toEqual(['neutral', 'Health unknown']);
		expect(state({ enabled: false })).toEqual(['neutral', 'Disabled']);
		expect(state({ local_public_unsigned: true })).toEqual(['warn', 'Serving unsigned URLs']);
	});

	// Broken credentials outrank a warning: it cannot serve anything at all.
	it('lets unusable outrank unsigned', () => {
		const both = provider({ local_public_unsigned: true, credentials_unavailable: true });
		expect(providerTone(both)).toBe('danger');
	});
});

describe('the credentials test', () => {
	// The plugin answers 200 either way, with healthy and an error that is
	// empty on a pass.
	it('passes a provider the plugin reports healthy', () => {
		expect(testPassed({ provider_id: 's1', healthy: true, latency_ms: 12.5, error: '' })).toBe(true);
	});

	it('treats anything that is not an explicit healthy as a failure', () => {
		expect(testPassed({ healthy: false, latency_ms: 0, error: 'access denied' })).toBe(false);
		expect(testPassed({ error: '' })).toBe(false);
		expect(testPassed({})).toBe(false);
		expect(testPassed(null)).toBe(false);
	});

	it('relays the reason the plugin gives, and says when it gave none', () => {
		expect(testMessage({ healthy: false, error: 'access denied' })).toBe('access denied');
		expect(testMessage({ healthy: false, error: '' })).toBe('The connection test failed, and the provider gave no reason.');
		expect(testMessage({})).toBe('The connection test failed, and the provider gave no reason.');
	});
});

describe('presentation', () => {
	it('uses the vendor name, and prints an unknown type rather than hiding it', () => {
		expect(providerLabel('s3')).toBe('Amazon S3');
		expect(providerLabel('azure_blob')).toBe('Azure Blob Storage');
		expect(providerLabel('backblaze')).toBe('backblaze');
	});

	it('describes where a provider writes', () => {
		expect(targetLabel(provider())).toBe('media (eu-west-1)');
		expect(targetLabel(provider({ region: '' }))).toBe('media');
		expect(targetLabel(provider({ bucket: '', endpoint: 'http://minio:9000' }))).toBe('http://minio:9000');
		expect(targetLabel(provider({ bucket: '', endpoint: '' }))).toBe('Local directory');
	});
});

describe('providerValues', () => {
	it('carries every field of every provider type, so no bound box starts undefined', () => {
		const v = providerValues();
		for (const list of Object.values(PROVIDER_FIELDS)) for (const f of list) expect(v[f.key]).toBe('');
	});

	it('lays the seed over the blanks', () => {
		expect(providerValues({ bucket: 'b' }).bucket).toBe('b');
	});
});
