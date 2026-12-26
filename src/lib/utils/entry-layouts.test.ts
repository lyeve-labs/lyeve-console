import { describe, expect, it } from 'vitest';
import type { Schema, SchemaField } from '@lyeve-labs/client';
import { boardColumns, calendarView, monthOf, moveRefusal } from './entry-layouts';
import { apiQuery, layoutFields, listQueryFrom, readView, viewQuery } from './entry-view';

const field = (name: string, field_type: string, more: Partial<SchemaField> = {}) =>
	({ name, field_type, system: false, ...more }) as SchemaField;

const STAGES = ['draft', 'review', 'published'];
const stage = (more: Partial<SchemaField> = {}) => field('stage', 'text', { options: STAGES, ...more });
const posts = {
	name: 'posts',
	display_name: 'Posts',
	fields: [field('title', 'text'), stage(), field('due_date', 'date'), field('starts_at', 'datetime'), field('kind', 'text', { options: ['a', 'b'] })],
} as Schema;

const viewOf = (query: string, schema = posts) => readView(new URLSearchParams(query), schema, 100);

describe('the layout in the address', () => {
	it('is the table when the address names none', () => {
		expect(viewOf('').layout).toBeUndefined();
		expect(viewQuery(viewOf(''), posts)).toBe('');
	});

	it('goes out as it was read', () => {
		const query = 'layout=board&field=kind';
		expect(viewOf(query).layout).toEqual({ kind: 'board', field: 'kind' });
		expect(viewQuery(viewOf(query), posts)).toBe(`?${query}`);
	});

	it('takes the first field that fits when it names none or one that does not', () => {
		expect(viewOf('layout=board').layout).toEqual({ kind: 'board', field: 'stage' });
		expect(viewOf('layout=calendar&field=stage').layout).toEqual({ kind: 'calendar', field: 'due_date' });
	});

	it('is the table on a type with no field for it', () => {
		const plain = { ...posts, fields: [field('title', 'text')] } as Schema;
		expect(viewOf('layout=board', plain).layout).toBeUndefined();
		expect(viewOf('layout=calendar', plain).layout).toBeUndefined();
		expect(layoutFields(plain, 'board')).toEqual([]);
		expect(layoutFields(plain, 'calendar')).toEqual([]);
	});

	it('keeps the month on a calendar alone, and through the entry page', () => {
		expect(viewQuery(viewOf('layout=calendar'), posts, { month: '2026-03' })).toBe('?layout=calendar&field=due_date&month=2026-03');
		expect(viewQuery(viewOf('layout=board'), posts, { month: '2026-03' })).not.toContain('month');
		const url = new URL('http://localhost/admin/content/posts/e1?layout=calendar&field=due_date&month=2026-03&tab=x');
		expect(listQueryFrom(url)).toBe('?layout=calendar&field=due_date&month=2026-03');
	});
});

describe('the month a calendar opens on', () => {
	const now = new Date('2026-12-31T23:30:00Z');

	it('is the one the address names', () => {
		expect(monthOf('2026-02', now)).toBe('2026-02');
	});

	it.each([null, '', '2026-13', '2026-2', '0000-01', '9999-12', 'soon'])('is the current one for %s', (asked) => {
		expect(monthOf(asked, now)).toBe('2026-12');
	});
});

describe('what a calendar asks the list for', () => {
	const days = { start: '2026-11-29', end: '2027-01-09' };
	const ask = (query: string) => apiQuery('posts', calendarView(viewOf(query), posts, days), '', 0);

	it('narrows a date field to the days on screen, earliest first', () => {
		const asked = ask('layout=calendar&field=due_date');
		expect(asked.get('filters[due_date][gte]')).toBe('2026-11-29');
		expect(asked.get('filters[due_date][lt]')).toBe('2027-01-10');
		expect(asked.get('sort')).toBe('due_date');
	});

	// The server does not know the reader's zone, and a day starts up to 14
	// hours before the same day in UTC and ends up to 12 hours after it.
	it('reads a day more on each side of a datetime field, for the zone the reader is in', () => {
		const asked = ask('layout=calendar&field=starts_at');
		expect(asked.get('filters[starts_at][gte]')).toBe('2026-11-28T00:00:00Z');
		expect(asked.get('filters[starts_at][lt]')).toBe('2027-01-11T00:00:00Z');
	});

	it('keeps the reader\'s own bound when it is the tighter one, and sends each bound once', () => {
		const asked = ask('layout=calendar&field=due_date&filters[due_date][gte]=2026-12-05&filters[due_date][lt]=2027-06-01');
		expect(asked.getAll('filters[due_date][gte]')).toEqual(['2026-12-05']);
		expect(asked.getAll('filters[due_date][lt]')).toEqual(['2027-01-10']);
	});

	// "Any filter" joins every condition with or, the days included, so the
	// request would return entries of every month.
	it('leaves the days out while any of several filters is enough', () => {
		const asked = ask('layout=calendar&field=due_date&filters[title][contains]=a&filters[stage][eq]=draft&match=any');
		expect(asked.has('filters[due_date][gte]')).toBe(false);
		expect(asked.get('match')).toBe('any');
	});
});

describe('the columns of a board', () => {
	const cards = (values: unknown[]) => values.map((value, i) => ({ id: `e${i}`, label: `Entry ${i}`, value }));
	const drawn = (f: SchemaField, values: unknown[]) =>
		boardColumns(f, cards(values)).map((c) => [c.label, c.cards.map((card) => card.id)]);

	it('are the options in their stored order, then the entries with no value', () => {
		expect(drawn(stage(), ['published', 'draft', null, 'draft', '', undefined])).toEqual([
			['draft', ['e1', 'e3']],
			['review', []],
			['published', ['e0']],
			['Not set', ['e2', 'e4', 'e5']],
		]);
	});

	it('leave the column with no value out of a required field, unless an entry has none', () => {
		expect(drawn(stage({ required: true }), ['draft']).map(([label]) => label)).toEqual(STAGES);
		expect(drawn(stage({ required: true }), [null]).at(-1)).toEqual(['Not set', ['e0']]);
	});

	it('keep an entry whose value is no longer an option on the board', () => {
		expect(drawn(stage(), ['legal']).at(-1)).toEqual(['legal', ['e0']]);
	});
});

describe('a move the board refuses before writing', () => {
	const ruled = (params: Record<string, unknown>, message?: string) =>
		stage({ validation: [{ rule: 'transitions', params, ...(message ? { message } : {}) }] });
	const map = { initial: ['draft'], allowed: { draft: ['review'], review: ['draft', 'published'] } };

	it('allows any option on a field with no rule', () => {
		expect(moveRefusal(stage(), 'draft', 'published')).toBeNull();
		expect(moveRefusal(stage(), 'draft', '')).toBeNull();
	});

	it('says a place within a column is not kept', () => {
		expect(moveRefusal(stage(), 'draft', 'draft')).toContain('order');
	});

	it('refuses an empty required field, a removed option and a read-only value', () => {
		expect(moveRefusal(stage({ required: true }), 'draft', '')).toBe('Stage needs a value.');
		expect(moveRefusal(stage(), 'draft', 'legal')).toBe('legal is no longer an option of stage.');
		expect(moveRefusal(stage({ read_only: true }), 'draft', 'review')).toBe('Stage cannot change once it is set.');
		expect(moveRefusal(stage({ read_only: true }), '', 'review')).toBeNull();
		expect(moveRefusal({ ...stage(), name: 'reviewStage', required: true }, 'draft', '')).toBe('Review stage needs a value.');
	});

	it('follows the moves the content type allows', () => {
		expect(moveRefusal(ruled(map), 'draft', 'review')).toBeNull();
		expect(moveRefusal(ruled(map), 'draft', 'published')).toBe('From draft, an entry can move only to review.');
		expect(moveRefusal(ruled(map), 'draft', '')).toBe('From draft, an entry can move only to review.');
		expect(moveRefusal(ruled(map), 'published', 'draft')).toBe('An entry cannot leave published.');
	});

	it('starts an entry with no value, or a removed one, at an initial state', () => {
		expect(moveRefusal(ruled(map), '', 'draft')).toBeNull();
		expect(moveRefusal(ruled(map), 'legal', 'review')).toBe('An entry with no current option can move only to draft.');
	});

	it('leaves a move that needs an approval to one', () => {
		const held = ruled({ ...map, approvals: { review: ['published'] } });
		expect(moveRefusal(held, 'review', 'published')).toBe('Moving from review to published needs an approval.');
		expect(moveRefusal(held, 'review', 'draft')).toBeNull();
	});

	it('shows the sentence the rule carries', () => {
		expect(moveRefusal(ruled(map, 'Ask legal first.'), 'draft', 'published')).toBe('Ask legal first.');
	});

	it('leaves a rule it cannot read to the write', () => {
		expect(moveRefusal(ruled({ allowed: 'all' }), 'draft', 'published')).toBeNull();
	});
});
