// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import RulesLegend from './RulesLegend.svelte';

afterEach(cleanup);

describe('RulesLegend', () => {
	it('leaves the marks to the key above the matrix', () => {
		const { container } = render(RulesLegend);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).not.toContain('A filled dot is a stored grant');
		expect(text).not.toContain('A dashed ring marks this default.');
	});

	it('names the exempt role and says a schema rule replaces the wildcard rule', () => {
		const { container } = render(RulesLegend);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toContain('super_admin is never limited by these rules.');
		expect(text).toContain('A content type rule replaces the wildcard rule on that content type.');
	});

	it('states the admin default in the first rule a reader meets', () => {
		const { container } = render(RulesLegend);
		const first = (container.querySelector('li')?.textContent ?? '').replace(/\s+/g, ' ');
		expect(first).toContain('is denied every action on it, except admin, which may take every action there until a rule for admin applies.');
	});
});
