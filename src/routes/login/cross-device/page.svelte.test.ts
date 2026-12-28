// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
import type { SubmitFunction } from '$app/forms';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const PAIRING = '9b0f6c1e-7a52-4a0c-8d55-1f1f7b6a2c33';
const login = { session_id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f', options: { publicKey: { challenge: 'AAEC' } } };

const mocks = vi.hoisted(() => ({
	/** What each action answers, by name. */
	answers: {} as Record<string, unknown>,
	posts: [] as { action: string; fields: Record<string, string> }[],
	apply: (_form: unknown): Promise<void> => Promise.resolve(),
	provePasskey: vi.fn(),
}));

// The page's own submit handlers run as enhance runs them, against answers the
// test names instead of a server.
vi.mock('#lib/enhance.ts', () => ({
	enhance: (form: HTMLFormElement, submit: SubmitFunction) => {
		form.addEventListener('submit', async (e) => {
			e.preventDefault();
			let canceled = false;
			const after = await submit({ cancel: () => (canceled = true) } as never);
			if (canceled) return;
			const action = form.getAttribute('action') ?? '';
			mocks.posts.push({ action, fields: Object.fromEntries(new FormData(form)) as Record<string, string> });
			const answer = mocks.answers[action.slice(2).split('&')[0]];
			await after?.({ update: () => mocks.apply(answer) } as never);
		});
	},
}));
vi.mock('#lib/passkey-proof.ts', async (original) => ({
	...(await original<typeof import('#lib/passkey-proof.ts')>()),
	provePasskey: mocks.provePasskey,
}));

import Page from './+page.svelte';

const ready = {
	view: {
		state: 'ready',
		session: PAIRING,
		details: {
			started_on: 'console.example.com',
			network: '203.0.113.0/24',
			started_at: new Date().toISOString(),
			expires_at: new Date(Date.now() + 120_000).toISOString(),
		},
	},
};

function open(data: unknown = ready, form: unknown = null) {
	const page = render(Page, { props: { data, form } as never });
	mocks.apply = (next) => page.rerender({ data, form: next } as never);
	return page;
}

const approve = (page: ReturnType<typeof open>) => page.getByRole('button', { name: 'Approve with a passkey' });

/** The button refuses a click while a post is on its way. */
const idle = (page: ReturnType<typeof open>) =>
	waitFor(() => expect(approve(page).getAttribute('aria-disabled')).not.toBe('true'));

beforeEach(() => {
	mocks.answers = { begin: { login }, finish: { outcome: 'approved' } };
	mocks.posts = [];
	mocks.provePasskey.mockReset().mockResolvedValue('{"id":"cred"}');
});
afterEach(cleanup);

describe('approving a sign-in from another device', () => {
	it('names the site, the network and the start before it asks for anything', () => {
		const { container } = open();
		const rows = Object.fromEntries(
			[...container.querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent?.trim()])
		);
		expect(rows).toEqual({ Site: 'console.example.com', Network: '203.0.113.0/24', Started: 'just now' });
		expect(container.textContent).toContain('Approve only if you started this sign-in yourself on console.example.com.');
		expect(mocks.provePasskey).not.toHaveBeenCalled();
	});

	it('says when the engine could not name the site or the network', () => {
		const { container } = open({
			view: { ...ready.view, details: { ...ready.view.details, started_on: '', network: '' } },
		});
		expect(container.textContent).toContain('Unknown site');
		expect(container.textContent).toContain('Unknown network');
		expect(container.textContent).toContain('Approve only if you started this sign-in yourself.');
	});

	it('signs the challenge with the passkey and says the other device is signed in', async () => {
		const page = open();
		await fireEvent.click(approve(page));
		await page.findByText('You are signed in on the other device. You can close this page.');

		expect(mocks.provePasskey).toHaveBeenCalledWith(login.options);
		expect(mocks.posts).toEqual([
			{ action: `?/begin&session=${PAIRING}`, fields: {} },
			{ action: `?/finish&session=${PAIRING}`, fields: { login: login.session_id, assertion: '{"id":"cred"}' } },
		]);
		expect(page.queryByRole('button')).toBeNull();
	});

	it('keeps the button after a dismissed prompt and signs the same challenge on the next click', async () => {
		mocks.provePasskey.mockRejectedValueOnce(new DOMException('x', 'NotAllowedError'));
		const page = open();
		await fireEvent.click(approve(page));
		await page.findByText('The passkey request timed out or was canceled. Try again.');
		await idle(page);

		await fireEvent.click(approve(page));
		await page.findByText(/You are signed in on the other device/);
		expect(mocks.posts.map((p) => p.action.slice(2).split('&')[0])).toEqual(['begin', 'finish']);
	});

	it('names a passkey that cannot sign in to the site and offers no second try with this code', async () => {
		mocks.answers.finish = { outcome: 'refused' };
		const page = open();
		await fireEvent.click(approve(page));
		await page.findByText(/This passkey cannot sign in to console\.example\.com\./);
		expect(page.queryByRole('button')).toBeNull();
	});

	it('asks for a new challenge after one the engine did not accept', async () => {
		mocks.answers.finish = { error: 'Could not approve this sign-in. Try again.' };
		const page = open();
		await fireEvent.click(approve(page));
		await page.findByText('Could not approve this sign-in. Try again.');
		mocks.answers.finish = { outcome: 'approved' };
		await idle(page);
		await fireEvent.click(approve(page));
		await page.findByText(/You are signed in on the other device/);
		expect(mocks.posts.map((p) => p.action.slice(2).split('&')[0])).toEqual(['begin', 'finish', 'begin', 'finish']);
	});

	it.each([
		['when it opens', { view: { state: 'expired' } }, null],
		['while it is approved', ready, { outcome: 'expired' }],
	])('says the code expired %s', (_case, data, form) => {
		const page = open(data, form);
		expect(page.container.textContent).toContain(
			'This sign-in code has expired or was already used. Start again on the other device.'
		);
		expect(page.queryByRole('button')).toBeNull();
	});

	it('draws a read that failed as a failure with a way to try again', () => {
		const page = open({ view: { state: 'failed', session: PAIRING, error: 'Could not load this sign-in request.' } });
		expect(page.container.textContent).toContain('Could not load this sign-in request.');
		expect(page.container.textContent).not.toContain('expired');
		expect(page.getByRole('link', { name: 'Try again' }).getAttribute('href')).toBe(`/login/cross-device?session=${PAIRING}`);
	});
});
