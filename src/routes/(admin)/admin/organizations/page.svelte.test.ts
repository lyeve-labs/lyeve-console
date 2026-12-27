// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/forms', () => ({ enhance: () => ({ destroy() {} }) }));
vi.mock('$app/state', () => ({ page: { url: new URL('http://localhost/admin/organizations'), data: {} } }));

import ListPage from './+page.svelte';
import DetailPage from './[id]/+page.svelte';

afterEach(cleanup);

const ACME = { id: 'o1', name: 'Acme', accounts: 2, created_at: '2026-12-01T00:00:00Z' };
const ADA = { id: 'u1', email: 'ada@acme.test', disabled: true, joined_at: '2026-12-02T00:00:00Z' };
const REFUSED = { kind: 'feature', feature: 'example', plugin: 'example', upgradeUrl: '' };

const listProps = (rows: unknown[] = [ACME], form: unknown = null) =>
	({ data: { organizations: { ok: true, value: { rows, total: rows.length } }, limit: 50, offset: 0 }, form }) as never;
const detailProps = (rows: unknown[] = [ADA], form: unknown = null, findsEveryAccount = true) =>
	({ data: { organization: ACME, accounts: { ok: true, value: { rows, total: rows.length } }, limit: 50, offset: 0, findsEveryAccount }, form }) as never;
const said = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ');

describe('the organizations page', () => {
	it('lists each organization with its accounts and a link to them', () => {
		render(ListPage, { props: listProps() });
		expect(screen.getByRole('link', { name: 'Acme' }).getAttribute('href')).toBe('/admin/organizations/o1');
		expect(screen.getByRole('cell', { name: '2' })).toBeTruthy();
	});

	it('offers a first organization when there is none', () => {
		const { container } = render(ListPage, { props: listProps([]) });
		expect(said(container)).toContain('No organizations yet');
		expect(screen.getAllByRole('button', { name: 'New organization' }).length).toBeGreaterThan(0);
	});

	it('names the engine that lacks the routes, and offers nothing to create', () => {
		const { container } = render(ListPage, {
			props: { data: { organizations: { ok: false, gate: { state: 'absent' } }, limit: 50, offset: 0 }, form: null } as never,
		});
		expect(said(container)).toContain('Organizations need a newer version of the multitenant plugin.');
		expect(screen.queryByRole('button', { name: 'New organization' })).toBeNull();
	});

	it('shows a license refusal in the drawer that met it, and a failed delete above the list', async () => {
		const { container, rerender } = render(ListPage, { props: listProps() });
		await fireEvent.click(screen.getByRole('button', { name: 'New organization' }));
		await rerender(listProps([ACME], { action: 'create', error: 'x', refused: REFUSED }));
		expect(said(document.querySelector('#organization-form'))).toContain('Not included in your license');
		cleanup();
		render(ListPage, { props: listProps([ACME], { action: 'delete', error: 'This organization still has accounts.' }) });
		expect(said(document.body)).toContain('This organization still has accounts.');
		expect(container).toBeTruthy();
	});

	it('renames through the drawer with the stored name filled in', async () => {
		render(ListPage, { props: listProps() });
		await fireEvent.click(screen.getByRole('button', { name: 'Actions for Acme' }));
		await fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
		const form = document.querySelector('#organization-form') as HTMLFormElement;
		expect(form.getAttribute('action')).toBe('?/rename');
		expect(Object.fromEntries(new FormData(form))).toEqual({ id: 'o1', name: 'Acme' });
	});
});

describe('the page of one organization', () => {
	it('lists its accounts and marks a disabled one', () => {
		render(DetailPage, { props: detailProps() });
		expect(said(screen.getByRole('row', { name: /ada@acme\.test/ }))).toContain('Disabled');
		expect(screen.getByRole('button', { name: 'Remove ada@acme.test' })).toBeTruthy();
	});

	it('says what the person will read before an account is added', async () => {
		render(DetailPage, { props: detailProps([]) });
		await fireEvent.click(screen.getByRole('button', { name: 'Add account' }));
		const text = said(document.querySelector('#account-form'));
		expect(text).toContain('Every entry that belongs to Acme');
		expect(text).toContain('adding it here removes it from any other');
		expect(text).toContain('Enter the address of an account in this tenant.');
	});

	it('tells an admin which addresses can be added', async () => {
		render(DetailPage, { props: detailProps([], null, false) });
		await fireEvent.click(screen.getByRole('button', { name: 'Add account' }));
		expect(said(document.querySelector('#account-form'))).toContain('A super admin can add any other account.');
	});
});
