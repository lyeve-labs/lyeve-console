import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { authedClient } from '#lib/server/authz.ts';
import { readError } from '#lib/server/read-error.ts';
import { MAX_QUERY, RELATION_PAGE } from '#lib/server/relation-choices.ts';

/** A content type's name, as the engine holds every one. */
const TYPE_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;

type ListedRow = { id: string; title?: string };

/**
 * The relation picker's search, as the reader types.
 *
 * The picker sits inside the entry form, and a search on every keystroke
 * cannot re-run the editor's load, so the picker reads here. The route reads
 * the session cookie and calls the engine as the person, and returns one page
 * of matches with only the id and the title the picker draws. A failure
 * answers a status and a sentence of the console's own, never the engine's
 * text. A GET changes nothing, so it needs no CSRF token. A search the
 * picker cancels cancels the engine call with it.
 */
export const GET: RequestHandler = async (event) => {
	const type = event.url.searchParams.get('type') ?? '';
	const q = (event.url.searchParams.get('q') ?? '').trim();
	if (!TYPE_NAME.test(type)) error(400, 'Choose a content type to search.');
	if (q === '' || q.length > MAX_QUERY) error(400, `Enter a search of 1 to ${MAX_QUERY} characters.`);

	const client = authedClient(event);
	const query = new URLSearchParams({ schema: type, q, limit: String(RELATION_PAGE), offset: '0' });
	let rows: ListedRow[];
	try {
		rows = (await client.get<{ data?: ListedRow[] }>(`/api/admin/content?${query}`, { signal: event.request.signal })).data ?? [];
	} catch (err) {
		readError(err, 'This content type no longer exists.');
	}
	return json(
		{ items: rows.map((row) => ({ id: row.id, title: row.title ?? '' })) },
		{ headers: { 'Cache-Control': 'no-store' } },
	);
};
