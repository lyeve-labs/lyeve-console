import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RelationSearch, SEARCH_DELAY } from './relation-search.svelte';

const found = (items: { id: string; title: string }[]) =>
	new Response(JSON.stringify({ items }), { status: 200, headers: { 'Content-Type': 'application/json' } });

/** A fetch whose answers the test releases one by one, in any order. */
function heldFetch() {
	const pending: { url: string; signal?: AbortSignal | null; release: (res: Response) => void }[] = [];
	const fetch = vi.fn(
		(url: string, init?: RequestInit) =>
			new Promise<Response>((release) => pending.push({ url: String(url), signal: init?.signal, release })),
	) as unknown as typeof globalThis.fetch & { mock: { calls: [string, RequestInit][] } };
	return { fetch, pending };
}

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
});

describe('relation search', () => {
	it('waits for a pause in the typing, then asks once for the last query', async () => {
		const { fetch, pending } = heldFetch();
		const search = new RelationSearch(() => 'author', { fetch });

		search.query('a');
		search.query('ad');
		search.query('ada');
		await vi.advanceTimersByTimeAsync(SEARCH_DELAY - 1);
		expect(fetch).not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(1);
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(search.loading).toBe(true);
		const sent = new URL(pending[0].url, 'http://localhost');
		expect(sent.pathname).toBe('/admin/content/relation-search');
		expect(Object.fromEntries(sent.searchParams)).toEqual({ type: 'author', q: 'ada' });

		pending[0].release(found([{ id: 'a1', title: 'Ada' }]));
		await vi.advanceTimersByTimeAsync(0);
		expect(search.loading).toBe(false);
		expect(search.results).toEqual([{ value: 'a1', label: 'Ada' }]);
		expect(search.failed).toBe(false);
	});

	it('marks the search running from the first keystroke, so the last answer cannot be chosen during the wait', async () => {
		const { fetch, pending } = heldFetch();
		const search = new RelationSearch(() => 'author', { fetch });

		search.query('ad');
		await vi.advanceTimersByTimeAsync(SEARCH_DELAY);
		pending[0].release(found([{ id: 'a1', title: 'Ada' }]));
		await vi.advanceTimersByTimeAsync(0);
		expect(search.loading).toBe(false);

		search.query('ada');
		expect(search.loading).toBe(true);
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it('aborts the request a newer query replaced', async () => {
		const { fetch, pending } = heldFetch();
		const search = new RelationSearch(() => 'author', { fetch });

		search.query('ad');
		await vi.advanceTimersByTimeAsync(SEARCH_DELAY);
		expect(pending[0].signal?.aborted).toBe(false);
		search.query('gr');
		expect(pending[0].signal?.aborted).toBe(true);
		await vi.advanceTimersByTimeAsync(SEARCH_DELAY);
		expect(pending[1].signal?.aborted).toBe(false);
	});

	it('drops an answer that arrives after a newer query', async () => {
		const { fetch, pending } = heldFetch();
		const search = new RelationSearch(() => 'author', { fetch });

		search.query('ad');
		await vi.advanceTimersByTimeAsync(SEARCH_DELAY);
		search.query('gr');
		await vi.advanceTimersByTimeAsync(SEARCH_DELAY);
		expect(fetch).toHaveBeenCalledTimes(2);

		pending[1].release(found([{ id: 'g1', title: 'Grace' }]));
		await vi.advanceTimersByTimeAsync(0);
		pending[0].release(found([{ id: 'a1', title: 'Ada' }]));
		await vi.advanceTimersByTimeAsync(0);

		expect(search.results).toEqual([{ value: 'g1', label: 'Grace' }]);
		expect(search.loading).toBe(false);
	});

	it('goes back to the first page when the query is cleared, and drops the answer still in flight', async () => {
		const { fetch, pending } = heldFetch();
		const search = new RelationSearch(() => 'author', { fetch });

		search.query('ad');
		await vi.advanceTimersByTimeAsync(SEARCH_DELAY);
		search.query('');
		expect(search.results).toBeNull();
		expect(search.loading).toBe(false);

		pending[0].release(found([{ id: 'a1', title: 'Ada' }]));
		await vi.advanceTimersByTimeAsync(SEARCH_DELAY);
		expect(search.results).toBeNull();
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it('names an untitled match by its short id, and keeps the label of every match it saw', async () => {
		const { fetch, pending } = heldFetch();
		const search = new RelationSearch(() => 'author', { fetch });

		search.query('3f');
		await vi.advanceTimersByTimeAsync(SEARCH_DELAY);
		pending[0].release(found([{ id: '3f2b1c9a-7d4e-4a11-9c3d-0b1e5c6a7f80', title: '' }, { id: 'a1', title: 'Ada' }]));
		await vi.advanceTimersByTimeAsync(0);
		search.query('');

		expect(search.labels).toEqual({ '3f2b1c9a-7d4e-4a11-9c3d-0b1e5c6a7f80': '3f2b1c9a', a1: 'Ada' });
	});

	it.each([
		['a refusal', async () => new Response(JSON.stringify({ message: 'x' }), { status: 503 })],
		['a body that is not a list', async () => found(undefined as never)],
		[
			'a dropped connection',
			async () => {
				throw new TypeError('fetch failed');
			},
		],
	])('says the search failed on %s, and goes back to the first page', async (_, answer) => {
		const fetch = vi.fn(answer) as unknown as typeof globalThis.fetch;
		const search = new RelationSearch(() => 'author', { fetch });

		search.query('ad');
		await vi.advanceTimersByTimeAsync(SEARCH_DELAY);

		expect(search.failed).toBe(true);
		expect(search.results).toBeNull();
		expect(search.loading).toBe(false);

		search.query('');
		expect(search.failed).toBe(false);
	});

	it('asks nothing after it stops', async () => {
		const { fetch } = heldFetch();
		const search = new RelationSearch(() => 'author', { fetch });

		search.query('ad');
		search.stop();
		await vi.advanceTimersByTimeAsync(SEARCH_DELAY);
		expect(fetch).not.toHaveBeenCalled();
	});
});
