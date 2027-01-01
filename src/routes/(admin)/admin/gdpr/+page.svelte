<script lang="ts">
	import { Alert, Button, Card, CheckboxGroup, Input, PageShell, SectionHeading, motion } from '@lyeve-labs/ui-kit';
	import type { ActionData, PageData } from './$types';
	import { enhance } from '#lib/enhance.ts';
	import Download from '@lucide/svelte/icons/download';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import FileJson from '@lucide/svelte/icons/file-json';
	import type { DsarEraseResult } from '@lyeve-labs/client-rest';
	import GateNotice from '#lib/components/GateNotice.svelte';
	import FormErrors from '#lib/components/FormErrors.svelte';
	import NotRunning from '#lib/components/NotRunning.svelte';
	import { PLUGIN } from '#lib/plugin-names.ts';
	import { formRefusal } from '#lib/api/refusal.ts';
	import { ICON } from '#lib/icon.ts';
	import { tracked } from '#lib/forms.svelte.ts';
	import { plural, formatCount } from '#lib/format.ts';
	import { exportGaps, type ExportAnswer } from '#lib/api/export-gaps.ts';
	import type { StepUpFactor } from '#lib/api/export-step-up.ts';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const FACTOR_OPTIONS: { value: StepUpFactor; label: string; description: string }[] = [
		{
			value: 'password',
			label: 'Their password',
			description:
				'They type their password again. Someone who signs in only through an identity provider has no password here, and cannot export or erase their own data while this is ticked.',
		},
		{
			value: 'code',
			label: 'A code from their authenticator app',
			description: 'Someone without two-factor authentication set up cannot export or erase their own data while this is ticked.',
		},
		{
			value: 'email',
			label: 'A code sent to their email address',
			description: 'A one-time code is sent to the address on the account. Email must be set up.',
		},
	];

	// The factors start from what is stored and follow a save.
	let factors = $state<string[]>([]);
	$effect(() => {
		if (data.stepUp?.ok) factors = [...data.stepUp.value.factors];
	});
	const stepUpResult = $derived(
		form?.action === 'stepUp' ? { ...(form as { ok?: boolean; error?: string }), refused: formRefusal(form) } : null,
	);
	const saveStepUp = tracked(() => async ({ update }) => {
		await update({ reset: false });
	});

	let exportSubject = $state('');
	let eraseSubject = $state('');
	let eraseConfirm = $state('');
	let exporting = $state(false);
	let erasing = $state(false);

	const canErase = $derived(
		eraseSubject.trim().length > 0 && eraseConfirm.trim() === eraseSubject.trim()
	);

	const confirmError = $derived(
		eraseConfirm.length > 0 && !canErase ? 'Type the subject exactly as above.' : undefined
	);

	const exportResult = $derived(
		form?.action === 'export' && form.ok ? (form.result as ExportAnswer) : null
	);
	const gaps = $derived(exportResult ? exportGaps(exportResult) : null);
	/**
	 * The engine also names the legal holds that stopped an erasure, and sets
	 * awaits_hold when no part failed and only a hold on another account keeps
	 * it from finishing. The client's type does not carry them yet, so the page
	 * reads them through its own.
	 */
	interface HeldErasure extends DsarEraseResult {
		holds?: { id: string; reason?: string }[];
		complete?: boolean;
		failed?: string[];
		awaits_hold?: boolean;
		warnings?: string[];
	}

	const eraseResult = $derived(
		form?.action === 'erase' && form.ok ? (form.result as HeldErasure) : null
	);
	// An active hold stops the whole erasure before anything is erased. The
	// answer then carries no rows and no errors, which alone reads as done.
	const eraseHolds = $derived(eraseResult?.holds ?? []);
	// A plugin that failed to erase still holds the subject's data. The rows
	// erased elsewhere do not make the request complete.
	const eraseFailures = $derived(eraseResult?.errors ?? []);
	// An unfinished answer that names no failed part kept rows under an
	// address another account in the tenant also holds. A repeat erases
	// nothing more, so the page offers no retry. An engine that predates the
	// complete flag never sends false, and keeps the branches below.
	const eraseKeptShared = $derived(
		eraseResult?.complete === false && (eraseResult.failed ?? []).length === 0
	);
	// What only a person can judge. It comes beside any outcome, a complete one
	// included, whose own message clears itself. The three forms here share one
	// answer, so the last erasure is kept: exporting the subject to see what is
	// left would take its warnings away before they were read.
	let lastErasure: HeldErasure | null = null;
	const warnedErasure = $derived.by(() => {
		lastErasure = eraseResult ?? lastErasure;
		return lastErasure;
	});
	const eraseWarnings = $derived(warnedErasure?.warnings ?? []);

	const exportJson = $derived(exportResult ? JSON.stringify(exportResult, null, 2) : '');
	const exportHref = $derived(
		exportResult ? `data:application/json;charset=utf-8,${encodeURIComponent(exportJson)}` : ''
	);
	const exportFilename = $derived(
		exportResult
			? `dsar-export-${exportResult.identifier.replace(/[^a-zA-Z0-9._@-]/g, '_')}.json`
			: ''
	);
</script>

<PageShell
	title="Privacy requests"
	description="Export or erase every piece of personal data held about one person. GDPR calls this a data subject request."
	width="wide"
	back={{ href: '/admin/settings', label: 'Settings' }}
>
	<section class="flex flex-col gap-4">
		<SectionHeading level={2}>Export subject data</SectionHeading>

		<Card>
			<div class="flex flex-col gap-4">
				<p class="text-sm text-muted">
					Export collects this subject's personal data from every plugin into one JSON file.
				</p>
				<form
					method="POST"
					action="?/export"
					use:enhance={() => {
						exporting = true;
						return async ({ update }) => {
							await update({ reset: false });
							exporting = false;
						};
					}}
					class="flex flex-col gap-4"
				>
					<Input
						id="export-subject"
						label="Subject (email or ID)"
						name="subject"
						bind:value={exportSubject}
						required
						autocomplete="off"
						placeholder="jane@example.com"
					/>
					{#if form?.action === 'export' && form.error}
						<Alert tone="danger">{form.error}</Alert>
					{/if}
					<div class="flex justify-end">
						<Button type="submit" variant="primary" loading={exporting}>
							<Download size={ICON.sm} /> Export
						</Button>
					</div>
				</form>
			</div>
		</Card>

		{#if exportResult}
			<div class="grid" transition:motion.collapse|global>
				<div class="min-h-0 min-w-0 flex flex-col gap-4">
					<!-- The engine's own error text stays in the file. The page says what
					     each gap means for the file and what the reader can do about it. -->
					{#if gaps}
						<Alert tone="warn" title="This export is incomplete">
							<div class="flex flex-col gap-2">
								{#if gaps.failed > 0}
									<p>
										{gaps.failed === 1 ? 'One plugin' : `${formatCount(gaps.failed)} plugins`} could not export this subject's data, so the file is missing it.
										Export again before you send the file.
									</p>
								{/if}
								{#if gaps.tenantsUnread}
									<p>
										{#if gaps.noTenant}
											This export covers no tenant, because you are not signed in to one.
										{:else if gaps.tenants.length > 0}
											This subject also belongs to {gaps.tenants.length === 1 ? 'a tenant' : 'tenants'} this export does not cover: {gaps.tenants.join(', ')}.
										{:else}
											This export may not cover every tenant this subject belongs to.
										{/if}
										To cover every tenant, copy the curl request for <code class="font-mono text-xs">POST /api/admin/gdpr/export</code> from the <a href="/admin/api-reference?api=admin" class="link-inline">API reference</a>, put this subject in its body and add <code class="font-mono text-xs">"all_tenants": true</code>.
										The same address can belong to someone else in another tenant, so check whose records they are before you send the file.
									</p>
								{/if}
								{#if gaps.shared}
									<p>
										Some records were left out, because they cannot be told apart from another account's data. Exporting again does not add them.
										Look for records under this subject's address yourself, and check whose they are before you add them to the file.
									</p>
								{/if}
								{#if gaps.stopped.length > 0}
									<p>
										{gaps.stopped.length === 1 ? `The ${gaps.stopped[0]} plugin is not running` : `These plugins are not running: ${gaps.stopped.join(', ')}`}. Any data stored there about this subject is not in the file.
										See why under <a href="/admin/plugins" class="link-inline">Plugins</a>, and export again once {gaps.stopped.length === 1 ? 'it runs' : 'they run'}.
									</p>
								{/if}
								{#if gaps.other}
									<p>Some data could not be exported. The errors list in the file says why.</p>
								{/if}
							</div>
						</Alert>
					{/if}
					<Card pad="none">
						{#snippet header()}
							<div class="flex flex-wrap items-center justify-between gap-3">
								<span class="text-xs text-muted">
									{exportResult.summary.total_records}
									{plural(exportResult.summary.total_records, 'record')} from
									{exportResult.summary.plugins_with_data} of {exportResult.summary.plugins_queried}
									{plural(exportResult.summary.plugins_queried, 'plugin')}
								</span>
								<!-- The payload is already in the page, so the link carries it as a
								     data URI. Button refuses that scheme, which is why this one
								     control is a plain anchor. -->
								<!-- ui-consistency: allow raw-button - a download link carrying a data URI, which Button refuses -->
								<a
									href={exportHref}
									download={exportFilename}
									class="inline-flex items-center gap-2 rounded-md bg-brand px-3 py-1.5 coarse:min-h-control text-xs font-medium text-ink transition-colors hover:bg-brand-light"
								>
									<FileJson size={ICON.sm} /> Download JSON
								</a>
							</div>
						{/snippet}
						<!-- The box scrolls and holds no control, so it takes focus itself. -->
						<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
						<pre
							role="group"
							aria-label="Exported data"
							tabindex="0"
							class="max-h-96 overflow-auto p-4 text-xs text-fg outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus">{exportJson}</pre>
					</Card>
				</div>
			</div>
		{/if}
	</section>

	<section class="flex flex-col gap-4">
		<SectionHeading level={2}>Erase subject data</SectionHeading>

		<Card>
			<div class="flex flex-col gap-4">
				<Alert tone="danger" title="This cannot be undone">
					All personal data for this subject is permanently erased or anonymized in every plugin.
				</Alert>
				<form
					method="POST"
					action="?/erase"
					use:enhance={() => {
						erasing = true;
						return async ({ result, update }) => {
							await update({ reset: false });
							if (result.type === 'success') {
								eraseSubject = '';
								eraseConfirm = '';
							}
							erasing = false;
						};
					}}
					class="flex flex-col gap-4"
				>
					<Input
						id="erase-subject"
						label="Subject (email or ID)"
						name="subject"
						bind:value={eraseSubject}
						required
						autocomplete="off"
						placeholder="jane@example.com"
					/>
					<Input
						id="erase-confirm"
						label="Type the subject again to confirm"
						name="confirm"
						bind:value={eraseConfirm}
						autocomplete="off"
						placeholder="jane@example.com"
						error={confirmError}
						hint="Erasure stays disabled until this matches"
					/>
					{#if form?.action === 'erase' && form.error}
						<Alert tone="danger">{form.error}</Alert>
					{/if}
					<div class="flex justify-end">
						<Button
							type="submit"
							variant="danger"
							disabled={!canErase}
							loading={erasing}
						>
							<Trash2 size={ICON.sm} /> Erase permanently
						</Button>
					</div>
				</form>
			</div>
		</Card>

		{#if eraseResult && eraseHolds.length > 0}
			<!-- Stays until dismissed: nothing was erased, and the reader has to act on it. -->
			<Alert tone="warn" title="Erasure held" dismissible>
				<p>
					Nothing was erased for <span class="font-mono text-xs">{eraseResult.identifier}</span>, because
					{eraseHolds.length === 1 ? 'a legal hold covers' : 'legal holds cover'} this subject. Release
					{eraseHolds.length === 1 ? 'it' : 'them'} under audit retention, then run the erasure again.
				</p>
				<ul class="mt-2 list-disc pl-5 text-xs">
					{#each eraseHolds as hold (hold.id)}
						<li>{hold.reason || hold.id}</li>
					{/each}
				</ul>
			</Alert>
		{:else if eraseResult?.awaits_hold}
			<!-- Stays until dismissed: the reader has to come back once the hold has ended. -->
			<Alert tone="warn" title="Erasure waiting for a legal hold" dismissible>
				<p>
					Erased <span class="font-medium">{eraseResult.total_rows}</span>
					{plural(eraseResult.total_rows, 'row')} for
					<span class="font-mono text-xs">{eraseResult.identifier}</span>. Some records were kept, because
					a legal hold covers another account with the same address. This subject's account stays signed out and locked
					until the erasure finishes. Run the erasure again once that hold has ended.
				</p>
				<ul class="mt-2 list-disc pl-5 text-xs">
					{#each eraseFailures as reason, i (i)}
						<li>{reason}</li>
					{/each}
				</ul>
			</Alert>
		{:else if eraseResult && eraseKeptShared}
			<!-- Stays until dismissed: records are still held, and the reader has to know why. -->
			<Alert tone="warn" title="Erasure kept some records" dismissible>
				<p>
					Erased <span class="font-medium">{eraseResult.total_rows}</span>
					{plural(eraseResult.total_rows, 'row')} for
					<span class="font-mono text-xs">{eraseResult.identifier}</span>. Some records were kept,
					because they cannot be told apart from another account's data in this tenant.
				</p>
			</Alert>
		{:else if eraseResult && eraseFailures.length > 0}
			<!-- Stays until dismissed: data is still held, and the reader has to act on it. -->
			<Alert tone="warn" title="Erasure incomplete" dismissible>
				<p>
					Erased <span class="font-medium">{eraseResult.total_rows}</span>
					{plural(eraseResult.total_rows, 'row')} for
					<span class="font-mono text-xs">{eraseResult.identifier}</span>, but some data is still stored. Check
					the engine log for the part that failed, fix the cause, then run the erasure again.
				</p>
				<ul class="mt-2 list-disc pl-5 text-xs">
					{#each eraseFailures as failure, i (i)}
						<li>{failure}</li>
					{/each}
				</ul>
			</Alert>
		{:else if eraseResult}
			<Alert tone="success" title="Erasure complete" autoDismiss>
				<p>
					Erased <span class="font-medium">{eraseResult.total_rows}</span>
					{plural(eraseResult.total_rows, 'row')} for
					<span class="font-mono text-xs">{eraseResult.identifier}</span>.
				</p>
			</Alert>
		{/if}

		{#if warnedErasure && eraseWarnings.length > 0}
			<!-- Stays until dismissed: the reader has records to check by hand. The
			     key opens it again for the next erasure once it was dismissed. -->
			{#key warnedErasure}
				<Alert tone="warn" title="Some records need a manual check" dismissible>
					<p>
						Data about <span class="font-mono text-xs">{warnedErasure.identifier}</span> may still be stored.
					</p>
					<ul class="mt-2 list-disc pl-5 text-xs">
						{#each eraseWarnings as warning (warning)}
							<li>{warning}</li>
						{/each}
					</ul>
				</Alert>
			{/key}
		{/if}
	</section>

	{#if data.stepUp}
		<section class="flex flex-col gap-4" aria-label="Before a person exports or erases their own data">
			<div class="flex flex-col gap-1">
				<SectionHeading level={2}>Before a person exports or erases their own data</SectionHeading>
				<p class="text-sm text-muted">
					Signed-in people can download a copy of their own data or erase their own account. Choose what they
					must confirm first. This applies to every tenant on this engine.
				</p>
			</div>
			{#if 'stopped' in data.stepUp}
				<!-- Only a super admin opens this page, and may read the plugin list. -->
				<NotRunning
					title="Identity check before export or erasure"
					plugin={PLUGIN.productAnalytics}
					reason={data.stepUp.stopped}
					operator
				/>
			{:else if !data.stepUp.ok}
				<GateNotice
					gate={data.stepUp.gate}
					title="Identity check before export or erasure"
					absent="Export and erasure requirements are not included in this build. Being signed in is enough to do either."
				/>
			{:else}
				<Card>
					<form method="POST" action="?/stepUp" use:enhance={saveStepUp.enhance} class="flex flex-col gap-4">
						<CheckboxGroup
							name="factors"
							label="Required checks"
							hint="Every ticked step is required. With nothing ticked, being signed in is enough. A site member always confirms their password."
							options={FACTOR_OPTIONS}
							bind:value={factors}
						/>
						{#if stepUpResult?.error}
							<FormErrors message={stepUpResult.error} refused={stepUpResult.refused} />
						{:else if stepUpResult?.ok}
							<Alert tone="success" autoDismiss>Requirements saved. They apply on every tenant, the next time a person exports or erases their own data.</Alert>
						{/if}
						<div class="flex justify-end">
							<Button type="submit" variant="primary" loading={saveStepUp.pending}>Save</Button>
						</div>
					</form>
				</Card>
			{/if}
		</section>
	{/if}
</PageShell>
