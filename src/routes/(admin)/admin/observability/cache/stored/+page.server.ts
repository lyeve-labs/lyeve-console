import type { PageServerLoad, Actions } from './$types';
import { redirect } from '@sveltejs/kit';
import { authedClient, requireRole } from '#lib/server/authz.ts';
import { sessionTenant } from '#lib/server/session-refresh.ts';
import { actionFailure } from '#lib/server/action-error.ts';
import { PLUGIN } from '#lib/plugin-names.ts';
import { notRunning } from '#lib/plugins.ts';
import { flushAll, flushTag, listEntries, listRules, purgeResponses, tagIsSound, tagsOf, type CacheEntry } from '#lib/api/cache.ts';
import { type Gate, GATE_OK, section } from '#lib/api/gate.ts';
import { pageOf, pageWindow, pastEndOffset, withOffset } from '#lib/api/list.ts';
import { couldNotLoad } from '#lib/outage.ts';
import { asked } from '#lib/server/asked.ts';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

export const load: PageServerLoad = async (event) => {
	const { plugins, user } = await event.parent();
	const { limit, offset } = pageWindow(event.url, DEFAULT_LIMIT, MAX_LIMIT);
	// The stored keys describe every tenant, so the engine serves them to a
	// super admin only. A tenant admin's page never asks for the keys, and takes
	// the tags it can flush from the tenant's own cache rules.
	const superAdmin = user?.roles?.includes('super_admin') ?? false;
	// The plugin flushes only the request's tenant whenever the request names
	// one. A session names its own tenant, and a tenant admin's session always
	// resolves to one. Only a super admin with no tenant of their own can reach
	// the whole store, and only on an install that keeps many tenants.
	const flushScoped = Boolean(sessionTenant(event)) || !superAdmin;

	// The shell says why the page is unavailable while its plugin does not run.
	const running = !notRunning(plugins, PLUGIN.cache);
	const gate: Gate = running ? GATE_OK : { state: 'absent' };
	const entriesRead =
		running && superAdmin
			? await section(listEntries(authedClient(event), limit + 1, offset), couldNotLoad('stored entries'))
			: null;
	const rulesRead =
		running && !superAdmin ? await section(listRules(authedClient(event)), couldNotLoad('cache tags')) : null;

	// A failed read of the stored keys keeps its reason. Drawn as no rows, it
	// said nothing is cached beside a counter of thousands of entries.
	let entries: { rows: CacheEntry[]; total: number | null; hasMore: boolean } = { rows: [], total: null, hasMore: false };
	let entriesGate: Gate | null = null;
	// A provider that cannot list what it holds answers an empty page with a
	// note. Drawn as an empty list, it said nothing is cached beside a counter
	// of thousands of entries.
	let unlisted = false;
	if (entriesRead) {
		if (entriesRead.ok) {
			unlisted = typeof entriesRead.value?.note === 'string' && entriesRead.value.note !== '';
			entries = pageOf(entriesRead.value, limit, offset);
			const back = pastEndOffset(entries.rows.length, limit, offset, entries.total);
			if (back !== null) redirect(307, withOffset(event.url, back));
		} else {
			entriesGate = entriesRead.gate;
		}
	}

	const tags = superAdmin
		? tagsOf(entries.rows)
		: tagsOf(rulesRead?.ok ? (rulesRead.value?.data ?? []) : []);
	const tagsGate = rulesRead && !rulesRead.ok ? rulesRead.gate : null;

	return {
		superAdmin,
		tags,
		tagsGate,
		entries: entries.rows,
		entriesGate,
		unlisted,
		flushScoped,
		total: entries.total,
		limit,
		offset,
		hasMore: entries.hasMore,
		gate,
	};
};

export const actions: Actions = {
	// Flushing is not a clearing convenience. Every flushed key is recomputed
	// on its next request, so this is a deliberate load against the database
	// and the page says so before it happens. The plugin admits a tenant admin
	// and scopes the flush to the tenant.
	flush: asked(
		{
			question: 'Flush these cached entries?',
			detail: 'Each flushed key is computed again on its next request, which adds that load to the database immediately.',
			label: 'Flush',
		},
		async (event) => {
			await requireRole(event, ['admin', 'super_admin']);
			const client = authedClient(event);
			const form = await event.request.formData();
			const tag = String(form.get('tag') ?? '').trim();
			// Each tag belongs to one tenant. A rule's tag names the caller's own
			// responses, and only the purge evicts them on engines up to 0.70.0. A
			// stored tag ends in its tenant, and the plugin refuses another's.
			try {
				if (tagIsSound(tag)) await purgeResponses(client, tag);
				else if (tag) await flushTag(client, tag);
				else await flushAll(client);
			} catch (err) {
				return actionFailure(err, 'Could not flush the cache. Try again.', 400, 'Check whether the cache was flushed, then try again.');
			}
			return { flushed: tag || 'everything' };
		},
	),
};
