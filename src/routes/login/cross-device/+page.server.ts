import { fail } from '@sveltejs/kit';
import { ApiError, createClient } from '@lyeve-labs/client';
import {
	beginCrossDeviceApproval,
	crossDeviceDetails,
	finishCrossDeviceApproval,
	type CrossDeviceDetails,
} from '#lib/api/cross-device.ts';
import { isOutage } from '#lib/api/gate.ts';
import { isSessionId } from '#lib/cross-device.ts';
import { BUSY, couldNotLoad, outageFor } from '#lib/outage.ts';
import { checkRateLimit } from '#lib/server/rate-limit.ts';
import type { Actions, PageServerLoad } from './$types';

/** What the page shows before anything is approved. */
type View =
	| { state: 'ready'; session: string; details: CrossDeviceDetails }
	| { state: 'expired' }
	| { state: 'failed'; session: string; error: string };

function failureText(e: unknown, unavailable: string, failed: string): string {
	if (e instanceof ApiError && e.status === 429) return BUSY.body;
	return isOutage(e) ? outageFor(unavailable) : failed;
}

// Opening the address only shows who is asking. A code can be scanned from a
// page the person did not start, so the passkey waits for a click made after
// they have read the site it signs in to.
export const load: PageServerLoad = async ({ url, fetch }): Promise<{ view: View }> => {
	const session = url.searchParams.get('session');
	if (!isSessionId(session)) return { view: { state: 'expired' } };
	try {
		const details = await crossDeviceDetails(createClient(fetch), session);
		return { view: { state: 'ready', session, details } };
	} catch (e) {
		if (e instanceof ApiError && e.status === 404) return { view: { state: 'expired' } };
		return {
			view: {
				state: 'failed',
				session,
				error: failureText(e, 'this sign-in request did not load', couldNotLoad('this sign-in request')),
			},
		};
	}
};

/** The assertion the browser posted, or null when it is not a JSON object. */
function assertionOf(form: FormData): object | null {
	try {
		const value: unknown = JSON.parse(String(form.get('assertion') ?? ''));
		return typeof value === 'object' && value !== null ? value : null;
	} catch {
		return null;
	}
}

const NOT_APPROVED = 'Could not approve this sign-in. Try again.';

export const actions: Actions = {
	/** Asks the engine for a challenge, which the browser's passkey signs. */
	begin: async (event) => {
		if (!checkRateLimit(event.getClientAddress()).allowed) return fail(429, { error: BUSY.body });
		const session = event.url.searchParams.get('session');
		if (!isSessionId(session)) return fail(404, { outcome: 'expired' as const });
		try {
			return { login: await beginCrossDeviceApproval(createClient(event.fetch), session) };
		} catch (e) {
			if (e instanceof ApiError && e.status === 404) return fail(404, { outcome: 'expired' as const });
			const error = failureText(e, 'this sign-in was not approved', NOT_APPROVED);
			return fail(e instanceof ApiError ? e.status : 503, { error });
		}
	},

	/** Sends the signed challenge, which signs the other device in. */
	finish: async (event) => {
		if (!checkRateLimit(event.getClientAddress()).allowed) return fail(429, { error: BUSY.body });
		const session = event.url.searchParams.get('session');
		const form = await event.request.formData();
		const login = String(form.get('login') ?? '');
		const assertion = assertionOf(form);
		if (!isSessionId(session)) return fail(404, { outcome: 'expired' as const });
		if (!isSessionId(login) || !assertion) return fail(400, { error: NOT_APPROVED });
		try {
			await finishCrossDeviceApproval(createClient(event.fetch), session, login, assertion);
		} catch (e) {
			const status = e instanceof ApiError ? e.status : 503;
			if (status === 401) return fail(401, { outcome: 'refused' as const });
			// 409 is a code another passkey used up first.
			if (status === 404 || status === 409) return fail(status, { outcome: 'expired' as const });
			// The approval can land before the connection drops.
			if (isOutage(e)) return fail(status, { error: 'Check whether the other device is signed in, then try again.' });
			return fail(status, { error: status === 429 ? BUSY.body : NOT_APPROVED });
		}
		return { outcome: 'approved' as const };
	},
};
