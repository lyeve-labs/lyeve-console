// @vitest-environment jsdom
import { tick } from 'svelte';
import { render, cleanup, fireEvent, screen, within } from '@testing-library/svelte';
import { rowAction, rowActions } from '#lib/test-row-menu.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/navigation', () => ({
	goto: vi.fn(async () => {}),
	refreshAll: vi.fn(async () => {}),
}));
// enhance hands each form's submit function over here, so a test can run the
// one behind a form and apply a result to it.
const forms = vi.hoisted(() => ({ submits: [] as { node: HTMLFormElement; submit: unknown }[] }));
vi.mock('$app/forms', () => ({
	enhance: (node: HTMLFormElement, submit?: unknown) => {
		forms.submits.push({ node, submit });
		return { destroy: () => {} };
	},
}));
const appState = vi.hoisted(() => ({ page: { url: new URL('http://localhost/') } }));
vi.mock('$app/state', () => appState);
const kit = vi.hoisted(() => ({ toastSuccess: vi.fn() }));
vi.mock('@lyeve-labs/ui-kit', async (importOriginal) => {
	const real = await importOriginal<Record<string, unknown>>();
	return { ...real, confirm: async () => true, toast: { ...(real.toast as object), success: kit.toastSuccess } };
});

import UsersPage from './+page.svelte';
import { expectFixedValue } from '#lib/read-only.test-support.ts';

afterEach(() => {
	cleanup();
	forms.submits.length = 0;
});

function accounts(count: number, from = 0) {
	return Array.from({ length: count }, (_, i) => ({
		id: `u${from + i}`,
		email: `user${from + i}@b.co`,
		roles: ['editor'],
		tenant_id: 't1',
		disabled: false,
		created_at: '2026-01-01T00:00:00Z',
	}));
}

/** Load data as the load returns it. A bare array stands for a read that answered. */
function data(overrides: Record<string, unknown> = {}) {
	const answered = (value: unknown) => (Array.isArray(value) ? { ok: true, value } : value);
	const merged: Record<string, unknown> = { users: accounts(25), limit: 25, offset: 0, q: '', role: '', hasMore: false, tenants: [], ...overrides };
	return { ...merged, users: answered(merged.users), tenants: answered(merged.tenants) };
}

const props = (over: Record<string, unknown> = {}) =>
	({ data: data(over) as never, form: null as never });

function pager(container: HTMLElement, label: string): HTMLElement | undefined {
	// The kit's pager draws its steps as an arrow and names them in aria-label,
	// so a step is found by its accessible name and not by the text it carries.
	return [...container.querySelectorAll('a, button')].find(
		(el) => el.textContent?.includes(label) || el.getAttribute('aria-label')?.includes(label)
	) as HTMLElement | undefined;
}

/*
 * `toLocale*` with no locale reads the same row differently in two browsers,
 * and differently again between the server render and the hydrated one. So
 * the Created column formats its date through #lib/format.
 */
describe('Users dates', () => {
	it('renders the created day as an ISO day, whatever zone the reader is in', () => {
		const { container } = render(UsersPage, { props: props({ users: accounts(1) }) });

		expect(container.textContent).toContain('2026-01-01');
	});

	it('names the gap rather than printing an invalid date', () => {
		const rows = accounts(1);
		rows[0].created_at = '';
		const { container } = render(UsersPage, { props: props({ users: rows }) });

		expect(container.textContent).toContain('Unknown');
		expect(container.textContent).not.toContain('Invalid Date');
	});
});

/*
 * The create form opens in a modal with a scrim and a close control, so it
 * reads as something that is open rather than as part of the page.
 */
describe('Users create', () => {
	it('keeps the form out of the page until it is asked for', () => {
		const { container } = render(UsersPage, { props: props() });

		expect(container.querySelector('[role="dialog"]')).toBeNull();
	});

	it('opens the form as a dialog', async () => {
		const { container, getAllByRole } = render(UsersPage, { props: props() });

		await fireEvent.click(getAllByRole('button', { name: /new user/i })[0]);

		const dialog = container.querySelector('[role="dialog"]');
		expect(dialog).toBeTruthy();
		expect(dialog?.textContent).toContain('New user');
	});

	it('gives the dialog a close control of its own', async () => {
		const { getAllByRole, getByRole } = render(UsersPage, { props: props() });

		await fireEvent.click(getAllByRole('button', { name: /new user/i })[0]);

		expect(getByRole('button', { name: /close/i })).toBeTruthy();
	});

	// An install may set its own minimum and drop the complexity rule, and the
	// console cannot read either, so the hint gives the default as a default.
	it('names the engine\'s policy and gives its rules only as the default', async () => {
		const { container, getAllByRole } = render(UsersPage, { props: props() });

		await fireEvent.click(getAllByRole('button', { name: /new user/i })[0]);

		const dialog = container.querySelector('[role="dialog"]') as HTMLElement;
		expect(dialog.textContent).toContain(
			'The password policy applies. By default it needs at least 12 characters, with upper case, lower case and a digit, and no common passwords.'
		);
	});

	it('starts a new account with the reading role, never editor', async () => {
		const { container, getAllByRole } = render(UsersPage, { props: props() });

		await fireEvent.click(getAllByRole('button', { name: /new user/i })[0]);

		const dialog = container.querySelector('[role="dialog"]') as HTMLElement;
		const ticked = [...dialog.querySelectorAll<HTMLInputElement>('input[name="roles"]')]
			.filter((el) => el.checked)
			.map((el) => el.value);
		expect(ticked).toEqual(['viewer']);
	});

	// The roles offered here and on the API key page are the same list.
	it('offers every role the engine issues', async () => {
		const { container, getAllByRole } = render(UsersPage, { props: props() });

		await fireEvent.click(getAllByRole('button', { name: /new user/i })[0]);

		const dialog = container.querySelector('[role="dialog"]') as HTMLElement;
		const roles = [...dialog.querySelectorAll('input[name="roles"]')].map(
			(el) => (el as HTMLInputElement).value
		);
		expect(roles).toEqual(['viewer', 'editor', 'admin', 'super_admin']);
	});

	it('says that no email is sent, under the password', async () => {
		const { container, getAllByRole } = render(UsersPage, { props: props() });

		await fireEvent.click(getAllByRole('button', { name: /new user/i })[0]);

		const dialog = container.querySelector('[role="dialog"]') as HTMLElement;
		expect(dialog.textContent).toContain('No email is sent, so give them this password yourself.');
	});

	it('describes each role and offers the custom roles after the built-in four', async () => {
		const { container, getAllByRole } = render(UsersPage, { props: props({ customRoles: ['reviewer'] }) });

		await fireEvent.click(getAllByRole('button', { name: /new user/i })[0]);

		const dialog = container.querySelector('[role="dialog"]') as HTMLElement;
		const roles = [...dialog.querySelectorAll('input[name="roles"]')].map((el) => (el as HTMLInputElement).value);
		expect(roles).toEqual(['viewer', 'editor', 'admin', 'super_admin', 'reviewer']);
		expect(dialog.textContent).toContain('Super admin');
		expect(dialog.textContent).toContain(
			'Only an admin or a super admin can open Content and Media, so give the admin role to anyone who edits entries in the console.'
		);
	});

	it('keeps a custom role the account holds on offer, so saving does not drop it', async () => {
		const held = accounts(1);
		held[0].roles = ['editor', 'translator'];
		const { container, getByRole } = render(UsersPage, { props: props({ users: held }) });

		await rowAction('user0@b.co', 'Edit roles');

		const dialog = container.querySelector('[role="dialog"]') as HTMLElement;
		const ticked = [...dialog.querySelectorAll<HTMLInputElement>('input[name="roles"]')]
			.filter((el) => el.checked)
			.map((el) => el.value);
		expect(ticked).toEqual(['editor', 'translator']);
	});

	it('shows the email of an account read-only, and posts none', async () => {
		const { container } = render(UsersPage, { props: props({ users: accounts(1) }) });
		await rowAction('user0@b.co', 'Edit roles');
		expectFixedValue(container.querySelector('#new-email'), 'user0@b.co');
		expect(new FormData(container.querySelector('#user-form') as HTMLFormElement).has('email')).toBe(false);
	});

	it('names a site member in words, and never offers a role beside theirs', async () => {
		const held = accounts(2);
		held[0].roles = ['site_member'];
		held[1].roles = ['editor', 'site_member'];
		const { container, getByRole } = render(UsersPage, { props: props({ users: held, customRoles: ['site_member'] }) });
		expect(getByRole('row', { name: /user0@b\.co/ }).textContent).toContain('Site member');

		await rowAction('user1@b.co', 'Edit roles');
		const dialog = container.querySelector('[role="dialog"]') as HTMLElement;
		const boxes = [...dialog.querySelectorAll<HTMLInputElement>('input[name="roles"]')];
		expect(boxes.map((el) => el.value)).toEqual(['viewer', 'editor', 'admin', 'super_admin']);
		expect(boxes.filter((el) => el.checked).map((el) => el.value)).toEqual(['editor']);
		expect(dialog.textContent).toContain('Saving a role here removes the site member role.');
		expect(dialog.querySelector('a[href="/admin/site-members"]')).toBeNull();
	});

	it('leaves enabling a site member to the page that counts them', async () => {
		const held = accounts(2);
		held.forEach((user) => (user.disabled = true));
		held[0].roles = ['site_member'];
		render(UsersPage, { props: props({ users: held }) });
		expect(await rowActions('user0@b.co')).not.toContain('Approve');
		expect(await rowActions('user1@b.co')).toContain('Approve');
		await rowAction('user0@b.co', 'Edit roles');
		expect(screen.getByRole('link', { name: 'Site members page' }).getAttribute('href')).toBe('/admin/site-members');
	});

	it('says when the custom roles could not be loaded', async () => {
		const { container, getAllByRole } = render(UsersPage, { props: props({ customRolesFailed: true }) });

		await fireEvent.click(getAllByRole('button', { name: /new user/i })[0]);

		const dialog = container.querySelector('[role="dialog"]') as HTMLElement;
		expect(dialog.textContent).toContain('Could not load the custom roles. Reload the page to try again.');
	});
});

/**
 * A list that ends at the engine's default page with no way forward makes an
 * instance with more accounts than that look complete.
 */
describe('Users pagination', () => {
	it('offers the next page as a link carrying the advanced offset', () => {
		const { container } = render(UsersPage, { props: props({ hasMore: true }) });

		expect(pager(container, 'Next')?.getAttribute('href')).toBe(
			'/admin/users?limit=25&offset=25'
		);
	});

	it('links back once past the first page', () => {
		const { container } = render(UsersPage, {
			props: props({ offset: 50, users: accounts(25, 50), hasMore: true }),
		});

		expect(pager(container, 'Prev')?.getAttribute('href')).toBe(
			'/admin/users?limit=25&offset=25'
		);
	});

	// The endpoint sends no row count, so the pager states the slice it is
	// showing rather than a total nobody measured.
	it('names the accounts on screen rather than a total it cannot know', () => {
		const { container } = render(UsersPage, {
			props: props({ offset: 25, users: accounts(25, 25), hasMore: true }),
		});

		expect(container.textContent).toContain('Accounts 26 to 50');
	});

	it('renders no pager at all when one page holds everything', () => {
		const { container } = render(UsersPage, { props: props({ users: accounts(3) }) });

		expect(pager(container, 'Next')).toBeUndefined();
		expect(pager(container, 'Prev')).toBeUndefined();
	});

	it('offers no forward link on the last page', () => {
		const { container } = render(UsersPage, {
			props: props({ offset: 25, users: accounts(10, 25), hasMore: false }),
		});

		expect(pager(container, 'Next')?.getAttribute('href')).toBeNull();
	});
});

/*
 * The browser's own bubble is unstyled, shows one field at a time, is gone on
 * the next click and is never announced. The action answers per field and the
 * message reaches the control that was rejected, which is what carries
 * aria-invalid and the paragraph its aria-describedby points at.
 */
describe('Users form errors', () => {
	const rejected = {
		action: 'create',
		error: 'Check the highlighted fields.',
		fields: { email: 'Enter an email address.', password: 'Password must be at least 12 characters' },
	};

	// The failure comes back while the drawer is open, as a submit's does.
	async function openCreate(form: unknown) {
		const rendered = render(UsersPage, {
			props: { data: data() as never, form: null as never },
		});
		await fireEvent.click(rendered.getAllByRole('button', { name: /new user/i })[0]);
		await rendered.rerender({ data: data() as never, form: form as never });
		return rendered;
	}

	it('marks the rejected control invalid', async () => {
		const { container } = await openCreate(rejected);

		const email = container.querySelector('#new-email');
		expect(email?.getAttribute('aria-invalid')).toBe('true');
	});

	it('points the control at the message that explains it', async () => {
		const { container } = await openCreate(rejected);

		const email = container.querySelector('#new-email');
		const describedBy = email?.getAttribute('aria-describedby');
		expect(describedBy).toBe('new-email-error');
		expect(container.querySelector(`#${describedBy}`)?.textContent).toBe('Enter an email address.');
	});

	it('puts the message on each rejected control rather than one banner', async () => {
		const { container } = await openCreate(rejected);

		expect(container.querySelector('#new-pw')?.getAttribute('aria-invalid')).toBe('true');
		expect(container.querySelector('#new-pw-error')?.textContent).toBe(
			'Password must be at least 12 characters'
		);
	});

	// The region is mounted before there is anything in it: an element carrying
	// role="alert" that was not in the tree when the failure happened is
	// announced inconsistently.
	it('announces the rejection through a live region', async () => {
		const { container } = await openCreate(rejected);

		const region = container.querySelector('[role="dialog"] [aria-live="assertive"]');
		expect(region).toBeTruthy();
		expect(region?.textContent).toContain('2 fields need attention.');
	});

	it('leaves the controls unmarked when the action did not reject them', async () => {
		const { container } = await openCreate(null);

		expect(container.querySelector('#new-email')?.hasAttribute('aria-invalid')).toBe(false);
	});
});

/*
 * A super admin sets a password from the row. The engine judges it and ends
 * every session the account held. The drawer states no rule of its own and
 * shows the refusal on the control.
 */
describe('Users set password', () => {
	const refused = {
		action: 'setPassword',
		error: 'Check the highlighted field.',
		fields: { new_password: 'password must be at least 12 characters' },
	};

	async function openSetPassword(form: unknown) {
		const rendered = render(UsersPage, {
			props: { data: data({ users: accounts(1) }) as never, form: null as never },
		});
		await rowAction('user0@b.co', 'Set password');
		await rendered.rerender({ data: data({ users: accounts(1) }) as never, form: form as never });
		return rendered;
	}

	it('offers the action on every row', async () => {
		render(UsersPage, { props: props({ users: accounts(3) }) });

		for (const email of ['user0@b.co', 'user1@b.co', 'user2@b.co']) {
			expect(await rowActions(email)).toContain('Set password');
		}
	});

	it('opens a drawer that names the account and posts to setPassword', async () => {
		const { container } = await openSetPassword(null);

		const dialog = container.querySelector('[role="dialog"]');
		expect(dialog?.textContent).toContain('Set password for user0@b.co');
		expect(dialog?.textContent).toContain('signs the user out of every session');
		const form = dialog?.querySelector('form');
		expect(form?.getAttribute('action')).toBe('?/setPassword');
		expect((form?.querySelector('input[name="id"]') as HTMLInputElement).value).toBe('u0');
		expect(form?.querySelector('input[name="new_password"]')).toBeTruthy();
	});

	it('offers to remove the account passkeys, checked, in the form it posts', async () => {
		const { container } = await openSetPassword(null);

		const dialog = container.ownerDocument.querySelector('[role="dialog"]') as HTMLElement;
		const box = within(dialog).getByRole('checkbox', { name: "Remove this account's passkeys" }) as HTMLInputElement;
		expect(box.checked).toBe(true);
		expect(box.name).toBe('remove_passkeys');
		expect(box.closest('form')?.getAttribute('action')).toBe('?/setPassword');
		expect(dialog.textContent).toContain('Recommended. They can add their passkeys again after signing in.');
	});

	it('shows the engine refusal on the password control', async () => {
		const { container } = await openSetPassword(refused);

		const control = container.querySelector('#set-pw');
		expect(control?.getAttribute('aria-invalid')).toBe('true');
		expect(container.querySelector('#set-pw-error')?.textContent).toBe(
			'password must be at least 12 characters'
		);
	});

	// The two drawers each carry a password control. A refusal from one must
	// not mark the other, so the fields are named apart.
	it('leaves the create form unmarked by a set password refusal', async () => {
		const { getAllByRole, container } = render(UsersPage, {
			props: { data: data() as never, form: refused as never },
		});
		await fireEvent.click(getAllByRole('button', { name: /new user/i })[0]);

		expect(container.querySelector('#new-pw')?.hasAttribute('aria-invalid')).toBe(false);
	});

	it('leaves the control unmarked when nothing was refused', async () => {
		const { container } = await openSetPassword(null);

		expect(container.querySelector('#set-pw')?.hasAttribute('aria-invalid')).toBe(false);
	});
});

// Every action answers into one `form`. A failure from one action must not
// read as another form's failure.
describe('Users failures stay with their own action', () => {
	const deleteFailed = { action: 'delete', error: 'Could not delete the user. Try again.' };

	it('shows a failed delete on the page and never inside the next New user drawer', async () => {
		const { getAllByRole, container } = render(UsersPage, {
			props: { data: data({ users: accounts(1) }) as never, form: deleteFailed as never },
		});
		expect(container.textContent).toContain('Could not delete the user. Try again.');
		await fireEvent.click(getAllByRole('button', { name: /new user/i })[0]);
		const dialog = container.ownerDocument.querySelector('[role="dialog"]');
		expect(dialog?.textContent).not.toContain('Could not delete the user. Try again.');
	});

	it('keeps a failed password set out of the roles drawer', async () => {
		const failed = { action: 'setPassword', error: 'Could not set the password. Try again.' };
		const { getByRole, container } = render(UsersPage, {
			props: { data: data({ users: accounts(1) }) as never, form: failed as never },
		});
		await rowAction('user0@b.co', 'Edit roles');
		const dialog = container.ownerDocument.querySelector('[role="dialog"]');
		expect(dialog?.textContent).not.toContain('Could not set the password. Try again.');
	});

	it('drops a create failure from an earlier opening of the drawer', async () => {
		const failed = { action: 'create', error: 'Could not create the user. Try again.' };
		const { getAllByRole, container } = render(UsersPage, {
			props: { data: data() as never, form: failed as never },
		});
		await fireEvent.click(getAllByRole('button', { name: /new user/i })[0]);
		const dialog = container.ownerDocument.querySelector('[role="dialog"]');
		expect(dialog?.textContent).not.toContain('Could not create the user. Try again.');
	});
});

describe('Users create, several tenants', () => {
	it('asks which tenant the account belongs to only when there are several', async () => {
		const one = render(UsersPage, { props: props({ tenants: [{ slug: 'acme', name: 'Acme' }] }) });
		await fireEvent.click(one.getAllByRole('button', { name: /new user/i })[0]);
		expect(one.container.ownerDocument.querySelector('#new-tenant')).toBeNull();
		one.unmount();

		const two = render(UsersPage, { props: props({ tenants: [{ slug: 'acme', name: 'Acme' }, { slug: 'globex', name: 'Globex' }] }) });
		await fireEvent.click(two.getAllByRole('button', { name: /new user/i })[0]);
		expect(two.container.ownerDocument.querySelector('#new-tenant')).toBeTruthy();
		expect(two.container.ownerDocument.querySelector('input[name="tenant_required"]')).toBeTruthy();
	});

	it('offers the tenants once they arrive after the accounts', async () => {
		let arrive: (read: unknown) => void = () => {};
		const tenants = new Promise((resolve) => (arrive = resolve));
		const { getAllByRole, container } = render(UsersPage, { props: { data: { ...data(), tenants } as never, form: null as never } });
		await fireEvent.click(getAllByRole('button', { name: /new user/i })[0]);
		expect(container.ownerDocument.querySelector('#new-tenant')).toBeNull();
		// A create sent before they arrive still meets the tenant check.
		expect(container.ownerDocument.querySelector('input[name="tenant_required"]')).toBeTruthy();

		arrive({ ok: true, value: [{ slug: 'acme', name: 'Acme' }, { slug: 'globex', name: 'Globex' }] });
		await tenants;
		await tick();
		expect(container.ownerDocument.querySelector('#new-tenant')).toBeTruthy();
	});
});


describe('Users read failures', () => {
	it('says the accounts could not be read instead of inviting a first account', () => {
		const failed = { ok: false, gate: { state: 'error', message: 'Could not load the accounts.' } };
		const { container, queryByRole } = render(UsersPage, { props: props({ users: failed }) });

		expect(container.textContent).toContain('Could not load the accounts.');
		expect(container.textContent).not.toContain('No users yet');
		expect(queryByRole('button', { name: /new user/i })).toBeNull();
	});

	it('says in the create form that the tenants could not be read', async () => {
		const failed = { ok: false, gate: { state: 'unavailable' } };
		const { getAllByRole, container } = render(UsersPage, { props: props({ tenants: failed }) });
		await fireEvent.click(getAllByRole('button', { name: /new user/i })[0]);

		expect(container.ownerDocument.body.textContent).toContain('Could not load the tenants');
	});
});

describe('Users role filter', () => {
	it('offers the roles as links that keep the search and the page size', () => {
		appState.page.url = new URL('http://localhost/admin/users?q=ada&limit=100&offset=100');
		const { getByRole } = render(UsersPage, { props: props({ q: 'ada' }) });
		appState.page.url = new URL('http://localhost/');

		expect(getByRole('link', { name: 'Super admin' }).getAttribute('href')).toBe('/admin/users?q=ada&limit=100&role=super_admin');
		expect(getByRole('link', { name: 'All' }).getAttribute('href')).toBe('/admin/users?q=ada&limit=100');
	});

	it('keeps the search and the role on the pager', () => {
		const { container } = render(UsersPage, { props: props({ q: 'ada', role: 'editor', hasMore: true }) });
		expect(container.querySelector('a[href="/admin/users?role=editor&q=ada&limit=25&offset=25"]')).toBeTruthy();
	});

	it('offers to clear filters that match nothing, rather than offering a first account', () => {
		const { container } = render(UsersPage, { props: props({ users: [], q: 'nobody' }) });
		expect(container.textContent).toContain('No users match these filters');
		expect(container.textContent).not.toContain('No users yet');
		expect(container.querySelector('a[href="/admin/users"]')?.textContent?.trim()).toBe('Clear filters');
	});
});

describe('Users admin seat refusal', () => {
	// The refusal comes back while the drawer is open, as a submit's does.
	it('shows the seat count and a button to where more seats are bought', async () => {
		const link = 'https://shop.example.com/pricing?plan=basic&utm_source=admin&utm_medium=product&utm_campaign=admin.seats';
		const refused = { kind: 'cap', cap: 'admin.seats', limit: 3, current: 3, upgradeUrl: link };
		const rendered = render(UsersPage, { props: { data: data() as never, form: null as never } });
		await fireEvent.click(rendered.getAllByRole('button', { name: /new user/i })[0]);
		await rendered.rerender({
			data: data() as never,
			form: { action: 'create', error: 'Every admin seat is taken.', refused } as never,
		});

		const dialog = within(rendered.container.ownerDocument.body.querySelector('[role="dialog"]') as HTMLElement);
		expect(dialog.getByText(/You're using 3 of 3,/)).toBeTruthy();
		expect(dialog.getByText(/A license that allows more lifts the limit\./)).toBeTruthy();
		const more = dialog.getByRole('link', { name: 'View the plan' });
		expect(more.getAttribute('href')).toBe(link);
		expect(more.getAttribute('target')).toBe('_blank');
	});
});

describe('accounts a tenant identity provider created', () => {
	it('marks them in words a tenant admin reads, and only them', () => {
		const [local, password] = accounts(2);
		const { getAllByRole } = render(UsersPage, {
			props: props({ users: [{ ...local, tenant_local: true }, { ...password, tenant_local: false }] }),
		});

		const rows = getAllByRole('row').slice(1);
		expect(within(rows[0]).queryByText('Signs in through your identity provider')).not.toBeNull();
		expect(within(rows[1]).queryByText('Signs in through your identity provider')).toBeNull();
	});

	it('shows the address the account signs in with', () => {
		const [local] = accounts(1);
		const { getAllByRole } = render(UsersPage, {
			props: props({ users: [{ ...local, email: 'pat@acme.example', tenant_local: true }] }),
		});

		expect(within(getAllByRole('row')[1]).queryByText('pat@acme.example')).not.toBeNull();
	});
});


describe('accounts waiting for approval', () => {
	const [waiting, locked, active] = accounts(3);
	const rows = [
		{ ...waiting, email: 'pat@acme.example', roles: [], disabled: true, tenant_local: true },
		{ ...locked, email: 'lee@acme.example', roles: ['editor'], disabled: true },
		active,
		// An erasure leaves the account disabled with no role, as a held sign-in is.
		{ ...accounts(1, 3)[0], email: 'erased-u3@localhost', roles: [], disabled: true },
	];
	// The sign-in plugin lists only the held sign-in.
	const listed = { users: rows, waiting: [waiting.id] };
	const dialog = () => document.body.querySelector('[role="dialog"]') as HTMLElement;
	const userForm = () => document.body.querySelector('#user-form') as HTMLFormElement;

	it('marks only the accounts the sign-in plugin lists as waiting', () => {
		const { getAllByRole } = render(UsersPage, { props: props(listed) });

		const [first, second, third, fourth] = getAllByRole('row').slice(1);
		expect(within(fourth).queryByText('Waiting for approval')).toBeNull();
		expect(within(fourth).queryByText('Disabled')).not.toBeNull();
		expect(within(first).queryByText('Waiting for approval')).not.toBeNull();
		expect(within(first).queryByText('Disabled')).toBeNull();
		expect(within(second).queryByText('Disabled')).not.toBeNull();
		expect(within(second).queryByText('Waiting for approval')).toBeNull();
		expect(within(third).queryByText('Waiting for approval')).toBeNull();
		expect(within(third).queryByText('Disabled')).toBeNull();
	});

	it('offers to approve a listed account and a disabled one with roles, and no other', async () => {
		const { queryByRole } = render(UsersPage, { props: props(listed) });

		expect(await rowActions('pat@acme.example')).toContain('Approve');
		expect(await rowActions('lee@acme.example')).toContain('Approve');
		expect(await rowActions('user2@b.co')).not.toContain('Approve');
		expect(await rowActions('erased-u3@localhost')).not.toContain('Approve');
	});

	it('marks nothing and offers no approval to a roleless account when nothing is listed', async () => {
		const { queryByRole, queryByText } = render(UsersPage, { props: props({ users: rows, waiting: [] }) });

		expect(queryByText('Waiting for approval')).toBeNull();
		expect(await rowActions('pat@acme.example')).not.toContain('Approve');
		expect(await rowActions('erased-u3@localhost')).not.toContain('Approve');
	});

	it('says when the list of waiting accounts could not be read', () => {
		const { getByText } = render(UsersPage, { props: props({ users: rows, waiting: [], waitingFailed: true }) });

		expect(getByText('Could not load which accounts wait for approval. Reload the page to try again.')).toBeTruthy();
	});

	it('puts a missing role on the Roles group as well as the top of the drawer', async () => {
		const failed = { action: 'approve', error: 'Check the highlighted field.', fields: { roles: 'Choose at least one role.' } };
		const { getByRole, rerender } = render(UsersPage, { props: { data: data(listed) as never, form: null as never } });
		await rowAction('pat@acme.example', 'Approve');
		await rerender({ data: data(listed) as never, form: failed as never });

		expect(dialog().textContent).toContain('Check the highlighted field.');
		const group = within(dialog()).getByRole('group', { name: /Roles/ });
		const described = (group.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '');
		expect(described.join(' ')).toContain('Choose at least one role.');
	});

	it('hides Edit roles on a waiting account and keeps it on a disabled one', async () => {
		const { queryByRole } = render(UsersPage, { props: props(listed) });

		expect(await rowActions('pat@acme.example')).not.toContain('Edit roles');
		expect(await rowActions('lee@acme.example')).toContain('Edit roles');
	});

	it('opens the approval of a waiting account with no role chosen', async () => {
		const { getByRole } = render(UsersPage, { props: props(listed) });

		await rowAction('pat@acme.example', 'Approve');
		await tick();

		expect(dialog().textContent).toContain('Approve pat@acme.example');
		expect(userForm().getAttribute('action')).toBe('?/approve');
		expect(new FormData(userForm()).getAll('roles')).toEqual([]);
		expect(within(dialog()).getByRole('button', { name: 'Approve' })).toBeTruthy();
	});

	it('only enables a disabled account that holds roles', async () => {
		const { getByRole } = render(UsersPage, { props: props(listed) });

		await rowAction('lee@acme.example', 'Approve');
		await tick();

		expect(userForm().getAttribute('action')).toBe('?/enable');
		expect(new FormData(userForm()).getAll('roles')).toEqual([]);
	});

	it('sends only the enable again after a failed enable saved the roles', async () => {
		const failed = { action: 'approve', error: 'Could not enable the account. Its roles were saved. Try again.', rolesSaved: true };
		const { getByRole, rerender } = render(UsersPage, { props: { data: data(listed) as never, form: null as never } });
		await rowAction('pat@acme.example', 'Approve');
		await rerender({ data: data(listed) as never, form: failed as never });

		expect(dialog().textContent).toContain('Could not enable the account. Its roles were saved. Try again.');
		expect(userForm().getAttribute('action')).toBe('?/enable');
		expect(new FormData(userForm()).getAll('roles')).toEqual([]);
	});

	it('draws a seat refusal inside the approval drawer', async () => {
		const refused = { kind: 'cap', cap: 'admin.seats', limit: 3, current: 3, upgradeUrl: 'https://shop.example.com/pricing?plan=basic&utm_source=admin&utm_medium=product&utm_campaign=admin.seats' };
		const { getByRole, rerender } = render(UsersPage, { props: { data: data(listed) as never, form: null as never } });
		await rowAction('pat@acme.example', 'Approve');
		await rerender({ data: data(listed) as never, form: { action: 'approve', error: 'Every admin seat is taken.', refused } as never });

		expect(within(dialog()).getByText(/You're using 3 of 3,/)).toBeTruthy();
		expect(within(dialog()).getByRole('link', { name: 'View the plan' })).toBeTruthy();
	});

	it('confirms an approval in a toast that names the account', async () => {
		const { getByRole } = render(UsersPage, { props: props(listed) });
		await rowAction('pat@acme.example', 'Approve');
		await tick();

		type After = (opts: { result: { type: string }; update: () => Promise<void>; formElement: HTMLFormElement }) => Promise<void>;
		const entry = forms.submits.find((f) => f.node === userForm())!;
		const after = (await (entry.submit as (input: unknown) => Promise<After>)({
			cancel: vi.fn(),
			formData: new FormData(userForm()),
			formElement: userForm(),
		})) as After;
		kit.toastSuccess.mockClear();
		await after({ result: { type: 'success' }, update: vi.fn(async () => {}), formElement: userForm() });

		expect(kit.toastSuccess).toHaveBeenCalledWith('Approved pat@acme.example. They can sign in now.');
	});
});

// The list printed the stored id ("super_admin") in the danger tone, so a
// page of super admins read as a page of errors.
describe('Users roles', () => {
	it('names each role in words', () => {
		const users = [{ ...accounts(1)[0], roles: ['super_admin', 'reviewer'] }];
		const { getAllByText, queryByText } = render(UsersPage, { props: props({ users }) });
		expect(getAllByText('Super admin').some((el) => el.closest('tbody'))).toBe(true);
		expect(getAllByText('reviewer').some((el) => el.closest('tbody'))).toBe(true);
		expect(queryByText('super_admin')).toBeNull();
	});
});

// Four bare icons with Delete red on every row read as a page of errors and
// named nothing until hovered. A row's actions sit in one menu, in words.
describe('Users row actions', () => {
	it('offers each row its actions in a menu, in words', async () => {
		render(UsersPage, { props: props({ users: accounts(1) }) });
		expect(await rowActions('user0@b.co')).toEqual(['Edit roles', 'Set password', 'Delete']);
		expect(screen.queryByRole('button', { name: 'Delete user0@b.co' })).toBeNull();
	});

	// The submit runs the row's own delete form, whose submit function asks
	// first (see the delete confirmation tests).
	it('submits the delete form of the row it was opened from', async () => {
		const submitted = vi.spyOn(HTMLFormElement.prototype, 'requestSubmit').mockImplementation(() => {});
		render(UsersPage, { props: props({ users: accounts(2) }) });
		await rowAction('user1@b.co', 'Delete');
		expect(submitted).toHaveBeenCalledTimes(1);
		const form = submitted.mock.contexts[0] as HTMLFormElement;
		expect(form.getAttribute('action')).toBe('?/delete');
		expect(new FormData(form).get('id')).toBe('u1');
		submitted.mockRestore();
	});
});

// A key goes on working after a set password ends its creator's sessions, so
// the page says which are left until the reader dismisses it.
describe('API keys left after a set password or a delete', () => {
	type After = (opts: { result: unknown; update: () => Promise<void>; formElement: HTMLFormElement }) => Promise<void>;
	const twoTenants = [{ slug: 't1', name: 'One' }, { slug: 'acme', name: 'Acme' }];

	async function setPassword(keysLeft: unknown, over: Record<string, unknown> = {}) {
		const rendered = render(UsersPage, { props: props({ users: accounts(1), ...over }) });
		await rowAction('user0@b.co', 'Set password');
		await tick();
		const node = document.body.querySelector<HTMLFormElement>('#password-form')!;
		const { submit } = forms.submits.find((f) => f.node === node)!;
		const after = (await (submit as (input: unknown) => Promise<After>)({ cancel: vi.fn(), formData: new FormData(node), formElement: node })) as After;
		await after({ result: { type: 'success', data: { ok: true, passkeysRemoved: 0, keysLeft } }, update: vi.fn(async () => {}), formElement: node });
		await tick();
		return rendered;
	}

	it('counts them, links to them and goes when dismissed', async () => {
		const { container, getByRole } = await setPassword({ state: 'found', count: 2, otherTenant: '' });
		expect(container.textContent).toContain('2 active API keys user0@b.co created are not revoked');
		expect(getByRole('link', { name: 'Review the keys' }).getAttribute('href')).toBe('/admin/api-keys?created_by=u0&status=active');
		await fireEvent.click(getByRole('button', { name: 'Close' }));
		expect(container.textContent).not.toContain('not revoked');
	});

	it('names the tenant when the keys are not in this one', async () => {
		const { container, queryByRole } = await setPassword({ state: 'found', count: 1, otherTenant: 'acme' });
		expect(container.textContent).toContain('1 active API key user0@b.co created is not revoked');
		expect(container.textContent).toContain('Sign in to the tenant acme to review them');
		expect(queryByRole('link', { name: 'Review the keys' })).toBeNull();
	});

	it('says when the keys could not be checked, and nothing when there are none', async () => {
		const failed = await setPassword({ state: 'failed', otherTenant: '' });
		expect(failed.container.textContent).toContain('Could not check the API keys of user0@b.co');
		expect(failed.queryByRole('link', { name: 'Review the keys' })).not.toBeNull();
		cleanup();
		forms.submits.length = 0;
		const none = await setPassword(null);
		expect(none.container.textContent).not.toContain('API key');
	});

	it('links to no list when the keys it could not check are in another tenant', async () => {
		const { container, queryByRole } = await setPassword({ state: 'failed', otherTenant: 'acme' });
		expect(container.textContent).toContain('Sign in to the tenant acme to review them');
		expect(queryByRole('link', { name: 'Review the keys' })).toBeNull();
	});

	it('says the other tenants were not checked on an install with several', async () => {
		const none = await setPassword(null, { tenants: twoTenants });
		expect(none.container.textContent).toContain('user0@b.co may have API keys left');
		expect(none.container.textContent).toMatch(/names it as the creator\. Older keys name no creator, and the\s+other tenants were not checked/);
		cleanup();
		forms.submits.length = 0;
		const found = await setPassword({ state: 'found', count: 1, otherTenant: '' }, { tenants: twoTenants });
		expect(found.container.textContent).toContain("Only the account's own tenant was checked");
		cleanup();
		forms.submits.length = 0;
		const failed = await setPassword({ state: 'failed', otherTenant: '' }, { tenants: twoTenants });
		expect(failed.container.textContent).toContain('any other tenant the account worked in too');
		expect(failed.container.textContent).not.toContain('was checked');
	});

	it('mentions no other tenant on an install with one', async () => {
		const { container } = await setPassword(null, { tenants: [twoTenants[0]] });
		expect(container.textContent).not.toContain('API key');
	});

	it('keeps the notice on screen while a reload streams the tenants again', async () => {
		const { container, rerender } = await setPassword(null, { tenants: twoTenants });
		await rerender(props({ users: accounts(1), tenants: new Promise(() => {}) }));
		expect(container.textContent).toContain('user0@b.co may have API keys left');
	});

	it('shows a count while the tenants still load, and adds the note when they cannot be read', async () => {
		const pending = await setPassword({ state: 'found', count: 2, otherTenant: '' }, { tenants: new Promise(() => {}) });
		expect(pending.container.textContent).toContain('2 active API keys user0@b.co created are not revoked');
		cleanup();
		forms.submits.length = 0;
		const lost = Promise.reject(new Error('connection lost'));
		lost.catch(() => {});
		const failed = await setPassword({ state: 'found', count: 2, otherTenant: '' }, { tenants: lost });
		await vi.waitFor(() => expect(failed.container.textContent).toContain("Only the account's own tenant was checked"));
	});

	it('shows one notice for an account written twice before the tenants arrive', async () => {
		let arrive = (_: unknown) => {};
		const tenants = new Promise((resolve) => (arrive = resolve));
		const { container } = await setPassword({ state: 'found', count: 2, otherTenant: '' }, { tenants });
		await remove(container, 0, { state: 'found', count: 1, otherTenant: '' });
		arrive({ ok: true, value: twoTenants });
		await vi.waitFor(() => expect(container.textContent).toContain("Only the account's own tenant was checked"));
		expect(container.textContent).toContain('1 active API key user0@b.co created is not revoked');
		expect(container.textContent).not.toContain('2 active API keys');
	});

	async function remove(container: HTMLElement, row: number, keysLeft: unknown) {
		const node = container.querySelectorAll<HTMLFormElement>('form[action="?/delete"]')[row];
		expect(new FormData(node).get('tenant_id')).toBe('t1');
		const { submit } = forms.submits.find((f) => f.node === node)!;
		const after = await (submit as (input: unknown) => Promise<After>)({ cancel: vi.fn(), formData: new FormData(node), formElement: node });
		await after({ result: { type: 'success', data: { ok: true, keysLeft } }, update: vi.fn(async () => {}), formElement: node });
		await tick();
	}

	it('keeps the notice of one account when the next is deleted', async () => {
		const { container } = render(UsersPage, { props: props({ users: accounts(2) }) });
		await remove(container, 0, { state: 'found', count: 3, otherTenant: '' });
		await remove(container, 1, null);
		expect(container.textContent).toContain('3 active API keys user0@b.co created are not revoked');
	});

	it('names the keys a deleted account leaves', async () => {
		const { container, getByRole } = render(UsersPage, { props: props({ users: accounts(1) }) });
		await remove(container, 0, { state: 'found', count: 1, otherTenant: '' });
		expect(container.textContent).toContain('1 active API key user0@b.co created is not revoked');
		expect(container.textContent).toContain('Deleting an account does not revoke API keys');
		expect(getByRole('link', { name: 'Review the keys' }).getAttribute('href')).toBe('/admin/api-keys?created_by=u0&status=active');
	});
});
