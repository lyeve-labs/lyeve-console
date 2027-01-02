// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';

import AuditTabs from './AuditTabs.svelte';

afterEach(cleanup);

/*
 * Entries and retention are one plugin over one table, so they are two routes
 * behind one strip. Each half keeps its own load and its own form actions, and
 * a filtered view stays a link somebody can keep.
 */
describe('AuditTabs', () => {
	it('names both halves', () => {
		const { getByRole } = render(AuditTabs, { props: { active: 'entries' } as never });
		expect(getByRole('link', { name: /Entries/ })).toBeTruthy();
		expect(getByRole('link', { name: /Retention and holds/ })).toBeTruthy();
	});

	it('marks the half that is on screen', () => {
		const { getByRole } = render(AuditTabs, { props: { active: 'retention' } as never });
		expect(getByRole('navigation', { name: 'Audit log' })).toBeTruthy();
		expect(getByRole('link', { name: /Retention and holds/ }).getAttribute('aria-current')).toBe('page');
		expect(getByRole('link', { name: /Entries/ }).getAttribute('aria-current')).toBeNull();
	});

	it('navigates rather than swapping a panel', () => {
		const { getByRole } = render(AuditTabs, { props: { active: 'entries' } as never });
		expect(getByRole('link', { name: /Retention and holds/ }).getAttribute('href')).toBe('/admin/audit-log/retention');
	});

	// A count the page has not read is left off rather than drawn as zero. An
	// unread hold list rendered as "0" is the same mistake the retention page
	// already guards against on its own rows.
	it('draws no count when the page passed none', () => {
		const { getByRole } = render(AuditTabs, { props: { active: 'entries' } as never });
		expect(getByRole('link', { name: /Entries/ }).textContent).not.toMatch(/\d/);
	});

	it('draws the counts the page did pass', () => {
		const { getByRole } = render(AuditTabs, {
			props: { active: 'entries', entries: 412, rules: 3 } as never
		});
		expect(getByRole('link', { name: /Entries/ }).textContent).toContain('412');
		expect(getByRole('link', { name: /Retention and holds/ }).textContent).toContain('3');
	});

	it('links back to the entries', () => {
		const { getByRole } = render(AuditTabs, { props: { active: 'retention' } });
		expect(getByRole('link', { name: /Entries/ }).getAttribute('href')).toBe('/admin/audit-log');
	});

	it('links the streaming half', () => {
		const { getByRole } = render(AuditTabs, { props: { active: 'entries' } as never });
		expect(getByRole('link', { name: /Streaming/ }).getAttribute('href')).toBe('/admin/audit-log/sinks');
	});
});
