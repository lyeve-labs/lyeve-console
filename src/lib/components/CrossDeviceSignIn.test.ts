// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CrossDeviceWait } from '#lib/cross-device.ts';

const { invalidate } = vi.hoisted(() => ({ invalidate: vi.fn() }));
vi.mock('$app/navigation', async (original) => ({ ...(await original<object>()), invalidate }));

import CrossDeviceSignIn from './CrossDeviceSignIn.svelte';

const pending = (): CrossDeviceWait => ({ state: 'pending', expiresAt: new Date(Date.now() + 90_000).toISOString() });
const open = (wait: CrossDeviceWait, error?: string) => render(CrossDeviceSignIn, { props: { wait, error } });

beforeEach(() => {
	vi.useFakeTimers();
	invalidate.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe('waiting for a passkey on another device', () => {
	it('shows the code from the console, how long it lasts and a way back', () => {
		const { container, getByRole } = open(pending());
		const img = getByRole('img', { name: 'QR code that opens the approval page' });
		expect(img.getAttribute('src')).toMatch(/^\/login\/cross-device\/qr\?until=/);
		expect(container.textContent).toContain('The code expires in 1 minute.');
		expect(getByRole('button', { name: 'Back to sign in' })).toBeTruthy();
	});

	it('asks every two seconds, and never again before the last answer', async () => {
		let answer = () => {};
		invalidate.mockImplementationOnce(() => new Promise<void>((done) => (answer = done)));
		open(pending());

		await vi.advanceTimersByTimeAsync(2000);
		expect(invalidate).toHaveBeenCalledExactlyOnceWith('app:cross-device');
		await vi.advanceTimersByTimeAsync(10_000);
		expect(invalidate).toHaveBeenCalledTimes(1);
		answer();
		await vi.advanceTimersByTimeAsync(2000);
		expect(invalidate).toHaveBeenCalledTimes(2);
	});

	it.each<[string, CrossDeviceWait]>([
		['expired', { state: 'expired' }],
		['refused', { state: 'refused' }],
		['failed', { state: 'failed', error: 'x' }],
	])('stops asking once the sign-in is %s', async (_state, wait) => {
		const page = open(pending());
		await page.rerender({ wait });
		await vi.advanceTimersByTimeAsync(10_000);
		expect(invalidate).not.toHaveBeenCalled();
	});

	it('stops asking when the page closes', async () => {
		open(pending()).unmount();
		await vi.advanceTimersByTimeAsync(10_000);
		expect(invalidate).not.toHaveBeenCalled();
	});

	it('offers a new code after an expired or refused one', () => {
		const page = open({ state: 'expired' });
		expect(page.container.textContent).toContain('This code has expired.');
		expect(page.getByRole('button', { name: 'Get a new code' })).toBeTruthy();
		cleanup();
		const refused = open({ state: 'refused' });
		expect(refused.container.textContent).toContain('The account you approved with cannot sign in on this site.');
		expect(refused.getByRole('button', { name: 'Get a new code' })).toBeTruthy();
	});

	it('draws a status it could not read as a failure and asks again on request', async () => {
		const page = open({ state: 'failed', error: 'Could not check this sign-in.' });
		expect(page.container.textContent).toContain('Could not check this sign-in.');
		await fireEvent.click(page.getByRole('button', { name: 'Try again' }));
		expect(invalidate).toHaveBeenCalledExactlyOnceWith('app:cross-device');
	});

	it('draws a code that did not load as a failure and asks for it under a new address', async () => {
		const page = open(pending());
		const before = page.getByRole('img').getAttribute('src');
		await fireEvent.error(page.getByRole('img'));
		expect(page.container.textContent).toContain('Could not load the QR code.');
		await fireEvent.click(page.getByRole('button', { name: 'Try again' }));
		expect(page.getByRole('img').getAttribute('src')).not.toBe(before);
	});

	it('says why a new code was refused', () => {
		expect(open({ state: 'expired' }, 'Too many requests.').container.textContent).toContain('Too many requests.');
	});
});
