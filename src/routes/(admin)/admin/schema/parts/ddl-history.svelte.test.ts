// @vitest-environment jsdom
import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const kit = vi.hoisted(() => ({ confirm: vi.fn(async (_title: string, _body: string, _opts?: unknown) => true), success: vi.fn() }));
vi.mock('@lyeve-labs/ui-kit', () => ({ confirm: kit.confirm, toast: { success: kit.success } }));

const nav = vi.hoisted(() => ({ invalidate: vi.fn(async () => {}) }));
vi.mock('$app/navigation', () => nav);

import { DdlHistory } from './ddl-history.svelte';
import { SIGN_IN_AGAIN } from '#lib/session.ts';
import { pageServed } from '#lib/served.test-support.ts';

type Source = { table: string | undefined; isSuperAdmin: boolean; rowCounts: Record<string, number> };

let teardown: (() => void) | undefined;
afterEach(() => {
	teardown?.();
	vi.unstubAllGlobals();
});
beforeEach(() => {
	kit.confirm.mockClear();
	kit.success.mockClear();
	nav.invalidate.mockClear();
	pageServed(true);
});

/** Builds the history inside an effect root, the way a component would, with a form it can submit. */
function setup(initial: Partial<Source> = {}) {
	const src = $state<Source>({ table: 'posts', isSuperAdmin: true, rowCounts: {}, ...initial });
	let ddl!: DdlHistory;
	teardown = $effect.root(() => {
		ddl = new DdlHistory({ table: () => src.table, isSuperAdmin: () => src.isSuperAdmin, rowCounts: () => src.rowCounts });
	});
	const submit = vi.fn();
	const apply = vi.fn();
	ddl.form = { requestSubmit: submit } as unknown as HTMLFormElement;
	ddl.applyForm = { requestSubmit: apply } as unknown as HTMLFormElement;
	flushSync();
	return { src, ddl, submit, apply };
}

async function answer(fn: DdlHistory['submit'], result: unknown) {
	const after = (await fn({} as never)) as (a: unknown) => Promise<void>;
	await after({ result });
}

const ENDED = [
	['a redirect', { type: 'redirect', status: 303, location: '/login?ended=1' }],
	['a 401', { type: 'error', error: { status: 401, message: 'Your session ended. Sign in again.' } }],
] as const;

describe('DdlHistory', () => {
	it('reads the history once when the section opens', () => {
		const { ddl, submit } = setup();
		expect(submit).not.toHaveBeenCalled();
		ddl.open = true;
		flushSync();
		expect(submit).toHaveBeenCalledTimes(1);
	});

	it('reads nothing for a role below super admin', () => {
		const { ddl, submit } = setup({ isSuperAdmin: false });
		ddl.open = true;
		flushSync();
		expect(submit).not.toHaveBeenCalled();
	});

	it('keeps a read and drops it when another table is opened', async () => {
		const { src, ddl } = setup();
		await answer(ddl.submit, { type: 'success', data: { name: 'posts', entries: [], pending: 2, limit: 200 } });
		expect(ddl.view).toEqual({ name: 'posts', entries: [], pending: 2, limit: 200 });
		src.table = 'authors';
		flushSync();
		expect(ddl.view).toBeNull();
	});

	it('says the read failed rather than showing an empty history', async () => {
		const { ddl } = setup();
		await answer(ddl.submit, { type: 'failure', data: { error: 'The engine did not answer.' } });
		expect(ddl.error).toBe('The engine did not answer.');
		await answer(ddl.submit, { type: 'error' });
		expect(ddl.error).toBe('Try again in a moment.');
		expect(ddl.view).toBeNull();
	});

	it('asks before applying, with the row count it read, then applies', async () => {
		const { ddl, apply } = setup({ rowCounts: { posts: 1 } });
		await answer(ddl.submit, { type: 'success', data: { name: 'posts', entries: [], pending: 1, limit: 200 } });
		await ddl.applyQueued();
		expect(kit.confirm.mock.calls[0][0]).toBe('Apply 1 queued change to posts?');
		expect(kit.confirm.mock.calls[0][1]).toContain('The table has 1 row');
		expect(apply).toHaveBeenCalledTimes(1);
	});

	it('says the count could not be read before applying, and that the table may hold data', async () => {
		const { ddl, apply } = setup({ rowCounts: {} });
		await answer(ddl.submit, { type: 'success', data: { name: 'posts', entries: [], pending: 2, limit: 200 } });
		await ddl.applyQueued();
		expect(kit.confirm.mock.calls[0][0]).toBe('Apply 2 queued changes to posts?');
		const body = kit.confirm.mock.calls[0][1];
		expect(body).toContain('Could not count the rows in the table. It may have data');
		expect(body).not.toMatch(/has 0 rows/);
		expect(apply).toHaveBeenCalledTimes(1);
	});

	it('leaves the page alone when an apply fails and the page is not served', async () => {
		pageServed(false);
		const { ddl } = setup();
		await answer(ddl.submitApply, { type: 'failure', data: { error: 'A statement failed.' } });
		expect(ddl.applyError).toBe('A statement failed.');
		expect(nav.invalidate).not.toHaveBeenCalled();
	});

	it('says how to check an apply the console never answered, and reads the history again', async () => {
		const { ddl, submit } = setup();
		await answer(ddl.submitApply, { type: 'error' });
		expect(ddl.applyError).toBe('Check whether the queued changes were applied, then try again.');
		expect(ddl.applying).toBe(false);
		expect(submit).toHaveBeenCalledTimes(1);
		expect(nav.invalidate).toHaveBeenCalledTimes(1);
	});

	it.each(ENDED)('says the session ended for a read and for an apply, and reads nothing again, told by %s', async (_, ended) => {
		const { ddl, submit } = setup();
		await answer(ddl.submit, ended);
		expect(ddl.error).toBe(SIGN_IN_AGAIN);
		await answer(ddl.submitApply, ended);
		expect(ddl.applyError).toBe(SIGN_IN_AGAIN);
		expect(submit).not.toHaveBeenCalled();
		expect(nav.invalidate).not.toHaveBeenCalled();
	});

	it('keeps a failed apply apart from the read that follows it', async () => {
		const { ddl, submit } = setup();
		await answer(ddl.submitApply, { type: 'failure', data: { error: 'The queued changes could not be applied.' } });
		expect(submit).toHaveBeenCalledTimes(1);
		await answer(ddl.submit, { type: 'success', data: { name: 'posts', entries: [], pending: 0, limit: 200 } });
		expect(ddl.applyError).toBe('The queued changes could not be applied.');
	});
});
