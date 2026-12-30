/**
 * The entries a relation field offers, read from the admin listing.
 *
 * The picker is fed one page of the related collection. A collection larger
 * than that page is cut, and a picker that says nothing about it reads as the
 * whole collection. A read that failed is not a collection with no entries, so
 * each read says which of the three it was. The entries the edited entry
 * already links to are read by id when the page does not hold them, so the
 * picker shows their titles rather than nothing.
 */
import { ApiError, type HttpClient, type Schema, type SchemaField } from '@lyeve-labs/client';
import { getSchema } from '@lyeve-labs/client-rest';
import type { RelationChoices } from '#lib/components/content/relation-choices.ts';
import { ENTRY_ID, entryTitle, shortId } from '#lib/utils/entry-identity.ts';
import { fieldKey } from '#lib/utils/content-form.ts';

/**
 * The entries a picker is fed. Each listed row carries its whole body, which
 * the picker never shows, so the page stays small and the reader enters an
 * entry past it by its ID.
 */
export const RELATION_PAGE = 50;

/** The longest search a picker sends, in characters. */
export const MAX_QUERY = 100;

type ListedRow = { id: string; title?: string; slug?: string; body?: Record<string, unknown> };

/**
 * The related type's fields an assistant may read, or null when it marks
 * none. A type that cannot be read counts as marking every field, so its
 * entries reach the assistant by short id.
 */
async function unmarkedFields(client: HttpClient, schema: string): Promise<SchemaField[] | null> {
	const def = await getSchema(schema, client).catch((): Schema | null => null);
	const fields = def?.fields ?? [];
	if (def && !fields.some((f) => f.no_ai || f.private)) return null;
	return fields.filter((f) => !f.no_ai && !f.private);
}

/**
 * An entry's name from the fields the type does not mark, else its short id.
 * The title and slug columns are skipped, because either can be derived from
 * a marked field, and so is a slug field the editor may have derived.
 */
function assistantLabel(row: ListedRow, fields: SchemaField[]): string {
	const data = Object.fromEntries(
		fields.filter((f) => f.name !== 'slug' && row.body && f.name in row.body).map((f) => [f.name, row.body?.[f.name]]),
	);
	return entryTitle({ id: row.id, data }, fields).label || shortId(row.id);
}

/** How many linked entries are read by id at once. */
const LINKED_BATCH = 8;

/**
 * Entries by id, one request each, for an engine whose list has no id
 * filter. At most a page of them is read, a few at a time, so an entry with
 * hundreds of links does not open with hundreds of requests at once. One
 * past that cap, and one that no longer exists, keeps its id with no title.
 * Any other failure throws.
 */
async function readEach(client: HttpClient, ids: string[]): Promise<ListedRow[]> {
	const rows: ListedRow[] = [];
	const read = ids.slice(0, RELATION_PAGE);
	for (let i = 0; i < read.length; i += LINKED_BATCH) {
		const batch = read.slice(i, i + LINKED_BATCH).map((id) =>
			client
				.get<ListedRow>(`/api/admin/content/${encodeURIComponent(id)}`)
				.then((e): ListedRow => ({ id, title: e.title, slug: e.slug, body: e.body }))
				.catch((err: unknown) => {
					if (err instanceof ApiError && err.status === 404) return { id };
					throw err;
				}),
		);
		rows.push(...(await Promise.all(batch)));
	}
	return [...rows, ...ids.slice(RELATION_PAGE).map((id) => ({ id }))];
}

/**
 * The refusal of an engine whose content list predates the id filter. It
 * refuses every filter key it does not know by name.
 */
function lacksIdFilter(err: unknown): boolean {
	return err instanceof ApiError && err.status === 400 && err.message === 'unknown filter key: id';
}

/**
 * Entries of `schema` by id, for the ones a first page did not hold: one
 * list request per page of ids. An id the list does not return no longer
 * exists, and an id that is not an entry ID is never sent, so each keeps its
 * id with no title and the picker names it by its short id. On an engine
 * without the id filter they are read one by one instead. Any other failure
 * throws, so the picker is drawn as failed.
 */
export async function readEntries(client: HttpClient, schema: string, ids: string[]): Promise<ListedRow[]> {
	const wanted = ids.filter((id) => ENTRY_ID.test(id));
	if (wanted.length === 0) return ids.map((id) => ({ id }));
	// Keyed in lower case: the engine answers its ids that way, and a held id
	// may be stored in upper case.
	const found = new Map<string, ListedRow>();
	try {
		for (let i = 0; i < wanted.length; i += RELATION_PAGE) {
			const query = new URLSearchParams({ schema, limit: String(RELATION_PAGE), offset: '0' });
			for (const id of wanted.slice(i, i + RELATION_PAGE)) query.append('filters[id][in]', id);
			const body = await client.get<{ data?: ListedRow[] }>(`/api/admin/content?${query}`);
			for (const row of body.data ?? []) found.set(row.id.toLowerCase(), row);
		}
	} catch (err) {
		if (!lacksIdFilter(err)) throw err;
		for (const row of await readEach(client, wanted)) found.set(row.id.toLowerCase(), row);
	}
	return ids.map((id) => {
		const row = found.get(id.toLowerCase());
		return row ? { ...row, id } : { id };
	});
}

async function readOne(client: HttpClient, schema: string, labels: boolean, linked: string[]): Promise<RelationChoices> {
	try {
		const query = new URLSearchParams({ schema, limit: String(RELATION_PAGE), offset: '0' });
		const [body, unmarked] = await Promise.all([
			client.get<{ data?: ListedRow[]; total_count?: number }>(`/api/admin/content?${query}`),
			labels ? unmarkedFields(client, schema) : null,
		]);
		const page = body.data ?? [];
		const missing = linked.filter((id) => !page.some((e) => e.id === id));
		const rows = [...page, ...(await readEntries(client, schema, missing))];
		const items = rows.map((e) => ({
			id: e.id,
			schema_name: schema,
			created_at: '',
			updated_at: '',
			data: { title: e.title ?? '' },
		}));
		const counted = typeof body.total_count === 'number' ? body.total_count : items.length;
		return {
			items,
			total: Math.max(counted, items.length),
			failed: false,
			...(unmarked ? { assistantLabels: Object.fromEntries(rows.map((e) => [e.id, assistantLabel(e, unmarked)])) } : {}),
		};
	} catch (err) {
		const unread = { items: [], total: 0, failed: true };
		if (!(err instanceof ApiError && err.status === 403)) return unread;
		const def = await getSchema(schema, client).catch((): Schema | null => null);
		return { ...unread, refused: def?.display_name || schema };
	}
}

/** The ids `data` links to through the fields that point at `schema`. */
function linkedIds(fields: SchemaField[], schema: string, data: Record<string, unknown>): string[] {
	const ids = fields
		.filter((f) => f.relation_to === schema)
		.flatMap((f) => {
			const held = data[fieldKey(f)];
			return Array.isArray(held) ? held : [held];
		})
		.filter((id): id is string => typeof id === 'string' && id !== '');
	return [...new Set(ids)];
}

/**
 * One read per related collection the fields point at, keyed by its name.
 * `assistantLabels: false` skips the related type's definition, which only
 * the labels need, for a screen with no assistant. `linked` is the edited
 * entry's form data, whose relations the pickers show past the first page.
 */
export async function readRelationChoices(
	client: HttpClient,
	fields: SchemaField[],
	{ assistantLabels = true, linked = {} }: { assistantLabels?: boolean; linked?: Record<string, unknown> } = {},
): Promise<Record<string, RelationChoices>> {
	const pickers = fields.filter((f) => f.field_type === 'relation' && f.relation_to);
	const names = [...new Set(pickers.map((f) => f.relation_to as string))];
	const reads = await Promise.all(
		names.map((name) => readOne(client, name, assistantLabels, linkedIds(pickers, name, linked))),
	);
	return Object.fromEntries(names.map((name, i) => [name, reads[i]]));
}
