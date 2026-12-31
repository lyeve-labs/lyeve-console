<script lang="ts">
	import { Alert, Button, EmptyState, PageShell, Table, Pagination } from '@lyeve-labs/ui-kit';
	import CacheTabs from '#lib/components/CacheTabs.svelte';
	import GateNotice from '#lib/components/GateNotice.svelte';
	import FormErrors from '#lib/components/FormErrors.svelte';
	import { formRefusal } from '#lib/api/refusal.ts';
	import { enhance } from '#lib/enhance.ts';
	import { confirmed } from '#lib/forms.svelte.ts';
	import type { SubmitFunction } from '$app/forms';
	import Database from '@lucide/svelte/icons/database';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import { formatBytes, formatDateTime } from '#lib/format.ts';
	import type { ActionData, PageData } from './$types';
	import { pageHref, pageNumber } from '#lib/api/list.ts';
	import { ICON } from '#lib/icon.ts';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const formError = $derived((form as { error?: string } | null)?.error ?? '');
	const refusal = $derived(formRefusal(form));

	const RECOMPUTED =
		'Each flushed key is computed again on its next request, which adds that load to the database immediately.';

	/**
	 * Every flushed key is recomputed on its next request, so this is a
	 * deliberate load against the database rather than a tidy-up. The plugin
	 * flushes only the request's tenant when the request names one, so the
	 * confirm says which of the two this flush is.
	 */
	function flushAll(): SubmitFunction {
		if (data.flushScoped) {
			return confirmed(
				"Flush this tenant's cached responses?",
				`Other tenants' entries and keys outside the response cache are kept. ${RECOMPUTED}`,
				{ confirmLabel: 'Flush', success: 'Cache flushed for this tenant.' },
			);
		}
		return confirmed(
			'Flush the cache?',
			`Your session is not scoped to a tenant. On an engine with many tenants, this removes every key of every tenant. On an engine with one tenant, it removes that tenant's cached responses. ${RECOMPUTED}`,
			{ confirmLabel: 'Flush', success: 'Cache flushed.' },
		);
	}

	function flushTag(tag: string): SubmitFunction {
		return confirmed(
			`Flush everything tagged ${tag}?`,
			`Every cached response with this tag is removed. The tag belongs to one tenant, so other tenants' responses are kept. ${RECOMPUTED}`,
			{ confirmLabel: 'Flush', success: `Responses tagged ${tag} flushed.` },
		);
	}
</script>

<PageShell
	title="Cache"
	documentTitle="Stored - Cache"
	description="See what the cache holds and flush it."
	width="wide"
	back={{ href: '/admin/observability', label: 'Observability' }}
>
	<CacheTabs active="stored" stored={data.total ?? undefined} />

	{#if data.gate.state !== 'ok'}
		<GateNotice
			level={2}
			gate={data.gate}
			title="Cache"
			absent="The cache is not included in this build."
		/>
	{:else}
		<FormErrors message={formError} refused={refusal} />

		<section class="flex flex-col gap-4">
			<div class="flex flex-wrap items-center gap-2">
				<form method="POST" action="?/flush" use:enhance={flushAll()}>
					<Button variant="secondary" size="sm" type="submit">
						<Trash2 size={ICON.sm} />
						{data.flushScoped ? "Flush this tenant's responses" : 'Flush the cache'}
					</Button>
				</form>
				{#each data.tags as tag (tag)}
					<form method="POST" action="?/flush" use:enhance={flushTag(tag)}>
						<input type="hidden" name="tag" value={tag} />
						<Button variant="ghost" size="sm" type="submit">Flush {tag}</Button>
					</form>
				{/each}
			</div>
			{#if data.tagsGate}
				<GateNotice
					level={2}
					gate={data.tagsGate}
					title="the cache tags"
					absent="Flushing one tag needs a newer version of the cache plugin."
				/>
			{/if}

			{#if !data.superAdmin}
				<p class="text-sm text-muted">
					Only super admins can see stored keys, because the store has every tenant's keys.
				</p>
			{:else if data.entriesGate}
				<GateNotice
					level={2}
					gate={data.entriesGate}
					title="the stored entries"
					absent="Stored entries need a newer version of the cache plugin."
				/>
			{:else if data.unlisted}
				<Alert tone="brand">
					This cache provider cannot list its entries. The counters on the Overview tab still
					include them.
				</Alert>
			{:else if data.entries.length === 0}
				<EmptyState level={2}
					title="No cached entries yet"
					description="Entries appear here after the first cached request."
				>
					{#snippet iconSnippet()}
						<Database size={ICON.lg} />
					{/snippet}
				</EmptyState>
			{:else}
				{#if data.flushScoped}
					<p class="text-xs text-faint">Only this tenant's keys are listed. The counters on the Overview tab include every tenant.</p>
				{/if}
				<Table label="Stored">
					<thead>
						<tr>
							<th scope="col">Key</th>
							<th scope="col">Size</th>
							<th scope="col">Tags</th>
							<th scope="col">Expires</th>
						</tr>
					</thead>
					<tbody>
						{#each data.entries as e (e.key)}
							<tr>
								<td class="max-w-md truncate font-mono text-xs" title={e.key}>{e.key}</td>
								<td data-cell="nowrap" class="font-mono text-xs">{formatBytes(e.size, 'GB')}</td>
								<td data-cell="nowrap" class="text-xs text-faint">
									{(e.tags ?? []).join(', ') || '-'}
								</td>
								<td data-cell="nowrap" class="text-xs text-faint">
									{formatDateTime(e.expires_at)}
								</td>
							</tr>
						{/each}
					</tbody>
				</Table>
				<Pagination
					page={pageNumber(data.offset, data.limit)}
					perPage={data.limit}
					count={data.entries.length}
					total={data.total ?? undefined}
					hasNext={data.hasMore}
					noun="entries"
					href={pageHref('/admin/observability/cache/stored', data.limit)}
				/>
			{/if}
		</section>
	{/if}
</PageShell>
