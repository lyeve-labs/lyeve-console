/**
 * The roles an account or a key can hold, in one place, so the user picker
 * and the key picker offer the same four in the same order.
 *
 * The membership is the engine's. Its route guards name admin, editor and
 * super_admin, and every read route is open to any authenticated caller, which
 * is what viewer is: an account that reads and writes nothing. The engine
 * validates no list on the way in, so a role is whatever string is sent and
 * only this file keeps the two pickers offering the same four.
 */
/**
 * Least privileged first. The order is a privilege ladder rather than an
 * accident of who wrote the list, and it puts the safe choice where a reader
 * lands rather than the one that grants everything.
 */
export const ROLES = ['viewer', 'editor', 'admin', 'super_admin'] as const;

export type Role = (typeof ROLES)[number];

/**
 * The role of a person who signs in to one of the tenant's sites. The engine
 * gives it when they join, no picker offers it, and an account that holds any
 * other role is no member.
 */
export const MEMBER_ROLE = 'site_member';

/** A role as a sentence names it: "a super admin", "an editor". */
function roleInWords(role: string): string {
	const name = role.replaceAll('_', ' ');
	return `${/^[aeiou]/.test(name) ? 'an' : 'a'} ${name}`;
}

/**
 * The roles a check admits, as a refusal names them, least privileged first:
 * "an admin or a super admin". A role outside the four goes last.
 */
export function rolesInWords(roles: readonly string[]): string {
	const rank = (r: string) => ((ROLES as readonly string[]).includes(r) ? ROLES.indexOf(r as Role) : ROLES.length);
	const named = [...roles].sort((a, b) => rank(a) - rank(b)).map(roleInWords);
	return named.length < 2 ? (named[0] ?? '') : `${named.slice(0, -1).join(', ')} or ${named[named.length - 1]}`;
}

/**
 * What an account holding each built-in role can do, as the user form says it.
 *
 * The content and media screens call admin routes the engine opens to admin
 * and super_admin alone, whatever the permission rules say. Below admin, a
 * role gets nothing from the engine until a rule names it, and then only
 * through the content API: a viewer may read, and an editor may also write.
 */
const ACCOUNT_ROLES: Record<Role, { label: string; description: string }> = {
	viewer: { label: 'Viewer', description: 'Reads entries through the API, only where a permission rule allows it.' },
	editor: {
		label: 'Editor',
		description: 'Reads and writes entries through the API, only where a permission rule allows it.',
	},
	admin: {
		label: 'Admin',
		description: 'Opens Content and Media and edits every content type, unless a permission rule limits admins.',
	},
	super_admin: { label: 'Super admin', description: 'Does everything an admin does, and manages users and permissions.' },
};

/**
 * A role as a badge or a picker names it: "Super admin" for the stored
 * `super_admin`, and a custom role under its own name.
 */
export function roleName(role: string): string {
	if (role === MEMBER_ROLE) return 'Site member';
	return (ROLES as readonly string[]).includes(role) ? ACCOUNT_ROLES[role as Role].label : role;
}

/** The same four as picker options. The value is the role the engine stores. */
export const ROLE_OPTIONS: { value: string; label: string }[] = ROLES.map((role) => ({
	value: role,
	label: roleName(role),
}));

/**
 * The roles the user form offers: the built-in four, then each custom role
 * once, sorted, under its own name.
 */
export function accountRoleOptions(custom: readonly string[]): { value: string; label: string; description: string }[] {
	const builtIn = ROLES.map((role) => ({ value: role, ...ACCOUNT_ROLES[role] }));
	const extra = customRolesOf(custom.map((role) => ({ role }))).map((role) => ({
		value: role,
		label: role,
		description: 'Custom role. Gets only what its permission rules allow.',
	}));
	return [...builtIn, ...extra];
}

/** The roles a set of permission rules names beyond the built-in four and the site member role, once each, sorted. */
export function customRolesOf(rules: readonly { role?: unknown }[]): string[] {
	const named = rules.map((rule) => (typeof rule.role === 'string' ? rule.role.trim() : ''));
	return [...new Set(named.filter((role) => role && role !== MEMBER_ROLE && !(ROLES as readonly string[]).includes(role)))].sort();
}
