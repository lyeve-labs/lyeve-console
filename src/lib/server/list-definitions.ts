import type { RequestEvent } from '@sveltejs/kit';
import type { HttpClient, Schema } from '@lyeve-labs/client';
import { getSchema } from '@lyeve-labs/client-rest';
import { authedClient } from '#lib/server/authz.ts';
import { readContentAccess } from '#lib/api/content-access.ts';
import { MAX_PATH_RELATIONS, type Definitions } from '#lib/utils/entry-view.ts';
import { UNKNOWN_ACCESS, may, withoutHidden, type TypeAccess } from '#lib/utils/content-access.ts';

/** What the entry list resolves its view against. */
export type ListDefinitions = {
	/** The listed content type as the engine defines it, hidden fields included. */
	def: Schema;
	/** Every content type a filter path reaches, the listed one included, less the hidden fields. */
	defs: Definitions;
	/** What the reader may do with each of them. */
	access: Record<string, TypeAccess>;
};

/*
 * The reads each request has made, by request. The entry list's layout and
 * its page both need them on a full page load, and a page that took them
 * from the layout's data made the server run every layout above it again on
 * a filter, a sort or a page turn. A request reads once, and the next
 * request reads again, so a rule written in between is seen.
 */
const reads = new WeakMap<Request, { name: string; read: Promise<ListDefinitions> }>();

/**
 * The definitions and access of the content type `name` and of every type a
 * filter path reaches from it, read once per request. It rejects with the
 * definition read's failure, which each caller reports in its own way.
 */
export function readListDefinitions(event: RequestEvent, name: string): Promise<ListDefinitions> {
	const held = event.request ? reads.get(event.request) : undefined;
	if (held && held.name === name) return held.read;
	const read = readAll(authedClient(event), name);
	if (event.request) reads.set(event.request, { name, read });
	return read;
}

async function readAll(client: HttpClient, name: string): Promise<ListDefinitions> {
	// The access read needs only the name, so it does not wait for the definition.
	const [def, rights] = await Promise.all([getSchema(name, client), readAccess(client, name)]);
	return { def, ...(await readRelated(client, def, rights)) };
}

/**
 * What the reader may do with a content type. A read that fails reports
 * nothing, so the list's own read reports the failure.
 */
function readAccess(client: HttpClient, name: string): Promise<TypeAccess> {
	return readContentAccess(client, name).catch(() => UNKNOWN_ACCESS);
}

/**
 * The definition of every content type a path of relations reaches from
 * `def`, the listed type's own included, with the fields the reader's rules
 * hide taken out, and what the reader may do with each. A related type whose
 * definition read is refused or fails, or whose entries the reader may not
 * read, is left out, so its fields are not offered and the list still draws.
 * Each related content type is read once, however many fields point at it.
 */
async function readRelated(
	client: HttpClient,
	def: Schema,
	rights: TypeAccess,
): Promise<{ defs: Definitions; access: Record<string, TypeAccess> }> {
	const access: Record<string, TypeAccess> = { [def.name]: rights };
	const defs: Definitions = { [def.name]: withoutHidden(def, rights.hidden) };
	const tried = new Set([def.name]);
	let from = [defs[def.name]];
	for (let depth = 0; depth < MAX_PATH_RELATIONS && from.length > 0; depth++) {
		const names = [
			...new Set(
				from.flatMap((s) =>
					(s.fields ?? [])
						.filter((f) => !f.system && f.field_type === 'relation' && f.relation_to)
						.map((f) => f.relation_to as string),
				),
			),
		].filter((name) => !tried.has(name));
		for (const name of names) tried.add(name);
		const read = await Promise.all(
			names.map((name) =>
				Promise.all([getSchema(name, client).catch((): Schema | null => null), readAccess(client, name)]),
			),
		);
		from = [];
		names.forEach((name, i) => {
			const [found, typeRights] = read[i];
			if (!found || !may(typeRights, 'read')) return;
			access[name] = typeRights;
			defs[name] = withoutHidden(found, typeRights.hidden);
			from.push(defs[name]);
		});
	}
	return { defs, access };
}
