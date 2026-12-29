import { redirect, fail } from '@sveltejs/kit';
import { authedClient, sessionUser } from '#lib/server/authz.ts';
import type { PageServerLoad, Actions } from './$types';
import { createClient, ApiError } from '@lyeve-labs/client';
import { mfaVerify, isMFAChallenge, type LoginResponse } from '@lyeve-labs/client-rest';
import { checkRateLimit } from '#lib/server/rate-limit.ts';
import { clientAddressOf } from '#lib/server/engine.ts';
import { secondFactorFailure } from '#lib/server/second-factor.ts';
import { clearSessionCookie, setRefreshCookie, setSessionCookie, sessionToken } from '#lib/server/session-cookie.ts';
import { adminReturnPath } from '#lib/server/local-path.ts';
import { LANDING } from '#lib/landing.ts';
import { challengeFrom } from '#lib/captcha.ts';
import { organizationFromUrl } from '#lib/organization.ts';
import { askedOrganization, asksOrganization } from '#lib/server/sign-in-organization.ts';
import { BUSY, outageFor } from '#lib/outage.ts';
import { retryAfterMinutes } from '#lib/sign-in-refusal.ts';
import { isOutage } from '#lib/api/gate.ts';
import {
	CROSS_DEVICE_START,
	crossDeviceStatus,
	opensApprovalPage,
	startCrossDevice,
	type CrossDeviceStatus,
} from '#lib/api/cross-device.ts';
import { clearCrossDeviceCookie, pendingCrossDevice, setCrossDeviceCookie } from '#lib/server/cross-device-cookie.ts';
import { CROSS_DEVICE_DEPENDENCY, CROSS_DEVICE_FIELD, type CrossDeviceWait } from '#lib/cross-device.ts';

const SIGN_IN_UNAVAILABLE = outageFor('you cannot sign in yet');

/**
 * The page a sign-in returns to: the `next` query when it is an admin page,
 * and the dashboard otherwise.
 */
function returnTo(url: URL | undefined): string {
	return adminReturnPath(url?.searchParams.get('next'), LANDING);
}

/**
 * Enabled provider names from one of the public sign-in routes.
 *
 * Both routes answer a bare array of objects carrying a name and nothing else,
 * because the login page is unauthenticated and a provider list is the most it
 * may learn. Anything other than a 200 is treated as "no providers": the
 * engine may refuse, and a login form that failed because a provider route
 * refused would lock out the password path as well.
 */
async function providerNames(
	fetch: typeof globalThis.fetch,
	url: string
): Promise<string[]> {
	try {
		const res = await fetch(url);
		if (!res.ok) return [];
		const data = (await res.json()) as { name?: string }[] | null;
		return (data ?? []).map((p) => p.name).filter((n): n is string => !!n);
	} catch {
		// The engine may not be up yet. The password form still has to render.
		return [];
	}
}

/**
 * Whether a plugin's public sign-in route is mounted, for an engine that keeps
 * no list of them. The recovery routes take POST only, so a GET answers 405
 * while the plugin runs and 404 when it does not, and asks the plugin for
 * nothing. Only a definite 404 hides the link: any other answer, or none,
 * leaves it, because the form reports a refusal anyway.
 */
async function routeMounted(fetch: typeof globalThis.fetch, url: string): Promise<boolean> {
	try {
		return (await fetch(url)).status !== 404;
	} catch {
		return true;
	}
}

/**
 * The public sign-in routes the engine's plugins mounted, as `METHOD path`, or
 * null when this engine keeps no such list. The engine counts every refused
 * request as a failed one, so asking each route with a request it refuses made
 * each visit to this page read as failures on the dashboard.
 */
async function signInRoutes(fetch: typeof globalThis.fetch): Promise<Set<string> | null> {
	try {
		const res = await fetch('/api/admin/auth/sign-in-routes');
		if (!res.ok) return null;
		const body = (await res.json()) as { routes?: { method?: string; path?: string }[] } | null;
		if (!Array.isArray(body?.routes)) return null;
		return new Set(body.routes.map((r) => `${r.method} ${r.path}`));
	} catch {
		return null;
	}
}

/** The sentence for a cross-device call that failed for a reason other than the sign-in itself. */
function crossDeviceFailure(e: unknown, unavailable: string, failed: string): string {
	if (e instanceof ApiError && e.status === 429) return BUSY.body;
	return isOutage(e) ? outageFor(unavailable) : failed;
}

/**
 * Where the sign-in this browser started for another device stands, or null
 * when it started none. An approved one opens the session here and leaves the
 * page. The cookie outlives a status that could not be read, because the
 * sign-in may still be waiting.
 */
async function crossDeviceWait(event: Parameters<PageServerLoad>[0]): Promise<CrossDeviceWait | null> {
	const pending = pendingCrossDevice(event);
	if (!pending) return null;
	let answer: CrossDeviceStatus;
	try {
		answer = await crossDeviceStatus(createClient(event.fetch), pending.parentId);
	} catch (e) {
		const status = e instanceof ApiError ? e.status : 0;
		if (status === 401 || status === 404) {
			clearCrossDeviceCookie(event);
			return { state: status === 401 ? 'refused' : 'expired' };
		}
		return {
			state: 'failed',
			error: crossDeviceFailure(e, 'this sign-in was not checked', 'Could not check this sign-in.'),
		};
	}
	if (answer.status === 'pending') return { state: 'pending', expiresAt: pending.expiresAt };
	clearCrossDeviceCookie(event);
	if (answer.status !== 'completed' || !answer.token) return { state: 'expired' };
	setSessionCookie(event, answer.token);
	setRefreshCookie(event, undefined);
	redirect(302, returnTo(event.url));
}

export const load: PageServerLoad = async (event) => {
	const { fetch, cookies } = event;

	// Already logged in, or only holding a cookie that says so? A session the
	// engine has revoked or expired still looks like one from here, and sending
	// its holder to /admin means bouncing straight back, forever. Ask the engine
	// before trusting it, and drop what it rejects so the form renders. An
	// engine that cannot answer has rejected nothing, so the cookie stays and
	// the reader sees the outage page.
	const token = sessionToken(event);
	if (token) {
		const user = await sessionUser(authedClient(event));
		if (user) {
			redirect(302, returnTo(event.url));
		}
		clearSessionCookie(event);
	}

	event.depends(CROSS_DEVICE_DEPENDENCY);
	const crossDevice = await crossDeviceWait(event);
	const organization = asksOrganization();
	if (crossDevice) {
		// The wait takes the place of the form and is read every two seconds,
		// so the ways in that the form lists are not asked for.
		return {
			oauthProviders: [],
			samlProviders: [],
			passwordReset: false,
			magicLink: false,
			ended: false,
			organization,
			carried: '',
			crossDevice,
			crossDeviceOffered: false,
		};
	}

	// Sign-in buttons come from the plugins' own public routes. Either may
	// refuse, so a non-ok response means no button and never an error on the
	// form: somebody with a password must still be able to get in when SSO is
	// unavailable.
	// A route the engine's list leaves out is not asked at all.
	const mounted = await signInRoutes(fetch);
	const providers = (url: string) => (!mounted || mounted.has(`GET ${url}`) ? providerNames(fetch, url) : []);
	const recovery = (url: string) => (mounted ? mounted.has(`POST ${url}`) : routeMounted(fetch, url));
	const [oauthProviders, samlProviders, passwordReset, magicLink] = await Promise.all([
		providers('/api/admin/auth/oauth-providers'),
		providers('/api/admin/auth/saml-providers'),
		recovery('/api/admin/auth/password-reset/request'),
		recovery('/api/admin/auth/magic-link/request'),
	]);

	// A link that names the organization fills the field in, and the reader can
	// change or clear it. A console that does not ask for one carries none on.
	return {
		oauthProviders,
		samlProviders,
		passwordReset,
		magicLink,
		ended: event.url?.searchParams.has('ended') === true,
		organization,
		carried: organization ? organizationFromUrl(event.url) : '',
		crossDevice,
		// The engine picks the tenant of a cross-device sign-in from the host
		// alone, so a console that asks for an organization cannot name one for
		// it and does not offer it.
		crossDeviceOffered: !organization && mounted?.has(`POST ${CROSS_DEVICE_START}`) === true,
	};
};

/**
 * The engine answers a locked account exactly as a wrong password, so a
 * lockout cannot confirm that an address exists. The one sentence covers both
 * and says that sign-in pauses, with or without a security check after it.
 */
const WRONG_CREDENTIALS = 'Incorrect email or password. After several failed attempts, sign-in pauses for a while.';

/** Starts a sign-in that a passkey on another device approves. */
async function startCrossDeviceSignIn(event: Parameters<Actions[string]>[0]) {
	if (asksOrganization()) return fail(400, { error: 'You cannot sign in with another device here. Use your email and password.' });
	try {
		const started = await startCrossDevice(createClient(event.fetch));
		if (!opensApprovalPage(started)) {
			return fail(400, { error: 'Signing in with another device needs a newer version of the MFA plugin.' });
		}
		setCrossDeviceCookie(event, { parentId: started.session_id, expiresAt: started.expires_at });
	} catch (e) {
		const error = crossDeviceFailure(
			e,
			'you cannot sign in with another device yet',
			'Could not start the sign-in on another device. Try again.'
		);
		return fail(e instanceof ApiError ? e.status : 503, { error });
	}
}

export const actions: Actions = {
	default: async (event) => {
		const { request, fetch } = event;
		const form = await request.formData();

		// SvelteKit allows no named action beside a default one, and a named one
		// would drop the page's `next` from the address, so a field names the step.
		const crossDevice = form.get(CROSS_DEVICE_FIELD);
		if (crossDevice === 'stop') {
			clearCrossDeviceCookie(event);
			return;
		}

		// What was typed goes back with every refusal, so nobody types it twice.
		const email = String(form.get('email') ?? '');
		const typed = String(form.get('tenant') ?? '').trim();

		// Rate limit login attempts per IP to deter credential stuffing.
		const ip = clientAddressOf(event);
		const limit = checkRateLimit(ip);
		if (!limit.allowed) {
			return fail(429, { retryAfterMinutes: retryAfterMinutes(limit.retryAfterSec), email, tenant: typed });
		}

		if (crossDevice === 'start') return startCrossDeviceSignIn(event);

		// A refusal for too many attempts states its wait in Retry-After, and
		// the client's error keeps only the body, so the header is kept here.
		const answer: { retryAfter: string | null } = { retryAfter: null };
		const engineFetch: typeof fetch = async (input, init) => {
			const res = await fetch(input, init);
			answer.retryAfter = res.headers.get('retry-after');
			return res;
		};

		const challengeToken = form.get('challenge_token') as string | null;

		// A challenge token means the password was already accepted, so only the code is checked.
		if (challengeToken) {
			const code = form.get('code') as string;
			if (!code) return { error: 'Enter the verification code.', mfa_required: true, challenge_token: challengeToken };
			try {
				const res: { token: string; refresh_token?: string } = await mfaVerify(challengeToken, code, createClient(engineFetch));
				setSessionCookie(event, res.token);
				setRefreshCookie(event, res.refresh_token);
			} catch (e) {
				const failed = secondFactorFailure(e, undefined, answer.retryAfter);
				if (failed.restart) return fail(failed.status, { error: failed.error });
				return fail(failed.status, { error: failed.error, mfa_required: true, challenge_token: challengeToken });
			}
			redirect(302, returnTo(event.url));
		}

		const password = form.get('password') as string;

		if (!email || !password) {
			return { error: 'Enter your email and password.', email, tenant: typed };
		}
		// Only the shape is checked. Whether the organization exists is never
		// asked, and a wrong one is refused by the engine exactly as a wrong
		// password is.
		const organization = askedOrganization(form);
		if (!organization.ok) return fail(400, { error: organization.error, email, tenant: typed });

		// The captcha plugin reads the token from the login body itself, so it
		// travels beside the credentials rather than in a header. Absent until
		// the engine has asked for a challenge.
		const captchaToken = String(form.get('captcha_token') ?? '').trim();
		const body: Record<string, string> = { email, password };
		if (captchaToken) body.captcha_token = captchaToken;
		if (organization.value) body.tenant = organization.value;

		const client = createClient(engineFetch);
		try {
			const res = await client.post<LoginResponse & { refresh_token?: string }>('/api/admin/auth/login', body);
			if (isMFAChallenge(res)) {
				// Return challenge token to trigger TOTP step in the UI.
				return { mfa_required: true, challenge_token: res.challenge_token };
			}
			setSessionCookie(event, res.token);
			setRefreshCookie(event, res.refresh_token);
		} catch (e) {
			// Only a rejected credential should read as a rejected credential.
			// The engine rate-limits this endpoint at 5 attempts, and reporting
			// that as a bad password sends people to reset a password that was
			// never wrong. A 5xx reported the same way hides an outage, and so
			// does an engine that never answered.
			if (e instanceof ApiError) {
				// After repeated failures the engine asks for a challenge. A 400
				// carrying it means the token was missing or refused. A 401
				// carrying it means the password was wrong and the next attempt
				// has to pass the check as well. Either way the form has to show
				// the widget, or the user stays locked out for the whole window.
				const captcha = challengeFrom(e.body);
				if (captcha) {
					return fail(e.status === 401 ? 401 : 400, {
						error:
							e.status === 401
								? `${WRONG_CREDENTIALS} Complete the security check to try again.`
								: 'Complete the security check to sign in.',
						captcha,
						email,
						tenant: typed,
					});
				}
				// The page names the wait, or says the lock has no stated end
				// when the refusal sent none, as the device lock does.
				if (e.status === 429) {
					return fail(429, { retryAfterMinutes: retryAfterMinutes(answer.retryAfter), email, tenant: typed });
				}
				if (e.status >= 500) {
					return fail(e.status, { error: SIGN_IN_UNAVAILABLE, email, tenant: typed });
				}
			} else {
				return fail(503, { error: SIGN_IN_UNAVAILABLE, email, tenant: typed });
			}
			return { error: WRONG_CREDENTIALS, email, tenant: typed };
		}

		redirect(302, returnTo(event.url));
	},
};

