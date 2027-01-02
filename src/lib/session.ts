import type { ActionResult } from '$app/forms';

/** What the console says wherever a session has ended and the reader signs in again here. */
export const SESSION_ENDED = 'Your session ended. Sign in again.';

/**
 * What a page says when a request it sent to the engine is refused for the
 * session after a renewal. Signing in from another tab keeps the work on this
 * one, which a sign-in here would throw away.
 */
export const SIGN_IN_AGAIN = 'Your session ended. Sign in again in another tab, then try again here.';

/**
 * What a page says when it was opened for one tenant and an account of another
 * has signed in since. The sign-in page sends a signed-in reader on to the
 * console, so the way back starts with a sign-out.
 */
export const OTHER_TENANT =
	'An account of another tenant is signed in now. Nothing was changed. Sign out in another tab and sign in with the account you used here, then try again.';

/**
 * The sign-in page for a post refused because its session ended, or null for
 * any other answer. The console answers such a post with a redirect there when
 * it could not renew the session, and with a 401 when the engine had ended it.
 * A submit handler that reads the result itself asks here first, or the reader
 * is told nothing, or told that the write may have landed. Every action checks
 * the session before it writes, so nothing did.
 */
export function signInPage(result: ActionResult): string | null {
	if (result.type === 'redirect') return /^\/login(\?|$)/.test(result.location) ? result.location : null;
	if (result.type !== 'error' || (result.status ?? result.error?.status) !== 401) return null;
	return `/login?ended=1&next=${encodeURIComponent(location.pathname)}`;
}
