/**
 * Raises a table's pinned actions cell above the rows after it while the
 * reader hovers it, focuses inside it or holds its menu open.
 *
 * The kit pins the last cell of each row with `sticky`, so each cell paints
 * in row order: over the rows before it and under the rows after it. A menu
 * or a hint opened from one row was drawn under the next row's cell, and a
 * click on it landed in that row. The kit raises the cell itself in its next
 * release, and this constant goes when the console takes that release.
 *
 * Written whole, because Tailwind reads the class from this file as text.
 */
export const RAISE_PINNED_CELL =
	'[&_tbody_td:last-child:not([colspan]):hover]:z-10 [&_tbody_td:last-child:not([colspan]):focus-within]:z-10 [&_tbody_td:last-child:not([colspan]):has([aria-expanded=true])]:z-10';
