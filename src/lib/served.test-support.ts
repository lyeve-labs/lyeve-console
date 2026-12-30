import { vi } from 'vitest';

/**
 * Answers the HEAD request a page sends before it reads its data again after
 * a failed write. `false` is a console whose engine is down. Undo it with
 * `vi.unstubAllGlobals()`.
 */
export function pageServed(served: boolean) {
	vi.stubGlobal('fetch', vi.fn(async () => ({ ok: served, redirected: false })));
}
