/**
 * The people who sign in to one of the tenant's sites, the invitations that
 * let them in, and what the site opens to them. A member's account signs in to
 * the site alone, never to the console.
 */
import type { HttpClient } from '@lyeve-labs/client';
import { query } from '#lib/api/list.ts';

export interface SiteMember {
	id: string;
	/** Empty for an account whose person was erased. */
	address: string;
	disabled: boolean;
	joined_at: string;
	/** Null for a member in no organization. An older builder sends no key, which leaves it unknown. */
	organization_id?: string | null;
}

/** An invitation nobody has accepted or revoked. An expired one stays listed for a while, so it can be sent again. */
export interface Invitation {
	id: string;
	address: string;
	organization_id: string | null;
	/** Null once the person who sent it was erased. */
	invited_by: string | null;
	/** Empty when the sender's account is not one of this tenant's. */
	invited_by_address: string;
	created_at: string;
	expires_at: string;
}

type Page<T> = { data?: T[] | null; total?: number } | null;

const at = (site: string, rest: string) => `/api/admin/builder/sites/${encodeURIComponent(site)}/${rest}`;

async function pageOf<T>(client: HttpClient, path: string, limit: number, offset: number): Promise<{ rows: T[]; total: number }> {
	const res = await client.get<Page<T>>(`${path}${query({ limit, offset })}`);
	return { rows: res?.data ?? [], total: res?.total ?? 0 };
}

/** One page of a site's members, the latest to join first. */
export function listSiteMembers(client: HttpClient, site: string, limit: number, offset: number) {
	return pageOf<SiteMember>(client, at(site, 'members'), limit, offset);
}

/** Disabling ends the member's sessions. Enabling is refused with 402 when the tenant has no room for another member. */
export async function setMemberDisabled(client: HttpClient, site: string, member: string, disabled: boolean): Promise<void> {
	await client.put(at(site, `members/${encodeURIComponent(member)}/state`), { disabled });
}

/** One page of a site's open invitations, the latest first. */
export function listInvitations(client: HttpClient, site: string, limit: number, offset: number) {
	return pageOf<Invitation>(client, at(site, 'invitations'), limit, offset);
}

/** Mails an invitation. Inviting an address again sends a new link and ends the earlier one. */
export async function sendInvitation(client: HttpClient, site: string, address: string, organization: string): Promise<void> {
	await client.post(at(site, 'invitations'), { address, ...(organization ? { organization_id: organization } : {}) });
}

export async function revokeInvitation(client: HttpClient, site: string, id: string): Promise<void> {
	await client.delete(at(site, `invitations/${encodeURIComponent(id)}`));
}

/** Whether people can sign up on the site by themselves. */
export async function getSignUp(client: HttpClient, site: string): Promise<boolean> {
	return (await client.get<{ sign_up: boolean }>(at(site, 'member-settings'))).sign_up;
}

export async function saveSignUp(client: HttpClient, site: string, on: boolean): Promise<void> {
	await client.put(at(site, 'member-settings'), { sign_up: on });
}

/** The names of the content types the site opens to its members. */
export async function getMemberTypes(client: HttpClient, site: string): Promise<string[]> {
	const res = await client.get<{ types?: { name: string }[] | null }>(at(site, 'member-types'));
	return (res.types ?? []).map((t) => t.name);
}

/** Makes `types` the whole list, in place of the one before. */
export async function saveMemberTypes(client: HttpClient, site: string, types: string[]): Promise<void> {
	await client.put(at(site, 'member-types'), { types });
}
