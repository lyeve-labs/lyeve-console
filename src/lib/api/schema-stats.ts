import type { HttpClient } from '@lyeve-labs/client';

/** The most content types one batch stats request may name. */
export const STATS_BATCH = 200;

/** One content type's figures, as the batch stats route answers them. */
export interface SchemaStats {
	rows: number;
	/** When a row last changed, or null for an empty table. */
	last_updated?: string | null;
}

/**
 * Row counts and last changes by content type name, two hundred types a
 * request. A type the engine leaves out, and every type of a request that
 * failed, is missing from the answer rather than counted as empty.
 */
export async function readSchemaStats(client: HttpClient, names: string[]): Promise<Record<string, SchemaStats>> {
	const chunks: string[][] = [];
	for (let i = 0; i < names.length; i += STATS_BATCH) chunks.push(names.slice(i, i + STATS_BATCH));
	const read = await Promise.allSettled(
		chunks.map((chunk) =>
			client.get<{ name: string; rows: number; last_updated?: string | null }[]>(
				`/api/admin/schemas/batch-stats?names=${chunk.map(encodeURIComponent).join(',')}`,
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
