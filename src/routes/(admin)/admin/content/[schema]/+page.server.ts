import type { PageServerLoad, Actions } from './$types';
import { fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { ApiError, type HttpClient, type Schema, type SchemaField } from '@lyeve-labs/client';
import { getSchemas } from '@lyeve-labs/client-rest';
import { calendarRange } from '@lyeve-labs/ui-kit';
import { authedClient, etagOf, exactParse, onlyAt, requireUser, stripProtectedFields, withExactIntegers } from '#lib/server/authz.ts';
import { ENTRY_CHANGED, actionError, actionFailure } from '#lib/server/action-error.ts';
import { couldNotLoad } from '#lib/outage.ts';
import { fieldRefusalOf } from '#lib/server/content-validation.ts';
import { readError } from '#lib/server/read-error.ts';
import { gateOf, section, type Gate, type Section } from '#lib/api/gate.ts';
import { pageWindow, pastEndOffset, totalOf, withOffset, type ListEnvelope } from '#lib/api/list.ts';
import { fieldKey } from '#lib/utils/content-form.ts';
import { calendarView, monthOf } from '#lib/utils/entry-layouts.ts';
import { asked } from '#lib/server/asked.ts';
import {
	UNKNOWN_ACCESS,
	accessOf,
	joinAccess,
	withoutHidden,
	type TypeAccess,
} from '#lib/utils/content-access.ts';
import {
	DEFAULT_LIMIT,
	VIEW_COOKIE,
	apiQuery,
	filterKeys,
	hasViewParam,
	layoutFields,
	readView,
	viewQuery,
	type View,
} from '#lib/utils/entry-view.ts';
import { readEntries } from '#lib/server/relation-choices.ts';
import { readListDefinitions } from '#lib/server/list-definitions.ts';
import type { HeldTitles } from '#lib/components/content/relation-choices.ts';
import { ENTRY_ID, NAME_FIELDS } from '#lib/utils/entry-identity.ts';

/** One row of the admin content listing, before it is reshaped for the table. */
type EntryRow = {
	id: string;
	/** The content type the entry belongs to. */
	schema?: string;
	title?: string;
	body?: Record<string, unknown>;
	status?: string;
	created_at: string;
	updated_at: string;
	/** The ids linked to the entry by each relation that is not belongs_to, by field name. */
	links?: Record<string, unknown>;
};

/**
 * The engine's own ceiling on a page size. It clamps anything larger instead of
 * refusing it, so a bigger request comes back silently truncated and the caller
 * cannot tell a full page from a short one. A limit+1 has-more probe above the
 * ceiling is served short and reads as the end of the collection while rows
 * remain. So the count comes off the envelope, and no request asks for more
 * than the server will give.
 */
const MAX_LIMIT = 500;

const ENTRIES_FAILED = couldNotLoad('entries');
const SCHEMAS_FAILED = couldNotLoad('the other content types');

/**
 * The admin list refuses a filter it cannot apply with a 400. The load drops
 * what the content type does not allow, so a refusal left over is one this
 * console could not foresee, and the reader's way out is the filters.
 */
const FILTERS_REFUSED = 'Could not load entries with these filters. Change or clear the filters.';

/**
 * The admin list's refusal of a filter, a sort or a search on a field the
 * reader's rules hide. Its status is the type refusal's, so only the
 * sentence tells the two apart.
 */
const HIDDEN_FIELD_QUERIED = 'a filter or sort names a field this caller cannot read';

function entriesGate(err: unknown): Gate {
	if (err instanceof ApiError && err.status === 400) return { state: 'error', message: FILTERS_REFUSED };
	if (err instanceof ApiError && err.status === 403 && (err.body as { error?: unknown } | undefined)?.error === HIDDEN_FIELD_QUERIED) {
		return { state: 'error', message: FILTERS_REFUSED };
	}
	return gateOf(err, ENTRIES_FAILED);
}

/**
 * Entries are listed through the admin API, which holds every entry with its
 * status and history, those written in the console and those written through
 * the Content API alike. The load normalizes the admin rows into the shape the
 * page table expects (data.<field> plus data._status).
 *
 * The view (filters, order, columns, status and page size) comes from the URL.
 * A URL that names none opens the view this browser last used on this list,
 * by a redirect, so the address shows it and the page never draws the
 * unfiltered list first. The page writes that cookie, never the load: hover
 * preloading runs a load for links nobody opens.
 */
export const load: PageServerLoad = async (event) => {
	const { params, url, cookies } = event;
	const client = authedClient(event);

	const { limit, offset: askedOffset } = pageWindow(url, DEFAULT_LIMIT, MAX_LIMIT);
	const q = (url.searchParams.get('q') ?? '').trim();

	// A filter path resolves against the related content types' definitions.
	// They are read here and not taken from the layout's data, because a page
	// that awaits its parents makes the server run every layout above it again
	// on each filter, sort and page turn. The layout shares this read within a
	// request.
	const [schemas, { def: fullDef, defs: related, access: probed }] = await Promise.all([
		section<Schema[]>(getSchemas(client), SCHEMAS_FAILED),
		readListDefinitions(event, params.schema).catch((err: unknown) =>
			readError(err, 'This content type no longer exists.'),
		),
	]);
	// What the reader may do with the type. A field the rules hide is no column, filter or sort, so a saved
	// view that names one opens without it rather than as a refusal.
	let access: TypeAccess = probed[params.schema] ?? UNKNOWN_ACCESS;
	let schemaDef = withoutHidden(fullDef, access.hidden);

	if (!hasViewParam(url.searchParams)) {
		const saved = cookies.get(VIEW_COOKIE);
		// Only a page view opens the saved view. A form posted to this page
		// without JavaScript runs its action and then this load, and a
		// redirect there would send the browser to repeat the post at an
		// address with no action.
		if (saved && event.request.method === 'GET') {
			const savedUrl = new URL(url);
			savedUrl.search = saved;
			// A plain address opens the table, so only the address chooses a layout.
			const view = {
				...readView(
					savedUrl.searchParams,
					schemaDef,
					pageWindow(savedUrl, DEFAULT_LIMIT, MAX_LIMIT).limit,
					related,
				),
				layout: undefined,
			};
			// A saved view that is the default one, or that no longer applies to
			// this content type, opens the plain list.
			if (viewQuery(view, schemaDef)) {
				const kept = Number(url.searchParams.get('offset')) || 0;
				redirect(307, `${url.pathname}${viewQuery(view, schemaDef, { explicit: true, q, offset: kept })}`);
			}
		}
	}

	let view = readView(url.searchParams, schemaDef, limit, related);
	// A board and a calendar have no pages. Each reads the most entries one
	// request returns, and says so when the view holds more.
	const month = view.layout?.kind === 'calendar' ? monthOf(url.searchParams.get('month')) : null;
	const offset = view.layout ? 0 : askedOffset;
	const asked = month ? calendarView(view, schemaDef, calendarRange(month)) : view;
	const query = apiQuery(params.schema, view.layout ? { ...asked, limit: MAX_LIMIT } : view, q, offset);
	// Streamed, so the table never waits for the filter's titles.
	const filterTitles = heldTitles(client, view, schemaDef, related);
	const listed = await section(
		client.get<ListEnvelope<EntryRow>>(`/api/admin/content?${query}`),
		entriesGate,
	);
	// The rows report the reader's access as it is now, which a rule written
	// since the access read above may have changed.
	if (listed.ok && listed.value.data?.length) {
		access = joinAccess(access, accessOf(listed.value.data[0]));
		schemaDef = withoutHidden(fullDef, access.hidden);
		view = readView(url.searchParams, schemaDef, limit, related);
	}
	const fields = schemaDef.fields ?? [];

	const base = {
		schemas,
		schemaDef,
		access,
		activeSchema: params.schema,
		status: view.status,
		limit,
		offset,
		q,
		month,
		view,
		filterTitles,
	};
	if (!listed.ok) {
		return { ...base, items: listed as Section<ListedEntry[]>, total: 0, anyMatch: null };
	}

	const rows = listed.value.data ?? [];
	// A month with no entries asks once more without its days, so the page can
	// tell a content type with no entries, and a view that matches none, from
	// a quiet month. Null when it was not asked or got no answer.
	const anyMatch =
		month && rows.length === 0
			? await client
					.get<ListEnvelope<EntryRow>>(`/api/admin/content?${apiQuery(params.schema, { ...view, limit: 1 }, q, 0)}`)
					.then((probe) => (probe.data ?? []).length > 0)
					.catch(() => null)
			: null;
	// The table draws the chosen columns, the entry's name and its status. A
	// board or a calendar draws the field it arranges the entries by instead.
	const { layout } = view;
	const shown = fields.filter((f) => (layout ? f.name === layout.field : view.columns.includes(f.name)));
	// The table shows an integer field's stored digits, which the plain read
	// rounds past 2^53. Only a page with an integer column is read again for them.
	const exactRows = shown.some((f) => f.field_type === 'integer')
		? (((exactParse(listed.value) as ListEnvelope<EntryRow> | undefined)?.data ?? []) as EntryRow[])
		: [];
	const entries: ListedEntry[] = rows.map((e, i) => ({
		id: e.id,
		created_at: e.created_at,
		updated_at: e.updated_at,
		data: {
			...(e.body && typeof e.body === 'object'
				? withExactIntegers(fields, e.body as Record<string, unknown>, exactRows[i]?.body)
				: {}),
			...(e.title !== undefined ? { title: e.title } : {}),
			_status: e.status ?? 'published',
		} as Record<string, unknown>,
	}));
	for (const [i, entry] of entries.entries()) withLinks(fields, entry.data, rows[i].links);

	// total_count counts the collection, while rows.length counts this page alone.
	// totalOf falls back to the page length when a response carries no count,
	// and that fallback is smaller than the rows already paged past, which
	// would leave the pager claiming fewer entries than the table shows.
	const total = Math.max(totalOf(listed.value), offset + entries.length);
	const back = pastEndOffset(entries.length, limit, offset, totalOf(listed.value));
	if (back !== null) redirect(307, withOffset(url, back));

	// A row carries only what the table draws, and a link is titled only where
	// its column shows. A body can hold a page of rich text the table never draws.
	await nameRelatedEntries(client, shown, entries);
	const kept = new Set<string>(['slug', '_status', ...NAME_FIELDS, ...shown.map((f) => f.name)]);
	for (const entry of entries) {
		entry.data = Object.fromEntries(Object.entries(entry.data).filter(([key]) => kept.has(key)));
	}

	const items: Section<ListedEntry[]> = { ok: true, value: entries };
	return { ...base, items, total, anyMatch };
};

/**
 * The titles of the entries the view's relation filters hold, by id, read
 * by id in one request per content type, since an entry past the choices'
 * first page would show a bare id. One that no longer exists stays a bare
 * id. Any other failure names its content type, whose filter is then drawn
 * as failed and still applies.
 */
async function heldTitles(client: HttpClient, view: View, def: Schema, related: Record<string, Schema>): Promise<HeldTitles> {
	const targets = new Map(
		filterKeys(def, related).flatMap((k) =>
			k.family === 'relation' && k.field?.relation_to ? [[k.key, k.field.relation_to] as const] : [],
		),
	);
	const byType = new Map<string, Set<string>>();
	for (const c of view.filters) {
		const target = targets.get(c.key);
		if (!target || c.op === 'empty') continue;
		const ids = byType.get(target) ?? new Set<string>();
		for (const id of c.values) if (ENTRY_ID.test(id)) ids.add(id);
		byType.set(target, ids);
	}
	const held: HeldTitles = { titles: {}, failed: [] };
	if (![...byType.values()].some((ids) => ids.size > 0)) return held;

	await Promise.all(
		[...byType].map(async ([type, ids]) => {
			try {
				for (const e of await readEntries(client, type, [...ids])) {
					if (e.title) held.titles[e.id] = e.title;
				}
			} catch {
				held.failed.push(type);
			}
		}),
	);
	return held;
}

/** One entry as the table reads it. */
type ListedEntry = {
	id: string;
	created_at: string;
	updated_at: string;
	data: Record<string, unknown>;
};

type ListedItem = { data: Record<string, unknown> };

/**
 * A to-many relation made through the relationships endpoint lives beside
 * the entry, never in its body, so the list sends those ids apart from the
 * body. Each field's value becomes the union of the two, so a cell counts
 * every link. A row from an engine that sends no links keeps its body.
 */
function withLinks(fields: SchemaField[], data: Record<string, unknown>, links: Record<string, unknown> | undefined): void {
	if (!links) return;
	const idOf = (v: unknown) => (v !== null && typeof v === 'object' ? (v as { id?: unknown }).id : v);
	for (const f of fields) {
		const linked = links[f.name];
		if (f.field_type !== 'relation' || (f.relation_type ?? 'belongs_to') === 'belongs_to' || !Array.isArray(linked)) {
			continue;
		}
		const held = Array.isArray(data[f.name]) ? (data[f.name] as unknown[]) : [];
		const ids = new Set(held.map(idOf));
		const merged = [...held, ...linked.filter((id) => !ids.has(id))];
		// An entry with no links arrives with an empty list, and a cell draws an
		// empty list as "0 items" where it draws a missing value as "Not set".
		if (merged.length > 0 || Array.isArray(data[f.name])) data[f.name] = merged;
	}
}

/**
 * A link to one entry of another content type is stored as that entry's id,
 * and a column of ids tells the reader nothing. The linked entries are read
 * by their ids, so a read holds only the entries this page links to, however
 * far down their content type they sit. Every id is replaced by the entry's
 * id and title, the populated shape the table cell already shows by its
 * title. An id the read does not find stays as it is. The link is read under
 * its key column, where the console's form writes it, then under the field
 * name, and is always handed to the table under the field name.
 */
async function nameRelatedEntries(
	client: HttpClient,
	fields: SchemaField[],
	items: ListedItem[],
): Promise<void> {
	const links = fields.filter(
		(f) => f.field_type === 'relation' && f.relation_to && (f.relation_type ?? 'belongs_to') === 'belongs_to',
	);
	// An empty key column is a form left blank, so the field name decides.
	const linkOf = (it: ListedItem, f: SchemaField) => {
		const key = it.data[fieldKey(f)];
		return key === undefined || key === null || key === '' ? it.data[f.name] : key;
	};
	const wanted = new Map<string, Set<string>>();
	for (const f of links) {
		for (const it of items) {
			const id = linkOf(it, f);
			if (typeof id !== 'string' || id === '') continue;
			const ids = wanted.get(f.relation_to as string) ?? new Set<string>();
			wanted.set(f.relation_to as string, ids.add(id));
		}
	}
	if (wanted.size === 0) return;

	const titles = new Map<string, string>();
	await Promise.all(
		[...wanted].map(async ([schema, ids]) => {
			const found = await readEntries(client, schema, [...ids]).catch(() => []);
			for (const e of found) {
				if (e.title) titles.set(e.id, e.title);
			}
		}),
	);

	for (const f of links) {
		for (const it of items) {
			const id = linkOf(it, f);
			if (typeof id === 'string' && titles.has(id)) {
				it.data[f.name] = { id, title: titles.get(id) };
			} else if (id !== undefined && (typeof it.data[f.name] !== 'object' || it.data[f.name] === null)) {
				// A linked entry the body already carries stays as it is.
				it.data[f.name] = id;
			}
		}
	}
}

/** What a post on the selection asked for. A restore is an Undo of a publish. */
type BulkAction = 'publish' | 'unpublish' | 'delete' | 'restore';

/** The statuses an Undo may put back on an entry. */
const RESTORABLE = new Set(['draft', 'published', 'archived']);

/** Why an Undo left an entry whose status moved after the action it undoes. */
const CHANGED_SINCE = "Someone changed this entry's status after you published it.";

/** Why an Undo left an entry deleted since the action it undoes. */
const GONE = 'This entry no longer exists.';

/**
 * Writes in flight at once for one selection. The engine takes one entry per
 * write, and a page of 500 sent at once would hold that many of its
 * connections.
 */
const BULK_CONCURRENCY = 4;

/**
 * Why an entry failed when the engine sent no refusal. A 5xx or a dropped
 * connection can follow a write that landed, so it claims nothing.
 */
const UNCONFIRMED_WRITE = 'Check whether it changed, then try again.';

/**
 * Applies one action to every entry the post names, a few at a time. Each
 * entry stands alone: a refused one is reported with the engine's reason, and
 * the rest still apply.
 */
async function actOnEntries(event: RequestEvent, action: BulkAction) {
	await requireUser(event);
	const client = authedClient(event);
	const form = await event.request.formData();
	const named = form.getAll('id');
	// The page selects at most one page of entries, and a post naming more
	// would hold this request open for every write it asks for.
	if (named.length > MAX_LIMIT) return fail(400, { error: `Choose ${MAX_LIMIT} entries or fewer.` });
	const ids = [...new Set(named.map(String).filter(Boolean))];
	if (ids.length === 0) return fail(400, { error: 'Choose entries first.' });
	// An Undo sends, in the order of the ids, each entry's earlier status and
	// the status the action it undoes set.
	const statuses = action === 'restore' ? form.getAll('status').map(String) : [];
	const set = action === 'restore' ? form.getAll('set').map(String) : [];
	if (
		action === 'restore' &&
		(statuses.length !== named.length || set.length !== named.length || ![...statuses, ...set].every((s) => RESTORABLE.has(s)))
	) {
		return fail(400, { error: 'This form is missing the earlier statuses. Reload the page and try again.' });
	}
	const earlier = new Map(named.map((id, i) => [String(id), { status: statuses[i], set: set[i] }]));

	/** Writes one entry, and answers why it was left alone when it was. */
	const write = async (id: string): Promise<string | null> => {
		const path = `/api/admin/content/${encodeURIComponent(id)}`;
		if (action === 'delete') {
			await client.delete(path);
		} else if (action === 'restore') {
			// An entry whose status moved since the action keeps that change.
			const read = await client.get<{ status?: string }>(path).catch((err: unknown) => {
				if (err instanceof ApiError && err.status === 404) return null;
				throw err;
			});
			if (!read) return GONE;
			const now = read.status;
			const back = earlier.get(id);
			if ((now ?? 'published') !== back?.set) return CHANGED_SINCE;
			await client.put(path, { status: back.status });
		} else {
			await client.put(path, { status: action === 'publish' ? 'published' : 'draft' });
		}
		return null;
	};
	const outcome = new Map<string, string | null>();
	let next = 0;
	const worker = async () => {
		while (next < ids.length) {
			const id = ids[next++];
			try {
				outcome.set(id, await write(id));
			} catch (err) {
				outcome.set(id, actionError(err, UNCONFIRMED_WRITE, UNCONFIRMED_WRITE));
			}
		}
	};
	await Promise.all(Array.from({ length: Math.min(BULK_CONCURRENCY, ids.length) }, worker));

	return {
		bulk: {
			action,
			done: ids.filter((id) => outcome.get(id) === null),
			failed: ids.flatMap((id) => {
				const reason = outcome.get(id);
				return typeof reason === 'string' ? [{ id, reason }] : [];
			}),
		},
	};
}

/** Why a move left an entry whose value changed since the board was read. */
const MOVED_SINCE = 'Someone changed this entry after you opened the board. Reload the page to see the latest version.';

/**
 * Sets the field a board groups by on one entry. The engine replaces the
 * whole body on a write, so the entry is read first and goes back with that
 * one value changed, on the condition that it is still at the revision read.
 * A failure with an empty sentence claims nothing, because the write may have
 * landed.
 */
async function moveEntry(event: RequestEvent) {
	await requireUser(event);
	const client = authedClient(event);
	const form = await event.request.formData();
	const [id, name, from, to] = ['id', 'field', 'from', 'to'].map((key) => String(form.get(key) ?? ''));
	const path = `/api/admin/content/${encodeURIComponent(id)}`;
	try {
		const { def } = await readListDefinitions(event, event.params.schema ?? '');
		if (!id || !layoutFields(def, 'board').some((f) => f.name === name)) {
			return fail(400, { error: 'This content type changed after you opened the board. Reload the page and try again.' });
		}
		const entry = await client.get<EntryRow>(path);
		if (entry.schema !== event.params.schema) {
			return fail(400, { error: 'This entry belongs to another content type. Reload the page and try again.' });
		}
		const exact = exactParse(entry) as EntryRow | undefined;
		const body = stripProtectedFields(withExactIntegers(def.fields, entry.body ?? {}, exact?.body));
		if (String(body[name] ?? '') !== from) return fail(409, { error: MOVED_SINCE });
		// These links are kept beside the entry, and a body that holds one is refused.
		for (const f of def.fields) {
			if (f.field_type === 'relation' && (f.relation_type ?? 'belongs_to') !== 'belongs_to') delete body[f.name];
		}
		await client.put(path, { body: { ...body, [name]: to || null } }, onlyAt(etagOf(entry)));
	} catch (err) {
		if (err instanceof ApiError && err.status === 404) return fail(404, { error: GONE });
		if (err instanceof ApiError && err.status === 412) return fail(412, { error: ENTRY_CHANGED });
		const refused = fieldRefusalOf(err, [name]);
		if (refused) return fail(422, { error: refused.fieldErrors[name] ?? refused.error });
		return actionFailure(err, '', 400, '');
	}
	return { moved: id };
}

export const actions: Actions = {
	moveEntry,

	publishEntries: (event) => actOnEntries(event, 'publish'),

	unpublishEntries: (event) => actOnEntries(event, 'unpublish'),

	restoreEntries: (event) => actOnEntries(event, 'restore'),

	deleteEntries: asked(
		{
			question: 'Delete these entries?',
			detail: 'Their revisions and translations are deleted too.',
			label: 'Delete',
		},
		(event) => actOnEntries(event, 'delete'),
	),

	delete: asked(
		{
			question: 'Delete this entry?',
			detail: 'Its revisions and translations are deleted too.',
			label: 'Delete',
		},
		async (event) => {
			await requireUser(event);
			const { request } = event;
			const client = authedClient(event);
			const form = await request.formData();
			const id = form.get('id') as string;
			if (!id) return fail(400, { error: 'This form is missing its entry. Reload the page and try again.' });
			try {
				await client.delete(`/api/admin/content/${encodeURIComponent(id)}`);
				return { ok: true };
			} catch (err) {
				return actionFailure(err, 'Could not delete the entry. Try again.');
			}
		},
	),
};
