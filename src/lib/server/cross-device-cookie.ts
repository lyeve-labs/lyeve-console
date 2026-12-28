/**
 * The cookie that ties a browser to the passkey sign-in it started for
 * another device.
 *
 * Whoever holds the id in it collects the session once the other device
 * approves, so it is httpOnly and no page data carries it. The expiry travels
 * beside it because the engine's status answer does not repeat it.
 *
 * A planted cookie is as dangerous as a read one. With an attacker's id in it,
 * this console's own sign-in page shows the attacker's code, and the approval
 * signs the attacker in. A signature would not stop that, because the attacker
 * can plant a value this console wrote for them. So the name follows the
 * scheme as the session cookie's does. Over HTTPS the `__Host-` prefix makes
 * the browser refuse the cookie from any other host and from a plain HTTP
 * response, and it requires the path to be /. Over plain HTTP a browser
 * discards a prefixed cookie, so the plain name is used for the sign-in pages.
 */
import { isSessionId } from '#lib/cross-device.ts';
import { isSecure, type SessionEvent, type SessionRead } from '#lib/server/session-cookie.ts';

export const CROSS_DEVICE_COOKIE = '__Host-cross_device_login';
export const CROSS_DEVICE_COOKIE_INSECURE = 'cross_device_login';

/** How long the cookie outlives the code, so the page can still say that the code expired. */
const GRACE_MS = 60_000;

export interface PendingCrossDevice {
	parentId: string;
	expiresAt: string;
}

function cookieName(event: SessionRead): string {
	return isSecure(event) ? CROSS_DEVICE_COOKIE : CROSS_DEVICE_COOKIE_INSECURE;
}

function attrs(event: SessionRead) {
	const secure = isSecure(event);
	return { path: secure ? '/' : '/login', httpOnly: true, secure, sameSite: 'strict' } as const;
}

export function setCrossDeviceCookie(event: SessionEvent, { parentId, expiresAt }: PendingCrossDevice): void {
	const until = Date.parse(expiresAt);
	event.cookies.set(cookieName(event), `${parentId}.${until}`, {
		...attrs(event),
		expires: new Date(until + GRACE_MS),
	});
}

/**
 * The sign-in this browser is waiting on, or null. Only the name this
 * request's scheme writes is read, so over HTTPS the plain name counts as
 * none. A value that is not a session id and a time is none too, which says
 * nothing about who wrote it: the prefix is what keeps other hosts out.
 */
export function pendingCrossDevice(event: SessionRead): PendingCrossDevice | null {
	const [parentId, until] = (event.cookies.get(cookieName(event)) ?? '').split('.');
	const at = new Date(Number(until));
	if (!isSessionId(parentId) || Number.isNaN(at.getTime())) return null;
	return { parentId, expiresAt: at.toISOString() };
}

export function clearCrossDeviceCookie(event: SessionEvent): void {
	event.cookies.delete(cookieName(event), attrs(event));
}
