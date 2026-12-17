// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { streamedReads, type StreamedRead } from './streamed.svelte';

// The server render: SvelteKit's refreshAll throws there before it returns a
// promise, and a rejection nobody handles ends the console's process.
vi.mock('$app/env', () => ({ browser: false }));
const nav = vi.hoisted(() => ({ calls: 0 }));
vi.mock('$app/navigation', () => ({
	refreshAll: () => {
		nav.calls++;
		throw new Error('Cannot call refreshAll() on the server');
	},
}));

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => unhandled.push(reason);
let cleanup: (() => void) | undefined;
afterEach(() => {
	cleanup?.();
	process.off('unhandledRejection', onUnhandled);
});

describe('streamedReads on the server', () => {
	it('draws a streamed read as loading and never reloads, even when the session ended', async () => {
		process.on('unhandledRejection', onUnhandled);
		let land!: (v: StreamedRead<string[]>) => void;
		const ended = new Promise<StreamedRead<string[]>>((r) => (land = r));
		let read!: { readonly value: string[] | null | undefined };
		cleanup = $effect.root(() => void (read = streamedReads().read(() => ended)));

		expect(read.value).toBeUndefined();
		land({ value: null, ended: true });
		await new Promise((r) => setTimeout(r, 20));

		expect(nav.calls).toBe(0);
		expect(unhandled).toEqual([]);
		expect(read.value).toBeUndefined();
	});
});
