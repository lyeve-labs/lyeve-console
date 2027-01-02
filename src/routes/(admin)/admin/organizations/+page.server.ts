import type { PageServerLoad, Actions } from './$types';
import { fail, redirect, type ActionFailure } from '@sveltejs/kit';
import { ApiError } from '@lyeve-labs/client';
import { authedClient, loadUser, requireRole } from '#lib/server/authz.ts';
import { actionFailure, tagged } from '#lib/server/action-error.ts';
import { asked } from '#lib/server/asked.ts';
import { section } from '#lib/api/gate.ts';
import { pageWindow, pastEndOffset, withOffset } from '#lib/api/list.ts';
import { createOrganization, deleteOrganization, listOrganizations, renameOrganization } from '#lib/api/organizations.ts';
import { couldNotLoad } from '#lib/outage.ts';
import { ORGANIZATION_ADMINS, ORGANIZATION_GONE, openedBy } from './access';

const DEFAULT_LIMIT = 50;
/** The most rows the engine puts in one page. It cuts a larger request short without saying so. */
const MAX_LIMIT = 500;

/** The longest name the engine accepts, in characters. */
const MAX_NAME = 200;

export const load: PageServerLoad = async (event) => {
	openedBy(await loadUser(event));
	const { limit, offset } = pageWindow(event.url, DEFAULT_LIMIT, MAX_LIMIT);
	const read = await section(listOrganizations(authedClient(event), limit, offset), couldNotLoad('the organizations'));
	if (read.ok) {
		const back = pastEndOffset(read.value.rows.length, limit, offset, read.value.total);
		if (back !== null) redirect(307, withOffset(event.url, back));
	}
	return { organizations: read, limit, offset };
};

/** The name a form posted, or the failure that says what a name needs. */
function postedName(form: FormData, action: string): { name: string } | { failure: ActionFailure<{ action: string; error: string; fields: { name: string } }> } {
	const name = String(form.get('name') ?? '').trim();
	const problem = name === '' ? 'Enter a name.' : [...name].length > MAX_NAME ? `Use at most ${MAX_NAME} characters.` : null;
	if (problem === null) return { name };
	return { failure: fail(400, { action, error: 'Check the highlighted fields.', fields: { name: problem } }) };
}

const isStatus = (err: unknown, status: number) => err instanceof ApiError && err.status === status;

export const actions: Actions = {
	create: async (event) => {
		await requireRole(event, ORGANIZATION_ADMINS);
		const posted = postedName(await event.request.formData(), 'create');
		if ('failure' in posted) return posted.failure;
		try {
			await createOrganization(authedClient(event), posted.name);
		} catch (err) {
			return tagged('create', actionFailure(err, 'Could not create the organization. Try again.'));
		}
	},

	rename: async (event) => {
		await requireRole(event, ORGANIZATION_ADMINS);
		const form = await event.request.formData();
		const posted = postedName(form, 'rename');
		if ('failure' in posted) return posted.failure;
		try {
			await renameOrganization(authedClient(event), String(form.get('id') ?? ''), posted.name);
		} catch (err) {
			if (isStatus(err, 404)) return fail(404, { action: 'rename', error: ORGANIZATION_GONE });
			return tagged('rename', actionFailure(err, 'Could not rename the organization. Try again.'));
		}
	},

	delete: asked(
		{
			question: 'Delete this organization?',
			detail: 'Entries that belong to it are kept. This cannot be undone.',
			label: 'Delete',
		},
		async (event) => {
			await requireRole(event, ORGANIZATION_ADMINS);
			const form = await event.request.formData();
			try {
				await deleteOrganization(authedClient(event), String(form.get('id') ?? ''));
			} catch (err) {
				if (isStatus(err, 404)) return fail(404, { action: 'delete', error: ORGANIZATION_GONE });
				if (isStatus(err, 409)) {
					return fail(409, { action: 'delete', error: 'This organization still has accounts. Remove them before you delete it.' });
				}
				return tagged('delete', actionFailure(err, 'Could not delete the organization. Try again.'));
			}
		},
	),
};
