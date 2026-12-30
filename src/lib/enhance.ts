import { applyAction, enhance as kitEnhance, type ActionResult, type SubmitFunction } from '$app/forms';
import { page } from '$app/state';
import { toast } from '@lyeve-labs/ui-kit';
import { BUSY, OUTAGE, UNANSWERED, outageFor } from './outage.ts';
import { applyingResult } from './unsaved.svelte.ts';

/**
 * What to say about a post whose answer never came, or null for a result the
 * page applies. Every action checks the session before it writes, so an outage
 * of that check changed nothing. After any other failure the write may have
 * landed. A 4xx is an answer, such as a session that ended.
 */
function unansweredText(result: ActionResult): string | null {
	if (result.type !== 'error') return null;
	const status = result.status ?? result.error?.status ?? 500;
	if (status === 429) return BUSY.body;
	if (status < 500) return null;
	return result.error?.message === OUTAGE.body ? outageFor('nothing was changed') : UNANSWERED;
}

/**
 * Whether what a post asked for may have been stored although no answer says
 * so. An action that knows its own write went unanswered says it with
 * `unanswered`.
 */
export function mayHaveLanded(result: ActionResult): boolean {
	return result.type === 'failure' ? result.data?.unanswered === true : unansweredText(result) === UNANSWERED;
}

/** The toast about the last post that got no answer, which the next post takes away. */
let unanswered: number | undefined;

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
 *
 * SvelteKit also draws the error page for a post that got no answer, and the
 * form goes with everything typed in it. `update()` keeps the page for one and
 * says so in a toast, without an earlier post's message beside it.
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
		if (unanswered !== undefined) toast.dismiss(unanswered);
		unanswered = undefined;
		return async (opts) => {
			const update: typeof opts.update = async (options) => {
				const text = unansweredText(opts.result);
				if (text === null) return opts.update({ navigate: false, ...options });
				unanswered = toast.error(text);
				// Only the message goes. A form keeps what else the answer before
				// it holds, such as the address typed at sign-in.
				const { error, refused: _refused, ...rest } = (page.form ?? {}) as Record<string, unknown>;
				if (error !== undefined) await applyAction({ type: 'failure', status: page.status, data: rest, location: '' });
			};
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
