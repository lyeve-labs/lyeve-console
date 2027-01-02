import type { PageServerLoad, Actions } from './$types';
import { fail } from '@sveltejs/kit';
import { authedClient, requireRole } from '#lib/server/authz.ts';
import { actionError, actionFailure, readOnlyFailure } from '#lib/server/action-error.ts';
import { PLUGIN } from '#lib/plugin-names.ts';
import { notRunning } from '#lib/plugins.ts';
import {
	createProvider,
	deleteProvider,
	providerBodyFrom,
	readHealth,
	updateProvider,
	listProviders,
	testMessage,
	testPassed,
	testProvider,
	type ProviderHealth,
	type StorageProvider,
} from '#lib/api/storage.ts';
import { type Gate, GATE_OK, gateOf } from '#lib/api/gate.ts';
import { rowsOf } from '#lib/api/list.ts';
import { asked } from '#lib/server/asked.ts';

export const load: PageServerLoad = async (event) => {
	const { plugins, user } = await event.parent();
	// Creating and changing a provider is super admin only on the engine, so
	// the form is offered to super admins only.
	const canConfigure = (user?.roles ?? []).includes('super_admin');

	const client = authedClient(event);
	let providers: StorageProvider[] = [];
	let health: ProviderHealth[] | null = null;
	let region = '';
	let tenant: string | null = null;
	// The shell says why the page is unavailable while its plugin does not run.
	let gate: Gate = notRunning(plugins, PLUGIN.storage) ? { state: 'absent' } : GATE_OK;
	if (gate.state === 'ok') {
		try {
			// The list still shows without the health report, and the page says
			// the report is missing.
			const [list, report] = await Promise.all([listProviders(client), readHealth(client).catch(() => null)]);
			providers = rowsOf(list);
			health = report?.providers ?? null;
			region = report?.region ?? '';
			tenant = report?.tenant ?? null;
		} catch (err) {
			gate = gateOf(err, 'Could not load storage providers.');
		}
	}

	return { providers, health, region, tenant, gate, canConfigure };
};

export const actions: Actions = {
	// The test route answers 200 for a provider that failed its ping too, so
	// only an explicit healthy in the body is a pass.
	test: async (event) => {
		await requireRole(event, ['admin', 'super_admin']);
		const client = authedClient(event);
		const form = await event.request.formData();
		const id = String(form.get('id') ?? '');
		if (!id) return fail(400, { error: 'This form is missing its provider. Reload the page and try again.' });
		try {
			const result = await testProvider(client, id);
			if (!testPassed(result)) {
				return fail(400, { error: `The provider test failed: ${testMessage(result)}` });
			}
			return { tested: id };
		} catch (err) {
			const failed = readOnlyFailure(err, 'Could not test the provider. Try again.');
			return fail(failed.status, failed.data);
		}
	},

	create: async (event) => {
		await requireRole(event, ['super_admin']);
		const parsed = providerBodyFrom(await event.request.formData(), true);
		if ('error' in parsed) return fail(400, { action: 'create', providerError: parsed.error });
		try {
			const created = await createProvider(authedClient(event), parsed.body);
			return { saved: created.name ?? parsed.body.name };
		} catch (err) {
			return fail(400, { action: 'create', providerError: actionError(err, 'Could not create the provider. Try again.') });
		}
	},

	update: async (event) => {
		await requireRole(event, ['super_admin']);
		const form = await event.request.formData();
		const id = String(form.get('id') ?? '');
		if (!id) return fail(400, { action: 'update', providerError: 'This form is missing its provider. Reload the page and try again.' });
		const parsed = providerBodyFrom(form, false);
		if ('error' in parsed) return fail(400, { action: 'update', providerError: parsed.error });
		try {
			await updateProvider(authedClient(event), id, parsed.body);
			return { saved: parsed.body.name };
		} catch (err) {
			return fail(400, { action: 'update', providerError: actionError(err, 'Could not save the provider. Try again.') });
		}
	},

	delete: asked(
		{
			question: 'Delete this provider?',
			detail: 'Files already stored there stay where they are, but this engine can no longer read them.',
			label: 'Delete',
		},
		async (event) => {
			await requireRole(event, ['super_admin']);
			const client = authedClient(event);
			const form = await event.request.formData();
			const id = String(form.get('id') ?? '');
			if (!id) return fail(400, { error: 'This form is missing its provider. Reload the page and try again.' });
			try {
				await deleteProvider(client, id);
			} catch (err) {
				const failed = actionFailure(err, 'Could not delete the provider. Try again.');
				return fail(failed.status, failed.data);
			}
			return { removed: id };
		},
	),
};
