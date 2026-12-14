// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	RELEASES,
	WHATS_NEW_KEY,
	docsUrl,
	hasUnseen,
	newestKey,
	readSeen,
	writeSeen,
	type Release,
} from './notes';

const release = (product: Release['product'], version: string): Release => ({
	product,
	version,
	date: '2026-12-15',
	summary: 'A summary.',
	items: [],
});

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('the unseen dot', () => {
	it('stays off when there are no notes', () => {
		expect(newestKey([])).toBeNull();
		expect(hasUnseen([], null)).toBe(false);
	});

	it('shows while the newest release was never seen', () => {
		expect(hasUnseen([release('engine', '0.66.0')], null)).toBe(true);
	});

	it('clears once the newest release is stored as seen', () => {
		const releases = [release('engine', '0.66.0'), release('console', '0.32.0')];
		writeSeen(newestKey(releases) as string);
		expect(localStorage.getItem(WHATS_NEW_KEY)).toBe('engine@0.66.0');
		expect(hasUnseen(releases, readSeen())).toBe(false);
	});

	it('shows again when a newer release arrives after the last one seen', () => {
		writeSeen('engine@0.66.0');
		const releases = [release('console', '0.33.0'), release('engine', '0.66.0')];
		expect(hasUnseen(releases, readSeen())).toBe(true);
	});

	it('tells the products apart at the same version', () => {
		writeSeen('engine@0.66.0');
		expect(hasUnseen([release('console', '0.66.0')], readSeen())).toBe(true);
	});

	it('reads nothing seen when storage refuses to be read', () => {
		vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
			throw new Error('SecurityError');
		});
		expect(readSeen()).toBeNull();
	});

	it('swallows a write that storage refuses', () => {
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new Error('QuotaExceededError');
		});
		expect(() => writeSeen('engine@0.66.0')).not.toThrow();
	});
});

describe('the bundled notes', () => {
	it('is a list of releases', () => {
		expect(Array.isArray(RELEASES)).toBe(true);
	});

	it('links a docs path to the site', () => {
		expect(docsUrl('/docs/flows/schedule')).toBe('https://lyeve.com/docs/flows/schedule');
	});

	it('makes no network call', () => {
		// The notes ship inside the build. Nothing here may reach a server.
		const source = readFileSync('src/lib/whats-new/notes.ts', 'utf8');
		expect(source).not.toMatch(/\b(fetch|XMLHttpRequest|sendBeacon|EventSource|WebSocket)\b|import\(/);
	});
});
