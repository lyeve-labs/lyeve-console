/**
 * The organizations of one tenant and the accounts in each. A permission rule
 * can open an organization's entries to the accounts in it, so putting an
 * account in one grants access.
 */
import { ApiError, type HttpClient, type User } from '@lyeve-labs/client';
import { listSites } from '#lib/api/connected-editors.ts';
import { query, readAll } from '#lib/api/list.ts';
import { listSiteMembers, type SiteMember } from '#lib/api/site-members.ts';

const URL_BASE = '/api/admin/organizations';

export interface Organization {
	id: string;
	name: string;
	/** How many accounts are in it. */
	accounts: number;
	created_at: string;
}

export interface OrganizationAccount {
	id: string;
	email: string;
	disabled: boolean;
	joined_at: string;
}

const at = (id: string) => `${URL_BASE}/${encodeURIComponent(id)}`;
const memberAt = (id: string, account: string) => `${at(id)}/members/${encodeURIComponent(account)}`;

/** One page of the tenant's organizations, by name. */
export async function listOrganizations(client: HttpClient, limit: number, offset: number): Promise<{ rows: Organization[]; total: number }> {
	const res = await client.get<{ organizations?: Organization[] | null; total?: number } | null>(`${URL_BASE}${query({ limit, offset })}`);
	return { rows: res?.organizations ?? [], total: res?.total ?? 0 };
}

/** The most rows the engine puts in one page of any list read here. */
const PAGE = 500;

/** One organization, or null when the tenant has none by that id. The engine has no read of a single one, so this reads the list up to it. */
export async function findOrganization(client: HttpClient, id: string): Promise<Organization | null> {
	const found = (o: Organization) => o.id === id;
	const { rows } = await readAll((limit, offset) => listOrganizations(client, limit, offset), PAGE, Infinity, (read) => read.some(found));
	return rows.find(found) ?? null;
}

/** One page of the accounts in an organization, by address. */
export async function listOrganizationAccounts(
	client: HttpClient,
	id: string,
	limit: number,
	offset: number,
): Promise<{ rows: OrganizationAccount[]; total: number }> {
	const res = await client.get<{ members?: OrganizationAccount[] | null; total?: number } | null>(`${at(id)}/members${query({ limit, offset })}`);
	return { rows: res?.members ?? [], total: res?.total ?? 0 };
}

/** The most organizations whose accounts one read of `organizationsOf` asks for, and how many it asks for together. */
const MOST_READ = 48;
const TOGETHER = 8;

/**
 * The organization each of the accounts belongs to, by account id. No route
 * answers this for an account, so the organizations are read a few at a time
 * until every account is found. An account in none makes that all of them, so
 * each organization gets one call and there are at most `MOST_READ` of them.
 * `complete` is false when that left accounts unread.
 */
export async function organizationsOf(
	client: HttpClient,
	organizations: readonly Organization[],
	accounts: readonly string[],
): Promise<{ of: Record<string, string>; complete: boolean }> {
	const of: Record<string, string> = {};
	const wanted = new Set(accounts);
	const left = organizations.filter((o) => o.accounts > 0);
	let cut = false;
	for (let read = 0; read < MOST_READ && wanted.size > 0 && left.length > 0; read += TOGETHER) {
		await Promise.all(
			left.splice(0, TOGETHER).map(async (o) => {
				// One deleted since the list was read has no accounts left.
				const { rows, total } = await listOrganizationAccounts(client, o.id, PAGE, 0).catch(orNone({ rows: [], total: 0 }));
				if (rows.length < total) cut = true;
				for (const { id } of rows) if (wanted.delete(id)) of[id] = o.id;
			}),
		);
	}
	return { of, complete: wanted.size === 0 || (left.length === 0 && !cut) };
}

/** Every organization of the tenant, by name. */
export async function allOrganizations(client: HttpClient): Promise<Organization[]> {
	return (await readAll((limit, offset) => listOrganizations(client, limit, offset), PAGE)).rows;
}

export function createOrganization(client: HttpClient, name: string): Promise<Organization> {
	return client.post<Organization>(URL_BASE, { name });
}

export async function renameOrganization(client: HttpClient, id: string, name: string): Promise<void> {
	await client.put(at(id), { name });
}

/** The engine answers 409 while an account is in it. */
export async function deleteOrganization(client: HttpClient, id: string): Promise<void> {
	await client.delete(at(id));
}

/** Puts an account in an organization, and out of the one it was in. */
export async function addToOrganization(client: HttpClient, id: string, account: string): Promise<void> {
	await client.put(memberAt(id, account), {});
}

export async function removeFromOrganization(client: HttpClient, id: string, account: string): Promise<void> {
	await client.delete(memberAt(id, account));
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The ids of the accounts that sign in with an address, as far as the reader
 * may look. Only a super admin reads the accounts of the engine. An admin
 * reads the people who sign in to the tenant's sites, so an admin finds those.
 */
export async function accountsByAddress(client: HttpClient, reader: User, address: string): Promise<string[]> {
	if (!reader.roles.includes('super_admin')) return siteMembersByAddress(client, address);
	const users = (await client.get<User[] | null>(`/api/admin/users${query({ q: address, limit: 200, offset: 0 })}`)) ?? [];
	const hits = users.filter((u) => same(u.email, address));
	// An address a tenant's identity provider supplied can repeat in another
	// tenant, and the account whose home is this one is the one meant.
	const home = hits.filter((u) => u.tenant_id === reader.tenant_id);
	return (hits.length > 1 && home.length === 1 ? home : hits).map((u) => u.id);
}

/** An engine without sites, or without members on them, has nobody to find. */
const orNone = <T>(none: T) => (err: unknown): T => {
	if (err instanceof ApiError && err.status === 404) return none;
	throw err;
};

async function siteMembersByAddress(client: HttpClient, address: string): Promise<string[]> {
	for (const site of await listSites(client).catch(orNone([]))) {
		const { rows } = await readAll(
			(limit, offset) => listSiteMembers(client, site.id, limit, offset),
			PAGE,
			Infinity,
			(read) => read.some((m) => same(m.address, address)),
		).catch(orNone({ rows: [] as SiteMember[], total: 0 }));
		const hit = rows.find((m) => same(m.address, address));
		if (hit) return [hit.id];
	}
	return [];
}
