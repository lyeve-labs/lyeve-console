// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SubmitFunction } from '$app/forms';

const nav = vi.hoisted(() => ({ goto: vi.fn(async (_url: string, _opts?: unknown) => {}), afterNavigate: vi.fn(), beforeNavigate: vi.fn() }));
vi.mock('$app/navigation', () => nav);

const state = vi.hoisted(() => ({ navigating: { to: null as unknown, from: null as unknown } }));
vi.mock('$app/state', () => state);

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
	nav.goto.mockReset();
	nav.goto.mockImplementation(async () => {});
	nav.afterNavigate.mockClear();
	state.navigating = { to: null, from: null };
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
	vi.unstubAllEnvs();
	vi.useRealTimers();
});

/** Runs what the page does after a navigation to `address`. */
function arrive(address: string) {
	const to = { url: new URL(`http://admin/admin/content/posts${address}`) };
	for (const [after] of nav.afterNavigate.mock.calls) after({ from: null, to });
}

function show(query: string, rows: ReturnType<typeof row>[], { fields = [TITLE, STAGE, DUE] as unknown[], actions = null as string[] | null, total = rows.length, month = null as string | null, anyMatch = null as boolean | null } = {}) {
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
		anyMatch,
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
		await fireEvent.click(await screen.findByRole('option', { name: 'By kind' }));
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

	it('puts the card back and says why when someone changed the entry first', async () => {
		const changed = 'Someone changed this entry after you opened it. Reload it to see the latest version.';
		answer = { type: 'failure', status: 412, data: { error: changed } };
		show('layout=board', ENTRIES);
		await moveTo('Launch', 'review');
		expect((await screen.findByRole('alert')).textContent).toContain(changed);
		expect(column(/^draft, 1 card$/).getByText('Launch')).toBeTruthy();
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
		const refused = 'You can view these entries but not move them.';
		expect(screen.getByText(refused)).toBeTruthy();
		await fireEvent.keyDown(screen.getByRole('link', { name: 'Launch' }), { key: 'ArrowRight', altKey: true });
		expect((await screen.findByRole('alert')).textContent).toContain(refused);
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
		expect(screen.getByText('Showing 1 entry whose due date falls in December 2026.')).toBeTruthy();
	});

	// The edit page shows an instant in the reader's zone, and the calendar
	// marks the reader's own today.
	it.each([
		['Europe/Berlin', '2026-12-25'],
		['America/New_York', '2026-12-24'],
	])('puts an instant on the day it falls on in %s, beside the same today', async (zone, on) => {
		vi.stubEnv('TZ', zone);
		vi.useFakeTimers({ now: new Date('2026-12-24T23:30:00Z'), toFake: ['Date'] });
		show('layout=calendar', [row('e1', { title: 'Late', starts_at: '2026-12-24T23:30:00Z' })], { fields: [TITLE, STARTS], month: '2026-12' });
		await waitFor(() => expect(day(on).getByRole('link', { name: 'Late' })).toBeTruthy());
		expect(document.querySelector('[aria-current="date"]')?.getAttribute('data-day')).toBe(on);
	});

	it('keeps a date with no time on its own day in every zone', () => {
		vi.stubEnv('TZ', 'America/New_York');
		show('layout=calendar', [row('e1', { title: 'Launch', due_date: '2026-12-24' })], { month: '2026-12' });
		expect(day('2026-12-24').getByRole('link', { name: 'Launch' })).toBeTruthy();
	});

	it('does not count an entry the wider read brought from outside the days on screen', async () => {
		vi.stubEnv('TZ', 'Europe/Berlin');
		show('layout=calendar', [
			row('e1', { title: 'In', starts_at: '2026-12-24T10:00:00Z' }),
			row('e2', { title: 'Out', starts_at: '2026-11-28T10:00:00Z' }),
		], { fields: [TITLE, STARTS], month: '2026-12' });
		await waitFor(() => expect(screen.getByText('Showing 1 entry whose starts at falls in December 2026.')).toBeTruthy());
	});

	it('opens the reader\'s own month when the server\'s month is another', async () => {
		vi.stubEnv('TZ', 'Europe/Berlin');
		vi.useFakeTimers({ now: new Date('2026-12-31T23:30:00Z'), toFake: ['Date'] });
		show('layout=calendar', [], { month: '2026-12' });
		arrive('?layout=calendar&field=due_date');
		expect(nav.goto).toHaveBeenCalledWith(expect.stringContaining('month=2027-01'), { replace: true, reset: false });
		nav.goto.mockClear();
		arrive('?layout=calendar&field=due_date&month=2026-12');
		expect(nav.goto).not.toHaveBeenCalled();
	});

	it('moves by month through the address', async () => {
		show('layout=calendar', [row('e1', { title: 'Launch', due_date: '2026-12-24' })], { month: '2026-12' });
		await fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
		expect(nav.goto).toHaveBeenCalledWith(expect.stringContaining('layout=calendar&field=due_date&month=2027-01'), { reset: false });
		// The page size is the table's, and a calendar has no pages.
		expect(nav.goto.mock.lastCall?.[0]).not.toContain('limit=');
		// The month on screen is the one whose entries are loaded.
		expect(screen.getByRole('heading', { name: 'December 2026' })).toBeTruthy();
	});

	// The window's progress bar says the page is loading, so the calendar adds
	// no second message.
	it('marks a month busy until its entries are here', () => {
		const route = { route: { id: '/(admin)/admin/content/[schema]' } };
		state.navigating = { to: route, from: route };
		show('layout=calendar', [row('e1', { title: 'Launch', due_date: '2026-12-24' })], { month: '2026-12' });
		expect(screen.queryByText('Loading entries')).toBeNull();
		expect(screen.getByText(/^Showing 1 entry/).classList.contains('invisible')).toBe(true);
		expect(screen.getByRole('grid').closest('[aria-busy="true"]')).toBeTruthy();
	});

	it('stays on the month it shows and says so when the next one could not load', async () => {
		const route = { route: { id: '/(admin)/admin/content/[schema]' } };
		nav.goto.mockImplementation(async () => {
			// A failed navigation never clears `navigating`.
			state.navigating = { to: route, from: route };
			throw new TypeError('Failed to fetch');
		});
		show('layout=calendar', [row('e1', { title: 'Launch', due_date: '2026-12-24' })], { month: '2026-12' });
		await fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('Could not load that month. Try again.');
		expect(alert.textContent).not.toContain('Failed to fetch');
		expect(screen.getByRole('heading', { name: 'December 2026' })).toBeTruthy();
		expect(day('2026-12-24').getByRole('link', { name: 'Launch' })).toBeTruthy();
		expect(screen.queryByText('Loading entries')).toBeNull();
	});

	it('remembers the view without its layout, so a plain address opens the table', () => {
		const cookie = vi.spyOn(document, 'cookie', 'set');
		show('sort=title&layout=calendar', [], { month: '2026-12' });
		arrive('?sort=title&layout=calendar&field=due_date&month=2026-12');
		const written = decodeURIComponent(cookie.mock.lastCall?.[0] ?? '');
		expect(written).toContain('sort=title');
		expect(written).not.toContain('layout');
	});

	it('still draws a month with no entries, so the reader can leave it', () => {
		show('layout=calendar', [], { month: '2026-12' });
		expect(screen.getByRole('button', { name: 'Previous month' })).toBeTruthy();
		expect(screen.getByText('No entries this month.')).toBeTruthy();
	});

	it('says there may be more when it did not read them all', () => {
		show('layout=calendar', [row('e1', { title: 'Launch', due_date: '2026-12-24' })], { month: '2026-12', total: 812 });
		expect(
			screen.getByText('Showing 1 entry whose due date falls in December 2026. There may be more. Add a filter to see the others.'),
		).toBeTruthy();
	});

	it('counts only the days of its month, not the days drawn from the months beside it', () => {
		show('layout=calendar', [
			row('e1', { title: 'In', due_date: '2026-12-24' }),
			row('e2', { title: 'Before', due_date: '2026-11-30' }),
		], { month: '2026-12' });
		expect(day('2026-11-30').getByRole('link', { name: 'Before' })).toBeTruthy();
		expect(screen.getByText('Showing 1 entry whose due date falls in December 2026.')).toBeTruthy();
	});

	it('shows the first-run state on a content type with no entries', () => {
		show('layout=calendar', [], { month: '2026-12', anyMatch: false });
		expect(screen.getByRole('heading', { name: 'No entries yet' })).toBeTruthy();
		expect(screen.queryByRole('grid')).toBeNull();
		expect(screen.queryByText(/this month/)).toBeNull();
	});

	it('keeps the month and offers a way out when the filters match nothing', () => {
		show('layout=calendar&filters[stage][eq]=draft', [], { month: '2026-12', anyMatch: false });
		expect(screen.getByRole('grid')).toBeTruthy();
		expect(screen.getByText('No entries match these filters.')).toBeTruthy();
		const note = screen.getByText('No entries match these filters.').parentElement as HTMLElement;
		expect(within(note).getByRole('link', { name: 'Clear filters' }).getAttribute('href')).not.toContain('filters');
		expect(screen.queryByText(/this month/)).toBeNull();
	});

	it('names a field in lower case inside the choice of field', () => {
		show('layout=calendar', [], { fields: [TITLE, DUE, { name: 'ShipsOn', field_type: 'date' }], month: '2026-12' });
		const options = [...document.querySelectorAll('#layout-field option, [role="option"]')].map((o) => o.textContent?.trim());
		expect(document.body.textContent).toContain('By due date');
		expect(options.join(' ')).not.toContain('By Due Date');
	});
});
