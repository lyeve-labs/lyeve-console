import type { PageServerLoad, Actions } from './$types';
import { fail, redirect } from '@sveltejs/kit';
import { authedClient, requireRole } from '#lib/server/authz.ts';
import { actionFailure, tagged } from '#lib/server/action-error.ts';
import { PLUGIN } from '#lib/plugin-names.ts';
import { notRunning } from '#lib/plugins.ts';
import {
	MIN_TOKEN_LENGTH,
	createProvider,
	deleteProvider,
	deprovisionAction,
	listProviders,
	rotateToken,
	type ScimProvider,
} from '#lib/api/scim.ts';
import { type Gate, GATE_OK, gateOf, section } from '#lib/api/gate.ts';
import { pageOf, pageWindow, pastEndOffset, searchOf, withOffset } from '#lib/api/list.ts';
import { listProviders as listSamlProviders } from '#lib/api/saml.ts';
import { asked } from '#lib/server/asked.ts';
import { mfaEnrolled, stepUpAnswer, stepUpFailure, type StepUpStep } from '#lib/api/step-up.ts';

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

/**
 * The SAML providers a new connection can be linked to. Off when SAML does
 * not run or is not enabled here, so the form offers no link it cannot make,
 * and failed when the read did not answer, so an outage never reads as none.
 */
export type SamlLink =
	| { state: 'ok'; providers: { id: string; name: string }[] }
	| { state: 'off' }
	| { state: 'failed' };

const SAML_OFF_STATES = new Set(['absent', 'locked', 'full', 'forbidden']);

async function samlLink(event: Parameters<PageServerLoad>[0], plugins: Parameters<typeof notRunning>[0]): Promise<SamlLink> {
	if (notRunning(plugins, PLUGIN.saml)) return { state: 'off' };
	try {
		const page = await listSamlProviders(authedClient(event), MAX_LIMIT, 0);
		return { state: 'ok', providers: (page.data ?? []).map((p) => ({ id: p.id, name: p.name })) };
	} catch (err) {
		return SAML_OFF_STATES.has(gateOf(err, 'Could not load identity providers.').state) ? { state: 'off' } : { state: 'failed' };
	}
}

export const load: PageServerLoad = async (event) => {
	const { plugins } = await event.parent();
	const { limit, offset } = pageWindow(event.url, DEFAULT_LIMIT, MAX_LIMIT);
	const q = searchOf(event.url);

	// The shell says why the page is unavailable while its plugin does not run.
	if (notRunning(plugins, PLUGIN.scim)) {
		return {
			providers: [] as ScimProvider[],
			total: null as number | null,
			limit,
			offset,
			hasMore: false,
			q,
			gate: { state: 'absent' } as Gate,
			saml: { state: 'off' } as SamlLink,
			mfaEnrolled: false,
		};
	}

	const client = authedClient(event);
	const read = await section(
		listProviders(client, limit + 1, offset, q).then((res) => pageOf(res, limit, offset)),
		'Could not load SCIM connections.',
	);
	if (read.ok) {
		const back = pastEndOffset(read.value.rows.length, limit, offset, read.value.total);
		if (back !== null) redirect(307, withOffset(event.url, back));
	}

	const [saml, mfa] = await Promise.all([
		read.ok ? samlLink(event, plugins) : Promise.resolve({ state: 'off' } as SamlLink),
		mfaEnrolled(client),
	]);
	return {
		providers: read.ok ? read.value.rows : [],
		total: read.ok ? read.value.total : null,
		limit,
		offset,
		hasMore: read.ok && read.value.hasMore,
		q,
		gate: read.ok ? GATE_OK : read.gate,
		saml,
		// Which confirmation creating a connection or rotating its token asks for.
		mfaEnrolled: mfa,
	};
};

/**
 * The engine's refusal of the person's confirmation, on its field, or null
 * for any other refusal.
 */
function confirmationRefused(err: unknown, step: StepUpStep, action: string) {
	const refused = stepUpFailure(err, step);
	if (!refused) return null;
	return fail(refused.status, { action, error: 'Check the highlighted fields.', fields: { step_up: refused.message }, needsMfa: refused.needsMfa });
}

export const actions: Actions = {
	create: async (event) => {
		await requireRole(event, ['super_admin']);
		const client = authedClient(event);
		const form = await event.request.formData();

		const name = String(form.get('name') ?? '').trim();
		const token = String(form.get('bearer_token') ?? '');
		const action = deprovisionAction(String(form.get('deprovision_action') ?? 'disable'));

		if (!name) return fail(400, { action: 'create', error: 'Enter a name for the connection.' });
		if (token.length < MIN_TOKEN_LENGTH) {
			return fail(400, {
				action: 'create',
				error: `Enter a token of at least ${MIN_TOKEN_LENGTH} characters. It is the only thing protecting a route that creates and deletes accounts.`,
			});
		}
		if (!action) return fail(400, { action: 'create', error: 'Choose what happens to a deprovisioned account.' });
		const samlProvider = String(form.get('saml_provider_id') ?? '').trim();
		// The token outlives the session, so the person confirms it is them.
		const answer = stepUpAnswer(form);
		if ('missing' in answer) {
			return fail(400, { action: 'create', error: 'Check the highlighted fields.', fields: { step_up: answer.missing }, needsMfa: answer.step === 'mfa_code' });
		}

		try {
			await createProvider(client, {
				...answer.body,
				name,
				bearer_token: token,
				deprovision_on_delete: form.get('deprovision_on_delete') === 'true',
				deprovision_action: action,
				...(samlProvider ? { saml_provider_id: samlProvider } : {}),
			});
		} catch (err) {
			const refused = confirmationRefused(err, answer.step, 'create');
			if (refused) return refused;
			return tagged('create', actionFailure(err, 'Could not create the connection. Try again.'));
		}
		return { saved: name };
	},

	rotate: async (event) => {
		await requireRole(event, ['super_admin']);
		const client = authedClient(event);
		const form = await event.request.formData();
		const id = String(form.get('id') ?? '');
		const token = String(form.get('new_token') ?? '');
		if (!id) return fail(400, { action: 'rotate', error: 'This form is missing its connection. Reload the page and try again.' });
		if (token.length < MIN_TOKEN_LENGTH) {
			return fail(400, {
				action: 'rotate',
				error: `Enter a token of at least ${MIN_TOKEN_LENGTH} characters. The old token stops working as soon as the new one is saved.`,
			});
		}
		const answer = stepUpAnswer(form);
		if ('missing' in answer) {
			return fail(400, { action: 'rotate', error: 'Check the highlighted fields.', fields: { step_up: answer.missing }, needsMfa: answer.step === 'mfa_code' });
		}
		try {
			await rotateToken(client, id, token, answer.body);
		} catch (err) {
			const refused = confirmationRefused(err, answer.step, 'rotate');
			if (refused) return refused;
			return tagged('rotate', actionFailure(err, 'Could not rotate the token. Try again.'));
		}
		return { rotated: id };
	},

	delete: asked(
		{
			question: 'Delete this SCIM connection?',
			detail: 'The identity provider stops being able to create or remove accounts here. Accounts it already created are left as they are.',
			label: 'Delete',
		},
		async (event) => {
			await requireRole(event, ['super_admin']);
			const client = authedClient(event);
			const form = await event.request.formData();
			const id = String(form.get('id') ?? '');
			if (!id) return fail(400, { action: 'delete', error: 'This form is missing its connection. Reload the page and try again.' });
			try {
				await deleteProvider(client, id);
			} catch (err) {
				return tagged('delete', actionFailure(err, 'Could not delete the connection. Try again.'));
			}
			return { removed: id };
		},
	),
};
