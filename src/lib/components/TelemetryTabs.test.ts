// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';

import TelemetryTabs from './TelemetryTabs.svelte';

afterEach(cleanup);

describe('TelemetryTabs', () => {
	it('names both telemetry pages', () => {
		const { getAllByRole } = render(TelemetryTabs, { props: { active: 'metrics' } });
		expect(getAllByRole('link').map((t) => t.textContent?.trim())).toEqual(['Metrics', 'Export']);
	});

	it('marks the page that is on screen', () => {
		const { getByRole } = render(TelemetryTabs, { props: { active: 'export' } });
		expect(getByRole('navigation', { name: 'Telemetry' })).toBeTruthy();
		expect(getByRole('link', { name: 'Export' }).getAttribute('aria-current')).toBe('page');
		expect(getByRole('link', { name: 'Metrics' }).getAttribute('aria-current')).toBeNull();
	});

	it.each([
		['Metrics', '/admin/observability/telemetry'],
		['Export', '/admin/observability/telemetry/export'],
	])('links to the %s page rather than swapping a panel', (label, href) => {
		const { getByRole } = render(TelemetryTabs, { props: { active: 'metrics' } });
		expect(getByRole('link', { name: label }).getAttribute('href')).toBe(href);
	});
});
