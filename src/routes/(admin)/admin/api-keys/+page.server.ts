import type { PageServerLoad, Actions } from './$types';
import { fail, error, redirect } from '@sveltejs/kit';
import { authedClient, loadUser, requireRole } from '#lib/server/authz.ts';
import { revokeAPIKey, deleteAPIKey } from '@lyeve-labs/client-rest';
import type { APIKey } from '@lyeve-labs/client';
import { actionFailure, tagged } from '#lib/server/action-error.ts';
import {
	createKey,
	keyExpiryProblem,
	keyRoleProblem,
	keyScopeProblem,
	keysUsage,
	listKeys,
	parseLimits,
	setLimits,
} from '#lib/api/api-keys.ts';
import { cleanScopes, fetchKeyScopeCatalog } from '#lib/api/key-access.ts';
import { listSchemaNames } from '#lib/api/search-settings.ts';
import { isUserId } from '#lib/api/recommendations.ts';
import { chipOf, pageWindow, pastEndOffset, rowsOf, searchOf, statedTotal, totalOf, withOffset } from '#lib/api/list.ts';
import { section, type Section } from '#lib/api/gate.ts';
import { rolesInWords } from '#lib/roles.ts';
import { couldNotLoad } from '#lib/outage.ts';
import { asked } from '#lib/server/asked.ts';
import { listServerKeys, listSites } from '#lib/api/connected-editors.ts';
import { PLUGIN } from '#lib/plugin-names.ts';
import { runs } from '#lib/plugins.ts';
import { mfaEnrolled, stepUpAnswer, stepUpFailure } from '#lib/api/step-up.ts';

/**
 * A failed write tagged with the action that made it. Every action answers
 * into one `form`, and the page shows each failure only where it belongs.
 */
function failed(action: 'create' | 'limit' | 'revoke' | 'delete', err: unknown, fallback: string, unconfirmed?: string) {
	const f = actionFailure(err, fallback, 400, unconfirmed);
	return fail(f.status, { ...f.data, action });
}

export interface UsageSummary {
	api_key_id: string;
	tenant_id: string;
	billing_period: string;
	requests: number;
	bytes_in: number;
	bytes_out: number;
}

export const load: PageServerLoad = async (event) => {
	const { url } = event;
	const user = await loadUser(event);
	if (!user.roles.includes('super_admin')) error(403, `Only ${rolesInWords(['super_admin'])} can open this page.`);
	const client = authedClient(event);
	// The endpoint pages at fifty, so a read that names no window shows the
	// first fifty keys as every key the instance has.
	const { limit, offset } = pageWindow(url, 50, 500);
	const q = searchOf(url);
	const status = chipOf(url, 'status', ['active', 'revoked']);
	// The Users page links here with the account whose keys to review. The
	// engine refuses an id that is not a UUID.
	const creator = url.searchParams.get('created_by') ?? '';
	const createdBy = isUserId(creator) ? creator : '';
	const read = await section(
		listKeys(client, limit, offset, { q, status, created_by: createdBy }),
		couldNotLoad('the API keys')
	);
	const rows = read.ok ? rowsOf(read.value) : [];
	if (read.ok) {
		const back = pastEndOffset(rows.length, limit, offset, statedTotal(read.value));
		if (back !== null) redirect(307, withOffset(url, back));
	}
	const keys: Section<APIKey[]> = read.ok ? { ok: true, value: rows } : read;
	const total = read.ok ? Math.max(totalOf(read.value), offset + rows.length) : 0;

	// One usage read for the page, split only where the ids outgrow a URL. A
	// 404 is an engine without usage metering, and the cells say nothing. Any
	// other failure leaves every figure unknown, which the cells say rather
	// than showing no use. A key the plugin leaves out of its answer is one it
	// does not count.
	const month = new Date().toISOString().slice(0, 7);
	const usageMap: Record<string, UsageSummary> = {};
	let usageUnknown: string[] = [];
	if (rows.length > 0) {
		const usage = await section(
			keysUsage<UsageSummary>(
				client,
				rows.map((k) => k.id),
				month,
			),
			couldNotLoad('the usage'),
		);
		if (usage.ok) {
			for (const u of Array.isArray(usage.value) ? usage.value : []) usageMap[u.api_key_id] = u;
		} else if (usage.gate.state !== 'absent') {
			usageUnknown = rows.map((k) => k.id);
		}
	}

	// What the create drawer offers: the routes a key can call, from the
	// engine's own catalog, and the schemas a key can be held to. A missing
	// route narrows the drawer. A failed read narrows it too, and the drawer
	// says which part could not be read.
	const [catalogRead, schemaRead, mfa] = await Promise.all([
		section(fetchKeyScopeCatalog(client), couldNotLoad('the route catalog')),
		section(listSchemaNames(client), couldNotLoad('the content types')),
		mfaEnrolled(client),
	]);
	// A key bound to a site as its server key shows the site's name, or no
	// name when the sites cannot be read. A failed read of the server keys
	// leaves every key unmarked, as on an engine without the builder.
	const serverKeySites: Record<string, string> = {};
	const { plugins } = await event.parent();
	if (rows.length > 0 && runs(plugins, PLUGIN.builder)) {
		const [bound, sites] = await Promise.all([section(listServerKeys(client), ''), section(listSites(client), '')]);
		if (bound.ok) {
			const names = new Map(sites.ok ? sites.value.map((s) => [s.id, s.name]) : []);
			for (const k of bound.value) serverKeySites[k.key_id] = names.get(k.site) ?? '';
		}
	}
	const catalog = catalogRead.ok ? catalogRead.value : null;
	const schemaNames = schemaRead.ok ? schemaRead.value : [];

	return {
		keys,
		usageMap,
		usageUnknown,
		serverKeySites,
		month,
		total,
		limit,
		offset,
		q,
		status,
		createdBy,
		catalog,
		catalogFailed: !catalogRead.ok && catalogRead.gate.state !== 'absent',
		schemaNames,
		schemasFailed: !schemaRead.ok,
		mfaEnrolled: mfa,
	};
};

export const actions: Actions = {
	create: async (event) => {
		await requireRole(event, ['super_admin']);
		const { request } = event;
		const client = authedClient(event);
		const data = await request.formData();

		const roles = data.getAll('roles').map(String).filter(Boolean);
		const scopes = cleanScopes(data.getAll('scopes').map(String));
		// One field per schema from the drawer, and a comma list from a form
		// posted by hand reads the same.
		const schemas = [
			...new Set(
				data
					.getAll('schemas')
					.flatMap((s) => String(s).split(','))
					.map((s) => s.trim())
					.filter(Boolean),
			),
		];
		const expiresRaw = data.get('expires_at')?.toString().trim();
		const expires_at = expiresRaw ? new Date(expiresRaw).toISOString() : null;

		// The submit button is disabled while the field is blank, which is not a
		// rule: a form posted without JavaScript reaches this with no name at all,
		// and the engine's rejection would arrive as a banner attached to nothing.
		const name = String(data.get('name') ?? '').trim();
		if (!name) {
			return fail(400, {
				action: 'create',
				error: 'Check the highlighted fields.',
				fields: { name: 'Enter a name.' },
			});
		}
		const parsedLimits = parseLimits(data);
		if ('fields' in parsedLimits) {
			return fail(400, { action: 'create', error: 'Check the highlighted fields.', fields: parsedLimits.fields });
		}
		const { limits } = parsedLimits;
		const expiryProblem = keyExpiryProblem(roles, expiresRaw ?? '');
		if (expiryProblem) {
			return fail(400, {
				action: 'create',
				error: 'Check the highlighted fields.',
				fields: { expires_at: expiryProblem },
			});
		}

		const scopeProblem = keyScopeProblem(roles, scopes);
		if (scopeProblem) {
			return fail(400, {
				action: 'create',
				error: 'Check the highlighted fields.',
				fields: { scopes: scopeProblem },
			});
		}

		const roleProblem = keyRoleProblem(roles, scopes);
		if (roleProblem) {
			return fail(400, {
				action: 'create',
				error: 'Check the highlighted fields.',
				fields: { roles: roleProblem },
			});
		}

		// A key outlives the session that creates it, so the engine asks the
		// person to confirm with a fresh code or password.
		const answer = stepUpAnswer(data);
		if ('missing' in answer) {
			return fail(400, {
				action: 'create',
				error: 'Check the highlighted fields.',
				fields: { step_up: answer.missing },
				needsMfa: answer.step === 'mfa_code',
			});
		}

		try {
			const result = await createKey(client, {
				name,
				roles,
				schemas,
				scopes,
				expires_at,
				...(limits.monthly_limit > 0 ? { monthly_limit: limits.monthly_limit } : {}),
				...(limits.daily_limit > 0 ? { daily_limit: limits.daily_limit } : {}),
				...(limits.hourly_limit > 0 ? { hourly_limit: limits.hourly_limit } : {}),
				...answer.body,
			});
			return { created: true, raw_key: result.raw_key, key_name: result.name };
		} catch (err) {
			const refused = stepUpFailure(err, answer.step);
			if (refused) {
				return fail(refused.status, {
					action: 'create',
					error: 'Check the highlighted fields.',
					fields: { step_up: refused.message },
					needsMfa: refused.needsMfa,
				});
			}
			return failed(
				'create',
				err,
				'Could not create the API key. Try again.',
				'Check whether the key is in the list. If it is, revoke it and create another, because its value is shown only once.',
			);
		}
	},

	limit: async (event) => {
		await requireRole(event, ['super_admin']);
		const data = await event.request.formData();
		const id = String(data.get('id') ?? '');
		if (!id) return fail(400, { action: 'limit', error: 'This form is missing its key. Reload the page and try again.' });
		const parsed = parseLimits(data);
		if ('fields' in parsed) {
			return fail(400, { action: 'limit', error: 'Check the highlighted fields.', fields: parsed.fields });
		}
		try {
			await setLimits(authedClient(event), id, parsed.limits);
		} catch (err) {
			return failed('limit', err, 'Could not save the request limits. Try again.');
		}
		return { limited: id };
	},

	revoke: asked(
		{
			question: 'Revoke this key?',
			detail: 'Anything that uses this key stops working immediately. The key stays in the list and cannot be used again.',
			label: 'Revoke',
		},
		async (event) => {
			await requireRole(event, ['super_admin']);
			const { request } = event;
			const client = authedClient(event);
			const data = await request.formData();
			const id = String(data.get('id') ?? '');
			try {
				await revokeAPIKey(id, client);
			} catch (err) {
				return tagged('revoke', actionFailure(err, 'Could not revoke the API key. Try again.'));
			}
		},
	),

	delete: asked(
		{
			question: 'Delete this API key?',
			detail: 'Anything that uses this key stops working, and the key is removed from the list. This cannot be undone.',
			label: 'Delete',
		},
		async (event) => {
			await requireRole(event, ['super_admin']);
			const { request } = event;
			const client = authedClient(event);
			const data = await request.formData();
			const id = String(data.get('id') ?? '');
			try {
				await deleteAPIKey(id, client);
			} catch (err) {
				return tagged('delete', actionFailure(err, 'Could not delete the API key. Try again.'));
			}
		},
	),
};
