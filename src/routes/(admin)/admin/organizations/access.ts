import { error } from '@sveltejs/kit';
import type { User } from '@lyeve-labs/client';
import { rolesInWords } from '#lib/roles.ts';

/** The roles the engine lets read and change a tenant's organizations. */
export const ORGANIZATION_ADMINS = ['admin', 'super_admin'];

export const ORGANIZATION_GONE = 'This organization no longer exists.';

/** What both pages say on an engine without the routes behind them. */
export const ORGANIZATIONS_ABSENT = 'Organizations need a newer version of the multitenant plugin.';

/** Refuses the page to a role the engine would refuse. */
export function openedBy(user: User): User {
	if (!ORGANIZATION_ADMINS.some((role) => user.roles.includes(role))) {
		error(403, `Only ${rolesInWords(ORGANIZATION_ADMINS)} can open this page.`);
	}
	return user;
}
