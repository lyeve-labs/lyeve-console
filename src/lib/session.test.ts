// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { ActionResult } from '$app/forms';
import { signInPage } from './session.ts';

afterEach(() => history.replaceState(null, '', '/'));

describe('signInPage', () => {
	it('names the sign-in page a post was redirected to', () => {
		const location = '/login?ended=1&next=%2Fadmin%2Fschema';
		expect(signInPage({ type: 'redirect', status: 303, location } as ActionResult)).toBe(location);
		expect(signInPage({ type: 'redirect', status: 302, location: '/login' } as ActionResult)).toBe('/login');
	});

	it('names the sign-in page with the way back when the engine ended the session', () => {
		history.replaceState(null, '', '/admin/schema?new=1');
		expect(signInPage({ type: 'error', error: { status: 401, message: '' } } as ActionResult)).toBe('/login?ended=1&next=%2Fadmin%2Fschema');
	});

	it('names none for any other answer', () => {
		for (const result of [
			{ type: 'redirect', status: 303, location: '/admin' },
			{ type: 'error', error: { status: 503, message: '' } },
			{ type: 'error', error: new Error('Failed to fetch') },
			{ type: 'failure', status: 401, data: {} },
			{ type: 'success', status: 200 },
		])
			expect(signInPage(result as unknown as ActionResult)).toBeNull();
	});
});
