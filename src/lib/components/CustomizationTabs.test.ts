// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';

import CustomizationTabs from './CustomizationTabs.svelte';

afterEach(cleanup);

// Every tab is open to the same roles, an admin or a super admin, so the
// strip has one list of tabs for everyone who can see it.
describe('CustomizationTabs', () => {
	it('names the four features in order', () => {
		const { getAllByRole } = render(CustomizationTabs, { props: { active: 'brand' } });
		expect(getAllByRole('link').map((t) => t.textContent?.trim())).toEqual(['Brand', 'Menu', 'Dashboard', 'Pages']);
	});

	it('marks the feature that is on screen', () => {
		const { getByRole } = render(CustomizationTabs, { props: { active: 'dashboard' } });
		expect(getByRole('navigation', { name: 'Customization' })).toBeTruthy();
		expect(getByRole('link', { name: 'Dashboard' }).getAttribute('aria-current')).toBe('page');
		expect(getByRole('link', { name: 'Brand' }).getAttribute('aria-current')).toBeNull();
	});

	it.each([
		['Brand', '/admin/settings/customization'],
		['Menu', '/admin/settings/customization/menu'],
		['Dashboard', '/admin/settings/customization/dashboard'],
		['Pages', '/admin/settings/customization/pages'],
	])('links to the %s route rather than swapping a panel', (name, href) => {
		const { getByRole } = render(CustomizationTabs, { props: { active: name === 'Brand' ? 'pages' : 'brand' } });
		expect(getByRole('link', { name }).getAttribute('href')).toBe(href);
	});
});
