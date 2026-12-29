import { enhance as kitEnhance, type SubmitFunction } from '$app/forms';
import { applyingResult } from './unsaved.svelte.ts';

/**
 * SvelteKit's `enhance`, with a form post that stays on the page it was sent
 * from. Every form in the console takes it from here.
 *
 * SvelteKit 3's `update()` moves the reader to the action's own address after
 * a success or a failure, and an action address replaces the page's query. A
 * page that keeps state in its query, such as an open drawer, a filter or an
 * offset, would lose it on every post. Each `update()` here defaults to
 * `navigate: false`, so the result applies to the page as it stands. A
 * redirect the action answers with is still followed, and a call that names
 * `navigate` itself keeps its choice.
 *
 * SvelteKit's `enhance` keeps the handler it was first given. A form that
 * builds its handler from a value, such as `use:enhance={remove(row.name)}`,
 * would go on naming the first value after the row changes, so `update` takes
 * the handler Svelte passes when that value changes. A post already sent
 * finishes with the handler that started it.
 */
export function enhance(form: HTMLFormElement, submit: SubmitFunction = () => {}) {
	let current = submit;
	const { destroy } = kitEnhance(form, async (input) => {
		let canceled = false;
		const after = await current({
			...input,
			cancel: () => {
				canceled = true;
				input.cancel();
			},
		});
		// A canceled post sends nothing, so it gets no callback either.
		if (canceled) return;
		return async (opts) => {
			const update: typeof opts.update = (options) => opts.update({ navigate: false, ...options });
			await applyingResult(opts.formElement, opts.result, async () => {
				if (after) await after({ ...opts, update });
				else await update();
			});
		};
	});
	return {
		destroy,
		update(next: SubmitFunction = () => {}) {
			current = next;
		},
	};
}
