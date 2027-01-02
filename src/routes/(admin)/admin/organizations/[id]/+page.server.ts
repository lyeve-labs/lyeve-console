import type { PageServerLoad, Actions } from './$types';
import { error, fail, redirect } from '@sveltejs/kit';
import { ApiError } from '@lyeve-labs/client';
import { authedClient, loadUser, requireRole } from '#lib/server/authz.ts';
import { actionFailure, readOnlyFailure, tagged } from '#lib/server/action-error.ts';
import { asked } from '#lib/server/asked.ts';
import { readError } from '#lib/server/read-error.ts';
import { section } from '#lib/api/gate.ts';
import { pageWindow, pastEndOffset, withOffset } from '#lib/api/list.ts';
import {
	accountsByAddress,
	addToOrganization,
	findOrganization,
	listOrganizationAccounts,
	removeFromOrganization,
} from '#lib/api/organizations.ts';
import { couldNotLoad } from '#lib/outage.ts';
import { ORGANIZATIONS_ABSENT, ORGANIZATION_ADMINS, ORGANIZATION_GONE, openedBy } from '../access';

const DEFAULT_LIMIT = 50;
/** The most rows the engine puts in one page. It cuts a larger request short without saying so. */
const MAX_LIMIT = 500;

const ADD_FAILED = 'Could not add the account. Try again.';

export const load: PageServerLoad = async (event) => {
	const user = openedBy(await loadUser(event));
	const client = authedClient(event);
	const { limit, offset } = pageWindow(event.url, DEFAULT_LIMIT, MAX_LIMIT);
	const [organization, accounts] = await Promise.all([
		findOrganization(client, event.params.id).catch((err: unknown) => readError(err, ORGANIZATIONS_ABSENT)),
		section(listOrganizationAccounts(client, event.params.id, limit, offset), couldNotLoad("this organization's accounts")),
	]);
	if (!organization) error(404, ORGANIZATION_GONE);
	if (accounts.ok) {
		const back = pastEndOffset(accounts.value.rows.length, limit, offset, accounts.value.total);
		if (back !== null) redirect(307, withOffset(event.url, back));
	}
	return { organization, accounts, limit, offset, findsEveryAccount: user.roles.includes('super_admin') };
};

/** A refused address, on its field. */
function refusedEmail(status: number, message: string) {
	return fail(status, { action: 'add', error: 'Check the highlighted fields.', fields: { email: message } });
}

export const actions: Actions = {
	add: async (event) => {
		const user = await requireRole(event, ORGANIZATION_ADMINS);
		const email = String((await event.request.formData()).get('email') ?? '').trim();
		if (!email) return refusedEmail(400, 'Enter an email address.');
		const client = authedClient(event);
		const missing = user.roles.includes('super_admin')
			? 'No account in this tenant uses this address.'
			: 'No member of your sites uses this address. Ask a super admin to add any other account.';
		try {
			const found = await accountsByAddress(client, user, email);
			if (found.length === 0) return refusedEmail(404, missing);
			// Adding the wrong one would show a stranger the organization's entries.
			if (found.length > 1) return refusedEmail(409, 'More than one account uses this address, so it cannot be added here.');
			await addToOrganization(client, event.params.id, found[0]);
			return;
		} catch (err) {
			if (!(err instanceof ApiError && err.status === 404)) return tagged('add', actionFailure(err, ADD_FAILED));
		}
		// The engine answers 404 for an account outside the tenant and for an
		// organization deleted meanwhile, so a second read tells which.
		try {
			if (await findOrganization(client, event.params.id)) return refusedEmail(404, missing);
			return fail(404, { action: 'add', error: ORGANIZATION_GONE });
		} catch (err) {
			// The engine refused the add already, so nothing can have changed.
			return tagged('add', readOnlyFailure(err, ADD_FAILED));
		}
	},

	remove: asked(
		{
			question: 'Remove this account from this organization?',
			detail: "It stops reading the organization's entries immediately. The account itself stays.",
			label: 'Remove',
		},
		async (event) => {
			await requireRole(event, ORGANIZATION_ADMINS);
			const account = String((await event.request.formData()).get('account') ?? '');
			try {
				await removeFromOrganization(authedClient(event), event.params.id, account);
			} catch (err) {
				if (err instanceof ApiError && err.status === 404) {
					return fail(404, { action: 'remove', error: 'This account is no longer in this organization.' });
				}
				return tagged('remove', actionFailure(err, 'Could not remove the account. Try again.'));
			}
		},
	),
};
