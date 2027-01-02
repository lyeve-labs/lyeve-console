import type { PageServerLoad, Actions, RequestEvent } from './$types';
import { getCustomPage } from '#lib/api/customization.ts';
import { resolveBlocks } from '#lib/server/custom-blocks.ts';
import { getDashboardLayout } from '#lib/api/custom-dashboard.ts';
import { resolveWidgets } from '#lib/server/dashboard-widgets.ts';
import { PLUGIN } from '#lib/plugin-names.ts';
import { runs } from '#lib/plugins.ts';
import { fail, redirect } from '@sveltejs/kit';
import { ApiError, type DeadLetter, type GlobalHealthStats, type Schema } from '@lyeve-labs/client';
import {
	getEndpoints,
	getGlobalHealth,
	getLogVolume,
	getSchemas,
	getSummary,
	getTrend,
	type BreakdownItem,
	type LogEntry,
	type LogSearchResponse,
	type Summary,
} from '@lyeve-labs/client-rest';
import { applyMigrations, dismissMigration, pendingMigrations, retryMigration } from '#lib/api/migrate.ts';
import { section, type Gate, type Section } from '#lib/api/gate.ts';
import { rowsOf, statedTotal, type ListEnvelope } from '#lib/api/list.ts';
import { errorCodeOf } from '#lib/api/limits.ts';
import { actionFailure } from '#lib/server/action-error.ts';
import { couldNotLoad } from '#lib/outage.ts';
import { localPath } from '#lib/server/local-path.ts';
import { authedClient, requireRole } from '#lib/server/authz.ts';
import { streamRead } from '#lib/server/streamed.ts';
import { RECENT, WINDOWS, windowOf } from '#lib/dashboard.ts';
import { attentionOf, hoursOf, type TopEndpoint } from '#lib/server/dashboard.ts';
import { getSecurityControls } from '#lib/api/security.ts';
import { hasLicenseModule } from '#lib/entitlements.ts';
import type { AuditEntry } from './audit-log/+page.server';
import type { Job } from './jobs/+page.server';

/** What the content plugin lists for an entry, as far as the dashboard reads it. */
export interface RecentEntry {
	id: string;
	schema: string;
	title: string;
	slug: string;
	status: string;
	updated_at: string;
}


/** The failed reads a second try may answer. */
const RETRYABLE: ReadonlySet<Gate['state']> = new Set(['unavailable', 'busy', 'error']);

export const load: PageServerLoad = async (event) => {
	const { parent, url } = event;
	const { user, entitlements, customization, plugins } = await parent();
	const client = authedClient(event);
	const superAdmin = user.roles.includes('super_admin');
	const isAdmin = superAdmin || user.roles.includes('admin');

	// The tenant's own page, when it chose one, leads the dashboard. Its read
	// needs nothing the tiles read, so it starts before them. A read of it that
	// failed is kept, so the dashboard says the page is missing and why.
	const homeSlug = customization?.entitled ? customization.settings.home_page : '';
	const homeReading = homeSlug ? section(getCustomPage(client, homeSlug), couldNotLoad('the home page')) : null;

	/*
	 * Every windowed read is told the window. The analytics summary with no
	 * `from` labels its range "24h ago" and then sums every retained hour, so
	 * a tile saying "Requests, 24h" would report the retention period.
	 * The hour is truncated so the first bucket of the trend is a whole one.
	 */
	const window = windowOf(url);
	const now = new Date();
	const since = new Date(now);
	since.setUTCMinutes(0, 0, 0);
	since.setUTCHours(since.getUTCHours() - WINDOWS[window]);
	const from = since.toISOString();

	/*
	 * A tenant that composed its own dashboard sees that instead of the
	 * stock panels, so the stock reads are skipped rather than made and
	 * thrown away. A layout that cannot be read falls back to the stock
	 * dashboard: an unreadable customization is not an empty page. A read
	 * that may answer on a second try says so, so its readers can tell the
	 * stock dashboard standing in from the one the tenant chose.
	 */
	const layoutRead = customization?.entitled ? await section(getDashboardLayout(client), couldNotLoad('the dashboard layout')) : null;
	const layout = layoutRead?.ok ? layoutRead.value : null;
	const layoutUnread = layoutRead !== null && !layoutRead.ok && RETRYABLE.has(layoutRead.gate.state);
	const stock = !layout?.custom;
	const composed = layout?.custom
		? await resolveWidgets(client, layout.widgets, user.roles, plugins, now)
		: null;

	/*
	 * A tile, a list and the read behind them are drawn only while the plugin
	 * that answers the read runs. An engine without it is not asked, and the
	 * dashboard has no tile saying "unknown" about a plugin it does not run.
	 */
	const offers = {
		schema: runs(plugins, PLUGIN.schema),
		content: runs(plugins, PLUGIN.content),
		analytics: runs(plugins, PLUGIN.analytics),
		jobs: runs(plugins, PLUGIN.cron),
		logs: runs(plugins, PLUGIN.logging),
		webhooks: runs(plugins, PLUGIN.webhook),
		audit: runs(plugins, PLUGIN.audit),
	};

	/*
	 * Every read below is one the engine admits only from an admin, so a
	 * reader below admin is not asked about it and sees no tile for it. A
	 * refusal there would draw as a count of nothing. A read that failed
	 * comes back null, which each tile and list draws as unknown.
	 */
	const ifAdmin = <T>(offered: boolean, read: () => Promise<T>): Promise<T | null> =>
		isAdmin && stock && offered ? read().catch(() => null) : Promise.resolve(null);
	// The jobs list is the scheduler's super admin route.
	const ifSuperAdmin = <T>(offered: boolean, read: () => Promise<T>): Promise<T | null> =>
		superAdmin ? ifAdmin(offered, read) : Promise.resolve(null);

	/*
	 * The lists under "What changed" stream, so the tiles above them paint
	 * without waiting. A recent entry can carry a whole page of blocks, and
	 * five of them are a read of their own. A list nobody asks for is null
	 * from the first render.
	 */
	const later = <T>(offered: boolean, read: () => Promise<T>) =>
		isAdmin && stock && offered ? streamRead(read()) : null;

	// The entries tile counts from a read of one entry, apart from the
	// streamed list, so the count is in the first paint.
	const count = (status?: string) =>
		ifAdmin(offers.content, () =>
			client
				.get<ListEnvelope<RecentEntry>>(`/api/admin/content?${status ? `status=${status}&` : ''}limit=1&offset=0`)
				.then(statedTotal),
		);

	// Started before the tiles' reads, so they run alongside them. An entry
	// comes with every field it has, a page of blocks included, so only the
	// fields the list draws go to the browser.
	const entries = later(offers.content, () =>
		client
			.get<ListEnvelope<RecentEntry>>(`/api/admin/content?limit=${RECENT}&offset=0`)
			.then((res) => rowsOf(res).map(recentEntry)),
	);
	// Not listDeadLetters(): its declared envelope is items and total, and
	// the engine sends data and total_count, so the list reads as empty.
	const deadLetters = later(offers.webhooks, () =>
		client
			.get<ListEnvelope<DeadLetter>>(`/api/admin/webhook-dead-letters?status=pending&limit=${RECENT}&offset=0`)
			.then(rowsOf),
	);
	const audit = later(offers.audit, () =>
		client.get<AuditEntry[] | ListEnvelope<AuditEntry>>(`/api/admin/audit-log?limit=${RECENT}&offset=0`).then(rowsOf),
	);
	const errors = later(offers.logs, () =>
		client
			.get<LogSearchResponse>(`/api/admin/logs/search?level=ERROR&from=${encodeURIComponent(from)}&limit=${RECENT}`)
			.then((res) => res.results ?? []),
	);

	const [
		schemas,
		entryTotal,
		published,
		drafts,
		summary,
		trend,
		endpoints,
		jobs,
		volume,
		webhooks,
		controls,
	] = await Promise.all([
		// Any signed-in reader may list the schemas.
		offers.schema
			? section(getSchemas(client), couldNotLoad('the content types'))
			: Promise.resolve(null),
		count(),
		count('published'),
		count('draft'),
		ifAdmin(offers.analytics, () => getSummary({ from }, client)),
		ifAdmin(offers.analytics, () => getTrend({ from }, client)),
		ifAdmin(offers.analytics, () => getEndpoints({ from, limit: RECENT }, client)),
		ifSuperAdmin(offers.jobs, () => client.get<Job[] | { jobs: Job[] }>('/api/admin/jobs')),
		ifAdmin(offers.logs, () => getLogVolume(client, window)),
		ifAdmin(offers.webhooks, () => getGlobalHealth(client)),
		// The security report is a super admin route, so no other role is
		// asked for it. Null means it was not read, and nothing is drawn from it.
		ifSuperAdmin(true, () => getSecurityControls(client)),
	]);

	const jobList = jobs === null ? null : Array.isArray(jobs) ? jobs : (jobs.jobs ?? []);
	// The license tile and its notices belong to the license module, so a build
	// that links none has neither. The plan is in the module's words when it
	// sends them.
	const license = hasLicenseModule(entitlements)
		? { plan: entitlements.plan_label || entitlements.plan, state: entitlements.state }
		: null;
	const data = {
		requests: summary ? requestsOf(summary) : null,
		jobs: jobList ? jobsOf(jobList) : null,
		errorsLogged: volume ? (volume.by_level?.ERROR ?? 0) : null,
		webhooks: webhooks ? webhooksOf(webhooks) : null,
		license,
		controlFailures: controls ? controls.failures : null,
	};

	const homeRead = homeReading ? await homeReading : null;
	const homePage = homeRead?.ok ? homeRead.value : null;
	const homeBlocks = homePage ? await resolveBlocks(client, homePage.blocks) : [];

	return {
		schemas: schemas as Section<Schema[]> | null,
		isAdmin,
		superAdmin,
		offers,
		window,
		welcome: customization?.entitled ? customization.settings.brand.welcome : '',
		composed,
		layoutUnread,
		now: now.toISOString(),
		homePage: homePage ? { slug: homePage.slug, title: homePage.title } : null,
		homeBlocks,
		home: homeRead && !homeRead.ok ? { slug: homeSlug, gate: homeRead.gate } : null,
		// Each list is null when its read failed or was not made, so a failure
		// never draws as a quiet instance.
		entries,
		entryTotal,
		entriesByStatus: published === null || drafts === null ? null : { published, drafts },
		...data,
		attention: attentionOf(data, window),
		traffic: trend ? hoursOf(trend.points, since, now) : null,
		endpoints: endpoints ? endpoints.items.map(endpointOf) : null,
		deadLetters,
		audit,
		errors,
	};
};

/** An entry with only the fields the recent entries list draws. */
function recentEntry({ id, schema, title, slug, status, updated_at }: RecentEntry): RecentEntry {
	return { id, schema, title, slug, status, updated_at };
}

/** The traffic tile: requests in the window, the share that failed, and p95 latency. */
function requestsOf(summary: Summary): { total: number; errorRate: number; p95: number } {
	return {
		total: summary.total_requests,
		errorRate: summary.error_rate,
		p95: summary.avg_latency_p95_ms,
	};
}

/**
 * The jobs tile: how many are enabled, and which of those last ended in an
 * error, by name, so the attention list can point at each one.
 */
function jobsOf(jobs: Job[]): { enabled: number; failed: { id: string; name: string }[] } {
	const enabled = jobs.filter((j) => j.enabled);
	return {
		enabled: enabled.length,
		failed: enabled
			.filter((j) => j.last_status === 'error')
			.map((j) => ({ id: j.id, name: j.name })),
	};
}

function endpointOf(item: BreakdownItem): TopEndpoint {
	return {
		key: item.key,
		requests: item.request_count,
		errorRate: item.error_rate,
		p95: item.avg_latency_p95_ms,
	};
}



/** The webhooks tile: unhealthy endpoints and deliveries waiting in the dead letter queue. */
function webhooksOf(health: GlobalHealthStats): { total: number; unhealthy: number; pendingDlq: number } {
	return {
		total: health.total_webhooks,
		unhealthy: health.unhealthy_webhooks,
		pendingDlq: health.pending_dlq,
	};
}

export type { DeadLetter, LogEntry };

const QUEUE_CHANGED = 'Someone changed the migration queue after you opened it. Review it again.';
const QUEUE_BUSY = 'Could not finish applying the migrations because another change was in progress. Review the list, then try again.';

/** Posts a decision about one failed statement, which only a super admin may make. */
async function settleFailed(event: RequestEvent, settle: typeof retryMigration, fallback: string) {
	await requireRole(event, ['super_admin']);
	const form = await event.request.formData();
	try {
		await settle(authedClient(event), String(form.get('schema_name') ?? ''), Number(form.get('version')));
	} catch (err) {
		// Someone else tried it again or dismissed it first.
		if (err instanceof ApiError && err.status === 404) return fail(409, { error: QUEUE_CHANGED });
		return actionFailure(err, fallback);
	}
}

export const actions: Actions = {
	/*
	 * Applying the pending migrations, driven by the status chip in the shell
	 * header.
	 *
	 * The chip is on every admin screen and a form action can only live on a
	 * page, so the write is hosted here: the dashboard is the one page every
	 * signed-in operator can reach, it belongs to no plugin the way the schema
	 * editor does, and it already describes what the instance is doing. Without JavaScript the browser posts here and lands here, which is
	 * where a refusal is read. With JavaScript the header reports it in place
	 * and nothing moves.
	 */
	applyMigrations: async (event) => {
		// The engine serves this to a super admin only. Checking first keeps a
		// direct post from any other session out, and turns the refusal into a
		// 403 rather than a banner that reads like a migration failure.
		await requireRole(event, ['super_admin']);

		const form = await event.request.formData();
		const back = localPath(form.get('redirectTo'), '/admin');
		const client = authedClient(event);

		let listsFailed = false;
		try {
			// The engine applies whatever is queued when the post arrives, which
			// can hold a drop another tenant's save queued after the reader's list
			// was read. Only the queue the reader confirmed is applied.
			const queue = await pendingMigrations(client);
			listsFailed = queue.failed !== undefined;
			if (JSON.stringify(queue.items.map((item) => item.description)) !== String(form.get('expected') ?? '')) {
				return fail(409, { error: QUEUE_CHANGED });
			}
			// An engine that does not refuse a held lock answers that nothing ran,
			// as it does for a run that only canceled drops. Work still queued
			// tells the two apart.
			const applied = await applyMigrations(client);
			if (applied === 0 && (await pendingMigrations(client)).pending) return fail(409, { error: QUEUE_BUSY });
		} catch (err) {
			if (errorCodeOf(err) === 'SCHEMA_LOCK_HELD') return fail(409, { error: QUEUE_BUSY });
			// The engine runs the queue in order and takes a statement that fails
			// off it. One that does not list those leaves the reader to look for
			// it in the history.
			const failed = listsFailed
				? 'If one of them failed, it is listed below.'
				: 'A statement that failed is no longer in the queue. Look for it in the History tab of its content type.';
			return actionFailure(
				err,
				`Could not finish applying the migrations. ${failed}`,
				400,
				`Check whether the migrations ran, then try again. ${failed}`,
			);
		}

		// Back where the reader was, with the shell's count read again on arrival.
		redirect(303, back);
	},

	// Neither runs the statement, so neither is held to the queue the reader saw.
	retryMigration: (event) => settleFailed(event, retryMigration, 'Could not put the migration back in the queue. Try again.'),
	dismissMigration: (event) => settleFailed(event, dismissMigration, 'Could not dismiss the migration. Try again.'),
};
