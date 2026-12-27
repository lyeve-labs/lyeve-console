// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SHELL_KEY, type Shell } from '#lib/shell.svelte.ts';
import FocusHost from './focus-host.test.svelte';
import { writeFocus } from './prefs';

const settle = () => new Promise((done) => setTimeout(done, 0));

beforeEach(() => localStorage.clear());
afterEach(cleanup);

/** Mounts the editor's half in a shell, and returns what the frame showed at each fit. */
async function mount() {
	const shell = $state<Shell>({ focus: false });
	const fits: (string | null)[] = [];
	const refit = () => fits.push(screen.queryByTestId('frame')?.textContent ?? null);
	const { unmount } = render(FocusHost, { props: { refit }, context: new Map([[SHELL_KEY, shell]]) });
	await settle();
	return { fits, unmount };
}

describe('focus mode', () => {
	it('fits the canvas once per change, after the shell has drawn it', async () => {
		const { fits } = await mount();
		expect(fits).toEqual(['shown']);
		await fireEvent.click(screen.getByRole('button', { name: 'Focus' }));
		await settle();
		await fireEvent.click(screen.getByRole('button', { name: 'Focus' }));
		await settle();
		expect(fits).toEqual(['shown', 'away', 'shown']);
	});

	it('fits the opening canvas in the frame focus mode leaves when it starts on', async () => {
		writeFocus(localStorage, true);
		const { fits } = await mount();
		expect(fits).toEqual(['away']);
	});

	it('leaves the canvas alone when the editor closes before the shell draws', async () => {
		const { fits, unmount } = await mount();
		screen.getByRole('button', { name: 'Focus' }).click();
		flushSync();
		unmount();
		await settle();
		expect(fits).toEqual(['shown']);
	});
});
