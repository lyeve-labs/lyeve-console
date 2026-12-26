// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/forms', () => ({ enhance: () => ({ destroy() {} }) }));

import BrandImageCard from './BrandImageCard.svelte';

afterEach(cleanup);

describe('the brand image card', () => {
	it('hands the picker a library that could not be read, which says so rather than that it is empty', async () => {
		render(BrandImageCard, { props: { kind: 'logo', current: '', mediaChoices: null } });
		await fireEvent.click(screen.getByRole('button', { name: /choose from the library/i }));
		expect(document.body.textContent).toContain('Could not load the library');
		expect(document.body.textContent).not.toContain('No published files');
	});

	it('says an empty library is empty', async () => {
		render(BrandImageCard, { props: { kind: 'logo', current: '', mediaChoices: [] } });
		await fireEvent.click(screen.getByRole('button', { name: /choose from the library/i }));
		expect(document.body.textContent).toContain('No published files');
	});

	// The field names the chosen file with a Remove button, and a refusal of a
	// file that is no longer chosen would describe nothing on screen.
	it('drops the refusal of a file once it is removed', async () => {
		render(BrandImageCard, { props: { kind: 'logo', current: '', mediaChoices: [] } });
		const field = screen.getByLabelText('Upload a file') as HTMLInputElement;
		// jsdom cannot set a file input's files. As in a browser, emptying the
		// value empties them.
		let files = [new File(['x'], 'logo.gif', { type: 'image/gif' })];
		Object.defineProperty(field, 'files', { get: () => files, configurable: true });
		Object.defineProperty(field, 'value', {
			get: () => (files.length ? 'logo.gif' : ''),
			set: (v: string) => {
				if (v === '') files = [];
			},
			configurable: true,
		});
		await fireEvent.change(field);
		expect(document.body.textContent).toContain('The logo must be a PNG, JPEG or WebP image.');

		await fireEvent.click(screen.getByRole('button', { name: 'Remove logo.gif' }));
		expect(document.body.textContent).not.toContain('The logo must be a PNG, JPEG or WebP image.');
	});
});
