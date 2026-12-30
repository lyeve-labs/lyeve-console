// @vitest-environment jsdom
import { render, cleanup, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/forms', () => ({ enhance: () => ({ destroy: () => {} }) }));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

import CachePage from './+page.svelte';

afterEach(cleanup);

function said(c: HTMLElement): string {
	return (c.textContent ?? '').replace(/\s+/g, ' ');
}

const props = (over: Record<string, unknown> = {}, form: unknown = null) => ({
	data: {
		superAdmin: false,
		stats: null,
		providers: [{ name: 'memory-0', kind: 'inmemory', priority: 0, active: true }],
		providersRead: true,
		providersLicensed: false,
		inactive: [],
		gate: { state: 'ok' },
		...over,
	} as never,
	form: form as never,
});

describe('providers', () => {
	it('says an install without the license runs one provider and lists each one left out with its reason', () => {
		const { container } = render(CachePage, {
			props: props({ inactive: [{ name: 'redis-1', kind: 'redis', priority: 1, reason: 'provider_limit' }] }),
		});
		expect(screen.getByTestId('provider-tier').textContent).toContain('Your license allows one provider: the highest-priority one that starts.');
		expect(said(container)).toContain('redis-1');
		expect(said(container)).toContain('Not running. Your license allows one provider.');
	});

	it('says every provider runs with failover when the install is licensed for it', () => {
		render(CachePage, { props: props({ providersLicensed: true }) });
		expect(screen.getByTestId('provider-tier').textContent).toContain('with failover');
	});

	it('says the circuit breaker is off by default and names the providers that can have one', () => {
		render(CachePage, { props: props({ providersLicensed: true }) });
		const text = (screen.getByTestId('provider-tier').textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toContain('Redis, Valkey and KeyDB providers can also have a circuit breaker, which is off by default.');
		expect(text).not.toContain('circuit breaker on each');
	});

	it('calls a provider healthy only when a circuit breaker watches it', () => {
		const row = (name: string, kind: string, circuit_enabled?: boolean) => ({ name, kind, priority: 0, active: true, circuit_state: 'closed', circuit_enabled });
		render(CachePage, {
			props: props({ providersLicensed: true, providers: [row('memory-0', 'inmemory', false), row('redis-1', 'redis', false), row('redis-2', 'redis', true), row('redis-3', 'redis')] }),
		});
		const circuit = (name: string) => screen.getByText(name).closest('tr')?.querySelectorAll('td')[1].textContent?.trim();
		expect(circuit('memory-0')).toBe('No circuit breaker');
		expect(circuit('redis-1')).toBe('Circuit breaker off');
		expect(circuit('redis-2')).toBe('Healthy');
		// An older engine does not say whether the breaker is on.
		expect(circuit('redis-3')).toBe('Not reported');
	});

	it('names the license for a networked provider it does not include', () => {
		const { container } = render(CachePage, {
			props: props({ inactive: [{ name: 'redis-0', kind: 'redis', priority: 0, reason: 'networked_unavailable' }] }),
		});
		expect(said(container)).toContain('Not running. Your license does not include networked cache providers.');
	});

	it('says a refused providers read with its gate', () => {
		const { container } = render(CachePage, {
			props: props({ providers: [], providersRead: false, providersGate: { state: 'forbidden' } }),
		});
		expect(said(container)).toContain('Your role cannot open the providers');
		expect(said(container)).not.toContain('No providers configured');
	});
});

describe('the gate', () => {
	it('says the plugin is absent rather than showing an empty page', () => {
		const { container } = render(CachePage, { props: props({ gate: { state: 'absent' }, providers: [], providersRead: false }) });
		expect(said(container)).toContain('The cache is not included in this build.');
		expect(said(container)).not.toContain('No providers configured');
	});
});

// A sentence in the value slot sat in the large figure's type and pushed the
// row out of line, so an empty rate is a dash with the reason under it.
describe('the hit rate before any lookup', () => {
	it('is a dash with the sentence under it', () => {
		const { container } = render(CachePage, {
			props: props({ stats: { hits: 0, misses: 0, entries: 0, evictions: 0 } }),
		});
		const label = [...container.querySelectorAll('p')].find((p) => p.textContent?.trim() === 'Hit rate') as HTMLElement;
		const value = label.nextElementSibling as HTMLElement;
		expect(value.textContent?.trim()).toBe('-');
		expect(value.nextElementSibling?.textContent?.trim()).toBe('No requests yet');
	});

	it('shows the rate once there is one', () => {
		const { container } = render(CachePage, {
			props: props({ stats: { hits: 3, misses: 1, entries: 2, evictions: 0 } }),
		});
		const label = [...container.querySelectorAll('p')].find((p) => p.textContent?.trim() === 'Hit rate') as HTMLElement;
		expect(label.nextElementSibling?.textContent?.trim()).toBe('75%');
	});
});

describe('a provider its circuit breaker switched off', () => {
	const provider = (name: string, circuit_state: string) => ({ name, kind: 'redis', priority: 0, active: true, connected: true, circuit_enabled: true, circuit_state });
	const alert = (...states: string[]) => {
		const { container } = render(CachePage, { props: props({ providers: states.map((state, i) => provider(`redis-${i}`, state)) }) });
		return (container.querySelector('[role="alert"]')?.textContent ?? '').replace(/\s+/g, ' ').trim();
	};

	it('says nothing is cached while no provider is left', () => {
		expect(alert('open')).toBe('1 provider is switched off by its circuit breaker. No other provider is running, so nothing is cached until one recovers.');
	});

	it('says the same when every provider is switched off', () => {
		expect(alert('open', 'open')).toBe('2 providers are switched off by their circuit breakers. No other provider is running, so nothing is cached until one recovers.');
	});

	it('says the cache runs on another provider only while one does', () => {
		expect(alert('open', 'closed')).toBe('1 provider is switched off by its circuit breaker. The cache is running on another provider.');
		cleanup();
		expect(alert('open', 'open', 'closed')).toBe('2 providers are switched off by their circuit breakers. The cache is running on another provider.');
	});

	it('does not count a provider that is turned off', () => {
		const { container } = render(CachePage, { props: props({ providers: [provider('redis-0', 'open'), { ...provider('redis-1', 'closed'), active: false }] }) });
		expect(said(container)).not.toContain('running on another provider');
	});

	it('does not count a provider that cannot be reached and has no breaker to say so', () => {
		const down = { ...provider('redis-1', 'closed'), circuit_enabled: false, connected: false };
		const { container } = render(CachePage, { props: props({ providers: [provider('redis-0', 'open'), down] }) });
		expect(said(container)).toContain('1 provider is switched off by its circuit breaker.');
		expect(said(container)).not.toContain('running on another provider');
	});

	it('promises nothing while the only other provider is still being tested', () => {
		expect(alert('open', 'half-open')).toBe('1 provider is switched off by its circuit breaker.');
	});
});
