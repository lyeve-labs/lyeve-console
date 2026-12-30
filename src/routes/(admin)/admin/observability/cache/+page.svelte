<script lang="ts">
	import { Alert, Badge, Button, EmptyState, PageShell, SectionHeading, Stat, Table, toast } from '@lyeve-labs/ui-kit';
	import CacheTabs from '#lib/components/CacheTabs.svelte';
	import GateNotice from '#lib/components/GateNotice.svelte';
	import FormErrors from '#lib/components/FormErrors.svelte';
	import { formRefusal } from '#lib/api/refusal.ts';
	import { enhance } from '#lib/enhance.ts';
	import type { SubmitFunction } from '$app/forms';
	import Database from '@lucide/svelte/icons/database';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import {
		CIRCUIT_LABELS,
		inactiveReason,
		circuitState,
		circuitTone,
		fullness,
		hitRate,
		serves,
		trippedProviders,
		underPressure,
		type CacheProvider,
	} from '#lib/api/cache.ts';
	import { NO_VALUE, plural } from '#lib/format.ts';
	import type { ActionData, PageData } from './$types';
	import { ICON } from '#lib/icon.ts';
	import { RAISE_PINNED_CELL } from '#lib/pinned-cell.ts';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const formError = $derived((form as { error?: string } | null)?.error ?? '');
	const rate = $derived(hitRate(data.stats));
	const full = $derived(fullness(data.stats));
	const tripped = $derived(trippedProviders(data.providers));
	const resettable = $derived(data.superAdmin && data.providers.some((p) => circuitState(p) === 'open'));
	const refusal = $derived(formRefusal(form));

	function reset(p: CacheProvider): SubmitFunction {
		return () =>
			async ({ result, update }) => {
				await update();
				if (result.type === 'success') toast.success(`Circuit reset for ${p.name}.`);
			};
	}
</script>

<PageShell
	title="Cache"
	description="See how the cache is doing and the state of each provider."
	width="wide"
	back={{ href: '/admin/observability', label: 'Observability' }}
>
	<CacheTabs active="overview" />

	{#if data.gate.state !== 'ok'}
		<GateNotice
			level={2}
			gate={data.gate}
			title="Cache"
			absent="The cache is not included in this build."
		/>
	{:else}
		<FormErrors message={formError} refused={refusal} />

		{#if tripped.length > 0}
			<!-- The stats do not show it: with another provider running, the
			     hit rate stays plausible. With none, nothing is cached. -->
			<Alert tone="danger">
				{tripped.length}
				{plural(tripped.length, 'provider is switched off by its circuit breaker', 'providers are switched off by their circuit breakers')}.
				{#if data.providers.some(serves)}
					The cache is running on another provider.
				{:else if tripped.length === data.providers.length}
					No other provider is running, so nothing is cached until one recovers.
				{/if}
			</Alert>
		{/if}

		{#if data.stats}
			<div class="grid grid-cols-2 gap-4 sm:grid-cols-4">
				<Stat
					size="sm"
					label="Hit rate"
					value={rate === null ? NO_VALUE : `${rate}%`}
					sub={rate === null ? 'No requests yet' : undefined}
				/>
				<Stat size="sm" label="Entries" value={data.stats.entries} />
				<Stat
					size="sm"
					label="Evicted"
					value={data.stats.evictions}
					tone={underPressure(data.stats) ? 'warn' : 'neutral'}
				/>
				<Stat size="sm" label="Misses" value={data.stats.misses} />
			</div>

			{#if underPressure(data.stats)}
				<!-- Evictions mean entries left before their TTL because the
				     store was full. A capacity problem dressed as a working
				     cache: the hit rate falls and nothing errors. -->
				<Alert tone="warn">
					{data.stats.evictions}
					{plural(data.stats.evictions, 'entry was', 'entries were')} removed before they expired
					because the store is full.
					{#if full !== null}
						The store is at {Math.round(full * 100)}% of its limit.
					{/if}
				</Alert>
			{/if}
		{/if}

		<section class="flex flex-col gap-4">
			<SectionHeading level={2}>Providers</SectionHeading>
			{#if data.providersRead && data.providersLicensed !== null}
				<p class="text-sm text-muted" data-testid="provider-tier">
					{#if data.providersLicensed}
						Every configured provider runs, in priority order, with failover. Redis, Valkey and KeyDB
						providers can also have a circuit breaker, which is off by default.
					{:else}
						Your license allows one provider: the highest-priority one that starts. Other configured
						providers are listed below as left out.
					{/if}
				</p>
			{/if}
			{#if !data.providersRead}
				{#if data.providersGate}
					<GateNotice gate={data.providersGate} title="the providers" absent="The provider list needs a newer version of the cache plugin." />
				{:else}
					<Alert tone="danger">
						Could not load providers. Reload the page to try again.
					</Alert>
				{/if}
			{:else if data.providers.length === 0}
				<EmptyState
					title="No providers configured"
					description="Nothing can be cached until a provider is configured."
				>
					{#snippet iconSnippet()}
						<Database size={ICON.lg} />
					{/snippet}
				</EmptyState>
			{:else}
				<Table actions={resettable} label="Providers" class={RAISE_PINNED_CELL}>
					<thead>
						<tr>
							<th scope="col">Provider</th>
							<th scope="col">Circuit</th>
							<th scope="col">Priority</th>
							{#if resettable}
								<th scope="col"><span class="sr-only">Actions</span></th>
							{/if}
						</tr>
					</thead>
					<tbody>
						{#each data.providers as p (p.name)}
							<tr>
								<td data-cell="nowrap">
									<span class="font-medium text-fg">{p.name}</span>
									<div class="text-xs text-faint">{p.kind}</div>
								</td>
								<td data-cell="nowrap">
									<Badge tone={circuitTone(circuitState(p))} dot>
										{CIRCUIT_LABELS[circuitState(p)]}
									</Badge>
								</td>
								<td data-cell="nowrap" class="font-mono text-xs">{p.priority}</td>
								{#if resettable}
									<td>
										<div class="flex justify-end">
											{#if data.superAdmin && circuitState(p) === 'open'}
												<form method="POST" action="?/resetCircuit" use:enhance={reset(p)}>
													<input type="hidden" name="name" value={p.name} />
													<Button
														variant="ghost"
														size="sm"
														type="submit"
														aria-label="Reset the circuit for {p.name}"
														title="Try this provider again"
													>
														<RotateCcw size={ICON.sm} />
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
			{#if data.inactive.length > 0}
				<Table label="Configured providers that are not running">
					<thead>
						<tr>
							<th scope="col">Not running</th>
							<th scope="col">Priority</th>
							<th scope="col">Why</th>
						</tr>
					</thead>
					<tbody>
						{#each data.inactive as p (p.name)}
							<tr>
								<td data-cell="nowrap">
									<span class="font-medium text-fg">{p.name}</span>
									<div class="text-xs text-faint">{p.kind}</div>
								</td>
								<td data-cell="nowrap" class="font-mono text-xs">{p.priority}</td>
								<td class="text-xs text-muted">{inactiveReason(p.reason)}</td>
							</tr>
						{/each}
					</tbody>
				</Table>
			{/if}
		</section>
	{/if}
</PageShell>
