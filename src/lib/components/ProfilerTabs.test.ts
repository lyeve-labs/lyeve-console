// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';

import ProfilerTabs from './ProfilerTabs.svelte';

afterEach(cleanup);

describe('ProfilerTabs', () => {
	it('names the three profiler pages', () => {
		const { getAllByRole } = render(ProfilerTabs, { props: { active: 'timings' } });
		expect(getAllByRole('link').map((t) => t.textContent?.trim())).toEqual(['Timings', 'Memory', 'Profiles']);
	});

	it('marks the page that is on screen', () => {
		const { getByRole } = render(ProfilerTabs, { props: { active: 'capture' } });
		expect(getByRole('navigation', { name: 'Profiler' })).toBeTruthy();
		expect(getByRole('link', { name: 'Profiles' }).getAttribute('aria-current')).toBe('page');
		expect(getByRole('link', { name: 'Timings' }).getAttribute('aria-current')).toBeNull();
	});

	it.each([
		['Timings', '/admin/observability/profiler'],
		['Memory', '/admin/observability/profiler/memory'],
		['Profiles', '/admin/observability/profiler/capture'],
	])('links to the %s page rather than swapping a panel', (label, href) => {
		const { getByRole } = render(ProfilerTabs, { props: { active: 'timings' } });
		expect(getByRole('link', { name: label }).getAttribute('href')).toBe(href);
	});
});
