// @vitest-environment jsdom
import { render, cleanup, fireEvent, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import FieldInput from './FieldInput.svelte';
import { expectReachable } from '#lib/read-only.test-support.ts';
import type { Content, FieldType, SchemaField } from '@lyeve-labs/client';

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

const field = (field_type: FieldType, extra: Partial<SchemaField> = {}): SchemaField => ({
	name: 'f',
	field_type,
	required: false,
	unique: false,
	indexed: false,
	...extra,
});

/** An entry id the cut list does not hold. */
const OTHER = '3f2b1c9a-7d4e-4a11-9c3d-0b1e5c6a7f80';
/** An entry id added by hand, which no list or search has named. */
const ADDED = '0b9a1c2d-3e4f-4a5b-8c6d-7e8f9a0b6666';

const content = (id: string, data: Record<string, unknown>): Content => ({
	id,
	data,
	created_at: '',
	updated_at: '',
});

/** Answers a picker's search with `answer`, recording each address it asked. */
function searching(answer: () => Response) {
	const fetch = vi.fn(async () => answer());
	vi.stubGlobal('fetch', fetch);
	return fetch;
}

const matches = (items: { id: string; title: string }[]) => () =>
	new Response(JSON.stringify({ items }), { status: 200, headers: { 'Content-Type': 'application/json' } });

describe('FieldInput', () => {
	it('renders a text input for a text field', () => {
		const { getByRole } = render(FieldInput, {
			props: { field: field('text'), value: 'abc' },
		});
		const input = getByRole('textbox') as HTMLInputElement;
		expect(input.getAttribute('type')).toBe('text');
		expect(input.value).toBe('abc');
	});

	it('renders a numeric text input for an integer field that shows every digit', async () => {
		const { getByRole } = render(FieldInput, {
			props: { field: field('integer'), value: '9007199254740993' },
		});
		const input = getByRole('textbox') as HTMLInputElement;
		expect(input.getAttribute('type')).toBe('text');
		expect(input.getAttribute('inputmode')).toBe('numeric');
		expect(input.value).toBe('9007199254740993');
		await fireEvent.input(input, { target: { value: '9223372036854775807' } });
		expect(input.value).toBe('9223372036854775807');
	});

	it('renders a decimal text input that keeps the trailing zeros', () => {
		const { getByRole } = render(FieldInput, {
			props: { field: field('decimal', { precision: 10, scale: 2 }), value: '19.90' },
		});
		const input = getByRole('textbox') as HTMLInputElement;
		expect(input.getAttribute('type')).toBe('text');
		expect(input.getAttribute('inputmode')).toBe('decimal');
		expect(input.value).toBe('19.90');
		expect(input.getAttribute('placeholder')).toBe('0.00');
	});

	it('renders a number input for a number field', () => {
		const { getByRole } = render(FieldInput, {
			props: { field: field('number'), value: 7 },
		});
		expect((getByRole('spinbutton') as HTMLInputElement).getAttribute('type')).toBe('number');
	});

	// A switch inside a div that carries the field's id is not labelable, so the
	// label above it would point at nothing.
	it('renders a checkbox for a boolean field reflecting the value', () => {
		const { getByRole } = render(FieldInput, {
			props: { field: field('boolean'), value: true, id: 'field-f' },
		});
		const box = getByRole('checkbox') as HTMLInputElement;
		expect(box.checked).toBe(true);
		expect(box.id).toBe('field-f');
	});

	it('names the boolean checkbox after the field', () => {
		const { getByRole } = render(FieldInput, {
			props: { field: field('boolean'), value: false, id: 'field-f' },
		});
		expect(getByRole('checkbox', { name: 'f' })).toBeTruthy();
	});

	it('renders an email input for an email field', () => {
		const { container } = render(FieldInput, {
			props: { field: field('email'), value: '' },
		});
		expect(container.querySelector('input[type="email"]')).toBeTruthy();
	});

	it('renders a url input with an https placeholder for a url field', () => {
		const { container } = render(FieldInput, {
			props: { field: field('url'), value: '' },
		});
		const input = container.querySelector('input[type="url"]');
		expect(input).toBeTruthy();
		expect(input?.getAttribute('placeholder')).toBe('https://');
	});

	// A library file is stored by its public path, which is not a URL a url
	// input would accept, so the field is a text box with a picker beside it.
	it('renders a text input and the library picker for a media field', () => {
		const { container, getByText, getByRole } = render(FieldInput, {
			props: { field: field('media'), value: '' },
		});
		expect(container.querySelector('input[type="url"]')).toBeNull();
		expect(getByText(/Choose a published file from the library/)).toBeTruthy();
		expect(getByRole('button', { name: 'Choose from library' })).toBeTruthy();
	});

	it('hands a library read that failed to the picker, which says so', async () => {
		const { getByRole, findByText, queryByText } = render(FieldInput, {
			props: { field: field('media'), value: '', mediaChoices: null },
		});
		await fireEvent.click(getByRole('button', { name: 'Choose from library' }));
		expect(await findByText('Could not load the library')).toBeTruthy();
		expect(queryByText('No published files')).toBeNull();
	});

	// The server assigns a uid. An editable box could only be used to type a
	// value the write would refuse.
	it('renders a readonly monospace input for a uid field', () => {
		const { container, getByText } = render(FieldInput, {
			props: { field: field('uid'), value: 'ac91' },
		});
		const input = container.querySelector('input') as HTMLInputElement;
		expect(input.readOnly).toBe(true);
		expect(input.value).toBe('ac91');
		expect(getByText(/Set automatically/)).toBeTruthy();
	});

	it('renders a date picker showing the field value for a date field', () => {
		const { getByRole } = render(FieldInput, {
			props: { field: field('date'), value: '2026-03-04' },
		});
		// ui-kit 0.13 gives the DatePicker trigger role="combobox" with
		// aria-haspopup="dialog": it is a control whose popup sets its value,
		// not a plain button.
		expect(getByRole('combobox').textContent).toContain('2026');
	});

	// The value on both sides of this component stays the local wall clock the
	// form utilities convert to and from the stored UTC instant.
	it('splits a datetime across a date picker and a time picker', () => {
		const { getByRole } = render(FieldInput, {
			props: { field: field('datetime'), value: '2026-03-04T15:30' },
		});
		// ui-kit 0.13 gives the DatePicker trigger role="combobox" with
		// aria-haspopup="dialog": it is a control whose popup sets its value,
		// not a plain button.
		expect(getByRole('combobox').textContent).toContain('2026');
		expect((getByRole('spinbutton', { name: 'Hour' }) as HTMLInputElement).value).toBe('15');
		expect((getByRole('spinbutton', { name: 'Minute' }) as HTMLInputElement).value).toBe('30');
	});

	it('shows a stored datetime with seconds, dropping only the fraction from the display', () => {
		const { getByRole } = render(FieldInput, {
			props: { field: field('datetime'), value: '2026-03-04T15:30:45.120' },
		});
		expect((getByRole('spinbutton', { name: 'Hour' }) as HTMLInputElement).value).toBe('15');
		expect((getByRole('spinbutton', { name: 'Second' }) as HTMLInputElement).value).toBe('45');
	});

	// A flat object opens as key and value rows, the shape a person can edit
	// without writing a brace. The raw text is one switch away.
	it('opens a flat json value as key and value rows', () => {
		const { getAllByRole } = render(FieldInput, {
			props: { field: field('json'), value: '{"x":1}' },
		});
		const boxes = getAllByRole('textbox') as HTMLInputElement[];
		expect(boxes.map((b) => b.value)).toEqual(['x', '1']);
	});

	it('opens a nested json value as text', () => {
		const { getByRole } = render(FieldInput, {
			props: { field: field('json'), value: '{"x":{"y":1}}' },
		});
		expect((getByRole('textbox') as HTMLTextAreaElement).value).toContain('"y"');
	});

	// A native select over up to 500 related rows can only be scrolled. The
	// combobox is searchable and carries the keyboard model with it.
	it('renders a searchable combobox of related items for a belongs_to relation', async () => {
		const items = [content('id-1', { title: 'One' }), content('id-2', { name: 'Two' })];
		const { getByRole } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type: 'belongs_to', relation_to: 'posts' }),
				value: '',
				relationItems: items,
			},
		});
		const box = getByRole('combobox') as HTMLInputElement;
		expect(box.getAttribute('aria-expanded')).toBe('false');

		await fireEvent.focus(box);
		expect(getByRole('option', { name: 'One' })).toBeTruthy();
		expect(getByRole('option', { name: 'Two' })).toBeTruthy();
	});

	it('filters the relation combobox as the operator types', async () => {
		const items = [content('id-1', { title: 'One' }), content('id-2', { name: 'Two' })];
		const { getByRole, queryByRole } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type: 'belongs_to', relation_to: 'posts' }),
				value: '',
				relationItems: items,
			},
		});
		const box = getByRole('combobox') as HTMLInputElement;
		await fireEvent.focus(box);
		await fireEvent.input(box, { target: { value: 'Tw' } });

		expect(getByRole('option', { name: 'Two' })).toBeTruthy();
		expect(queryByRole('option', { name: 'One' })).toBeNull();
	});

	it('names a relation option with no title by its short id', async () => {
		const { getByRole } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type: 'belongs_to', relation_to: 'posts' }),
				value: '',
				relationItems: [content('3f2b1c9a-7d4e-4a11-9c3d-0b1e', {})],
			},
		});
		await fireEvent.focus(getByRole('combobox'));
		expect(getByRole('option', { name: '3f2b1c9a' })).toBeTruthy();
	});

	it('falls back to a manual ID input for a belongs_to relation with no entries', () => {
		const { getByText } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type: 'belongs_to', relation_to: 'posts' }),
				value: '',
				relationItems: [],
				relationTotal: 0,
			},
		});
		expect(getByText(/posts has no entries yet. Enter an ID by hand/)).toBeTruthy();
	});

	it('says a failed read failed instead of calling the related collection empty', () => {
		const { getByText, queryByText } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type: 'belongs_to', relation_to: 'posts' }),
				value: '',
				relationItems: [],
				relationFailed: true,
			},
		});
		expect(getByText(/Could not load the entries in posts/)).toBeTruthy();
		expect(queryByText(/no entries/)).toBeNull();
	});

	it.each([
		['belongs_to', 'Your role cannot view entries of Posts. Enter an ID by hand.'],
		['many_to_many', 'Your role cannot view entries of Posts.'],
	] as const)('names the role when it may not view the entries of a %s', (relation_type, words) => {
		const { getByText, queryByText } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type, relation_to: 'posts' }),
				value: relation_type === 'belongs_to' ? '' : [],
				relationItems: [],
				relationFailed: true,
				relationRefused: 'Posts',
				linksFailed: relation_type === 'many_to_many',
			},
		});
		expect(getByText(words)).toBeTruthy();
		expect(queryByText(/Reload/i)).toBeNull();
	});

	it('says when the picker offers only part of the related collection', () => {
		const { getByText } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type: 'belongs_to', relation_to: 'posts' }),
				value: '',
				relationItems: [content('id-1', { title: 'One' })],
				relationTotal: 1200,
			},
		});
		expect(getByText('Showing 1 of 1,200 entries in posts.')).toBeTruthy();
	});

	it('says nothing about a cut when the picker holds the whole collection', () => {
		const { queryByText, queryByLabelText } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type: 'belongs_to', relation_to: 'posts' }),
				value: '',
				relationItems: [content('id-1', { title: 'One' })],
				relationTotal: 1,
			},
		});
		expect(queryByText(/Showing 1 of/)).toBeNull();
		expect(queryByLabelText('Entry ID')).toBeNull();
	});

	describe('a cut to-one picker', () => {
		const cut = {
			field: field('relation', { relation_type: 'belongs_to', relation_to: 'posts' }),
			value: '',
			relationItems: [content('id-1', { title: 'One' })],
			relationTotal: 1200,
		};


		it('searches the related type as the reader types, and offers an entry past the first page', async () => {
			const fetch = searching(matches([{ id: OTHER, title: 'Grace' }]));
			const { getByRole, queryByRole, container } = render(FieldInput, { props: cut });
			const box = getByRole('combobox') as HTMLInputElement;
			await fireEvent.focus(box);
			await fireEvent.input(box, { target: { value: 'Gr' } });

			await waitFor(() => expect(getByRole('option', { name: 'Grace' })).toBeTruthy());
			expect(fetch).toHaveBeenCalledTimes(1);
			const sent = new URL(String((fetch.mock.calls[0] as unknown[])[0]), 'http://localhost');
			expect(Object.fromEntries(sent.searchParams)).toEqual({ type: 'posts', q: 'Gr' });
			expect(queryByRole('option', { name: 'One' })).toBeNull();

			await fireEvent.click(getByRole('option', { name: 'Grace' }));
			expect((container.querySelector('input[type="hidden"][name="f"]') as HTMLInputElement).value).toBe(OTHER);
			// The query is put away and the first page comes back, and the choice keeps its title.
			expect(box.value).toBe('Grace');
			await fireEvent.focus(box);
			expect(getByRole('option', { name: 'One' })).toBeTruthy();
		});

		it('says the search failed rather than that nothing matched', async () => {
			searching(() => new Response(JSON.stringify({ message: 'x' }), { status: 503 }));
			const { getByRole, getByText, queryByText } = render(FieldInput, { props: cut });
			const box = getByRole('combobox');
			await fireEvent.focus(box);
			await fireEvent.input(box, { target: { value: 'Gr' } });

			await waitFor(() => expect(getByText('Could not search the entries in posts. Change the search to try again.')).toBeTruthy());
			expect(queryByText('Showing 1 of 1,200 entries in posts.')).toBeNull();
		});

		it('keeps the cut note and the Entry ID field', () => {
			const { getByText, getByLabelText } = render(FieldInput, { props: cut });
			expect(getByText('Showing 1 of 1,200 entries in posts.')).toBeTruthy();
			expect(getByLabelText('Entry ID')).toBeTruthy();
		});
	});

	describe('a cut many_to_many picker', () => {
		const cut = () => ({
			field: field('relation', { relation_type: 'many_to_many', relation_to: 'posts' }),
			value: ['id-1'],
			relationItems: [content('id-1', { title: 'One' }), content('id-2', { title: 'Two' })],
			relationTotal: 1200,
		});

		const searchBox = (container: HTMLElement) => container.querySelector('input[role="combobox"]') as HTMLInputElement;
		const chips = (container: HTMLElement) =>
			[...container.querySelectorAll('button[aria-label^="Remove "]')].map((b) => b.getAttribute('aria-label')?.replace(/^Remove /, ''));
		const posted = (container: HTMLElement) =>
			[...container.querySelectorAll<HTMLInputElement>('input[type="hidden"][name="f"]')].map((i) => i.value);

		/** Opens the picker and types `text` in its search box. */
		async function typed(container: HTMLElement, text: string) {
			if (!searchBox(container)) await fireEvent.click(container.querySelector('div[role="combobox"]') as HTMLElement);
			await fireEvent.input(searchBox(container), { target: { value: text } });
		}

		it('sends the query to the search route', async () => {
			const fetch = searching(matches([{ id: OTHER, title: 'Grace' }]));
			const view = render(FieldInput, { props: cut() });
			await typed(view.container, 'Gr');

			await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
			const sent = new URL(String((fetch.mock.calls[0] as unknown[])[0]), 'http://localhost');
			expect(sent.pathname).toBe('/admin/content/relation-search');
			expect(Object.fromEntries(sent.searchParams)).toEqual({ type: 'posts', q: 'Gr' });
		});

		it('offers the matches in place of the first page', async () => {
			searching(matches([{ id: OTHER, title: 'Grace' }]));
			const view = render(FieldInput, { props: cut() });
			await typed(view.container, 'Gr');

			await waitFor(() => expect(view.getByRole('option', { name: 'Grace' })).toBeTruthy());
			expect(view.queryByRole('option', { name: 'Two' })).toBeNull();
		});

		it('aborts a search a newer query replaced', async () => {
			const signals: AbortSignal[] = [];
			const fetch = vi.fn(
				(_url: string, init: RequestInit) =>
					new Promise<Response>((_resolve, reject) => {
						signals.push(init.signal as AbortSignal);
						init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
					}),
			);
			vi.stubGlobal('fetch', fetch);
			const view = render(FieldInput, { props: cut() });
			await typed(view.container, 'Gr');
			await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
			await typed(view.container, 'Gra');

			expect(signals[0].aborted).toBe(true);
			await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
			expect(new URL(String(fetch.mock.calls[1][0]), 'http://localhost').searchParams.get('q')).toBe('Gra');
		});

		it('falls back to the first page when the search fails, and says so', async () => {
			searching(() => new Response(JSON.stringify({ message: 'x' }), { status: 503 }));
			const view = render(FieldInput, { props: cut() });
			await typed(view.container, 'Tw');

			await waitFor(() =>
				expect(view.getByText('Could not search the entries in posts. Change the search to try again.')).toBeTruthy(),
			);
			expect(view.queryByText('Showing 2 of 1,200 entries in posts.')).toBeNull();
			// The first page, narrowed by the query on screen.
			expect(view.getByRole('option', { name: 'Two' })).toBeTruthy();
		});

		it('keeps the title of every picked entry while the options change', async () => {
			searching(matches([{ id: OTHER, title: 'Grace' }]));
			const view = render(FieldInput, { props: cut() });
			await typed(view.container, 'Gr');
			await fireEvent.click(await view.findByRole('option', { name: 'Grace' }));

			// The results hold neither the first page's entry nor, once put away, the match.
			expect(chips(view.container)).toEqual(['One', 'Grace']);
			await fireEvent.keyDown(searchBox(view.container), { key: 'Escape' });
			expect(chips(view.container)).toEqual(['One', 'Grace']);
			expect(posted(view.container)).toEqual(['id-1', OTHER]);
		});

		it('keeps the chip of an entry added by ID while the matches replace the options', async () => {
			searching(matches([{ id: OTHER, title: 'Grace' }]));
			const view = render(FieldInput, { props: cut() });
			await fireEvent.input(view.getByLabelText('Entry ID'), { target: { value: ADDED } });
			await fireEvent.click(view.getByRole('button', { name: 'Add ID' }));
			expect(chips(view.container)).toEqual(['One', ADDED]);

			await typed(view.container, 'Gr');
			await view.findByRole('option', { name: 'Grace' });
			expect(chips(view.container)).toEqual(['One', ADDED]);
			expect(posted(view.container)).toEqual(['id-1', ADDED]);
		});

		it('holds the rows on screen from the first keystroke until the search answers', async () => {
			vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
			const view = render(FieldInput, { props: cut() });
			await typed(view.container, 'Tw');

			expect(view.getByRole('option', { name: 'Two' }).getAttribute('aria-disabled')).toBe('true');
		});

		it('offers a match whose title does not hold the query', async () => {
			searching(matches([{ id: OTHER, title: 'Grace' }]));
			const view = render(FieldInput, { props: cut() });
			await typed(view.container, 'hopper');

			await waitFor(() => expect(view.getByRole('option', { name: 'Grace' })).toBeTruthy());
		});

		it('keeps the cut note and the Entry ID field', () => {
			const { getByText, getByLabelText } = render(FieldInput, { props: cut() });
			expect(getByText('Showing 2 of 1,200 entries in posts.')).toBeTruthy();
			expect(getByLabelText('Entry ID')).toBeTruthy();
		});
	});

	it('filters a picker that holds the whole collection without a search', async () => {
		const fetch = vi.fn();
		vi.stubGlobal('fetch', fetch);
		const { getByRole, queryByRole } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type: 'belongs_to', relation_to: 'posts' }),
				value: '',
				relationItems: [content('id-1', { title: 'One' }), content('id-2', { title: 'Two' })],
				relationTotal: 2,
			},
		});
		const box = getByRole('combobox');
		await fireEvent.focus(box);
		await fireEvent.input(box, { target: { value: 'Tw' } });
		await new Promise((settle) => setTimeout(settle, 400));

		expect(fetch).not.toHaveBeenCalled();
		expect(queryByRole('option', { name: 'One' })).toBeNull();
	});

	it('takes the ID of an entry the cut list does not show, and posts it', async () => {
		const { getByLabelText, getByRole, container } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type: 'belongs_to', relation_to: 'posts' }),
				value: '',
				relationItems: [content('id-1', { title: 'One' })],
				relationTotal: 1200,
			},
		});
		await fireEvent.input(getByLabelText('Entry ID'), { target: { value: ` ${OTHER} ` } });
		await fireEvent.click(getByRole('button', { name: 'Use ID' }));
		expect((getByRole('combobox') as HTMLInputElement).value).toBe(OTHER);
		expect((container.querySelector('input[type="hidden"][name="f"]') as HTMLInputElement).value).toBe(OTHER);
		expect((getByLabelText('Entry ID') as HTMLInputElement).value).toBe('');
	});

	it('refuses an entered ID that is not an entry ID, and posts nothing new', async () => {
		const { getByLabelText, getByRole, getByText, queryByText, container } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type: 'belongs_to', relation_to: 'posts' }),
				value: 'id-1',
				relationItems: [content('id-1', { title: 'One' })],
				relationTotal: 1200,
			},
		});
		const entry = getByLabelText('Entry ID') as HTMLInputElement;
		await fireEvent.input(entry, { target: { value: 'id-900' } });
		await fireEvent.click(getByRole('button', { name: 'Use ID' }));
		expect(getByText('Enter an entry ID.')).toBeTruthy();
		expect(entry.value).toBe('id-900');
		expect((container.querySelector('input[type="hidden"][name="f"]') as HTMLInputElement).value).toBe('id-1');

		await fireEvent.input(entry, { target: { value: OTHER } });
		expect(queryByText('Enter an entry ID.')).toBeNull();
	});

	it('adds an entered ID to a cut many_to_many picker on Enter, keeping the links it had', async () => {
		const { getByLabelText, container } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type: 'many_to_many', relation_to: 'posts' }),
				value: ['id-1'],
				relationItems: [content('id-1', { title: 'One' })],
				relationTotal: 300,
			},
		});
		const entry = getByLabelText('Entry ID');
		await fireEvent.input(entry, { target: { value: OTHER } });
		const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true });
		entry.dispatchEvent(enter);
		expect(enter.defaultPrevented).toBe(true);
		await waitFor(() =>
			expect(
				[...container.querySelectorAll<HTMLInputElement>('input[type="hidden"][name="f"]')].map((i) => i.value),
			).toEqual(['id-1', OTHER]),
		);
	});

	// Without the id, the field's label would point at an element that does not
	// exist.
	it('puts the field id on the manual ID fallback input', () => {
		const { container } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type: 'belongs_to', relation_to: 'posts' }),
				value: '',
				relationItems: [],
				id: 'field-f',
			},
		});
		expect(container.querySelector('input#field-f')).toBeTruthy();
	});

	// The trigger is a combobox, not a button. It owns a popup listbox and
	// announces its expanded state, which is what the combobox role is for. A
	// button role tells a screen reader nothing about either.
	it('renders a multi-select of related items for a many_to_many relation', async () => {
		const items = [content('id-1', { title: 'One' }), content('id-2', { title: 'Two' })];
		const { getByRole, getAllByRole } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type: 'many_to_many', relation_to: 'posts' }),
				value: [],
				relationItems: items,
			},
		});
		const trigger = getByRole('combobox', { expanded: false });
		await fireEvent.click(trigger);

		expect(getAllByRole('option')).toHaveLength(2);
	});

	it('shows the selected relations as chips', () => {
		const items = [content('id-1', { title: 'One' }), content('id-2', { title: 'Two' })];
		const { getByRole } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type: 'many_to_many', relation_to: 'posts' }),
				value: ['id-2'],
				relationItems: items,
			},
		});
		expect(getByRole('combobox', { expanded: false }).textContent).toContain('Two');
	});

	it('shows an empty-state message for a many_to_many relation with no entries', () => {
		const { getByText } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type: 'many_to_many', relation_to: 'posts' }),
				value: [],
				relationItems: [],
				relationTotal: 0,
			},
		});
		expect(getByText(/has no entries yet/)).toBeTruthy();
	});

	it('says a many_to_many picker could not be read', () => {
		const { getByText, queryByText } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type: 'many_to_many', relation_to: 'posts' }),
				value: [],
				relationItems: [],
				relationFailed: true,
			},
		});
		expect(getByText(/Could not load the entries in/)).toBeTruthy();
		expect(queryByText(/has no entries yet/)).toBeNull();
	});

	// The key of a has_one or has_many lives on the other table. A control
	// here would either fail the save (has_one would go to the insert as a
	// column that does not exist) or lose the selection (has_many never
	// reaches the request), so there is nothing to offer but what points here.
	it('renders a has_many read-only, each linked entry a link to its editor', () => {
		const { queryByRole, getByRole, getByText } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type: 'has_many', relation_to: 'comments' }),
				value: undefined,
				inverse: {
					state: 'read',
					items: [
						{ id: 'c1', label: 'First', href: '/admin/content/comments/c1' },
						{ id: 'c2', label: 'Second', href: '/admin/content/comments/c2' },
					],
					total: 2,
					listHref: null,
				},
			},
		});
		expect(queryByRole('combobox')).toBeNull();
		expect(getByRole('link', { name: 'Second' }).getAttribute('href')).toBe('/admin/content/comments/c2');
		expect(queryByRole('link', { name: /View all/ })).toBeNull();
		expect(getByText(/Change it there, not here/)).toBeTruthy();
	});

	it('counts the linked entries past the first page and links to them in the list', () => {
		const { getByRole, getByText } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type: 'has_many', relation_to: 'comments' }),
				inverse: {
					state: 'read',
					items: [{ id: 'c1', label: 'First', href: '/admin/content/comments/c1' }],
					total: 45,
					listHref: '/admin/content/comments?filters%5Bpost%5D%5Beq%5D=p1',
				},
			},
		});
		expect(getByText('Showing the first 1 of 45 linked entries.')).toBeTruthy();
		expect(getByRole('link', { name: 'View all 45' }).getAttribute('href')).toBe(
			'/admin/content/comments?filters%5Bpost%5D%5Beq%5D=p1',
		);
	});

	it('renders a has_one read-only with no control to type into', () => {
		const { queryByRole, getByText } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type: 'has_one', relation_to: 'posts' }),
				value: '',
				inverse: { state: 'read', items: [], total: 0, listHref: null },
			},
		});
		expect(queryByRole('combobox')).toBeNull();
		expect(queryByRole('textbox')).toBeNull();
		expect(getByText('No linked entries yet.')).toBeTruthy();
	});

	it('says a read that failed failed, never that nothing is linked', () => {
		const { getByText, queryByText } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type: 'has_many', relation_to: 'comments' }),
				inverse: { state: 'failed' },
			},
		});
		expect(getByText('Could not load the linked entries. Reload the page to try again.')).toBeTruthy();
		expect(queryByText('No linked entries yet.')).toBeNull();
	});

	it('names the role when it may not read the linked type, and offers no reload', () => {
		const { getByText, queryByText } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type: 'has_many', relation_to: 'comments' }),
				inverse: { state: 'forbidden', type: 'Comments' },
			},
		});
		expect(getByText('Your role cannot view entries of Comments.')).toBeTruthy();
		expect(queryByText(/Reload the page/)).toBeNull();
	});

	it('says a relation with no key to read cannot be shown, and who can fix it', () => {
		const { getByText, queryByText } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type: 'has_many', relation_to: 'comments' }),
				inverse: { state: 'unresolved' },
			},
		});
		expect(
			getByText(
				'This relation is incomplete, so its linked entries cannot be shown. Ask an administrator to fix it in the schema builder.',
			),
		).toBeTruthy();
		expect(queryByText('No linked entries yet.')).toBeNull();
	});

	it('says the linked entries show once a new entry is created', () => {
		const { getByText, queryByText } = render(FieldInput, {
			props: { field: field('relation', { relation_type: 'has_many', relation_to: 'comments' }) },
		});
		expect(getByText('Linked entries show here after you create this entry.')).toBeTruthy();
		expect(queryByText('No linked entries yet.')).toBeNull();
	});
});

// A validation message printed beside a control is a paragraph nothing points
// at. Handed to the control it reaches aria-invalid and the described-by
// paragraph the kit already wires.
describe('FieldInput reports validation on the control', () => {
	it('marks a text control invalid and describes it', () => {
		const { getByRole, container } = render(FieldInput, {
			props: { field: field('text'), value: '', id: 'field-f', error: 'This field is required' },
		});
		const input = getByRole('textbox');
		expect(input.getAttribute('aria-invalid')).toBe('true');
		expect(input.getAttribute('aria-describedby')).toBe('field-f-error');
		expect(container.querySelector('#field-f-error')?.textContent).toBe('This field is required');
	});

	it('marks a boolean control invalid', () => {
		const { getByRole } = render(FieldInput, {
			props: { field: field('boolean'), value: false, id: 'field-f', error: 'Required' },
		});
		expect(getByRole('checkbox').getAttribute('aria-invalid')).toBe('true');
	});

	it('describes a relation combobox with its error', () => {
		const { getByRole } = render(FieldInput, {
			props: {
				field: field('relation', { relation_type: 'belongs_to', relation_to: 'posts' }),
				value: '',
				relationItems: [content('id-1', { title: 'One' })],
				id: 'field-f',
				error: 'Pick one',
			},
		});
		expect(getByRole('combobox').getAttribute('aria-describedby')).toBe('field-f-error');
	});
});

describe('FieldInput locked', () => {
	it('keeps a locked boolean in reach of Tab and refuses a click', async () => {
		const { getByRole, container } = render(FieldInput, {
			props: { field: field('boolean', { read_only: true }), id: 'f', value: true, locked: true },
		});
		const box = getByRole('checkbox', { name: 'f' }) as HTMLInputElement;
		expectReachable(box);
		expect(box.getAttribute('aria-readonly')).toBe('true');
		await fireEvent.click(box);
		expect(box.checked).toBe(true);
		expect(container.querySelector('[name]')).toBeNull();
	});

	it.each([
		['text', 'Draft'],
		['integer', 7],
		['json', { a: 1 }],
		['rich_text', '<p>Draft</p>'],
	] as [FieldType, unknown][])('keeps a locked %s in reach of Tab, read-only and out of the post', (type, value) => {
		const { getByRole, container } = render(FieldInput, {
			props: { field: field(type, { read_only: true }), id: 'f', value, locked: true },
		});
		const box = getByRole('textbox') as HTMLInputElement;
		expectReachable(box);
		expect(box.readOnly).toBe(true);
		expect(box.value).not.toBe('');
		expect(container.querySelector('[name]')).toBeNull();
	});
});
