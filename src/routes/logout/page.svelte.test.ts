// @vitest-environment jsdom
import { render, cleanup } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import LogoutPage from './+page.svelte';
import { outageFor } from '#lib/outage.ts';

afterEach(cleanup);

describe('Sign out page', () => {
	it('draws a failed sign-out as a failure with a retry of the same action', () => {
		const { getByRole, container } = render(LogoutPage, {
			props: { form: { error: outageFor('you are still signed in') } } as never,
		});

		expect(getByRole('alert').textContent).toContain('you are still signed in');
		const retry = getByRole('button', { name: 'Try again' });
		const form = retry.closest('form');
		expect(form?.getAttribute('method')).toBe('POST');
		// No action attribute, so the retry posts back to the sign-out action.
		expect(form?.hasAttribute('action')).toBe(false);
		expect(container.querySelectorAll('form')).toHaveLength(1);
	});

	it('offers to sign out when nothing failed', () => {
		const { getByRole, queryByText } = render(LogoutPage, { props: { form: null } as never });

		expect(getByRole('button', { name: 'Sign out' })).toBeTruthy();
		expect(queryByText(outageFor('you are still signed in'))).toBeNull();
	});
});
