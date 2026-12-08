/**
 * Whole minutes until the next attempt, from a Retry-After value in seconds.
 * Rounded up, so a reader who waits that long is never refused again. Null
 * when no wait was stated, or when it was not a number of seconds.
 */
export function retryAfterMinutes(seconds: string | number | null | undefined): number | null {
	if (seconds === null || seconds === undefined || String(seconds).trim() === '') return null;
	const n = Number(seconds);
	if (!Number.isFinite(n) || n < 0) return null;
	return Math.max(1, Math.ceil(n / 60));
}

/** A count of minutes as a reader says it: "1 minute", "3 minutes". */
export function minutesPhrase(minutes: number): string {
	return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}

/**
 * What the sign-in page says after too many attempts.
 *
 * A known wait is named. An unknown one comes from a lock whose length the
 * refusal did not state. The email link is refused by that same lock, and a
 * reset neither signs the reader in nor lifts it, so a reset is offered only
 * as something to do while waiting, and only where the page offers one.
 */
export function signInRefusal(minutes: number | null, passwordReset: boolean): string {
	if (minutes !== null) {
		return `Too many sign-in attempts. Try again in ${minutesPhrase(minutes)}. Your password is not checked until then.`;
	}
	const locked = 'Sign-in is locked for a while after too many attempts. Your password is not checked until it unlocks.';
	return passwordReset ? `${locked} If you forgot your password, reset it while you wait.` : locked;
}
