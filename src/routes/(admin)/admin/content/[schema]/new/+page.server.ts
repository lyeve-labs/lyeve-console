import type { PageServerLoad, Actions } from './$types';
import { error, fail, redirect } from '@sveltejs/kit';
import { ApiError, type HttpClient, type Schema } from '@lyeve-labs/client';
import { getSchema } from '@lyeve-labs/client-rest';
import { authedClient, requireUser, stripProtectedFields } from '#lib/server/authz.ts';
import { actionFailure, unconfirmedBy } from '#lib/server/action-error.ts';
import { readError } from '#lib/server/read-error.ts';
import { setEntryRelations } from '#lib/server/content-relations.ts';
import { fieldRefusalOf } from '#lib/server/content-validation.ts';
import { authoredSlug, entryIdentity } from '#lib/utils/new-entry.ts';
import type { LinkChanges } from '#lib/utils/content-form.ts';
import { listMediaChoices, type MediaChoice } from '#lib/api/media.ts';
import { query } from '#lib/api/list.ts';
import { getLocales } from '#lib/api/localization.ts';
import { section, type Section } from '#lib/api/gate.ts';
import { readContentAccess } from '#lib/api/content-access.ts';
import { couldNotLoad } from '#lib/outage.ts';
import { may, withoutHidden, type TypeAccess } from '#lib/utils/content-access.ts';
import { rolesInWords } from '#lib/roles.ts';
import { PLUGIN } from '#lib/plugin-names.ts';
import { runs } from '#lib/plugins.ts';
import { readRelationChoices } from '#lib/server/relation-choices.ts';
import { isInverse } from '#lib/relations.ts';
import { listPath, listQueryFrom } from '#lib/utils/entry-view.ts';

/** One locale the new entry can be written in. */
type LocaleChoice = { code: string; name: string; is_default: boolean };

const LOCALES_FAILED = couldNotLoad('the locales');

/** How the engine starts the refusal of a slug that an entry of the same type may hold. */
const SLUG_TAKEN = /^slug is already taken (by another entry|in this tenant)/;

/**
 * The entry that holds a slug, or nothing when none is found or the reader's
 * role may not see it. A slug the reader typed is a field of the type. One the
 * form derived is not in the entry's fields, so the search finds it.
 */
async function entryWithSlug(client: HttpClient, schema: string, slug: string, typed: boolean): Promise<string> {
	const by = typed ? { 'filters[slug]': slug } : { q: slug };
	const found = await client
		.get<{ data?: { id: string; slug: string }[] | null }>(`/api/admin/content${query({ schema, ...by, limit: 5 })}`)
		.catch(() => null);
	return found?.data?.find((entry) => entry.slug === slug)?.id ?? '';
}

/** The roles the create route admits. */
const CREATORS = ['admin', 'super_admin'];

export const load: PageServerLoad = async (event) => {
	const { params, parent } = event;
	const client = authedClient(event);
	const { plugins, user } = await parent();
	// The create route admits an admin and a super admin only. The schema read
	// admits any signed-in reader, so without this an editor would get a whole
	// form whose Create the engine then refuses.
	if (!user.roles.some((role) => CREATORS.includes(role))) {
		error(403, `Only ${rolesInWords(CREATORS)} can open this page.`);
	}

	let fullDef: Schema;
	let access: TypeAccess;
	try {
		[fullDef, access] = await Promise.all([getSchema(params.schema, client), readContentAccess(client, params.schema)]);
	} catch (err) {
		readError(err, 'This content type no longer exists.');
	}
	// Create is decided apart from read, so a role that may create entries
	// it cannot read still gets the form.
	const label = fullDef.display_name || params.schema;
	if (!may(access, 'create')) {
		error(403, `Your role cannot create entries of ${label}. Ask a super admin if you need it.`, { subject: label });
	}
	// A field the reader's rules hide is no input, because the engine ignores
	// what a create sends for it.
	const schemaDef = withoutHidden(fullDef, access.hidden);

	// The locale routes belong to the localization plugin. Without it there is
	// no locale to pick, and a read of them would only be refused. A read that
	// fails while the plugin runs is said so beside the form.
	const locales: Section<LocaleChoice[]> | null =
		schemaDef.with_localization && runs(plugins, PLUGIN.localization)
			? await section(
					getLocales(client).then((prefs) =>
						prefs.enabled_locales.map((code) => ({
							code,
							name: code,
							is_default: code === prefs.default_locale,
						})),
					),
					LOCALES_FAILED,
				)
			: null;

	// The pickers read the admin store, the one this form writes to. The
	// public content routes read a different store, so an entry made here
	// would not be in a picker fed from them.
	// A has_one or has_many has no entries to show before this one exists.
	const relations = await readRelationChoices(client, (schemaDef.fields ?? []).filter((f) => !isInverse(f)));

	// Published library files, for a media field's picker. Read only when
	// the schema has one. A read that fails is null, so the picker says the
	// library could not be read instead of claiming nothing is published.
	const mediaChoices: MediaChoice[] | null = schemaDef.fields.some((f) => f.field_type === 'media')
		? await listMediaChoices(client).catch(() => null)
		: [];

	return { schemaDef, relations, locales, mediaChoices };
};

/**
 * Create the entry in the store the rest of the section reads.
 *
 * Content has two stores. The admin store (sys_content_entries) is what every
 * other page in this section talks to: the listing, the editor, publish,
 * rollback, revisions, translations, relationships and delete. The v1 routes
 * read the schema engine's per-schema tables, which nothing in the admin
 * writes to or reads from.
 *
 * So this action writes to the admin store. An entry created through the v1
 * route lands in a store the admin never looks at: the listing would say "No
 * entries yet" over it, and it could not be opened, edited, published or
 * deleted from the admin at all. The relations write below carries the new
 * id, so it has to name the same store.
 */
export const actions: Actions = {
	default: async (event) => {
		await requireUser(event);
		const { request, params, fetch, cookies } = event;
		const client = authedClient(event);
		const form = await request.formData();
		const raw = form.get('data') as string;
		const m2mRaw = form.get('m2m_relations') as string | null;
		let schemaDef: Schema | null = null;
		let created = '';
		let slug = '';
		// Whether the reader typed the slug, and whether they sent the same one
		// in a try that got no answer.
		let typed = false;
		let sentBefore = false;
		let links: Record<string, LinkChanges> | null = null;
		try {
			const data = stripProtectedFields(JSON.parse(raw) as Record<string, unknown>);
			links = m2mRaw ? (JSON.parse(m2mRaw) as Record<string, LinkChanges>) : null;
			schemaDef = await getSchema(params.schema, client).catch(() => null);
			const identity = entryIdentity(data, schemaDef?.fields ?? [], String(form.get('slug') ?? ''));
			const { title } = identity;
			slug = identity.slug;
			typed = authoredSlug(data) !== '';
			sentBefore = typed && form.get('tried') === slug;

			// title and slug are columns on the entry and stay in the body as
			// well. The engine validates the body against the schema, so a title
			// held only as a column fails the schema's own required check, and
			// the listing overlays the column on the body, so one held only in
			// the body never reads back. The editor writes it twice for the same
			// reason. Status is left unset: the store opens an entry as a draft,
			// and publishing is its own action with its own role check.
			const item = await client.post<{ id: string }>('/api/admin/content', {
				schema: params.schema,
				title,
				slug,
				body: data,
			});
			created = item?.id ?? '';
		} catch (err) {
			const shown = (schemaDef?.fields ?? []).filter((f) => !f.system).map((f) => f.name);
			const refused = fieldRefusalOf(err, shown);
			if (refused) return fail(422, refused);
			// The random part of a slug the form derived leaves one holder: the
			// entry an earlier try made, whose answer was lost. A typed slug can be
			// anybody's, so it is only a possibility. A 409 can also be about
			// another unique field, which the engine then names.
			if (err instanceof ApiError && err.status === 409 && (!typed || sentBefore)) {
				const holder = await entryWithSlug(client, params.schema, slug, typed);
				const taken = SLUG_TAKEN.test(err.message);
				if (typed && (holder || taken)) {
					const exists = 'An entry with this slug already exists. Your first try may have created it.';
					return fail(409, holder ? { error: `${exists} Open it to check.`, holder } : { error: exists });
				}
				if (holder) return fail(409, { error: 'This entry was already created. Open it to check what was saved.', created: holder });
				if (taken) return fail(409, { error: 'This entry was already created, but it could not be loaded. Try again, or reload the page to start a new one.' });
			}
			const failed = actionFailure(err, 'Could not create the entry. Try again.');
			return unconfirmedBy(err) ? fail(failed.status, { ...failed.data, unanswered: true }) : failed;
		}

		// The entry exists once the create answered, so a refused link is
		// reported beside its id. Sending the form again would create a second
		// entry, and a redirect to the list would read as a full success.
		if (links && created) {
			const failed = await setEntryRelations(event, created, links);
			if (failed) {
				return fail(400, { error: `Entry created. ${failed}`, created });
			}
		}
		// A role that may create entries it cannot read would land on the
		// list's refusal, which reads as a failed save. It stays here, on a
		// form cleared for the next entry, and is told the entry was created.
		const access = await readContentAccess(client, params.schema).catch(() => null);
		if (access && !may(access, 'read')) {
			const label = schemaDef?.display_name || params.schema;
			return { createdUnreadable: `Entry created. Your role cannot open entries of ${label}.` };
		}
		// The form posts to its own address, which carries the list's query
		// from the New entry link, so the reader returns to that view.
		redirect(303, `${listPath(params.schema)}${listQueryFrom(event.url)}`);
	},
};
