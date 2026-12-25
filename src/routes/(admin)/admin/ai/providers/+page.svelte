<script lang="ts">
	import { Badge, Button, Drawer, EmptyState, PageShell, Pagination, SegmentedControl, Stat, Table } from '@lyeve-labs/ui-kit';
	import FormErrors from '#lib/components/FormErrors.svelte';
	import { enhance } from '#lib/enhance.ts';
	import { page } from '$app/state';
	import { submitter } from '#lib/forms.svelte.ts';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Plus from '@lucide/svelte/icons/plus';
	import Server from '@lucide/svelte/icons/server';
	import type { ActionData, PageData } from './$types';
	import AiSection from '#lib/components/ai/AiSection.svelte';
	import ProviderForm from '#lib/components/ai/ProviderForm.svelte';
	import RefusalNotice from '#lib/components/RefusalNotice.svelte';
	import {
		DASHBOARD_PERIODS,
		DEFAULT_DASHBOARD_DAYS,
		dashboardPeriodLabel,
		effectiveGate,
		PROVIDERS_CAP,
		providerKindLabel,
	} from '#lib/api/ai.ts';
	import { formRefusal, type Refusal } from '#lib/api/refusal.ts';
	import { formatCount, formatUsd } from '#lib/format.ts';
	import { pageHref, pageNumber } from '#lib/api/list.ts';
	import { ICON } from '#lib/icon.ts';
	import { unsavedEdits } from '#lib/unsaved.svelte.ts';

	const drawerEdits = unsavedEdits();

	let { data, form }: { data: PageData; form: ActionData } = $props();

	let open = $state(false);
	const canWrite = $derived(data.isSuperAdmin && effectiveGate(data.gate, data.aiLayoutGate).state === 'ok');

	const create = submitter(() => (open = false));

	// Under a ceiling the list states, disabled providers count too, so the
	// page says so before a create would be refused. The total is the
	// engine's count, and an unknown total says nothing.
	const ceiling = $derived<Refusal | null>(
		data.ceiling.limit > 0 && data.total !== null && data.total >= data.ceiling.limit
			? { kind: 'cap', cap: PROVIDERS_CAP, limit: data.ceiling.limit, current: data.total, upgradeUrl: data.ceiling.upgradeUrl }
			: null,
	);
	const refused = $derived(formRefusal(form));

	// The period is the address, so a reload or a shared link shows the same
	// sums, and the links work before the page hydrates. An engine that sends
	// no period sums all time, and a choice there would change nothing. A
	// period link keeps the page of providers, which the period does not change.
	function periodHref(days: number): string {
		const next = new URL(page.url.href);
		next.searchParams.set('days', String(days));
		return `${next.pathname}${next.search}`;
	}
	const periods = $derived(DASHBOARD_PERIODS.map((d) => ({ value: String(d), label: `${d} days`, href: periodHref(d) })));
	const periodShown = $derived(Boolean(data.dashboard?.from && data.dashboard?.to));
	const pageParams = $derived<Record<string, string>>(data.days === DEFAULT_DASHBOARD_DAYS ? {} : { days: String(data.days) });
</script>

{#snippet headerActions()}
	<Button variant="primary" size="sm" onclick={() => (open = true)} disabled={ceiling !== null}>
		<Plus size={ICON.sm} aria-hidden="true" /> New provider
	</Button>
{/snippet}

<PageShell title="AI providers" description="Set up the models this tenant can call and the keys used to call them." width="wide" actions={canWrite ? headerActions : undefined}>
	{#snippet badge()}
		<Badge tone="violet" size="sm">Beta</Badge>
	{/snippet}

	<AiSection level={2} tab="providers" gate={data.gate} layoutGate={data.aiLayoutGate} noun="providers">
		{#if ceiling && canWrite}
			<RefusalNotice refusal={ceiling} />
		{/if}

		{#if data.dashboard}
			<div class="flex flex-wrap items-center justify-between gap-2">
				<p class="text-sm text-muted">{dashboardPeriodLabel(data.dashboard)}</p>
				{#if periodShown}
					<SegmentedControl label="Period" labelHidden size="sm" value={String(data.days)} options={periods} />
				{/if}
			</div>
			<div class="grid grid-cols-2 gap-4 md:grid-cols-4">
				<Stat size="sm" label="Providers" value="{formatCount(data.dashboard.enabled_providers)}/{formatCount(data.dashboard.total_providers)}" sub="enabled" />
				<Stat size="sm" label="Calls" value={formatCount(data.dashboard.total_calls)} />
				<Stat size="sm" label="Average latency" value="{Math.round(data.dashboard.avg_latency_ms)} ms" />
				<Stat size="sm" label="Cost" value={formatUsd(data.dashboard.total_cost)} />
			</div>
		{/if}

		{#if data.providers.length === 0}
			<EmptyState
				level={2}
				title="No providers yet"
				description={data.isSuperAdmin
					? 'No AI request is sent until you add a provider. Use your own key or point at a server on your network.'
					: 'No AI request is sent until a super admin adds a provider.'}
			>
				{#snippet iconSnippet()}
					<Server size={ICON.lg} />
				{/snippet}
				{#snippet action()}
					{#if data.isSuperAdmin}
						<Button variant="secondary" onclick={() => (open = true)}>
							<Plus size={ICON.sm} aria-hidden="true" /> New provider
						</Button>
					{/if}
				{/snippet}
			</EmptyState>
		{:else}
			<Table actions label="Providers">
				<thead>
					<tr>
						<th scope="col">Name</th>
						<th scope="col">Kind</th>
						<th scope="col">Priority</th>
						<th scope="col">Modalities</th>
						<th scope="col">Key</th>
						<th scope="col">Status</th>
						<th scope="col" class="text-right">Actions</th>
					</tr>
				</thead>
				<tbody>
					{#each data.providers as p (p.id)}
						<tr>
							<td data-cell="nowrap" class="font-medium">
								{p.name}
								{#if p.base_url}<span class="block text-xs text-faint">{p.base_url}</span>{/if}
							</td>
							<td><Badge tone="violet">{providerKindLabel(p.kind)}</Badge></td>
							<td data-cell="nowrap" class="text-muted">{p.priority}</td>
							<td data-cell="nowrap">
								<span class="flex flex-wrap gap-1">
									{#each p.modalities as m (m)}
										<Badge tone="neutral" size="sm">{m}</Badge>
									{/each}
									{#if p.modalities.length === 0}<span class="text-xs text-faint">none</span>{/if}
								</span>
							</td>
							<td data-cell="nowrap">
								{#if p.needs_key}
									<Badge tone="warn" dot>Needs key</Badge>
								{:else if p.has_key}
									<Badge tone="success" dot>Stored</Badge>
								{:else}
									<span class="text-xs text-faint">none</span>
								{/if}
							</td>
							<td>
								{#if p.enabled}
									<Badge tone="success" dot>Enabled</Badge>
								{:else}
									<Badge tone="neutral" dot>Disabled</Badge>
								{/if}
							</td>
							<td class="text-right">
								<Button href="/admin/ai/providers/{p.id}" variant="ghost" size="sm">
									{data.isSuperAdmin ? 'Manage' : 'View'} <ChevronRight size={ICON.sm} aria-hidden="true" />
								</Button>
							</td>
						</tr>
					{/each}
				</tbody>
			</Table>
			<Pagination
				page={pageNumber(data.offset, data.limit)}
				perPage={data.limit}
				count={data.providers.length}
				total={data.total ?? undefined}
				hasNext={data.hasMore}
				noun="providers"
				href={pageHref('/admin/ai/providers', data.limit, pageParams)}
			/>
		{/if}
	</AiSection>
</PageShell>

<!-- A provider is created here and edited on its own page. The page holds
     what a drawer cannot: the model list asked of the provider and the
     capability check for one model, both answered by the provider itself,
     beside the configuration they help fill in. -->
{#if data.isSuperAdmin}
	<Drawer dirty={drawerEdits.dirty} bind:open title="New provider" description="A key is encrypted at rest and never shown again." onclose={() => (open = false)}>
		<form {@attach drawerEdits.form} id="provider-create" method="POST" action="?/create" use:enhance={create.enhance} class="flex flex-col gap-4">
			<FormErrors message={form?.error} {refused} />
			<ProviderForm id="new" superAdmin={data.isSuperAdmin} />
		</form>
		{#snippet footer()}
			<Button variant="secondary" onclick={() => (open = false)}>Cancel</Button>
			<Button variant="primary" type="submit" form="provider-create" loading={create.pending}>Create</Button>
		{/snippet}
	</Drawer>
{/if}
