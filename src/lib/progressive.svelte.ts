/**
 * Whether the first page of this tab has hydrated. The root layout sets it on
 * mount, which runs after every page and layout below it has hydrated.
 */
export const firstLoad = { done: false };

/**
 * How many rows of a long list to draw, growing after the first paint.
 *
 * Drawing a list of a few hundred rows in one task holds the main thread for
 * as long as that takes, and on a slow machine the page ignores input for a
 * third of a second. After a client-side navigation, the page draws the first
 * rows, enough to fill a tall window. After each frame, one task adds the next
 * slice, until every row is drawn. Rows only join after the last one drawn,
 * below what the reader already sees, so nothing on screen moves.
 *
 * A full page load draws every row at once, in the server render and in the
 * hydration that follows it. That HTML is what a reader sees before the
 * scripts run, or with scripts off, so it has to hold the whole list.
 *
 * Call it during component setup, because it adds the remaining rows in an
 * effect.
 */
export function progressive(
	total: () => number,
	first: number,
	step = first,
): { readonly count: number; all(): void; restart(rows: number): void } {
	let count = $state(firstLoad.done ? first : Number.POSITIVE_INFINITY);

	$effect(() => {
		if (count >= total()) return;
		let timer: ReturnType<typeof setTimeout> | undefined;
		// The frame lets the rows drawn so far paint, and the timeout runs the
		// next slice as a task of its own after that paint.
		const frame = requestAnimationFrame(() => {
			timer = setTimeout(() => (count += step));
		});
		return () => {
			cancelAnimationFrame(frame);
			clearTimeout(timer);
		};
	});

	return {
		get count() {
			return count;
		},
		/** Draws every row now, for a jump to a row that may not be drawn yet. */
		all() {
			count = Number.POSITIVE_INFINITY;
		},
		/**
		 * Draws only the first rows again, for a list that now holds other
		 * rows, such as an editor that opens another record in place.
		 */
		restart(rows: number) {
			count = firstLoad.done ? rows : Number.POSITIVE_INFINITY;
		},
	};
}
