import type { Schema, SchemaField } from '@lyeve-labs/client';
import type { BoardCard, BoardColumn, CalendarRange } from '@lyeve-labs/ui-kit';
import { fieldPhrase, fieldPhraseStart } from './entry-identity';
import type { Condition, View } from './entry-view';

/** The board and the calendar of an entry list: what each reads, and where each puts an entry. */

const MONTH = /^(?!0000|9999)\d{4}-(0[1-9]|1[0-2])$/;

/**
 * The month a calendar opens on: the one asked for, or the current one in UTC.
 * The server cannot know the reader's zone, so the page moves to the reader's
 * own month when it is another.
 */
export function monthOf(asked: string | null, now = new Date()): string {
	return asked && MONTH.test(asked) ? asked : now.toISOString().slice(0, 7);
}

/**
 * The view a calendar reads: the reader's own, earliest first, narrowed to
 * the days on screen. A datetime is read a day more on each side, because a
 * day of the reader's zone starts and ends up to 14 hours off the same day in
 * UTC. The list takes each condition once, so where the reader already bounds
 * the field the tighter bound is sent. "Any filter" would join the days to
 * the other conditions with or, so there the days do not narrow the read.
 */
export function calendarView(view: View, schema: Schema, days: CalendarRange): View {
	const field = schema.fields.find((f) => f.name === view.layout?.field);
	if (!field) return view;
	const read: View = { ...view, sort: field.name };
	if (view.match === 'any' && view.filters.length > 1) return read;

	const timed = field.field_type === 'datetime';
	const at = (day: string, by: number) => {
		const moved = new Date(Date.parse(day) + by * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
		return timed ? `${moved}T00:00:00Z` : moved;
	};
	const bounds: Condition[] = [
		{ key: field.name, op: 'gte', values: [at(days.start, timed ? -1 : 0)] },
		{ key: field.name, op: 'lt', values: [at(days.end, timed ? 2 : 1)] },
	];
	const same = (a: Condition, b: Condition) => a.key === b.key && a.op === b.op;
	const tightest = bounds.map((bound) => {
		const held = view.filters.find((f) => same(f, bound));
		if (!held) return bound;
		const later = Date.parse(held.values[0]) > Date.parse(bound.values[0]);
		return later === (bound.op === 'gte') ? held : bound;
	});
	const others = view.filters.filter((f) => !bounds.some((b) => same(f, b)));
	return { ...read, match: 'all', filters: [...others, ...tightest] };
}

/** An entry on the board, with the value of the field the board groups by. */
export type EntryCard = BoardCard & { value: unknown };

/** The id of the column for entries with no value. No option is empty. */
export const NO_VALUE = '';

const columnOf = (value: unknown): string => (value === null || value === undefined ? NO_VALUE : String(value));

/**
 * One column per option, in the order the content type stores them, then one
 * for entries with no value. A value that is no longer an option keeps a
 * column while an entry holds it, because the entry would otherwise be
 * missing from the board without a word.
 */
export function boardColumns<C extends EntryCard>(field: SchemaField, cards: C[]): BoardColumn<C>[] {
	const held = new Map<string, C[]>((field.options ?? []).map((option) => [option, []]));
	if (!field.required) held.set(NO_VALUE, []);
	for (const card of cards) {
		const id = columnOf(card.value);
		held.set(id, [...(held.get(id) ?? []), card]);
	}
	return [...held].map(([id, inside]) => ({
		id,
		label: id === NO_VALUE ? 'Not set' : id,
		count: inside.length,
		cards: inside,
	}));
}

/** `raw` as a map from a state to the states after it, or null when it is not one. */
function movesOf(raw: unknown): Record<string, string[]> | null {
	if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const lists = Object.values(raw);
	return lists.every((list) => Array.isArray(list)) ? (raw as Record<string, string[]>) : null;
}

const eitherOf = new Intl.ListFormat('en-US', { type: 'disjunction' });

/**
 * Why a card cannot go from one column to another, or null when the write
 * decides. It reads the same map of moves the write is held to, so a move
 * that would be refused is never sent. A map it cannot read refuses nothing
 * here.
 */
export function moveRefusal(field: SchemaField, from: string, to: string): string | null {
	const label = fieldPhraseStart(field.name);
	const options = field.options ?? [];
	if (from === to) return 'Cards follow the order of the list, so a card cannot change place within its column.';
	if (field.read_only && from !== NO_VALUE) return `${label} cannot change once it is set.`;
	if (to === NO_VALUE && field.required) return `${label} needs a value.`;
	if (to !== NO_VALUE && !options.includes(to)) return `${to} is no longer an option of ${fieldPhrase(field.name)}.`;

	const rule = field.validation?.find((r) => r.rule === 'transitions');
	const allowed = movesOf(rule?.params?.allowed);
	const approvals = movesOf(rule?.params?.approvals ?? {});
	const initial = rule?.params?.initial;
	if (!rule || !allowed || !approvals || !Array.isArray(initial)) return null;

	// An entry with no value, or with one that is no longer an option, enters
	// the map at an initial state.
	const enters = !options.includes(from);
	if (enters && to === NO_VALUE) return null;
	const reserved = enters ? [] : (approvals[from] ?? []);
	const open = enters ? (initial as string[]) : (allowed[from] ?? []).filter((state) => !reserved.includes(state));
	if (open.includes(to)) return null;
	if (rule.message) return rule.message;
	if (reserved.includes(to)) return `Moving from ${from} to ${to} needs an approval.`;
	if (enters) return `An entry with no current option can move only to ${eitherOf.format(open)}.`;
	if (open.length > 0) return `From ${from}, an entry can move only to ${eitherOf.format(open)}.`;
	return reserved.length > 0 ? `An entry can leave ${from} only through an approval.` : `An entry cannot leave ${from}.`;
}
