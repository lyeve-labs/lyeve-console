import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { reloadIfRestored } from './back-cache';

const shown = (persisted: boolean) => ({ persisted }) as PageTransitionEvent;

describe('a signed-in page the back and forward cache restores', () => {
	it('loads again from the server', () => {
		const reload = vi.fn();
		reloadIfRestored(shown(true), reload);
		expect(reload).toHaveBeenCalledOnce();
	});

	it('stays as it is on a fresh load', () => {
		const reload = vi.fn();
		reloadIfRestored(shown(false), reload);
		expect(reload).not.toHaveBeenCalled();
	});

	it('is checked on every signed-in page', () => {
		const layout = readFileSync(new URL('../routes/(admin)/+layout.svelte', import.meta.url), 'utf8');
		expect(layout).toMatch(/<svelte:window[^>]*onpageshow=\{reloadIfRestored\}/);
	});
});
