// @vitest-environment jsdom
import { render, cleanup, fireEvent, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/forms', () => ({ enhance: () => ({ destroy: () => {} }) }));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

import TenantPage from './+page.svelte';

afterEach(cleanup);

function said(c: HTMLElement): string {
	return (c.textContent ?? '').replace(/\s+/g, ' ');
}

const ok = { state: 'ok' };

const engineLimit = { scope: 'global', endpoint: '*', rate: 100, burst: 200, source: 'default', setting: 'RATE_LIMIT_RPS' };
const installGlobal = { id: 'g', endpoint: '*', rate: 50, burst: 100, enabled: true, kind: 'global', key_by: 'ip', enforced: true };
// An engine before engine_global answers with the plugin's global rule alone.
const olderEngine = { limit: { ok: true, value: { licensed: true, tenant_global: null, install_global: installGlobal } } };

const props = (over: Record<string, unknown> = {}, form: unknown = null) => ({
	data: {
		gate: ok,
		limit: {
			ok: true,
			value: {
				licensed: true,
				tenant_global: null,
				engine_global: engineLimit,
				install_global: installGlobal,
			},
		},
		addresses: {
			ok: true,
			value: {
				licensed: true,
				limits: { entries: { limit: 500, current: 2 } },
				rules: [
					{ id: 'a1', cidr: '198.51.100.7/32', list: 'allow', note: 'office', created_at: '2026-10-01T00:00:00Z' },
					{ id: 'd1', cidr: '203.0.113.0/24', list: 'deny', note: '', created_at: '2026-10-01T00:00:00Z' },
				],
			},
		},
		...over,
	} as never,
	form: form as never,
});

describe('tenant rate limits', () => {
	it('offers all four tabs with this one marked', () => {
		render(TenantPage, { props: props() });
		const strip = screen.getByRole('navigation', { name: 'Rate limits' });
		expect(within(strip).getAllByRole('link').map((t) => t.textContent?.trim())).toEqual(['Limits', 'Right now', 'Tenant controls', 'Refusal history']);
		expect(screen.getByRole('link', { name: 'Tenant controls' }).getAttribute('aria-current')).toBe('page');
	});

	it("says the tenant runs on the engine's limit until it has its own", () => {
		const { container } = render(TenantPage, { props: props() });
		expect(said(container)).toContain('This tenant has no limit of its own');
		expect(said(container)).toContain(
			"Without one, this tenant's requests use the engine limit of 100/second with bursts of 200. A tenant limit replaces it and can never be higher.",
		);
		expect(said(container)).not.toContain('global limit of 50/second');
	});

	it('says a tenant limit applies as set when the engine sets no limit, and ignores the global rule', () => {
		const none = { limit: { ok: true, value: { licensed: true, tenant_global: null, engine_global: null, install_global: installGlobal } } };
		const { container } = render(TenantPage, { props: props(none) });
		expect(said(container)).toContain('No engine limit is set, so a tenant limit applies as you set it.');
		expect(said(container)).not.toContain('global limit of 50/second');
	});

	it('says a tenant limit replaces the global limit and the engine limit on an older engine', () => {
		const { container } = render(TenantPage, { props: props(olderEngine) });
		expect(said(container)).toContain('This tenant has no limit of its own');
		expect(said(container)).toContain(
			"A tenant limit replaces the global limit of 50/second with bursts of 100 and the engine limit for this tenant's requests.",
		);
		expect(said(container)).toContain('It can never be higher than the engine limit.');
		expect(said(container)).not.toContain('stricter');
	});

	it('says a tenant limit replaces the engine limit when no global limit is on', () => {
		const off = {
			limit: {
				ok: true,
				value: {
					licensed: true,
					tenant_global: null,
					install_global: { id: 'g', endpoint: '*', rate: 50, burst: 100, enabled: false, kind: 'global', key_by: 'ip', enforced: false },
				},
			},
		};
		const { container } = render(TenantPage, { props: props(off) });
		expect(said(container)).toContain('No global limit is set.');
		expect(said(container)).toContain(
			"A tenant limit replaces the engine limit for this tenant's requests and can never be higher than it.",
		);
	});

	it('lists each address on its list and counts them against the stated ceiling', () => {
		const { container } = render(TenantPage, { props: props() });
		expect(said(container)).toContain('2 of 500 entries');
		expect(screen.getByRole('region', { name: 'Allow list' }).textContent).toContain('198.51.100.7/32');
		expect(screen.getByRole('region', { name: 'Deny list' }).textContent).toContain('203.0.113.0/24');
	});

	it('counts the entries without a ceiling when the plugin states none', () => {
		const { container } = render(TenantPage, {
			props: props({
				addresses: {
					ok: true,
					value: {
						licensed: true,
						limits: { entries: { limit: null, current: 1 } },
						rules: [{ id: 'a1', cidr: '198.51.100.7/32', list: 'allow', note: '', created_at: '2026-10-01T00:00:00Z' }],
					},
				},
			}),
		});
		expect(said(container)).toContain('1 entry');
		expect(said(container)).not.toMatch(/\d+ of \d+ entries/);
	});

	it('explains the self-lockout refusal and the way out inside the address drawer', async () => {
		const { rerender } = render(TenantPage, { props: props() });
		await fireEvent.click(screen.getAllByRole('button', { name: 'New address' })[1]);
		await rerender(props({}, { action: 'address', error: 'That entry would lock you out.', lockout: '0.0.0.0/0' }));
		const drawer = document.body.querySelector('form#address-form')?.textContent ?? '';
		expect(drawer.replace(/\s+/g, ' ')).toContain('Add your own address to the allow list first');
		expect(drawer).toContain('0.0.0.0/0 covers the address you are signed in from');
		expect(drawer.replace(/\s+/g, ' ')).toContain('only someone signing in from another address could undo that');
	});

	// The plugin skips the check for a super admin.
	it('warns of the refused deny entry only to a reader the check applies to', async () => {
		const warning = 'A deny entry that covers the address you are signed in from is refused';
		const denyDrawer = async (superAdmin: boolean) => {
			render(TenantPage, { props: props({ superAdmin }) });
			await fireEvent.click(screen.getAllByRole('button', { name: 'New address' })[1]);
			const text = (document.body.querySelector('form#address-form')?.textContent ?? '').replace(/\s+/g, ' ');
			cleanup();
			return text;
		};
		expect(await denyDrawer(false)).toContain(warning);
		expect(await denyDrawer(true)).not.toContain(warning);
	});

	it('says what an unlicensed install keeps', () => {
		const { container } = render(TenantPage, {
			props: props({ addresses: { ok: true, value: { licensed: false, limits: { entries: { limit: 500, current: 0 } }, rules: [] } } }),
		});
		expect(said(container)).toContain('Your license does not include adding an address.');
		expect(said(container)).toContain('No address is refused');
	});
});

describe('tenant rate limit drawers', () => {
	const drawerText = (id: string) => document.body.querySelector(`form#${id}`)?.textContent ?? '';

	it("starts a new limit at the engine's limit and states it as the most it can be", async () => {
		render(TenantPage, { props: props() });
		await fireEvent.click(screen.getByRole('button', { name: 'Set a limit' }));
		expect((document.getElementById('tenant-rate') as HTMLInputElement).value).toBe('100');
		expect((document.getElementById('tenant-burst') as HTMLInputElement).value).toBe('200');
		expect(drawerText('tenant-limit-form')).toContain('At most 100, the engine rate.');
		expect(drawerText('tenant-limit-form')).toContain('At most 200, the engine burst.');
	});

	it('starts a new limit at the global rule on an older engine', async () => {
		render(TenantPage, { props: props(olderEngine) });
		await fireEvent.click(screen.getByRole('button', { name: 'Set a limit' }));
		expect((document.getElementById('tenant-rate') as HTMLInputElement).value).toBe('50');
		expect(drawerText('tenant-limit-form')).toContain('At most 50, the global rate.');
		expect(drawerText('tenant-limit-form')).toContain('At most 100, the global burst.');
	});

	it('shows a refused limit save inside the limit drawer', async () => {
		const { rerender } = render(TenantPage, { props: props() });
		await fireEvent.click(screen.getByRole('button', { name: 'Set a limit' }));
		await rerender(props({}, { action: 'limit', error: 'Could not save the tenant limit. Try again.' }));
		expect(drawerText('tenant-limit-form')).toContain('Could not save the tenant limit. Try again.');
		expect(drawerText('address-form')).not.toContain('Could not save');
	});

	it('leaves a newly opened address drawer clean after a failed delete', async () => {
		const { container } = render(TenantPage, {
			props: props({}, { action: 'deleteAddress', error: 'Could not remove the entry. Try again.' }),
		});
		expect(said(container)).toContain('Could not remove the entry. Try again.');
		await fireEvent.click(screen.getAllByRole('button', { name: 'New address' })[0]);
		expect(drawerText('address-form')).not.toContain('Could not remove');
	});

	it('keeps a refused address out of the limit drawer', async () => {
		const { rerender } = render(TenantPage, { props: props() });
		await fireEvent.click(screen.getAllByRole('button', { name: 'New address' })[0]);
		await rerender(props({}, { action: 'address', error: '198.51.100.7/32 is already on the allow list.' }));
		expect(drawerText('address-form')).toContain('already on the allow list');
		await fireEvent.click(screen.getByRole('button', { name: 'Set a limit' }));
		expect(drawerText('tenant-limit-form')).not.toContain('already on the allow list');
	});
});

describe('the license', () => {
	const unlicensed = {
		limit: {
			ok: true,
			value: {
				licensed: false,
				tenant_global: { id: 't', endpoint: '*', rate: 5, burst: 10, enabled: true, kind: 'tenant_global', key_by: 'ip', enforced: true },
				install_global: null,
			},
		},
		addresses: {
			ok: true,
			value: {
				licensed: false,
				limits: { entries: { limit: 500, current: 1 } },
				rules: [{ id: 'a1', cidr: '198.51.100.7/32', list: 'allow', note: '', created_at: '2026-10-01T00:00:00Z' }],
			},
		},
	};

	it('holds back a new limit and a new address the plugin would refuse, and keeps clearing and removing live', () => {
		render(TenantPage, { props: props(unlicensed) });
		expect((screen.getByRole('button', { name: 'Edit' }) as HTMLButtonElement).disabled).toBe(true);
		for (const b of screen.getAllByRole('button', { name: 'New address' })) expect((b as HTMLButtonElement).disabled).toBe(true);
		expect((screen.getByRole('button', { name: 'Clear' }) as HTMLButtonElement).disabled).toBe(false);
		expect((screen.getByRole('button', { name: 'Delete 198.51.100.7/32' }) as HTMLButtonElement).disabled).toBe(false);
		expect(screen.getByText(/Your license does not include setting a tenant limit\./)).toBeTruthy();
	});

	it('offers both writes on a licensed install', () => {
		render(TenantPage, { props: props() });
		expect((screen.getByRole('button', { name: 'Set a limit' }) as HTMLButtonElement).disabled).toBe(false);
		for (const b of screen.getAllByRole('button', { name: 'New address' })) expect((b as HTMLButtonElement).disabled).toBe(false);
	});
});
