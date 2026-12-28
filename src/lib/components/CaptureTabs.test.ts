// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';

import CaptureTabs from './CaptureTabs.svelte';

afterEach(cleanup);

// The captures, their rules and the replay sets are one plugin, so they are
// three routes behind one strip. Each keeps its own load and form actions.
describe('CaptureTabs', () => {
	it('names the three pages', () => {
		const { getByRole } = render(CaptureTabs, { props: { active: 'captures' } as never });
		expect(getByRole('link', { name: /^Captures/ })).toBeTruthy();
		expect(getByRole('link', { name: /Capture rules/ })).toBeTruthy();
		expect(getByRole('link', { name: /Replay sets/ })).toBeTruthy();
	});

	it('marks the page that is on screen', () => {
		const { getByRole } = render(CaptureTabs, { props: { active: 'rules' } as never });
		expect(getByRole('navigation', { name: 'Request capture' })).toBeTruthy();
		expect(getByRole('link', { name: /Capture rules/ }).getAttribute('aria-current')).toBe('page');
		expect(getByRole('link', { name: /^Captures/ }).getAttribute('aria-current')).toBeNull();
	});

	it.each([
		['sets', /Replay sets/, '/admin/observability/captures/sets'],
		['rules', /Capture rules/, '/admin/observability/captures/rules'],
	])('links to the %s page rather than swapping a panel', (_id, name, href) => {
		const { getByRole } = render(CaptureTabs, { props: { active: 'captures' } as never });
		expect(getByRole('link', { name }).getAttribute('href')).toBe(href);
	});

	it('links back to the captures', () => {
		const { getByRole } = render(CaptureTabs, { props: { active: 'sets' } as never });
		expect(getByRole('link', { name: /^Captures/ }).getAttribute('href')).toBe('/admin/observability/captures');
	});

	// A count the page has not read is left off rather than drawn as zero.
	it('draws no count when the page passed none', () => {
		const { getByRole } = render(CaptureTabs, { props: { active: 'captures' } as never });
		expect(getByRole('link', { name: /Capture rules/ }).textContent).not.toMatch(/\d/);
	});

	it('draws the count the page did pass', () => {
		const { getByRole } = render(CaptureTabs, { props: { active: 'captures', captures: 412 } as never });
		expect(getByRole('link', { name: /^Captures/ }).textContent).toContain('412');
	});
});
