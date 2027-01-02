// @vitest-environment jsdom
import { render, cleanup, fireEvent } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/forms', () => ({ enhance: () => ({ destroy: () => {} }) }));

import UsagePage from './+page.svelte';

afterEach(cleanup);

const MIRA = '24d6560b-540e-47b6-8957-59934db4021d';

function said(c: HTMLElement): string {
	return (c.textContent ?? '').replace(/\s+/g, ' ');
}

const request = (requested_by: string) => ({
	id: 'q1',
	tenant_id: 'default',
	requested_by,
	requests_limit: 100000,
	reason: 'Launch traffic in November',
	status: 'pending',
	reviewed_by: '',
	created_at: '2026-10-11T18:36:49Z',
});

const props = (over: Record<string, unknown> = {}) => ({
	data: {
		user: { id: 'u1', email: 'admin@example.com', roles: ['super_admin'] },
		quotas: [],
		quotaTotal: 0,
		limit: 50,
		offset: 0,
		q: '',
		requests: { ok: true, value: [request(MIRA)] },
		requestTotal: 1,
		usage: { ok: true, value: [] },
		people: { [MIRA]: 'mira.costa@example.com' },
		gate: { state: 'ok' },
		permitted: true,
		...over,
	} as never,
	form: null as never,
});

describe('Requests for more', () => {
	it('names the requester by email', () => {
		const { container } = render(UsagePage, { props: props() });
		const text = said(container);
		expect(text).toContain('by mira.costa@example.com');
		expect(text).not.toContain(MIRA);
	});

	it('keeps a short id for an account the directory did not answer', () => {
		const { container } = render(UsagePage, { props: props({ people: {} }) });
		const text = said(container);
		expect(text).toContain('by 24d6560b');
		expect(text).not.toContain(MIRA);
	});
});

describe('Quotas that do not stop a tenant', () => {
	const quota = (id: string, is_hard_limit: boolean, block_on_exceeded: boolean) => ({
		id,
		tenant_id: id,
		requests_limit: 1000,
		storage_bytes_limit: 0,
		bandwidth_bytes_limit: 0,
		is_hard_limit,
		block_on_exceeded,
		grace_period_hours: 0,
		warn_at_pct_80: true,
		warn_at_pct_90: true,
		blocked_at: null,
	});
	const text = (...quotas: ReturnType<typeof quota>[]) => said(render(UsagePage, { props: props({ quotas, quotaTotal: quotas.length }) }).container);
	const SOFT = 'because Hard limit is off.';
	const UNBLOCKED = '1 quota has Hard limit on but does not block, because Block the tenant past a limit is off.';

	it('does not blame Hard limit for a quota that has it on', () => {
		const out = text(quota('a', true, false));
		expect(out).toContain(`${UNBLOCKED} Tenants can go past those limits.`);
		expect(out).not.toContain(SOFT);
	});

	it('counts each reason on its own', () => {
		const out = text(quota('a', true, false), quota('b', false, false), quota('c', false, true), quota('d', true, true));
		expect(out).toContain(`2 quotas are reported but not enforced, ${SOFT} ${UNBLOCKED}`);
	});

	it('says nothing when every quota blocks', () => {
		expect(text(quota('a', true, true))).not.toContain('Tenants can go past those limits.');
	});
});

describe('Quotas when the usage could not be read', () => {
	const quota = {
		id: 'q1',
		tenant_id: 'acme',
		requests_limit: 1000,
		storage_bytes_limit: 0,
		bandwidth_bytes_limit: 0,
		is_hard_limit: true,
		block_on_exceeded: true,
		grace_period_hours: 0,
		warn_at_pct_80: true,
		warn_at_pct_90: true,
		blocked_at: null,
	};

	it('says so over the table rather than drawing rows that used nothing', () => {
		const { container } = render(UsagePage, {
			props: props({ quotas: [quota], quotaTotal: 1, usage: { ok: false, gate: { state: 'error', message: 'Could not load usage per tenant.' } } }),
		});
		expect(said(container)).toContain('Could not load usage per tenant');
		cleanup();
		const answered = render(UsagePage, { props: props({ quotas: [quota], quotaTotal: 1 }) });
		expect(said(answered.container)).not.toContain('Could not load usage per tenant');
	});
});

/*
 * Every form on the page shares one action result. A drawer that read it
 * whole showed a failed review in the next New quota form as if that form had
 * failed.
 */
describe('the quota drawer and the failures of other actions', () => {
	const drawerText = () => document.body.querySelector('form#quota-form')?.textContent ?? '';

	it('leaves a newly opened quota drawer clean after a failed review', async () => {
		const { container, getAllByRole } = render(UsagePage, {
			props: { ...props(), form: { action: 'review', error: 'Could not review the request. Try again.' } as never },
		});
		expect(said(container)).toContain('Could not review the request. Try again.');
		await fireEvent.click(getAllByRole('button', { name: /new quota/i })[0]);
		expect(drawerText()).not.toContain('Could not review the request');
	});

	// The two warning switches sat 16px apart, so the second one's touch hit
	// area took the bottom of the first one's. They are spaced the way the SAML
	// form spaces its switches, by the group that holds them.
	it('spaces the two warning switches so each keeps its touch hit area', async () => {
		const { getAllByRole } = render(UsagePage, { props: props() });
		await fireEvent.click(getAllByRole('button', { name: /new quota/i })[0]);
		const warn80 = document.body.querySelector('#quota-warn80')?.closest('label') as HTMLElement;
		const warn90 = document.body.querySelector('#quota-warn90')?.closest('label') as HTMLElement;
		const group = warn90.parentElement as HTMLElement;
		expect(warn80.parentElement).toBe(group);
		expect(group.className.split(/\s+/)).toEqual(expect.arrayContaining(['gap-4', 'coarse:gap-6']));
		expect(warn90.className).not.toContain('coarse:mt-2');
	});

	it('shows a failed save inside the open drawer', async () => {
		const { getAllByRole, rerender } = render(UsagePage, { props: props() });
		await fireEvent.click(getAllByRole('button', { name: /new quota/i })[0]);
		await rerender({ ...props(), form: { action: 'quota', error: 'Could not save the quota. Try again.' } as never });
		expect(drawerText()).toContain('Could not save the quota. Try again.');
	});
});

describe('the quota list', () => {
	const quota = (tenant_id: string) => ({
		id: `q-${tenant_id}`,
		tenant_id,
		requests_limit: 1000,
		storage_bytes_limit: 0,
		bandwidth_bytes_limit: 0,
		is_hard_limit: true,
		block_on_exceeded: true,
		grace_period_hours: 0,
		warn_at_pct_80: true,
		warn_at_pct_90: true,
		blocked_at: null,
	});

	it('keeps the search on the pager', () => {
		const quotas = Array.from({ length: 50 }, (_, i) => quota(`t${i}`));
		const { container } = render(UsagePage, { props: props({ quotas, quotaTotal: 120, q: 'glob' }) });
		const hrefs = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href') ?? '');
		expect(hrefs.some((h) => h.startsWith('/admin/tenants/usage?q=glob&') && h.includes('offset=50'))).toBe(true);
	});

	it('offers to clear a search that matches nothing, rather than offering a first quota', () => {
		const { container } = render(UsagePage, { props: props({ quotas: [], quotaTotal: 0, q: 'nothing like it' }) });
		expect(container.textContent).toContain('No quotas match this search');
		expect(container.textContent).not.toContain('No quotas yet');
		expect(container.querySelector('a[href="/admin/tenants/usage"]')?.textContent?.trim()).toBe('Clear search');
	});

	it('opens a new quota with the default grace period, not one that blocks at once', async () => {
		const { getAllByRole } = render(UsagePage, { props: props() });
		await fireEvent.click(getAllByRole('button', { name: /new quota/i })[0]);
		expect((document.body.querySelector('#quota-grace') as HTMLInputElement).value).toBe('24');
	});

	it('offers the first quota from the empty list', () => {
		const { getAllByRole } = render(UsagePage, { props: props() });
		expect(getAllByRole('button', { name: /new quota/i })).toHaveLength(2);
	});
});

describe('the page for an admin', () => {
	const admin = { user: { id: 'u2', email: 'ada@example.com', roles: ['admin'] } };
	const own = {
		id: 'q-acme',
		tenant_id: 'acme',
		requests_limit: 1000,
		storage_bytes_limit: 0,
		bandwidth_bytes_limit: 0,
		is_hard_limit: true,
		block_on_exceeded: true,
		grace_period_hours: 0,
		warn_at_pct_80: true,
		warn_at_pct_90: true,
		blocked_at: null,
	};

	it("shows the tenant's own quota and requests, and offers no write", () => {
		const { container, queryAllByRole } = render(UsagePage, { props: props({ ...admin, quotas: [own], quotaTotal: 1 }) });
		expect(said(container)).toContain('acme');
		expect(said(container)).toContain('Launch traffic in November');
		expect(said(container)).toContain('Only a super admin can set a quota or review a request.');
		expect(queryAllByRole('button', { name: /new quota/i })).toHaveLength(0);
		expect(queryAllByRole('button', { name: /edit the quota/i })).toHaveLength(0);
		expect(queryAllByRole('button', { name: /approve|deny/i })).toHaveLength(0);
	});
});

describe('a license without paid quotas', () => {
	const stored = {
		id: 'q-acme',
		tenant_id: 'acme',
		requests_limit: 1000,
		storage_bytes_limit: 1234567,
		bandwidth_bytes_limit: 0,
		is_hard_limit: false,
		block_on_exceeded: true,
		grace_period_hours: 0,
		warn_at_pct_80: true,
		warn_at_pct_90: true,
		blocked_at: null,
	};
	const refused = {
		action: 'quota',
		error: 'x',
		refused: { kind: 'feature', feature: 'example-feature', plugin: 'example', upgradeUrl: '' },
	};

	it('holds the paid fields and Approve with the reason once a write is refused', async () => {
		const { getByRole, rerender } = render(UsagePage, { props: props({ quotas: [stored], quotaTotal: 1 }) });
		await rerender({ ...props({ quotas: [stored], quotaTotal: 1 }), form: refused as never });
		expect((getByRole('button', { name: /approve the request/i }) as HTMLButtonElement).disabled).toBe(true);
		expect((getByRole('button', { name: /deny the request/i }) as HTMLButtonElement).disabled).toBe(false);
		expect(said(document.body)).toContain('turn on enforcement or approve a request');

		await fireEvent.click(getByRole('button', { name: 'Edit the quota for acme' }));
		const field = (id: string) => document.body.querySelector<HTMLInputElement>(`#${id}`);
		expect(field('quota-requests')?.disabled).toBe(true);
		expect(field('quota-storage')?.disabled).toBe(true);
		// Turning enforcement off needs no license, turning it on does.
		expect(field('quota-block')?.disabled).toBe(false);
		expect(field('quota-hard')?.disabled).toBe(true);
	});

	it('posts the stored bytes of a limit left as it was', async () => {
		const { getByRole } = render(UsagePage, { props: props({ quotas: [stored], quotaTotal: 1 }) });
		await fireEvent.click(getByRole('button', { name: 'Edit the quota for acme' }));
		const form = document.body.querySelector<HTMLFormElement>('form#quota-form');
		const posted = new FormData(form!);
		expect(posted.get('storage_bytes_limit')).toBe('1234567');
		expect(posted.get('requests_limit')).toBe('1000');
		expect(said(document.body)).toContain('Storage (GB)');
	});

	// The footer ends with Cancel and Save. Delete sits alone at its start
	// edge, so a hurried press near Save never removes the quota.
	it('sets Delete apart at the start of the footer, before Cancel and Save', async () => {
		const { getByRole } = render(UsagePage, { props: props({ quotas: [stored], quotaTotal: 1 }) });
		await fireEvent.click(getByRole('button', { name: 'Edit the quota for acme' }));
		const labels = [...document.body.querySelectorAll('button')]
			.map((b) => b.textContent?.trim())
			.filter((t) => t === 'Delete' || t === 'Cancel' || t === 'Save');
		expect(labels).toEqual(['Delete', 'Cancel', 'Save']);
		const remove = [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Delete');
		expect(remove?.classList.contains('me-auto')).toBe(true);
	});
});

describe('Usage this month', () => {
	it('lists a tenant that has no quota with what it used', () => {
		const used = { tenant_id: 'default', billing_period: '2026-12', api_calls: 1234, storage_bytes: 2048, bandwidth_bytes: 0, content_count: 3, media_count: 0 };
		const { container, getByRole } = render(UsagePage, { props: props({ usage: { ok: true, value: [used] } }) });
		expect(said(container)).toContain('No quotas yet');
		const row = said(getByRole('region', { name: 'Usage this month' }).querySelector('tbody tr')!);
		expect(row).toContain('default');
		expect(row).toContain('1,234');
		expect(row).toContain('2.0 KB');
	});
});

describe('What the usage figures count', () => {
	it('says the request counts cover API-key traffic only', () => {
		const { getByTestId } = render(UsagePage, { props: props() });
		const line = said(getByTestId('usage-scope'));
		expect(line).toContain('requests made with an API key only');
		expect(line).toContain('Requests from a signed-in session are not counted here.');
	});
});

describe('The request limit of a quota', () => {
	const quota = {
		id: 'q-acme',
		tenant_id: 'acme',
		requests_limit: 4,
		storage_bytes_limit: 0,
		bandwidth_bytes_limit: 0,
		is_hard_limit: true,
		block_on_exceeded: true,
		grace_period_hours: 0,
		warn_at_pct_80: true,
		warn_at_pct_90: true,
		blocked_at: '2026-12-20T10:00:00Z',
	};
	const used = { tenant_id: 'acme', billing_period: '2026-12', api_calls: 0, storage_bytes: 0, bandwidth_bytes: 0, content_count: 0, media_count: 0 };

	function requestsCell(limit: number, usage?: Record<string, unknown>): string {
		const { getByRole } = render(UsagePage, {
			props: props({ quotas: [{ ...quota, requests_limit: limit }], quotaTotal: 1, usage: usage ? { ok: true, value: [usage] } : { ok: false, gate: { state: 'unavailable' } } }),
		});
		const table = getByRole('region', { name: 'Quotas' });
		const column = [...table.querySelectorAll('thead th')].findIndex((th) => said(th as HTMLElement).trim() === 'Requests');
		return said(table.querySelectorAll('tbody tr td')[column] as HTMLElement).trim();
	}

	it('is set against every request the quota counted, not the API-key ones', () => {
		const cell = requestsCell(4, { ...used, api_calls: 1, requests_used: 4 });
		expect(cell).toContain('100%');
		expect(cell).toContain('4 used');
	});

	it('shows no count for a tenant without a request limit, because none is kept', () => {
		expect(requestsCell(0, { ...used, api_calls: 72, requests_used: 0 })).toBe('Unchecked');
	});

	// Lowering a limit leaves the month's count where it was.
	it('shows a count above a limit that was lowered', () => {
		const cell = requestsCell(4, { ...used, requests_used: 121 });
		expect(cell).toContain('3025%');
		expect(cell).toContain('121 used');
	});

	it('names the limit as one when the usage read failed', () => {
		expect(requestsCell(100_000)).toBe('Limit 100,000');
	});

	it('shows the limit alone when the engine does not report the count', () => {
		expect(requestsCell(4, { ...used, api_calls: 72 })).toBe('Limit 4');
	});

	it('says which requests the quota counts', () => {
		const { getByTestId } = render(UsagePage, { props: props({ quotas: [quota], quotaTotal: 1 }) });
		const line = said(getByTestId('quota-scope'));
		expect(line).toContain('Requests count traffic with an API key, from a signed-in session or with no sign-in');
		expect(line).toContain('Counting stops once the limit is reached.');
		expect(line).toContain('Bandwidth counts requests made with an API key only.');
	});
});
