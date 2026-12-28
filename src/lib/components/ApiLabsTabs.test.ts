// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';

import ApiLabsTabs from './ApiLabsTabs.svelte';

afterEach(cleanup);

const labels = (tabs: HTMLElement[]) => tabs.map((t) => t.textContent?.trim());

/*
 * Each lab is its own route, so a lab can be linked and reloaded. The labels
 * are the ones the segmented control carried before, which the docs quote.
 */
describe('ApiLabsTabs', () => {
	it('names every lab for a super admin', () => {
		const { getAllByRole } = render(ApiLabsTabs, { props: { active: 'rest', superAdmin: true } });
		expect(labels(getAllByRole('link'))).toEqual(['REST', 'GraphQL', 'gRPC', 'Streams']);
	});

	// The gRPC lab refuses every role below super admin, so a tab that only
	// opens a refusal is left off.
	it('hides the gRPC lab from a role below super admin', () => {
		const { getAllByRole } = render(ApiLabsTabs, { props: { active: 'rest', superAdmin: false } });
		expect(labels(getAllByRole('link'))).toEqual(['REST', 'GraphQL', 'Streams']);
	});

	it('marks the lab that is on screen', () => {
		const { getByRole } = render(ApiLabsTabs, { props: { active: 'streams', superAdmin: true } });
		expect(getByRole('navigation', { name: 'API labs' })).toBeTruthy();
		expect(getByRole('link', { name: 'Streams' }).getAttribute('aria-current')).toBe('page');
		expect(getByRole('link', { name: 'REST' }).getAttribute('aria-current')).toBeNull();
	});

	it.each([
		['REST', 'streams', '/admin/api-labs'],
		['GraphQL', 'rest', '/admin/api-labs/graphql'],
		['gRPC', 'rest', '/admin/api-labs/grpc'],
		['Streams', 'rest', '/admin/api-labs/streams'],
	] as const)('links to the %s lab rather than swapping a panel', (label, active, href) => {
		const { getByRole } = render(ApiLabsTabs, { props: { active, superAdmin: true } });
		expect(getByRole('link', { name: label }).getAttribute('href')).toBe(href);
	});
});
