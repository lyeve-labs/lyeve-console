import { globSync, readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SubmitFunction } from '$app/forms';

const kit = vi.hoisted(() => ({ submit: undefined as SubmitFunction | undefined, destroy: vi.fn(), applyAction: vi.fn(async (_result: unknown) => {}) }));
vi.mock('$app/forms', () => ({
	applyAction: kit.applyAction,
	enhance: (_form: HTMLFormElement, submit: SubmitFunction) => {
		kit.submit = submit;
		return { destroy: kit.destroy };
	},
}));

const app = vi.hoisted(() => ({ page: { form: null as unknown, status: 200 } }));
vi.mock('$app/state', () => app);
const said = vi.hoisted(() => ({ next: 0, error: vi.fn(), dismiss: vi.fn() }));
vi.mock('@lyeve-labs/ui-kit', () => ({ toast: said, confirm: vi.fn() }));

const { enhance, mayHaveLanded } = await import('./enhance');
const { BUSY, OUTAGE, UNANSWERED } = await import('./outage');

/** Runs one post through the wrapper the way SvelteKit does, and returns what update() received. */
async function post(submit?: SubmitFunction): Promise<unknown[]> {
	enhance({} as HTMLFormElement, submit);
	const input = { cancel: vi.fn() } as unknown as Parameters<SubmitFunction>[0];
	const after = await kit.submit!(input);
	const update = vi.fn(async () => {});
	const result = { type: 'success', status: 200, location: '/admin/webhooks' } as const;
	await (after as (opts: unknown) => Promise<void>)({ result, update });
	return update.mock.calls.map((call: unknown[]) => call[0]);
}

describe('enhance', () => {
	beforeEach(() => {
		kit.submit = undefined;
	});

	it('keeps a bare form on its page', async () => {
		expect(await post()).toEqual([{ navigate: false }]);
	});

	it('keeps a handler that calls update on its page, with the options it names', async () => {
		expect(await post(() => async ({ update }) => update({ reset: false }))).toEqual([{ navigate: false, reset: false }]);
	});

	it('keeps the choice of a handler that names navigate', async () => {
		expect(await post(() => async ({ update }) => update({ navigate: true }))).toEqual([{ navigate: true }]);
	});

	it('applies the result in place when the handler returns no callback', async () => {
		expect(await post(() => {})).toEqual([{ navigate: false }]);
	});

	/*
	 * A form writes `use:enhance={remove(row.name)}`, and Svelte hands the
	 * action a new handler each time the value inside changes.
	 */
	it('runs the newest handler it was given', async () => {
		const first = vi.fn();
		const second = vi.fn();
		const action = enhance({} as HTMLFormElement, first);
		action.update(second);
		await kit.submit!({ cancel: vi.fn() } as unknown as Parameters<SubmitFunction>[0]);
		expect(first).not.toHaveBeenCalled();
		expect(second).toHaveBeenCalledTimes(1);
	});

	it('finishes a post with the handler that started it', async () => {
		const done = vi.fn(async () => {});
		const action = enhance({} as HTMLFormElement, () => done);
		const after = await kit.submit!({ cancel: vi.fn() } as unknown as Parameters<SubmitFunction>[0]);
		const late = vi.fn();
		action.update(late);
		await (after as (opts: unknown) => Promise<void>)({ result: { type: 'success', status: 200 }, update: vi.fn() });
		expect(done).toHaveBeenCalledTimes(1);
		expect(late).not.toHaveBeenCalled();
	});

	it('takes its listener off with the form', () => {
		enhance({} as HTMLFormElement).destroy();
		expect(kit.destroy).toHaveBeenCalledTimes(1);
	});

	describe('when no answer to the post came back', () => {
		/** Runs one post that ends in `result`, and says whether the result was applied to the page. */
		async function answered(result: unknown, submit?: SubmitFunction): Promise<boolean> {
			enhance({} as HTMLFormElement, submit);
			const after = await kit.submit!({ cancel: vi.fn() } as unknown as Parameters<SubmitFunction>[0]);
			const update = vi.fn(async () => {});
			await (after as ((opts: unknown) => Promise<void>) | undefined)?.({ result, update });
			return update.mock.calls.length > 0;
		}

		beforeEach(() => {
			said.error.mockReset().mockImplementation(() => ++said.next);
			said.dismiss.mockReset();
			kit.applyAction.mockClear();
		});

		// Applying it would put the error page in place of the form and its text.
		it.each([
			['the session could not be checked', { type: 'error', status: 503, error: { message: OUTAGE.body } }, 'The engine is unavailable, so nothing was changed. Try again in a moment.'],
			['the engine refused the session check for the rate', { type: 'error', status: 429, error: { message: BUSY.body } }, BUSY.body],
			['the action failed', { type: 'error', status: 500, error: { message: 'Internal Error' } }, UNANSWERED],
			['the console was not reached', { type: 'error', error: { status: 500, message: 'Internal Error' } }, UNANSWERED],
			['a proxy answered for the console', { type: 'error', error: { status: 502, message: 'Bad Gateway' } }, UNANSWERED],
		])('keeps the page and says so when %s', async (_why, result, sentence) => {
			expect(await answered(result)).toBe(false);
			expect(await answered(result, () => async ({ update }) => update({ reset: false }))).toBe(false);
			expect(said.error.mock.calls).toEqual([[sentence], [sentence]]);
		});

		// An earlier message would contradict the toast. The rest of that answer
		// can hold the email typed at sign-in or the code of a second step.
		it('takes the message of an earlier post away and nothing else of its answer', async () => {
			const lost = { type: 'error', status: 500, error: { message: 'Internal Error' } };
			app.page.form = { email: 'a@example.com', secret: 'S' };
			await answered(lost);
			expect(kit.applyAction).not.toHaveBeenCalled();
			app.page.form = { error: 'No.', refused: { kind: 'feature' }, email: 'a@example.com' };
			await answered(lost);
			expect(kit.applyAction.mock.lastCall?.[0]).toMatchObject({ type: 'failure', data: { email: 'a@example.com' } });
			expect((kit.applyAction.mock.lastCall?.[0] as { data: object }).data).not.toHaveProperty('error');
			app.page.form = null;
		});

		it.each([
			[true, { type: 'error', status: 500, error: { message: 'Internal Error' } }],
			[true, { type: 'error', error: { status: 500, message: 'Internal Error' } }],
			[true, { type: 'failure', status: 400, data: { unanswered: true } }],
			[false, { type: 'error', status: 503, error: { message: OUTAGE.body } }],
			[false, { type: 'error', status: 429, error: { message: BUSY.body } }],
			[false, { type: 'error', status: 401, error: { message: 'Not signed in' } }],
			[false, { type: 'failure', status: 400, data: { error: 'No.' } }],
			[false, { type: 'success', status: 200 }],
		])('says %s to whether the write may have landed after %o', (landed, result) => {
			expect(mayHaveLanded(result as never)).toBe(landed);
		});

		it.each([
			['a session that ended', { type: 'error', status: 401, error: { message: 'Not signed in' } }],
			['a refused role', { type: 'error', status: 403, error: { message: 'Only a super admin can do this.' } }],
			['a refused body the console never read', { type: 'error', error: { status: 413, message: 'Content Too Large' } }],
			['a failure the action returned', { type: 'failure', status: 400, data: { error: 'No.' } }],
		])('applies %s', async (_what, result) => {
			expect(await answered(result)).toBe(true);
			expect(said.error).not.toHaveBeenCalled();
		});

		it('takes the sentence away once a later post is sent', async () => {
			const lost = { type: 'error', status: 500, error: { message: 'Internal Error' } };
			await answered(lost);
			const id = said.next;
			await answered({ type: 'success', status: 200 }, ({ cancel }) => cancel());
			expect(said.dismiss, 'a canceled post sends nothing').not.toHaveBeenCalled();
			await answered({ type: 'success', status: 200 });
			expect(said.dismiss.mock.calls).toEqual([[id]]);
		});
	});

	/*
	 * A post that got no answer ends in an error and the page stays, so a
	 * handler that closes its drawer on everything but a failure would drop
	 * what the reader typed.
	 */
	it('is answered by no handler that takes an error for a success', () => {
		const wrong = globSync('src/**/*.{svelte,ts}')
			.filter((f) => !f.endsWith('.test.ts'))
			.flatMap((f) => readFileSync(f, 'utf8').split('\n').filter((line) => line.includes("type !== 'failure'") && !line.includes("type !== 'error'")).map((line) => `${f}: ${line.trim()}`));
		expect(wrong).toEqual([]);
	});

	/*
	 * SvelteKit's own enhance moves the reader to the action's address after a
	 * post, which drops the query a page keeps its drawer, filters and offset
	 * in. A component that takes it straight from $app/forms gets that.
	 */
	it('is the only enhance a component takes', () => {
		const direct = globSync('src/**/*.{svelte,ts}')
			.filter((f) => !f.endsWith('.test.ts') && f !== 'src/lib/enhance.ts')
			.filter((f) => /import\s*\{[^}]*\benhance\b[^}]*\}\s*from\s*'\$app\/forms'/.test(readFileSync(f, 'utf8')))
			.sort();
		expect(direct).toEqual([]);
	});
});
