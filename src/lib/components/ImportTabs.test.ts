// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';

import ImportTabs from './ImportTabs.svelte';

afterEach(cleanup);

// The mapping templates are their own list with their own drawer, so they
// are a route beside the history behind one strip.
describe('ImportTabs', () => {
	it('names both pages', () => {
		const { getByRole } = render(ImportTabs, { props: { active: 'history' } });
		expect(getByRole('link', { name: 'History' })).toBeTruthy();
		expect(getByRole('link', { name: 'Mapping templates' })).toBeTruthy();
	});

	it('marks the page that is on screen', () => {
		const { getByRole } = render(ImportTabs, { props: { active: 'templates' } });
		expect(getByRole('navigation', { name: 'Imports' })).toBeTruthy();
		expect(getByRole('link', { name: 'Mapping templates' }).getAttribute('aria-current')).toBe('page');
		expect(getByRole('link', { name: 'History' }).getAttribute('aria-current')).toBeNull();
	});

	it.each([
		['History', '/admin/imports', 'templates'],
		['Mapping templates', '/admin/imports/templates', 'history'],
	] as const)('links to %s', (name, href, active) => {
		const { getByRole } = render(ImportTabs, { props: { active } });
		expect(getByRole('link', { name }).getAttribute('href')).toBe(href);
	});
});
