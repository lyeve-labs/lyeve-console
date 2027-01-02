// @vitest-environment jsdom
import { render, cleanup, fireEvent, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, tick } from 'svelte';
import { firstLoad } from '#lib/progressive.svelte.ts';
import type { PageData } from './$types';

// Each form's submit handler, by its action, so a case can hand the page an
// action's result.
const forms = vi.hoisted(() => ({ handlers: new Map<string, unknown>() }));
vi.mock('$app/forms', () => ({
	enhance: (form: HTMLFormElement, submit: unknown) => {
		forms.handlers.set(form.getAttribute('action') ?? '', submit);
		return { destroy() {} };
	},
}));
const state = vi.hoisted(() => ({ page: { url: new URL('http://localhost/admin/schema') } }));
vi.mock('$app/state', () => state);
const navigation = vi.hoisted(() => ({ replaceState: vi.fn() }));
vi.mock('$app/navigation', () => ({
	beforeNavigate: vi.fn(),
	goto: vi.fn(async () => {}),
	invalidate: vi.fn(async () => {}),
	refreshAll: vi.fn(async () => {}),
	replaceState: navigation.replaceState,
}));

// The builder is tested as a build without the diagram, whatever the tree
// carries. A case that needs the page's side of the diagram sets the flag.
const seam = vi.hoisted(() => ({ diagram: false, canvas: null as unknown }));
vi.mock('#lib/canvas/schema.ts', () => ({
	get SchemaCanvas() {
		return seam.canvas;
	},
	get hasSchemaCanvas() {
		return seam.diagram;
	},
}));

import SchemaPage from './+page.svelte';
import { toast } from '@lyeve-labs/ui-kit';
import { OTHER_TENANT, SIGN_IN_AGAIN } from '#lib/session.ts';
import { pageServed } from '#lib/served.test-support.ts';
import { outlineSkips } from '#lib/test-outline.ts';
import { watchTransitions } from '#lib/transitions.test-support.ts';
import type { SubmitFunction } from '$app/forms';

afterEach(() => {
	cleanup();
	forms.handlers.clear();
	vi.useRealTimers();
});

// Each case renders the whole page, and the first one in the file also pays
// for warming the worker: about 430 ms run alone against 100 ms for the next,
// and 1.2 to 1.8 s in a full suite. On a machine busy with other work the
// first case took 5.9 s and failed at the 5 s default. Fifteen seconds is
// about eight times a full-suite run and still ends a case that hangs.
vi.setConfig({ testTimeout: 15_000 });

/**
 * The page reads only the entitlements, the schema list and the row counts, so
 * the fixture carries those and is asserted against PageData once.
 *
 * Every field carries an id. The page mints one for a field that arrives
 * without, and svelte-dnd-action needs a stable id per item to keep a row under
 * the pointer while the list reorders.
 */
/** The kit's copy control: the frame that holds the button, its tooltip and its live region. */
function copyFrame(button: HTMLElement): HTMLElement {
	let node = button.parentElement;
	while (node && !node.querySelector(':scope > [aria-live="polite"]')) node = node.parentElement;
	return node!;
}

function data(overrides: Record<string, unknown> = {}): PageData {
	return {
		entitlements: { plan: 'example', state: 'active', features: ['schema'], tenant_quota: 1 },
		schemas: [
			{
				name: 'posts',
				display_name: 'Posts',
				with_created_at: true,
				fields: [
					{ id: 'f-title', name: 'title', field_type: 'text', required: true, unique: false, indexed: false },
					{ id: 'f-created', name: 'created_at', field_type: 'datetime', required: false, unique: false, indexed: false, system: true },
				],
			},
			{ name: 'authors', display_name: 'Authors', fields: [] },
		],
		rowCounts: { posts: 12 },
		presets: [],
		presetsGate: null,
		canWrite: true,
		loadGate: null,
		...overrides,
	} as unknown as PageData;
}

/**
 * Picks a row in one of the kit's listboxes.
 *
 * The pickers are not native selects, so `change` on the element sets
 * nothing: the trigger is a button and the rows only exist while it is open.
 */
async function pickOption(trigger: HTMLElement, label: string | RegExp) {
	await fireEvent.click(trigger);
	await fireEvent.click(screen.getByRole('option', { name: label }));
}

async function pickType(field: string, type: string) {
	await pickOption(screen.getByRole('combobox', { name: `Type, ${field}` }), type);
}

async function openPosts(overrides: Record<string, unknown> = {}) {
	const view = render(SchemaPage, { props: { data: data(overrides), form: null } });
	await fireEvent.click(screen.getByRole('button', { name: 'Posts' }));
	return view;
}

describe('schema builder opened for a new content type', () => {
	afterEach(() => {
		state.page.url = new URL('http://localhost/admin/schema');
	});

	it('opens the editor for a new content type when the link asks for one', () => {
		state.page.url = new URL('http://localhost/admin/schema?new=1');
		render(SchemaPage, { props: { data: data(), form: null } });
		expect(screen.getByLabelText('Machine name')).toBeTruthy();
	});

	// Left in the address, the flag would open a blank editor again on a reload.
	it('drops the flag from the address once the editor is open', async () => {
		navigation.replaceState.mockClear();
		state.page.url = new URL('http://localhost/admin/schema?new=1&view=list');
		render(SchemaPage, { props: { data: data(), form: null } });
		await tick();
		expect(navigation.replaceState).toHaveBeenCalledWith('/admin/schema?view=list', {});
	});

	it('opens no editor for a reader who cannot write', () => {
		state.page.url = new URL('http://localhost/admin/schema?new=1');
		render(SchemaPage, { props: { data: data({ canWrite: false }), form: null } });
		expect(screen.queryByLabelText('Machine name')).toBeNull();
	});
});

describe('schema builder field rows', () => {
	it('names each row box by its column heading and its field', async () => {
		await openPosts();

		expect(screen.getByRole('checkbox', { name: 'Required, title' })).toBeTruthy();
		expect(screen.getByRole('checkbox', { name: 'Indexed, title' })).toBeTruthy();
	});

	it('names each row picker by what it sets and the field it belongs to', async () => {
		await openPosts();

		// The kit's listbox, not a native select: the trigger is a button that
		// carries the combobox role and shows the value as its own text.
		const type = screen.getByRole('combobox', { name: 'Type, title' });
		expect(type.tagName).toBe('BUTTON');
		expect(type.textContent).toContain('text');
	});

	it('carries the required state of the field into its box', async () => {
		await openPosts();

		const required = screen.getByRole('checkbox', { name: 'Required, title' }) as HTMLInputElement;
		const indexed = screen.getByRole('checkbox', { name: 'Indexed, title' }) as HTMLInputElement;
		expect(required.checked).toBe(true);
		expect(indexed.checked).toBe(false);
	});

	it('offers the relation pickers only for a relation field', async () => {
		await openPosts();

		expect(screen.queryByRole('combobox', { name: 'Target content type' })).toBeNull();

		await pickType('title', 'relation');

		// A relation saved with no type is a relation to nothing, so the field
		// takes the kind its picker already reads as.
		expect(screen.getByRole('radio', { name: 'Belongs to one' }).getAttribute('aria-checked')).toBe('true');
		expect(screen.getByRole('combobox', { name: 'Target content type' })).toBeTruthy();
	});
});

describe('schema builder relation panel', () => {
	it('says which table the relation writes and what saving it creates', async () => {
		await openPosts();
		await pickType('title', 'relation');
		await pickOption(screen.getByRole('combobox', { name: 'Target content type' }), 'Authors');

		// The engine derives the column from the field name and the table from
		// the schema name, so the panel has to spell both or it is guidance the
		// reader cannot check.
		expect(screen.getByText('Many Posts rows point at one Authors row.')).toBeTruthy();
		expect(screen.getByText('_posts.title_id')).toBeTruthy();
		expect(screen.getByText(/Column title_id on _posts/)).toBeTruthy();
	});

	it('reports an inverse relation the other schema cannot answer', async () => {
		// has_many is read through a belongs_to on the other table that points
		// back here. Nothing in the row that declares it can show whether one
		// exists, which is the whole reason the check is here.
		await openPosts();
		await pickType('title', 'relation');
		await fireEvent.click(screen.getByRole('radio', { name: 'Has many' }));
		await pickOption(screen.getByRole('combobox', { name: 'Target content type' }), 'Authors');

		expect(screen.getByTestId('relation-problems')).toBeTruthy();
		expect(screen.getAllByText(/has no field that belongs to/).length).toBeGreaterThan(0);
	});

	const comments = (...pointing: string[]) => ({
		name: 'comments',
		display_name: 'Comments',
		fields: pointing.map((name) => ({
			id: `f-${name}`,
			name,
			field_type: 'relation',
			relation_type: 'belongs_to',
			relation_to: 'posts',
			required: false,
			unique: false,
			indexed: true,
		})),
	});

	async function hasManyComments(...pointing: string[]) {
		const base = data();
		const view = await openPosts({ schemas: [...(base.schemas as unknown[]), comments(...pointing)] });
		await pickType('title', 'relation');
		await fireEvent.click(screen.getByRole('radio', { name: 'Has many' }));
		await pickOption(screen.getByRole('combobox', { name: 'Target content type' }), 'Comments');
		return view;
	}

	it('asks which field to read when two on the target point back, and saves its key column', async () => {
		const { container } = await hasManyComments('post', 'reply_to');
		expect(screen.getAllByText(/Choose which one this relation reads/).length).toBeGreaterThan(0);

		await pickOption(screen.getByRole('combobox', { name: 'Key field' }), 'reply_to');

		const posted = JSON.parse((container.querySelector('input[name="schema"]') as HTMLInputElement).value);
		const field = posted.fields.find((f: { relation_type?: string }) => f.relation_type === 'has_many');
		expect(field.relation_fk_name).toBe('reply_to_id');
		expect(screen.queryByTestId('relation-problems')).toBeNull();
	});

	it('picks the key itself when one field on the target points back', async () => {
		await hasManyComments('post');
		expect(screen.queryByRole('combobox', { name: 'Key field' })).toBeNull();
		expect(screen.getAllByText('_comments.post_id').length).toBeGreaterThan(0);
	});

	it('never advises removing a field, which would drop its column', async () => {
		const { container } = await hasManyComments('post', 'reply_to');
		expect(container.textContent).not.toMatch(/Remove all but one|until one of them is removed/);
		expect(container.textContent).toMatch(/choose which one this relation reads/i);
	});

	it('adds no child to the form when a warning appears, so the field list keeps its boxes', async () => {
		// Chromium rebuilds a fieldset's layout when a child box is added, and the
		// rebuild leaves every row of a size container inside it without a box:
		// the rows keep their computed style but draw at 0x0. The warning appears
		// inside a block the fieldset already holds.
		const { container } = await openPosts({
			schemas: [...(data().schemas as unknown[]), comments('post', 'reply_to')],
		});
		const fieldset = container.querySelector('fieldset')!;
		const before = [...fieldset.children];
		await pickType('title', 'relation');
		await fireEvent.click(screen.getByRole('radio', { name: 'Has many' }));
		await pickOption(screen.getByRole('combobox', { name: 'Target content type' }), 'Comments');

		expect(screen.getByTestId('relation-problems')).toBeTruthy();
		expect([...fieldset.children]).toEqual(before);
	});

	it('flags nothing while the schema has no relation field', async () => {
		await openPosts();
		expect(screen.queryByTestId('relation-problems')).toBeNull();
	});

	it('offers one way to start a schema, in the page header', async () => {
		// The page header is where every page keeps its primary action, not
		// beside the filter or in the canvas toolbar.
		const { container } = render(SchemaPage, { props: { data: data(), form: null } });
		const buttons = screen.getAllByRole('button', { name: 'New content type' });
		expect(buttons).toHaveLength(1);
		expect(container.querySelector('aside')?.contains(buttons[0])).toBe(false);
	});

	it('folds the list to its header below lg once a schema is open, at once, and brings it back', async () => {
		render(SchemaPage, { props: { data: data(), form: null } });
		expect(screen.queryByRole('button', { name: 'Show the list' })).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: 'Posts' }));
		const rail = document.getElementById('schema-rail') as HTMLElement;
		const folded = () => rail.classList.contains('max-lg:hidden');
		// Rows that travel above the editor move it on every frame, so the list
		// takes its height at once and its rows enter with transform and opacity.
		expect(rail.className).not.toMatch(/transition|grid-rows/);
		for (const c of ['transition-[translate,opacity]', 'duration-base', 'ease-enter', 'starting:opacity-0']) expect(rail.children[0].classList).toContain(c);
		expect(folded()).toBe(true);
		const show = screen.getByRole('button', { name: 'Show the list' });
		expect(show.getAttribute('aria-expanded')).toBe('false');
		await fireEvent.click(show);
		expect(folded()).toBe(false);
		expect(screen.getByRole('button', { name: 'Hide the list' }).getAttribute('aria-expanded')).toBe('true');
		await fireEvent.click(screen.getByRole('button', { name: 'Authors' }));
		expect(folded()).toBe(true);
	});

	it('keeps the list rows inside the column, so a long name truncates', () => {
		// A grid item is as wide as its longest unbroken word unless it may
		// shrink, and a content type name has no break in it, so the rows would
		// run under the pane beside the list. jsdom draws no layout, so the
		// class that lets the item shrink stands in for the measurement.
		render(SchemaPage, { props: { data: data(), form: null } });
		const rail = document.getElementById('schema-rail') as HTMLElement;
		expect(rail.children).toHaveLength(1);
		expect(rail.children[0].classList).toContain('min-w-0');
	});

	it('moves focus to the list toggle when a pick below lg folds the list away', async () => {
		vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }));
		try {
			render(SchemaPage, { props: { data: data(), form: null } });
			const pick = screen.getByRole('button', { name: 'Posts' });
			pick.focus();
			await fireEvent.click(pick);
			await tick();
			await tick();
			expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Show the list' }));
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('leaves focus on the list button when the list stays beside the editor', async () => {
		vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }));
		try {
			render(SchemaPage, { props: { data: data(), form: null } });
			const pick = screen.getByRole('button', { name: 'Posts' });
			pick.focus();
			await fireEvent.click(pick);
			await tick();
			await tick();
			expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Posts' }));
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('opens another content type on its definition, whichever tab the last one showed', async () => {
		// The tab is held by the page, so without a reset a type opened after
		// the API tab, or a new type once it is saved, hid its fields behind it.
		await openPosts();
		await fireEvent.click(screen.getByRole('tab', { name: 'API' }));
		expect(screen.getByRole('tab', { name: 'API' }).getAttribute('aria-selected')).toBe('true');
		await fireEvent.click(screen.getByRole('button', { name: 'Authors' }));
		await tick();
		expect(screen.getByRole('tab', { name: 'Definition' }).getAttribute('aria-selected')).toBe('true');
	});

	it('shows the selected collection its own API, with a request to copy', async () => {
		await openPosts();
		await fireEvent.click(screen.getByRole('tab', { name: 'API' }));
		const paths = screen.getAllByText(/^\/api\/v1\/content\/posts/);
		expect(paths.length).toBeGreaterThanOrEqual(6);
		expect(screen.queryByText(/\{schema\}/)).toBeNull();
		expect(screen.getByRole('button', { name: 'curl', description: 'Copy a curl request for POST /api/v1/content/posts' })).toBeTruthy();
	});

	it('copies a collection request and confirms for a second and a half', async () => {
		const writeText = vi.fn(async (_text: string) => {});
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		await openPosts();
		await fireEvent.click(screen.getByRole('tab', { name: 'API' }));
		vi.useFakeTimers();
		const copy = screen.getByRole('button', { name: 'curl', description: 'Copy a curl request for POST /api/v1/content/posts' });
		const status = copyFrame(copy).querySelector('[aria-live="polite"]')!;

		await fireEvent.click(copy);
		await vi.advanceTimersByTimeAsync(0);
		expect(writeText).toHaveBeenCalledTimes(1);
		expect(writeText.mock.calls[0][0]).toContain('/api/v1/content/posts');
		expect(status.textContent).toBe('Copied');

		await vi.advanceTimersByTimeAsync(1500);
		expect(status.textContent).toBe('');
	});

	it('shows a tooltip on a collection request copy control', async () => {
		await openPosts();
		await fireEvent.click(screen.getByRole('tab', { name: 'API' }));
		const description = 'Copy a curl request for POST /api/v1/content/posts';
		const button = screen.getByRole('button', { name: 'curl', description });
		expect(copyFrame(button).textContent).toContain(description);
		// The name is the word on the button, so the tooltip, which names the
		// route, is read as its description.
		expect(button.hasAttribute('aria-describedby')).toBe(true);
	});

	it('turns off the boxes that do nothing for a relation', async () => {
		// Idx on a relation would index a column that does not exist and fail
		// the save. Req on an inverse kind has no column to make NOT NULL.
		await openPosts();
		const req = () => screen.getByRole('checkbox', { name: 'Required, title' }) as HTMLInputElement;
		const idx = () => screen.getByRole('checkbox', { name: 'Indexed, title' }) as HTMLInputElement;
		expect(req().disabled).toBe(false);
		expect(idx().disabled).toBe(false);

		await pickType('title', 'relation');
		expect(req().disabled).toBe(false);
		expect(idx().disabled).toBe(true);

		await fireEvent.click(screen.getByRole('radio', { name: 'Has many' }));
		expect(req().disabled).toBe(true);
		expect(req().checked).toBe(false);
	});

	it('turns off Idx for a json field and clears it', async () => {
		// MySQL refuses an index on a JSON column and SQL Server cannot key
		// one, so the engine refuses the save. The box says so first.
		await openPosts();
		const idx = () => screen.getByRole('checkbox', { name: 'Indexed, title' }) as HTMLInputElement;
		await fireEvent.click(idx());
		expect(idx().checked).toBe(true);

		await pickType('title', 'json');
		expect(idx().disabled).toBe(true);
		expect(idx().checked).toBe(false);

		await pickType('title', 'text');
		expect(idx().disabled).toBe(false);
	});

	it('adds a relation already typed, with its panel open', async () => {
		// One click has to land the operator in front of the target picker,
		// without a trip through the type picker.
		await openPosts();
		expect(screen.queryByRole('combobox', { name: 'Target content type' })).toBeNull();

		await fireEvent.click(screen.getByRole('button', { name: 'Add relation' }));

		expect(screen.getByRole('radio', { name: 'Belongs to one' }).getAttribute('aria-checked')).toBe('true');
		expect(screen.getByRole('combobox', { name: 'Target content type' })).toBeTruthy();
	});

	it('says how to add one before it says what the kinds do', async () => {
		await openPosts();
		await fireEvent.click(screen.getByRole('button', { name: /How relations work/ }));

		const lead = screen.getByText(/set any field's type to/);
		const table = screen.getByRole('table');
		expect(lead.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});
});

describe('schema builder opening a long content type', () => {
	function longType(lastName = 'f9') {
		return {
			name: 'long',
			display_name: 'Long',
			fields: Array.from({ length: 10 }, (_, i) => ({
				id: `f-${i}`,
				name: i === 9 ? lastName : `f${i}`,
				field_type: 'text',
				required: false,
				unique: false,
				indexed: false,
			})),
		};
	}
	const rowNames = () => [...document.querySelectorAll<HTMLInputElement>('[data-field-row] input[aria-label="Field name"]')].map((i) => i.value);

	function wideWindow() {
		vi.stubGlobal('innerHeight', 900);
		vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }));
	}

	afterEach(() => {
		firstLoad.done = false;
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('draws the rows that fill the window in the click, and the rest and what follows them after the first paint', async () => {
		vi.useFakeTimers();
		firstLoad.done = true;
		wideWindow();
		render(SchemaPage, { props: { data: data({ schemas: [longType()] }), form: null } });
		await fireEvent.click(screen.getByRole('button', { name: 'Long' }));
		expect(rowNames()).toEqual(['f0', 'f1', 'f2', 'f3', 'f4', 'f5']);
		expect(screen.queryByRole('button', { name: 'Add field' })).toBeNull();

		vi.advanceTimersToNextFrame();
		vi.advanceTimersToNextTimer();
		flushSync();
		expect(rowNames()).toEqual(['f0', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9']);
		expect(screen.getByRole('button', { name: 'Add field' })).toBeTruthy();
	});

	it('draws every row when a type opens before the first page has loaded', async () => {
		vi.useFakeTimers();
		wideWindow();
		render(SchemaPage, { props: { data: data({ schemas: [longType()] }), form: null } });
		await fireEvent.click(screen.getByRole('button', { name: 'Long' }));
		expect(rowNames()).toHaveLength(10);
		expect(screen.getByRole('button', { name: 'Add field' })).toBeTruthy();
	});

	it('keeps Add field and what follows the rows when a field is added to a type the first draw held whole', async () => {
		vi.useFakeTimers();
		firstLoad.done = true;
		wideWindow();
		const six = { ...longType(), fields: longType().fields.slice(0, 6) };
		render(SchemaPage, { props: { data: data({ schemas: [six] }), form: null } });
		await fireEvent.click(screen.getByRole('button', { name: 'Long' }));
		expect(rowNames()).toHaveLength(6);
		const add = screen.getByRole('button', { name: 'Add field' });
		add.focus();

		await fireEvent.click(add);
		flushSync();
		expect(rowNames()).toHaveLength(7);
		expect(screen.getByRole('button', { name: 'Add field' })).toBe(add);
		expect(document.activeElement).toBe(add);
		expect(screen.getByTestId('schema-indexes')).toBeTruthy();
	});

	it('drops the rows of the type before at once when another type opens', async () => {
		vi.useFakeTimers();
		firstLoad.done = true;
		vi.stubGlobal('innerHeight', 900);
		vi.stubGlobal('matchMedia', (query: string) => ({ matches: !query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} }));
		// A browser plays each row's exit. This animation never ends, so a row
		// left to fade out stays on the page, as it does for a while in Chrome.
		const original = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
		Object.defineProperty(Element.prototype, 'animate', {
			configurable: true,
			writable: true,
			value: () => ({ onfinish: null, cancel() {}, playState: 'running', currentTime: 0 }),
		});
		try {
			const other = {
				name: 'other',
				display_name: 'Other',
				fields: longType().fields.map((f, i) => ({ ...f, id: `g-${i}`, name: `g${i}` })),
			};
			render(SchemaPage, { props: { data: data({ schemas: [longType(), other] }), form: null } });
			await fireEvent.click(screen.getByRole('button', { name: 'Long' }));
			vi.advanceTimersToNextFrame();
			vi.advanceTimersToNextTimer();
			flushSync();
			expect(rowNames()).toHaveLength(10);

			await fireEvent.click(screen.getByRole('button', { name: 'Other' }));
			flushSync();
			expect(rowNames()).toEqual(['g0', 'g1', 'g2', 'g3', 'g4', 'g5']);
		} finally {
			if (original) Object.defineProperty(Element.prototype, 'animate', original);
			else delete (Element.prototype as { animate?: unknown }).animate;
		}
	});

	it('draws every row before it takes the reader to a problem in a row not drawn yet', async () => {
		vi.useFakeTimers();
		firstLoad.done = true;
		wideWindow();
		render(SchemaPage, { props: { data: data({ schemas: [longType('f0')] }), form: null } });
		await fireEvent.click(screen.getByRole('button', { name: 'Long' }));
		expect(rowNames()).toHaveLength(6);

		await fireEvent.click(screen.getByRole('button', { name: /2 problems/ }));
		const jumps = within(screen.getByTestId('schema-problems')).getAllByRole('button', { name: /f0 is used by more than one field/ });
		await fireEvent.click(jumps[1]);
		await tick();
		await tick();
		expect(rowNames()).toHaveLength(10);
		expect(document.activeElement?.id).toBe('field-name-f-9');
	});
});

describe('schema builder system columns', () => {
	it('removes a column at once and reads the change as unsaved', async () => {
		await openPosts();
		await fireEvent.click(screen.getByRole('button', { name: /Table settings/ }));
		const box = screen.getByRole('checkbox', { name: 'created_at' }) as HTMLInputElement;
		await fireEvent.click(box);
		expect(box.checked).toBe(false);
		expect(screen.getByText('Unsaved changes')).toBeTruthy();
	});

	it('reads as saved again once the box is put back', async () => {
		await openPosts();
		await fireEvent.click(screen.getByRole('button', { name: /Table settings/ }));
		const box = screen.getByRole('checkbox', { name: 'created_at' }) as HTMLInputElement;
		await fireEvent.click(box);
		await fireEvent.click(box);
		expect(screen.getByText('Saved')).toBeTruthy();
	});
});

describe('schema builder saving', () => {
	it('sends a renamed field as a rename, not as a new column', async () => {
		const { container } = await openPosts();
		await fireEvent.input(screen.getByRole('textbox', { name: 'Field name' }), { target: { value: 'headline' } });
		const renames = container.querySelector('form[action="?/save"] input[name="renames"]') as HTMLInputElement;
		expect(JSON.parse(renames.value)).toEqual([{ from: 'title', to: 'headline' }]);
		const original = container.querySelector('form[action="?/save"] input[name="original"]') as HTMLInputElement;
		expect(original.value).toBe('posts');
	});

	it('names what blocks a save and keeps Save off until it is fixed', async () => {
		await openPosts();
		await fireEvent.click(screen.getByRole('button', { name: 'Add field' }));
		expect(screen.getByRole('button', { name: /1 problem/ })).toBeTruthy();
		expect((screen.getByRole('button', { name: /^Save/ }) as HTMLButtonElement).disabled).toBe(true);
		await fireEvent.click(screen.getByRole('button', { name: /1 problem/ }));
		const list = screen.getByTestId('schema-problems');
		expect(list.textContent).toContain('New text field, row 2');
		expect(list.textContent).toContain('Enter a field name.');
	});

	it('takes the reader from a problem to the control that fixes it', async () => {
		await openPosts();
		await fireEvent.click(screen.getByRole('button', { name: 'Add relation' }));
		await fireEvent.click(screen.getByRole('button', { name: /2 problems/ }));
		const list = screen.getByTestId('schema-problems');
		expect(list.textContent).toContain('New relation field, row 2');
		expect(list.textContent).toContain('Choose the content type this relation points at.');
		await fireEvent.click(screen.getByRole('button', { name: /Choose the content type this relation points at/ }));
		await new Promise((r) => setTimeout(r, 0));
		expect(screen.queryByTestId('schema-problems')).toBeNull();
		expect(document.activeElement?.id).toMatch(/^relation-target-/);
		expect(document.activeElement?.getAttribute('aria-invalid')).toBe('true');
	});

	it('shows the Definition tab before it takes the reader to a problem', async () => {
		await openPosts();
		await fireEvent.click(screen.getByRole('button', { name: 'Add relation' }));
		await fireEvent.click(screen.getByRole('tab', { name: 'API' }));
		expect(screen.queryByRole('button', { name: 'Add relation' })).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: /2 problems/ }));
		await fireEvent.click(screen.getByRole('button', { name: /Choose the content type this relation points at/ }));
		await new Promise((r) => setTimeout(r, 0));
		expect(screen.getByRole('tab', { name: 'Definition' }).getAttribute('aria-selected')).toBe('true');
		expect(document.activeElement?.id).toMatch(/^relation-target-/);
	});

	it('disables Save with nothing to save, as the flow editor does', async () => {
		await openPosts();
		expect((screen.getByRole('button', { name: /^Save/ }) as HTMLButtonElement).disabled).toBe(true);
		await fireEvent.input(screen.getByRole('textbox', { name: 'Field name' }), { target: { value: 'headline' } });
		expect((screen.getByRole('button', { name: /^Save/ }) as HTMLButtonElement).disabled).toBe(false);
	});

	it('undoes an edit back to the saved state', async () => {
		await openPosts();
		await fireEvent.click(screen.getByRole('button', { name: 'Add field' }));
		expect(screen.getAllByRole('textbox', { name: 'Field name' })).toHaveLength(2);
		await fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
		expect(screen.getAllByRole('textbox', { name: 'Field name' })).toHaveLength(1);
		expect(screen.getByText('Saved')).toBeTruthy();
	});

	it('keeps the field rows on screen through a save, so none fades out and back', async () => {
		const fields = [
			{ id: 'f-title', name: 'title', field_type: 'text', required: true, unique: false, indexed: false },
			{ id: 'f-body', name: 'body', field_type: 'text', required: false, unique: false, indexed: false },
		];
		await openPosts({ schemas: [{ name: 'posts', display_name: 'Posts', fields }] });
		await fireEvent.input(screen.getAllByRole('textbox', { name: 'Field name' })[1], { target: { value: 'summary' } });
		const watch = watchTransitions();
		const submit = forms.handlers.get('?/save') as SubmitFunction;
		const input = {
			action: new URL('http://localhost/admin/schema?/save'),
			formData: new FormData(),
			formElement: document.createElement('form'),
		};
		const after = await submit({ ...input, controller: new AbortController(), submitter: null, cancel: vi.fn() });
		// The engine answers with the definition it stored, which carries no client ids.
		const stored = { name: 'posts', display_name: 'Posts', fields: fields.map(({ id: _, ...f }, i) => (i === 1 ? { ...f, name: 'summary' } : f)) };
		await (after as (o: unknown) => Promise<void>)({
			...input,
			update: vi.fn(async () => {}),
			result: { type: 'success', status: 200, data: { scope: 'save', saved: stored } },
		});
		await tick();
		watch.stop();
		expect(screen.getAllByRole('textbox', { name: 'Field name' }).map((f) => (f as HTMLInputElement).value)).toEqual(['title', 'summary']);
		expect(watch.left.filter((el) => el.matches('[data-field-row]'))).toEqual([]);
	});

	const owned = { name: 'posts', display_name: 'Posts', with_owner: true, fields: [{ id: 'f-title', name: 'title', field_type: 'text', required: true, unique: false, indexed: false }] };

	/** Answers the form at `action` through the page's own submit handler. */
	async function answer(action: string, result: unknown) {
		const submit = forms.handlers.get(action) as SubmitFunction;
		const input = { action: new URL(`http://localhost/admin/schema${action}`), formData: new FormData(), formElement: document.createElement('form') };
		const after = await submit({ ...input, controller: new AbortController(), submitter: null, cancel: vi.fn() });
		await (after as (o: unknown) => Promise<void>)({ ...input, update: vi.fn(async () => {}), result });
		await tick();
	}

	it('asks before a save that loses every owner, and saves at once when it starts recording them', async () => {
		const submitted: (string | null)[] = [];
		const sent = vi.spyOn(HTMLFormElement.prototype, 'requestSubmit').mockImplementation(function (this: HTMLFormElement) {
			submitted.push(this.getAttribute('action'));
		});
		try {
			await openPosts({ schemas: [owned] });
			await fireEvent.click(screen.getByRole('button', { name: /Table settings/ }));
			await fireEvent.click(screen.getByRole('checkbox', { name: 'Record the owner of each entry' }));
			await fireEvent.click(screen.getByRole('button', { name: /^Save/ }));
			expect(submitted).toEqual(['?/preview']);
			await answer('?/preview', { type: 'success', status: 200, data: { scope: 'preview', statements: [] } });
			expect(screen.getByTestId('save-risk').textContent).toContain("every entry's owner is lost for good");
			await fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }));
			expect(submitted).toEqual(['?/preview', '?/save']);

			cleanup();
			submitted.length = 0;
			await openPosts();
			await fireEvent.click(screen.getByRole('button', { name: /Table settings/ }));
			await fireEvent.click(screen.getByRole('checkbox', { name: 'Record the owner of each entry' }));
			await fireEvent.click(screen.getByRole('button', { name: /^Save/ }));
			expect(submitted).toEqual(['?/save']);
		} finally {
			sent.mockRestore();
		}
	});

	it('shows why a save with an owner was refused and keeps the edit', async () => {
		await openPosts();
		await fireEvent.click(screen.getByRole('button', { name: /Table settings/ }));
		const box = screen.getByRole('checkbox', { name: 'Record the owner of each entry' }) as HTMLInputElement;
		await fireEvent.click(box);
		const error = 'A content type that keeps an owner on each entry cannot be open to public delivery, which cannot tell whose entries a visitor may see. Turn off with_owner or public_delivery.';
		await answer('?/save', { type: 'failure', status: 422, data: { scope: 'save', error } });
		expect(screen.getByTestId('save-error').textContent).toContain(error);
		expect(box.checked).toBe(true);
		expect(screen.getByText('Unsaved changes')).toBeTruthy();
	});

	it('says a delete was not made when the session ended, and links to the sign-in page', async () => {
		await openPosts();
		await answer('?/delete', { type: 'redirect', status: 303, location: '/login' });
		const said = screen.getByTestId('save-error');
		expect(said.textContent).toContain(SIGN_IN_AGAIN);
		expect(within(said).getByRole('link').getAttribute('href')).toBe('/login');
		expect(screen.getByRole('button', { name: 'Delete content type posts' })).toBeTruthy();
	});

	it('says in a toast that the session ended before a diagram layout was saved', async () => {
		const said = vi.spyOn(toast, 'error');
		render(SchemaPage, { props: { data: data(), form: null } });
		await answer('?/saveLayout', { type: 'redirect', status: 303, location: '/login' });
		expect(said).toHaveBeenCalledWith(SIGN_IN_AGAIN);
		said.mockRestore();
	});

	it('moves a saved table only through Rename', async () => {
		await openPosts();
		const name = screen.getByLabelText('Machine name') as HTMLInputElement;
		expect(name.readOnly).toBe(true);
		expect(screen.getByRole('button', { name: /Rename/ })).toBeTruthy();
	});
});

describe('schema builder for a role that cannot write', () => {
	it('shows the definitions without a control that ends in a 403', async () => {
		render(SchemaPage, { props: { data: data({ canWrite: false }), form: null } });
		expect(screen.queryByRole('button', { name: /New content type/ })).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: 'Posts' }));
		expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Add field' })).toBeNull();
		expect((screen.getByRole('textbox', { name: 'Field name' }) as HTMLInputElement).readOnly).toBe(true);
		expect(screen.getByText('Only an admin or a super admin can change content types.')).toBeTruthy();
	});
});

describe('schema builder localization flag', () => {
	it('offers no localization box for a schema that does not carry it', async () => {
		await openPosts();
		expect(screen.queryByRole('checkbox', { name: /localization/ })).toBeNull();
	});

	it('offers none for a new schema either', async () => {
		render(SchemaPage, { props: { data: data(), form: null } });
		await fireEvent.click(screen.getByRole('button', { name: /New content type/ }));
		expect(screen.getByRole('checkbox', { name: 'created_at' })).toBeTruthy();
		expect(screen.queryByRole('checkbox', { name: /localization/ })).toBeNull();
	});

	it('shows the flag read-only on a schema that carries it', async () => {
		const view = render(SchemaPage, {
			props: {
				data: data({
					schemas: [{ name: 'pages', display_name: 'Pages', with_localization: true, fields: [] }],
				}),
				form: null,
			},
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Pages' }));
		await fireEvent.click(screen.getByRole('button', { name: /Table settings/ }));
		const box = screen.getByRole('checkbox', { name: /localization/ }) as HTMLInputElement;
		expect(box.checked).toBe(true);
		expect(box.disabled).toBe(false);
		expect(box.getAttribute('aria-readonly')).toBe('true');
		expect(view.container.textContent).toContain('Not used. Translations are stored per entry and locale.');
		// The planned column stays listed with a note that nothing reads it, so
		// nobody takes the row for a column in use.
		expect(screen.getByText('_locale')).toBeTruthy();
		expect(view.container.textContent).toContain('This column is not used.');
	});
});

describe('schema builder rail', () => {
	it('narrows the list to the schemas that match the filter', async () => {
		render(SchemaPage, { props: { data: data(), form: null } });

		await fireEvent.input(screen.getByPlaceholderText('Filter content types'), {
			target: { value: 'auth' },
		});

		expect(screen.getByRole('button', { name: 'Authors' })).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Posts' })).toBeNull();
	});

	it('offers a way out when the filter matches nothing', async () => {
		render(SchemaPage, { props: { data: data(), form: null } });

		await fireEvent.input(screen.getByPlaceholderText('Filter content types'), {
			target: { value: 'nothing' },
		});

		expect(screen.getByText('No content types match this filter.')).toBeTruthy();
	});

	// A computed style read while the click builds the editor makes a browser
	// recalculate the style of the whole page before the click can paint.
	it('reads no computed style while a click opens a content type', async () => {
		render(SchemaPage, { props: { data: data(), form: null } });
		const posts = screen.getByRole('button', { name: 'Posts' });
		const reads = vi.spyOn(window, 'getComputedStyle');
		try {
			await fireEvent.click(posts);
			expect(reads).not.toHaveBeenCalled();
		} finally {
			reads.mockRestore();
		}
		expect(screen.getByRole('combobox', { name: 'Type, title' })).toBeTruthy();
	});
});

describe('schema builder drag zone', () => {
	it('keeps a keystroke aimed at a control out of the row that carries it', async () => {
		await openPosts();

		const name = screen.getByRole('textbox', { name: 'Field name' });
		const row = name.closest('[role="listitem"]');
		expect(row).not.toBeNull();

		// svelte-dnd-action listens on the row and reads Space as "pick this up".
		// The page stops the key on the element around the controls, so a row
		// listener of our own stands in for the library's here.
		let reached = 0;
		row?.addEventListener('keydown', () => (reached += 1));

		await fireEvent.keyDown(name, { key: ' ' });
		expect(reached).toBe(0);

		await fireEvent.keyDown(screen.getByRole('checkbox', { name: 'Required, title' }), { key: ' ' });
		expect(reached).toBe(0);

		// The row itself still hears the key, which is what makes a keyboard drag
		// possible at all.
		await fireEvent.keyDown(row as Element, { key: ' ' });
		expect(reached).toBe(1);
	});

	it('gives every draggable row a stable id', async () => {
		await openPosts();

		const name = screen.getByRole('textbox', { name: 'Field name' });
		expect(name.getAttribute('name')).toBe('field-name-f-title');
	});
});

/*
 * The shell's own 224px sidebar arrives at md:, and a list docked beside the
 * editor from there would leave it 256px at one pixel over the breakpoint. The
 * list stacks over the editor until lg:, and from there it is the shared
 * resizable aside at whatever width the viewer last gave it.
 */
describe('the content type list beside the editor', () => {
	function aside() {
		render(SchemaPage, { props: { data: data(), form: null } });
		return screen.getByTestId('schema-list');
	}

	it('stacks over the editor until lg: and docks at the remembered width from there', () => {
		const classes = aside().className.split(/\s+/);
		expect(classes).toContain('border-b');
		expect(classes).toContain('lg:border-b-0');
		expect(classes).toContain('lg:w-(--panel-w)');
		expect(classes.some((c) => /^(md|lg|xl):w-\d+$/.test(c))).toBe(false);
	});

	it('gives a phone the whole height for the list until a content type is open', async () => {
		render(SchemaPage, { props: { data: data(), form: null } });
		const empty = screen.getByText('No content type selected').closest('[data-testid="schema-editor"]') as HTMLElement;
		expect(empty.classList).toContain('max-lg:hidden');
		expect(screen.getByTestId('schema-list').classList).toContain('flex-1');
	});

	it('drags, locks and collapses like the flow editor\'s panels', () => {
		aside();
		expect(screen.getByTestId('schema-list-handle').getAttribute('aria-label')).toBe('Resize Content types');
		expect(screen.getByRole('button', { name: 'Lock Content types width' })).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Collapse Content types' })).toBeTruthy();
	});

	it('keeps the filter on the list it narrows, and draws no view switch without a diagram', () => {
		render(SchemaPage, { props: { data: data(), form: null } });
		expect(screen.getByTestId('schema-list').contains(screen.getByPlaceholderText('Filter content types'))).toBe(true);
		expect(screen.queryByRole('radio', { name: 'Canvas' })).toBeNull();
	});

	it('puts the view switch in the toolbar when the build carries a diagram', () => {
		seam.diagram = true;
		try {
			const { container } = render(SchemaPage, { props: { data: data(), form: null } });
			const toolbar = container.querySelector('[role="toolbar"]') as HTMLElement;
			expect(toolbar.contains(screen.getByRole('radio', { name: 'Canvas' }))).toBe(true);
			expect(toolbar.contains(screen.getByRole('radio', { name: 'List' }))).toBe(true);
		} finally {
			seam.diagram = false;
		}
	});
});

const presets = [
	{
		id: 'notes',
		name: 'Notes',
		description: 'Short notes on any content, with tags.',
		schemas: [
			{ name: 'notes', fields: [{ name: 'body', field_type: 'text', required: true, unique: false, indexed: false }] },
			{ name: 'note_tags', fields: [] },
		],
	},
	{
		id: 'surveys',
		name: 'Surveys',
		description: 'Survey definitions and the responses they collect.',
		schemas: [
			{ name: 'surveys', fields: [] },
			{ name: 'survey_responses', fields: [] },
		],
	},
];

describe('schema builder presets', () => {
	it('offers a preset from the empty state and lists what each one creates', async () => {
		render(SchemaPage, { props: { data: data({ schemas: [], rowCounts: {}, presets }), form: null } });

		expect(screen.getByText('No content types yet')).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: 'Use a preset' }));

		expect(screen.getByRole('heading', { name: 'Notes' })).toBeTruthy();
		expect(screen.getByText('Short notes on any content, with tags.')).toBeTruthy();
		const created = screen.getByRole('list', { name: 'Content types Notes creates' });
		expect([...created.querySelectorAll('code')].map((c) => c.textContent)).toEqual(['notes', 'note_tags']);
		expect(screen.getAllByRole('button', { name: 'Create' })).toHaveLength(2);
		const form = screen.getAllByRole('button', { name: 'Create' })[1].closest('form');
		expect(form?.getAttribute('action')).toBe('?/preset');
		expect((form?.querySelector('input[name="id"]') as HTMLInputElement).value).toBe('surveys');
	});

	it('keeps the offer out of an empty state when the engine ships no presets', () => {
		render(SchemaPage, { props: { data: data({ schemas: [], rowCounts: {} }), form: null } });

		expect(screen.getByText('No content types yet')).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Use a preset' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Presets' })).toBeNull();
	});

	it('opens the gallery from the header when schemas exist', async () => {
		render(SchemaPage, { props: { data: data({ presets }), form: null } });

		await fireEvent.click(screen.getByRole('button', { name: 'Presets' }));
		expect(screen.getByRole('heading', { name: 'Surveys' })).toBeTruthy();
	});

	it('says why the gallery is empty when the presets could not be read', async () => {
		render(SchemaPage, {
			props: { data: data({ presetsGate: { state: 'unavailable' } }), form: null },
		});

		await fireEvent.click(screen.getByRole('button', { name: 'Presets' }));
		expect(screen.getByText(/so presets did not load/)).toBeTruthy();
		expect(screen.queryByText('No presets')).toBeNull();
		expect(screen.queryByRole('button', { name: 'Create' })).toBeNull();
	});

	it('shows a refusal under the preset it belongs to', async () => {
		render(SchemaPage, {
			props: {
				data: data({ presets }),
				form: { action: 'preset', error: 'schema notes already exists', preset: 'notes' },
			},
		});

		await fireEvent.click(screen.getByRole('button', { name: 'Presets' }));
		const [notes, surveys] = [...screen.getByTestId('preset-gallery').children];
		expect(notes.textContent).toContain('schema notes already exists');
		expect(surveys.textContent).not.toContain('already exists');
		// The drawer stays open: the refusal reads beside the card it names.
		expect(screen.getAllByRole('button', { name: 'Create' })).toHaveLength(2);
	});

	it('offers saving a preset only where the plugin accepts one', async () => {
		render(SchemaPage, { props: { data: data({ presets, canSavePresets: false }), form: null } });
		await fireEvent.click(screen.getByRole('button', { name: 'Presets' }));
		expect(screen.getByTestId('preset-save-locked')).toBeTruthy();
		expect(screen.queryByText('Save a preset from a URL or a file')).toBeNull();
		cleanup();

		render(SchemaPage, { props: { data: data({ presets, canSavePresets: true }), form: null } });
		await fireEvent.click(screen.getByRole('button', { name: 'Presets' }));
		expect(screen.queryByTestId('preset-save-locked')).toBeNull();
		expect(screen.getByText('Save a preset from a URL or a file')).toBeTruthy();
	});

	it('names the schemas a preset created once they are in the list', async () => {
		render(SchemaPage, {
			props: {
				data: data({ presets }),
				form: { preset: 'notes', created: ['notes', 'note_tags'] },
			},
		});

		expect(await screen.findByText('Preset created')).toBeTruthy();
		expect(screen.getByText(/Created 2 content types: notes, note_tags/)).toBeTruthy();
	});
});

describe('schema builder rail at scale', () => {
	it('draws a page of schemas and offers the rest', async () => {
		const many = Array.from({ length: 150 }, (_, i) => ({ name: `s${i}`, display_name: `S${i}`, fields: [] }));
		render(SchemaPage, { props: { data: data({ schemas: many, rowCounts: {} }), form: null } });
		const rail = screen.getByTestId('schema-list');
		expect(rail.querySelectorAll('button[aria-label^="S"]')).toHaveLength(100);
		await fireEvent.click(screen.getByRole('button', { name: 'Show 50 more of 50' }));
		expect(rail.querySelectorAll('button[aria-label^="S"]')).toHaveLength(150);
	});

	it('paints the list before the row counts arrive, then shows them', async () => {
		let resolve!: (v: Record<string, number>) => void;
		const counts = new Promise<Record<string, number>>((r) => (resolve = r));
		render(SchemaPage, { props: { data: data({ rowCounts: counts }), form: null } });
		expect(screen.getByRole('button', { name: 'Posts' }).textContent).not.toMatch(/rows/);
		resolve({ posts: 12 });
		await counts;
		await new Promise((r) => setTimeout(r, 0));
		expect(screen.getByRole('button', { name: 'Posts' }).textContent).toMatch(/12 rows/);
	});
});

describe('schema builder history and transfer', () => {
	it('shows a saved table its history to a super admin only', async () => {
		const { unmount } = render(SchemaPage, { props: { data: data({ isSuperAdmin: true }), form: null } });
		await fireEvent.click(screen.getByRole('button', { name: 'Posts' }));
		expect(screen.getByRole('tab', { name: /History/ })).toBeTruthy();
		unmount();

		render(SchemaPage, { props: { data: data({ isSuperAdmin: false }), form: null } });
		await fireEvent.click(screen.getByRole('button', { name: 'Posts' }));
		expect(screen.queryByRole('tab', { name: /History/ })).toBeNull();
	});

	it('offers export to an admin and import to a super admin', async () => {
		const { unmount } = render(SchemaPage, { props: { data: data({ isSuperAdmin: false }), form: null } });
		await fireEvent.click(screen.getByRole('button', { name: 'Import and export' }));
		expect(screen.getByRole('menuitem', { name: /Export as YAML/ })).toBeTruthy();
		expect(screen.queryByRole('menuitem', { name: /^Import$/ })).toBeNull();
		unmount();

		render(SchemaPage, { props: { data: data({ isSuperAdmin: true }), form: null } });
		await fireEvent.click(screen.getByRole('button', { name: 'Import and export' }));
		await fireEvent.click(screen.getByRole('menuitem', { name: /^Import$/ }));
		expect(screen.getByRole('button', { name: 'Check' })).toBeTruthy();
		expect((screen.getByRole('button', { name: 'Check' }) as HTMLButtonElement).disabled).toBe(true);
	});

	it('draws a failed export on the page in the console\'s words', async () => {
		const fetch = vi.fn(async () => Response.json({ message: 'An invalid response was received from the upstream server' }, { status: 502 }));
		vi.stubGlobal('fetch', fetch);
		try {
			render(SchemaPage, { props: { data: data({ isSuperAdmin: false }), form: null } });
			await fireEvent.click(screen.getByRole('button', { name: 'Import and export' }));
			await fireEvent.click(screen.getByRole('menuitem', { name: /Export as JSON/ }));
			expect(await screen.findByText('Could not export the content types. Try again.')).toBeTruthy();
			expect(fetch).toHaveBeenCalledWith('/admin/schema/export?format=json', { headers: { accept: 'application/json' } });
		} finally {
			vi.unstubAllGlobals();
		}
	});
});

describe('schema builder localized mark', () => {
	function localizedTitle(overrides: Record<string, unknown> = {}) {
		const d = data();
		const posts = (d.schemas as unknown as { fields: Record<string, unknown>[] }[])[0];
		posts.fields[0] = { ...posts.fields[0], localized: true, ...overrides };
		return d;
	}

	async function openLocalizedPosts(overrides: Record<string, unknown> = {}) {
		render(SchemaPage, { props: { data: localizedTitle(overrides), form: null } });
		await fireEvent.click(screen.getByRole('button', { name: 'Posts' }));
	}

	const box = () => screen.getByRole('checkbox', { name: 'Translated per locale, title' }) as HTMLInputElement;

	it('clears the mark and says why when the type changes to one that cannot carry it', async () => {
		await openLocalizedPosts();
		expect(box().checked).toBe(true);

		await pickType('title', 'number');

		expect(box().checked).toBe(false);
		expect(box().disabled).toBe(true);
		expect(screen.getByText(/No longer translated per locale\. A number field/)).toBeTruthy();
	});

	it('keeps the mark and shows no note when the field stays localizable', async () => {
		await openLocalizedPosts();

		await pickType('title', 'rich_text');

		expect(box().checked).toBe(true);
		expect(box().disabled).toBe(false);
		expect(screen.queryByText(/No longer translated per locale/)).toBeNull();
	});

	it('drops the note once the field can carry the mark again', async () => {
		await openLocalizedPosts();
		await pickType('title', 'number');
		await pickType('title', 'text');

		expect(box().disabled).toBe(false);
		expect(screen.queryByText(/No longer translated per locale/)).toBeNull();
	});

	it('disables the box on a unique field and says it is a key', async () => {
		await openLocalizedPosts({ unique: true, localized: false });

		expect(box().disabled).toBe(true);
		expect(box().closest('[title]')?.getAttribute('title')).toContain('key');
	});
});

describe('schema builder failures stay with their action', () => {
	it('keeps a failed preset delete out of the cards that create', async () => {
		const saved = [{ ...presets[0], source: 'saved' }, presets[1]];
		render(SchemaPage, {
			props: {
				data: data({ presets: saved }),
				form: { action: 'deletePreset', error: 'The preset could not be deleted.', preset: saved[0].id },
			} as never,
		});

		await fireEvent.click(screen.getByRole('button', { name: 'Presets' }));
		const [first] = [...screen.getByTestId('preset-gallery').children];
		expect(first.textContent).not.toContain('could not be deleted');
		expect(screen.getByText('The preset could not be deleted.')).toBeTruthy();
	});
});

describe('schema builder read failures', () => {
	it('says the list could not be read and offers no new schema over it', () => {
		render(SchemaPage, {
			props: { data: data({ schemas: [], loadGate: { state: 'unavailable' } }), form: null },
		});
		expect(screen.getByText(/so content types did not load/)).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'New content type' })).toBeNull();
		expect(screen.queryByText('No content types yet')).toBeNull();
	});
});

describe('schema builder relation kind', () => {
	it('names the cardinality the short label leaves out', async () => {
		await openPosts();
		await pickType('title', 'relation');
		await pickOption(screen.getByRole('combobox', { name: 'Target content type' }), 'Authors');
		const facts = screen.getByTestId(/^relation-panel-/).querySelector('dl') as HTMLElement;
		expect(facts.textContent).toContain('Cardinality');
		expect(facts.textContent).toContain('many to one');
	});

	it('ties a problem with the kind to its radio group and focuses the chosen radio from the problem list', async () => {
		await openPosts();
		await pickType('title', 'relation');
		await fireEvent.click(screen.getByRole('radio', { name: 'Has many' }));
		await pickOption(screen.getByRole('combobox', { name: 'Target content type' }), 'Posts');
		await fireEvent.click(screen.getByRole('radio', { name: 'Belongs to one' }));

		const group = screen.getByRole('radiogroup', { name: 'Relation' });
		const describedBy = group.getAttribute('aria-describedby') ?? '';
		expect(document.getElementById(describedBy)?.textContent).toContain('has to be Has many');

		await fireEvent.click(screen.getByRole('button', { name: /problem/ }));
		const jump = [...document.querySelectorAll<HTMLButtonElement>('[data-problem]')].find((b) =>
			(b.textContent ?? '').includes('has to be Has many'),
		) as HTMLButtonElement;
		await fireEvent.click(jump);
		await new Promise((r) => setTimeout(r, 0));
		expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Belongs to one' }));
	});
});

describe('schema builder over a failed list read', () => {
	it('offers no import beside a list it could not read', async () => {
		render(SchemaPage, {
			props: { data: data({ schemas: [], isSuperAdmin: true, loadGate: { state: 'unavailable' } }), form: null },
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Import and export' }));
		expect(screen.getByRole('menuitem', { name: /Export as YAML/ })).toBeTruthy();
		expect(screen.queryByRole('menuitem', { name: /^Import$/ })).toBeNull();
	});

	it('says only that the role was refused when an editor cannot read the list', () => {
		render(SchemaPage, {
			props: { data: data({ schemas: [], canWrite: false, loadGate: { state: 'forbidden' } }), form: null },
		});
		expect(screen.getByText(/Your role cannot open content types/)).toBeTruthy();
		expect(screen.queryByText(/Your role can view content types/)).toBeNull();
	});
});

describe('schema builder transports', () => {
	it('lays out each transport as its four modes side by side', async () => {
		await openPosts();
		await fireEvent.click(screen.getByRole('button', { name: /Table settings/ }));
		const rest = screen.getByRole('radiogroup', { name: 'REST' });
		expect([...rest.querySelectorAll('[role=radio], input[type=radio]')].length).toBe(4);
		expect(screen.getByRole('radiogroup', { name: 'GraphQL' })).toBeTruthy();
		expect(screen.queryByRole('combobox', { name: 'REST' })).toBeNull();
		expect(document.getElementById(rest.getAttribute('aria-describedby') ?? '')?.textContent).toBe('The content API.');
	});
});

describe('heading outline', () => {
	// A collapsed list hides its header from lg up through the stylesheet,
	// which the test document does not apply, so the test hides it the same way.
	async function canvasWithListCollapsed(overrides: Record<string, unknown>) {
		const view = render(SchemaPage, { props: { data: data(overrides), form: null } });
		await fireEvent.click(screen.getByRole('radio', { name: 'Canvas' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Collapse Content types' }));
		for (const el of view.container.querySelectorAll('.lg\\:hidden')) el.setAttribute('hidden', '');
		return view;
	}

	for (const [state, overrides] of [
		['the license leaves the canvas out', { canvas: { licensed: false } }],
		['the canvas read is refused for the license', { canvasGate: { state: 'locked', upgradeUrl: '' } }],
	] as const) {
		it(`keeps the canvas notice one level under the title with the list collapsed when ${state}`, async () => {
			seam.diagram = true;
			seam.canvas = {};
			try {
				const { container } = await canvasWithListCollapsed(overrides);
				expect(container.querySelector('[data-testid="not-enabled"]')).toBeTruthy();
				expect(outlineSkips(container)).toEqual([]);
			} finally {
				seam.diagram = false;
				seam.canvas = null;
			}
		});
	}
});

describe('schema builder field catalog', () => {
	/** A definition as the engine answers it, with every key of the field catalog and no client ids. */
	const stored = () => ({
		name: 'orders',
		display_name: 'Orders',
		format_version: 1,
		fields: [
			{ name: 'id', field_type: 'uid', required: true, unique: true, indexed: true, system: true },
			{ name: 'title', field_type: 'text', required: true, unique: false, indexed: false, options: ['draft', 'live'], default: 'draft', read_only: true },
			{ name: 'code', field_type: 'integer', required: false, unique: false, indexed: false },
			{ name: 'slug', field_type: 'slug', required: false, unique: true, indexed: false, source: 'title' },
			{
				name: 'lines',
				field_type: 'json',
				required: false,
				unique: false,
				indexed: false,
				repeatable: true,
				fields: [
					{ name: 'sku', field_type: 'text', required: true, unique: false, indexed: false, options: ['a1', 'b2'], validation: [{ rule: 'regex', value: '^[a-z0-9]+$' }] },
					{ name: 'meta', field_type: 'json', required: false, unique: false, indexed: false, fields: [{ name: 'note', field_type: 'text', required: false, unique: false, indexed: false }] },
				],
			},
		],
		indexes: [{ fields: ['title', 'code'], unique: true }],
	});

	async function openOrders() {
		const view = render(SchemaPage, { props: { data: data({ schemas: [stored()] }), form: null } });
		await fireEvent.click(screen.getByRole('button', { name: 'Orders' }));
		return view;
	}

	const posted = (container: HTMLElement) => JSON.parse((container.querySelector('form[action="?/save"] input[name="schema"]') as HTMLInputElement).value);

	it('sends back exactly the definition it loaded when nothing was edited', async () => {
		const { container } = await openOrders();
		expect(screen.getByText('Saved')).toBeTruthy();
		expect(posted(container)).toEqual(stored());
	});

	/** Hands the page the engine's answer to a save, as the form's submit handler receives it. */
	const refuse = (error: string) => answerSave({ type: 'failure', status: 422, data: { scope: 'save', error } });

	async function answerSave(result: unknown) {
		const submit = forms.handlers.get('?/save') as SubmitFunction;
		const input = { action: new URL('http://localhost/admin/schema?/save'), formData: new FormData(), formElement: document.createElement('form') };
		const after = await submit({ ...input, controller: new AbortController(), submitter: null, cancel: vi.fn() });
		await (after as (o: unknown) => Promise<void>)({
			...input,
			update: vi.fn(async () => {}),
			result,
		});
		await tick();
	}

	it('claims nothing about a save whose answer was lost', async () => {
		await openOrders();
		await answerSave({ type: 'error', error: { message: 'Failed to fetch' } });
		expect(screen.getByText('Check whether your change was saved, then try again.')).toBeTruthy();
	});

	it('keeps the edits when the session ended before a save, and links to the sign-in page', async () => {
		const { container } = await openOrders();
		await fireEvent.input(screen.getByLabelText('Display name'), { target: { value: 'Late orders' } });
		const location = '/login?ended=1&next=%2Fadmin%2Fschema';
		await answerSave({ type: 'redirect', status: 303, location });

		const said = screen.getByTestId('save-error');
		expect(said.textContent).toContain('Your session ended. Nothing was saved.');
		const link = within(said).getByRole('link', { name: 'Sign in again in a new tab' });
		expect(link.getAttribute('href')).toBe(location);
		expect(link.getAttribute('target')).toBe('_blank');
		expect(posted(container).display_name).toBe('Late orders');
		expect(screen.getByText('Unsaved changes')).toBeTruthy();

		await answerSave({ type: 'error', error: { status: 401, message: 'Your session ended. Sign in again.' } });
		expect(screen.getByTestId('save-error').textContent).toContain('Your session ended. Nothing was saved.');

		await answerSave({ type: 'failure', status: 422, data: { scope: 'save', error: 'The name is taken.' } });
		expect(within(screen.getByTestId('save-error')).queryByRole('link')).toBeNull();
	});

	it('sends back what it loaded after every new control is opened, left and set back', async () => {
		const { container } = await openOrders();
		const touch = async (el: HTMLElement) => {
			await fireEvent.focus(el);
			await fireEvent.blur(el);
		};
		for (const name of [...screen.getAllByRole('textbox', { name: /^Field name/ })]) await touch(name);

		await fireEvent.click(screen.getByRole('button', { name: 'Help text and options, title' }));
		const options = screen.getByRole('textbox', { name: 'Options' }) as HTMLTextAreaElement;
		await fireEvent.focus(options);
		await fireEvent.input(options, { target: { value: options.value } });
		await fireEvent.blur(options);

		await pickType('title', 'text');
		await pickOption(screen.getByRole('combobox', { name: 'Built from' }), 'title');
		await pickOption(screen.getByRole('combobox', { name: 'Type, lines.sku' }), 'text');

		for (const box of [
			screen.getAllByRole('checkbox', { name: /^Repeatable/ })[0],
			screen.getByRole('checkbox', { name: 'Required, lines.sku' }),
			screen.getByRole('checkbox', { name: 'Unique, index 1' }),
			screen.getByRole('checkbox', { name: 'Read-only, title' }),
		]) {
			await fireEvent.click(box);
			await fireEvent.click(box);
		}

		await fireEvent.keyDown(screen.getByRole('button', { name: 'Move title' }), { key: 'ArrowDown', altKey: true });
		await fireEvent.keyDown(screen.getByRole('button', { name: 'Move title' }), { key: 'ArrowUp', altKey: true });

		expect(posted(container)).toEqual(stored());
		expect(screen.getByText('Saved')).toBeTruthy();
	});

	it('lands a refusal three levels deep on the field it names', async () => {
		await openOrders();
		await refuse('invalid content type: field "lines.meta.note": validation error: a field inside a json field takes no default');
		const name = screen.getByRole('textbox', { name: 'Field name, in lines.meta' });
		expect((name as HTMLInputElement).value).toBe('note');
		expect(name.getAttribute('aria-invalid')).toBe('true');
		expect(document.activeElement).toBe(name);
	});

	it('lands a save refusal on the control it names, a field inside a json field included', async () => {
		await openOrders();
		await fireEvent.input(screen.getAllByRole('textbox', { name: 'Field name, in lines' })[0], { target: { value: 'part' } });
		const submit = forms.handlers.get('?/save') as SubmitFunction;
		const input = { action: new URL('http://localhost/admin/schema?/save'), formData: new FormData(), formElement: document.createElement('form') };
		const after = await submit({ ...input, controller: new AbortController(), submitter: null, cancel: vi.fn() });
		await (after as (o: unknown) => Promise<void>)({
			...input,
			update: vi.fn(async () => {}),
			result: {
				type: 'failure',
				status: 422,
				data: { scope: 'save', error: 'invalid content type: field "lines.part": validation error: option "a1" is listed twice' },
			},
		});
		await tick();
		const box = screen.getByRole('textbox', { name: 'Options of lines.part' });
		expect(box.getAttribute('aria-invalid')).toBe('true');
		expect(document.activeElement).toBe(box);
		expect(document.getElementById(box.getAttribute('aria-describedby')?.split(' ')[0] ?? '')?.textContent?.trim()).toBe('Option "a1" is listed twice.');

		// The refusal belongs to the definition it refused, so an edit clears it.
		await fireEvent.input(box, { target: { value: 'a1\nc3' } });
		expect(box.getAttribute('aria-invalid')).not.toBe('true');
	});

	it('lands a refusal by its code and params when its words name no control', async () => {
		await openOrders();
		const submit = forms.handlers.get('?/save') as SubmitFunction;
		const input = { action: new URL('http://localhost/admin/schema?/save'), formData: new FormData(), formElement: document.createElement('form') };
		const after = await submit({ ...input, controller: new AbortController(), submitter: null, cancel: vi.fn() });
		await (after as (o: unknown) => Promise<void>)({
			...input,
			update: vi.fn(async () => {}),
			result: {
				type: 'failure',
				status: 422,
				data: { scope: 'save', error: 'The value list repeats itself.', code: 'SCHEMA_DEFINITION_INVALID', params: { field: 'lines.sku', key: 'options' } },
			},
		});
		await tick();
		const box = screen.getByRole('textbox', { name: 'Options of lines.sku' });
		expect(box.getAttribute('aria-invalid')).toBe('true');
		expect(document.activeElement).toBe(box);
		expect(document.getElementById(box.getAttribute('aria-describedby')?.split(' ')[0] ?? '')?.textContent?.trim()).toBe('The value list repeats itself.');
	});

	it('lands an index refusal on the fields of that index', async () => {
		await openOrders();
		await fireEvent.click(screen.getByRole('button', { name: 'Add index' }));
		const submit = forms.handlers.get('?/save') as SubmitFunction;
		const input = { action: new URL('http://localhost/admin/schema?/save'), formData: new FormData(), formElement: document.createElement('form') };
		const after = await submit({ ...input, controller: new AbortController(), submitter: null, cancel: vi.fn() });
		await (after as (o: unknown) => Promise<void>)({
			...input,
			update: vi.fn(async () => {}),
			result: {
				type: 'failure',
				status: 422,
				data: { scope: 'save', error: 'invalid content type: indexes[0]: validation error: index _cuidx_orders_title_code_9f86d081 over title, code takes up to 2048 bytes an entry, and this database keys at most 1700' },
			},
		});
		await tick();
		const fieldsOf = document.getElementById('index-fields-0')?.closest('[data-field]');
		expect(fieldsOf?.contains(document.activeElement)).toBe(true);
		expect(document.body.textContent).toContain('Index _cuidx_orders_title_code_9f86d081 over title, code takes up to 2048 bytes an entry, and this database keys at most 1700.');
	});
});

/** Runs a form's submit handler with the answer of its action. */
async function play(action: string, result: unknown) {
	const after = await (forms.handlers.get(action) as SubmitFunction)({ cancel: vi.fn() } as never);
	await (after as unknown as (o: unknown) => Promise<void>)({ result, update: async () => {} });
	await tick();
}

describe('schema builder kept open while an account of another tenant signs in', () => {
	const field = { id: 'f1', name: 'title', field_type: 'text', required: false, unique: false, indexed: false };
	const post = (name: string) => ({ name: 'posts', display_name: name, fields: [field] });
	const harbor = { tenant: 'harbor', isSuperAdmin: true, schemas: [post('Posts')] };
	const lagoon = { tenant: 'lagoon', isSuperAdmin: true, schemas: [post('Lagoon posts')] };

	it('sends the tenant it was opened for with every form that writes', async () => {
		const preset = { id: 'mine', name: 'Mine', description: '', source: 'saved', schemas: [{ name: 'mine' }] };
		await openPosts({ ...harbor, presets: [preset], canSavePresets: true });
		await fireEvent.click(screen.getByRole('button', { name: 'Presets' }));
		await fireEvent.click(screen.getByRole('button', { name: /Save a preset from/ }));
		const drawer = [...document.querySelectorAll('form')];
		cleanup();
		await openPosts(harbor);
		await fireEvent.click(screen.getByRole('button', { name: 'Import and export' }));
		await fireEvent.click(screen.getByRole('menuitem', { name: 'Import' }));
		const importer = [...document.querySelectorAll('form')];
		cleanup();
		await openPosts(harbor);
		await fireEvent.click(screen.getByRole('button', { name: /Rename/ }));
		const sent = new Map([...drawer, ...importer, ...document.querySelectorAll('form')].map((f) => [f.getAttribute('action'), new FormData(f).get('tenant')]));
		const reads = { '?/history': null, '?/preview': null };
		const writes = ['save', 'delete', 'rename', 'applyPending', 'import', 'preset', 'savePreset', 'importPreset', 'deletePreset', 'saveLayout'];
		expect(Object.fromEntries(sent)).toEqual({ ...reads, ...Object.fromEntries(writes.map((w) => [`?/${w}`, 'harbor'])) });
	});

	it('says so when a save is refused, and keeps the edit', async () => {
		const { container } = await openPosts(harbor);
		await fireEvent.input(screen.getByLabelText('Display name'), { target: { value: 'Harbor news' } });
		await play('?/save', { type: 'failure', status: 409, data: { scope: 'save', error: OTHER_TENANT } });
		expect(screen.getByTestId('save-error').textContent).toContain('An account of another tenant is signed in now.');
		expect((screen.getByLabelText('Display name') as HTMLInputElement).value).toBe('Harbor news');
		expect(screen.getByText('Unsaved changes')).toBeTruthy();
		expect((container.querySelector('form[action="?/save"] input[name="tenant"]') as HTMLInputElement).value).toBe('harbor');
	});

	it("keeps its own tenant and content types when a reload brings another tenant's", async () => {
		pageServed(true);
		const { container, rerender } = await openPosts(harbor);
		await fireEvent.input(screen.getByLabelText('Display name'), { target: { value: 'Harbor news' } });
		await play('?/save', { type: 'failure', status: 412, data: { scope: 'save', error: 'Changed.', stale: true } });
		await rerender({ data: data(lagoon), form: null });
		await fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
		await vi.waitFor(() => expect(screen.getByTestId('save-error').textContent).toContain(OTHER_TENANT));
		expect((screen.getByLabelText('Display name') as HTMLInputElement).value).toBe('Harbor news');
		expect(screen.queryByText('Lagoon posts')).toBeNull();
		expect((container.querySelector('form[action="?/save"] input[name="tenant"]') as HTMLInputElement).value).toBe('harbor');

		await rerender({ data: data({ ...harbor, schemas: [post('Posts since')] }), form: null });
		expect(screen.getByRole('button', { name: /Posts since/ })).toBeTruthy();
		vi.unstubAllGlobals();
	});
});

describe('schema builder notice of a save the session stopped', () => {
	const ended = { type: 'redirect', status: 303, location: '/login?ended=1' };
	const LATER = 'Sign in again in another tab, then save again here.';
	const failed = (status: number, more: Record<string, unknown>) => ({ type: 'failure', status, data: { scope: 'save', error: 'session invalidated', renamed: [], ...more } });
	const notice = () => screen.queryByTestId('save-error')?.textContent?.trim() ?? '';
	const link = () => screen.queryByRole('link', { name: 'Sign in again in a new tab' });

	async function edited() {
		await openPosts();
		await fireEvent.input(screen.getByLabelText('Display name'), { target: { value: 'News' } });
	}

	/** Presses Save on an edit that drops a field, which asks for the preview first. */
	async function askFirst() {
		HTMLFormElement.prototype.requestSubmit = vi.fn();
		await fireEvent.click(screen.getByRole('button', { name: 'Remove field title' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
	}

	it('names what was renamed when the session ends between a rename and the save, and links to the sign-in page', async () => {
		await edited();
		await play('?/save', failed(401, { renamed: [{ from: 'title', to: 'headline' }], version: 'v2' }));
		expect(notice()).toContain(`Your session ended. These fields were renamed: title to headline. ${LATER}`);
		expect(notice()).not.toContain('session invalidated');
		expect(link()).toBeTruthy();
	});

	it('goes on naming the renamed fields when Save is pressed again', async () => {
		await edited();
		await play('?/save', failed(401, { renamed: [{ from: 'title', to: 'headline' }], version: 'v2' }));
		await play('?/save', ended);
		expect(notice()).toContain(`Your session ended. These fields were renamed: title to headline. ${LATER}`);
		await play('?/save', { type: 'failure', status: 409, data: { scope: 'save', error: OTHER_TENANT } });
		expect(notice()).toContain('is signed in now. These fields were renamed: title to headline. Sign out');
	});

	it.each([
		['no answer came back', { type: 'error', error: { message: 'Failed to fetch' } }],
		['the engine failed', failed(503, { unanswered: true })],
	])('does not say that nothing was saved after an earlier save when %s', async (_, lost) => {
		await edited();
		await play('?/save', lost);
		await play('?/save', ended);
		expect(notice()).toContain(`Your session ended. An earlier save may have gone through. ${LATER}`);
	});

	it('starts over once a save is stored', async () => {
		await edited();
		await play('?/save', { type: 'error', error: { message: 'Failed to fetch' } });
		await play('?/save', { type: 'success', status: 200, data: { scope: 'save', saved: { name: 'posts', display_name: 'News', fields: [] } } });
		await play('?/save', ended);
		expect(notice()).toContain('Your session ended. Nothing was saved.');
	});

	it('offers the sign-in alone after a save that was refused for a newer version', async () => {
		await edited();
		await askFirst();
		await play('?/save', failed(412, { stale: true }));
		expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
		await play('?/preview', ended);
		expect(link()).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull();
	});

	it('takes the notice away once a preview is answered', async () => {
		await edited();
		await askFirst();
		await play('?/preview', ended);
		expect(link()).toBeTruthy();
		await play('?/preview', { type: 'success', status: 200, data: { scope: 'preview', statements: [] } });
		expect(screen.getByTestId('save-risk')).toBeTruthy();
		expect(screen.queryByTestId('save-error')).toBeNull();
		await fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
		expect(screen.queryByTestId('save-error')).toBeNull();
	});

	it('takes the notice away when Preview DDL is answered', async () => {
		await edited();
		await play('?/save', ended);
		await play('?/preview', { type: 'success', status: 200, data: { scope: 'preview', statements: [] } });
		expect(screen.queryByTestId('save-error')).toBeNull();
	});

	it('says that the account may not save, on a save that asks first too', async () => {
		const forbidden = { type: 'error', error: { status: 403, message: 'Only an admin or a super admin can do this.' } };
		const said = 'Only an admin or a super admin can do this. Nothing was saved.';
		await edited();
		await play('?/save', forbidden);
		expect(notice()).toContain(said);
		expect(screen.getByText('Unsaved changes')).toBeTruthy();
		await askFirst();
		await play('?/preview', forbidden);
		expect(notice()).toContain(said);
		expect(screen.queryByRole('dialog')).toBeNull();
	});
});
