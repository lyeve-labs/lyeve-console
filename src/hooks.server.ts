import { hostname } from 'node:os';
import { building, dev } from '$app/env';
import { redirect } from '@sveltejs/kit';
import type { Handle, HandleFetch, ServerInit } from '@sveltejs/kit/hooks';
import { addressHeaderProblem, cleanupRateLimitStore, WINDOW_MS } from '#lib/server/rate-limit.ts';
import { setupGateRedirect } from '#lib/server/setup-gate.ts';
import { limitBody } from '#lib/server/body-limit.ts';
import {
	callerOf,
	contentApiAddressProblem,
	engineBaseFor,
	signEngineRequest
} from '#lib/server/engine.ts';
import { relayEngineCookies } from '#lib/server/engine-cookies.ts';
import { ensureCsrfCookie, sessionToken } from '#lib/server/session-cookie.ts';
import { refreshSession } from '#lib/server/session-refresh.ts';
import { fillThemeBoot } from '#lib/theme-boot.ts';
import { CAPTCHA_ROUTE, withCaptchaSources } from '#lib/captcha.ts';

// A production server that cannot reach the Content API refuses to start.
// The fallback address is this console's own port in the official image, so
// running on it would answer every /api/v1 call from this application and
// report the result as the engine's. One behind a proxy that hides the
// browser's address refuses too, because the sign-in limit would then lock
// out every visitor at once. A failed start names the variable.
export const init: ServerInit = () => {
	if (dev || building) return;
	const problem = contentApiAddressProblem(process.env, hostname()) ?? addressHeaderProblem(process.env);
	if (problem) throw new Error(problem);
};

// Expired rate-limit buckets are pruned on a timer, or the in-memory map
// grows with every client address, spoofed ones included.
setInterval(cleanupRateLimitStore, WINDOW_MS).unref();

// The Content-Security-Policy is configured in vite.config.ts (csp), not
// with the headers below, so SvelteKit can attach nonces to its own inline
// hydration scripts. Setting script-src here would break it. On the sign-in
// page the hook appends the captcha providers' origins, after the nonce.
export const handle: Handle = async ({ event, resolve }) => {
	// Every page goes to the setup screen until the engine has an account:
	// while it is unreachable, in setup mode, or waiting for its first admin.
	// A request with a session passes an unreachable engine, so the page's own
	// session check shows the outage page instead.
	// This is the only setup check. A data request carries the page's own
	// path here, so client-side navigation is gated the same way.
	const signedIn = sessionToken(event) !== undefined;
	const target = await setupGateRedirect(event.url, event.fetch, Date.now(), signedIn);
	if (target) {
		redirect(303, target);
	}
	await refreshSession(event);
	// Read again after the renewal, so a page a refresh token signed in for is
	// kept out of every cache too.
	const sessionHeld = sessionToken(event) !== undefined;
	// After the renewal, so a CSRF cookie the engine answered with it is kept.
	ensureCsrfCookie(event);
	// Before resolve, because SvelteKit runs a form action ahead of every
	// load, so no session check in a layout comes first.
	const refused = await limitBody(event);

	return withSecurityHeaders(
		refused ?? (await resolve(event, { transformPageChunk: fillThemeBoot })),
		event.route.id === FRAMED_ROUTE,
		sessionHeld,
		event.route.id === CAPTCHA_ROUTE
	);
};

/**
 * The one route whose framing header is its own: the email template preview,
 * which the templates page frames. Any other route that sets the header, such
 * as one passing an engine response through, still answers DENY.
 */
const FRAMED_ROUTE = '/(admin)/admin/settings/email/templates/preview/[key]';

function setSecurityHeaders(headers: Headers, framed: boolean, signedIn: boolean, captcha: boolean): void {
	const policy = headers.get('Content-Security-Policy');
	if (captcha && policy) headers.set('Content-Security-Policy', withCaptchaSources(policy));
	// A signed-in answer can carry a one-time secret, such as a new API key,
	// or a record. No cache keeps it, and the browser does not restore it from
	// its back and forward cache once the reader has signed out. Hashed assets
	// are served before this hook runs, so they stay cached.
	if (signedIn) headers.set('Cache-Control', 'private, no-store');
	if (!(framed && headers.has('X-Frame-Options'))) headers.set('X-Frame-Options', 'DENY');
	headers.set('X-Content-Type-Options', 'nosniff');
	headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
	headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
	headers.set('Cross-Origin-Opener-Policy', 'same-origin');
	// Nothing here is for an index: every screen is behind a session and the
	// login is not a page worth finding. robots.txt says the same to the
	// crawlers that ask first.
	headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
	// HSTS: force HTTPS in production. Gated. $app/env dev is
	// true during local dev (http://localhost) where the header is harmful.
	if (!dev) {
		headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
	}
}

/**
 * The response with its security headers, or a copy that carries them. A
 * response passed through from fetch, or built by Response.redirect, has
 * immutable headers, and the first set throws before any header is written.
 */
function withSecurityHeaders(response: Response, framed: boolean, signedIn: boolean, captcha: boolean): Response {
	try {
		setSecurityHeaders(response.headers, framed, signedIn, captcha);
		return response;
	} catch {
		const copy = new Response(response.body, response);
		setSecurityHeaders(copy.headers, framed, signedIn, captcha);
		return copy;
	}
}

// The calls that say which device a person is on: a password sign-in, and the
// trust that a later sign-in is compared with. The engine fingerprints the API
// token call too. It stays out, because that form stands for an external app
// and shows the engine's refusals, which come in the caller's language.
const FINGERPRINTED = new Set(['/api/admin/auth/login', '/api/admin/devices/trust']);

// What the fingerprint reads beside the user agent. Only the calls above carry
// them: the engine serves content in the language of Accept-Language, so on an
// entry's read it would put a translation in the editor, and a save would store
// it over the source. Accept is left out, because it says what one request
// wants. A browser sends another for a page, a form and a script's fetch, and
// would read as several devices.
const FINGERPRINT_HEADERS = [
	'accept-language',
	'accept-encoding',
	'sec-ch-ua',
	'sec-ch-ua-platform',
	'sec-ch-ua-mobile'
];

// Rewrite server-side relative /api/* requests to the engine, at the address
// engineBaseFor names, with or without CORE_INTERNAL_URL.
//
// Without this hook, SvelteKit's event.fetch resolves relative URLs inside
// its own router, and the request runs this app's handle again with the
// browser's cookies. A session renewal made that way waits on itself.
//
// Every call bound for the engine is signed for the browser behind event, so
// the engine counts that browser rather than this server. Only a relative call,
// which resolves against this app's own origin, is the engine's: an absolute
// URL elsewhere that happens to start with /api/ gets neither the rewrite nor
// the browser's address.
export const handleFetch: HandleFetch = async ({ request, fetch, event }) => {
	const parsed = new URL(request.url);
	if (parsed.origin !== event.url.origin || !parsed.pathname.startsWith('/api/')) {
		return fetch(request);
	}
	const target = new URL(parsed.pathname + parsed.search, engineBaseFor(parsed.pathname));
	const outbound = new Request(target, request);
	signEngineRequest(outbound.headers, outbound.method, target, callerOf(event));
	// The engine reads the browser from User-Agent: a sign-in's device and
	// risk score, a trusted device's name, the audit trail. Sent from here,
	// it would read this server's runtime for every person.
	const described = FINGERPRINTED.has(parsed.pathname) ? ['user-agent', ...FINGERPRINT_HEADERS] : ['user-agent'];
	for (const name of described) {
		const value = event.request?.headers.get(name);
		if (value) outbound.headers.set(name, value);
	}
	// SvelteKit's fetch answers a URL on this app's own origin inside the app,
	// so an engine behind a proxy on that origin would never be reached. The
	// call goes out on the platform's fetch then.
	const send = target.origin === event.url.origin ? globalThis.fetch : fetch;
	const response = await send(outbound);
	// A rewritten call leaves this app, so SvelteKit does not pass the
	// engine's cookies on to the browser. The CSRF pair has to arrive anyway.
	relayEngineCookies(response.headers, event.cookies);
	return response;
};
