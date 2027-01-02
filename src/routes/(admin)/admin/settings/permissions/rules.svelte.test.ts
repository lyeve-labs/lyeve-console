import { describe, expect, it } from 'vitest';
import type { Permission, Schema } from '@lyeve-labs/client';
import { RuleMatrix, rollUp, parentOf, schemaLabel, type RuleSource } from './rules.svelte';

let n = 0;
function rule(role: string, schema_name: string, actions: string[], field_mask: string[] = []): Permission {
	n++;
	return { id: `r${n}`, role, schema_name, actions, field_mask, created_at: '2026-01-01T00:00:00Z' } as Permission;
}

function matrix(permissions: Permission[], schemas: string[] = ['article', 'page'], flows: string[] = []) {
	const source: RuleSource = {
		permissions,
		schemas: schemas.map((name) => ({ name }) as Schema),
		flows: flows.map((slug) => ({ id: slug, slug, name: slug })),
	};
	return new RuleMatrix(() => source);
}

describe('rule matrix', () => {
	it('folds an empty set to none, never to all', () => {
		expect(rollUp([], () => true)).toBe('none');
		expect(rollUp([1, 2], (x) => x === 1)).toBe('some');
		expect(rollUp([1, 2], () => true)).toBe('all');
	});

	it('names the parent rule of each kind of resource', () => {
		expect(parentOf('article')).toBe('*');
		expect(parentOf('flow:sync')).toBe('flows');
		expect(parentOf('*')).toBeNull();
		expect(parentOf('flows')).toBeNull();
		expect(schemaLabel('*')).toBe('every content type');
		expect(schemaLabel('flows')).toBe('All flows');
	});

	it('seeds the built-in roles and adds every role a rule names', () => {
		expect(matrix([rule('reviewer', '*', [])]).allRoles).toEqual(['super_admin', 'admin', 'editor', 'reviewer']);
	});

	it('lets a schema rule replace the wildcard rule on that schema alone', () => {
		const m = matrix([rule('editor', '*', ['read', 'update']), rule('editor', 'article', ['create'])]);
		expect(m.effectiveActions('editor', 'article')).toEqual(['create']);
		expect(m.effectiveActions('editor', 'page')).toEqual(['read', 'update']);
		expect(m.markFor('editor', 'article', 'read')).toBe('none');
		expect(m.markFor('editor', 'article', 'create')).toBe('stored');
		expect(m.markFor('editor', 'page', 'read')).toBe('inherited');
		expect(m.markText('editor', 'article', 'read')).toBe(
			'editor is denied read on article. This rule replaces the wildcard rule, which grants it.',
		);
	});

	it('reads the rules again when the data it was given changes', () => {
		const source = $state<RuleSource>({ permissions: [rule('editor', '*', ['read'])], schemas: [{ name: 'article' }] as Schema[] });
		const m = new RuleMatrix(() => source);
		expect(m.markFor('editor', 'article', 'read')).toBe('inherited');
		source.permissions = [rule('editor', 'article', [])];
		expect(m.markFor('editor', 'article', 'read')).toBe('none');
		source.permissions = [rule('editor', 'article', ['read'])];
		expect(m.markFor('editor', 'article', 'read')).toBe('stored');
	});

	it('marks the exempt role exempt whatever its rules say', () => {
		const m = matrix([rule('super_admin', 'article', [])]);
		expect(m.markFor('super_admin', 'article', 'read')).toBe('exempt');
	});

	it('marks a write action as having no effect where the role cannot write entries', () => {
		const m = matrix([rule('reviewer', '*', ['read', 'delete']), rule('reviewer', 'article', ['create', 'read'])]);
		expect(m.markFor('reviewer', 'article', 'create')).toBe('no-effect');
		expect(m.markFor('reviewer', 'article', 'read')).toBe('stored');
		expect(m.markFor('reviewer', 'article', 'update')).toBe('none');
		expect(m.markFor('reviewer', '*', 'delete')).toBe('no-effect');
		expect(m.markFor('reviewer', 'page', 'delete')).toBe('no-effect');
		expect(m.markText('reviewer', 'article', 'create')).toBe(
			'reviewer is denied create on article. The action has no effect in this rule. Only an editor, an admin or a super admin can create, update or delete entries.',
		);
		expect(m.markText('reviewer', 'page', 'delete')).toContain('The action has no effect in the wildcard rule.');
		expect(m.markText('reviewer', 'article', 'delete')).toBe('reviewer is denied delete on article.');
	});

	it('counts no write action a role cannot use as granted in its summary', () => {
		const m = matrix([rule('reviewer', '*', ['create', 'read'])]);
		expect(m.summaryState('reviewer', 'create')).toBe('none');
		expect(m.summaryText('reviewer', 'create')).toBe('reviewer is denied create on every content type. reviewer is denied create on every flow.');
		expect(m.summaryText('reviewer', 'read')).toContain('reviewer is allowed read on every content type.');
	});

	it.each([
		['editor', 'article'],
		['admin', 'article'],
		['@anonymous', 'article'],
		['site_member', 'article'],
		['reviewer', 'flow:sync'],
		['reviewer', 'reviews'],
	])('draws a write action of %s on %s as allowed', (role, resource) => {
		const m = matrix([rule(role, resource, ['create'])], ['article'], ['sync']);
		expect(m.markFor(role, resource, 'create')).toBe('stored');
	});

	it('keeps the wildcard rule away from flows in the summary', () => {
		const m = matrix([rule('editor', '*', ['read'])], ['article'], ['sync']);
		expect(m.summaryState('editor', 'read')).toBe('some');
		expect(m.summaryText('editor', 'read')).toBe('editor is allowed read on every content type. editor is denied read on every flow.');
		expect(m.summaryText('editor', 'activate')).toBe('editor is denied activate on every flow.');
	});

	it('measures content types by the wildcard while none exists, with and without a rule naming admin', () => {
		const fresh = matrix([], [], []);
		expect(fresh.summaryState('admin', 'create')).toBe('all');
		expect(fresh.summaryText('admin', 'create')).toBe('admin is allowed create on every content type. admin is allowed create on every flow.');
		expect(fresh.summaryState('editor', 'create')).toBe('none');
		expect(fresh.summaryText('editor', 'create')).toBe('editor is denied create on every content type. editor is denied create on every flow.');

		const ruled = matrix([rule('admin', '*', ['read'])], [], []);
		expect(ruled.summaryState('admin', 'create')).toBe('some');
		expect(ruled.summaryText('admin', 'create')).toBe('admin is denied create on every content type. admin is allowed create on every flow.');
		expect(ruled.summaryText('admin', 'read')).toBe('admin is allowed read on every content type. admin is allowed read on every flow.');
	});

	it('lists the site member role where sites are served, and offers it content types alone', () => {
		expect(matrix([]).allRoles).not.toContain('site_member');
		const schemas = [{ name: 'task' }, { name: 'page' }] as Schema[];
		const m = new RuleMatrix(() => ({ permissions: [], schemas, flows: [{ id: 'f1', slug: 'sync', name: 'Sync' }], servesSites: true }));
		expect(m.allRoles).toContain('site_member');
		expect(m.unruledSchemas('site_member').map((o) => o.value)).toEqual(['page', 'task']);
		expect(m.unruledSchemas('editor').map((o) => o.value)).toContain('flow:sync');
	});

	describe("the builder's own content types", () => {
		const PAGES = 'lyeve_builder_pages';
		const on = (permissions: Permission[], servesSites = true, signInPages = true) =>
			new RuleMatrix(() => ({ permissions, schemas: [{ name: 'page' }] as Schema[], servesSites, signInPages }));
		const offered = (m: RuleMatrix, role: string) => m.unruledSchemas(role).map((o) => o.value);

		it('can be named in a new rule while the builder runs', () => {
			expect(offered(on([]), 'editor').filter((name) => name.startsWith('lyeve_builder_'))).toEqual([
				'lyeve_builder_blocks',
				'lyeve_builder_drafts',
				'lyeve_builder_login',
				'lyeve_builder_pages',
				'lyeve_builder_publishes',
				'lyeve_builder_sections',
				'lyeve_builder_sites',
				'lyeve_builder_themes',
			]);
			expect(offered(on([], false), 'editor')).not.toContain(PAGES);
		});

		it('leave out the sign-in page where the engine has none', () => {
			expect(offered(on([], true, false), 'editor')).toContain(PAGES);
			expect(offered(on([], true, false), 'editor')).not.toContain('lyeve_builder_login');
		});

		it('are not offered again where the role has a rule', () => {
			const m = on([rule('editor', PAGES, ['read'])]);
			expect(offered(m, 'editor')).not.toContain(PAGES);
			expect(offered(m, 'editor')).toContain('lyeve_builder_sites');
		});

		it('are not offered for visitors, who never read them', () => {
			expect(offered(on([rule('@anonymous', 'flows', ['read'])]), '@anonymous')).not.toContain(PAGES);
			expect(offered(on([]), 'site_member')).toEqual(['page']);
		});
	});

	it('counts a rule on a dropped schema among the role resources', () => {
		const m = matrix([rule('editor', 'gone', ['read'])]);
		expect(m.roleSchemas.editor).toContain('gone');
		expect(m.unruledSchemas('editor').map((o) => o.value)).not.toContain('gone');
	});

	it('says an empty rule replaces a grant only where something is inherited or admin holds a flow', () => {
		const m = matrix([rule('editor', '*', ['read'])]);
		expect(m.replacesAGrant('editor', 'article')).toBe(true);
		expect(m.replacesAGrant('reviewer', 'article')).toBe(false);
		expect(m.replacesAGrant('admin', 'flow:sync')).toBe(true);
		expect(m.replacesAGrant('editor', '')).toBe(false);
	});
});
