import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ROLES, ROLE_OPTIONS, accountRoleOptions, customRolesOf, roleName, rolesInWords } from './roles';

const read = (rel: string) =>
	readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

describe('the role list', () => {
	it('offers the four roles this engine issues, least privileged first', () => {
		expect(ROLES).toEqual(['viewer', 'editor', 'admin', 'super_admin']);
	});

	// Without viewer, a read-only key could not be created from the admin.
	it('offers viewer, which is what a read-only credential is', () => {
		expect(ROLE_OPTIONS.map((o) => o.value)).toContain('viewer');
	});

	it('submits the role name the engine stores, and shows it in words', () => {
		expect(ROLE_OPTIONS).toEqual(ROLES.map((role) => ({ value: role, label: roleName(role) })));
	});
});

// A list of users printed super_admin where the account page said super
// admin, so every badge takes its name from here.
describe('roleName', () => {
	it('names the four built-in roles in words', () => {
		expect(ROLES.map(roleName)).toEqual(['Viewer', 'Editor', 'Admin', 'Super admin']);
	});

	it('keeps a custom role under its own name', () => {
		expect(roleName('reviewer')).toBe('reviewer');
		expect(roleName('site_member')).toBe('Site member');
	});
});

// A page that declares its own ROLE_OPTIONS can disagree with the others on
// order and on membership. Nothing but this assertion stops a second copy.
describe('the pages that pick roles', () => {
	const pages = [
		'../routes/(admin)/admin/users/+page.svelte',
		'../routes/(admin)/admin/api-keys/+page.svelte',
	];

	it('take the list from here rather than declaring one', () => {
		for (const page of pages) {
			const src = read(page);
			expect(src, page).toContain("from '#lib/roles.ts'");
			expect(src, page).not.toMatch(/const ROLE_OPTIONS\s*=/);
		}
	});
});

describe('rolesInWords', () => {
	it('names the roles a check admits, least privileged first', () => {
		expect(rolesInWords(['super_admin', 'admin'])).toBe('an admin or a super admin');
		expect(rolesInWords(['super_admin', 'editor', 'admin'])).toBe('an editor, an admin or a super admin');
		expect(rolesInWords(['super_admin'])).toBe('a super admin');
	});
});

describe('accountRoleOptions', () => {
	it('names each built-in role in words and says what it opens', () => {
		const options = accountRoleOptions([]);
		expect(options.map((o) => [o.value, o.label])).toEqual([
			['viewer', 'Viewer'],
			['editor', 'Editor'],
			['admin', 'Admin'],
			['super_admin', 'Super admin'],
		]);
		for (const option of options) expect(option.description, option.value).toBeTruthy();
		expect(options[1].description).toContain('permission rule');
		expect(options[2].description).toContain('Content and Media');
	});

	it('offers each custom role once, after the built-in four, under its own name', () => {
		const options = accountRoleOptions(['reviewer', 'editor', 'author', 'reviewer']);
		expect(options.map((o) => o.value)).toEqual(['viewer', 'editor', 'admin', 'super_admin', 'author', 'reviewer']);
		expect(options[4]).toMatchObject({ label: 'author', description: expect.stringContaining('permission rules') });
	});
});

describe('customRolesOf', () => {
	it('lists the roles the permission rules name beyond the built-in four, once each', () => {
		const rules = [{ role: 'reviewer' }, { role: 'editor' }, { role: 'author' }, { role: 'reviewer' }, { role: ' ' }];
		expect(customRolesOf(rules)).toEqual(['author', 'reviewer']);
	});

	it('leaves out the site member role, which no picker may offer', () => {
		expect(customRolesOf([{ role: 'site_member' }, { role: 'author' }])).toEqual(['author']);
	});
});
