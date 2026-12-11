import { fail, redirect } from '@sveltejs/kit';
import type { Actions } from './$types';
import { ApiError, createClient } from '@lyeve-labs/client';
import { authedHeaders } from '#lib/server/authz.ts';
import { clearCsrfCookie, clearRefreshCookie, clearSessionCookie, refreshToken, sessionToken } from '#lib/server/session-cookie.ts';
import { isOutage } from '#lib/api/gate.ts';
import { outageFor } from '#lib/outage.ts';

export const actions: Actions = {
	default: async ({ cookies, fetch, url }) => {
		const token = sessionToken({ cookies, url });
		if (token) {
			// The engine revokes the session so a stolen token stops working. The
			// refresh token goes along, so the engine revokes its family too and
			// nobody can trade it for a new session.
			const headers = authedHeaders({ cookies, url });
			const client = createClient((url, init) =>
				fetch(url, {
					...init,
					headers: { ...init?.headers, ...headers },
				})
			);
			const refresh = refreshToken({ cookies, url });
			try {
				await client.post('/api/admin/auth/logout', refresh ? { refresh_token: refresh } : {});
			} catch (err) {
				// A 401 means the tokens no longer work, so the session is over.
				// Any other failure leaves them working, and the cookies stay: they
				// are the only copy this browser has of what the engine needs to
				// revoke, so the retry can send them again.
				if (!(err instanceof ApiError && err.status === 401)) {
					return fail(err instanceof ApiError ? err.status : 503, {
						error: isOutage(err) ? outageFor('you are still signed in') : 'Could not sign you out. Try again.',
					});
				}
			}
		}
		clearSessionCookie({ cookies, url });
		clearRefreshCookie({ cookies, url });
		clearCsrfCookie({ cookies, url });
		redirect(302, '/login');
	},
};
