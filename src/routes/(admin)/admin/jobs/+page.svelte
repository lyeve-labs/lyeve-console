<script lang="ts">
	import {
		Badge,
		Button,
		CopyField,
		Drawer,
		EmptyState,
		Input,
		ListToolbar,
		Modal,
		NumberInput,
		PageShell,
		SegmentedControl,
		Pagination,
		SearchInput,
		Table,
		Textarea,
		Toggle,
	} from '@lyeve-labs/ui-kit';
	import type { PageData, ActionData } from './$types';
	import type { SubmitFunction } from '$app/forms';
	import { untrack } from 'svelte';
	import { enhance } from '#lib/enhance.ts';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Clock from '@lucide/svelte/icons/clock';
	import CheckCircle from '@lucide/svelte/icons/check-circle';
	import XCircle from '@lucide/svelte/icons/x-circle';
	import Inbox from '@lucide/svelte/icons/inbox';
	import type { Job } from './+page.server';
	import { confirmed, drawerFailure, submitter } from '#lib/forms.svelte.ts';
	import FormErrors from '#lib/components/FormErrors.svelte';
	import GateNotice from '#lib/components/GateNotice.svelte';
	import { formRefusal } from '#lib/api/refusal.ts';
	import { ALERT_PREFIX, hasChannels } from '#lib/api/cron-alerts.ts';
	import AlertChannelFields from '#lib/components/AlertChannelFields.svelte';
	import { formatDateTime } from '#lib/format.ts';
	import { pageHref, pageNumber } from '#lib/api/list.ts';
	import { liveFilter } from '#lib/live-filter.svelte.ts';
	import { actionWithQuery, filterHref, queryWithout, returnAddress } from '#lib/back.ts';
	import { ICON } from '#lib/icon.ts';
	import { unsavedEdits } from '#lib/unsaved.svelte.ts';
	import { RAISE_PINNED_CELL } from '#lib/pinned-cell.ts';

	const drawerEdits = unsavedEdits();

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const submit = submitter(closeDrawer, { reloadOnFailure: true });

	/*
	 * The list is one page of the collection and the endpoint states no total, so
	 * a subtitle that counted jobs would claim the page is all of them. It names
	 * the feature instead and the pager states the range.
	 */
	const description = 'Run HTTP requests on cron schedules.';

	// One drawer for both writes: a null target is a new job.
	let open = $state(false);
	let editing = $state<Job | null>(null);
	let enabled = $state(true);
	let payload = $state('');
	let threshold = $state(1);

	const refused = $derived(formRefusal(form));

	// The alert webhook's signing secret arrives once, in the answer to the
	// write that set the URL.
	let reveal = $state<{ name: string; secret: string } | null>(null);
	$effect(() => {
		if (form && 'signingSecret' in form && typeof form.signingSecret === 'string' && form.signingSecret) {
			reveal = { name: String(form.signingFor ?? ''), secret: form.signingSecret };
		}
	});
	const formError = $derived(form && 'error' in form && form.error ? String(form.error) : undefined);
	// A failed create or update belongs to the drawer that sent it, and only
	// when it came back after that drawer opened. A failed delete belongs to
	// the page. Read by the wrong drawer, a failure greets the next job as that
	// job's own.
	const failure = drawerFailure(() => form, ['create', 'update']);
	const drawerFailed = $derived(failure.drawer !== null);

	// The address effect below calls both openers. Reading `form` untracked
	// keeps every answer from reopening the drawer.
	function openCreate() {
		editing = null;
		enabled = true;
		payload = '';
		threshold = 1;
		untrack(() => failure.opened());
		open = true;
	}

	function openEdit(job: Job) {
		editing = job;
		enabled = job.enabled;
		payload = job.payload ? JSON.stringify(job.payload, null, 2) : '';
		threshold = job.alerts?.failure_threshold ?? 1;
		untrack(() => failure.opened());
		open = true;
	}

	// The address can name the drawer, and the dashboard's alerts link to it
	// that way. Each address opens it once and never over an open drawer, so a
	// reload of the list never replaces what the reader typed.
	let openedFor = '';
	$effect(() => {
		const { openJob, openNew } = data;
		const address = DRAWER_KEYS.map((key) => page.url.searchParams.get(key) ?? '').join(' ').trim();
		if (!address) openedFor = '';
		if (address === openedFor || (!openJob && !openNew)) return;
		openedFor = address;
		if (untrack(() => open)) return;
		if (openJob) openEdit(openJob);
		else openCreate();
	});

	// The keys that open the drawer. Closing takes them out of the address, or
	// the next load would open the drawer again on a job the reader had just
	// put away, and every write posts without them. The page the reader is on
	// stays in both.
	const DRAWER_KEYS = ['edit', 'new'];
	const kept = $derived(queryWithout(page.url, DRAWER_KEYS));

	function closeDrawer() {
		open = false;
		if (DRAWER_KEYS.some((key) => page.url.searchParams.has(key))) {
			void goto(returnAddress(page.url, DRAWER_KEYS), { replace: true, reset: false });
		}
	}

	/**
	 * The question names the job, so it is tied to a row by more than which
	 * button was pressed. enhance awaits this before it sends anything, so
	 * canceling here means the request is never made.
	 */
	function deleteJob(name: string): SubmitFunction {
		return confirmed(
			`Delete ${name}?`,
			'Its schedule stops and its run history is deleted. This cannot be undone.',
			{ confirmLabel: 'Delete', success: 'Job deleted.' },
		);
	}

	// The plugin searches and filters every job, so a match past the first
	// page shows on the first. Both live in the URL, so the pager, the drawer's
	// writes and a reload keep them.
	const live = liveFilter(() => data.q);
	const filtered = $derived(data.q !== '' || data.status !== '');
	const statusOptions = $derived(
		[
			{ value: '', label: 'All' },
			{ value: 'enabled', label: 'Enabled' },
			{ value: 'disabled', label: 'Disabled' },
		].map((o) => ({ ...o, href: filterHref(page.url, 'status', o.value) })),
	);
</script>

<PageShell title="Scheduled jobs" {description} width="wide">
	{#snippet actions()}
		<!-- A list that could not be read offers no write against it. -->
		{#if data.jobs.ok}
			<Button variant="primary" size="sm" onclick={openCreate}>
				<Plus size={ICON.sm} /> New job
			</Button>
		{/if}
	{/snippet}

	<FormErrors message={failure.page ? formError : undefined} refused={failure.page ? refused : null} />

	{#if data.openGate}
		<!-- The address named a job the drawer could not open on. -->
		<GateNotice
			level={2}
			gate={data.openGate}
			title="The linked job"
			absent="This job no longer exists."
		/>
	{/if}

	{#if !data.jobs.ok}
		<GateNotice
			level={2}
			gate={data.jobs.gate}
			title="Scheduled jobs"
			absent="Scheduled jobs are not included in this build."
		/>
	{:else}
		{#if data.jobs.value.length > 0 || filtered}
			<form method="GET" {@attach live.form}>
				{#if data.status}<input type="hidden" name="status" value={data.status} />{/if}
				<ListToolbar label="Filter jobs">
					{#snippet search()}
						<label for="job-search" class="sr-only">Search jobs</label>
						<SearchInput
							id="job-search"
							name="q"
							bind:value={live.value}
							oninput={live.input}
							placeholder="Name, schedule or endpoint"
						/>
					{/snippet}
					{#snippet filters()}
						<SegmentedControl label="Status" labelHidden value={data.status} options={statusOptions} />
					{/snippet}
				</ListToolbar>
			</form>
		{/if}

		{#if data.jobs.value.length === 0 && filtered}
			<EmptyState level={2} title="No jobs match these filters" description="Clear the search or choose another status.">
				{#snippet action()}
					<Button variant="secondary" href="/admin/jobs">Clear filters</Button>
				{/snippet}
			</EmptyState>
		{:else if data.jobs.value.length === 0}
		<EmptyState level={2} title="No jobs yet" description="Schedule HTTP jobs to run on a cron expression.">
			{#snippet iconSnippet()}
				<Inbox size={ICON.lg} />
			{/snippet}
			{#snippet action()}
				<Button variant="secondary" onclick={openCreate}>
					<Plus size={ICON.sm} /> New job
				</Button>
			{/snippet}
		</EmptyState>
		{:else}
		<Table actions label="Scheduled jobs" class={RAISE_PINNED_CELL}>
			<thead>
				<tr>
					<th scope="col">Name</th>
					<th scope="col">Schedule</th>
					<th scope="col">Endpoint</th>
					<th scope="col">Status</th>
					<th scope="col">Last run</th>
					<th scope="col">Actions</th>
				</tr>
			</thead>
			<tbody>
				{#each data.jobs.value as job (job.id)}
					<tr>
						<td>
							<p class="font-medium text-fg">{job.name}</p>
							{#if job.description}
								<p class="mt-0.5 text-xs text-faint">{job.description}</p>
							{/if}
						</td>
						<td data-cell="nowrap" class="font-mono text-xs text-muted">{job.schedule}</td>
						<td class="max-w-48 truncate font-mono text-xs text-faint">{job.endpoint}</td>
						<td>
							{#if job.enabled}
								<Badge tone="success" dot>Enabled</Badge>
							{:else}
								<Badge tone="neutral" dot>Disabled</Badge>
							{/if}
						</td>
						<td data-cell="nowrap">
							<div class="flex items-center gap-1.5 text-xs text-faint">
								{#if job.last_status === 'ok'}
									<CheckCircle size={ICON.xs} class="shrink-0 text-success" />
								{:else if job.last_status === 'error'}
									<XCircle size={ICON.xs} class="shrink-0 text-danger" />
								{:else}
									<Clock size={ICON.xs} class="shrink-0" />
								{/if}
								{formatDateTime(job.last_run_at, 'Never')}
							</div>
						</td>
						<td>
							<div class="flex items-center justify-end gap-2">
								<Button
									variant="ghost"
									size="sm"
									aria-label="Edit {job.name}"
									onclick={() => openEdit(job)}
								>
									<Pencil size={ICON.sm} />
								</Button>
								<form
									method="POST"
									action={actionWithQuery('delete', kept)}
									use:enhance={deleteJob(job.name)}
								>
									<input type="hidden" name="id" value={job.id} />
									<Button
										variant="ghost"
										size="sm"
										type="submit"
										aria-label="Delete {job.name}"
									>
										<Trash2 size={ICON.sm} />
									</Button>
								</form>
							</div>
						</td>
					</tr>
				{/each}
			</tbody>
		</Table>

		<!-- The endpoint states no total, so the range comes from the rows on
		     screen: without the count the summary could only name the page. -->
		<Pagination
			page={pageNumber(data.offset, data.limit)}
			perPage={data.limit}
			count={data.jobs.value.length}
			hasNext={data.hasMore}
			noun="jobs"
			href={pageHref('/admin/jobs', data.limit, {
				...(data.status ? { status: data.status } : {}),
				...(data.q ? { q: data.q } : {}),
			})}
		/>
		{/if}
	{/if}
</PageShell>

{#if reveal}
	<Modal open title="Alert signing secret" onclose={() => (reveal = null)}>
		<div class="flex flex-col gap-3">
			<p class="text-sm text-fg">
				Failure alerts for {reveal.name} are signed with this secret before they reach its webhook. Copy it to the receiver now. It is not shown again.
			</p>
			<CopyField value={reveal.secret} label="Signing secret" mono secret />
		</div>
		{#snippet footer()}
			<Button variant="secondary" onclick={() => (reveal = null)}>Close</Button>
		{/snippet}
	</Modal>
{/if}

<Drawer dirty={drawerEdits.dirty} bind:open title={editing ? `Edit ${editing.name}` : 'New job'} onclose={closeDrawer}>
	<form {@attach drawerEdits.form}
		method="POST"
		action={actionWithQuery(editing ? 'update' : 'create', kept)}
		id="job-form"
		use:enhance={submit.enhance}
		class="flex flex-col gap-4"
	>
		<FormErrors message={drawerFailed ? formError : undefined} refused={drawerFailed ? refused : null} />
		{#if editing}<input type="hidden" name="id" value={editing.id} />{/if}
		{#if editing?.payload}<input type="hidden" name="had_payload" value="true" />{/if}

		<Input id="job-name" label="Name" name="name" required placeholder="send-daily-digest" value={editing?.name ?? ''} />
		<Input
			id="job-description"
			label="Description"
			name="description"
			placeholder="Sends the daily digest email"
			value={editing?.description ?? ''}
		/>
		<Input
			id="job-schedule"
			label="Cron schedule"
			name="schedule"
			required
			placeholder="0 9 * * *"
			hint="Standard cron expression, for example 0 9 * * * for 9 AM daily"
			value={editing?.schedule ?? ''}
		/>
		<Input
			id="job-endpoint"
			label="Endpoint URL"
			name="endpoint"
			type="url"
			required
			placeholder="https://example.com/api/trigger"
			value={editing?.endpoint ?? ''}
		/>
		<Textarea
			id="job-payload"
			label="JSON payload (optional)"
			name="payload"
			rows={4}
			placeholder={'{\n  "key": "value"\n}'}
			hint={editing?.payload
				? 'If you clear it, each run sends an empty JSON object. A job with a payload cannot go back to sending none.'
				: undefined}
			bind:value={payload}
		/>
		<!-- Toggle is a switch button rather than a form control, so the value
		     reaches the action through a field of its own. -->
		<div>
			<input type="hidden" name="enabled" value={enabled ? 'on' : 'off'} />
			<Toggle id="job-enabled" bind:checked={enabled} label="Enabled" hint="When on, the job runs on its schedule." />
		</div>

		<fieldset class="flex flex-col gap-4 border-t border-line pt-4">
			<legend class="text-sm font-medium text-fg">Failure alerts</legend>
			<p class="text-xs text-muted">
				Choose where to send an alert when a job starts failing and when it recovers. Leave every channel empty to send no alerts. Email alerts are always available.
			</p>
			<input type="hidden" name="alerts_stored" value={hasChannels(editing?.alerts) ? 'true' : 'false'} />
			<AlertChannelFields prefix={ALERT_PREFIX} idPrefix="job-alert" value={editing?.alerts ?? null} licensed={data.alertsLicensed} />
			<NumberInput
				id="job-alert-threshold"
				label="Alert after this many failures in a row"
				name="alert_threshold"
				min={1}
				bind:value={threshold}
			/>
		</fieldset>
	</form>
	{#snippet footer()}
		<Button variant="secondary" onclick={closeDrawer}>Cancel</Button>
		<Button variant="primary" type="submit" form="job-form" loading={submit.pending}>{editing ? 'Save' : 'Create'}</Button>
	{/snippet}
</Drawer>
