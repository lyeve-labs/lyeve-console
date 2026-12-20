import type { HttpClient } from '@lyeve-labs/client';

/** The most content types one batch stats request may name. */
export const STATS_BATCH = 200;

/**
 * The longest list of names one request carries, encoded. A proxy refuses a
 * request line past its limit, 8 KB in nginx by default, and the counts of
 * that request would then be missing without a word.
 */
export const STATS_QUERY_LIMIT = 4000;

/** One content type's figures, as the batch stats route answers them. */
export interface SchemaStats {
	rows: number;
	/** When a row last changed, or null for an empty table. */
	last_updated?: string | null;
}

/**
 * The names split into lists of encoded names, each closed at two hundred
 * names or before its query would pass the length limit. A list always takes
 * at least one name.
 */
function chunksOf(names: string[]): string[][] {
	const chunks: string[][] = [];
	let chunk: string[] = [];
	let length = 0;
	for (const name of names.map(encodeURIComponent)) {
		if (chunk.length === STATS_BATCH || (chunk.length > 0 && length + 1 + name.length > STATS_QUERY_LIMIT)) {
			chunks.push(chunk);
			chunk = [];
			length = 0;
		}
		length += (chunk.length > 0 ? 1 : 0) + name.length;
		chunk.push(name);
	}
	if (chunk.length > 0) chunks.push(chunk);
	return chunks;
}

/**
 * Row counts and last changes by content type name, at most two hundred
 * types a request. A type the engine leaves out, and every type of a request
 * that failed, is missing from the answer rather than counted as empty.
 */
export async function readSchemaStats(client: HttpClient, names: string[]): Promise<Record<string, SchemaStats>> {
	const read = await Promise.allSettled(
		chunksOf(names).map((chunk) =>
			client.get<{ name: string; rows: number; last_updated?: string | null }[]>(
				`/api/admin/schemas/batch-stats?names=${chunk.join(',')}`,
			),
		),
	);
	const out: Record<string, SchemaStats> = {};
	for (const result of read) {
		if (result.status !== 'fulfilled' || !Array.isArray(result.value)) continue;
		for (const item of result.value) out[item.name] = { rows: item.rows, last_updated: item.last_updated };
	}
	return out;
}
