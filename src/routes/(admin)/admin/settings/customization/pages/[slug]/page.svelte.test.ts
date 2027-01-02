// @vitest-environment jsdom
import { ApiError } from '@lyeve-labs/client';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { watchTransitions } from '#lib/transitions.test-support.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

const forms = vi.hoisted(() => ({ submits: new Map<HTMLFormElement, unknown>() }));
vi.mock('$app/forms', () => ({
	enhance: (node: HTMLFormElement, submit?: unknown) => {
		forms.submits.set(node, submit);
		return { destroy: () => forms.submits.delete(node) };
	},
}));

import EditorPage from './+page.svelte';
import { actionFailure } from '#lib/server/action-error.ts';
import { outlineSkips } from '#lib/test-outline.ts';

/**
 * The engine stores a page with empty fields left out. A callout saved with no
 * heading comes back with no `title`, and binding the heading input to that
 * undefined throws during the mount, so "Edit page" would change the address
 * and leave the page it came from on screen.
 */

afterEach(cleanup);

const stored = {
	slug: 'launch',
	title: 'Launch checklist',
	description: '',
	roles: [],
	position: 0,
	blocks: [
		{ type: 'callout', body: 'Nothing ships on Friday' },
		{ type: 'content', schema: 'articles', limit: 5 },
		{ type: 'stats', schemas: ['articles'] },
		{ type: 'links', links: [{ label: 'Docs', url: 'https://docs.example.com' }] },
	],
};

type Document = { slug: string; title: string; blocks: Record<string, unknown>[] };
type Result = { type: 'success' | 'failure' | 'error'; status?: number; data?: unknown; error?: unknown };
type Update = (options?: { refreshAll?: boolean }) => Promise<void>;

/**
 * The editor over an engine that holds one page. `save` posts the form and
 * applies the result the way SvelteKit does: a refresh hands the page a new
 * copy of what the engine holds, a failure fills `form`, and an error puts
 * the error page in the editor's place.
 */
function openEditor(page: Document) {
	const propsFor = (customPage: Document, form: unknown = null) =>
		({ data: { customPage: structuredClone(customPage), schemas: ['articles'], schemasGate: { state: 'ok' }, user: { roles: ['admin'] } }, form }) as never;
	let held = page;
	const { rerender, unmount } = render(EditorPage, { props: propsFor(held) });
	const posted = () => JSON.parse((document.querySelector('input[name="page"]') as HTMLInputElement).value) as Document;
	return {
		posted,
		open: (other: Document) => rerender(propsFor((held = other))),
		refresh: () => rerender(propsFor(held)),
		answer: (form: unknown) => rerender({ form } as never),
		async save(result: Result, stores: (sent: Document) => Document = (sent) => sent) {
			const formElement = document.querySelector('form[action="?/save"]') as HTMLFormElement;
			const submit = forms.submits.get(formElement) as (input: unknown) => Promise<(answer: unknown) => Promise<void>>;
			const after = await submit({ cancel: vi.fn(), formData: new FormData(formElement), formElement });
			if (result.type === 'success') held = stores(posted());
			const update: Update = async ({ refreshAll = result.type === 'success' } = {}) => {
				if (refreshAll) await rerender(propsFor(held));
				if (result.type === 'error') unmount();
				else await rerender({ form: result.data } as never);
			};
			await after({ formElement, result, update });
			await tick();
		},
	};
}

const type = (label: string | RegExp, at: number, value: string) => fireEvent.input(screen.getAllByLabelText(label)[at], { target: { value } });
/** The cards and link rows among them. The Save button's spinner fades as well. */
const rows = (moved: Element[]) => moved.filter((el) => el.querySelector('input, textarea'));
const add = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

function mount() {
	render(EditorPage, {
		props: { data: { customPage: stored, schemas: ['articles'], schemasGate: { state: 'ok' }, user: { roles: ['admin'] } }, form: null } as never,
	});
}

describe('custom page editor', () => {
	it('moves a block with its own fields, so a reorder travels rather than redrawing both cards', async () => {
		mount();
		const text = screen.getByLabelText('Text');
		await fireEvent.click(screen.getByRole('button', { name: 'Move block 1 down' }));
		expect(screen.getByLabelText('Text')).toBe(text);
	});

	it('plays a removed block out', async () => {
		mount();
		const watch = watchTransitions();
		try {
			await fireEvent.click(screen.getByRole('button', { name: 'Remove block 1' }));
			expect(watch.left.some((el) => el.textContent?.includes('1. Callout'))).toBe(true);
		} finally {
			watch.stop();
		}
	});

	it('keeps every block and link in place when a save reloads the page as it was', async () => {
		const editor = openEditor(stored);
		await fireEvent.click(screen.getByRole('button', { name: 'Move block 1 down' }));
		const text = screen.getByLabelText('Text');
		const link = screen.getByLabelText('Label');
		const watch = watchTransitions();
		try {
			await editor.save({ type: 'success', data: { saved: true } });
			expect(rows(watch.left)).toEqual([]);
			expect(rows(watch.entered)).toEqual([]);
			expect(screen.getByLabelText('Text')).toBe(text);
			expect(screen.getByLabelText('Label')).toBe(link);
		} finally {
			watch.stop();
		}
	});

	it('opens a stored page whose blocks omit their empty fields', () => {
		expect(mount).not.toThrow();
		expect(screen.getByRole('heading', { level: 1, name: 'Launch checklist' })).toBeTruthy();
		expect((screen.getByLabelText('Text') as HTMLTextAreaElement).value).toBe('Nothing ships on Friday');
		expect(screen.getAllByLabelText('Heading').map((el) => (el as HTMLInputElement).value)).toEqual(['', '', '', '']);
	});

	it('marks the editor as beta', () => {
		mount();
		expect(screen.getByTestId('page-badge').textContent).toContain('Beta');
	});
});

/*
 * The engine holds a text and a callout. The reader rewrites the text, adds a
 * filled text and an empty counts block, and moves the new text up.
 */
describe('unsaved page edits', () => {
	const saved: Document = {
		slug: 'launch',
		title: 'Launch checklist',
		blocks: [
			{ type: 'markdown', body: 'Read this first' },
			{ type: 'callout', body: 'Nothing ships on Friday', tone: 'warn' },
		],
	};
	const other: Document = { slug: 'handbook', title: 'Handbook', blocks: [{ type: 'markdown', body: 'Welcome' }] };

	async function edited() {
		const editor = openEditor(saved);
		await type(/^Title/, 0, 'Launch day');
		await type('Text', 0, 'Read this twice');
		await add('Add text');
		await type('Heading', 2, 'Steps');
		await type('Text', 2, 'Tag, then announce');
		await add('Add counts');
		await fireEvent.click(screen.getByRole('button', { name: 'Move block 3 up' }));
		return editor;
	}
	const draft = {
		title: 'Launch day',
		blocks: [
			{ type: 'markdown', title: '', body: 'Read this twice' },
			{ type: 'markdown', title: 'Steps', body: 'Tag, then announce' },
			{ type: 'callout', title: '', body: 'Nothing ships on Friday', tone: 'warn' },
			{ type: 'stats', title: '', schemas: [] },
		],
	};

	async function expectKept(editor: Awaited<ReturnType<typeof edited>>, result: Result, sentence: string) {
		const field = screen.getAllByLabelText('Text')[1];
		field.focus();
		const watch = watchTransitions();
		try {
			await editor.save(result);
			expect(editor.posted()).toMatchObject(draft);
			expect(screen.getAllByLabelText('Text')[1]).toBe(field);
			expect(document.activeElement).toBe(field);
			expect(rows(watch.left)).toEqual([]);
			expect(rows(watch.entered)).toEqual([]);
			expect(screen.getByRole('alert').textContent).toContain(sentence);
		} finally {
			watch.stop();
		}
	}

	it.each([
		[400, 'title is required', 'title is required'],
		[409, 'the page changed', 'the page changed'],
		[422, 'block 4: a stats block counts from 1 to 12 content types', 'block 4: a stats block counts from 1 to 12 content types'],
		[503, 'connection refused', 'Check whether your change was saved, then try again.'],
	])('stay whole when the engine refuses the save with %i', async (status, message, sentence) => {
		const refused = actionFailure(new ApiError(status, message, { error: message, code: `http_${status}` }), 'Could not save the page. Try again.');
		await expectKept(await edited(), { type: 'failure', status: refused.status, data: refused.data }, sentence);
	});

	it('stay whole when the save gets no answer', async () => {
		await expectKept(await edited(), { type: 'error', error: { message: 'Failed to fetch' } }, 'Check whether your change was saved, then try again.');
	});

	it('stay whole over a refused delete, whose reason replaces the one a save left', async () => {
		const editor = await edited();
		await editor.save({ type: 'error', error: { message: 'Failed to fetch' } });
		const submit = forms.submits.get(document.querySelector('form[action="?/delete"]') as HTMLFormElement) as (input: unknown) => unknown;
		void submit({ cancel: vi.fn(), formData: new FormData() });
		await editor.answer({ error: 'page not found' });
		expect(screen.getByRole('alert').textContent).toContain('page not found');
		expect(editor.posted()).toMatchObject(draft);
	});

	it('stay whole when something else on the page reads it again', async () => {
		const editor = await edited();
		await editor.refresh();
		expect(editor.posted()).toMatchObject(draft);
	});

	it('give way to what the engine stored once a save worked', async () => {
		const editor = await edited();
		await editor.save({ type: 'error', error: { message: 'Failed to fetch' } });
		await editor.save({ type: 'success', data: { saved: true } }, (sent) => ({ ...sent, title: 'Launch day, stored' }));
		expect(editor.posted()).toMatchObject({ ...draft, title: 'Launch day, stored' });
		expect(await screen.findByText('Page saved.')).toBeTruthy();
		expect(document.body.textContent).not.toContain('Check whether your change was saved');
	});

	it('give way to the page at another address', async () => {
		const editor = await edited();
		await editor.save({ type: 'error', error: { message: 'Failed to fetch' } });
		await editor.open(other);
		expect(editor.posted()).toMatchObject({ slug: 'handbook', title: 'Handbook', blocks: [{ type: 'markdown', body: 'Welcome' }] });
		expect(document.body.textContent).not.toContain('Check whether your change was saved');
	});
});

describe('custom page block controls', () => {
	it('picks the status from a segmented control and the counted schemas from a searchable list', () => {
		mount();
		expect(screen.getByRole('radiogroup', { name: 'Status' })).toBeTruthy();
		expect(screen.getByRole('radio', { name: 'Any status' }).getAttribute('aria-checked')).toBe('true');
		expect(document.querySelector('#block-1-status')).toBeNull();
		expect(document.querySelector('#block-2-schemas')).toBeTruthy();
	});

	it('keeps the schema a block names on screen when the schema list was not read', () => {
		render(EditorPage, {
			props: { data: { customPage: stored, schemas: [], schemasGate: { state: 'error', message: 'Could not load content types. Blocks keep the content types they already use.' }, user: { roles: ['admin'] } }, form: null } as never,
		});
		expect(document.body.textContent).toContain('Could not load content types');
		expect(document.querySelector('#block-2-schemas')?.closest('div')?.parentElement?.textContent).toContain('articles');
	});
});

// A heading list that jumps from h1 to h3 reads to a screen reader as a
// missing section.
describe('heading outline', () => {
	it('steps its headings down one level at a time', () => {
		cleanup();
		mount();
		expect(outlineSkips(document.body)).toEqual([]);
	});

	it('names the schema list in lower case inside the role refusal', () => {
		render(EditorPage, {
			props: { data: { customPage: stored, schemas: [], schemasGate: { state: 'forbidden' }, user: { roles: ['admin'] } }, form: null } as never,
		});
		expect(document.body.textContent).toContain('Your role cannot open the content type list.');
	});

	it('steps its headings down one level at a time while the feature is not enabled', () => {
		const { container } = render(EditorPage, {
			props: { data: { customPage: stored, schemas: [], schemasGate: { state: 'locked', upgradeUrl: '' }, user: { roles: ['admin'] } }, form: null } as never,
		});
		expect(container.querySelector('[data-testid="not-enabled"]')).toBeTruthy();
		expect(outlineSkips(container)).toEqual([]);
	});
});
