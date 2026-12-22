// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PageData } from './$types';

const state = vi.hoisted(() => ({ page: { url: new URL('http://localhost/admin/content/order/e1') } }));
vi.mock('$app/state', () => state);
vi.mock('$app/forms', () => ({ enhance: () => ({ destroy: () => {} }) }));

import EntryPage from './+page.svelte';

afterEach(cleanup);

/** A content type that names every key of the field catalog. */
const order = {
	name: 'order',
	display_name: 'Orders',
	fields: [
		{ name: 'title', field_type: 'text', required: true },
		{ name: 'status', field_type: 'text', options: ['draft', 'live', 'archived'] },
		{ name: 'handle', field_type: 'slug', source: 'title', required: true },
		{ name: 'sku', field_type: 'text', read_only: true },
		{ name: 'published_at', field_type: 'datetime' },
		{ name: 'locked_at', field_type: 'datetime', read_only: true },
		{
			name: 'lines',
			field_type: 'json',
			repeatable: true,
			fields: [
				{ name: 'sku', field_type: 'text', required: true, options: ['a1', 'b2'] },
				{ name: 'qty', field_type: 'integer' },
				{ name: 'price', field_type: 'decimal' },
				{
					name: 'meta',
					field_type: 'json',
					fields: [
						{ name: 'note', field_type: 'text' },
						{ name: 'at', field_type: 'datetime' },
					],
				},
			],
		},
	].map((f) => ({ unique: false, indexed: false, required: false, ...f })),
};

/** The entry as the engine stores it, microseconds included. */
const stored = {
	title: 'Spring',
	status: 'live',
	handle: 'spring',
	sku: 'SKU-1',
	published_at: '2026-12-17T10:20:30.123456Z',
	locked_at: '2026-12-01T08:00:00.000001Z',
	lines: [
		{ sku: 'a1', qty: 2, price: 12.5, meta: { note: 'gift', at: '2026-12-17T10:20:30.654321Z' } },
		{ sku: 'b2', qty: 1 },
	],
};

function data(): PageData {
	return {
		schemaDef: order,
		item: {
			id: 'e1',
			created_at: '2026-12-01T08:00:00Z',
			updated_at: '2026-12-17T10:20:30Z',
			data: JSON.parse(JSON.stringify(stored)),
		},
		relations: {},
		revisions: [],
		localization: null,
		review: null,
	} as unknown as PageData;
}

function posted(container: HTMLElement): Record<string, unknown> {
	return JSON.parse((container.querySelector('input[name="data"]') as HTMLInputElement).value);
}

describe('an entry of a type with every catalog key', () => {
	it('posts exactly what it loaded when saved with no change', () => {
		const { container } = render(EntryPage, { props: { data: data(), form: null } });

		expect(posted(container)).toEqual(stored);
	});

	it('keeps the read-only value and the datetimes as stored when another field changes', async () => {
		const { container } = render(EntryPage, { props: { data: data(), form: null } });

		await fireEvent.input(screen.getByLabelText(/^Title/), { target: { value: 'Autumn' } });
		await tick();

		const sent = posted(container);
		expect(sent.title).toBe('Autumn');
		expect(sent.sku).toBe('SKU-1');
		expect(sent.locked_at).toBe('2026-12-01T08:00:00.000001Z');
		expect(sent.published_at).toBe('2026-12-17T10:20:30.123456Z');
		expect(sent.lines).toEqual(stored.lines);
	});
});
