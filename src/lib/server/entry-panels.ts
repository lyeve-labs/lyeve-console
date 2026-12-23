/*
 * The loaders of the content entry editor's side panels: translations,
 * review, comments and releases. Each returns null when its panel does not
 * render.
 */

import { ApiError, type HttpClient } from '@lyeve-labs/client';
import { listComments, type EntryComment } from '#lib/api/content-comments.ts';
import { editable, listReleases, type Release } from '#lib/api/content-releases.ts';
import { rowsOf } from '#lib/api/list.ts';
import { getLocales, listTranslations, type LocalePreferences, type Translation } from '#lib/api/localization.ts';
import {
	getAssignmentByEntry,
	getStageSLA,
	listDefinitions,
	type ReviewAssignment,
	type ReviewDefinition,
	type StageSLA,
} from '#lib/api/review.ts';
import { listTenantPeople, type Person } from '#lib/server/people.ts';

/**
 * What the Translations panel renders, or null when it does not render.
 *
 * The panel exists only while the localization plugin runs: without it the
 * routes are refused and a panel over them would be a row of refusals. A
 * plugin that runs but is not answering is `unavailable`, which the panel
 * says in one line rather than hiding.
 */
type EntryLocalization = {
	locales: LocalePreferences;
	translations: Translation[];
	unavailable: boolean;
};

export async function loadLocalization(
	client: HttpClient,
	entryId: string,
	running: boolean,
): Promise<EntryLocalization | null> {
	if (!running) return null;
	try {
		const [locales, translations] = await Promise.all([
			getLocales(client),
			listTranslations(client, entryId),
		]);
		return { locales, translations, unavailable: false };
	} catch {
		return {
			locales: { default_locale: '', enabled_locales: [], fallback_chain: [] },
			translations: [],
			unavailable: true,
		};
	}
}

/**
 * What the review bar renders, or null when the review plugin does not run.
 *
 * Without it the routes are 404 and a bar over them would offer actions that
 * cannot land. The assignment read is a 404 for an entry under no review and a 403
 * for a caller the permission rules refuse, and the two are told apart: one
 * is a bar that can start a review, the other is a bar that says so.
 */
export type EntryReview = {
	assignment: ReviewAssignment | null;
	stages: StageSLA[];
	definitions: ReviewDefinition[];
	/** Approvals the current stage needs before it moves, 1 for a single approval. */
	approvalsNeeded: number;
	userId: string;
	/** The accounts of the entry's tenant, which a review can be handed to. Empty for a caller who may not list them. */
	people: Person[];
	/** Every account the directory names, so an assignee outside the tenant still reads by email. */
	named: Person[];
	unavailable: boolean;
	forbidden: boolean;
	/** The definitions read failed, so the bar cannot offer to start a review. */
	definitionsFailed: boolean;
};

const REVIEW_NONE = (userId: string): EntryReview => ({
	assignment: null,
	stages: [],
	definitions: [],
	approvalsNeeded: 1,
	userId,
	people: [],
	named: [],
	unavailable: false,
	forbidden: false,
	definitionsFailed: false,
});

export async function loadReview(
	client: HttpClient,
	entryId: string,
	running: boolean,
	user: { id: string; roles: string[] },
): Promise<EntryReview | null> {
	if (!running) return null;
	const base = REVIEW_NONE(user.id);
	// Definitions are admin-only. An assignment is started from the bar, so
	// the list is read for a caller who may start one and left empty for the
	// rest, whose bar shows the review and its actions alone.
	const canStart = user.roles.includes('admin') || user.roles.includes('super_admin');
	const definitions = canStart
		? listDefinitions(client).then(
				(r) => ({ items: r.items, failed: false }),
				() => ({ items: [] as ReviewDefinition[], failed: true }),
			)
		: Promise.resolve({ items: [] as ReviewDefinition[], failed: false });
	try {
		// The entry's read carries the assignees, the approvals and the quorum
		// of the current stage, so the bar's counts come from one read.
		const assignment = await getAssignmentByEntry(client, entryId);
		const stages = await getStageSLA(client, assignment.id).catch((): StageSLA[] => []);
		return {
			...base,
			assignment,
			approvalsNeeded: assignment.required_approvals,
			stages,
			definitions: (await definitions).items,
		};
	} catch (err) {
		if (err instanceof ApiError && err.status === 404) {
			const read = await definitions;
			return { ...base, definitions: read.items, definitionsFailed: read.failed };
		}
		if (err instanceof ApiError && err.status === 403) {
			return { ...base, forbidden: true };
		}
		return { ...base, unavailable: true };
	}
}

/**
 * The entry's editorial threads, or null when the build serves none. A read
 * that failed is said so, never drawn as an entry nobody has commented on.
 */
type EntryComments = {
	threads: EntryComment[];
	/** Every account the directory names, so an author reads by email. */
	people: { id: string; email: string }[];
	/** The accounts a comment can mention. */
	mentionable: { id: string; email: string }[];
	unavailable: boolean;
};

/**
 * The accounts whose home is the entry's tenant, the only ones a comment can
 * mention or a review can be handed to. The engine mails a mention and the
 * review plugin assigns a stage only to an account of the request's tenant,
 * and refuses anyone else. A caller who may not list accounts gets none. The
 * directory is one page of every tenant's accounts, so while the tenancy
 * plugin runs the entry's tenant is read from it instead. Without the plugin
 * the engine has one tenant, and the directory page is its own.
 */
export async function tenantAccounts(
	client: HttpClient,
	people: Promise<Person[]>,
	tenant: Promise<string>,
	tenancy: boolean,
): Promise<Person[]> {
	const [all, own] = await Promise.all([people, tenant]);
	if (!tenancy) return all.filter((p) => p.tenant_id === own);
	return own ? listTenantPeople(client, own) : [];
}

export async function loadComments(
	client: HttpClient,
	entryId: string,
	people: Promise<Person[]>,
	mentionable: Promise<Person[]>,
): Promise<EntryComments | null> {
	// An author can be any account, so the directory names them, and the
	// tenant's accounts past its first page are added.
	const directory = async () => {
		const [all, own] = await Promise.all([people, mentionable]);
		const named = new Set(all.map((p) => p.id));
		return { people: [...all, ...own.filter((p) => !named.has(p.id))], mentionable: own };
	};
	try {
		const threads = await listComments(client, entryId, 'all');
		return { threads, ...(await directory()), unavailable: false };
	} catch (err) {
		if (err instanceof ApiError && err.status === 404) return null;
		return { threads: [], ...(await directory()), unavailable: true };
	}
}

/**
 * The releases this entry can join, and the ones it is already in. Null
 * when the build serves no releases.
 */
type EntryReleases = {
	open: Pick<Release, 'id' | 'name' | 'status'>[];
	holding: string[];
	/** The releases could not be read, so the card offers none. */
	failed: boolean;
};

export async function loadReleases(client: HttpClient, entryId: string): Promise<EntryReleases | null> {
	try {
		// The open releases and the releases holding the entry come from two
		// list reads, so the card never reads a release's items.
		const [res, held] = await Promise.all([
			listReleases(client, '', 100, 0),
			listReleases(client, '', 100, 0, entryId),
		]);
		const open = rowsOf(res).filter(editable);
		// The held list counts as membership only when it names the entry it
		// was narrowed to, because an engine without the filter answers every
		// release. It is a page of its own, so only the open releases the card
		// lists are named.
		const openIds = new Set(open.map((r) => r.id));
		const narrowed = held.entry_id?.toLowerCase() === entryId.toLowerCase();
		const holding = narrowed ? rowsOf(held).map((r) => r.id).filter((id) => openIds.has(id)) : [];
		return { open: open.map((r) => ({ id: r.id, name: r.name, status: r.status })), holding, failed: false };
	} catch (err) {
		if (err instanceof ApiError && err.status === 404) return null;
		return { open: [], holding: [], failed: true };
	}
}
