// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';

import RateLimitTabs from './RateLimitTabs.svelte';

afterEach(cleanup);

const labels = (container: HTMLElement) => [...container.querySelectorAll('a[data-tab]')].map((t) => t.textContent?.trim());

/*
 * An admin opens the limits and the live counters too, so the strip names all
 * four pages whoever reads it, and the page on screen is always one of them.
 */
describe('RateLimitTabs', () => {
	it.each(['limits', 'live', 'tenant', 'refusals'] as const)('names all four pages on %s', (active) => {
		const { container } = render(RateLimitTabs, { props: { active } });
		expect(labels(container)).toEqual(['Limits', 'Right now', 'Tenant controls', 'Refusal history']);
		expect(container.querySelector('[aria-current="page"]')).not.toBeNull();
	});

	it('marks the page that is on screen', () => {
		const { getByRole } = render(RateLimitTabs, { props: { active: 'refusals' } });
		expect(getByRole('navigation', { name: 'Rate limits' })).toBeTruthy();
		expect(getByRole('link', { name: 'Refusal history' }).getAttribute('aria-current')).toBe('page');
		expect(getByRole('link', { name: 'Limits' }).getAttribute('aria-current')).toBeNull();
	});

	it.each([
		['Limits', '/admin/settings/rate-limits'],
		['Right now', '/admin/settings/rate-limits/live'],
		['Tenant controls', '/admin/settings/rate-limits/tenant'],
		['Refusal history', '/admin/settings/rate-limits/tenant/refusals'],
	])('links to %s rather than swapping a panel', (name, href) => {
		const active = name === 'Limits' ? 'live' : 'limits';
		const { getByRole } = render(RateLimitTabs, { props: { active } });
		expect(getByRole('link', { name }).getAttribute('href')).toBe(href);
	});
});
