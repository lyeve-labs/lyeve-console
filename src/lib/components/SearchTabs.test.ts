// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';

import SearchTabs from './SearchTabs.svelte';

afterEach(cleanup);

// A query reloads only the results, so the settings are routes of their own
// behind one strip.
describe('SearchTabs', () => {
	it('names the three pages', () => {
		const { getByRole } = render(SearchTabs, { props: { active: 'search' } });
		for (const name of ['Search', 'Synonyms', 'Settings']) {
			expect(getByRole('link', { name })).toBeTruthy();
		}
	});

	it('marks the page that is on screen', () => {
		const { getByRole } = render(SearchTabs, { props: { active: 'synonyms' } });
		expect(getByRole('navigation', { name: 'Search' })).toBeTruthy();
		expect(getByRole('link', { name: 'Synonyms' }).getAttribute('aria-current')).toBe('page');
		expect(getByRole('link', { name: 'Search' }).getAttribute('aria-current')).toBeNull();
	});

	it.each([
		['Search', '/admin/search', 'settings'],
		['Synonyms', '/admin/search/synonyms', 'search'],
		['Settings', '/admin/search/settings', 'search'],
	] as const)('links to %s', (name, href, active) => {
		const { getByRole } = render(SearchTabs, { props: { active } });
		expect(getByRole('link', { name }).getAttribute('href')).toBe(href);
	});
});
