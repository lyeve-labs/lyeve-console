import type { LayoutServerLoad } from './$types';
import type { HttpClient, Schema, SchemaField } from '@lyeve-labs/client';
import type { RelationChoices } from '#lib/components/content/relation-choices.ts';
import { authedClient } from '#lib/server/authz.ts';
import { readRelationChoices } from '#lib/server/relation-choices.ts';
import { readListDefinitions } from '#lib/server/list-definitions.ts';
import { filterKeys, type Definitions } from '#lib/utils/entry-view.ts';
import type { TypeAccess } from '#lib/utils/content-access.ts';

/** The entry list. The editor pages under it have no filters. */
const LIST_ROUTE = '/(admin)/admin/content/[schema]';

/**
 * The definitions of the content types the list's filter paths reach, and the
 * entries a relation filter on the entry list offers, by the content type
 * they belong to.
 *
 * Read here and not in the page's load, because this load reads the content
 * type and the route and never the address. SvelteKit runs a server load
 * again only when something it read changes, so the browser keeps what it
 * read across a filter, a sort or a page turn. The session client reads only
 * the address's scheme, which SvelteKit does not track. The page reads the
 * definitions for itself rather than from this load's data, because a page
 * that awaits its parents makes the server run every layout above it again.
 * Within one request the two share one read.
 *
 * The choices are returned unawaited, so SvelteKit streams them and the
 * list's first byte does not wait for them.
 */
export const load: LayoutServerLoad = async (event) => {
	if (event.route.id !== LIST_ROUTE) return {};
	const client = authedClient(event);
	// The page's own load reports a content type it cannot read.
	const read = await readListDefinitions(event, event.params.schema).catch(() => null);
	if (!read) {
		return {
			relatedSchemas: {} as Definitions,
			access: {} as Record<string, TypeAccess>,
			relationChoices: Promise.resolve(null),
		};
	}
	const { def, defs: relatedSchemas, access } = read;
	return { relatedSchemas, access, relationChoices: readChoices(client, relatedSchemas[def.name], relatedSchemas) };
};

/**
 * The choices by related content type. A path that ends on a relation offers
 * that relation's entries too.
 */
function readChoices(client: HttpClient, def: Schema, defs: Definitions): Promise<Record<string, RelationChoices>> {
	const fields = filterKeys(def, defs)
		.filter((k) => k.family === 'relation' && k.field)
		.map((k) => k.field as SchemaField);
	// The list has no assistant, so it skips the reads only its labels need.
	return readRelationChoices(client, fields, { assistantLabels: false });
}
