import { browser } from '$app/env';
import { refreshAll } from '$app/navigation';
import { tick } from 'svelte';

/**
 * What a read a load streams settles to. `value` is null for a read that
 * failed. `ended` says the engine refused it because the session is over.
 */
export interface StreamedRead<T> {
	value: T | null;
	ended: boolean;
}

/** What the page draws for one streamed read: the value, null for a failed read, undefined while it loads. */
export interface Streamed<T> {
	readonly value: T | null | undefined;
}

/**
 * The reads one page streams, so the page paints its primary content at once
 * and each secondary section draws a skeleton of its final size until its
 * read lands.
 *
 * A value the load did not stream, such as null for a section the role cannot
 * see, is there from the first render, so the server draws no skeleton for
 * it. A promise the load replaces, after a filter change, goes back to
 * loading. A read the server sends as an error draws as failed. A read still
 * on its way when the connection drops never settles, so it keeps drawing
 * as loading.
 *
 * A streamed read cannot redirect, because the response has started by the
 * time it fails. A read that met an ended session reloads the page's data,
 * which runs the layout's guard and sends the reader to sign in. It draws as
 * loading until that reload has been tried, and as failed if the page is
 * still here after it. A read the reload itself brought draws an ended
 * session as failed and reloads nothing, so a refusal the guard does not
 * share cannot reload the page forever. A later load, such as a filter
 * change, may reload again. The server renders the first frame and settles
 * nothing, because only the browser can reload.
 */
export function streamedReads() {
	/** The reload in flight, which every read that met an ended session waits on. */
	let reloading: Promise<void> | null = null;

	function reload(): Promise<void> {
		reloading ??= refreshAll()
			.catch(() => {})
			// The new data lands in the reads' effects, which run on the next
			// tick, so the reload is still in flight until they have.
			.then(() => tick())
			.finally(() => (reloading = null));
		return reloading;
	}

	function read<T>(source: () => Promise<StreamedRead<T>> | T | null): Streamed<T> {
		const first = source();
		let current: unknown = first;
		let settled = $state<StreamedRead<T> | undefined>(
			first instanceof Promise ? undefined : { value: first, ended: false },
		);
		// Whether the reload for this read's ended session has been tried.
		let tried = $state(false);

		function settle(p: Promise<StreamedRead<T>>) {
			if (!browser) return;
			const fromReload = reloading !== null;
			p.then(
				(v) => {
					if (current !== p) return;
					tried = !v.ended || fromReload;
					settled = v;
					if (!tried) {
						reload().then(() => {
							if (current === p) tried = true;
						});
					}
				},
				() => {
					if (current === p) settled = { value: null, ended: false };
				},
			);
		}
		if (first instanceof Promise) settle(first);

		$effect(() => {
			const next = source();
			if (next === current) return;
			current = next;
			if (next instanceof Promise) {
				settled = undefined;
				settle(next);
			} else {
				settled = { value: next, ended: false };
			}
		});

		return {
			get value() {
				if (settled === undefined || (settled.ended && !tried)) return undefined;
				return settled.value;
			},
		};
	}

	return { read };
}
