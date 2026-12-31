// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
		expect(screen.getByText('Choose draft or live.')).toBeTruthy();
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
		expect(hint).toContain('Use up to 255 lowercase letters and digits joined by hyphens, or leave it empty to build it from Title.');
		expect(input.hasAttribute('required')).toBe(false);
		expect(validate(fields, formValues, true)).toEqual({});
	});

	it('never offers to build it again on edit, and asks for it', () => {
		const formValues = $state({ title: 'Spring', handle: '' });
		render(ContentForm, { props: { fields, formValues, stored: { title: 'Spring', handle: 'spring' } } });

		const input = screen.getByLabelText(/^Handle/);
		const hint = document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent ?? '';
		expect(hint).toContain('Use up to 255 lowercase letters and digits joined by hyphens.');
		expect(hint).not.toContain('leave it empty');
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
		expect(screen.getByText('You cannot change it once you save it.')).toBeTruthy();
	});

	it('is read-only on edit with its reason in text, and the save sends the stored value', async () => {
		const stored = { title: 'One', sku: 'SKU-1' };
		const formValues = $state({ title: 'One', sku: 'SKU-1' });
		render(ContentForm, { props: { fields, formValues, stored } });

		const input = screen.getByLabelText('Sku') as HTMLInputElement;
		expect(input.readOnly).toBe(true);
		expect(input.value).toBe('SKU-1');
		const reason = document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent ?? '';
		expect(reason).toContain('You cannot change a read-only value once it is saved.');

		formValues.sku = 'changed';
		expect(JSON.parse(serialize(fields, formValues, stored)).sku).toBe('SKU-1');
	});

	it('stays editable on edit while it holds no value', () => {
		const formValues = $state({ title: 'One', sku: '' });
		render(ContentForm, { props: { fields, formValues, stored: { title: 'One' } } });

		expect((screen.getByLabelText('Sku') as HTMLInputElement).readOnly).toBe(false);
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
		expect(screen.getAllByRole('radiogroup', { name: /^Sku, line/ })).toHaveLength(3);
		expect(screen.getAllByLabelText(/^Note/)).toHaveLength(3);
		expect((screen.getAllByLabelText(/^Note/)[1] as HTMLInputElement).value).toBe('gift');
		expect(screen.getAllByLabelText(/^Extra/)[0].tagName).toBe('TEXTAREA');
	});

	it('adds, edits and removes items in the value it saves', async () => {
		const formValues = $state<Record<string, unknown>>({ lines: value });
		render(ContentForm, { props: { fields: [lines], formValues } });

		await fireEvent.click(screen.getByRole('button', { name: 'Add line' }));
		await tick();
		expect(JSON.parse(String(formValues.lines))).toHaveLength(4);

		await fireEvent.input(screen.getAllByLabelText(/^Qty/)[3], { target: { value: '7' } });
		await tick();
		expect(JSON.parse(String(formValues.lines))[3]).toEqual({ qty: 7 });

		await fireEvent.click(screen.getByRole('button', { name: 'Remove line 1' }));
		await tick();
		const after = JSON.parse(String(formValues.lines));
		expect(after).toEqual([{ sku: 'b2', qty: 1, meta: { note: 'gift' } }, { sku: 'a1' }, { qty: 7 }]);
	});

	it('puts an item in another order from its handle', async () => {
		const formValues = $state<Record<string, unknown>>({ lines: value });
		render(ContentForm, { props: { fields: [lines], formValues } });

		const row = screen.getAllByTestId('json-item')[0].closest('li') as HTMLElement;
		await fireEvent.keyDown(within(row).getByRole('button', { name: 'Remove line 1' }), { key: 'ArrowDown', altKey: true });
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

		const groups = screen.getAllByRole('radiogroup', { name: /^Sku, line/ });
		const third = groups[2].closest('[data-field]') ?? groups[2].parentElement;
		expect(third?.textContent).toContain('Choose a1 or b2.');
		expect(groups[0].closest('[data-field]')?.textContent ?? '').not.toContain('Choose a1 or b2.');
		expect(screen.getAllByText('Choose a1 or b2.')).toHaveLength(1);
	});

	it('keeps a value without the shape of its fields in the JSON editor', () => {
		const formValues = $state({ lines: '{"sku":"a1"}' });
		render(ContentForm, { props: { fields: [lines], formValues } });

		expect(screen.queryByTestId('json-fields')).toBeNull();
		expect(screen.getByText('Edit it as JSON until it matches the fields of Lines.')).toBeTruthy();
	});
});

describe('an empty json field', () => {
	it('is posted as null from the JSON editor and from the form of its fields', () => {
		const fields = [field('meta', 'json'), field('lines', 'json', { repeatable: true, fields: [field('sku', 'text')] })];
		const formValues = $state({ meta: '', lines: '' });
		render(ContentForm, { props: { fields, formValues } });

		expect(screen.getByTestId('json-field')).toBeTruthy();
		expect(screen.getByTestId('json-fields')).toBeTruthy();
		expect(JSON.parse(serialize(fields, formValues))).toEqual({ meta: null, lines: null });
	});
});

describe('a json field after review', () => {
	const lines = field('lines', 'json', {
		repeatable: true,
		fields: [
			field('sku', 'text', { required: true, options: ['a1', 'b2'] }),
			field('qty', 'integer'),
			field('price', 'decimal'),
			field('meta', 'json', { fields: [field('note', 'text'), field('at', 'datetime')] }),
		],
	});

	it('edits a value holding a key no field declares as JSON, at the top', () => {
		const formValues = $state({ lines: JSON.stringify([{ sku: 'a1', extra: 1 }]) });
		render(ContentForm, { props: { fields: [lines], formValues } });

		expect(screen.queryByTestId('json-fields')).toBeNull();
		expect(screen.getByTestId('json-field')).toBeTruthy();
	});

	it('edits a nested value holding a key no field declares as JSON, inside the form', () => {
		const formValues = $state({ lines: JSON.stringify([{ sku: 'a1', meta: { note: 'x', bogus: 2 } }]) });
		render(ContentForm, { props: { fields: [lines], formValues } });

		const item = screen.getAllByTestId('json-item')[0];
		expect(within(item).queryByLabelText(/^Note/)).toBeNull();
		expect(within(item).getByLabelText(/^Meta/).tagName).toBe('TEXTAREA');
	});

	it('moves focus to a refused options field', async () => {
		const status = field('status', 'text', { options: ['draft', 'live'] });
		const formValues = $state({ status: 'draft' });
		const { rerender } = render(ContentForm, { props: { fields: [status], formValues } });
		await rerender({ fields: [status], formValues, validationErrors: { status: 'Choose draft or live.' } });
		await tick();

		expect(document.activeElement?.getAttribute('role')).toBe('radio');
	});

	it('moves focus to the refused options control of the third item', async () => {
		const formValues = $state({ lines: JSON.stringify([{ sku: 'a1' }, { sku: 'b2' }, { sku: 'zz' }]) });
		const { rerender } = render(ContentForm, { props: { fields: [lines], formValues } });
		await rerender({
			fields: [lines],
			formValues,
			validationErrors: { lines: 'Choose a1 or b2.' },
			errorKeys: { lines: '[2].sku' },
			pathErrors: { 'lines[2].sku': 'Choose a1 or b2.' },
		});
		await tick();

		const third = screen.getAllByTestId('json-item')[2];
		expect(third.contains(document.activeElement)).toBe(true);
		expect(document.activeElement?.getAttribute('role')).toBe('radio');
	});

	it('keeps a nested integer past 2^53 as typed, so the engine refuses it rather than storing another number', async () => {
		const formValues = $state<Record<string, unknown>>({ lines: JSON.stringify([{ sku: 'a1' }]) });
		render(ContentForm, { props: { fields: [lines], formValues } });

		const item = screen.getAllByTestId('json-item')[0];
		await fireEvent.input(within(item).getByLabelText(/^Qty/), { target: { value: '9007199254740993' } });
		await fireEvent.input(within(item).getByLabelText(/^Price/), { target: { value: '12345678901234567.89' } });
		await tick();

		const sent = JSON.parse(String(formValues.lines))[0];
		expect(sent.qty).toBe('9007199254740993');
		expect(sent.price).toBe('12345678901234567.89');
	});

	it('sends a nested number that reads back as typed as a number', async () => {
		const formValues = $state<Record<string, unknown>>({ lines: JSON.stringify([{ sku: 'a1' }]) });
		render(ContentForm, { props: { fields: [lines], formValues } });

		const item = screen.getAllByTestId('json-item')[0];
		await fireEvent.input(within(item).getByLabelText(/^Qty/), { target: { value: '9007199254740992' } });
		await fireEvent.input(within(item).getByLabelText(/^Price/), { target: { value: '12.50' } });
		await tick();

		const sent = JSON.parse(String(formValues.lines))[0];
		expect(sent.qty).toBe(9007199254740992);
		expect(sent.price).toBe(12.5);
	});

	it('drops a refusal from the items once one is removed, focuses the next item and offers undo', async () => {
		const four = [{ sku: 'a1', qty: 1 }, { sku: 'b2', qty: 2 }, { sku: 'a1', qty: 3 }, { sku: 'a1', qty: 4 }];
		const formValues = $state<Record<string, unknown>>({ lines: JSON.stringify(four) });
		render(ContentForm, {
			props: {
				fields: [lines],
				formValues,
				validationErrors: { lines: 'Enter a whole number.' },
				errorKeys: { lines: '[2].qty' },
				pathErrors: { 'lines[2].qty': 'Enter a whole number.' },
			},
		});

		expect(within(screen.getAllByTestId('json-item')[2]).getByText('Enter a whole number.')).toBeTruthy();
		await fireEvent.click(within(screen.getAllByTestId('json-item')[0]).getAllByRole('button', { name: /^Remove/ }).at(-1)!);
		await tick();
		await tick();

		expect(screen.queryByText('Enter a whole number.')).toBeNull();
		expect(screen.getAllByTestId('json-item')[0].contains(document.activeElement)).toBe(true);

		await fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
		await tick();
		expect(JSON.parse(String(formValues.lines))).toEqual(four);
	});
});

describe('a datetime inside a json field', () => {
	const events = field('events', 'json', { repeatable: true, fields: [field('at', 'datetime')] });

	it('posts an edited value as the UTC instant the engine reads, and an untouched one as stored', async () => {
		const stored = [{ at: '2026-12-17T10:20:30.654321Z' }, { at: '2026-12-01T08:00:00.000001Z' }];
		const formValues = $state<Record<string, unknown>>({ events: JSON.stringify(stored) });
		render(ContentForm, { props: { fields: [events], formValues } });

		const hour = within(screen.getAllByTestId('json-item')[0]).getAllByRole('spinbutton')[0];
		await fireEvent.keyDown(hour, { key: 'ArrowUp' });
		await tick();

		const sent = JSON.parse(String(formValues.events));
		expect(sent[0].at).toBe(new Date(Date.parse('2026-12-17T10:20:30Z') + 3_600_000).toISOString());
		expect(sent[1].at).toBe('2026-12-01T08:00:00.000001Z');
	});
});

describe('removing an item of a json field', () => {
	const lines = field('lines', 'json', { repeatable: true, fields: [field('sku', 'text')] });

	/** Removes line 2 of three and answers the sku of the control that holds focus. */
	async function removeSecond(): Promise<string | undefined> {
		const formValues = $state<Record<string, unknown>>({ lines: JSON.stringify([{ sku: 'a1' }, { sku: 'b2' }, { sku: 'c3' }]) });
		render(ContentForm, { props: { fields: [lines], formValues } });
		await fireEvent.click(screen.getByRole('button', { name: 'Remove line 2' }));
		await tick();
		await tick();
		return (document.activeElement as HTMLInputElement | null)?.value;
	}

	// An exit that never finishes, so the removed item stays in the list,
	// inert, as it does in a browser for the length of its fade.
	const playing = () => ({ cancel() {}, finish() {}, onfinish: null, currentTime: 0, playState: 'running', effect: null }) as unknown as Animation;

	const animate = Element.prototype.animate;
	afterEach(() => {
		Element.prototype.animate = animate;
		vi.unstubAllGlobals();
	});

	it('moves focus to the next item while the removed one fades out', async () => {
		Element.prototype.animate = playing;
		vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }));

		expect(await removeSecond()).toBe('c3');
	});

	it('moves focus to the next item under reduced motion', async () => {
		Element.prototype.animate = playing;
		vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }));

		expect(await removeSecond()).toBe('c3');
	});
});

describe('a refusal inside a json field the operator added items to', () => {
	it('moves focus to the refused control', async () => {
		const lines = field('lines', 'json', { repeatable: true, fields: [field('sku', 'text')] });
		const formValues = $state<Record<string, unknown>>({ lines: '' });
		const { rerender } = render(ContentForm, { props: { fields: [lines], formValues } });
		for (let i = 0; i < 3; i++) await fireEvent.click(screen.getByRole('button', { name: 'Add line' }));
		const skus = screen.getAllByLabelText(/^Sku, line/);
		for (const [i, sku] of ['ABC-1', 'ABC-2', 'bad sku'].entries()) await fireEvent.input(skus[i], { target: { value: sku } });

		await rerender({
			fields: [lines],
			formValues,
			validationErrors: { lines: 'Enter a value that matches the pattern.' },
			errorKeys: { lines: '[2].sku' },
			pathErrors: { 'lines[2].sku': 'Enter a value that matches the pattern.' },
		});
		await tick();

		expect(document.activeElement).toBe(screen.getByLabelText(/^Sku, line 3/));
		expect(document.activeElement?.getAttribute('aria-invalid')).toBe('true');
	});
});
