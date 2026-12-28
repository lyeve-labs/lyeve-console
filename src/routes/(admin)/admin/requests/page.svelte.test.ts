// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

type After = (opts: { result: { type: string }; update: () => Promise<void>; formElement: HTMLFormElement }) => Promise<void>;
const posted = vi.hoisted(() => ({ submit: null as null | ((input: unknown) => Promise<unknown>) }));
vi.mock('$app/forms', () => ({
	enhance: (_form: HTMLFormElement, submit: (input: unknown) => Promise<unknown>) => {
		posted.submit = submit;
		return { destroy: () => {} };
	},
}));
vi.mock('$app/navigation', () => ({ beforeNavigate: () => {}, goto: async () => {}, refreshAll: async () => {} }));

import RequestsPage from './+page.svelte';
import { REQUEST_FIELDS, REQUEST_TYPES } from './request-types';

afterEach(cleanup);

const page = (form: unknown = null) => render(RequestsPage, { props: { form } as never });
const input = (el: HTMLElement) => el as HTMLInputElement;

/** Posts the form and applies the given answer the way the page would. */
async function answerWith(form: HTMLFormElement, type: 'success' | 'failure', update = async () => {}) {
	const after = (await posted.submit!({ cancel: () => {}, formElement: form })) as After;
	await after({ result: { type }, update, formElement: form });
	await tick();
}

describe('the request form', () => {
	it.each(REQUEST_TYPES)('shows the fields of $label by their labels and posts its type', async ({ value, label }) => {
		const { getByRole, container } = page();
		await fireEvent.click(getByRole('radio', { name: label }));
		const form = container.querySelector('form')!;
		const names = [...new FormData(form).keys()];
		expect(names.sort()).toEqual(['request_type', ...REQUEST_FIELDS[value].map((f) => f.name)].sort());
		expect(new FormData(form).get('request_type')).toBe(value);
		for (const field of REQUEST_FIELDS[value]) {
			expect(form.textContent).toContain(field.label);
			if (field.name.includes('_')) expect(form.textContent).not.toContain(field.name);
		}
	});

	it('keeps what was typed into one type while another is looked at', async () => {
		const { getByRole, getByLabelText } = page();
		await fireEvent.click(getByRole('radio', { name: 'Equipment' }));
		await fireEvent.input(getByLabelText(/^Item/), { target: { value: 'Monitor' } });
		await fireEvent.click(getByRole('radio', { name: 'Access' }));
		await fireEvent.click(getByRole('radio', { name: 'Equipment' }));
		expect(input(getByLabelText(/^Item/)).value).toBe('Monitor');
	});

	it('empties the form once the request is sent', async () => {
		const { getByRole, getByLabelText, container } = page();
		await fireEvent.click(getByRole('radio', { name: 'Equipment' }));
		await fireEvent.input(getByLabelText(/^Item/), { target: { value: 'Monitor' } });
		await answerWith(container.querySelector('form')!, 'success');
		expect(input(getByLabelText(/^Item/)).value).toBe('');
	});

	it('keeps the input when the request is refused', async () => {
		const { getByRole, getByLabelText, container } = page();
		await fireEvent.click(getByRole('radio', { name: 'Equipment' }));
		await fireEvent.input(getByLabelText(/^Item/), { target: { value: 'Monitor' } });
		await answerWith(container.querySelector('form')!, 'failure');
		expect(input(getByLabelText(/^Item/)).value).toBe('Monitor');
	});
});

describe('what the page says afterward', () => {
	it('confirms a sent request, then clears the confirmation', async () => {
		vi.useFakeTimers();
		try {
			const { getByText, queryByText } = page({ sent: true });
			// The kit fills a live region two frames after it appears.
			await vi.advanceTimersByTimeAsync(100);
			expect(getByText('Request sent. You will hear back by email.')).toBeTruthy();
			await vi.advanceTimersByTimeAsync(20_000);
			expect(queryByText('Request sent. You will hear back by email.')).toBeNull();
		} finally {
			vi.useRealTimers();
		}
	});

	it('draws a failure as one, with the message beside its field and the input kept', async () => {
		const { getByRole, getByLabelText, getByText, queryByText } = page({
			type: 'equipment_request',
			values: { item: 'Monitor', reason: '', needed_by: '', estimated_cost: 'lots' },
			error: 'Check the highlighted fields.',
			fields: { estimated_cost: 'Enter an amount such as 12.50.' },
		});
		expect(getByRole('alert').textContent).toContain('Check the highlighted fields.');
		expect(getByText('Enter an amount such as 12.50.')).toBeTruthy();
		expect(input(getByLabelText(/^Item/)).value).toBe('Monitor');
		expect(getByLabelText(/^Estimated cost/).getAttribute('aria-invalid')).toBe('true');

		// The refusal belongs to the type it was about.
		await fireEvent.click(getByRole('radio', { name: 'Expense' }));
		expect(queryByText('Enter an amount such as 12.50.')).toBeNull();
	});
});
