import type { HttpClient, User } from '@lyeve-labs/client';
import { withOrganization } from '#lib/organization.ts';
import { plural } from '../format';
import { query, readAll, statedTotal, type ListEnvelope } from './list';
import { formatCount } from '#lib/format.ts';

/**
 * An account as the users list reads it. `tenant_local` marks an account that
 * a tenant's identity provider created: it belongs to that tenant alone, its
 * address can repeat in another tenant, and `email` is the address it signs in
 * with. An engine that predates the marker sends none, which reads as false.
 */
export type ListedUser = User & { tenant_local?: boolean };

/** What deleting an account takes and leaves, asked before the delete. */
export const DELETE_DETAIL =
	'Their sessions end immediately. API keys they created keep working, and their audit trail is kept. This cannot be undone.';

/**
 * Replaces an account's password. Only a super admin may call it, and the
 * engine ends every session the account held, so the operator has to be told
 * the user is signed out everywhere and not only that the write landed.
 *
 * The policy is judged by the engine, which answers 422 with the reason in
 * its error field. Nothing here restates the rules: a length or complexity
 * check kept in two places is how the two drift apart.
 *
 * The engine removes the account's passkeys unless `removePasskeys` is false,
 * so a passkey someone added from a stolen session stops signing in. The
 * choice is always sent, and the answer counts what was removed.
 */
export function setUserPassword(
	id: string,
	password: string,
	client: HttpClient,
	removePasskeys = true,
	stepUp: StepUpBody = {}
): Promise<User & { passkeys_removed?: number }> {
	return client.put<User & { passkeys_removed?: number }>(`/api/admin/users/${encodeURIComponent(id)}/password`, {
		password,
		remove_passkeys: removePasskeys,
		...stepUp,
	});
}

/**
 * The confirmation the engine asks before a password is set or a super admin
 * appears. These bodies carry the new password in `password`, so the person's
 * own goes in `current_password`.
 */
export type StepUpBody = { mfa_code?: string; current_password?: string };

/** Create an account, with the confirmation a new super admin needs. */
export function createAccount(client: HttpClient, email: string, password: string, roles: string[], stepUp: StepUpBody = {}): Promise<User> {
	return client.post<User>('/api/admin/users', { email, password, roles, ...stepUp });
}

/** Replace an account's roles, with the confirmation granting super admin needs. */
export function setAccountRoles(client: HttpClient, id: string, roles: string[], stepUp: StepUpBody = {}): Promise<User> {
	return client.put<User>(`/api/admin/users/${encodeURIComponent(id)}/roles`, { roles, ...stepUp });
}

/** Let a disabled account sign in again. */
export function enableAccount(client: HttpClient, id: string): Promise<User> {
	return client.put<User>(`/api/admin/users/${encodeURIComponent(id)}/state`, { disabled: false });
}

/** The largest page of waiting accounts the engine serves. */
const WAITING_PAGE = 500;

/** The most waiting accounts read, so a count that never holds cannot keep the walk going. */
const MAX_WAITING = 20 * WAITING_PAGE;

/**
 * The ids of the accounts that wait for an administrator to let them in: a
 * first sign-in through an identity provider that granted no role creates the
 * account disabled and the sign-in plugin lists it. The engine's own list
 * cannot tell them apart, because an erased account is disabled with no role
 * too. The list is the caller's tenant's, read a page at a time up to MAX_WAITING.
 */
export async function waitingAccountIds(client: HttpClient): Promise<string[]> {
	const { rows } = await readAll(
		async (limit, offset) => {
			const page = await client.get<ListEnvelope<{ id?: unknown }>>(`/api/admin/oauth-waiting-accounts${query({ limit, offset })}`);
			return { rows: Array.isArray(page?.data) ? page.data : [], total: statedTotal(page) };
		},
		WAITING_PAGE,
		MAX_WAITING
	);
	return rows.map((row) => row?.id).filter((id): id is string => typeof id === 'string');
}

/** The sentence for the passkeys a password change removed, or empty when it removed none. */
export function passkeysRemovedText(count: number | undefined): string {
	if (!count) return '';
	return `${formatCount(count)} ${plural(count, 'passkey was', 'passkeys were')} removed.`;
}

/**
 * The toast for a new account. The engine sends the person nothing, so the
 * address they sign in at is in the sentence the super admin passes on. An
 * account in a tenant other than the default one signs in with that tenant
 * named, so the address carries it and fills the field in.
 */
export function accountCreatedText(email: string, origin: string, tenant = ''): string {
	const path = withOrganization('/login', tenant === DEFAULT_TENANT ? '' : tenant);
	return `Created ${email}. They sign in at ${origin}${path}.`;
}

/** The tenant a deployment with one runs as, which signs in without naming it. */
export const DEFAULT_TENANT = 'default';

/** The longest password the engine's default hasher reads, in UTF-8 bytes. */
export const MAX_PASSWORD_BYTES = 72;

/** A password's length as the engine counts it, in UTF-8 bytes. */
function passwordBytes(password: string): number {
	return new TextEncoder().encode(password).length;
}

/**
 * The sentence for a password the hasher cannot hold, or null when it fits.
 * The engine fails such a password with a 500 rather than naming the rule, so
 * every form that sets one checks it before sending.
 */
export function passwordTooLong(password: string): string | null {
	if (passwordBytes(password) <= MAX_PASSWORD_BYTES) return null;
	return `Use at most ${MAX_PASSWORD_BYTES} bytes. A plain letter or digit is one byte, and an accented letter or symbol takes two to four.`;
}

