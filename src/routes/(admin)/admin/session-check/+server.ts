import type { RequestHandler } from './$types';
import { loadUser } from '#lib/server/authz.ts';

/**
 * Whether the engine answers and the session stands. It makes the read every
 * page of the console starts with, so it answers 503 while the engine is down
 * and sends an ended session to the sign-in page. `reloadIfServed` asks it
 * before a page reads its data again.
 */
export const HEAD: RequestHandler = async (event) => {
	await loadUser(event);
	return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
};
