import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OnNavigate } from '$app/navigation';
import { captchaScriptURL, challengeFrom, signInAsDocument } from './captcha';

describe('challengeFrom', () => {
	it('reads the provider and site key the engine sent', () => {
		expect(
			challengeFrom({ captcha_required: true, captcha_site_key: 'k', captcha_provider: 'hcaptcha' })
		).toEqual({ provider: 'hcaptcha', siteKey: 'k' });
	});

	it('falls back to Turnstile when the body names no provider', () => {
		expect(challengeFrom({ captcha_required: true, captcha_site_key: 'k' })).toEqual({
			provider: 'turnstile',
			siteKey: 'k',
		});
	});

	it.each([
		['no body', undefined],
		['a plain refusal', { error: 'invalid credentials' }],
		['no site key', { captcha_required: true, captcha_site_key: '' }],
		['a provider the console cannot render', { captcha_required: true, captcha_site_key: 'k', captcha_provider: 'friendly' }],
		['a flag that is not true', { captcha_required: 'yes', captcha_site_key: 'k' }],
	])('is null for %s', (_label, body) => {
		expect(challengeFrom(body)).toBeNull();
	});
});

describe('captchaScriptURL', () => {
	it('renders Turnstile and hCaptcha explicitly into the page', () => {
		expect(captchaScriptURL({ provider: 'turnstile', siteKey: 'k' })).toContain('render=explicit');
		expect(captchaScriptURL({ provider: 'hcaptcha', siteKey: 'k' })).toContain('render=explicit');
	});

	it('keys reCAPTCHA by its site key', () => {
		expect(captchaScriptURL({ provider: 'recaptcha', siteKey: '6L&x' })).toBe(
			'https://www.google.com/recaptcha/api.js?render=6L%26x'
		);
	});
});

describe('signInAsDocument', () => {
	afterEach(() => vi.unstubAllGlobals());

	function browser() {
		const location = { assign: vi.fn(), reload: vi.fn() };
		vi.stubGlobal('location', location);
		return location;
	}

	function to(routeId: string, type: OnNavigate['type'] = 'link'): OnNavigate {
		const url = new URL(`http://localhost${routeId.replace('/(admin)', '')}`);
		return { type, to: { route: { id: routeId }, url } } as unknown as OnNavigate;
	}

	it('loads the sign-in page as a document from a page that arrived elsewhere', () => {
		const location = browser();
		const pending = signInAsDocument('/(admin)/admin')(to('/login', 'goto'));
		expect(pending).toBeInstanceOf(Promise);
		expect(location.assign).toHaveBeenCalledWith(new URL('http://localhost/login'));
	});

	it('reloads the entry the browser went back to', () => {
		const location = browser();
		signInAsDocument('/forgot-password')(to('/login', 'popstate'));
		expect(location.reload).toHaveBeenCalledOnce();
		expect(location.assign).not.toHaveBeenCalled();
	});

	it('navigates in place when the document arrived on the sign-in page', () => {
		const location = browser();
		expect(signInAsDocument('/login')(to('/login'))).toBeUndefined();
		expect(location.assign).not.toHaveBeenCalled();
	});

	it('navigates in place to any other page', () => {
		const location = browser();
		expect(signInAsDocument('/login')(to('/(admin)/admin'))).toBeUndefined();
		expect(location.assign).not.toHaveBeenCalled();
	});
});
