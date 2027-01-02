// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';

import ObservabilityTabs from './ObservabilityTabs.svelte';

afterEach(cleanup);

describe('ObservabilityTabs', () => {
	it('names the overview and its two tools', () => {
		const { getAllByRole } = render(ObservabilityTabs, { props: { active: 'overview' } });
		expect(getAllByRole('link').map((t) => t.textContent?.trim())).toEqual([
			'Overview',
			'Goroutine engine',
			'Live log tail',
		]);
	});

	it('marks the route that is on screen', () => {
		const { getByRole } = render(ObservabilityTabs, { props: { active: 'goroutines' } });
		expect(getByRole('navigation', { name: 'Observability' })).toBeTruthy();
		expect(getByRole('link', { name: 'Goroutine engine' }).getAttribute('aria-current')).toBe('page');
		expect(getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBeNull();
	});

	it.each([
		['Overview', '/admin/observability'],
		['Goroutine engine', '/admin/observability/goroutines'],
		['Live log tail', '/admin/observability/log-tail'],
	])('links to the %s route rather than swapping a panel', (label, href) => {
		const { getByRole } = render(ObservabilityTabs, { props: { active: 'log-tail' } });
		expect(getByRole('link', { name: label }).getAttribute('href')).toBe(href);
	});
});
