/**
 * Whether something a person can see passes the end of a row.
 *
 * `scrollWidth` also counts a pseudo-element, and the kit's 44px touch areas
 * are pseudo-elements that reach past a small control and draw nothing. `row`
 * is the right edge of the row's box, and `drawn` the right edge of its
 * elements and text.
 */
export function drawnPastEnd({ row, drawn }) {
	return drawn > row + 1;
}
