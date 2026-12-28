// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';

import CostTabs from './CostTabs.svelte';

afterEach(cleanup);

describe('CostTabs', () => {
	it('names the three pages', () => {
		const { container } = render(CostTabs, { props: { active: 'month' } });
		expect([...container.querySelectorAll('a[data-tab]')].map((t) => t.textContent?.trim())).toEqual([
			'This month',
			'Budgets',
			'Prices',
		]);
	});

	it('marks the page that is on screen', () => {
		const { getByRole } = render(CostTabs, { props: { active: 'budgets' } });
		expect(getByRole('navigation', { name: 'Tenant costs' })).toBeTruthy();
		expect(getByRole('link', { name: 'Budgets' }).getAttribute('aria-current')).toBe('page');
		expect(getByRole('link', { name: 'This month' }).getAttribute('aria-current')).toBeNull();
	});

	it.each([
		['This month', '/admin/tenants/costs'],
		['Budgets', '/admin/tenants/costs/budgets'],
		['Prices', '/admin/tenants/costs/prices'],
	])('links to %s rather than swapping a panel', (name, href) => {
		const active = name === 'Prices' ? 'month' : 'prices';
		const { getByRole } = render(CostTabs, { props: { active } });
		expect(getByRole('link', { name }).getAttribute('href')).toBe(href);
	});
});
