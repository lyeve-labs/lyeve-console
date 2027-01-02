import { describe, expect, it, vi } from 'vitest';
import { GET } from './+server';

const PARENT = '367d5069-0c1d-4a53-9b0e-0d6f3f1f2a10';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

function event(answer: () => Response | Promise<Response>, cookie: string | undefined = `${PARENT}.1798441320000`) {
	const fetch = vi.fn(async (_url: string) => answer());
	const url = new URL('https://console.example.com/login/cross-device/qr');
	return { fetch, ev: { fetch, url, cookies: { get: (name: string) => (name === '__Host-cross_device_login' ? cookie : undefined) } } as never };
}

const png = () => new Response(PNG, { headers: { 'content-type': 'image/png', 'x-session': PARENT } });

describe('the QR code of a waiting sign-in', () => {
	it('passes on the image alone, and no cache keeps it', async () => {
		const { fetch, ev } = event(png);
		const res = await GET(ev);
		expect(fetch).toHaveBeenCalledWith(`/api/admin/auth/webauthn/cross-device/${PARENT}/qr`);
		expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
		expect(Object.fromEntries(res.headers)).toEqual({ 'content-type': 'image/png', 'cache-control': 'no-store' });
	});

	it.each([
		['this browser started no sign-in', ''],
		['the cookie holds no session id', '../users.1798441320000'],
	])('answers 404 and asks the engine nothing when %s', async (_case, cookie) => {
		const { fetch, ev } = event(png, cookie);
		await expect(GET(ev)).rejects.toMatchObject({ status: 404 });
		expect(fetch).not.toHaveBeenCalled();
	});

	it.each([
		['the code expired', () => new Response('{}', { status: 404 }), 404],
		['the engine fails', () => new Response('driver text', { status: 500 }), 503],
		['the engine does not answer', () => Promise.reject(new TypeError('fetch failed')), 503],
		['the answer is not an image', () => new Response('<p>proxy</p>', { headers: { 'content-type': 'text/html' } }), 503],
	])('answers a failure when %s', async (_case, answer, status) => {
		await expect(GET(event(answer).ev)).rejects.toMatchObject({ status });
	});
});
