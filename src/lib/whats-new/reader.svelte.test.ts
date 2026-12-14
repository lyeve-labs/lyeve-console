// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { WHATS_NEW_KEY, type Release } from './notes.ts';
import { WhatsNewReader } from './reader.svelte.ts';

const release = (version: string): Release => ({
	product: 'engine',
	version,
	date: '2026-12-15',
	summary: 'Flows run on a schedule.',
	items: [],
});

beforeEach(() => localStorage.clear());

describe('WhatsNewReader', () => {
	it('shows no dot before the browser has read what was seen', () => {
		const reader = new WhatsNewReader([release('0.66.0')]);
		expect(reader.unseen).toBe(false);
		reader.load();
		expect(reader.unseen).toBe(true);
	});

	it('opens the panel and clears the dot for every control that reads it', () => {
		const reader = new WhatsNewReader([release('0.66.0'), release('0.65.0')]);
		reader.load();
		reader.show();
		expect(reader.open).toBe(true);
		expect(reader.unseen).toBe(false);
		expect(localStorage.getItem(WHATS_NEW_KEY)).toBe('engine@0.66.0');
	});

	it('opens an empty panel without storing anything', () => {
		const reader = new WhatsNewReader([]);
		reader.load();
		expect(reader.unseen).toBe(false);
		reader.show();
		expect(reader.open).toBe(true);
		expect(localStorage.getItem(WHATS_NEW_KEY)).toBeNull();
	});

	it('marks a release newer than the one seen', () => {
		localStorage.setItem(WHATS_NEW_KEY, 'engine@0.65.0');
		const reader = new WhatsNewReader([release('0.66.0'), release('0.65.0')]);
		reader.load();
		expect(reader.unseen).toBe(true);
	});
});
