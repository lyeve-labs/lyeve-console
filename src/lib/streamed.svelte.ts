import { refreshAll } from '$app/navigation';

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
 * loading.
 *
 * A streamed read cannot redirect, because the response has started by the
 * time it fails. A read that met an ended session reloads the page's data
 * once, which runs the layout's guard and sends the reader to sign in. It
 * draws as loading until that reload has been tried, and as failed if the
 * page is still here after it.
 */
export function streamedReads() {
	let reloaded = false;
	let reloadTried = $state(false);

	function reloadOnce() {
		if (reloaded) return;
		reloaded = true;
		refreshAll()
			.catch(() => {})
			.finally(() => (reloadTried = true));
	}

	function read<T>(source: () => Promise<StreamedRead<T>> | T | null): Streamed<T> {
		const first = source();
		let current: unknown = first;
		let settled = $state<StreamedRead<T> | undefined>(
			first instanceof Promise ? undefined : { value: first, ended: false },
		);

		function settle(p: Promise<StreamedRead<T>>) {
			p.then(
				(v) => {
					if (current !== p) return;
					settled = v;
					if (v.ended) reloadOnce();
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
				if (settled === undefined || (settled.ended && !reloadTried)) return undefined;
				return settled.value;
			},
		};
	}

	return { read };
}
