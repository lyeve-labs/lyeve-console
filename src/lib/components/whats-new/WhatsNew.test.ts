// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WhatsNew from './WhatsNew.svelte';
import { WHATS_NEW_KEY, type Release } from '#lib/whats-new/notes.ts';
import { WhatsNewReader } from '#lib/whats-new/reader.svelte.ts';

const ENGINE: Release = {
	product: 'engine',
	version: '0.66.0',
	date: '2026-12-15',
	summary: 'Flows run on a schedule.',
	items: [
		{ kind: 'new', text: 'A flow can start on a schedule.', docs: '/docs/flows/schedule' },
		{ kind: 'improved', text: 'Search returns results sooner.' },
		{ kind: 'fixed', text: 'Sign-in accepts capital letters in an address.' },
		{ kind: 'security', text: 'Session cookies expire after a password change.' },
	],
	upgrade: ['Back up your database before you upgrade.'],
};

const CONSOLE: Release = {
	product: 'console',
	version: '0.32.0',
	date: '2026-12-14',
	summary: 'Run a published flow from the editor.',
	items: [{ kind: 'new', text: 'A published flow has a Run button.' }],
};

const trigger = () => screen.getByRole('button', { name: /^What's new/ });

let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
	localStorage.clear();
	fetchSpy = vi.fn();
	vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe('WhatsNew', () => {
	it('draws no dot and an empty state that links to the changelog when there are no notes', async () => {
		render(WhatsNew, { props: { reader: new WhatsNewReader([]) } });
		expect(trigger().getAttribute('aria-label')).toBe("What's new");
		await fireEvent.click(trigger());
		const dialog = screen.getByRole('dialog');
		expect(within(dialog).getByText('No release notes yet')).toBeTruthy();
		const link = within(dialog).getByRole('link', { name: 'Open the changelog' });
		expect(link.getAttribute('href')).toBe('https://lyeve.com/changelog');
		expect(link.getAttribute('target')).toBe('_blank');
		expect(within(dialog).queryByRole('link', { name: 'All releases' })).toBeNull();
		expect(localStorage.getItem(WHATS_NEW_KEY)).toBeNull();
	});

	it('marks an unseen release and stores the newest once opened', async () => {
		render(WhatsNew, { props: { reader: new WhatsNewReader([ENGINE, CONSOLE]) } });
		expect(trigger().getAttribute('aria-label')).toBe("What's new, unread releases");
		await fireEvent.click(trigger());
		expect(localStorage.getItem(WHATS_NEW_KEY)).toBe('engine@0.66.0');
		expect(trigger().getAttribute('aria-label')).toBe("What's new");
	});

	it('draws no dot for a release already seen', () => {
		localStorage.setItem(WHATS_NEW_KEY, 'engine@0.66.0');
		render(WhatsNew, { props: { reader: new WhatsNewReader([ENGINE, CONSOLE]) } });
		expect(trigger().getAttribute('aria-label')).toBe("What's new");
	});

	it('marks a newer release after the last one seen', () => {
		localStorage.setItem(WHATS_NEW_KEY, 'console@0.32.0');
		render(WhatsNew, { props: { reader: new WhatsNewReader([ENGINE, CONSOLE]) } });
		expect(trigger().getAttribute('aria-label')).toBe("What's new, unread releases");
	});

	it('lists releases newest first with each kind, upgrade notes and docs links', async () => {
		render(WhatsNew, { props: { reader: new WhatsNewReader([ENGINE, CONSOLE]) } });
		await fireEvent.click(trigger());
		const releases = screen.getAllByTestId('release');
		expect(releases).toHaveLength(2);

		const engine = within(releases[0]);
		expect(engine.getByRole('heading', { level: 3, name: 'Engine 0.66.0' })).toBeTruthy();
		expect(engine.getByText('2026-12-15')).toBeTruthy();
		expect(engine.getByText('Flows run on a schedule.')).toBeTruthy();
		for (const label of ['New', 'Improved', 'Fixed', 'Security']) {
			expect(engine.getByText(label)).toBeTruthy();
		}
		expect(engine.getByText('Before you upgrade')).toBeTruthy();
		expect(engine.getByText('Back up your database before you upgrade.')).toBeTruthy();
		const docs = engine.getByRole('link', { name: 'Read the docs' });
		expect(docs.getAttribute('href')).toBe('https://lyeve.com/docs/flows/schedule');
		expect(docs.getAttribute('target')).toBe('_blank');
		expect(docs.getAttribute('rel')).toContain('noopener');

		const consoleRelease = within(releases[1]);
		expect(consoleRelease.getByRole('heading', { level: 3, name: 'Console 0.32.0' })).toBeTruthy();
		expect(consoleRelease.queryByText('Before you upgrade')).toBeNull();

		const all = screen.getByRole('link', { name: 'All releases' });
		expect(all.getAttribute('href')).toBe('https://lyeve.com/changelog');
	});

	it('underlines a docs link at rest, so color is not the only mark in running text', async () => {
		render(WhatsNew, { props: { reader: new WhatsNewReader([ENGINE]) } });
		await fireEvent.click(trigger());
		const docs = screen.getByRole('link', { name: 'Read the docs' });
		expect(docs.classList.contains('underline')).toBe(true);
	});

	it('makes no network call', async () => {
		render(WhatsNew, { props: { reader: new WhatsNewReader([ENGINE, CONSOLE]) } });
		await fireEvent.click(trigger());
		expect(fetchSpy).not.toHaveBeenCalled();
		const source = readFileSync('src/lib/components/whats-new/WhatsNew.svelte', 'utf8');
		expect(source).not.toMatch(/\b(fetch|XMLHttpRequest|sendBeacon|EventSource|WebSocket)\b|import\(/);
	});
});
