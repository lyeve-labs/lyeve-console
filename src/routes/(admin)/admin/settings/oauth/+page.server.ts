import type { PageServerLoad, Actions } from './$types';
import { listOAuthProviders, createOAuthProvider, updateOAuthProvider, deleteOAuthProvider } from '@lyeve-labs/client-rest';
import { authedClient, loadUser, requireRole } from '#lib/server/authz.ts';
import { error } from '@sveltejs/kit';
import { actionFailure, tagged } from '#lib/server/action-error.ts';
import { section } from '#lib/api/gate.ts';
import { asked } from '#lib/server/asked.ts';
import { confirmWhenAsked } from '#lib/server/confirm-when-asked.ts';

export const load: PageServerLoad = async (event) => {
	const user = await loadUser(event);
	if (!user.roles.includes('super_admin')) error(403, 'Only a super admin can open this page.');
	const client = authedClient(event);
	const providers = await section(
		listOAuthProviders(client),
		'Could not load OAuth providers.'
	);
	return { providers };
};

export const actions: Actions = {
	create: async (event) => {
		await requireRole(event, ['super_admin']);
		const { request } = event;
		const form = await request.formData();
		const client = authedClient(event);

		const scopesRaw = form.get('scopes') as string;
		const defaultRolesRaw = form.get('default_roles') as string;

		const failed = await confirmWhenAsked(form, 'create', (answer) =>
			createOAuthProvider(
				{
					...answer,
					name: (form.get('name') as string) ?? '',
					client_id: (form.get('client_id') as string) ?? '',
					client_secret: (form.get('client_secret') as string) ?? '',
					issuer_url: (form.get('issuer_url') as string) ?? '',
					scopes: scopesRaw ? scopesRaw.split(',').map((s) => s.trim()).filter(Boolean) : ['openid', 'email', 'profile'],
					roles_claim: (form.get('roles_claim') as string) || 'roles',
					// An empty field sends no list, so no role is chosen for the
					// people who sign in through the provider. The client's type
					// still requires one, which the engine does not.
					default_roles: defaultRolesRaw ? defaultRolesRaw.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
					enabled: form.get('enabled') === 'true',
				} as Parameters<typeof createOAuthProvider>[0],
				client,
			), 'Could not create the provider. Try again.');
		return failed ?? { success: true };
	},

	update: async (event) => {
		await requireRole(event, ['super_admin']);
		const { request } = event;
		const form = await request.formData();
		const client = authedClient(event);
		const id = form.get('id') as string;

		const scopesRaw = form.get('scopes') as string;
		// The form posts the default roles only when an edit changed them, so
		// a posted empty field clears them and an absent one leaves them alone.
		const defaultRolesRaw = form.get('default_roles') as string | null;
		const secret = form.get('client_secret') as string;

		const payload: Record<string, unknown> = {
			name: form.get('name'),
			client_id: form.get('client_id'),
			issuer_url: form.get('issuer_url'),
			scopes: scopesRaw ? scopesRaw.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
			roles_claim: (form.get('roles_claim') as string) || 'roles',
			default_roles: defaultRolesRaw === null ? undefined : defaultRolesRaw.split(',').map((s) => s.trim()).filter(Boolean),
			enabled: form.get('enabled') === 'true',
		};
		if (secret) payload['client_secret'] = secret;

		const failed = await confirmWhenAsked(
			form,
			'update',
			(answer) => updateOAuthProvider(id, { ...payload, ...answer } as Parameters<typeof updateOAuthProvider>[1], client),
			'Could not save the provider. Try again.',
		);
		return failed ?? { success: true };
	},

	delete: asked(
		{
			question: 'Delete this provider?',
			detail: 'People who sign in through it can no longer sign in this way.',
			label: 'Delete',
		},
		async (event) => {
			await requireRole(event, ['super_admin']);
			const { request } = event;
			const form = await request.formData();
			const client = authedClient(event);
			const id = form.get('id') as string;
			try {
				await deleteOAuthProvider(id, client);
			} catch (e: unknown) {
				return tagged('delete', actionFailure(e, 'Could not delete the provider. Try again.'));
			}
			return { success: true };
		},
	),
};

