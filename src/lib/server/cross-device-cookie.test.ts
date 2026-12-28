import { describe, expect, it, vi } from 'vitest';
import { clearCrossDeviceCookie, pendingCrossDevice, setCrossDeviceCookie } from './cross-device-cookie';

// The names are written out, so a change to either constant fails here.
const PREFIXED = '__Host-cross_device_login';
const PLAIN = 'cross_device_login';
const PENDING = { parentId: '367d5069-0c1d-4a53-9b0e-0d6f3f1f2a10', expiresAt: '2026-12-28T07:02:00.000Z' };
const VALUE = `${PENDING.parentId}.${Date.parse(PENDING.expiresAt)}`;

function event(origin: string, jar: Record<string, string> = {}) {
	return {
		url: new URL('/login', origin),
		cookies: { get: (name: string) => jar[name], set: vi.fn(), delete: vi.fn() },
	};
}
const HTTPS = 'https://console.example.com';
const HTTP = 'http://localhost:5173';

describe('the cookie of a waiting cross-device sign-in', () => {
	it.each([
		['HTTPS', HTTPS, PREFIXED, { path: '/', httpOnly: true, secure: true, sameSite: 'strict' }],
		['plain HTTP', HTTP, PLAIN, { path: '/login', httpOnly: true, secure: false, sameSite: 'strict' }],
	])('is written and cleared under the name for %s', (_scheme, origin, name, attrs) => {
		const ev = event(origin);
		setCrossDeviceCookie(ev as never, PENDING);
		clearCrossDeviceCookie(ev as never);
		expect(ev.cookies.set).toHaveBeenCalledExactlyOnceWith(name, VALUE, {
			...attrs,
			expires: new Date('2026-12-28T07:03:00.000Z'),
		});
		expect(ev.cookies.delete).toHaveBeenCalledExactlyOnceWith(name, attrs);
	});

	it.each([
		['HTTPS', HTTPS, PREFIXED, PLAIN],
		['plain HTTP', HTTP, PLAIN, PREFIXED],
	])('is read over %s under that name alone', (_scheme, origin, name, other) => {
		expect(pendingCrossDevice(event(origin, { [name]: VALUE }) as never)).toEqual(PENDING);
		expect(pendingCrossDevice(event(origin, { [other]: VALUE }) as never)).toBeNull();
	});

	it.each(['', 'x', PENDING.parentId, `../users.${Date.parse(PENDING.expiresAt)}`])('reads %j as none', (value) => {
		expect(pendingCrossDevice(event(HTTPS, { [PREFIXED]: value }) as never)).toBeNull();
	});
});
