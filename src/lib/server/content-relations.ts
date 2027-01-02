import type { RequestEvent } from '@sveltejs/kit';
import { ApiError, type HttpClient, type Schema, type SchemaField } from '@lyeve-labs/client';
import { getSchema } from '@lyeve-labs/client-rest';
import type { InverseEntries } from '#lib/components/content/inverse-entries.ts';
import { inverseKey, isInverse } from '#lib/relations.ts';
import { statedTotal, totalOf, type ListEnvelope } from '#lib/api/list.ts';
import { entryLabel } from '#lib/utils/entry-identity.ts';
import { DEFAULT_LIMIT, apiQuery, listPath, readView, viewQuery } from '#lib/utils/entry-view.ts';
import { authedHeaders } from '#lib/server/authz.ts';
import { couldNotLoad } from '#lib/outage.ts';
import { plural } from '#lib/format.ts';
import type { LinkChanges } from '#lib/utils/content-form.ts';

/** The most links the engine returns in one read. */
const LINK_PAGE = 500;

type LinkRow = { id: string; target_id: string };

/**
 * Every link of one field. The editor's read and the save's read both take
 * all of them, so a link is shown, removed or left alone wherever it sits.
 * The engine leaves out the links the reader may not see, and takes them off
 * the total of that page alone, so what remains is counted per page.
 */
async function readLinks(read: (path: string) => Promise<unknown>, entryID: string, fieldName: string): Promise<LinkRow[]> {
	const links: LinkRow[] = [];
	for (let offset = 0; ; offset += LINK_PAGE) {
		const body = (await read(
			`/api/admin/content/${encodeURIComponent(entryID)}/relationships?field=${encodeURIComponent(fieldName)}&limit=${LINK_PAGE}&offset=${offset}`,
		)) as ListEnvelope<LinkRow> | LinkRow[] | null;
		const rows = Array.isArray(body) ? body : body?.data;
		if (!Array.isArray(rows)) throw new Error('the answer holds no list of links');
		links.push(...rows);
		if ((statedTotal(body) ?? 0) - offset - rows.length <= 0) return links;
	}
}

/**
 * The target ids of each many_to_many field of an entry, read from the rows a
 * save changes. The body holds no link, so a picker seeded from the body
 * alone opens empty and shows none of them. A field
 * whose rows could not be read is listed in `failed`, and the editor leaves it
 * out of the save so its links stay as they are.
 */
export async function readEntryLinks(
	client: HttpClient,
	entryID: string,
	fields: readonly SchemaField[],
): Promise<{ links: Record<string, string[]>; failed: string[] }> {
	const linked = fields.filter(
		(f) => !f.system && f.field_type === 'relation' && f.relation_type === 'many_to_many',
	);
	const read = await Promise.all(
		linked.map(async (f) => {
			try {
				const rows = await readLinks((path) => client.get<unknown>(path), entryID, f.name);
				return { name: f.name, ids: [...new Set(rows.map((row) => row.target_id).filter(Boolean))] };
			} catch {
				return { name: f.name, ids: null };
			}
		}),
	);
	const links: Record<string, string[]> = {};
	const failed: string[] = [];
	for (const { name, ids } of read) {
		if (ids) links[name] = ids;
		else failed.push(name);
	}
	return { links, failed };
}

/**
 * A many_to_many field whose links did not all reach the plugin. The entry
 * itself was written, so the action says that and names the field instead
 * of reporting the whole save as failed or as done.
 */
export class RelationWriteError extends Error {
	constructor(
		readonly field: string,
		message: string,
	) {
		super(message);
		this.name = 'RelationWriteError';
	}
}

/** What a link write that got no answer says. Saving again changes only what is still missing. */
function linksUnconfirmed(field: string): string {
	return `Check whether the links in ${field} were saved, then try again.`;
}

/**
 * The many_to_many side of a content entry, written through the admin store.
 *
 * It lives here rather than in the editor because the create page needs the
 * same reconciliation: an entry and its pivot rows have to land in one store.
 * Writing the entry through the admin API and its relations through /api/v1
 * would hand the v1 store an id it has never seen.
 */
/**
 * Make the changes a form sent to one many_to_many field.
 *
 * `/relationships/{id}` deletes a single relationship named by its own id, so
 * the rows are read first to find the ones to remove. Every other row is left
 * alone: its sort order survives, and so does a link somebody else added after
 * the form was filled, which the entry's ETag does not catch.
 */
export async function setRelations(
	event: RequestEvent,
	entryID: string,
	fieldName: string,
	{ add, remove }: LinkChanges,
) {
	// Through authedHeaders, not a bag built here: the DELETE and POST below are
	// writes, and event.fetch forwards the session cookie, so the engine applies
	// the double-submit CSRF check and refuses a call carrying Bearer alone.
	const headers = authedHeaders(event);
	const fetch = event.fetch;
	const base = `/api/admin/content/${encodeURIComponent(entryID)}/relationships`;

	// Read whole before the first write, so a page that fails changes nothing.
	const current = await readLinks(
		async (path) => {
			const res = await fetch(path, { headers });
			if (!res.ok) throw new Error(`the links answered ${res.status}`);
			return res.json();
		},
		entryID,
		fieldName,
	).catch(() => {
		throw new RelationWriteError(fieldName, couldNotLoad(`the links in ${fieldName}`, { reload: true }));
	});

	const held = new Set(current.map((r) => r.target_id));

	// Every response is read. The plugin refuses a link for a role, a missing
	// target or an outage, and a refusal left unread is a save reported as done
	// while the field still holds what it held.
	const removed = await Promise.all(
		current
			.filter((r) => remove.includes(r.target_id))
			.map((r) =>
				fetch(`${base}/${encodeURIComponent(r.id)}`, { method: 'DELETE', headers }),
			),
	);

	const added = await Promise.all(
		add
			.filter((id) => !held.has(id))
			.map((id, i) =>
				fetch(base, {
					method: 'POST',
					headers: { ...headers, 'Content-Type': 'application/json' },
					body: JSON.stringify({
						target_id: id,
						field_name: fieldName,
						rel_type: 'many_to_many',
						sort_order: i,
					}),
				}),
			),
	);

	const refused = (r: Response) => !r.ok && r.status < 500;
	// A 404 says somebody else removed the link after the read above.
	const notRemoved = removed.filter((r) => refused(r) && r.status !== 404).length;
	const notAdded = added.filter(refused).length;
	const lost = [...removed, ...added].some((r) => r.status >= 500);
	const said: string[] = [];
	if (notRemoved + notAdded > 0) {
		const parts = [
			notAdded > 0 ? `add ${notAdded} ${plural(notAdded, 'link')}` : '',
			notRemoved > 0 ? `remove ${notRemoved} ${plural(notRemoved, 'link')}` : '',
		].filter(Boolean);
		said.push(`Could not ${parts.join(' or ')} in ${fieldName}.`);
	}
	if (lost) said.push(linksUnconfirmed(fieldName));
	if (said.length > 0) throw new RelationWriteError(fieldName, said.join(' '));
}

/**
 * Change every many_to_many field a form sent, each on its own so a refusal
 * in one does not stop the rest. Answers null when every link landed,
 * and otherwise one sentence per field that did not.
 */
export async function setEntryRelations(
	event: RequestEvent,
	entryID: string,
	byField: Record<string, LinkChanges>,
): Promise<string | null> {
	const fields = Object.keys(byField);
	const settled = await Promise.allSettled(
		fields.map((field) => setRelations(event, entryID, field, byField[field])),
	);
	const failures = settled.flatMap((result, i) => {
		if (result.status === 'fulfilled') return [];
		return result.reason instanceof RelationWriteError
			? [result.reason.message]
			: [linksUnconfirmed(fields[i])];
	});
	return failures.length > 0 ? failures.join(' ') : null;
}

/** The most entries a has_many panel lists before it links to the rest. */
export const INVERSE_PAGE = 20;

/** Why the entries of the content type named `type` were not read: the reader's role, or a failure. */
function unread(err: unknown, type: string): InverseEntries {
	return err instanceof ApiError && err.status === 403 ? { state: 'forbidden', type } : { state: 'failed' };
}

type ListedRow = { id: string; title?: string; body?: Record<string, unknown> };

/**
 * The entries each has_one and has_many field of an entry resolves to, by
 * field name. The key lives on the other content type, so each field reads
 * that type's list filtered on the belongs_to the rule finds, the same request
 * the list page makes for that filter. Each other content type is read once,
 * however many fields point at it.
 */
export async function readInverseEntries(
	client: HttpClient,
	source: string,
	entryID: string,
	fields: readonly SchemaField[],
): Promise<Record<string, InverseEntries>> {
	const inverse = fields.filter((f) => !f.system && isInverse(f));
	const targets = [...new Set(inverse.map((f) => f.relation_to).filter((t): t is string => !!t))];
	// null when the content type is not there.
	const defs = new Map<string, Schema | null | InverseEntries>(
		await Promise.all(
			targets.map(async (name) => {
				const def = await getSchema(name, client).then(
					(d): Schema | null | InverseEntries => d,
					(err: unknown) => (err instanceof ApiError && err.status === 404 ? null : unread(err, name)),
				);
				return [name, def] as const;
			}),
		),
	);
	const read = await Promise.all(
		inverse.map(async (f): Promise<[string, InverseEntries]> => {
			const def = f.relation_to ? defs.get(f.relation_to) : null;
			if (def && 'state' in def) return [f.name, def];
			const key = inverseKey(source, f, def ?? undefined);
			if (!key.ok || !def) return [f.name, { state: 'unresolved' }];
			const filter = new URLSearchParams({ [`filters[${key.field.name}][eq]`]: entryID });
			// A has_one serves only its newest entry, by creation time with the id
			// breaking a tie, and the list orders that way on this sort.
			const hasOne = f.relation_type === 'has_one';
			if (hasOne) filter.set('sort', '-created_at');
			// The list drops a filter its field cannot take, and an unfiltered
			// read would show entries that do not point here.
			const view = readView(filter, def, hasOne ? 1 : INVERSE_PAGE);
			if (view.filters.length !== 1) return [f.name, { state: 'unresolved' }];
			try {
				const body = await client.get<ListEnvelope<ListedRow>>(`/api/admin/content?${apiQuery(def.name, view, '', 0)}`);
				const rows = body.data ?? [];
				const items = rows.map((row) => ({
					id: row.id,
					label: entryLabel({
						id: row.id,
						data: { ...(row.body ?? {}), ...(row.title !== undefined ? { title: row.title } : {}) },
					}),
					href: `${listPath(def.name)}/${encodeURIComponent(row.id)}`,
				}));
				const total = hasOne ? items.length : Math.max(totalOf(body), items.length);
				const listHref =
					total > items.length ? `${listPath(def.name)}${viewQuery({ ...view, limit: DEFAULT_LIMIT }, def)}` : null;
				return [f.name, { state: 'read', items, total, listHref }];
			} catch (err) {
				return [f.name, unread(err, def.display_name || def.name)];
			}
		}),
	);
	return Object.fromEntries(read);
}
