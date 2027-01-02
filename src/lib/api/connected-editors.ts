/**
 * The admin routes of the plugin that lets a browser edit pages through a
 * signed connection.
 *
 * A person approves a connection with the code the browser shows, and the
 * approval asks for their password or MFA code again, because a connection
 * lasts months. Every route reads the person from the session and the tenant
 * from the request, so nothing here names either. A waiting request is never
 * listed: anyone can start one, so only the person holding its code brings it
 * up.
 */
import { ApiError, type APIKey, type HttpClient } from '@lyeve-labs/client';
import type { StatusTone } from '@lyeve-labs/ui-kit';
import { gateOf, type Gate } from './gate';
import { errorCodeOf } from './limits';
import { rowsOf, totalOf, type ListEnvelope } from './list';
import { listKeys, scopesOf } from './api-keys';
import { couldNotLoad } from '../outage';

const CONNECTIONS_URL = '/api/admin/builder/connections';
const SETTINGS_URL = '/api/admin/builder/settings';

/** The lifetimes a connection may have, in days. */
export const LIFETIMES = [30, 90, 180] as const;

/** One connection that was approved once, as the list sends it. The key itself never leaves the engine. */
export interface Connection {
	id: string;
	approver_email: string;
	/** The first 8 bytes of SHA-256 over the raw public key, as four groups of four hex digits. */
	fingerprint: string;
	/** The name the browser gave itself. Reported by the requester, unchecked. */
	label: string;
	/** The origin the request carried. Reported by the requester, unchecked. */
	origin: string;
	approved_at: string | null;
	last_used_at: string | null;
	expires_at: string | null;
	status: string;
}

export interface ConnectionList {
	data: Connection[];
	total: number;
}

/** A waiting request, as the approve drawer shows it before anyone decides. */
export interface ConnectionRequest {
	fingerprint: string;
	label: string;
	origin: string;
	requested_at: string;
	code_expires_at: string;
	/** When a connection approved now at the tenant's lifetime would end. */
	would_expire_at: string;
	/** The longest lifetime the tenant allows, in days. */
	lifetime_days: number;
	/** The address or IPv6 /64 the request came from: the one field its sender cannot choose. */
	requester_network: string;
	approver_address: string;
	same_network: boolean;
}

/** The confirmation an approval carries: the password, or the MFA code for an account that has one. */
export type ApproveStepUp = { password: string } | { mfa_code: string };

export type ApproveBody = { fingerprint: string; lifetime_days: number } & ApproveStepUp;

export interface Settings {
	allowed: boolean;
	lifetime_days: number;
	show_schemas: string[];
	writes_per_minute: number;
	/** The most writes a minute the operator lets a tenant allow one connection. */
	max_writes_per_minute: number;
	/** The content types forms may save posts into. Empty means none. */
	form_schemas: string[];
	/** The slugs of the flows forms may start. Only the shape of each is checked when saved. */
	form_flows: string[];
	/** The ids of the sites whose forms post without a signature, from static files with no server. */
	form_static_sites?: string[];
	/** The largest page a tenant saves, in bytes. Absent before engine 0.71.0. */
	page_bytes?: number;
	/** Set when a save shortened the lifetime. */
	note?: string;
}

/** A settings change names only what it changes, so two owners editing different fields both keep theirs. */
export type SettingsPatch = Partial<
	Pick<Settings, 'allowed' | 'lifetime_days' | 'show_schemas' | 'writes_per_minute' | 'form_schemas' | 'form_flows' | 'form_static_sites'>
>;

/** A site of the tenant, as the static sites list offers it. */
export interface SiteOption {
	id: string;
	name: string;
}

/** Where the builder runs. */
export const BUILDER_URL = 'https://builder.lyeve.com';

/** The most sites the admin content list answers in one page. */
const SITES_PAGE = 500;

/**
 * The tenant's sites, read from the admin content list of the type the
 * builder keeps them in, sorted by name. A list cut short is refused rather
 * than offered, because a save sends every site it does not tick as off.
 */
export async function listSites(client: HttpClient): Promise<SiteOption[]> {
	const query = new URLSearchParams({ schema: 'lyeve_builder_sites', limit: String(SITES_PAGE), offset: '0' });
	const res = await client.get<ListEnvelope<{ id: string; title?: string; body?: { name?: unknown } }>>(`/api/admin/content?${query}`);
	const rows = res.data ?? [];
	if (totalOf(res) > rows.length) throw new Error('site list cut short');
	return rows
		.map((r) => ({ id: r.id, name: (typeof r.body?.name === 'string' && r.body.name.trim()) || r.title || r.id }))
		.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Revokes the form signing key a site's last production build replaced,
 * which the engine otherwise keeps for an hour so forms on pages opened
 * before the build still post. The answer is `revoked`, or `none` when no
 * replaced key is in its hour.
 */
export function revokePreviousFormKey(client: HttpClient, site: string): Promise<{ status: string }> {
	return client.post(`/api/admin/builder/sites/${encodeURIComponent(site)}/form-key/revoke`, {});
}

/** The code the builder plugin answers for a site the tenant does not hold. Any other 404 is the engine's, for a route the plugin lacks. */
export const SITE_NOT_FOUND = 'entry_not_found';

/** What the previous form key card says. */
export const FORM_KEY_SAID = {
	tooOld: 'Revoking a previous form signing key needs a newer version of the builder plugin.',
	siteGone: 'This site no longer exists.',
	chooseSite: 'Choose a site first.',
	unconfirmed: 'Could not confirm the previous key was revoked. Try again.',
	failed: 'Could not revoke the previous form signing key. Try again.',
	detail: "Forms on pages opened before the site's last production build stop working. This cannot be undone.",
	label: 'Revoke previous key',
} as const;

/** A site's server key: the API key its server reads refused form posts back with. */
export interface ServerKey {
	site: string;
	key_id: string;
	bound_at: string;
	/** Whether the key holds no role, so the engine refuses it every page. Absent when the keys could not be read. */
	lacksRole?: boolean;
	/** Whether the key lacks a scope member sign-in needs. Absent when the keys could not be read. */
	lacksSignIn?: boolean;
}

/** The content type that holds the template of a site's sign-in page. */
export const SIGN_IN_PAGE_TYPE = 'lyeve_builder_login';
const SIGN_IN_PAGE_SCOPE = `content.${SIGN_IN_PAGE_TYPE}:read`;
/** Calls the routes that sign a site's members in. */
const MEMBERS_SCOPE = 'sites.members:write';

/** The content types a server that draws pages on request reads. */
export const PAGE_TYPES = ['lyeve_builder_sites', 'lyeve_builder_pages', 'lyeve_builder_sections', 'lyeve_builder_themes'] as const;

/** The content types a builder connection works on, which the engine leaves out of the list of content types. */
export const BUILDER_TYPES = [...PAGE_TYPES, 'lyeve_builder_blocks', 'lyeve_builder_drafts', 'lyeve_builder_publishes', SIGN_IN_PAGE_TYPE] as const;

/**
 * The scopes of a site's server key: what a server that draws pages on
 * request reads, the refused form posts of its own site, and the sign-in of
 * the site's members. A refused post and a member route answer only the key
 * bound to the site.
 */
export const SERVER_KEY_SCOPES = [
	...PAGE_TYPES.map((type) => `content.${type}:read`),
	SIGN_IN_PAGE_SCOPE,
	'builder.form_refusals:read',
	'builder.sheet:read',
	MEMBERS_SCOPE,
] as const;

/**
 * The roles of a site's server key. The engine asks for a role with a rule on
 * a content type as well as for the scope, and the builder writes its rules
 * for the editor role. The scopes above hold the key to reading.
 */
export const SERVER_KEY_ROLES = ['editor'] as const;

/** Who can create a server key. The engine lets a person give a key only the roles they hold, and a super admin any role. */
export const SERVER_KEY_CREATORS = [...SERVER_KEY_ROLES, 'super_admin'];

/** Whether a key was made with no role. A key's roles never change, so only a new key adds one. */
export function lacksRole(key: APIKey): boolean {
	return !key.roles?.length;
}

/** Whether a key was made without a scope member sign-in needs. A key's scopes never change, so only a new key adds one. */
export function lacksSignIn(key: APIKey): boolean {
	const held = scopesOf(key);
	return !held.includes(SIGN_IN_PAGE_SCOPE) || !held.includes(MEMBERS_SCOPE);
}

const SERVER_KEY_PREFIX = 'Server key: ';

/** The name a site's server key carries in the API keys list. */
export const serverKeyName = (site: string): string => `${SERVER_KEY_PREFIX}${site}`;

/**
 * The API keys named as server keys, `active` ones only when asked. One page
 * of 500, the most the list returns, holds the server keys of 500 sites.
 */
export async function namedServerKeys(client: HttpClient, status?: 'active'): Promise<APIKey[]> {
	const res = await listKeys(client, 500, 0, { q: SERVER_KEY_PREFIX.trim(), status });
	return rowsOf(res).filter((k) => k.name.startsWith(SERVER_KEY_PREFIX));
}

/** Every site's server key in the tenant. */
export async function listServerKeys(client: HttpClient): Promise<ServerKey[]> {
	const res = await client.get<{ server_keys?: ServerKey[] }>('/api/admin/builder/server-keys');
	return res.server_keys ?? [];
}

/** Binds the API key `keyId` to `site` as its server key, in place of the site's earlier one. */
export function bindServerKey(client: HttpClient, site: string, keyId: string): Promise<ServerKey> {
	return client.put<ServerKey>(`/api/admin/builder/sites/${encodeURIComponent(site)}/server-key`, { key_id: keyId });
}

/**
 * Whether the engine has sign-in pages for sites, which one before 0.71.0
 * does not. The release that added them also added the page size to the
 * builder settings, so a settings answer that holds it tells the two apart.
 * A read that failed says nothing, which reads as no.
 */
export async function hasSignInPages(client: HttpClient): Promise<boolean> {
	return getSettings(client)
		.then((settings) => settings.page_bytes !== undefined)
		.catch(() => false);
}

/**
 * Whether the engine refuses a server key a content type its site's pages are
 * built from, its sign-in page included. `asKey` calls the engine with that
 * key, and `client` as the person who made it. The key holds each type's read
 * scope, so a refusal means that its role may not read the type. An engine
 * without sign-in pages refuses their type as well, so that refusal counts
 * only where the engine has them.
 * A read that failed another way says nothing about the role.
 */
export async function pagesRefused(asKey: HttpClient, client: HttpClient): Promise<boolean> {
	const refuses = (type: string) =>
		asKey.get(`/api/v1/content/${type}?limit=1`).then(
			() => false,
			(err: unknown) => err instanceof ApiError && err.status === 403,
		);
	const refused = await Promise.all([...PAGE_TYPES, SIGN_IN_PAGE_TYPE].map(refuses));
	const signInPageRefused = refused.pop() === true;
	return refused.includes(true) || (signInPageRefused && (await hasSignInPages(client)));
}

/** What the server key card says. */
export const SERVER_KEY_SAID = {
	tooOld: 'Server keys need a newer version of the builder plugin.',
	chooseSite: 'Choose a site first.',
	failed: 'Could not create the server key. Try again.',
	unconfirmed: 'Check whether the server key was created, then try again.',
	bindUnconfirmed: 'Could not confirm the site uses the new server key. Create the key again, then delete any unused server key on the API keys page.',
	detail: "If the site has a server key, it keeps working until you delete it on the API keys page, so you can deploy the new key first.",
	replaces: 'The current server key keeps working until you delete it on the API keys page, so you can deploy the new key first. Only the new key can read refused form posts and sign members in.',
	replaced: 'The previous key keeps working until you delete it on the API keys page, so deploy the new key first.',
	first: "Set the new key on the site's server and deploy it.",
	lacksSignIn: 'This server key does not support member sign-in. To let members sign in to this site, create a new server key below.',
	lacksRole: "This server key has no role, so the site's server cannot read its pages with it. Create a new server key below, then deploy it.",
	pagesRefused: "The editor role cannot read all of the builder's content types, so the site's server cannot draw every page with this key.",
	noRules: 'If that page shows no rules for these content types, turn the builder off and on again to add them.',
	askForRule: 'Ask a super admin to give the editor role read access.',
	needsRole: 'To create a server key, your account needs the editor role as well. Ask a super admin to give you the role or to create the key.',
	label: 'Create server key',
} as const;

/** What the static sites field says when the engine refuses the list. */
export const STATIC_SITES_REFUSED = 'Choose up to 50 sites whose last production build does not sign its forms.';

const code = (c: string) => `${CONNECTIONS_URL}/requests/${encodeURIComponent(c)}`;

export function listConnections(client: HttpClient, limit: number, offset: number): Promise<ConnectionList> {
	return client.get<ConnectionList>(`${CONNECTIONS_URL}?limit=${limit}&offset=${offset}`);
}

export function getRequest(client: HttpClient, userCode: string): Promise<ConnectionRequest> {
	return client.get<ConnectionRequest>(code(userCode));
}

export function approveRequest(
	client: HttpClient,
	userCode: string,
	body: ApproveBody,
): Promise<{ status: string; expires_at: string }> {
	return client.post(`${code(userCode)}/approve`, body);
}

export function declineRequest(client: HttpClient, userCode: string): Promise<{ status: string }> {
	return client.post(`${code(userCode)}/decline`, {});
}

/** Revoking twice answers the same, so a second owner's revoke is not an error. */
export function revokeConnection(client: HttpClient, id: string): Promise<{ status: string }> {
	return client.post(`${CONNECTIONS_URL}/${encodeURIComponent(id)}/revoke`, {});
}

/** Ends every current connection of the tenant and declines every waiting request. Owners only. */
export function revokeAllConnections(client: HttpClient): Promise<{ revoked: number; declined: number }> {
	return client.post(`${CONNECTIONS_URL}/revoke-all`, {});
}

export function getSettings(client: HttpClient): Promise<Settings> {
	return client.get<Settings>(SETTINGS_URL);
}

export function saveSettings(client: HttpClient, patch: SettingsPatch): Promise<Settings> {
	return client.put<Settings>(SETTINGS_URL, patch);
}

/** The engine's refusal of a tenant an operator withheld the plugin from. */
export const WITHHELD = 'TENANT_FEATURE_WITHHELD';

/** A gate, plus a tenant the operator withheld the plugin from, which no role or retry changes. */
export type ConnectionsGate = Gate | { state: 'withheld' };

/** What a refused read on this page means. */
export function connectionsGate(err: unknown): ConnectionsGate {
	if (err instanceof ApiError && err.status === 403 && errorCodeOf(err) === WITHHELD) return { state: 'withheld' };
	return gateOf(err, couldNotLoad('builder connections'));
}

/** Schemas a page may show: the builder's own and the engine's are never offered. */
export function showable(names: readonly string[]): string[] {
	return names.filter((n) => !n.startsWith('lyeve_builder_') && !n.startsWith('sys_'));
}

/** The lifetimes a person may pick when the tenant allows at most `max` days. */
export function lifetimesUpTo(max: number): number[] {
	return LIFETIMES.filter((d) => d <= max);
}

/** The name a browser gave, cut for a table cell or a drawer line. The full text goes in a title. */
export function shortLabel(label: string, max = 60): string {
	const chars = Array.from(label);
	return chars.length > max ? `${chars.slice(0, max - 3).join('')}...` : label;
}

/** The status word a reader sees for a connection, and the tone of its dot. */
export function statusOf(status: string): { label: string; tone: StatusTone } {
	switch (status) {
		case 'approved':
			return { label: 'Active', tone: 'success' };
		case 'expired':
			return { label: 'Expired', tone: 'neutral' };
		case 'revoked':
			return { label: 'Revoked', tone: 'danger' };
		case 'declined':
			return { label: 'Declined', tone: 'neutral' };
		case 'pending':
			return { label: 'Waiting', tone: 'warn' };
		default:
			return { label: status, tone: 'neutral' };
	}
}

/** Who approved a connection, as the Person column shows it. */
export function personOf(c: Pick<Connection, 'approver_email'>): string {
	return c.approver_email?.trim() ? c.approver_email : 'Removed person';
}

/** The sentences the drawer shows, one per outcome the engine can answer. */
export const SAID = {
	malformed: 'Enter the eight-character code the builder shows, such as K7F3-A2M9.',
	unknown: 'No request matches this code. Check the code the builder shows.',
	expired: 'This code expired. Connect again from the builder to get a new one.',
	decided: 'This request was already approved or declined.',
	keyChanged: 'The key changed after you opened this request. Find the request again.',
	lifetime: 'An administrator shortened how long a connection can last after you opened this request. Choose again.',
	stepUpMissing: 'Enter your password or your authentication code.',
	approvalUnavailable: 'Approving connections is not available on this engine.',
	checkUnavailable: 'Could not check your password or authentication code. The connection was not approved. Try again.',
	withheld: 'Builder connections are not available to this tenant. Ask a super admin to make them available.',
	lookupFailed: 'Could not load this request. Try again.',
	approveOutage: 'Could not confirm the approval. Check whether the connection shows in the list, then try again.',
	declineOutage: 'Could not confirm the request was declined. Find it again to see whether it is still waiting.',
	revokeOutage: 'Could not confirm the connection was revoked. Check its status in the list, then try again.',
	revokeAllFailed: 'Could not revoke the connections. Check their status in the list, then try again.',
	settingOutage: 'Could not confirm the setting was saved. Reload the page to check it, then try again.',
} as const;
