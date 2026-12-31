// @vitest-environment jsdom
import { render, cleanup, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

// enhance keeps each form's submit handler, so a case can run it and read the
// question it asks.
const forms = vi.hoisted(() => ({
	submits: new Map<HTMLFormElement, (input: unknown) => unknown>(),
	confirm: vi.fn(async () => true),
	success: vi.fn(),
}));
vi.mock('$app/forms', () => ({
	enhance: (node: HTMLFormElement, submit: (input: unknown) => unknown) => {
		forms.submits.set(node, submit);
		return { destroy: () => forms.submits.delete(node) };
	},
}));
vi.mock('@lyeve-labs/ui-kit', async (original) => {
	const kit = await original<typeof import('@lyeve-labs/ui-kit')>();
	return { ...kit, confirm: forms.confirm, toast: { ...kit.toast, success: forms.success } };
});
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

import StoredPage from './+page.svelte';
import { headingsRepeatingTab, outlineSkips } from '#lib/test-outline.ts';

afterEach(cleanup);

function said(c: HTMLElement): string {
	return (c.textContent ?? '').replace(/\s+/g, ' ');
}

const props = (over: Record<string, unknown> = {}, form: unknown = null) => ({
	data: {
		superAdmin: false,
		tags: [],
		tagsGate: null,
		entries: [],
		entriesGate: null,
		unlisted: false,
		flushScoped: true,
		total: 0,
		limit: 50,
		offset: 0,
		hasMore: false,
		gate: { state: 'ok' },
		...over,
	} as never,
	form: form as never,
});

describe('flush', () => {
	// The plugin scopes the flush to the tenant the request names, and it
	// admits a tenant admin. The button says what goes.
	it("offers a tenant admin the flush of this tenant's responses", () => {
		const { container } = render(StoredPage, { props: props() });
		expect(screen.getByRole('button', { name: "Flush this tenant's responses" })).toBeTruthy();
		expect(said(container)).not.toContain('Flush the cache');
		expect(said(container)).toContain('Only super admins can see stored keys');
	});

	it('names the whole cache only where the session names no tenant', () => {
		render(StoredPage, { props: props({ superAdmin: true, flushScoped: false }) });
		expect(screen.getByRole('button', { name: 'Flush the cache' })).toBeTruthy();
	});

	it("says the stored list is this tenant's while the counters are every tenant's", () => {
		const entry = { key: 'resp:acme:1', size: 10, expires_at: '2026-09-23T12:00:00Z', created_at: '2026-09-23T11:00:00Z', ttl_mode: 'fixed', tags: null };
		const { container } = render(StoredPage, { props: props({ superAdmin: true, entries: [entry], total: 1 }) });
		expect(said(container)).toContain("Only this tenant's keys are listed. The counters on the Overview tab include every tenant.");
	});
});

describe('flushing one tag', () => {
	it('asks about one tenant and confirms without a count', async () => {
		render(StoredPage, { props: props({ tags: ['posts'] }) });
		const button = screen.getByRole('button', { name: 'Flush posts' }) as HTMLButtonElement;
		const form = button.form as HTMLFormElement;
		expect(new FormData(form).get('tag')).toBe('posts');

		const after = (await forms.submits.get(form)?.({ cancel: vi.fn(), formData: new FormData() })) as (o: unknown) => Promise<void>;
		expect(forms.confirm).toHaveBeenLastCalledWith(
			'Flush everything tagged posts?',
			"Every cached response with this tag is removed. The tag belongs to one tenant, so other tenants' responses are kept. Each flushed key is computed again on its next request, which adds that load to the database immediately.",
			expect.objectContaining({ confirmLabel: 'Flush' }),
		);
		await after({ result: { type: 'success', data: { flushed: 'posts' } }, update: async () => {} });
		expect(forms.success).toHaveBeenLastCalledWith('Responses tagged posts flushed.');
	});

	it('says the tags could not be loaded', () => {
		const { container } = render(StoredPage, { props: props({ tagsGate: { state: 'error', message: 'Could not load cache tags.' } }) });
		expect(said(container)).toContain('Could not load cache tags.');
	});
});

describe('stored entries', () => {
	// Three tags on one line pushed Expires past the edge of a 1440 px window.
	it('lets the tags wrap while the size and the expiry stay on one line', () => {
		const entry = {
			key: 'rc:default:1', size: 10, expires_at: '2026-09-23T12:00:00Z', created_at: '2026-09-23T11:00:00Z', ttl_mode: 'fixed',
			tags: ['rc:all:tenant:default', 'rc:tag:posts:tenant:default'],
		};
		const { container } = render(StoredPage, { props: props({ superAdmin: true, entries: [entry], total: 1 }) });
		const cells = [...container.querySelectorAll('tbody td')].map((td) => td.getAttribute('data-cell'));
		expect(cells).toEqual([null, 'nowrap', null, 'nowrap']);
	});

	it('stops an entry size at GB', () => {
		const entry = { key: 'page:/', size: 2 * 1024 ** 4, expires_at: '2026-09-23T12:00:00Z', created_at: '2026-09-23T11:00:00Z', ttl_mode: 'fixed', tags: null };
		const { container } = render(StoredPage, { props: props({ superAdmin: true, entries: [entry], total: 1 }) });
		expect(said(container)).toContain('2048.0 GB');
	});

	// The counter on the Overview tab read thousands while the list said
	// nothing was cached.
	it('says the entries could not be read rather than that nothing is cached', () => {
		const { container } = render(StoredPage, {
			props: props({
				superAdmin: true,
				entriesGate: { state: 'error', message: 'Could not load stored entries.' },
			}),
		});
		expect(said(container)).toContain('Could not load stored entries.');
		expect(said(container)).not.toContain('No cached entries yet');
	});

	// A networked provider cannot list what it holds. The plugin answers an
	// empty page and a note, and the counter on the Overview tab still counts
	// thousands.
	it('says the provider does not list its entries rather than that nothing is cached', () => {
		const { container } = render(StoredPage, {
			props: props({
				superAdmin: true,
				unlisted: true,
			}),
		});
		expect(said(container)).toContain('This cache provider cannot list its entries');
		expect(said(container)).not.toContain('No cached entries yet');
	});

});

describe('the gate', () => {
	it('says the plugin is absent rather than showing an empty page', () => {
		const { container } = render(StoredPage, { props: props({ gate: { state: 'absent' }, entries: [] }) });
		expect(said(container)).toContain('The cache is not included in this build.');
		expect(said(container)).not.toContain('No cached entries yet');
	});
});

// The tab strip names the open view, so no heading under it says it again.
describe('the open tab', () => {
	it('is named once, by the tab', () => {
		const { container } = render(StoredPage, { props: props() });
		expect(headingsRepeatingTab(container)).toEqual([]);
		expect(outlineSkips(container)).toEqual([]);
	});
});
