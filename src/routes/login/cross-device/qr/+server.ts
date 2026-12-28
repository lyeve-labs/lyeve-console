import { error } from '@sveltejs/kit';
import { crossDeviceQrPath } from '#lib/api/cross-device.ts';
import { pendingCrossDevice } from '#lib/server/cross-device-cookie.ts';
import type { RequestHandler } from './$types';

/**
 * The QR code of the sign-in this browser is waiting on. The engine draws it
 * at an address that holds the id which collects the session, so this route
 * takes the id from the cookie and passes on the image alone.
 */
export const GET: RequestHandler = async (event) => {
	const pending = pendingCrossDevice(event);
	if (!pending) error(404, 'Not found');
	let res: Response;
	try {
		res = await event.fetch(crossDeviceQrPath(pending.parentId));
	} catch {
		error(503, 'Could not load the QR code.');
	}
	if (res.status === 404) error(404, 'Not found');
	if (!res.ok || res.headers.get('content-type') !== 'image/png') error(503, 'Could not load the QR code.');
	return new Response(res.body, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' } });
};
