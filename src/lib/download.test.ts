// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EXPORT_OFFLINE, saveDownload } from './download.ts';
import { SESSION_ENDED } from './session.ts';

const nav = vi.hoisted(() => ({ refreshAll: vi.fn(async () => undefined) }));
vi.mock('$app/navigation', () => nav);

const FAILED = 'Could not export the content types. Try again.';
let saved: { name: string; href: string }[];

beforeEach(() => {
	saved = [];
	vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:file'), revokeObjectURL: vi.fn() }));
	vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
		saved.push({ name: this.download, href: this.href });
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	nav.refreshAll.mockClear();
});

function answer(res: Response | Error) {
	const fetch = vi.fn(async () => {
		if (res instanceof Error) throw res;
		return res;
	});
	vi.stubGlobal('fetch', fetch);
	return fetch;
}

describe('saving a download', () => {
	it('saves the file under the name the route gave it', async () => {
		const fetch = answer(new Response('schemas: []', { headers: { 'content-disposition': 'attachment; filename="lyeve-schemas.yaml"' } }));
		expect(await saveDownload('/admin/schema/export', FAILED)).toBeNull();
		expect(saved).toEqual([{ name: 'lyeve-schemas.yaml', href: 'blob:file' }]);
		expect(fetch).toHaveBeenCalledWith('/admin/schema/export', { headers: { accept: 'application/json' } });
	});

	it("returns the route's own sentence for a refusal and saves nothing", async () => {
		answer(Response.json({ message: 'Only an admin or a super admin can export content types.' }, { status: 403 }));
		expect(await saveDownload('/admin/schema/export', FAILED)).toBe('Only an admin or a super admin can export content types.');
		expect(saved).toEqual([]);
	});

	it("returns the page's sentence for a proxy's error page and an uncaught failure", async () => {
		answer(new Response('<html>Bad Gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } }));
		expect(await saveDownload('/admin/schema/export', FAILED)).toBe(FAILED);
		answer(Response.json({ message: 'Internal Error' }, { status: 500 }));
		expect(await saveDownload('/admin/schema/export', FAILED)).toBe(FAILED);
	});

	it("never draws a gateway's own message on a 5xx, even as JSON", async () => {
		answer(Response.json({ message: 'An invalid response was received from the upstream server' }, { status: 502 }));
		expect(await saveDownload('/admin/schema/export', FAILED)).toBe(FAILED);
		expect(saved).toEqual([]);
	});

	it('saves nothing when the route redirected to a page', async () => {
		const page = new Response('<html>Sign in</html>', { headers: { 'content-type': 'text/html' } });
		Object.defineProperty(page, 'redirected', { value: true });
		answer(page);
		expect(await saveDownload('/admin/schema/export', FAILED)).toBe(FAILED);
		expect(saved).toEqual([]);
	});

	it('reruns the loads for an ended session, and says so to a reader who stays', async () => {
		answer(Response.json({ message: SESSION_ENDED }, { status: 401 }));
		expect(await saveDownload('/admin/schema/export', FAILED)).toBe(SESSION_ENDED);
		expect(nav.refreshAll).toHaveBeenCalledTimes(1);
	});

	it('says the reader is offline when the request never left', async () => {
		answer(new TypeError('Failed to fetch'));
		vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
		expect(await saveDownload('/admin/schema/export', FAILED)).toBe(EXPORT_OFFLINE);
	});

	it("returns the page's sentence when the connection drops while online", async () => {
		answer(new TypeError('Failed to fetch'));
		expect(await saveDownload('/admin/schema/export', FAILED)).toBe(FAILED);
	});
});
