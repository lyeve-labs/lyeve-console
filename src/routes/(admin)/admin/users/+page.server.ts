import type { PageServerLoad, Actions } from './$types';
import { ApiError } from '@lyeve-labs/client';
import { deleteUser, listPermissions, listTenants, type Tenant } from '@lyeve-labs/client-rest';
import { fail, error, redirect } from '@sveltejs/kit';
import { authedClient, requireRole } from '#lib/server/authz.ts';
import { PLUGIN } from '#lib/plugin-names.ts';
import { notRunning } from '#lib/plugins.ts';
import { actionError, actionFailure, tagged } from '#lib/server/action-error.ts';
import { checked } from '#lib/checkbox.ts';
import { DELETE_DETAIL, createAccount, enableAccount, passwordTooLong, setAccountRoles, setUserPassword, waitingAccountIds, type ListedUser, type StepUpBody } from '#lib/api/users.ts';
import { mfaEnrolled, stepUpAnswer, stepUpFailure, type StepUpStep } from '#lib/api/step-up.ts';
import { activeKeysCreatedBy } from '#lib/api/api-keys.ts';
import { seatRefusal } from '#lib/api/admin-seats.ts';
import { refusalText } from '#lib/api/refusal.ts';
import { errorCodeOf } from '#lib/api/limits.ts';
import { isOutage, section, type Section } from '#lib/api/gate.ts';
import { chipOf, pageWindow, pastEndOffset, query, searchOf, withOffset } from '#lib/api/list.ts';
import { couldNotLoad } from '#lib/outage.ts';
import { ROLES, customRolesOf, rolesInWords } from '#lib/roles.ts';
import { maskedValueOf } from '#lib/api/masked-value.ts';
import { asked } from '#lib/server/asked.ts';

/** The engine's own page size when a request names none. */
const DEFAULT_LIMIT = 25;

/**
 * One below the engine's ceiling of 200, because the request below asks for a
 * row past the page to learn whether another page exists. At the ceiling that
 * extra row would be clamped away and the last page would always look like the
 * last page.
 */
const MAX_LIMIT = 199;

export const load: PageServerLoad = async (event) => {
	const { url, parent } = event;
	const { user, plugins } = await parent();
	if (!user.roles.includes('super_admin')) {
		error(403, `Only ${rolesInWords(['super_admin'])} can open this page.`);
	}

	const client = authedClient(event);

	// Snapped to a page boundary, so the pager numbers the rows on screen.
	const { limit, offset } = pageWindow(url, DEFAULT_LIMIT, MAX_LIMIT);
	const q = searchOf(url);
	const role = chipOf(url, 'role', ROLES);

	/*
	 * The users endpoint answers with a bare array and no row count, so there is
	 * no collection total to state and no numbered pager that could be built
	 * without inventing one. Asking for a single row past the page is the only
	 * honest thing available: it says whether a next page exists and nothing
	 * more. Without it, a page that ends at the engine's default looks complete.
	 */
	const reads = Promise.all([
		section(
			client.get<ListedUser[]>(`/api/admin/users${query({ limit: limit + 1, offset, q, role })}`),
			couldNotLoad('the accounts')
		),
		// A custom role is one the permission rules name beyond the built-in
		// four. The form offers each, so an account can be given one. An engine
		// without the permissions plugin has none to offer.
		notRunning(plugins, PLUGIN.permissions)
			? Promise.resolve<Section<string[]>>({ ok: true, value: [] })
			: section(listPermissions(client).then((r) => customRolesOf(Array.isArray(r) ? r : [])), couldNotLoad('the custom roles')),
		// Which confirmation a new super admin or a set password asks for.
		mfaEnrolled(client),
		// The accounts a first sign-in held for approval. Only the sign-in
		// plugin knows them, so without it (a 404 from an engine that lacks it
		// or predates the list) no account is marked as waiting.
		notRunning(plugins, PLUGIN.oauth)
			? Promise.resolve<Section<string[]>>({ ok: true, value: [] })
			: section(waitingAccountIds(client), couldNotLoad('the accounts waiting for approval')),
	]);
	// An account belongs to one tenant. With several, the engine cannot tell
	// which one a new account is for unless the form names it. Only the create
	// form offers them, and it is usually closed, so the list never waits for
	// them: they stream to the form after the accounts.
	const tenants: Promise<Section<{ slug: string; name: string }[]>> = notRunning(plugins, PLUGIN.multitenant)
		? Promise.resolve({ ok: true, value: [] })
		: section(
				listTenants(client, 500, 0).then((r) =>
					(Array.isArray(r?.items) ? r.items : [])
						.filter((t: Tenant) => !t.archived)
						.map((t: Tenant) => ({ slug: t.slug, name: t.name })),
				),
				couldNotLoad('the tenants')
			);
	const [rows, rules, mfa, held] = await reads;
	const page = rows.ok && Array.isArray(rows.value) ? rows.value : [];
	const hasMore = page.length > limit;
	if (rows.ok) {
		const back = pastEndOffset(page.length, limit, offset, null);
		if (back !== null) redirect(307, withOffset(url, back));
	}

	const users: Section<ListedUser[]> = rows.ok ? { ok: true, value: page.slice(0, limit) } : rows;
	const customRoles = rules.ok ? rules.value : [];
	const customRolesFailed = !rules.ok && rules.gate.state !== 'absent';
	const waiting = held.ok ? held.value : [];
	const waitingFailed = !held.ok && held.gate.state !== 'absent';
	return { users, limit, offset, q, role, hasMore, tenants, customRoles, customRolesFailed, mfaEnrolled: mfa, waiting, waitingFailed };
};

type Confirmation = { step: StepUpStep; body: StepUpBody } | { failure: ReturnType<typeof fail> };

/**
 * The person's confirmation for a new super admin or a password set, which
 * `StepUpField` posts as `current_password` because these forms carry a new
 * password of their own. It answers the failure to return when it is empty.
 */
function confirmation(form: FormData, action: string): Confirmation {
	const answer = stepUpAnswer(form, 'current_password');
	if ('missing' in answer) {
		return {
			failure: fail(400, { action, error: 'Check the highlighted fields.', fields: { step_up: answer.missing }, needsMfa: answer.step === 'mfa_code' }),
		};
	}
	return { step: answer.step, body: answer.body };
}

/** The engine's refusal of the confirmation, on the field, or null for any other refusal. */
function confirmationRefused(err: unknown, step: StepUpStep, action: string) {
	const refused = stepUpFailure(err, step);
	if (!refused) return null;
	return fail(refused.status, { action, error: 'Check the highlighted fields.', fields: { step_up: refused.message }, needsMfa: refused.needsMfa });
}

/** The API keys an account created that go on working after its password was set or it was deleted. */
export type KeysLeft = { state: 'found'; count: number; otherTenant: string } | { state: 'failed'; otherTenant: string } | null;

/**
 * The keys are read in the account's own tenant, which can differ from the
 * one the reader acts in. The write already landed, so a read that fails is
 * reported and fails nothing.
 */
async function keysLeft(event: Parameters<Actions[string]>[0], account: string, tenant?: string, acting?: string): Promise<KeysLeft> {
	const other = tenant && tenant !== acting ? tenant : '';
	const read = await section(activeKeysCreatedBy(authedClient(event, other ? { 'X-Tenant-ID': other } : {}), account), '');
	if (!read.ok) return read.gate.state === 'absent' ? null : { state: 'failed', otherTenant: other };
	return read.value > 0 ? { state: 'found', count: read.value, otherTenant: other } : null;
}

export const actions: Actions = {
	create: async (event) => {
		await requireRole(event, ['super_admin']);
		const { request } = event;
		const client = authedClient(event);
		const form = await request.formData();
		const email = String(form.get('email') ?? '').trim();
		const password = String(form.get('password') ?? '');
		// The roles field arrives once per ticked checkbox. A single comma
		// separated value still parses, so a form posted without JavaScript and
		// the API's own callers keep working.
		const roles = form
			.getAll('roles')
			.flatMap((value) => String(value).split(','))
			.map((role) => role.trim())
			.filter(Boolean);

		/*
		 * Per field, not one sentence for the form. A single banner saying both
		 * rules leaves the operator to work out which of the two controls it is
		 * about, so each control carries its own message.
		 */
		const fields: Record<string, string> = {};
		if (!email) fields.email = 'Enter an email address.';
		// The engine judges the password, its minimum included, since an install
		// may set that, and its refusal lands on this field below. Past the
		// hasher's limit it fails without naming a rule, so that one is caught here.
		if (!password) fields.password = 'Enter a password.';
		else if (passwordTooLong(password)) fields.password = passwordTooLong(password) ?? '';
		// The form offers the choice only where there is one to make, and then
		// it is required: the engine refuses an account that names no tenant.
		const tenant = String(form.get('tenant_id') ?? '').trim();
		if (form.get('tenant_required') === '1' && !tenant) fields.tenant_id = 'Choose the tenant this account belongs to';
		if (Object.keys(fields).length > 0) {
			return fail(400, { action: 'create', error: 'Check the highlighted fields.', fields });
		}
		// A new super admin is confirmed with the person's own code or password.
		let confirmed: Confirmation = { step: 'password', body: {} };
		if (roles.includes('super_admin')) {
			confirmed = confirmation(form, 'create');
			if ('failure' in confirmed) return confirmed.failure;
		}
		// The engine honors X-Tenant-ID from a super admin only, and checks the
		// slug against its roster.
		const target = tenant ? authedClient(event, { 'X-Tenant-ID': tenant }) : client;
		try {
			// The engine refuses an account sent no role, so the least privileged
			// role is named instead.
			await createAccount(target, email, password, roles.length ? roles : ['viewer'], confirmed.body);
			return { ok: true };
		} catch (err) {
			const stepRefused = confirmationRefused(err, confirmed.step, 'create');
			if (stepRefused) return stepRefused;
			const full = seatRefusal(err);
			if (full) return fail(402, { action: 'create', error: refusalText(full), refused: full });
			// The engine answers 422 for three things. An address its store
			// refuses carries the email code, and a missing role carries the
			// required code, which marks no control on this form. Every other
			// 422 is the password policy, whose sentence names the rule.
			if (err instanceof ApiError && err.status === 422) {
				const code = errorCodeOf(err);
				const masked = maskedValueOf(err);
				if (masked?.path === 'email') {
					return fail(422, { action: 'create', error: 'Check the highlighted field.', fields: { email: masked.message } });
				}
				if (code === 'VALIDATION_EMAIL') {
					return fail(422, { action: 'create', error: 'Check the highlighted field.', fields: { email: 'Enter a valid email address.' } });
				}
				if (code === 'VALIDATION_REQUIRED') {
					return fail(422, { action: 'create', error: actionError(err, 'Could not create the user. Try again.') });
				}
				return fail(422, {
					action: 'create',
					error: 'Check the highlighted field.',
					fields: { password: actionError(err, 'This password does not meet the password policy.') },
				});
			}
			return tagged('create', actionFailure(err, 'Could not create the user. Try again.'));
		}
	},

	updateRoles: async (event) => {
		await requireRole(event, ['super_admin']);
		const { request } = event;
		const client = authedClient(event);
		const form = await request.formData();
		const id = String(form.get('id') ?? '');
		// One value per ticked box from the drawer, or one comma separated
		// value from a caller without JavaScript. Both parse.
		const roles = form
			.getAll('roles')
			.flatMap((value) => String(value).split(','))
			.map((r) => r.trim())
			.filter(Boolean);
		// The engine refuses an account with no role, whatever it held before.
		if (roles.length === 0) {
			return fail(400, { action: 'updateRoles', error: 'Check the highlighted field.', fields: { roles: 'Choose at least one role.' } });
		}
		// The drawer asks for the confirmation only where it grants super admin
		// to an account that lacks it, and then it is required.
		let confirmed: Confirmation = { step: 'password', body: {} };
		if (roles.includes('super_admin') && form.has('step')) {
			confirmed = confirmation(form, 'updateRoles');
			if ('failure' in confirmed) return confirmed.failure;
		}
		try {
			await setAccountRoles(client, id, roles, confirmed.body);
			return { ok: true };
		} catch (err) {
			const stepRefused = confirmationRefused(err, confirmed.step, 'updateRoles');
			if (stepRefused) return stepRefused;
			const full = seatRefusal(err);
			if (full) return fail(402, { action: 'updateRoles', error: refusalText(full), refused: full });
			return tagged('updateRoles', actionFailure(err, 'Could not save the roles. Try again.'));
		}
	},

	/*
	 * Lets in an account that waits for approval: it gets its roles first and
	 * is enabled after, so it is never enabled without a role. A seat refusal
	 * therefore lands before anything changes.
	 */
	approve: async (event) => {
		await requireRole(event, ['super_admin']);
		const client = authedClient(event);
		const form = await event.request.formData();
		const id = String(form.get('id') ?? '');
		const roles = form
			.getAll('roles')
			.flatMap((value) => String(value).split(','))
			.map((r) => r.trim())
			.filter(Boolean);
		if (roles.length === 0) {
			return fail(400, { action: 'approve', error: 'Check the highlighted field.', fields: { roles: 'Choose at least one role.' } });
		}
		let confirmed: Confirmation = { step: 'password', body: {} };
		if (roles.includes('super_admin') && form.has('step')) {
			confirmed = confirmation(form, 'approve');
			if ('failure' in confirmed) return confirmed.failure;
		}
		try {
			await setAccountRoles(client, id, roles, confirmed.body);
		} catch (err) {
			const stepRefused = confirmationRefused(err, confirmed.step, 'approve');
			if (stepRefused) return stepRefused;
			const full = seatRefusal(err);
			if (full) return fail(402, { action: 'approve', error: refusalText(full), refused: full });
			return tagged('approve', actionFailure(err, 'Could not approve the account. Try again.'));
		}
		try {
			await enableAccount(client, id);
			return { ok: true };
		} catch (err) {
			// The drawer posts only the enable on its next try, so the roles
			// are not sent twice.
			const failed = actionFailure(err, 'Could not enable the account. Its roles were saved. Try again.', isOutage(err) ? 503 : 400, 'The roles were saved. Check whether the account is enabled, then try again.');
			return fail(failed.status, { ...failed.data, action: 'approve', rolesSaved: true });
		}
	},

	// Lets in a disabled account that already holds its roles.
	enable: async (event) => {
		await requireRole(event, ['super_admin']);
		const client = authedClient(event);
		const form = await event.request.formData();
		const id = String(form.get('id') ?? '');
		try {
			await enableAccount(client, id);
			return { ok: true };
		} catch (err) {
			return tagged('enable', actionFailure(err, 'Could not enable the account. Try again.', isOutage(err) ? 503 : 400));
		}
	},

	delete: asked(
		{
			question: 'Delete this user?',
			detail: DELETE_DETAIL,
			label: 'Delete',
		},
		async (event) => {
			const me = await requireRole(event, ['super_admin']);
			const { request } = event;
			const client = authedClient(event);
			const form = await request.formData();
			const id = String(form.get('id') ?? '');
			const tenant = String(form.get('tenant_id') ?? '');
			try {
				await deleteUser(id, client);
				return { ok: true, keysLeft: await keysLeft(event, id, tenant, me?.tenant_id) };
			} catch (err) {
				return tagged('delete', actionFailure(err, 'Could not delete the user. Try again.'));
			}
		},
	),

	setPassword: async (event) => {
		const me = await requireRole(event, ['super_admin']);
		const { request } = event;
		const client = authedClient(event);
		const form = await request.formData();
		const id = String(form.get('id') ?? '');
		const password = String(form.get('new_password') ?? '');
		// The field is named apart from the create form's so a refusal lands
		// on the control that was submitted and never on the other drawer's.
		const problem = password ? passwordTooLong(password) : 'Enter a password.';
		if (problem) {
			return fail(400, {
				action: 'setPassword',
				error: 'Check the highlighted field.',
				fields: { new_password: problem },
			});
		}
		const confirmed = confirmation(form, 'setPassword');
		if ('failure' in confirmed) return confirmed.failure;
		// A checkbox posts nothing when it is cleared, so absent means keep.
		const removePasskeys = checked(form, 'remove_passkeys');
		try {
			const saved = await setUserPassword(id, password, client, removePasskeys, confirmed.body);
			return { ok: true, passkeysRemoved: saved?.passkeys_removed ?? 0, keysLeft: await keysLeft(event, id, saved?.tenant_id, me?.tenant_id) };
		} catch (err) {
			const stepRefused = confirmationRefused(err, confirmed.step, 'setPassword');
			if (stepRefused) return stepRefused;
			/*
			 * The policy lives in the engine, and its 422 names the rule that
			 * refused the password. That sentence belongs on the control, where
			 * the operator is about to type again, not in a banner above the
			 * page. Every other refusal (an unknown account, a bad body) is
			 * about the request rather than the password and goes to the banner.
			 */
			if (err instanceof ApiError && err.status === 422) {
				return fail(422, {
					action: 'setPassword',
					error: 'Check the highlighted field.',
					fields: { new_password: actionError(err, 'This password does not meet the password policy.') },
				});
			}
			return tagged('setPassword', actionFailure(err, 'Could not set the password. Try again.'));
		}
	},
};
