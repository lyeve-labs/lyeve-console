/** What a keyboard reaches: a live input, textarea, select or button, or an element in the tab order. */
const FOCUSABLE =
	'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])';

/**
 * Moves focus to el, or to the control inside it a keyboard would reach.
 * A kit control can mark a wrapper that takes no focus, such as the radio
 * group around segments, so the segment in the tab order takes it instead.
 * Reports whether anything took focus.
 */
export function focusControl(el: Element | null | undefined): boolean {
	if (!el) return false;
	const target = el.matches(FOCUSABLE)
		? el
		: (el.querySelector('[tabindex="0"]') ?? el.querySelector(FOCUSABLE));
	if (!(target instanceof HTMLElement)) return false;
	target.focus();
	return document.activeElement === target;
}
