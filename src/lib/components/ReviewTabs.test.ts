// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';

import ReviewTabs from './ReviewTabs.svelte';

afterEach(cleanup);

// The queue is every reviewer's and the definitions are an administrator's,
// so the strip draws only for a reader who may open both.
describe('ReviewTabs', () => {
	it('names both pages for an administrator', () => {
		const { getByRole } = render(ReviewTabs, { props: { active: 'assignments', operator: true } });
		expect(getByRole('link', { name: 'Assignments' })).toBeTruthy();
		expect(getByRole('link', { name: 'Definitions' })).toBeTruthy();
	});

	it('marks the page that is on screen', () => {
		const { getByRole } = render(ReviewTabs, { props: { active: 'definitions', operator: true } });
		expect(getByRole('navigation', { name: 'Reviews' })).toBeTruthy();
		expect(getByRole('link', { name: 'Definitions' }).getAttribute('aria-current')).toBe('page');
		expect(getByRole('link', { name: 'Assignments' }).getAttribute('aria-current')).toBeNull();
	});

	it.each([
		['Assignments', '/admin/reviews', 'definitions'],
		['Definitions', '/admin/reviews/definitions', 'assignments'],
	] as const)('links to %s', (name, href, active) => {
		const { getByRole } = render(ReviewTabs, { props: { active, operator: true } });
		expect(getByRole('link', { name }).getAttribute('href')).toBe(href);
	});

	it('draws no strip for a reviewer who may open only the assignments', () => {
		const { queryByRole } = render(ReviewTabs, { props: { active: 'assignments', operator: false } });
		expect(queryByRole('navigation')).toBeNull();
		expect(queryByRole('link', { name: 'Definitions' })).toBeNull();
	});
});
