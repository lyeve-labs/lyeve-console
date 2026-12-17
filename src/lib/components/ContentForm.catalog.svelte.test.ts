// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { tick } from 'svelte';
import ContentForm from './ContentForm.svelte';
import type { SchemaField } from '@lyeve-labs/client';
import { serialize, validate } from '#lib/utils/content-form.ts';

afterEach(cleanup);

const field = (name: string, field_type: string, extra: Partial<SchemaField> = {}): SchemaField =>
	({ name, field_type, required: false, unique: false, indexed: false, ...extra }) as SchemaField;

describe('a text field with options', () => {
	it('offers two to four short options as segments, None first when optional', () => {
		const formValues = $state({ status: 'live' });
		render(ContentForm, { props: { fields: [field('status', 'text', { options: ['draft', 'live', 'archived'] })], formValues } });

		const group = screen.getByRole('radiogroup', { name: 'Status' });
		const radios = within(group).getAllByRole('radio');
		expect(radios).toEqual(['None', 'draft', 'live', 'archived'].map((name) => within(group).getByRole('radio', { name })));
		expect(within(group).getByRole('radio', { name: 'live' }).getAttribute('aria-checked')).toBe('true');
	});

	it('offers five or more options as a list', () => {
		const formValues = $state({ size: 'm' });
		render(ContentForm, { props: { fields: [field('size', 'text', { options: ['xs', 's', 'm', 'l', 'xl'] })], formValues } });

		expect(screen.queryByRole('radiogroup')).toBeNull();
		const trigger = screen.getByLabelText('Size');
		expect(trigger.textContent).toContain('m');
	});

	it('keeps a stored value outside the options selected and says so', () => {
		const formValues = $state({ status: 'legacy' });
		render(ContentForm, { props: { fields: [field('status', 'text', { options: ['draft', 'live'] })], formValues } });

		const group = screen.getByRole('radiogroup', { name: 'Status' });
		expect(within(group).getByRole('radio', { name: 'legacy' }).getAttribute('aria-checked')).toBe('true');
		expect(screen.getByText(/legacy is not one of the options/)).toBeTruthy();
		expect(formValues.status).toBe('legacy');
	});

	it('starts a new entry on the default the engine would fill', async () => {
		const { buildEmpty } = await import('#lib/utils/content-form.ts');
		expect(buildEmpty([field('status', 'text', { options: ['draft', 'live'], default: 'draft' })])).toEqual({ status: 'draft' });
	});
});

describe('a slug field', () => {
	const fields = [field('title', 'text'), field('handle', 'slug', { source: 'title', required: true })];

	it('says on create that an empty slug is built from its source, and does not ask for it', () => {
		const formValues = $state({ title: 'Spring', handle: '' });
		render(ContentForm, { props: { fields, formValues } });

		const input = screen.getByLabelText('Handle');
		const hint = document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent ?? '';
		expect(hint).toContain('lowercase letters and digits joined by single hyphens');
		expect(hint).toContain('Leave it empty to build it from Title.');
		expect(input.hasAttribute('required')).toBe(false);
		expect(validate(fields, formValues, true)).toEqual({});
	});

	it('never offers to build it again on edit, and asks for it', () => {
		const formValues = $state({ title: 'Spring', handle: '' });
		render(ContentForm, { props: { fields, formValues, stored: { title: 'Spring', handle: 'spring' } } });

		const input = screen.getByLabelText(/^Handle/);
		const hint = document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent ?? '';
		expect(hint).not.toContain('Leave it empty');
		expect(input.hasAttribute('required')).toBe(true);
		expect(validate(fields, formValues)).toEqual({ handle: 'Enter handle.' });
	});
});

describe('a read-only field', () => {
	const fields = [field('title', 'text'), field('sku', 'text', { read_only: true })];

	it('is editable on create, with what follows the save', () => {
		const formValues = $state({ title: '', sku: '' });
		render(ContentForm, { props: { fields, formValues } });

		const input = screen.getByLabelText('Sku') as HTMLInputElement;
		expect(input.disabled).toBe(false);
		expect(screen.getByText('You cannot change it once it is saved.')).toBeTruthy();
	});

	it('is disabled on edit with its reason in text, and the save sends the stored value', async () => {
		const stored = { title: 'One', sku: 'SKU-1' };
		const formValues = $state({ title: 'One', sku: 'SKU-1' });
		render(ContentForm, { props: { fields, formValues, stored } });

		const input = screen.getByLabelText('Sku') as HTMLInputElement;
		expect(input.disabled).toBe(true);
		expect(input.value).toBe('SKU-1');
		const reason = document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent ?? '';
		expect(reason).toContain('Read-only. You cannot change it once it is saved.');

		formValues.sku = 'changed';
		expect(JSON.parse(serialize(fields, formValues, stored)).sku).toBe('SKU-1');
	});

	it('stays editable on edit while it holds no value', () => {
		const formValues = $state({ title: 'One', sku: '' });
		render(ContentForm, { props: { fields, formValues, stored: { title: 'One' } } });

		expect((screen.getByLabelText('Sku') as HTMLInputElement).disabled).toBe(false);
	});
});

describe('a json field with fields', () => {
	const lines = field('lines', 'json', {
		repeatable: true,
		fields: [
			field('sku', 'text', { required: true, options: ['a1', 'b2'] }),
			field('qty', 'integer'),
			field('meta', 'json', {
				fields: [field('note', 'text'), field('extra', 'json', { fields: [field('deep', 'text')] })],
			}),
		],
	});
	const value = JSON.stringify([{ sku: 'a1', qty: 2 }, { sku: 'b2', qty: 1, meta: { note: 'gift' } }, { sku: 'a1' }]);

	it('draws a form for each item, its nested fields included, and a level three json as text', () => {
		const formValues = $state({ lines: value });
		render(ContentForm, { props: { fields: [lines], formValues } });

		expect(screen.getAllByTestId('json-item')).toHaveLength(3);
		expect(screen.getAllByRole('radiogroup', { name: 'Sku' })).toHaveLength(3);
		expect(screen.getAllByLabelText('Note')).toHaveLength(3);
		expect((screen.getAllByLabelText('Note')[1] as HTMLInputElement).value).toBe('gift');
		expect(screen.getAllByLabelText('Extra')[0].tagName).toBe('TEXTAREA');
	});

	it('adds, edits and removes items in the value it saves', async () => {
		const formValues = $state<Record<string, unknown>>({ lines: value });
		render(ContentForm, { props: { fields: [lines], formValues } });

		await fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
		await tick();
		expect(JSON.parse(String(formValues.lines))).toHaveLength(4);

		await fireEvent.input(screen.getAllByLabelText('Qty')[3], { target: { value: '7' } });
		await tick();
		expect(JSON.parse(String(formValues.lines))[3]).toEqual({ qty: 7 });

		await fireEvent.click(screen.getByRole('button', { name: 'Remove item 1' }));
		await tick();
		const after = JSON.parse(String(formValues.lines));
		expect(after).toEqual([{ sku: 'b2', qty: 1, meta: { note: 'gift' } }, { sku: 'a1' }, { qty: 7 }]);
	});

	it('puts an item in another order from its handle', async () => {
		const formValues = $state<Record<string, unknown>>({ lines: value });
		render(ContentForm, { props: { fields: [lines], formValues } });

		const row = screen.getAllByTestId('json-item')[0].closest('li') as HTMLElement;
		await fireEvent.keyDown(within(row).getByRole('button', { name: 'Remove item 1' }), { key: 'ArrowDown', altKey: true });
		await tick();
		expect(JSON.parse(String(formValues.lines)).map((x: { qty?: number }) => x.qty)).toEqual([1, 2, undefined]);
	});

	it('marks a refusal of lines[2].sku on the sku control of the third item', async () => {
		const formValues = $state({ lines: value });
		render(ContentForm, {
			props: {
				fields: [lines],
				formValues,
				validationErrors: { lines: 'Choose a1 or b2.' },
				errorKeys: { lines: '[2].sku' },
				pathErrors: { 'lines[2].sku': 'Choose a1 or b2.' },
			},
		});
		await tick();

		const groups = screen.getAllByRole('radiogroup', { name: 'Sku' });
		const third = groups[2].closest('[data-field]') ?? groups[2].parentElement;
		expect(third?.textContent).toContain('Choose a1 or b2.');
		expect(groups[0].closest('[data-field]')?.textContent ?? '').not.toContain('Choose a1 or b2.');
		expect(screen.getAllByText('Choose a1 or b2.')).toHaveLength(1);
	});

	it('keeps a value without the shape of its fields in the JSON editor', () => {
		const formValues = $state({ lines: '{"sku":"a1"}' });
		render(ContentForm, { props: { fields: [lines], formValues } });

		expect(screen.queryByTestId('json-fields')).toBeNull();
		expect(screen.getByText(/does not have the fields of lines/)).toBeTruthy();
	});
});
