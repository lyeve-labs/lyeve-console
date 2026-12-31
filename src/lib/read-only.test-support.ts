import { fireEvent, within } from '@testing-library/svelte';
import { expect } from 'vitest';

/** One Tab stop and no disabled control, so a keyboard reaches the value. */
export function expectReachable(control: HTMLElement): void {
	expect(control.hasAttribute('disabled')).toBe(false);
	expect(control.closest('fieldset:disabled')).toBeNull();
	expect(control.tabIndex).toBe(0);
}

/**
 * Holds a segmented choice to what read-only means: Tab reaches it, it is
 * announced as read-only, and neither a click nor an arrow key moves the
 * choice.
 */
export async function expectReadOnlyChoice(group: HTMLElement): Promise<void> {
	expect(group.getAttribute('aria-readonly')).toBe('true');
	const radios = within(group).getAllByRole('radio');
	const chosen = () => radios.filter((r) => r.getAttribute('aria-checked') === 'true');
	const before = chosen();
	const stops = radios.filter((r) => r.tabIndex === 0);
	expect(stops).toHaveLength(1);
	expectReachable(stops[0]);
	for (const radio of radios) await fireEvent.click(radio);
	expect(chosen()).toEqual(before);
	await fireEvent.keyDown(stops[0], { key: 'ArrowRight' });
	expect(chosen()).toEqual(before);
}

/**
 * Holds a value that is fixed once created to what an edit form shows of it:
 * Tab reaches it, typing cannot change it, and it has no name, so the form
 * posts it only through its own hidden field.
 */
export function expectFixedValue(control: Element | null, value: string): void {
	const input = control as HTMLInputElement;
	expect(input.value).toBe(value);
	expectReachable(input);
	expect(input.readOnly).toBe(true);
	expect(input.name).toBe('');
}
