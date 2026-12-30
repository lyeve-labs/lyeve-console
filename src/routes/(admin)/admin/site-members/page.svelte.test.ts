// @vitest-environment jsdom
import { tick } from 'svelte';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rowAction } from '#lib/test-row-menu.ts';

type Submit = (input: { cancel: () => void; formData: FormData }) => unknown;
const kit = vi.hoisted(() => ({ agrees: false, confirm: vi.fn(), success: vi.fn(), refresh: vi.fn(async () => {}), submits: new Map<string, unknown>() }));
vi.mock('$app/forms', () => ({
	enhance: (node: HTMLFormElement, submit: unknown) => {
		kit.submits.set(new URL(node.action).search.split('/').at(-1) ?? '', submit);
		return { destroy() {} };
	},
}));
vi.mock('$app/navigation', () => ({ refreshAll: kit.refresh }));
vi.mock('$app/state', () => ({ page: { url: new URL('http://localhost/admin/site-members?site=s1'), data: {} } }));
vi.mock('@lyeve-labs/ui-kit', async (importOriginal) => {
	const real = await importOriginal<Record<string, unknown>>();
	return { ...real, confirm: kit.confirm, toast: { ...(real.toast as object), success: kit.success } };
});

import Page from './+page.svelte';
import { pageServed } from '#lib/served.test-support.ts';

beforeEach(() => {
	kit.confirm.mockReset().mockImplementation(async () => kit.agrees);
	kit.success.mockReset();
	kit.refresh.mockClear();
	kit.agrees = false;
});
afterEach(cleanup);

const ok = <T,>(value: T) => ({ ok: true, value });
const ADA = { id: 'm1', address: 'ada@acme.test', disabled: false, joined_at: '2026-12-01T00:00:00Z', organization_id: 'o1' };
const BOB = { ...ADA, id: 'm2', address: 'bob@acme.test', disabled: true, organization_id: null };
const ERASED = { ...ADA, id: 'm3', address: '', disabled: true };
const EVE = {
	id: 'i1',
	address: 'eve@acme.test',
	organization_id: 'o1',
	organization: 'Acme',
	invited_by: 'u0',
	invited_by_address: 'admin@example.com',
	created_at: '2026-12-01T00:00:00Z',
	expires_at: '2026-12-08T00:00:00Z',
	expired: true,
};
const CAP = { kind: 'cap', cap: 'builder.members', limit: 7, current: 7, upgradeUrl: '' };

function props(open: Record<string, unknown> | null = {}, form: unknown = null) {
	const sites = [{ id: 's1', name: 'Agency' }, { id: 's2', name: 'Portal' }];
	return {
		data: {
			sites: ok(open ? sites : []),
			open: open && {
				site: sites[0],
				perPage: 50,
				members: { page: 1, list: ok({ rows: [ADA, BOB, ERASED], total: 3 }) },
				invitations: { page: 1, list: ok({ rows: [EVE], total: 1 }) },
				signUp: ok(false),
				types: ok(['ticket']),
				openable: ok([{ name: 'article', label: 'Articles', owned: false }, { name: 'ticket', label: 'Tickets', owned: true }]),
				organizations: [{ id: 'o1', name: 'Acme' }],
				organizationsFailed: false,
				...open,
			},
		},
		form,
	} as never;
}
const said = (el: Element | null = document.body) => (el?.textContent ?? '').replace(/\s+/g, ' ');
const row = (name: RegExp) => screen.getByRole('row', { name });
const asked = () => kit.confirm.mock.lastCall as [string, string, unknown];

/** Runs the submit handler behind a form, then lands `result` on it when it was not canceled. */
async function submit(action: string, result: Record<string, unknown> = { type: 'success' }, update = async () => {}) {
	const cancel = vi.fn();
	const formData = new FormData();
	const after = (await (kit.submits.get(action) as Submit)({ cancel, formData })) as ((o: unknown) => Promise<void>) | undefined;
	if (cancel.mock.calls.length === 0) await after?.({ result, update, formElement: document.createElement('form') });
	await tick();
	return { canceled: cancel.mock.calls.length > 0, formData };
}

describe('the site members page', () => {
	it('lists the members of the chosen site with their state and organization', () => {
		render(Page, { props: props() });
		expect(said(row(/ada@acme\.test/))).toContain('Acme');
		expect(said(row(/ada@acme\.test/))).not.toContain('Disabled');
		expect(said(row(/bob@acme\.test/))).toContain('Disabled');
		expect(said(row(/bob@acme\.test/))).toContain('None');
		expect(screen.getByRole('button', { name: 'Enable bob@acme.test' })).toBeTruthy();
		// The person of an erased account cannot be let in again.
		expect(row(/Removed person/).querySelector('button')).toBeNull();
	});

	it.each([
		['a list from an older builder, which names none', undefined],
		['an organization the tenant list does not hold', 'o9'],
	])('keeps %s apart from a member in no organization', (_, organization_id) => {
		const { organization_id: __, ...ada } = ADA;
		const rows = [organization_id ? { ...ada, organization_id } : ada, BOB];
		render(Page, { props: props({ members: { page: 1, list: ok({ rows, total: 2 }) } }) });
		expect(said(row(/ada@acme\.test/))).toContain('Unknown');
		expect(said(row(/ada@acme\.test/))).not.toContain('None');
		expect(said(row(/bob@acme\.test/))).toContain('None');
	});

	it('keeps the organization columns and says so when the organizations did not load', () => {
		render(Page, {
			props: props({ organizations: [], organizationsFailed: true, invitations: { page: 1, list: ok({ rows: [{ ...EVE, organization: null }], total: 1 }) } }),
		});
		expect(said()).toContain('Could not load the organizations. Reload the page to try again.');
		expect(screen.getAllByRole('columnheader', { name: 'Organization' })).toHaveLength(2);
		expect(said(row(/ada@acme\.test/))).toContain('Unknown');
		expect(said(row(/eve@acme\.test/))).toContain('Unknown');
	});

	it('shows no organization where the tenant has none', () => {
		render(Page, { props: props({ organizations: [] }) });
		expect(screen.queryByRole('columnheader', { name: 'Organization' })).toBeNull();
	});

	it('lists each open invitation with who sent it, and marks an expired one', () => {
		render(Page, { props: props() });
		expect(said(row(/eve@acme\.test/))).toMatch(/Expired.*Acme.*admin@example\.com.*2026-12-08/);
	});

	it.each([
		[{ invited_by: null, invited_by_address: '' }, 'Removed person'],
		[{ invited_by_address: '' }, 'A super admin'],
		[{ organization: null }, 'Deleted organization'],
		[{ organization: null, organization_id: null }, 'None'],
	])('says in words what an invitation no longer names: %o', (missing, words) => {
		render(Page, { props: props({ invitations: { page: 1, list: ok({ rows: [{ ...EVE, ...missing }], total: 1 }) } }) });
		expect(said(row(/eve@acme\.test/))).toContain(words);
	});

	it('says what comes first with no site, no member and no invitation', () => {
		render(Page, { props: props(null) });
		expect(said()).toContain('No sites yet');
		expect(screen.getByRole('link', { name: 'Open the builder' }).getAttribute('href')).toBe('https://builder.lyeve.com');
		expect(screen.queryByRole('button', { name: 'New invitation' })).toBeNull();
		cleanup();
		render(Page, { props: props({ members: { page: 1, list: ok({ rows: [], total: 0 }) }, invitations: { page: 1, list: ok({ rows: [], total: 0 }) } }) });
		expect(said()).toContain('No members yet');
		expect(said()).toContain('No open invitations.');
		expect(screen.getAllByRole('button', { name: 'New invitation' })).toHaveLength(2);
	});

	it('says once that the engine is too old, and offers nothing', () => {
		render(Page, { props: props({ members: { page: 1, list: { ok: false, gate: { state: 'absent' } } } }) });
		expect(said().split('Site members need a newer version of the builder plugin.')).toHaveLength(2);
		expect(screen.queryByRole('button', { name: 'New invitation' })).toBeNull();
		expect(screen.queryByRole('switch')).toBeNull();
	});
});

describe('the invite drawer', () => {
	const openDrawer = async () => fireEvent.click(screen.getAllByRole('button', { name: 'New invitation' })[0]);
	const drawer = () => document.querySelector('#invite-form');

	it('posts the site, the address and the organization', async () => {
		render(Page, { props: props() });
		await openDrawer();
		await fireEvent.input(screen.getByLabelText(/^Email/), { target: { value: 'eve@acme.test' } });
		expect(Object.fromEntries(new FormData(drawer() as HTMLFormElement))).toEqual({ site: 's1', address: 'eve@acme.test', organization: '' });
	});

	it('asks for an organization only when the tenant has one, and says when they did not load', async () => {
		render(Page, { props: props({ organizations: [] }) });
		await openDrawer();
		expect(said(drawer())).not.toContain('Organization');
		cleanup();
		render(Page, { props: props({ organizations: [], organizationsFailed: true }) });
		await openDrawer();
		expect(said(drawer())).toContain('Could not load the organizations');
	});

	it('shows its own refusal with the count at the ceiling, and none from before it opened', async () => {
		const { rerender } = render(Page, { props: props({}, { action: 'invite', error: 'From before.' }) });
		await openDrawer();
		expect(said(drawer())).not.toContain('From before.');
		await rerender(props({}, { action: 'invite', error: 'x', refused: CAP }));
		expect(said(drawer())).toContain("You're using 7 of 7 members.");
		expect(said(drawer())).toContain('Disabling one also makes room.');
		await rerender(props({}, { action: 'invite', error: 'Check the highlighted fields.', fields: { address: 'Already a member.' } }));
		expect(screen.getByLabelText(/^Email/).getAttribute('aria-invalid')).toBe('true');
	});

	it('closes once the mail went out, and stays open and reads the lists again after an outage', async () => {
		pageServed(false);
		render(Page, { props: props() });
		await openDrawer();
		await fireEvent.input(screen.getByLabelText(/^Email/), { target: { value: 'eve@acme.test' } });
		await submit('invite', { type: 'failure', status: 503 });
		expect(kit.refresh, 'the error page would replace the drawer').not.toHaveBeenCalled();
		pageServed(true);
		await submit('invite', { type: 'failure', status: 503 });
		expect(drawer()).not.toBeNull();
		expect(kit.refresh).toHaveBeenCalledOnce();
		vi.unstubAllGlobals();
		await submit('invite');
		expect(kit.success).toHaveBeenLastCalledWith('Invitation sent to eve@acme.test.');
	});
});

describe('the writes on a row', () => {
	it('says what a member loses before it disables them', async () => {
		render(Page, { props: props({ members: { page: 1, list: ok({ rows: [ADA], total: 1 }) } }) });
		expect((await submit('disable')).canceled).toBe(true);
		expect(asked()[0]).toBe('Disable ada@acme.test?');
		expect(asked()[1]).toContain('signed out of the site immediately and cannot sign in again until you enable them');
		kit.agrees = true;
		expect((await submit('disable')).formData.get('confirmed')).toBe('yes');
		expect(kit.success).toHaveBeenLastCalledWith('ada@acme.test disabled.');
	});

	it('sends an invitation again with the organization it had', async () => {
		render(Page, { props: props() });
		let posted: Record<string, unknown> = {};
		vi.spyOn(HTMLFormElement.prototype, 'requestSubmit').mockImplementation(function (this: HTMLFormElement) {
			posted = { action: this.getAttribute('action'), ...Object.fromEntries(new FormData(this)) };
		});
		await rowAction('eve@acme.test', 'Send again');
		expect(posted).toEqual({ action: '?site=s1&/resend', site: 's1', address: 'eve@acme.test', organization: 'o1' });
		await rowAction('eve@acme.test', 'Revoke');
		expect(posted).toEqual({ action: '?site=s1&/revoke', site: 's1', id: 'i1' });
		vi.restoreAllMocks();
	});

	it('gives the focus back to the row of a changed member, and to the site once a row is gone', async () => {
		kit.agrees = true;
		const { rerender } = render(Page, { props: props({ members: { page: 1, list: ok({ rows: [ADA], total: 1 }) } }) });
		await submit('disable', { type: 'success' }, async () => {
			(document.activeElement as HTMLElement).blur();
			await rerender(props({ members: { page: 1, list: ok({ rows: [{ ...ADA, disabled: true }], total: 1 }) } }));
		});
		expect(document.activeElement?.getAttribute('aria-label')).toBe('Enable ada@acme.test');
		screen.getByRole('button', { name: 'Actions for eve@acme.test' }).focus();
		await submit('revoke', { type: 'success' }, async () => {
			(document.activeElement as HTMLElement).blur();
			await rerender(props({ invitations: { page: 1, list: ok({ rows: [], total: 0 }) } }));
		});
		expect(document.activeElement?.id).toBe('members-site');
	});

	it('says before a revoke that the link stops working', async () => {
		render(Page, { props: props() });
		expect((await submit('revoke')).canceled).toBe(true);
		expect(asked()[0]).toBe('Revoke the invitation for eve@acme.test?');
		expect(asked()[1]).toContain('Its link stops working');
	});

	it("links to the site's settings beside the refusal that needs them", async () => {
		const siteSettings = 'https://builder.lyeve.com/sites/s1/settings';
		const { rerender } = render(Page, { props: props({}, { action: 'resend', error: 'No address.', siteSettings }) });
		expect(screen.getByRole('link', { name: 'Open site settings' }).getAttribute('href')).toBe(siteSettings);
		await fireEvent.click(screen.getAllByRole('button', { name: 'New invitation' })[0]);
		await rerender(props({}, { action: 'invite', error: 'No address.', siteSettings }));
		expect(document.querySelector(`#invite-form a[href="${siteSettings}"]`)).not.toBeNull();
	});

	it('shows a failed row action above the lists', () => {
		render(Page, { props: props({}, { action: 'enable', error: 'x', refused: CAP }) });
		expect(said()).toContain("You're using 7 of 7 members.");
	});
});

describe('the settings of a site', () => {
	const flip = async () => {
		vi.spyOn(HTMLFormElement.prototype, 'requestSubmit').mockImplementation(() => {});
		await fireEvent.click(screen.getByRole('switch'));
		await tick();
		vi.restoreAllMocks();
	};
	const isOn = () => screen.getByRole('switch').getAttribute('aria-checked') === 'true';

	it('says who can ask for an account before sign-up is turned on, and puts the switch back on a no', async () => {
		kit.confirm.mockImplementation(async () => false);
		render(Page, { props: props() });
		await flip();
		expect(isOn()).toBe(true);
		expect((await submit('signUp')).canceled).toBe(true);
		expect(asked()[0]).toBe('Turn on sign-up for Agency?');
		expect(asked()[1]).toContain("Anyone who has the site's address can then ask for an account.");
		expect(isOn()).toBe(false);
	});

	it('turns sign-up off without a question, and puts the switch back when the save fails', async () => {
		render(Page, { props: props({ signUp: ok(true) }) });
		await flip();
		expect(isOn()).toBe(false);
		await submit('signUp', { type: 'failure', status: 400 });
		expect(kit.confirm).not.toHaveBeenCalled();
		expect(isOn()).toBe(true);
	});

	it('warns only for a chosen content type whose entries have no owner', () => {
		render(Page, { props: props() });
		expect(said()).not.toContain('shows every entry to every member');
		cleanup();
		render(Page, { props: props({ types: ok(['ticket', 'article']) }) });
		expect(said()).toContain('A rule that lets members read Articles shows every entry to every member.');
	});

	it('offers no save while the content types did not load, so none is cleared', () => {
		render(Page, { props: props({ openable: { ok: false, gate: { state: 'unavailable' } } }) });
		expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
	});
});
