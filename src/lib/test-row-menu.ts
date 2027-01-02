/**
 * A table row's actions menu, for page tests. The trigger is named
 * "Actions for <row>", and the menu it opens lists the actions in words.
 */
import { fireEvent, screen, within } from '@testing-library/svelte';

async function openMenu(row: string): Promise<HTMLElement> {
	const trigger = screen.getByRole('button', { name: `Actions for ${row}` });
	if (trigger.getAttribute('aria-expanded') !== 'true') await fireEvent.click(trigger);
	return document.getElementById(trigger.getAttribute('aria-controls') ?? '') as HTMLElement;
}

/** The actions a row's menu offers, by name. Opens the menu to read them. */
export async function rowActions(row: string): Promise<string[]> {
	const menu = await openMenu(row);
	return within(menu).getAllByRole('menuitem').map((item) => item.textContent?.trim() ?? '');
}

/** Opens a row's menu and chooses one of its actions. */
export async function rowAction(row: string, label: string): Promise<void> {
	const menu = await openMenu(row);
	await fireEvent.click(within(menu).getByRole('menuitem', { name: label }));
}
