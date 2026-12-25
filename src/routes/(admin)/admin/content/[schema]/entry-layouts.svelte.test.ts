// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SubmitFunction } from '$app/forms';

const nav = vi.hoisted(() => ({ goto: vi.fn(async (_url: string, _opts?: unknown) => {}), afterNavigate: vi.fn(), beforeNavigate: vi.fn() }));
vi.mock('$app/navigation', () => nav);

const forms = vi.hoisted(() => ({ submits: new Map<string, SubmitFunction>() }));
vi.mock('$app/forms', () => ({
	enhance: (el: HTMLFormElement, fn?: SubmitFunction) => {
		if (fn) forms.submits.set(el.getAttribute('action') ?? '', fn);
		return { destroy: () => {} };
	},
}));

import ContentListPage from './+page.svelte';
import type { PageData } from './$types';
import type { Schema } from '@lyeve-labs/client';
import { readView } from '#lib/utils/entry-view.ts';

const TITLE = { name: 'title', field_type: 'text' };
const STAGE = { name: 'stage', field_type: 'text', options: ['draft', 'review', 'published'] };
const KIND = { name: 'kind', field_type: 'text', options: ['a', 'b'] };
const DUE = { name: 'due_date', field_type: 'date' };
const STARTS = { name: 'starts_at', field_type: 'datetime' };

const row = (id: string, data: Record<string, unknown>) => ({
	id,
	created_at: '2026-01-01T00:00:00Z',
	updated_at: '2026-01-02T00:00:00Z',
	data: { _status: 'published', ...data },
});

let posted: Record<string, FormDataEntryValue>[] = [];
/** What the action answers. */
let answer: unknown;
const update = vi.fn(async () => {});

beforeEach(() => {
	posted = [];
	answer = { type: 'success', status: 200, data: {} };
	update.mockClear();
	nav.goto.mockClear();
	forms.submits.clear();
	// The element posts to its own action, the way SvelteKit's enhance sends it.
	vi.spyOn(HTMLFormElement.prototype, 'requestSubmit').mockImplementation(function (this: HTMLFormElement) {
		const formData = new FormData(this);
		posted.push(Object.fromEntries(formData));
		void (async () => {
			const after = (await forms.submits.get(this.getAttribute('action') ?? '')?.({ formData, cancel: vi.fn() } as never)) as
				| ((a: unknown) => Promise<void>)
				| undefined;
			await after?.({ result: answer, update });
		})();
	});
});
afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

function show(query: string, rows: ReturnType<typeof row>[], { fields = [TITLE, STAGE, DUE] as unknown[], actions = null as string[] | null, total = rows.length, month = null as string | null } = {}) {
	const schemaDef = { name: 'posts', display_name: 'Posts', fields, with_draft_publish: false, with_updated_at: false } as unknown as Schema;
	const data = {
		user: { roles: ['editor'] },
		schemas: { ok: true, value: [{ name: 'posts', display_name: 'Posts' }] },
		schemaDef,
		access: { hidden: [], actions },
		items: { ok: true, value: rows },
		activeSchema: 'posts',
		status: null,
		limit: 100,
		offset: 0,
		total,
		q: '',
		month,
		view: readView(new URLSearchParams(query), schemaDef, 100),
	} as unknown as PageData;
	return render(ContentListPage, { props: { data, form: null as never } });
}

/** The link to a layout, or null when the type does not offer it. */
const layoutLink = (name: string) => screen.queryByRole('link', { name });
const column = (name: RegExp) => within(screen.getByRole('group', { name }));

/** Moves a card from its handle's menu. */
async function moveTo(card: string, to: string) {
	await fireEvent.click(screen.getByRole('button', { name: `Move ${card}` }));
	await fireEvent.click(await screen.findByRole('menuitem', { name: `Move to ${to}` }));
}

describe('the layouts a content type offers', () => {
	it('are the table alone on a type with no options field and no date', () => {
		show('', [row('e1', { title: 'Launch' })], { fields: [TITLE] });
		expect(layoutLink('Board')).toBeNull();
		expect(layoutLink('Calendar')).toBeNull();
		expect(screen.getByRole('table')).toBeTruthy();
	});

	it('leave out the board with no options field, and the calendar with no date', () => {
		show('', [row('e1', { title: 'Launch' })], { fields: [TITLE, DUE] });
		expect(layoutLink('Board')).toBeNull();
		expect(layoutLink('Calendar')).toBeTruthy();
		cleanup();
		show('', [row('e1', { title: 'Launch' })], { fields: [TITLE, STAGE] });
		expect(layoutLink('Board')).toBeTruthy();
		expect(layoutLink('Calendar')).toBeNull();
	});

	it('are links that keep the view', () => {
		show('filters[title][contains]=a', [row('e1', { title: 'Launch' })]);
		const board = layoutLink('Board')?.getAttribute('href') ?? '';
		const params = new URLSearchParams(board.split('?')[1]);
		expect(params.get('layout')).toBe('board');
		expect(params.get('field')).toBe('stage');
		expect(params.get('filters[title][contains]')).toBe('a');
	});

	it('choose the field when more than one fits', async () => {
		show('layout=board', [row('e1', { title: 'Launch', stage: 'draft' })], { fields: [TITLE, STAGE, KIND] });
		await fireEvent.click(screen.getByRole('combobox', { name: 'Group by' }));
		await fireEvent.click(await screen.findByRole('option', { name: 'By Kind' }));
		expect(nav.goto).toHaveBeenCalledWith(expect.stringContaining('layout=board&field=kind'), expect.anything());
	});
});

describe('the board', () => {
	const ENTRIES = [row('e1', { title: 'Launch', stage: 'draft' }), row('e2', { title: 'Hiring', stage: 'review' }), row('e3', { title: 'Loose' })];

	it('draws one column per option and one for entries with no value', () => {
		show('layout=board', ENTRIES);
		expect(column(/^draft, 1 card$/).getByRole('link', { name: 'Launch' }).getAttribute('href')).toContain('/admin/content/posts/e1?');
		expect(column(/^review, 1 card$/).getByText('Hiring')).toBeTruthy();
		expect(column(/^Not set, 1 card$/).getByText('Loose')).toBeTruthy();
		expect(screen.queryByRole('table')).toBeNull();
	});

	it('posts a move and leaves the card in its new column', async () => {
		show('layout=board', ENTRIES);
		await moveTo('Launch', 'review');
		await waitFor(() => expect(update).toHaveBeenCalled());
		expect(posted).toEqual([{ id: 'e1', field: 'stage', from: 'draft', to: 'review' }]);
		await waitFor(() => expect(column(/^review, 2 cards$/).getByText('Launch')).toBeTruthy());
	});

	it('puts the card back and shows the sentence of a move the write refused', async () => {
		answer = { type: 'failure', status: 422, data: { error: 'The field "stage" cannot move from "draft" to "published".' } };
		show('layout=board', ENTRIES);
		await moveTo('Launch', 'published');
		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('Could not move Launch.');
		expect(alert.textContent).toContain('cannot move from "draft" to "published"');
		expect(column(/^draft, 1 card$/).getByText('Launch')).toBeTruthy();
		expect(update).not.toHaveBeenCalled();
	});

	it.each([
		['a failure that claims nothing', { type: 'failure', status: 400, data: { error: '' } }],
		['a dropped connection', { type: 'error', error: new Error('fetch failed') }],
	])('says to check the change after %s', async (_, result) => {
		answer = result;
		show('layout=board', ENTRIES);
		await moveTo('Launch', 'review');
		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('Check whether your change was saved');
		expect(alert.textContent).not.toContain('fetch failed');
	});

	it('refuses a move the content type does not allow before posting it', async () => {
		const validation = [{ rule: 'transitions', params: { initial: ['draft'], allowed: { draft: ['review'] } } }];
		show('layout=board', ENTRIES, { fields: [TITLE, { ...STAGE, validation }] });
		await moveTo('Launch', 'published');
		expect((await screen.findByRole('alert')).textContent).toContain('From draft, an entry can move only to review.');
		expect(posted).toEqual([]);
	});

	it('moves nothing for a reader who may not update the entries', async () => {
		show('layout=board', ENTRIES, { actions: ['read'] });
		expect(screen.getByText('Your role cannot move these entries.')).toBeTruthy();
		await fireEvent.keyDown(screen.getByRole('link', { name: 'Launch' }), { key: 'ArrowRight', altKey: true });
		expect((await screen.findByRole('alert')).textContent).toContain('Your role cannot move these entries.');
		expect(posted).toEqual([]);
	});

	// Every card on the page is measured again on each move, so a long column
	// made a move take seconds to draw.
	it('draws the first cards of a long column and the rest on request', async () => {
		show('layout=board', Array.from({ length: 30 }, (_, i) => row(`e${i}`, { title: `Entry ${i}`, stage: 'draft' })));
		const drafts = () => column(/^draft, 30 cards$/).getAllByRole('link');
		expect(drafts()).toHaveLength(25);
		await fireEvent.click(screen.getByRole('button', { name: 'Load more in draft' }));
		await waitFor(() => expect(drafts()).toHaveLength(30));
		expect(screen.queryByRole('button', { name: 'Load more in draft' })).toBeNull();
	});

	it('says how many entries it shows when it does not show them all', () => {
		show('layout=board', ENTRIES, { total: 812 });
		expect(screen.getByText('Showing 3 of 812 entries. Add a filter to see the others.')).toBeTruthy();
		cleanup();
		show('layout=board', ENTRIES);
		expect(screen.queryByText(/^Showing/)).toBeNull();
	});
});

describe('the calendar', () => {
	const day = (iso: string) => within(document.querySelector(`[data-day="${iso}"]`) as HTMLElement);

	it('puts each entry on its day, as a link to its edit page', () => {
		show('layout=calendar', [row('e1', { title: 'Launch', due_date: '2026-12-24' })], { month: '2026-12' });
		expect(screen.getByRole('heading', { name: 'December 2026' })).toBeTruthy();
		const href = day('2026-12-24').getByRole('link', { name: 'Launch' }).getAttribute('href') ?? '';
		expect(href).toContain('/admin/content/posts/e1?');
		expect(new URLSearchParams(href.split('?')[1]).get('month')).toBe('2026-12');
		expect(screen.getByText('Showing 1 entry whose Due Date falls on these days.')).toBeTruthy();
	});

	it('puts an instant on its day in UTC, the zone every time in the console is in', () => {
		show('layout=calendar', [row('e1', { title: 'Late', starts_at: '2026-12-24T23:30:00-05:00' })], { fields: [TITLE, STARTS], month: '2026-12' });
		expect(day('2026-12-25').getByRole('link', { name: 'Late' })).toBeTruthy();
	});

	it('moves by month through the address', async () => {
		show('layout=calendar', [row('e1', { title: 'Launch', due_date: '2026-12-24' })], { month: '2026-12' });
		await fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
		expect(screen.getByRole('heading', { name: 'January 2027' })).toBeTruthy();
		expect(nav.goto).toHaveBeenCalledWith(expect.stringContaining('layout=calendar&field=due_date&month=2027-01'), { reset: false });
	});

	it('still draws a month with no entries, so the reader can leave it', () => {
		show('layout=calendar', [], { month: '2026-12' });
		expect(screen.getByRole('button', { name: 'Previous month' })).toBeTruthy();
		expect(screen.getByText('Showing 0 entries whose Due Date falls on these days.')).toBeTruthy();
	});

	it('says how many entries it read when there are more', () => {
		show('layout=calendar', [row('e1', { title: 'Launch', due_date: '2026-12-24' })], { month: '2026-12', total: 812 });
		expect(screen.getByText('Showing 1 of 812 entries whose Due Date falls on these days. Add a filter to see the others.')).toBeTruthy();
	});

	// With "any filter" the days cannot narrow the read, so the total counts
	// entries of every month.
	it('does not count entries of other months as on these days', () => {
		show('layout=calendar&match=any&filters[title][contains]=a&filters[stage][eq]=draft', [
			row('e1', { title: 'Launch', due_date: '2026-12-24' }),
			row('e2', { title: 'Old', due_date: '2020-01-01' }),
		], { month: '2026-12', total: 812 });
		expect(
			screen.getByText('Showing 1 entry whose Due Date falls on these days, from the first 2 of 812 that match the filters. Add a filter to see the others.'),
		).toBeTruthy();
	});
});
