// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';

import BuilderConnectionTabs from './BuilderConnectionTabs.svelte';

afterEach(cleanup);

describe('BuilderConnectionTabs', () => {
	it('names both pages for an owner', () => {
		const { getByRole } = render(BuilderConnectionTabs, { props: { active: 'connections', owner: true } });
		expect(getByRole('link', { name: 'Connections' })).toBeTruthy();
		expect(getByRole('link', { name: 'Builder settings' })).toBeTruthy();
	});

	it('marks the page that is on screen', () => {
		const { getByRole } = render(BuilderConnectionTabs, { props: { active: 'builder', owner: true } });
		expect(getByRole('navigation', { name: 'Builder connections' })).toBeTruthy();
		expect(getByRole('link', { name: 'Builder settings' }).getAttribute('aria-current')).toBe('page');
		expect(getByRole('link', { name: 'Connections' }).getAttribute('aria-current')).toBeNull();
	});

	it.each([
		['Builder settings', '/admin/settings/connected-editors/builder', 'connections'],
		['Connections', '/admin/settings/connected-editors', 'builder'],
	] as const)('opens %s at its own address', (label, href, active) => {
		const { getByRole } = render(BuilderConnectionTabs, { props: { active, owner: true } });
		expect(getByRole('link', { name: label }).getAttribute('href')).toBe(href);
	});

	// The settings page refuses a person below owner, so a strip would offer a
	// page that only answers with a refusal, beside one tab of nothing to switch.
	it('draws no strip for a person below owner', () => {
		const { queryByRole } = render(BuilderConnectionTabs, { props: { active: 'connections', owner: false } });
		expect(queryByRole('navigation')).toBeNull();
		expect(queryByRole('link')).toBeNull();
	});
});
