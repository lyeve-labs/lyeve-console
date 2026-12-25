// @vitest-environment jsdom
import { render, cleanup } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { createRawSnippet } from 'svelte';
import { Badge } from '@lyeve-labs/ui-kit';

import AnalyticsPage from './+page.svelte';
import { outlineSkips } from '#lib/test-outline.ts';

afterEach(cleanup);

function said(c: HTMLElement): string {
	return (c.textContent ?? '').replace(/\s+/g, ' ');
}

const summary = {
	from: '',
	to: '',
	total_requests: 1913,
	total_2xx: 1900,
	total_4xx: 13,
	total_5xx: 0,
	error_rate: 0.0068,
	avg_latency_p50_ms: 1,
	avg_latency_p95_ms: 4,
	avg_latency_p99_ms: 9,
	max_latency_p99_ms: 20,
	avg_request_size_bytes: 0,
	max_request_size_bytes: 0,
	unique_endpoints: 2,
	unique_tenants: 1,
	unique_methods: 4,
	unique_user_agents: 1,
};

function method(key: string, request_count: number) {
	return {
		key,
		request_count,
		error_rate: 0,
		avg_latency_p95_ms: 1,
		max_latency_p99_ms: 1,
		request_size_avg_bytes: 0,
	};
}

const ok = <T,>(value: T) => ({ ok: true as const, value });

const props = (over: Record<string, unknown> = {}) => ({
	data: {
		summary: ok(summary),
		endpoints: ok({ items: [], total: 0 }),
		methods: ok({ items: [method('GET', 1731), method('POST', 171), method('PUT', 10), method('PATCH', 1)], total: 4 }),
		agents: ok({ items: [], total: 0 }),
		anomalies: ok({ anomalies: [], window_hours: 0, z_threshold: 0 }),
		...over,
	} as never,
});

/** Every heading level in document order, so a test can say none is skipped. */
function levels(root: HTMLElement): number[] {
	return [...root.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((h) => Number(h.tagName.slice(1)));
}

function skips(list: number[]): boolean {
	return list.some((level, i) => level > (i === 0 ? 1 : list[i - 1]) + 1);
}

describe('headings', () => {
	it('puts each section under the title at level 2, with no level skipped', () => {
		const { container } = render(AnalyticsPage, { props: props() });
		const list = levels(container);
		expect(list).toContain(2);
		expect(skips(list)).toBe(false);
	});

	it('steps its headings down one level at a time while the feature is not enabled', () => {
		const { container } = render(AnalyticsPage, { props: props({ summary: { ok: false, gate: { state: 'locked', upgradeUrl: '' } } }) });
		expect(container.querySelector('[data-testid="not-enabled"]')).toBeTruthy();
		expect(outlineSkips(container)).toEqual([]);
	});
});

describe('what the page counts', () => {
	// The plugin records every request to both APIs, the console's own
	// included, so the page cannot claim to cover the public one alone.
	it('says it counts both APIs', () => {
		const { container } = render(AnalyticsPage, { props: props() });
		const text = said(container);
		expect(text).toContain('for the Content API and the Admin API');
		expect(text).not.toContain('public API');
	});
});

describe('endpoints', () => {
	it('stops an average request size at MB', () => {
		const endpoint = { ...method('/api/v1/content', 3), request_size_avg_bytes: 2 * 1024 ** 3 };
		const { container } = render(AnalyticsPage, { props: props({ endpoints: ok({ items: [endpoint], total: 1 }) }) });
		expect(said(container)).toContain('2048.0 MB');
	});
});

describe('HTTP methods', () => {
	function shares(container: HTMLElement): Record<string, string> {
		const out: Record<string, string> = {};
		for (const bar of container.querySelectorAll('[role="progressbar"]')) {
			const label = bar.getAttribute('aria-label') ?? '';
			const row = bar.parentElement;
			const pct = row?.querySelector('.tabular-nums')?.textContent?.trim() ?? '';
			out[label.split(' ')[0] ?? label] = pct;
		}
		return out;
	}

	// A share of every request, so the busiest method does not read 100%.
	it('states each method as a share of all requests', () => {
		const { container } = render(AnalyticsPage, { props: props() });
		const got = shares(container);
		expect(got.GET).toBe('90%');
		expect(got.POST).toBe('9%');
		expect(got.PUT).toBe('1%');
		expect(got.PATCH).toBe('0%');
	});
});

describe('a read that failed', () => {
	const failed = (message: string) => ({ ok: false, gate: { state: 'error', message } });

	// Drawn as zeros, a failed summary read looked like an instance nobody
	// called, and a failed anomaly read looked like a healthy one.
	it('says the summary could not be read instead of drawing zeros', () => {
		const { container } = render(AnalyticsPage, {
			props: props({ summary: failed('Could not load the request summary.') }),
		});
		const text = said(container);
		expect(text).toContain('Could not load the request summary.');
		expect(text).not.toContain('Total requests');
	});

	it('does not report no anomalies when the anomaly read failed', () => {
		const { container } = render(AnalyticsPage, {
			props: props({ anomalies: failed('Could not load anomalies.') }),
		});
		const text = said(container);
		expect(text).toContain('Could not load anomalies.');
		expect(text).not.toContain('No anomalies detected');
	});

	it('names an outage as an outage', () => {
		const { container } = render(AnalyticsPage, {
			props: props({ endpoints: { ok: false, gate: { state: 'unavailable' } } }),
		});
		const text = said(container);
		expect(text).toContain('is unavailable');
		expect(text).not.toContain('No endpoint data yet');
	});

	it('says once that the plugin is missing', () => {
		const absent = { ok: false, gate: { state: 'absent' } };
		const { container } = render(AnalyticsPage, {
			props: props({ summary: absent, endpoints: absent, methods: absent, agents: absent, anomalies: absent }),
		});
		const text = said(container);
		expect(text.split('not included in this build').length - 1).toBe(1);
	});
});

describe('response mix', () => {
	it('moves each segment to its new share on the progress rung', () => {
		const { container } = render(AnalyticsPage, { props: props() });
		const bar = container.querySelector('[role="img"][aria-label*="successful"]') as HTMLElement;
		const segments = [...bar.children];
		expect(segments).toHaveLength(3);
		for (const segment of segments) {
			expect(segment.classList).toContain('transition-[width]');
			expect(segment.classList).toContain('duration-progress');
		}
	});
});

describe('server error tile', () => {
	function serverErrorValue(container: HTMLElement): HTMLElement {
		const label = [...container.querySelectorAll('p')].find((p) => p.textContent === 'Server errors');
		return label?.nextElementSibling as HTMLElement;
	}

	it('colors the rate by the band the reader must act on', () => {
		const at = (total_5xx: number) => {
			const { container } = render(AnalyticsPage, { props: props({ summary: ok({ ...summary, total_5xx }) }) });
			const value = serverErrorValue(container);
			cleanup();
			return value.className;
		};
		expect(at(0)).toContain('text-fg');
		expect(at(2)).toContain('text-warn');
		expect(at(40)).toContain('text-danger');
	});

	// The tone and the words follow the figure the tile shows, so a reader
	// never sees "0.1%" called within threshold or "1.0%" called elevated.
	it('reads the band at the precision the figure is shown', () => {
		const at = (total_5xx: number) => {
			const { container } = render(AnalyticsPage, {
				props: props({ summary: ok({ ...summary, total_requests: 100_000, total_5xx }) }),
			});
			const value = serverErrorValue(container);
			const tone = ['text-danger', 'text-warn', 'text-fg'].find((c) => value.classList.contains(c));
			const read = { shown: value.textContent?.trim(), tile: value.parentElement?.textContent ?? '', tone };
			cleanup();
			return read;
		};
		const expectRead = (total_5xx: number, shown: string, words: string, tone: string) => {
			const read = at(total_5xx);
			expect(read.shown).toBe(shown);
			expect(read.tile).toContain(words);
			expect(read.tone).toBe(tone);
		};
		expectRead(49, '0.0%', 'within threshold', 'text-fg');
		expectRead(94, '0.1%', 'elevated', 'text-warn');
		expectRead(100, '0.1%', 'elevated', 'text-warn');
		expectRead(940, '0.9%', 'elevated', 'text-warn');
		expectRead(960, '1.0%', 'critical', 'text-danger');
		expectRead(1000, '1.0%', 'critical', 'text-danger');
	});
});

// A badge tones from the percent it shows, as the server error tile does, so
// 0.96% shown as "1.0%" never reads as success.
describe('per-endpoint error badges', () => {
	const toneClass = (tone: 'success' | 'warn' | 'danger') => {
		const { container } = render(Badge, { props: { tone, children: createRawSnippet(() => ({ render: () => '<span>x</span>' })) } });
		const cls = (container.firstElementChild as HTMLElement).className;
		cleanup();
		return cls;
	};

	const badgeFor = (error_rate: number) => {
		const items = [{ ...method('GET /api/v1/content/posts', 1000), error_rate }];
		const { container } = render(AnalyticsPage, { props: props({ endpoints: ok({ items, total: 1 }) }) });
		const row = [...container.querySelectorAll('tbody tr')].find((r) => r.textContent?.includes('GET /api/v1/content/posts'));
		const cell = [...(row?.querySelectorAll('td') ?? [])].find((td) => /%$/.test(td.textContent?.trim() ?? ''));
		const badge = cell?.firstElementChild as HTMLElement;
		const read = { shown: badge.textContent?.trim(), cls: badge.className };
		cleanup();
		return read;
	};

	it('reads the band at the precision the figure is shown', () => {
		const tones = { success: toneClass('success'), warn: toneClass('warn'), danger: toneClass('danger') };
		expect(badgeFor(0.0094)).toEqual({ shown: '0.9%', cls: tones.success });
		expect(badgeFor(0.0096)).toEqual({ shown: '1.0%', cls: tones.warn });
		expect(badgeFor(0.0494)).toEqual({ shown: '4.9%', cls: tones.warn });
		expect(badgeFor(0.0496)).toEqual({ shown: '5.0%', cls: tones.danger });
	});
});
