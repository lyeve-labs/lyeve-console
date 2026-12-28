// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Page from './+page.svelte';

vi.mock('$app/forms', () => ({ enhance: () => ({ destroy() {} }) }));

afterEach(cleanup);

const provider = (name: string, enabled = true, rolesApply = true) => ({
	id: name,
	name,
	client_id: `${name}-client`,
	issuer_url: `https://${name}.example.com`,
	scopes: ['openid', 'email'],
	roles_claim: 'roles',
	default_roles: ['editor'],
	default_roles_apply: rolesApply,
	enabled,
});

function setup(providers: ReturnType<typeof provider>[] | { ok: false; gate: unknown }, form: unknown = null) {
	const read = Array.isArray(providers) ? { ok: true, value: providers } : providers;
	return render(Page, { props: { data: { providers: read }, form } as never });
}

describe('OAuth providers page', () => {
	it('lists providers in a table with the sign-in path each one serves', () => {
		const { container, getByText } = setup([provider('google'), provider('github', false)]);
		expect(container.querySelectorAll('tbody tr')).toHaveLength(2);
		expect(getByText('/api/admin/auth/oauth/google')).toBeTruthy();
		expect(getByText('Disabled')).toBeTruthy();
	});

	it('names the API path in the form hint, where sign-in starts', async () => {
		const { getByRole, getByText } = setup([provider('google')]);
		await fireEvent.click(getByRole('button', { name: 'New provider' }));
		expect(getByText(/google gives \/api\/admin\/auth\/oauth\/google\./)).toBeTruthy();
	});

	it('narrows the list by name or issuer', async () => {
		const { container, getByPlaceholderText } = setup([provider('google'), provider('github')]);
		await fireEvent.input(getByPlaceholderText('Name, issuer or client ID'), { target: { value: 'git' } });
		expect(container.querySelectorAll('tbody tr')).toHaveLength(1);
	});

	it('says the providers could not be read instead of inviting a first one', () => {
		const { container, queryByRole } = setup({ ok: false, gate: { state: 'error', message: 'The OAuth providers could not be read.' } });
		expect(container.textContent).toContain('The OAuth providers could not be read.');
		expect(container.textContent).not.toContain('No OAuth providers yet');
		expect(queryByRole('button', { name: 'New provider' })).toBeNull();
	});

	it('opens a new provider with Enabled off, and an edit with the provider\'s own value', async () => {
		const { getByRole } = setup([provider('google')]);
		const enabledField = () => document.body.querySelector<HTMLInputElement>('form#provider-form input[name="enabled"]')?.value;
		await fireEvent.click(getByRole('button', { name: 'New provider' }));
		expect(enabledField()).toBe('false');
		await fireEvent.click(getByRole('button', { name: 'Edit google' }));
		expect(enabledField()).toBe('true');
	});

	const postedRoles = () => {
		const form = document.body.querySelector<HTMLFormElement>('form#provider-form');
		return form ? new FormData(form).getAll('default_roles') : null;
	};

	it('opens a new provider with no default roles', async () => {
		const { getByRole } = setup([provider('google')]);
		await fireEvent.click(getByRole('button', { name: 'New provider' }));
		expect(postedRoles()).toEqual(['']);
	});

	it('posts the default roles on an edit only once they change', async () => {
		const { getByRole } = setup([provider('google')]);
		await fireEvent.click(getByRole('button', { name: 'Edit google' }));
		expect(postedRoles()).toEqual([]);
		const field = document.body.querySelector<HTMLInputElement>('#provider-default-roles');
		await fireEvent.input(field!, { target: { value: 'editor, ' } });
		expect(postedRoles()).toEqual([]);
		await fireEvent.input(field!, { target: { value: 'viewer' } });
		expect(postedRoles()).toEqual(['viewer']);
	});

	it('posts an empty field once an edit clears the default roles', async () => {
		const { getByRole } = setup([provider('google')]);
		await fireEvent.click(getByRole('button', { name: 'Edit google' }));
		const field = document.body.querySelector<HTMLInputElement>('#provider-default-roles');
		expect(field!.value).toBe('editor');
		await fireEvent.input(field!, { target: { value: '' } });
		expect(postedRoles()).toEqual(['']);
	});

	it('shows no default roles where the stored ones grant nothing', async () => {
		const { container, getByRole } = setup([provider('google', true, false)]);
		expect(container.querySelector('tbody tr')?.textContent).not.toContain('editor');
		await fireEvent.click(getByRole('button', { name: 'Edit google' }));
		const field = document.body.querySelector<HTMLInputElement>('#provider-default-roles');
		expect(field!.value).toBe('');
		expect(postedRoles()).toEqual([]);
	});

	const drawerText = () => document.body.querySelector('form#provider-form')?.textContent ?? '';

	it('shows a refused save inside the open drawer', async () => {
		const { getByRole, rerender } = setup([provider('google')]);
		await fireEvent.click(getByRole('button', { name: 'New provider' }));
		await rerender({ data: { providers: { ok: true, value: [provider('google')] } }, form: { action: 'create', error: 'Could not create the provider. Try again.' } } as never);
		expect(drawerText()).toContain('Could not create the provider. Try again.');
	});

	it('leaves a newly opened drawer clean after a failed delete', async () => {
		const { container, getByRole } = setup([provider('google')], { action: 'delete', error: 'Could not delete the provider. Try again.' });
		expect(container.textContent).toContain('Could not delete the provider. Try again.');
		await fireEvent.click(getByRole('button', { name: 'New provider' }));
		expect(drawerText()).not.toContain('Could not delete');
	});

	it('shows a license refusal of a save in the drawer, not above the list', async () => {
		const refused = { kind: 'feature', feature: 'OAuth sign-in', plugin: 'oauth', upgradeUrl: '' };
		const { container, getByRole, rerender } = setup([provider('google')]);
		await fireEvent.click(getByRole('button', { name: 'New provider' }));
		await rerender({ data: { providers: { ok: true, value: [provider('google')] } }, form: { action: 'create', error: 'Not enabled.', refused } } as never);
		expect(drawerText()).toContain('Not included in your license');
		expect(container.textContent?.split('Your license does not include this.').length).toBe(2);
	});

});

describe('confirming a provider save', () => {
	const asked = (step: string) => ({ action: 'create', error: 'Confirm it is you, then save again.', fields: { step_up: 'Enter your current password.' }, step });

	it('shows no confirmation until the engine asks, and then the factor it asked for', async () => {
		const data = { providers: { ok: true, value: [provider('google')] } };
		const { getByRole, rerender } = setup([provider('google')]);
		await fireEvent.click(getByRole('button', { name: 'New provider' }));
		const field = (name: string) => document.body.querySelector(`#provider-form input[name="${name}"]`);
		expect(field('step')).toBeNull();
		await rerender({ data, form: asked('password') } as never);
		expect(field('current_password')).toBeTruthy();
		await rerender({ data, form: asked('mfa_code') } as never);
		expect(field('mfa_code')).toBeTruthy();
		expect(field('current_password')).toBeNull();
	});
});
