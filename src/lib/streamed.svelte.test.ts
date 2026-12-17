// @vitest-environment jsdom
import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@lyeve-labs/client';
import { error } from '@sveltejs/kit';
import { STREAMED_DEADLINE_MS, streamedReads, type StreamedRead } from './streamed.svelte';
import { streamRead } from './server/streamed';

// A plain function rather than a mock: a mock's return value is tracked, and
// tracking a rejected reload reports it as unhandled.
const nav = vi.hoisted(() => ({ calls: 0, reload: (): Promise<void> => Promise.resolve() }));
vi.mock('$app/navigation', () => ({
	refreshAll: () => {
		nav.calls++;
		return nav.reload();
	},
}));

/** A promise the test settles by hand. */
function later<T>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

let cleanups: (() => void)[] = [];
beforeEach(() => {
	nav.calls = 0;
	nav.reload = () => Promise.resolve();
});
afterEach(() => {
	cleanups.forEach((c) => c());
	cleanups = [];
});

/** Runs the reads inside an effect root, the way a component would. */
function within<T>(make: () => T): T {
	let out!: T;
	cleanups.push($effect.root(() => void (out = make())));
	return out;
}

describe('streamRead', () => {
	it('settles a read to its value', async () => {
		expect(await streamRead(Promise.resolve([1]))).toEqual({ value: [1], ended: false });
	});

	it('settles a failed read to null and never rejects', async () => {
		expect(await streamRead(Promise.reject(new ApiError(503, 'down')))).toEqual({ value: null, ended: false });
		expect(await streamRead(Promise.reject(new TypeError('fetch failed')))).toEqual({ value: null, ended: false });
	});

	it('says the session ended for a 401', async () => {
		expect(await streamRead(Promise.reject(new ApiError(401, 'expired')))).toEqual({ value: null, ended: true });
		const thrown = Promise.resolve().then(() => error(401, 'Not authenticated'));
		expect(await streamRead(thrown)).toEqual({ value: null, ended: true });
	});
});

describe('streamedReads', () => {
	it('draws a value the load did not stream from the first render', () => {
		const one = within(() => streamedReads().read<number[]>(() => [1, 2]));
		const none = within(() => streamedReads().read<number[]>(() => null));
		expect(one.value).toEqual([1, 2]);
		expect(none.value).toBeNull();
	});

	it('is loading until the read lands, then holds its value', async () => {
		const p = later<StreamedRead<string[]>>();
		const read = within(() => streamedReads().read(() => p.promise));
		expect(read.value).toBeUndefined();
		p.resolve({ value: ['a'], ended: false });
		await tick();
		expect(read.value).toEqual(['a']);
	});

	it('draws a failed read as failed, a rejected one included', async () => {
		const failed = later<StreamedRead<string[]>>();
		const rejected = later<StreamedRead<string[]>>();
		const reads = within(() => {
			const r = streamedReads();
			return [r.read(() => failed.promise), r.read(() => rejected.promise)];
		});
		failed.resolve({ value: null, ended: false });
		rejected.reject(new Error('stream closed'));
		await tick();
		expect(reads[0].value).toBeNull();
		expect(reads[1].value).toBeNull();
		expect(nav.calls).toBe(0);
	});

	// A connection that drops mid-stream leaves the reads still on their way
	// pending for good, because SvelteKit never settles them, and the section
	// waited on its skeleton forever.
	it('draws a read the stream never delivers as failed once the deadline passes', async () => {
		vi.useFakeTimers();
		try {
			const read = within(() => streamedReads().read<string[]>(() => new Promise(() => {})));
			await vi.advanceTimersByTimeAsync(STREAMED_DEADLINE_MS - 1);
			expect(read.value).toBeUndefined();
			await vi.advanceTimersByTimeAsync(1);
			expect(read.value).toBeNull();
		} finally {
			vi.useRealTimers();
		}
	});

	it('keeps a read that lands before the deadline, and draws one that lands after it', async () => {
		vi.useFakeTimers();
		try {
			const slow = later<StreamedRead<string[]>>();
			const late = later<StreamedRead<string[]>>();
			const reads = within(() => {
				const r = streamedReads();
				return [r.read(() => slow.promise), r.read(() => late.promise)];
			});
			await vi.advanceTimersByTimeAsync(STREAMED_DEADLINE_MS - 1);
			slow.resolve({ value: ['slow'], ended: false });
			await vi.advanceTimersByTimeAsync(1);
			expect(reads[0].value).toEqual(['slow']);
			expect(reads[1].value).toBeNull();

			late.resolve({ value: ['late'], ended: false });
			await vi.advanceTimersByTimeAsync(0);
			expect(reads[1].value).toEqual(['late']);
		} finally {
			vi.useRealTimers();
		}
	});

	it.each([
		['answers', false],
		['fails', true],
	])('reloads once for an ended session, then draws the read as failed once the reload %s', async (_, fails) => {
		const done = later<void>();
		nav.reload = async () => {
			await done.promise;
			if (fails) throw new Error('offline');
		};
		const a = later<StreamedRead<string[]>>();
		const b = later<StreamedRead<string[]>>();
		const reads = within(() => {
			const r = streamedReads();
			return [r.read(() => a.promise), r.read(() => b.promise)];
		});
		a.resolve({ value: null, ended: true });
		b.resolve({ value: null, ended: true });
		await tick();
		expect(nav.calls).toBe(1);
		expect(reads[0].value).toBeUndefined();
		expect(reads[1].value).toBeUndefined();

		done.resolve();
		await tick();
		await tick();
		expect(reads[0].value).toBeNull();
		expect(reads[1].value).toBeNull();
	});

	it('goes back to loading when the load replaces the promise, and drops the old answer', async () => {
		const first = later<StreamedRead<string[]>>();
		const second = later<StreamedRead<string[]>>();
		let source = $state(first.promise);
		const read = within(() => streamedReads().read(() => source));
		first.resolve({ value: ['old'], ended: false });
		await tick();
		expect(read.value).toEqual(['old']);

		source = second.promise;
		flushSync();
		expect(read.value).toBeUndefined();
		second.resolve({ value: ['new'], ended: false });
		await tick();
		expect(read.value).toEqual(['new']);
	});

	it('reloads again when a later load, such as a window change, meets an ended session', async () => {
		const first = later<StreamedRead<string[]>>();
		const second = later<StreamedRead<string[]>>();
		let source = $state(first.promise);
		const read = within(() => streamedReads().read(() => source));
		first.resolve({ value: null, ended: true });
		await tick();
		await tick();
		expect(nav.calls).toBe(1);
		expect(read.value).toBeNull();

		const done = later<void>();
		nav.reload = () => done.promise;
		source = second.promise;
		flushSync();
		second.resolve({ value: null, ended: true });
		await tick();
		expect(nav.calls).toBe(2);
		expect(read.value).toBeUndefined();
		done.resolve();
		await tick();
		await tick();
		expect(read.value).toBeNull();
	});

	it('draws an ended read the reload itself brought as failed, and reloads nothing more', async () => {
		const first = later<StreamedRead<string[]>>();
		const again = later<StreamedRead<string[]>>();
		let source = $state(first.promise);
		// The reload reruns the load, which hands the page a new promise.
		nav.reload = async () => {
			source = again.promise;
		};
		const read = within(() => streamedReads().read(() => source));
		first.resolve({ value: null, ended: true });
		await tick();
		await tick();
		expect(nav.calls).toBe(1);

		again.resolve({ value: null, ended: true });
		await tick();
		await tick();
		expect(nav.calls).toBe(1);
		expect(read.value).toBeNull();
	});
});
