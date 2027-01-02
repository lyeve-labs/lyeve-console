// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Host from './load-entrances-host.test.svelte';
import { playMotion, watchTransitions, type TransitionWatch } from './transitions.test-support';

let watch: TransitionWatch;
let restore: () => void;
beforeEach(() => {
	restore = playMotion();
	watch = watchTransitions();
});
afterEach(() => {
	cleanup();
	watch.stop();
	restore();
});

/** Long enough for an entrance that is going to start to have started. */
const settled = () => new Promise((done) => setTimeout(done, 50));

/** Draws the host as a page load does, with its entrances off. */
const load = () => render(Host, { props: {}, intro: false });

// SvelteKit keeps entrances off while a page loads. An icon is a dynamic
// element, and one used to turn the entrances after it back on, so a notice
// folded and opened again during the load.
describe('a notice below an icon', () => {
	it('stands still as its page loads', async () => {
		load();
		await settled();
		expect(watch.entered).toEqual([]);
	});

	it('plays its entrance when it comes later', async () => {
		const { rerender, getByText } = load();
		await rerender({ later: true });
		const notice = getByText('Opened by the reader');
		await vi.waitFor(() => expect(watch.entered.some((el) => el.contains(notice))).toBe(true));
	});
});
