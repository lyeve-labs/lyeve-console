/**
 * The cookie that ties a browser to the passkey sign-in it started for
 * another device.
 *
 * Whoever holds the id in it collects the session once the other device
 * approves, so it is httpOnly and no page data carries it. It reaches the
 * sign-in pages alone. The expiry travels beside it because the engine's
 * status answer does not repeat it.
 */
import { isSessionId } from '#lib/cross-device.ts';
import type { SessionEvent, SessionRead } from '#lib/server/session-cookie.ts';

export const CROSS_DEVICE_COOKIE = 'cross_device_login';

/** How long the cookie outlives the code, so the page can still say that the code expired. */
const GRACE_MS = 60_000;

export interface PendingCrossDevice {
	parentId: string;
	expiresAt: string;
}

function attrs(event: SessionRead) {
	return { path: '/login', httpOnly: true, secure: event.url?.protocol !== 'http:', sameSite: 'strict' } as const;
}

export function setCrossDeviceCookie(event: SessionEvent, { parentId, expiresAt }: PendingCrossDevice): void {
	const until = Date.parse(expiresAt);
	event.cookies.set(CROSS_DEVICE_COOKIE, `${parentId}.${until}`, {
		...attrs(event),
		expires: new Date(until + GRACE_MS),
	});
}

/** The sign-in this browser is waiting on, or null. A value this console did not write reads as none. */
export function pendingCrossDevice(event: SessionRead): PendingCrossDevice | null {
	const [parentId, until] = (event.cookies.get(CROSS_DEVICE_COOKIE) ?? '').split('.');
	const at = new Date(Number(until));
	if (!isSessionId(parentId) || Number.isNaN(at.getTime())) return null;
	return { parentId, expiresAt: at.toISOString() };
}

export function clearCrossDeviceCookie(event: SessionEvent): void {
	event.cookies.delete(CROSS_DEVICE_COOKIE, attrs(event));
}
