// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';

import GraphqlTabs from './GraphqlTabs.svelte';

afterEach(cleanup);

/*
 * The schema and the persisted-query allowlist are two routes behind one
 * strip, so each keeps its own load and its own form actions.
 */
describe('GraphqlTabs', () => {
	it('names both halves', () => {
		const { getAllByRole } = render(GraphqlTabs, { props: { active: 'schema' } });
		expect(getAllByRole('link').map((t) => t.textContent?.trim())).toEqual(['Schema', 'Persisted queries']);
	});

	it('marks the half that is on screen', () => {
		const { getByRole } = render(GraphqlTabs, { props: { active: 'persisted' } });
		expect(getByRole('navigation', { name: 'GraphQL' })).toBeTruthy();
		expect(getByRole('link', { name: /Persisted queries/ }).getAttribute('aria-current')).toBe('page');
		expect(getByRole('link', { name: /Schema/ }).getAttribute('aria-current')).toBeNull();
	});

	it.each([
		['Schema', 'persisted', '/admin/settings/graphql'],
		['Persisted queries', 'schema', '/admin/settings/graphql/persisted'],
	] as const)('links to the %s route rather than swapping a panel', (label, active, href) => {
		const { getByRole } = render(GraphqlTabs, { props: { active } });
		expect(getByRole('link', { name: new RegExp(label) }).getAttribute('href')).toBe(href);
	});
});
