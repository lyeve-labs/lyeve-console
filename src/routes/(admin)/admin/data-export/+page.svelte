<script lang="ts">
	import {
		Alert,
		Badge,
		Button,
		Drawer,
		EmptyState,
		FilterChips,
		Input,
		ListToolbar,
		PageShell,
		Pagination,
		Progress,
		SearchInput,
		SectionHeading,
		Select,
		Spinner,
		Stat,
		Table,
		Toggle,
	} from '@lyeve-labs/ui-kit';
	import RefreshButton from '#lib/components/RefreshButton.svelte';
	import { enhance } from '#lib/enhance.ts';
	import { invalidate } from '$app/navigation';
	import type { SubmitFunction } from '$app/forms';
	import CalendarClock from '@lucide/svelte/icons/calendar-clock';
	import Download from '@lucide/svelte/icons/download';
	import Pause from '@lucide/svelte/icons/pause';
	import Play from '@lucide/svelte/icons/play';
	import Plus from '@lucide/svelte/icons/plus';
	import Search from '@lucide/svelte/icons/search';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import X from '@lucide/svelte/icons/x';
	import GateNotice from '#lib/components/GateNotice.svelte';
	import FormErrors from '#lib/components/FormErrors.svelte';
	import ExportConfigFields from '#lib/components/ExportConfigFields.svelte';
	import {
		CRON_PRESETS,
		EXPORT_ROW_CEILING,
		FORMAT_LABELS,
		JOBS_URL,
		JOB_STATUSES,
		active,
		cronLabel,
		downloadable,
		jobProgress,
		scheduleState,
		stageText,
		type ExportSchedule,
	} from '#lib/api/data-export.ts';
	import { jobTone } from '#lib/tones.ts';
	import { NO_VALUE, formatBytes, formatCount, formatDateTime } from '#lib/format.ts';
	import { confirmed, submitter, tracked } from '#lib/forms.svelte.ts';
	import type { ActionData, PageData } from './$types';
	import type { Gate } from '#lib/api/gate.ts';
	import { PLUGIN } from '#lib/plugin-names.ts';
	import { notRunning } from '#lib/plugins.ts';
	import { pageHref, pageNumber } from '#lib/api/list.ts';
	import { filterHref } from '#lib/back.ts';
	import { page } from '$app/state';
	import { liveFilter } from '#lib/live-filter.svelte.ts';
	import { ICON } from '#lib/icon.ts';
	import { liveText } from '#lib/live-text.svelte.ts';
	import { unsavedEdits } from '#lib/unsaved.svelte.ts';
	import { RAISE_PINNED_CELL } from '#lib/pinned-cell.ts';

	const startEdits = unsavedEdits();
	const scheduleEdits = unsavedEdits();

	let { data, form }: { data: PageData; form: ActionData } = $props();
	// The shell's data says whether the plugin runs, so the polled load never
	// asks the layouts for it.
	const gate = $derived<Gate>(notRunning(data.plugins, PLUGIN.dataExport) ? { state: 'absent' } : data.gate);

	/** How often the list re-reads while an export is still going. */
	const POLL_MS = 2000;

	const running = $derived(data.jobs.filter(active));
	const withActions = $derived(data.jobs.some((job) => downloadable(job) || active(job)));
	const runningText = $derived(running.length === 1 ? 'One export is running.' : `${formatCount(running.length)} exports are running.`);
	const spokenRunning = liveText(() => (running.length > 0 ? runningText : ''));
	const failed = $derived(data.jobs.filter((j) => j.status === 'failed').length);
	// Running and failed are counted from the rows on this page, so once the
	// list is paged their tiles say so beside a total that covers every page.
	const paged = $derived(data.total > data.jobs.length);

	/**
	 * A completed export that names no limit and wrote the ceiling stopped
	 * there. The count cannot say whether more entries matched, so the row
	 * says the ceiling was reached rather than that the file was cut.
	 */
	function atCeiling(job: { status: string; rows_written: number; filter?: { limit?: number } | null }): boolean {
		return job.status === 'completed' && !(job.filter?.limit && job.filter.limit > 0) && job.rows_written >= EXPORT_ROW_CEILING;
	}

	// A running export moves on the server, not here, so the page re-reads
	// its load until nothing is left running and then stops asking.
	$effect(() => {
		if (running.length === 0) return;
		const id = setInterval(() => void invalidate('app:data-export'), POLL_MS);
		return () => clearInterval(id);
	});

	// Link chips and a search the plugin applies to every job, so both live in
	// the address, and the pager and a reload keep them. Each chip keeps the
	// search.
	const base = '/admin/data-export';
	const statusOptions = $derived([
		{ value: '', label: 'All', href: filterHref(page.url, 'status', '') },
		...JOB_STATUSES.map((s) => ({
			value: s,
			label: s[0].toUpperCase() + s.slice(1),
			href: filterHref(page.url, 'status', s),
		})),
	]);
	const live = liveFilter(() => data.q);

	// Null while the schema list is unread, so the fields say why the choice is empty.
	const schemaNames = $derived(data.schemas.ok ? data.schemas.value : null);

	function downloadHref(id: string): string {
		return `${JOBS_URL}/${encodeURIComponent(id)}/download`;
	}

	function scopeText(schemas: string[] | null | undefined): string {
		if (!schemas || schemas.length === 0) return 'Every content type';
		if (schemas.length <= 3) return schemas.join(', ');
		return `${schemas.slice(0, 2).join(', ')} and ${schemas.length - 2} more`;
	}

	// Every form on this page reports through one result, so each failure is
	// tagged with its action and shown only where that action was made. A
	// drawer opened after a failure starts clean: the result is set aside.
	let setAside = $state<unknown>(null);
	const failure = $derived(
		form && form !== setAside && 'error' in form ? (form as { action?: string; error?: string }) : null,
	);
	const startError = $derived(failure?.action === 'start' ? failure.error : undefined);
	const scheduleError = $derived(failure?.action === 'createSchedule' ? failure.error : undefined);
	const rowError = $derived(
		failure && failure.action !== 'start' && failure.action !== 'createSchedule' ? failure.error : undefined,
	);

	// Start drawer.
	let startOpen = $state(false);
	let name = $state('');
	let format = $state('json');
	let schemas = $state<string[]>([]);
	let statuses = $state<string[]>([]);
	let includeSchemas = $state(false);
	let includeMedia = $state(false);
	let template = $state('');
	function openStart() {
		name = `Export ${new Date().toISOString().slice(0, 10)}`;
		format = 'json';
		schemas = [];
		statuses = [];
		includeSchemas = false;
		includeMedia = false;
		template = '';
		setAside = form;
		startOpen = true;
	}
	const start = submitter(() => (startOpen = false), { reloadOnFailure: true });

	// Schedule drawer.
	let scheduleOpen = $state(false);
	let schName = $state('');
	let schCron = $state<string>('0 2 * * *');
	let schCustom = $state('');
	let schEnabled = $state(true);
	let schFormat = $state('json');
	let schSchemas = $state<string[]>([]);
	let schStatuses = $state<string[]>([]);
	let schIncludeSchemas = $state(false);
	let schIncludeMedia = $state(false);
	let schTemplate = $state('');
	const cronOptions = [...CRON_PRESETS, { value: 'custom', label: 'Custom cron expression' }];
	function openSchedule() {
		schName = '';
		schCron = '0 2 * * *';
		schCustom = '';
		schEnabled = true;
		schFormat = 'json';
		schSchemas = [];
		schStatuses = [];
		schIncludeSchemas = false;
		schIncludeMedia = false;
		schTemplate = '';
		setAside = form;
		scheduleOpen = true;
	}
	const createSchedule = submitter(() => (scheduleOpen = false), { reloadOnFailure: true });

	function removeSchedule(s: ExportSchedule): SubmitFunction {
		return confirmed(
			`Delete schedule ${s.name}?`,
			'No new exports start from it. Exports it already started stay in the list.',
			{ confirmLabel: 'Delete' },
		);
	}
</script>

<PageShell
	title="Data export"
	description="Export your data, follow running exports and schedule recurring ones."
	width="wide"
>
	{#snippet actions()}
		<RefreshButton dependency="app:data-export" />
		{#if gate.state === 'ok'}
			<Button variant="primary" size="sm" onclick={openStart}>
				<Plus size={ICON.sm} /> New export
			</Button>
		{/if}
	{/snippet}

	{#if gate.state !== 'ok'}
		<GateNotice
			level={2}
			{gate}
			title="Data export"
			absent="Data export is not included in this build."
		/>
	{:else}
		<FormErrors message={rowError} />
		{#if form?.started}
			<Alert tone="success" autoDismiss>
				Export started. It runs in the background, and the list below updates until it finishes.
			</Alert>
		{/if}
		{#if form?.canceled}
			<Alert tone="brand" autoDismiss>Export canceled. No file was created.</Alert>
		{/if}
		{#if form?.scheduled}
			<Alert tone="success" autoDismiss>Schedule created.</Alert>
		{/if}

		<div class="grid gap-4 sm:grid-cols-3">
			<Stat class="tabular-nums" size="sm" label="Exports" value={formatCount(data.total)} />
			<Stat class="tabular-nums" size="sm" label={paged ? 'Running on this page' : 'Running'} value={formatCount(running.length)} />
			<Stat class="tabular-nums"
				size="sm"
				label={paged ? 'Failed on this page' : 'Failed'}
				value={formatCount(failed)}
				tone={failed > 0 ? 'danger' : undefined}
			/>
		</div>

		<section class="flex flex-col gap-4">
			<div class="flex flex-wrap items-center justify-between gap-2">
				<SectionHeading level={2}>Exports</SectionHeading>
				<!-- Orca reads nothing from a status role, and a region created
				     holding its text is not announced, so the count is spoken from
				     a polite region drawn empty. -->
				<div class="sr-only" aria-live="polite" aria-atomic="true" data-testid="running-live">{spokenRunning.text}</div>
				{#if running.length > 0}
					<p class="flex items-center gap-2 text-xs text-muted">
						<Spinner size={ICON.xs} />
						{runningText}
						This list updates until every export finishes.
					</p>
				{/if}
			</div>

			{#if data.jobs.length === 0 && !data.status && !data.q}
				<EmptyState
					title="No exports yet"
					description="Exports appear here while they run and after they finish."
				>
					{#snippet iconSnippet()}
						<Download size={ICON.lg} />
					{/snippet}
					{#snippet action()}
						<Button variant="secondary" onclick={openStart}><Plus size={ICON.sm} /> New export</Button>
					{/snippet}
				</EmptyState>
			{:else}
				<form method="GET" {@attach live.form}>
					{#if data.status}<input type="hidden" name="status" value={data.status} />{/if}
					<ListToolbar label="Filter exports">
						{#snippet search()}
							<label for="export-search" class="sr-only">Search exports</label>
							<SearchInput
								id="export-search"
								name="q"
								bind:value={live.value}
								oninput={live.input}
								placeholder="Name or format"
							/>
						{/snippet}
						{#snippet filters()}
							<FilterChips label="Status" value={data.status} options={statusOptions} />
						{/snippet}
					</ListToolbar>
				</form>

				{#if data.jobs.length === 0}
					<EmptyState title="No exports match these filters" description="Clear the search or choose another status.">
						{#snippet iconSnippet()}
							<Search size={ICON.lg} />
						{/snippet}
						{#snippet action()}
							<Button variant="secondary" href={base}>Clear filters</Button>
						{/snippet}
					</EmptyState>
				{:else}
					<Table actions={withActions} label="Exports" class={RAISE_PINNED_CELL}>
						<thead>
							<tr>
								<th scope="col">Name</th>
								<th scope="col">What</th>
								<th scope="col">Status</th>
								<th scope="col">Entries</th>
								<th scope="col">Size</th>
								{#if withActions}
									<th scope="col">Actions</th>
								{/if}
							</tr>
						</thead>
						<tbody>
							{#each data.jobs as job (job.id)}
								{@const cancel = tracked(() => {})}
								<tr>
									<td>
										{job.name}
										<div class="text-xs text-faint">{formatDateTime(job.created_at)}</div>
									</td>
									<td>
										<span class="text-sm">{FORMAT_LABELS[job.format]?.label ?? job.format}</span>
										<div class="text-xs text-faint">
											{scopeText(job.filter?.schemas)}{job.include_schemas ? ', with definitions' : ''}
										</div>
									</td>
									<td class="min-w-48">
										<div class="flex flex-col gap-1">
											<div class="flex items-center gap-2">
												<Badge tone={jobTone(job.status)}>{job.status}</Badge>
												{#if !active(job)}
													<span class="text-xs text-muted">{stageText(job)}</span>
												{/if}
											</div>
											{#if active(job)}
												<!-- The step is the bar's name, so a reader hears what the
												     export is doing along with how far it got. -->
												<Progress
													value={Math.round(jobProgress(job) * 100)}
													size="sm"
													label={stageText(job)}
													animated={job.rows_total === 0}
												/>
											{/if}
											{#if job.error}
												<div class="text-xs text-danger">{job.error}</div>
											{/if}
										</div>
									</td>
									<td data-cell="nowrap" class="text-xs">
										{formatCount(job.status === 'completed' ? job.rows_written : job.rows_processed)}
										{#if job.rows_total > 0}<span class="text-faint"> of {formatCount(job.rows_total)}</span>{/if}
										{#if atCeiling(job)}
											<div class="text-warn">
												This export reached the {formatCount(EXPORT_ROW_CEILING)} entry limit, so entries past it are not in the file.
											</div>
										{/if}
									</td>
									<td data-cell="nowrap" class="text-xs"
										>{job.file_size > 0 ? formatBytes(job.file_size, 'GB') : NO_VALUE}</td
									>
									{#if withActions}
										<td>
											<div class="flex items-center justify-end gap-2">
												{#if downloadable(job)}
													<Button
														variant="ghost"
														size="sm"
														href={downloadHref(job.id)}
														aria-label="Download {job.name}"
													>
														<Download size={ICON.sm} />
													</Button>
												{/if}
												{#if active(job)}
													<form method="post" action="?/cancel" use:enhance={cancel.enhance}>
														<input type="hidden" name="id" value={job.id} />
														<Button variant="ghost" size="sm" type="submit" loading={cancel.pending} aria-label="Cancel {job.name}">
															<X size={ICON.sm} />
														</Button>
													</form>
												{/if}
											</div>
										</td>
									{/if}
								</tr>
							{/each}
						</tbody>
					</Table>
				{/if}
				{#if data.jobs.length > 0}
					<Pagination
						page={pageNumber(data.offset, data.limit)}
						perPage={data.limit}
						count={data.jobs.length}
						total={data.total ?? undefined}
						noun="exports"
						href={pageHref(base, data.limit, {
							...(data.status ? { status: data.status } : {}),
							...(data.q ? { q: data.q } : {}),
						})}
					/>
				{/if}
			{/if}
		</section>

		<section class="flex flex-col gap-4">
			<div class="flex flex-wrap items-center justify-between gap-2">
				<SectionHeading level={2}>Schedules</SectionHeading>
				{#if data.schedules.ok && data.schedules.value.length > 0}
					<Button variant="secondary" size="sm" onclick={openSchedule}>
						<Plus size={ICON.sm} /> New schedule
					</Button>
				{/if}
			</div>
			{#if !data.schedules.ok}
				<GateNotice
					gate={data.schedules.gate}
					title="Export schedules"
					absent="Scheduled exports are not included in this build."
				/>
			{:else if data.schedules.value.length === 0}
				<EmptyState
					title="No schedules yet"
					description="Create a schedule to run an export on a timetable, in UTC. Each run appears in the list above."
				>
					{#snippet iconSnippet()}
						<CalendarClock size={ICON.lg} />
					{/snippet}
					{#snippet action()}
						<Button variant="secondary" onclick={openSchedule}><Plus size={ICON.sm} /> New schedule</Button>
					{/snippet}
				</EmptyState>
			{:else}
				<Table actions label="Schedules" class={RAISE_PINNED_CELL}>
					<thead>
						<tr>
							<th scope="col">Name</th>
							<th scope="col">When</th>
							<th scope="col">What</th>
							<th scope="col">State</th>
							<th scope="col">Last run</th>
							<th scope="col">Next run</th>
							<th scope="col">Actions</th>
						</tr>
					</thead>
					<tbody>
						{#each data.schedules.value as schedule (schedule.id)}
							{@const toggle = tracked(() => {})}
							<tr>
								<td data-cell="nowrap">{schedule.name}</td>
								<td>
									{cronLabel(schedule.cron_expression)}
									<div class="font-mono text-xs text-faint">{schedule.cron_expression}</div>
								</td>
								<td class="text-xs">
									{schedule.export_config
										? `${FORMAT_LABELS[schedule.export_config.format]?.label ?? schedule.export_config.format}, ${scopeText(schedule.export_config.filter?.schemas)}`
										: NO_VALUE}
								</td>
								<td data-cell="nowrap">
									<Badge tone={schedule.enabled ? 'success' : 'neutral'} dot>
										{scheduleState(schedule)}
									</Badge>
								</td>
								<td data-cell="nowrap" class="text-xs text-faint"
									>{schedule.last_run_at ? formatDateTime(schedule.last_run_at) : NO_VALUE}</td
								>
								<td data-cell="nowrap" class="text-xs text-faint">
									{schedule.enabled && schedule.next_run_at
										? formatDateTime(schedule.next_run_at)
										: NO_VALUE}
								</td>
								<td>
									<div class="flex items-center justify-end gap-2">
										<form method="post" action="?/toggleSchedule" use:enhance={toggle.enhance}>
											<input type="hidden" name="id" value={schedule.id} />
											<input type="hidden" name="enabled" value={schedule.enabled ? 'false' : 'true'} />
											<Button
												variant="ghost"
												size="sm"
												type="submit"
												loading={toggle.pending}
												aria-label="{schedule.enabled ? 'Pause' : 'Resume'} {schedule.name}"
											>
												{#if schedule.enabled}<Pause size={ICON.sm} />{:else}<Play size={ICON.sm} />{/if}
											</Button>
										</form>
										<form method="post" action="?/deleteSchedule" use:enhance={removeSchedule(schedule)}>
											<input type="hidden" name="id" value={schedule.id} />
											<Button variant="ghost" size="sm" type="submit" aria-label="Delete {schedule.name}">
												<Trash2 size={ICON.sm} />
											</Button>
										</form>
									</div>
								</td>
							</tr>
						{/each}
					</tbody>
				</Table>
			{/if}
		</section>
	{/if}
</PageShell>

<Drawer dirty={startEdits.dirty}
	bind:open={startOpen}
	title="New export"
	description="The export runs in the background. You can download the file here when it finishes."
>
	<form {@attach startEdits.form} id="start-export-form" method="post" action="?/start" use:enhance={start.enhance}>
		<div class="flex flex-col gap-4">
			<FormErrors message={startError} />
			<Input id="export-name" name="name" label="Name" bind:value={name} required />
			<ExportConfigFields
				idPrefix="export"
				{schemaNames}
				bind:format
				bind:schemas
				bind:statuses
				bind:includeSchemas
				bind:includeMedia
				bind:template
			/>
		</div>
	</form>
	{#snippet footer()}
		<Button variant="secondary" onclick={() => (startOpen = false)}>Cancel</Button>
		<Button variant="primary" type="submit" form="start-export-form" loading={start.pending}>Start</Button>
	{/snippet}
</Drawer>

<Drawer dirty={scheduleEdits.dirty}
	bind:open={scheduleOpen}
	title="New schedule"
	description="Run this export on a timetable, in UTC. Missed runs are caught up with a single run."
>
	<form {@attach scheduleEdits.form} id="schedule-form" method="post" action="?/createSchedule" use:enhance={createSchedule.enhance}>
		<div class="flex flex-col gap-4">
			<FormErrors message={scheduleError} />
			<Input id="schedule-name" name="name" label="Name" bind:value={schName} required />
			<Select
				id="schedule-when"
				label="When"
				bind:value={schCron}
				options={cronOptions}
			/>
			{#if schCron === 'custom'}
				<Input
					id="schedule-cron"
					label="Cron expression"
					hint="Five fields (minute hour day month weekday), or @hourly, @daily, @weekly, @monthly, @every 6h."
					mono
					bind:value={schCustom}
					required
				/>
			{/if}
			<input type="hidden" name="cron_expression" value={schCron === 'custom' ? schCustom : schCron} />
			<ExportConfigFields
				idPrefix="schedule"
				{schemaNames}
				bind:format={schFormat}
				bind:schemas={schSchemas}
				bind:statuses={schStatuses}
				bind:includeSchemas={schIncludeSchemas}
				bind:includeMedia={schIncludeMedia}
				bind:template={schTemplate}
			/>
			<input type="hidden" name="enabled" value={schEnabled ? 'true' : 'false'} />
			<Toggle id="schedule-enabled" label="Run on the timetable" bind:checked={schEnabled} />
		</div>
	</form>
	{#snippet footer()}
		<Button variant="secondary" onclick={() => (scheduleOpen = false)}>Cancel</Button>
		<Button variant="primary" type="submit" form="schedule-form" loading={createSchedule.pending}>
			Create
		</Button>
	{/snippet}
</Drawer>
