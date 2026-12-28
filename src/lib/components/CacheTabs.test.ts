// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';

import CacheTabs from './CacheTabs.svelte';

afterEach(cleanup);

// Provider health, the response cache rules and the stored entries are one
// plugin, so they are three routes behind one strip.
describe('CacheTabs', () => {
	it('names the three pages', () => {
		const { getByRole } = render(CacheTabs, { props: { active: 'overview' } as never });
		expect(getByRole('link', { name: /Overview/ })).toBeTruthy();
		expect(getByRole('link', { name: /Response cache rules/ })).toBeTruthy();
		expect(getByRole('link', { name: /Stored/ })).toBeTruthy();
	});

	it('marks the page that is on screen', () => {
		const { getByRole } = render(CacheTabs, { props: { active: 'stored' } as never });
		expect(getByRole('navigation', { name: 'Cache' })).toBeTruthy();
		expect(getByRole('link', { name: /Stored/ }).getAttribute('aria-current')).toBe('page');
		expect(getByRole('link', { name: /Overview/ }).getAttribute('aria-current')).toBeNull();
	});

	it.each([
		['rules', /Response cache rules/, '/admin/observability/cache/rules'],
		['stored', /Stored/, '/admin/observability/cache/stored'],
	])('links to the %s page rather than swapping a panel', (_id, name, href) => {
		const { getByRole } = render(CacheTabs, { props: { active: 'overview' } as never });
		expect(getByRole('link', { name }).getAttribute('href')).toBe(href);
	});

	it('links back to the overview', () => {
		const { getByRole } = render(CacheTabs, { props: { active: 'rules' } as never });
		expect(getByRole('link', { name: /Overview/ }).getAttribute('href')).toBe('/admin/observability/cache');
	});

	// A count the page has not read is left off rather than drawn as zero.
	it('draws no count when the page passed none', () => {
		const { getByRole } = render(CacheTabs, { props: { active: 'overview' } as never });
		expect(getByRole('link', { name: /Stored/ }).textContent).not.toMatch(/\d/);
	});

	it('draws the count the page did pass', () => {
		const { getByRole } = render(CacheTabs, { props: { active: 'rules', rules: 7 } as never });
		expect(getByRole('link', { name: /Response cache rules/ }).textContent).toContain('7');
	});
});
