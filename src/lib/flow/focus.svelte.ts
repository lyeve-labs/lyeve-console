/**
 * Focus mode: the app's sidebar and header are put away while the editor is
 * open, so the editor has the whole window, and the toolbar keeps the way
 * back. The editor owns the toggle and its memory. The layout only hears the
 * ask through the shell context, and leaving the page withdraws it so the next
 * page gets its frame back.
 */

import { tick } from 'svelte';
import { useShell } from '#lib/shell.svelte.ts';
import { FOCUS_UNCHOSEN, readFocus, writeFocus } from './prefs';
import { safeStorage } from '#lib/aside.ts';

/**
 * The editor's focus toggle. Call it while the component initializes, since
 * it reads the shell context and registers effects. `refit` runs once the
 * shell has drawn a change: the opening fit uses the width the canvas has
 * beside the sidebar and under the header, and focus mode changes both, each
 * in one frame. Under a test there is no shell and no layout, so nothing
 * refits.
 */
export function focusMode(refit: () => void): { on: boolean } {
	const shell = useShell();
	// Decided while the editor initializes, so the shell first paints in the
	// frame the editor opens in. Deciding after the first paint moved the
	// sidebar, the header and the toolbar's second row under the reader.
	const chosen = readFocus(safeStorage());
	let on = $state(chosen ?? (typeof window.matchMedia === 'function' && window.matchMedia(FOCUS_UNCHOSEN).matches));
	if (shell) shell.focus = on;
	// Only a change is written, so a start the viewer never chose is not
	// stored and a wider window later starts from its own default.
	let first = true;

	$effect(() => {
		// Read first and unconditionally: an effect that returns before reading
		// never depends on the state and never runs again.
		const value = on;
		if (first) {
			first = false;
			return;
		}
		writeFocus(safeStorage(), value);
	});

	$effect(() => {
		if (shell) shell.focus = on;
	});

	$effect(() => {
		void on;
		if (!shell) return;
		// An editor that closes before the shell draws has no canvas to fit.
		let current = true;
		tick().then(() => {
			if (current) refit();
		});
		return () => {
			current = false;
		};
	});

	$effect(() => () => {
		if (shell) shell.focus = false;
	});

	return {
		get on() {
			return on;
		},
		set on(value: boolean) {
			on = value;
		},
	};
}
