import type { Actions, PageServerLoad } from './$types';
import { error, fail } from '@sveltejs/kit';
import { ApiError } from '@lyeve-labs/client';
import { authedClient, keyClient, requireRole } from '#lib/server/authz.ts';
import { PLUGIN } from '#lib/plugin-names.ts';
import { notRunning, runs } from '#lib/plugins.ts';
import { forbiddenText, gateOf, GATE_OK, isOutage, section, type Gate, type Section } from '#lib/api/gate.ts';
import { bodyString, errorCodeOf } from '#lib/api/limits.ts';
import type { HttpClient } from '@lyeve-labs/client';
import { deleteAPIKey, getSchemas } from '@lyeve-labs/client-rest';
import { applySchemaPreset, readSchemaPresets } from '#lib/api/schema-preset-catalog.ts';
import {
	FORMS_PRESET,
	FORMS_TYPE,
	FORMS_TYPE_TAKEN,
	FORM_SUBMISSIONS,
	SUBMISSIONS_PUBLIC,
	formSchemaOptions,
	readFlowTargets,
	submissionsState,
	type FlowTargets,
	type FormSchemaOption,
	type FormSchemaRow,
	type SubmissionsState,
} from '#lib/api/form-destinations.ts';
import {
	LIFETIMES,
	SAID,
	WITHHELD,
	STATIC_SITES_REFUSED,
	FORM_KEY_SAID,
	SERVER_KEY_CREATORS,
	SERVER_KEY_ROLES,
	SERVER_KEY_SAID,
	SERVER_KEY_SCOPES,
	SITE_NOT_FOUND,
	bindServerKey,
	lacksRole,
	lacksSignIn,
	listServerKeys,
	namedServerKeys,
	pagesRefused,
	revokePreviousFormKey,
	serverKeyName,
	getSettings,
	listSites,
	saveSettings,
	showable,
	type ConnectionsGate,
	type ServerKey,
	type Settings,
	type SettingsPatch,
	type SiteOption,
} from '#lib/api/connected-editors.ts';
import { createKey } from '#lib/api/api-keys.ts';
import { OWNER_ROLES, isOwner, refusalSentence } from '../shared.server';
import { asked } from '#lib/server/asked.ts';
import { mfaEnrolled, stepUpAnswer, stepUpFailure } from '#lib/api/step-up.ts';

/** Every content type with what the form settings need of it. */
async function formSchemaRows(client: HttpClient): Promise<FormSchemaRow[]> {
	const rows = await getSchemas(client);
	return rows
		.filter((s) => !!s.name)
		.map((s) => ({
			name: s.name,
			label: s.display_name || s.name,
			publicDelivery: (s as { public_delivery?: unknown }).public_delivery === true,
			// Every type's id is unique, and no post writes one.
			hasUnique: (s.fields ?? []).some((f) => f.unique && !f.system),
		}));
}

/**
 * Whether forms may send to a type: it is not the builder's own, the
 * delivery API does not serve it, because anyone could read a visitor's post
 * there, and no field of it is unique, because a refused repeat would tell a
 * visitor the value is stored. The builder plugin refuses a save that names
 * any other type.
 */
function formsMaySendTo(row: FormSchemaRow): boolean {
	return !row.publicDelivery && !row.hasUnique && showable([row.name]).length > 0;
}

/** What a refused settings read means. A tenant the plugin is withheld from gets the area's own notice. */
function settingsGate(err: unknown): ConnectionsGate {
	if (err instanceof ApiError && err.status === 403 && errorCodeOf(err) === WITHHELD) return { state: 'withheld' };
	return gateOf(err, 'Could not load the builder settings.');
}

export const load: PageServerLoad = async (event) => {
	const { plugins, user } = await event.parent();
	// The settings route answers owners only, so nobody else opens the page.
	if (!isOwner(user?.roles)) error(403, forbiddenText('this page', OWNER_ROLES));

	// The shell says why the page is unavailable while its plugin does not run.
	if (notRunning(plugins, PLUGIN.builder)) {
		return {
			gate: { state: 'absent' } as ConnectionsGate,
			settings: null as Section<Settings> | null,
			schemas: [] as string[],
			schemasGate: null as Gate | null,
			formSchemas: [] as FormSchemaOption[],
			schemaLabels: {} as Record<string, string>,
			submissions: 'absent' as SubmissionsState,
			formsTypeTaken: false,
			flows: null as Section<FlowTargets> | null,
			formsPreset: null as Section<boolean> | null,
			sites: null as Section<SiteOption[]> | null,
			serverKeys: null as Section<ServerKey[]> | null,
			canCreateServerKey: false,
			canEditRules: false,
			mfaEnrolled: false,
		};
	}

	const client = authedClient(event);
	const schemas = section(formSchemaRows(client), 'Could not load content types. Pages keep showing the content types saved before.');
	// Without the flow plugin no flow can start, so forms send only to content types.
	const flows = runs(plugins, PLUGIN.flow) ? section(readFlowTargets(client), 'Could not load flows.') : null;
	// Without the schema plugin there is no preset to apply. A catalog that fails to load is said as a failure.
	const formsPreset = runs(plugins, PLUGIN.schema)
		? section(
				readSchemaPresets(client).then((c) => c.presets.some((p) => p.id === FORMS_PRESET)),
				'Could not load the content type presets.',
			)
		: null;
	const sites = section(listSites(client), 'Could not load sites. The static sites saved before stay as they are.');
	// A bound key deleted or revoked on the API keys page no longer works, so
	// the site is listed as having none. When the keys cannot be read, every
	// bound key is listed.
	const serverKeys = section(
		listServerKeys(client).then(async (bound) => {
			if (bound.length === 0) return bound;
			const live = await namedServerKeys(client, 'active').then(
				(keys) => new Map(keys.map((k) => [k.id, k])),
				() => null,
			);
			if (!live) return bound;
			return bound.flatMap((b) => {
				const key = live.get(b.key_id);
				return key ? [{ ...b, lacksRole: lacksRole(key), lacksSignIn: lacksSignIn(key) }] : [];
			});
		}),
		'Could not load server keys.',
	);
	const mfa = mfaEnrolled(client);
	const read = await section(getSettings(client), settingsGate);
	const schemaList = await schemas;
	// A tenant the plugin is withheld from is the page's gate, and every other
	// refusal stays on the settings.
	if (!read.ok && read.gate.state === 'withheld') {
		return {
			gate: read.gate as ConnectionsGate,
			settings: null,
			schemas: [] as string[],
			schemasGate: null,
			formSchemas: [] as FormSchemaOption[],
			schemaLabels: {} as Record<string, string>,
			submissions: 'absent' as SubmissionsState,
			formsTypeTaken: false,
			flows: null,
			formsPreset: null,
			sites: null,
			serverKeys: null,
			canCreateServerKey: false,
			canEditRules: false,
			mfaEnrolled: false,
		};
	}
	const rows = schemaList.ok ? schemaList.value : [];
	return {
		gate: GATE_OK as ConnectionsGate,
		settings: read as Section<Settings>,
		schemas: showable(rows.map((r) => r.name).sort()),
		schemasGate: schemaList.ok ? null : schemaList.gate,
		formSchemas: formSchemaOptions(rows.filter(formsMaySendTo).map(({ name, label }) => ({ name, label }))),
		schemaLabels: Object.fromEntries(rows.map((r) => [r.name, r.label])),
		submissions: submissionsState(rows),
		formsTypeTaken: rows.some((r) => r.name === FORMS_TYPE),
		flows: flows ? await flows : null,
		formsPreset: formsPreset ? await formsPreset : null,
		sites: await sites,
		serverKeys: await serverKeys,
		canCreateServerKey: SERVER_KEY_CREATORS.some((r) => user.roles.includes(r)),
		canEditRules: user.roles.includes('super_admin'),
		// Which confirmation creating a server key asks for.
		mfaEnrolled: await mfa,
	};
};

function setting(form: FormData): { field: string; patch?: SettingsPatch; error?: string } {
	const field = String(form.get('field') ?? '');
	switch (field) {
		case 'allowed': {
			const v = String(form.get('allowed') ?? '');
			if (v !== 'on' && v !== 'off') return { field, error: 'Choose On or Off.' };
			return { field, patch: { allowed: v === 'on' } };
		}
		// Everything but the switch saves together. A refusal names the field it lands on.
		case 'limits': {
			const lifetime = Number(form.get('lifetime_days'));
			if (!(LIFETIMES as readonly number[]).includes(lifetime)) {
				return { field: 'lifetime_days', error: 'Choose 30, 90 or 180 days.' };
			}
			const raw = String(form.get('writes_per_minute') ?? '').trim();
			const writes = Number(raw);
			if (!raw || !Number.isInteger(writes)) {
				return { field: 'writes_per_minute', error: 'Enter a whole number of writes a minute.' };
			}
			const patch: SettingsPatch = { lifetime_days: lifetime, writes_per_minute: writes };
			// A form whose schema list failed to load offered none, and must not clear them.
			if (form.get('schemas_offered')) patch.show_schemas = form.getAll('show_schemas').map(String).filter(Boolean);
			return { field, patch };
		}
		// Where forms may send. Only a list that loaded is saved, so a list that failed to load clears nothing.
		case 'forms': {
			const patch: SettingsPatch = {};
			if (form.get('form_schemas_offered')) patch.form_schemas = form.getAll('form_schemas').map(String).filter(Boolean);
			if (form.get('form_flows_offered')) patch.form_flows = form.getAll('form_flows').map(String).filter(Boolean);
			if (form.get('form_static_sites_offered')) {
				patch.form_static_sites = form.getAll('form_static_sites').map(String).filter(Boolean);
			}
			if (Object.keys(patch).length === 0) {
				return { field, error: 'This form is missing its setting. Reload the page and try again.' };
			}
			return { field, patch };
		}
		default:
			return { field: '', error: 'This form is missing its setting. Reload the page and try again.' };
	}
}

// No requireRole here. The engine answers the settings route for owners only.
export const actions: Actions = {
	// Applies the schema plugin's forms preset, unless its submissions type
	// exists already, and lets forms send to that type. The save keeps only
	// the allowed types forms may still send to, because the builder plugin
	// refuses the whole save over one that was deleted or opened to delivery.
	formsPreset: async (event) => {
		const client = authedClient(event);
		let created = false;
		try {
			const [rows, current] = await Promise.all([formSchemaRows(client), getSettings(client)]);
			const state = submissionsState(rows);
			if (state === 'public') return fail(409, { presetError: SUBMISSIONS_PUBLIC });
			if (state === 'absent') {
				if (rows.some((r) => r.name === FORMS_TYPE)) return fail(409, { presetError: FORMS_TYPE_TAKEN });
				try {
					await applySchemaPreset(client, FORMS_PRESET);
					created = true;
				} catch (e) {
					if (e instanceof ApiError && e.status === 404) return fail(404, { presetMissing: true });
					if (e instanceof ApiError && e.status === 409) return fail(409, { presetError: FORMS_TYPE_TAKEN });
					throw e;
				}
			}
			const allowed = current.form_schemas ?? [];
			if (allowed.includes(FORM_SUBMISSIONS)) return { presetApplied: { created, settings: current } };
			const still = allowed.filter((n) => rows.some((r) => r.name === n && formsMaySendTo(r)));
			const settings = await saveSettings(client, { form_schemas: [...still, FORM_SUBMISSIONS] });
			return { presetApplied: { created, settings } };
		} catch (e) {
			const status = e instanceof ApiError ? e.status : 503;
			// The types exist now, so the page reloads its data and offers to allow them.
			if (created) {
				const presetError = isOutage(e)
					? 'The Forms and Form submissions content types were created. Check whether Form submissions is ticked below, then try again.'
					: `The Forms and Form submissions content types were created, but forms cannot send to Form submissions yet. ${refusalSentence(e, 'Try again.')}`;
				return fail(isOutage(e) ? 503 : status, { presetCreated: true, presetError });
			}
			if (isOutage(e)) return fail(503, { presetError: SAID.settingOutage });
			const why = refusalSentence(e, 'Could not set up form submissions. Try again.');
			return fail(status, { presetError: why });
		}
	},

	// Revokes the key a site's last production build replaced. A site the tenant
	// does not hold is the plugin's own 404, and any other 404 or a 405 is
	// the engine's answer for a route a plugin from before this one lacks.
	revokeFormKey: asked(
		{ question: "Revoke this site's previous form signing key?", detail: FORM_KEY_SAID.detail, label: FORM_KEY_SAID.label },
		async (event) => {
			const site = String((await event.request.formData()).get('site') ?? '').trim();
			if (!site) return fail(400, { formKeyError: FORM_KEY_SAID.chooseSite });
			try {
				const { status } = await revokePreviousFormKey(authedClient(event), site);
				// A plugin from before `none` answers `revoked` even when no previous key was in its hour.
				if (status === 'revoked' || status === 'none') return { formKeyRevoked: { site, status } };
				return fail(502, { formKeyError: FORM_KEY_SAID.failed });
			} catch (e) {
				if (e instanceof ApiError && e.status === 404) {
					const gone = errorCodeOf(e) === SITE_NOT_FOUND;
					return fail(404, { formKeyError: gone ? FORM_KEY_SAID.siteGone : FORM_KEY_SAID.tooOld });
				}
				if (e instanceof ApiError && e.status === 405) return fail(405, { formKeyError: FORM_KEY_SAID.tooOld });
				if (isOutage(e)) return fail(503, { formKeyError: FORM_KEY_SAID.unconfirmed });
				return fail(e instanceof ApiError ? e.status : 400, { formKeyError: refusalSentence(e, FORM_KEY_SAID.failed) });
			}
		},
		(form) => !!String(form.get('site') ?? '').trim(),
	),

	// Creates an API key with the scopes a site's server needs, binds it to
	// the site as its server key and shows it once. A key the bind refuses is
	// deleted, so no unbound key is left behind with the refusal scope. The
	// key the bind replaced keeps its other read scopes, so a site that reads
	// content with it stays up until its server is deployed with the new key.
	createServerKey: asked(
		{ question: 'Create a new server key for this site?', detail: SERVER_KEY_SAID.detail, label: SERVER_KEY_SAID.label },
		async (event) => {
			await requireRole(event, SERVER_KEY_CREATORS);
			const form = await event.request.formData();
			const site = String(form.get('site') ?? '').trim();
			if (!site) return fail(400, { serverKeyError: SERVER_KEY_SAID.chooseSite });
			// The key outlives the session, so the person confirms it is them.
			const confirmation = stepUpAnswer(form);
			if ('missing' in confirmation) {
				return fail(400, { serverKeyStepUp: confirmation.missing, needsMfa: confirmation.step === 'mfa_code' });
			}
			const client = authedClient(event);
			let created: { id: string; raw_key: string; name: string };
			let previous: string | undefined;
			try {
				const name = (await listSites(client)).find((s) => s.id === site)?.name;
				if (!name) return fail(404, { serverKeyError: FORM_KEY_SAID.siteGone });
				const bound = await listServerKeys(client).catch((e: unknown) => {
					if (e instanceof ApiError && (e.status === 404 || e.status === 405)) return null;
					throw e;
				});
				if (!bound) return fail(404, { serverKeyError: SERVER_KEY_SAID.tooOld });
				previous = bound.find((k) => k.site === site)?.key_id;
				created = await createKey(client, {
					name: serverKeyName(name),
					roles: [...SERVER_KEY_ROLES],
					schemas: [],
					scopes: [...SERVER_KEY_SCOPES],
					expires_at: null,
					...confirmation.body,
				});
			} catch (e) {
				const refused = stepUpFailure(e, confirmation.step);
				if (refused) return fail(refused.status, { serverKeyStepUp: refused.message, needsMfa: refused.needsMfa });
				if (isOutage(e)) return fail(503, { serverKeyError: SERVER_KEY_SAID.unconfirmed });
				return fail(e instanceof ApiError ? e.status : 400, { serverKeyError: refusalSentence(e, SERVER_KEY_SAID.failed) });
			}
			try {
				await bindServerKey(client, site, created.id);
			} catch (e) {
				// After an outage the bind may have landed, and deleting the new key
				// would leave the site bound to a key that no longer exists. An
				// unbound key cannot read refused form posts, so it stays.
				if (!(e instanceof ApiError) || e.status >= 500) {
					return fail(e instanceof ApiError ? e.status : 503, { serverKeyError: SERVER_KEY_SAID.bindUnconfirmed });
				}
				await deleteAPIKey(created.id, client).catch(() => undefined);
				if (e.status === 404) {
					const gone = errorCodeOf(e) === SITE_NOT_FOUND;
					return fail(404, { serverKeyError: gone ? FORM_KEY_SAID.siteGone : SERVER_KEY_SAID.tooOld });
				}
				if (e.status === 405) return fail(405, { serverKeyError: SERVER_KEY_SAID.tooOld });
				return fail(e.status, { serverKeyError: refusalSentence(e, SERVER_KEY_SAID.failed) });
			}
			// The key reads pages through the editor role's rules, which can be
			// missing or narrowed, and only the key itself can ask.
			const refused = await pagesRefused(keyClient(event, created.raw_key), client);
			return { serverKeyCreated: { site, name: created.name, raw_key: created.raw_key, replaced: !!previous, pagesRefused: refused } };
		},
		(form) => !!String(form.get('site') ?? '').trim(),
	),

	setting: async (event) => {
		const form = await event.request.formData();
		const { field, patch, error } = setting(form);
		if (!patch) return fail(400, { settingError: { field, message: error ?? '' } });
		try {
			return { saved: { field, settings: await saveSettings(authedClient(event), patch) } };
		} catch (e) {
			if (errorCodeOf(e) === 'settings_invalid') {
				const at = bodyString(e, 'field') || field;
				// The engine's sentences speak of site ids and signing keys, which this list never shows.
				const message = at === 'form_static_sites' ? STATIC_SITES_REFUSED : (e as ApiError).message;
				return fail(422, { settingError: { field: at, message } });
			}
			if (isOutage(e)) return fail(503, { settingError: { field, message: SAID.settingOutage } });
			return fail(e instanceof ApiError ? e.status : 400, {
				settingError: { field, message: refusalSentence(e, 'Could not save the setting. Try again.') },
			});
		}
	},
};
