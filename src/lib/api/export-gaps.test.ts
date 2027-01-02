import { describe, expect, it } from 'vitest';
import { exportGaps, type ExportAnswer } from './export-gaps';

function answer(errors: ExportAnswer['errors'], scope?: ExportAnswer['scope']): ExportAnswer {
	return { identifier: 'jane@example.com', plugins: {}, errors, scope, summary: { total_records: 0, plugins_queried: 1, plugins_with_data: 0 } };
}

const none = { failed: 0, noTenant: false, tenantsUnread: false, tenants: [], shared: false, stopped: [], other: false };

describe('exportGaps', () => {
	it('finds no gap in a complete export, with or without a scope', () => {
		expect(exportGaps(answer([]))).toBeNull();
		expect(exportGaps(answer([], { tenants_requested: 1, tenants_covered: 1 }))).toBeNull();
	});

	// The errors are the engine's own, word for word.
	it.each([
		['a plugin that failed', { index: 2, error: 'export failed for plugin' }, { failed: 1 }],
		['a plugin that failed and names its section', { index: 0, section: 'comments', error: 'export failed for plugin' }, { failed: 1 }],
		['an account in another tenant', { index: -1, error: 'the subject has an account in a tenant this export did not read: globex' }, { tenantsUnread: true, tenants: ['globex'] }],
		['a membership in another tenant', { index: -1, error: 'the subject is a member of a tenant this export did not read: initech' }, { tenantsUnread: true, tenants: ['initech'] }],
		['memberships that could not be read', { index: -1, error: 'the tenants the subject is a member of could not be read, so this export may not have read them all' }, { tenantsUnread: true }],
		['rows another account shares', { index: -1, error: "some rows were left out because they cannot be told apart from another account's data" }, { shared: true }],
		['a plugin that is not running', { index: -1, section: 'forms', error: 'the forms plugin is not running, so the rows it kept were not read' }, { stopped: ['forms'] }],
		['a gap it does not know', { index: -1, error: 'a reason a later engine adds' }, { other: true }],
	])('tells %s apart', (_, error, expected) => {
		expect(exportGaps(answer([error]))).toEqual({ ...none, ...expected });
	});

	it('reads an export that reached no tenant as one, though the engine lists no error', () => {
		expect(exportGaps(answer([], { tenants_requested: 1, tenants_covered: 0 }))).toEqual({ ...none, noTenant: true, tenantsUnread: true });
	});

	it('tells an export short of one tenant from one that reached none', () => {
		expect(exportGaps(answer([], { tenants_requested: 2, tenants_covered: 1 }))).toEqual({ ...none, tenantsUnread: true });
	});
});
