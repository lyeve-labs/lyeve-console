/**
 * Applying a success moves the focus to the body, so a drawer that saved hands
 * it back to the button that opened it. A save can disable or withdraw that
 * button, and the focus then goes to the filter above the rules.
 */
export function returnFocus(opener: Element | null): void {
	if (opener instanceof HTMLElement) opener.focus();
	if (document.activeElement !== opener) document.getElementById('schema-filter')?.focus();
}
