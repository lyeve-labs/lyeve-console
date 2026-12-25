<script lang="ts">
	import GateNotice from '#lib/components/GateNotice.svelte';
	/**
	 * Every plugin the engine reports, with the state it reports.
	 *
	 * The rows come from the plugin status alone: the engine names each plugin
	 * compiled into it and says whether it runs, and each plugin describes
	 * itself. `[name]` stays a route because it holds the routes a plugin
	 * serves and the requests it handled, which is a document rather than a row.
	 */
	import {
		Alert,
		Badge,
		Button,
		Card,
		CheckboxGroup,
		EmptyState,
		PageShell,
		SearchInput,
		SectionHeading,
		Select,
		Toolbar,
		type ChoiceOption
	} from '@lyeve-labs/ui-kit';
	import Check from '@lucide/svelte/icons/check';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import Filter from '@lucide/svelte/icons/filter';
	import KeyRound from '@lucide/svelte/icons/key-round';
	import Lock from '@lucide/svelte/icons/lock';
	import OctagonAlert from '@lucide/svelte/icons/octagon-alert';
	import PackageX from '@lucide/svelte/icons/package-x';
	import PowerOff from '@lucide/svelte/icons/power-off';
	import Puzzle from '@lucide/svelte/icons/puzzle';
	import type { PageData } from './$types';
	import { CATEGORY_LABEL, CATEGORY_ORDER } from '#lib/plugin-categories.ts';
	import {
		buildRows,
		failedCount,
		filterRows,
		groupRows,
		PLUGIN_STATES,
		runningCounts,
		STATE_LABEL,
		STATE_TONE,
		type PluginRow,
		type PluginState
	} from '#lib/plugin-rows.ts';
	import { hasLicenseModule } from '#lib/entitlements.ts';
	import { ICON } from '#lib/icon.ts';
	import { plural } from '#lib/format.ts';
	import { isExternalHref } from '#lib/links.ts';
	import { licenseLinkWords } from '#lib/api/refusal.ts';

	let { data }: { data: PageData } = $props();

	// The license page is the license module's, so a build that links none
	// offers no way there.
	const licensePage = $derived(hasLicenseModule(data.entitlements));

	const rows = $derived(buildRows(data.plugins ?? []));
	const counts = $derived(runningCounts(rows));
	const failed = $derived(failedCount(rows));

	const summary = $derived.by(() => {
		if (data.gate.state !== 'ok') return 'See the plugins in this build and whether each one is running.';
		if (counts.compiled === 0) return 'This build has no plugins.';
		return `${counts.running} of ${counts.compiled} ${plural(counts.compiled, 'plugin')} running`;
	});

	// Only the groups a plugin is filed under, so no choice empties the list.
	const categoryOptions = $derived([
		{ value: '', label: 'All categories' },
		...CATEGORY_ORDER.filter((c) => rows.some((r) => r.category === c)).map((c) => ({
			value: c,
			label: CATEGORY_LABEL[c]
		}))
	]);
	const STATE_OPTIONS: ChoiceOption[] = PLUGIN_STATES.map((s) => ({
		value: s,
		label: STATE_LABEL[s]
	}));

	const MEDALLION: Record<PluginState, string> = {
		failed: 'bg-danger/15 text-danger',
		running: 'bg-success/15 text-success',
		'not-enabled': 'bg-surface-2 text-muted',
		'not-started': 'bg-surface-2 text-muted',
		'not-built': 'bg-surface-2 text-faint'
	};

	let query = $state('');
	let category = $state('');
	let states = $state<string[]>([]);

	const filtered = $derived(filterRows(rows, { query, category, states }));
	const grouped = $derived(groupRows(filtered));

	// The failure count is the one number worth acting on, so it is a filter
	// rather than a sentence: a reader who sees it wants the rows, not the total.
	function showFailedOnly() {
		query = '';
		category = '';
		states = ['failed'];
	}
</script>

{#snippet manageLicense()}
	<Button variant="secondary" size="sm" href="/admin/settings/license">
		<KeyRound size={ICON.sm} />
		Manage license
	</Button>
{/snippet}

<PageShell
	title="Plugins"
	description={summary}
	width="wide"
	actions={licensePage ? manageLicense : undefined}
>

	{#if data.gate.state !== 'ok'}
		<!-- Every row comes from the status report, so no plugin is listed
		     until the engine answers. -->
		<GateNotice level={2} gate={data.gate} title="the plugin status" absent="Plugin status needs a newer version of the engine." />
	{/if}

	{#if failed > 0}
		<Alert tone="danger" title={failed === 1 ? 'One plugin failed to start' : `${failed} plugins failed to start`}>
			{#snippet children()}
				Each one is in this build and enabled, but did not start. Its routes return 404 until it
				starts.
				<Button variant="secondary" size="sm" onclick={showFailedOnly}>Show them</Button>
			{/snippet}
		</Alert>
	{/if}

	{#if rows.length === 0}
		{#if data.gate.state === 'ok'}
			<EmptyState
				level={2}
				title="No plugins in this build"
				description="This engine was built without plugins, so only the built-in pages are available."
			>
				{#snippet iconSnippet()}<Puzzle size={ICON.lg} />{/snippet}
			</EmptyState>
		{/if}
	{:else}
		<!-- One row from the leading edge that wraps where it must. The list
		     toolbar holds its filters at the trailing edge, so once the five
		     states wrapped they started mid-page under nothing. -->
		<Toolbar label="Filter the plugins">
			<div class="w-full min-w-0 md:w-80">
				<label for="plugin-search" class="sr-only">Search plugins</label>
				<SearchInput id="plugin-search" placeholder="Search plugins" bind:value={query} />
			</div>
			<label for="plugin-category" class="sr-only">Category</label>
			<Select
				id="plugin-category"
				options={categoryOptions}
				value={category}
				onvaluechange={(v) => (category = v)}
				searchable
				class="w-44"
			/>
			<CheckboxGroup
				label="State"
				labelHidden
				orientation="horizontal"
				options={STATE_OPTIONS}
				bind:value={states}
			/>
		</Toolbar>

		{#if filtered.length === 0}
			<EmptyState
				level={2}
				title="No plugins match these filters"
				description="Widen the search, choose a different category, or clear the state filter."
			>
				{#snippet iconSnippet()}<Filter size={ICON.lg} />{/snippet}
			</EmptyState>
		{:else}
			{#each grouped as [group, plugins] (group)}
				<section class="flex flex-col gap-4">
					<SectionHeading>{CATEGORY_LABEL[group]}</SectionHeading>
					<Card pad="none">
						<ul>
							{#each plugins as plugin (plugin.name)}
								{@render row(plugin)}
							{/each}
						</ul>
					</Card>
				</section>
			{/each}
		{/if}
	{/if}
</PageShell>

{#snippet row(plugin: PluginRow)}
	<li
		class="border-b border-line last:border-0"
		data-testid="plugin-row"
		data-plugin={plugin.name}
		data-state={plugin.state}
	>
		<a
			href="/admin/plugins/{encodeURIComponent(plugin.name)}"
			class="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-2"
		>
			<span
				class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full {MEDALLION[plugin.state]}"
			>
				{#if plugin.state === 'failed'}
					<OctagonAlert size={ICON.sm} />
				{:else if plugin.state === 'running'}
					<Check size={ICON.sm} />
				{:else if plugin.state === 'not-enabled'}
					<Lock size={ICON.sm} />
				{:else if plugin.state === 'not-started'}
					<PowerOff size={ICON.sm} />
				{:else}
					<PackageX size={ICON.sm} />
				{/if}
			</span>

			<div class="min-w-0 flex-1">
				<div class="flex flex-wrap items-center gap-2">
					<span class="text-sm font-medium text-fg">{plugin.label}</span>
					{#if plugin.beta}
						<Badge tone="violet" size="sm">Beta</Badge>
					{/if}
				</div>
				{#if plugin.description}
					<!-- Two lines, not one: cut to one line, a phone showed a few words of
					     every description. -->
					<p class="mt-0.5 line-clamp-2 text-xs text-muted">{plugin.description}</p>
				{/if}
				{#if plugin.reason}
					<p class="mt-0.5 truncate text-xs {plugin.state === 'failed' ? 'text-danger' : 'text-faint'}">
						{plugin.reason}
					</p>
				{/if}
			</div>

			<div class="flex shrink-0 items-center gap-2">
				<Badge tone={STATE_TONE[plugin.state]}>{STATE_LABEL[plugin.state]}</Badge>
			</div>
		</a>
		{#if plugin.upgradeUrl}
			<div class="px-4 pb-3 ps-14 coarse:pb-3.5">
				<a
					href={plugin.upgradeUrl}
					target={isExternalHref(plugin.upgradeUrl) ? '_blank' : undefined}
					rel={isExternalHref(plugin.upgradeUrl) ? 'noopener noreferrer' : undefined}
					class="relative hit-area inline-flex items-center gap-1 text-xs text-brand transition-colors hover:text-brand-light"
				>
					{licenseLinkWords(plugin.upgradeUrl)}
					{#if isExternalHref(plugin.upgradeUrl)}
						<ExternalLink size={ICON.xs} />
						<span class="sr-only">, opens in a new tab</span>
					{/if}
				</a>
			</div>
		{/if}
	</li>
{/snippet}
