// @vitest-environment jsdom
import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { firstLoad, progressive } from './progressive.svelte';

let cleanup: (() => void) | undefined;
afterEach(() => {
	cleanup?.();
	cleanup = undefined;
	firstLoad.done = false;
	vi.useRealTimers();
});

/** Runs one frame and the task it schedules. */
function nextSlice() {
	vi.advanceTimersToNextFrame();
	vi.advanceTimersToNextTimer();
	flushSync();
}

function start(total: number, first: number, step?: number) {
	let rows!: ReturnType<typeof progressive>;
	cleanup = $effect.root(() => void (rows = progressive(() => total, first, step)));
	flushSync();
	return rows;
}

describe('progressive', () => {
	it('draws every row at once while the first page of the tab hydrates', () => {
		vi.useFakeTimers();
		const rows = start(500, 20);

		expect(rows.count).toBeGreaterThanOrEqual(500);
		expect(vi.getTimerCount()).toBe(0);
	});

	it('after the first page, draws the first rows at once and one slice more after each frame, up to the whole list', () => {
		vi.useFakeTimers();
		firstLoad.done = true;
		const rows = start(50, 20, 15);

		expect(rows.count).toBe(20);
		nextSlice();
		expect(rows.count).toBe(35);
		nextSlice();
		expect(rows.count).toBe(50);
		nextSlice();
		expect(rows.count).toBe(50);
	});

	it('draws every row on request and stops growing', () => {
		vi.useFakeTimers();
		firstLoad.done = true;
		const rows = start(100, 10);

		rows.all();
		flushSync();
		expect(rows.count).toBeGreaterThanOrEqual(100);
		expect(vi.getTimerCount()).toBe(0);
	});

	it('draws only the first rows again on restart, then grows from there', () => {
		vi.useFakeTimers();
		firstLoad.done = true;
		const rows = start(30, 10);
		rows.all();
		flushSync();

		rows.restart(4);
		flushSync();
		expect(rows.count).toBe(4);
		nextSlice();
		expect(rows.count).toBe(14);
	});

	it('draws every row on restart while the first page of the tab hydrates', () => {
		vi.useFakeTimers();
		const rows = start(30, 10);

		rows.restart(4);
		flushSync();
		expect(rows.count).toBeGreaterThanOrEqual(30);
		expect(vi.getTimerCount()).toBe(0);
	});

	it('grows nothing for a list the first slice already holds', () => {
		vi.useFakeTimers();
		firstLoad.done = true;
		const rows = start(8, 20);
		nextSlice();

		expect(rows.count).toBe(20);
		expect(vi.getTimerCount()).toBe(0);
	});

	it('stops growing once the component that drew the list is gone', () => {
		vi.useFakeTimers();
		firstLoad.done = true;
		const rows = start(100, 10);
		cleanup?.();
		cleanup = undefined;

		expect(vi.getTimerCount()).toBe(0);
		expect(rows.count).toBe(10);
	});
});
