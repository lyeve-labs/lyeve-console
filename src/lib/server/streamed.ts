import { isHttpError } from '@sveltejs/kit';
import { ApiError } from '@lyeve-labs/client';
import type { StreamedRead } from '#lib/streamed.svelte.ts';

/**
 * A read a load returns unawaited, so the page paints before it lands. It
 * never rejects: a failed read settles to a null value, and one the engine
 * refused with a 401 says the session ended, which the page turns into one
 * reload of its data.
 */
export function streamRead<T>(read: Promise<T>): Promise<StreamedRead<T>> {
	return read.then(
		(value) => ({ value, ended: false }),
		(err: unknown) => ({ value: null, ended: ended(err) }),
	);
}

function ended(err: unknown): boolean {
	if (err instanceof ApiError) return err.status === 401;
	return isHttpError(err) && err.status === 401;
}
