// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';

import PiiTabs from './PiiTabs.svelte';

afterEach(cleanup);

describe('PiiTabs', () => {
	it('names both pages', () => {
		const { getByRole } = render(PiiTabs, { props: { active: 'rules' } });
		expect(getByRole('link', { name: 'Rules' })).toBeTruthy();
		expect(getByRole('link', { name: 'Unmasked reads' })).toBeTruthy();
	});

	it('marks the page that is on screen', () => {
		const { getByRole } = render(PiiTabs, { props: { active: 'reads' } });
		expect(getByRole('navigation', { name: 'PII masking' })).toBeTruthy();
		expect(getByRole('link', { name: 'Unmasked reads' }).getAttribute('aria-current')).toBe('page');
		expect(getByRole('link', { name: 'Rules' }).getAttribute('aria-current')).toBeNull();
	});

	it.each([
		['Unmasked reads', '/admin/settings/pii/reads', 'rules'],
		['Rules', '/admin/settings/pii', 'reads'],
	] as const)('opens %s at its own address', (label, href, active) => {
		const { getByRole } = render(PiiTabs, { props: { active } });
		expect(getByRole('link', { name: label }).getAttribute('href')).toBe(href);
	});
});
