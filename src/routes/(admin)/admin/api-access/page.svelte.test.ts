// @vitest-environment jsdom
import { cleanup, render, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Page from './+page.svelte';

vi.mock('$app/forms', () => ({ enhance: () => ({ destroy() {} }) }));

afterEach(cleanup);

function setup(roles: string[]) {
	const data = { user: { id: 'u1', email: 'me@b.test', roles } };
	return render(Page, { props: { data, form: null } as never });
}

describe('API access page', () => {
	it('links the Users page only for a super admin, who is the one that opens it', () => {
		const admin = setup(['admin']);
		expect(admin.queryByRole('link', { name: 'Users' })).toBeNull();
		admin.unmount();

		const superAdmin = setup(['super_admin']);
		expect(superAdmin.getByRole('link', { name: 'Users' }).getAttribute('href')).toBe('/admin/users');
	});

	// With no access rule the engine refuses a viewer and an editor on every
	// content type, and an admin passes until a rule names admin.
	it('marks reading and writing as needing a rule for a viewer and an editor', () => {
		const { getByRole } = setup(['super_admin']);
		const rows = within(getByRole('region', { name: 'Role capabilities' })).getAllByRole('row').slice(1);
		const cells = rows.map((r) => [...r.querySelectorAll('td')].map((c) => c.textContent?.trim()));
		expect(cells).toEqual([
			['viewer', 'With a rule', 'Not allowed', 'Not allowed'],
			['editor', 'With a rule', 'With a rule', 'Not allowed'],
			['admin', 'Allowed', 'Allowed', 'Allowed'],
		]);
	});
});
