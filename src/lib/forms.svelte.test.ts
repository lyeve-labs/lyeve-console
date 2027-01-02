import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SubmitFunction } from '$app/forms';
import { confirmed, drawerFailure, submitter, tracked } from './forms.svelte';

const kit = vi.hoisted(() => ({
	confirm: vi.fn(async () => true),
	success: vi.fn(),
}));
const nav = vi.hoisted(() => ({ refreshAll: vi.fn(async () => {}) }));
vi.mock('$app/navigation', () => ({ refreshAll: nav.refreshAll }));
vi.mock('@lyeve-labs/ui-kit', () => ({
	confirm: kit.confirm,
	toast: { success: kit.success },
}));

/** The half of the enhance contract a test has to supply. */
const opts = (type: 'success' | 'failure' | 'error' = 'success', data: Record<string, unknown> = {}) => ({
	formData: new FormData(),
	formElement: {} as HTMLFormElement,
	action: new URL('http://x/?/create'),
	result: { type, status: 200, data } as never,
	update: vi.fn(async () => {}),
});

/** Run one submit through a handler and hand back the update spy. */
async function run(enhance: SubmitFunction, type: 'success' | 'failure' | 'error' = 'success') {
	const o = opts(type);
	const after = await enhance({
		...o,
		cancel: vi.fn(),
		submitter: null,
		controller: new AbortController(),
	} as never);
	if (after) await after(o as never);
	return o;
}

describe('submitter', () => {
	it('is not pending before anything is submitted', () => {
		expect(submitter().pending).toBe(false);
	});

	it('closes the panel once the write goes through', async () => {
		const close = vi.fn();
		const s = submitter(close);
		await run(s.enhance);
		expect(close).toHaveBeenCalledOnce();
	});

	it('leaves the panel open on a rejected write', async () => {
		// The error has to be visible against the values that caused it.
		const close = vi.fn();
		const s = submitter(close);
		await run(s.enhance, 'failure');
		expect(close).not.toHaveBeenCalled();
	});

	it('is pending while the write is in flight and not after', async () => {
		// Without this the primary sits live and unchanged for the whole round
		// trip, which reads as "nothing happened", which is how a create panel
		// produces duplicate rows.
		const s = submitter();
		const o = opts();
		const after = await s.enhance({ ...o, cancel: vi.fn() } as never);
		expect(s.pending).toBe(true);
		await after!(o as never);
		expect(s.pending).toBe(false);
	});

	it('applies the result, so the page is not left showing what it submitted', async () => {
		const s = submitter();
		const o = await run(s.enhance);
		expect(o.update).toHaveBeenCalledWith({ reset: true, navigate: false });
	});

	it('keeps the fields of a form whose answer is built from them', async () => {
		const s = submitter(undefined, { reset: false });
		const o = await run(s.enhance);
		expect(o.update).toHaveBeenCalledWith({ reset: false, navigate: false });
	});
});

describe('submitter after an outage', () => {
	async function fail(enhance: SubmitFunction, status: number, data: Record<string, unknown> = {}) {
		const o = { ...opts('failure'), result: { type: 'failure', status, data } as never };
		const after = await enhance({ ...o, cancel: vi.fn(), submitter: null, controller: new AbortController() } as never);
		await (after as (a: unknown) => Promise<void>)(o);
	}

	const served = (answer: () => Promise<unknown>) => vi.stubGlobal('fetch', vi.fn(answer));
	beforeEach(() => {
		nav.refreshAll.mockClear();
		served(async () => ({ ok: true, redirected: false }));
		vi.stubGlobal('location', { href: 'http://console.test/admin/webhooks' });
	});
	afterEach(() => vi.unstubAllGlobals());

	it('reloads the page data after a failure when asked, and not after one that names a field', async () => {
		const s = submitter(undefined, { reloadOnFailure: true });
		await fail(s.enhance, 422, { fields: { name: 'Enter a name.' } });
		expect(nav.refreshAll).not.toHaveBeenCalled();
		await fail(s.enhance, 502);
		await fail(s.enhance, 400, { error: 'Check whether your change was saved, then try again.' });
		expect(nav.refreshAll).toHaveBeenCalledTimes(2);
	});

	it.each([
		['the engine is still down', async () => ({ ok: false, redirected: false })],
		['the session ended', async () => ({ ok: true, redirected: true })],
		['the console does not answer', () => Promise.reject(new TypeError('Failed to fetch'))],
	])('keeps the page and what was typed when %s', async (_why, answer) => {
		served(answer);
		await fail(submitter(undefined, { reloadOnFailure: true }).enhance, 400);
		expect(fetch).toHaveBeenCalledWith(location.href, { method: 'HEAD' });
		expect(nav.refreshAll).not.toHaveBeenCalled();
	});

	it.each([
		['the engine is down', { ok: false, redirected: false }],
		['the session ended', { ok: true, redirected: true }],
	])('keeps a page drawn in the browser, whose own HEAD answers 200, when %s', async (_why, session) => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) => (url === '/admin/session-check' ? session : { ok: true, redirected: false })),
		);
		await fail(submitter(undefined, { reloadOnFailure: true }).enhance, 400);
		expect(nav.refreshAll).not.toHaveBeenCalled();
	});

	it('leaves a page the reader opened in the meantime alone', async () => {
		served(async () => {
			vi.stubGlobal('location', { href: 'http://console.test/admin/flows' });
			return { ok: true, redirected: false };
		});
		await fail(submitter(undefined, { reloadOnFailure: true }).enhance, 400);
		expect(nav.refreshAll).not.toHaveBeenCalled();
	});

	it('leaves the page data alone after a 5xx by default', async () => {
		await fail(submitter().enhance, 502);
		expect(nav.refreshAll).not.toHaveBeenCalled();
	});
});

describe('tracked', () => {
	it('runs the handler the page wrote, unchanged', async () => {
		const inner = vi.fn();
		const t = tracked((() => inner) as unknown as SubmitFunction);
		await run(t.enhance);
		expect(inner).toHaveBeenCalledOnce();
	});

	it('clears pending even when the handler throws', async () => {
		const t = tracked((() => {
			throw new Error('nope');
		}) as unknown as SubmitFunction);
		await expect(run(t.enhance)).rejects.toThrow('nope');
		expect(t.pending).toBe(false);
	});

	it('falls back to applying the result when the handler returns nothing', async () => {
		// Returning a callback unconditionally would swallow SvelteKit's own
		// default and leave the page showing the values it submitted.
		const t = tracked((() => undefined) as unknown as SubmitFunction);
		const o = await run(t.enhance);
		expect(o.update).toHaveBeenCalled();
	});
});

describe('a handler that cancels', () => {
	/**
	 * A confirm-then-submit handler cancels when the question is declined, and
	 * enhance never calls the callback after that. Many handlers here have
	 * that shape, so a wrapper that only clears its flag in the callback leaves
	 * the primary spinning until the reader navigates away.
	 */
	it('clears pending when the wrapped handler declines', async () => {
		const t = tracked((({ cancel }: { cancel: () => void }) => {
			cancel();
		}) as unknown as SubmitFunction);
		const o = opts();
		const after = await t.enhance({ ...o, cancel: vi.fn() } as never);
		expect(t.pending).toBe(false);
		expect(after).toBeUndefined();
		expect(o.update).not.toHaveBeenCalled();
	});

	it('cancels before enhance sends when the wrapped handler asks first', async () => {
		// enhance awaits the handler and then reads whether it canceled, so a
		// question answered after a delay still has to stop the request.
		kit.confirm.mockImplementationOnce(() => new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 10)));
		let canceled = false;
		const o = opts();
		const t = tracked(confirmed('Delete it?', 'Gone.', { confirmLabel: 'Delete' }));
		await t.enhance({ ...o, cancel: () => (canceled = true), submitter: null, controller: new AbortController() } as never);
		expect(canceled).toBe(true);
		expect(t.pending).toBe(false);
	});

	it('still clears pending on a handler that goes through', async () => {
		const t = tracked((() => async () => {}) as unknown as SubmitFunction);
		const o = opts();
		const after = await t.enhance({ ...o, cancel: vi.fn() } as never);
		expect(t.pending).toBe(true);
		await after!(o as never);
		expect(t.pending).toBe(false);
	});
});

describe('confirmed', () => {
	function start(type: 'success' | 'failure' | 'error' = 'success', data: Record<string, unknown> = {}) {
		const o = opts(type, data);
		const cancel = vi.fn();
		return { o, cancel, input: { ...o, cancel, submitter: null, controller: new AbortController() } as never };
	}

	beforeEach(() => {
		kit.confirm.mockReset();
		kit.confirm.mockResolvedValue(true);
		kit.success.mockReset();
	});

	it('asks the question with its detail and only the kit options', async () => {
		const { input } = start();
		await confirmed('Delete job nightly?', 'Its history goes with it.', {
			confirmLabel: 'Delete',
			detail: 'job-1',
			success: 'Deleted nightly',
		})(input);
		expect(kit.confirm).toHaveBeenCalledWith('Delete job nightly?', 'Its history goes with it.', {
			confirmLabel: 'Delete',
			detail: 'job-1',
		});
	});

	it('cancels the request and applies nothing when the question is declined', async () => {
		kit.confirm.mockResolvedValue(false);
		const { o, cancel, input } = start();
		const after = await confirmed('Delete it?', 'Gone.', { confirmLabel: 'Delete', success: 'Deleted' })(input);
		expect(cancel).toHaveBeenCalledOnce();
		expect(after).toBeUndefined();
		expect(o.update).not.toHaveBeenCalled();
		expect(kit.success).not.toHaveBeenCalled();
		expect(o.formData.has('confirmed')).toBe(false);
	});

	// The action's asked() wrapper runs only on a post that carries this, so a
	// form posted before the page hydrated, which never asked, deletes nothing.
	it('adds the confirmation to the post once the reader agrees', async () => {
		const { o, input } = start();
		await confirmed('Delete it?', 'Gone.', { confirmLabel: 'Delete' })(input);
		expect(o.formData.get('confirmed')).toBe('yes');
	});

	it('applies the result and says what happened once the write goes through', async () => {
		const { o, cancel, input } = start();
		const after = await confirmed('Delete it?', 'Gone.', { confirmLabel: 'Delete', success: 'Deleted it' })(input);
		await after!(o as never);
		expect(cancel).not.toHaveBeenCalled();
		expect(o.update).toHaveBeenCalledWith({ navigate: false });
		expect(kit.success).toHaveBeenCalledWith('Deleted it');
	});

	it('raises no toast over a refused write, which the page shows itself', async () => {
		for (const type of ['failure', 'error'] as const) {
			const { o, input } = start(type);
			const after = await confirmed('Delete it?', 'Gone.', { confirmLabel: 'Delete', success: 'Deleted it' })(input);
			await after!(o as never);
			expect(o.update).toHaveBeenCalledOnce();
		}
		expect(kit.success).not.toHaveBeenCalled();
	});

	it('raises no toast when the caller names none', async () => {
		const { o, input } = start();
		const after = await confirmed('Archive it?', 'Writes stop.', { confirmLabel: 'Archive' })(input);
		await after!(o as never);
		expect(o.update).toHaveBeenCalledOnce();
		expect(kit.success).not.toHaveBeenCalled();
	});

	it("builds the toast from the action's answer when it is a function", async () => {
		const { o, input } = start('success', { purged: 3 });
		const after = await confirmed('Purge it?', 'Recomputed.', {
			confirmLabel: 'Purge',
			success: (data) => `Purged ${String(data?.purged)}`,
		})(input);
		await after!(o as never);
		expect(kit.success).toHaveBeenCalledWith('Purged 3');
	});
});

describe('drawerFailure', () => {
	type Failure = { action: string; error: string } | null;
	const failed = (action: string): Failure => ({ action, error: `${action} failed` });

	it('shows a drawer write failure in the drawer and nothing above the list', () => {
		const form = failed('create');
		const split = drawerFailure(() => form, ['create', 'update']);
		expect(split.drawer).toBe(form);
		expect(split.page).toBeNull();
	});

	it('shows any other failure above the list', () => {
		const form = failed('delete');
		const split = drawerFailure(() => form, ['create', 'update']);
		expect(split.drawer).toBeNull();
		expect(split.page).toBe(form);
	});

	it('keeps a failure from before the drawer opened out of it', () => {
		let form: Failure = failed('update');
		const split = drawerFailure(() => form, ['create', 'update']);
		split.opened();
		expect(split.drawer).toBeNull();
		form = failed('update');
		expect(split.drawer).toBe(form);
	});

	it('shows nothing when no action failed', () => {
		const split = drawerFailure((): Failure => null, ['create']);
		expect(split.drawer).toBeNull();
		expect(split.page).toBeNull();
	});
});
