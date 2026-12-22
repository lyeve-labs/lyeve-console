/**
 * The sign-in challenge the engine asks for after repeated failed attempts.
 *
 * The captcha plugin answers a challenged login with `captcha_required`, the
 * public site key and the provider that key belongs to. The console renders
 * that provider's widget and posts the token it yields back with the next
 * attempt. Without the widget a challenged user cannot sign in from here until
 * the plugin's failure window passes.
 */

import type { OnNavigate } from '$app/navigation';

export type CaptchaProvider = 'turnstile' | 'hcaptcha' | 'recaptcha';

export interface CaptchaChallenge {
	provider: CaptchaProvider;
	siteKey: string;
}

const PROVIDERS: readonly CaptchaProvider[] = ['turnstile', 'hcaptcha', 'recaptcha'];

/**
 * The challenge carried by a refused login body, or null when there is none.
 *
 * A body that names no provider reads as Turnstile, the provider a plugin
 * that does not send the field uses. A provider this console cannot
 * render is also null: offering a widget that never yields a token would look
 * like a working form and refuse every submit.
 */
export function challengeFrom(body: unknown): CaptchaChallenge | null {
	if (!body || typeof body !== 'object') return null;
	const b = body as Record<string, unknown>;
	if (b.captcha_required !== true) return null;
	const siteKey = typeof b.captcha_site_key === 'string' ? b.captcha_site_key.trim() : '';
	if (!siteKey) return null;
	const named = typeof b.captcha_provider === 'string' ? b.captcha_provider.trim().toLowerCase() : '';
	const provider = (named || 'turnstile') as CaptchaProvider;
	if (!PROVIDERS.includes(provider)) return null;
	return { provider, siteKey };
}

/**
 * The script each provider serves its widget from. Turnstile and hCaptcha are
 * rendered explicitly into a container the page owns. reCAPTCHA v3 has no
 * visible widget and is keyed by the site key in the script URL itself.
 *
 * Each origin here is also in CAPTCHA_SOURCES, and a provider added here
 * needs its origins added there.
 */
export function captchaScriptURL(challenge: CaptchaChallenge): string {
	switch (challenge.provider) {
		case 'turnstile':
			return 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
		case 'hcaptcha':
			return 'https://js.hcaptcha.com/1/api.js?render=explicit';
		case 'recaptcha':
			return `https://www.google.com/recaptcha/api.js?render=${encodeURIComponent(challenge.siteKey)}`;
	}
}

/** The action label a provider that labels tokens attaches to this one. */
export const CAPTCHA_ACTION = 'login';

/** The one route that renders the challenge. */
export const CAPTCHA_ROUTE = '/login';

/**
 * The providers' origins by the directive that loads them, from each one's
 * published CSP guidance. Only the sign-in page's policy carries them, so a
 * signed-in page trusts none of them.
 */
export const CAPTCHA_SOURCES: Readonly<Record<string, readonly string[]>> = {
	'script-src': [
		'https://challenges.cloudflare.com',
		'https://hcaptcha.com',
		'https://*.hcaptcha.com',
		'https://www.google.com/recaptcha/',
		'https://www.gstatic.com/recaptcha/',
	],
	'style-src': ['https://hcaptcha.com', 'https://*.hcaptcha.com'],
	'connect-src': ['https://hcaptcha.com', 'https://*.hcaptcha.com'],
	'frame-src': [
		'https://challenges.cloudflare.com',
		'https://hcaptcha.com',
		'https://*.hcaptcha.com',
		'https://www.google.com/recaptcha/',
		'https://recaptcha.google.com/recaptcha/',
	],
};

/**
 * A Content-Security-Policy with the providers' origins added to the
 * directives that load them. The nonce SvelteKit wrote stays where it is.
 */
export function withCaptchaSources(policy: string): string {
	return policy
		.split(';')
		.map((directive) => {
			const trimmed = directive.trim();
			const added = CAPTCHA_SOURCES[trimmed.split(/\s+/)[0]];
			return added ? [trimmed, ...added].join(' ') : trimmed;
		})
		.join('; ');
}

/**
 * A navigation callback that loads a new document whenever a navigation
 * crosses the sign-in boundary, in either direction. A page runs under the
 * policy its document arrived with, and only the sign-in page's policy trusts
 * the captcha providers. A sign-in page reached from another document, by a
 * link, a sign-out or an ended session, would refuse the provider's widget.
 * A page reached from the sign-in document, such as the console after a
 * successful sign-in, would keep trusting every provider. A navigation that
 * stays on the sign-in page, such as its second-factor step, stays in place.
 * The returned promise never settles, so the page in view stays until the
 * browser replaces it.
 */
export function newDocumentAcrossSignIn(entryRoute: string | null): (navigation: OnNavigate) => Promise<never> | void {
	const enteredOnSignIn = entryRoute === CAPTCHA_ROUTE;
	return (navigation) => {
		if (!navigation.to || (navigation.to.route.id === CAPTCHA_ROUTE) === enteredOnSignIn) return;
		if (navigation.type === 'popstate') location.reload();
		else location.assign(navigation.to.url);
		return new Promise<never>(() => {});
	};
}
