<script lang="ts">
	import { Badge, Button, Drawer, EmptyState, Table, motion } from '@lyeve-labs/ui-kit';
	import type { WebhookDelivery } from '@lyeve-labs/client';
	import { untrack } from 'svelte';
	import { enhance } from '#lib/enhance.ts';
	import { tracked } from '#lib/forms.svelte.ts';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import CheckCircle from '@lucide/svelte/icons/check-circle';
	import XCircle from '@lucide/svelte/icons/x-circle';
	import History from '@lucide/svelte/icons/history';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import FormErrors from '#lib/components/FormErrors.svelte';
	import GateNotice from '#lib/components/GateNotice.svelte';
	import type { Section } from '#lib/api/gate.ts';
	import { formRefusal, refusalText, type Refusal } from '#lib/api/refusal.ts';
	import { formatDateTime } from '#lib/format.ts';
	import { ICON } from '#lib/icon.ts';
	import { eventTone } from '#lib/tones.ts';
	import { RAISE_PINNED_CELL } from '#lib/pinned-cell.ts';

	interface Props {
		/** The page's one action result, which carries each retry. */
		form: Record<string, unknown> | null | undefined;
		/** The history of the webhook the address names, as the load read it. */
		deliveries: { id: string; limit: number; read: Section<WebhookDelivery[]> } | null;
		/** That webhook's name, for the title. */
		name: string;
		/** The license refusal a paid write met, which holds the retry. */
		held?: Refusal | null;
	}

	let { form, deliveries, name, held = null }: Props = $props();

	// A failed retry shows here, beside the row that asked, not behind the panel.
	const failure = $derived(form?.action === 'retry-delivery' ? (form as { error?: string }) : null);

	// Closing takes the webhook out of the address, or the next load would
	// open its history again.
	function close() {
		const next = new URL(page.url.href);
		next.searchParams.delete('deliveries');
		void goto(`${next.pathname}${next.search}`, { reset: false });
	}

	let retryResults = $state<Record<string, { success: boolean; message: string }>>({});

	// The map is read untracked: an effect that tracks the map it rewrites
	// reruns on its own write until Svelte stops it.
	$effect(() => {
		if (form && 'retryResult' in form && form.retryResult) {
			const r = form.retryResult as { delivery_id: string; success: boolean; message: string };
			retryResults = { ...untrack(() => retryResults), [r.delivery_id]: { success: r.success, message: r.message } };
		}
	});
</script>

{#if deliveries}
	{@const items = deliveries.read.ok ? deliveries.read.value : []}
	{@const retryable = items.some((d) => !d.success || retryResults[d.id] !== undefined)}
	<Drawer open title="Delivery history for {name}" size="xl" onclose={close}>
	{#snippet children()}
			<FormErrors message={failure?.error || undefined} refused={formRefusal(failure)} />
			{#if held}
				<p class="mb-2 text-xs text-muted" data-testid="retry-held">{refusalText(held)}</p>
			{/if}
			{#if !deliveries.read.ok}
				<GateNotice gate={deliveries.read.gate} title="Delivery history" absent="This webhook no longer exists." />
			{:else if items.length === 0}
				<EmptyState
					title="No deliveries yet"
					description="Every attempt this webhook makes is listed here."
				>
					{#snippet iconSnippet()}<History size={ICON.lg} />{/snippet}
				</EmptyState>
			{:else}
				<!-- The plugin answers the newest attempts up to the limit asked and
				     offers no offset, so a full page says the older ones are not listed. -->
				{#if items.length >= deliveries.limit}
					<p class="mb-2 text-xs text-muted">Showing the newest {deliveries.limit} attempts. Older attempts are stored but not shown here.</p>
				{/if}
				<Table actions={retryable} label="Delivery history" class={RAISE_PINNED_CELL}>
					<thead>
						<tr>
							<th scope="col">Time</th>
							<th scope="col">Event</th>
							<th scope="col">Content type</th>
							<th scope="col">Status</th>
							<th scope="col">Duration</th>
							<th scope="col">Result</th>
							{#if retryable}
								<th scope="col">Retry</th>
							{/if}
						</tr>
					</thead>
					<tbody>
						{#each items as d (d.id)}
							{@const [day, ...clock] = formatDateTime(d.attempted_at).split(' ')}
							<tr>
								<!-- The time breaks only between the day and the clock, so the column
								     never holds the table wider than the drawer. -->
								<td class="font-mono text-xs text-muted">
									<span class="whitespace-nowrap">{day}</span>
									<span class="whitespace-nowrap">{clock.join(' ')}</span>
								</td>
								<td><Badge tone={eventTone(d.event_type)}>{d.event_type}</Badge></td>
								<td data-cell="nowrap">{d.schema_name}</td>
								<td data-cell="nowrap" class="font-mono text-xs">
									{#if d.status_code != null}
										<span class={d.success ? 'text-success' : 'text-danger'}>{d.status_code}</span>
									{:else}
										<span class="text-faint">No response</span>
									{/if}
								</td>
								<td data-cell="nowrap" class="text-xs text-muted">
									{d.duration_ms != null ? `${d.duration_ms}ms` : 'Not recorded'}
								</td>
								<td>
									{#if d.success}
										<span class="flex items-center gap-1 text-xs text-success">
											<CheckCircle size={ICON.xs} /> OK
										</span>
									{:else if d.error}
										<!-- The cell breaks the error anywhere. break-words here held a
										     whole address on one line and widened the table. -->
										<span class="flex items-start gap-1 text-xs text-danger">
											<XCircle size={ICON.xs} class="mt-0.5 shrink-0" />
											<span class="min-w-0">{d.error}</span>
										</span>
									{:else}
										<span class="flex items-center gap-1 text-xs text-danger">
											<XCircle size={ICON.xs} /> Failed
										</span>
									{/if}
								</td>
								{#if retryable}
									<td>
										{#if !d.success}
											{@const retry = tracked(() => {})}
											<form method="POST" action="?/retry-delivery" use:enhance={retry.enhance}>
												<input type="hidden" name="id" value={deliveries.id} />
												<input type="hidden" name="delivery_id" value={d.id} />
												<Button
													variant="ghost"
													size="sm"
													type="submit"
													disabled={held !== null}
													loading={retry.pending}
													title="Retry this delivery"
													aria-label="Retry the delivery attempted at {formatDateTime(
														d.attempted_at
													)}"
												>
													<RotateCcw size={ICON.sm} />
												</Button>
											</form>
										{/if}
										<!-- The plugin answers a retry under the failed delivery's own id,
										     so the result shows under that row's button, which stays for
										     another try. -->
										{#if retryResults[d.id]}
											{@const rr = retryResults[d.id]}
											<div class="grid" transition:motion.collapse>
												<div class="min-h-0">
													<span class="text-xs break-words {rr.success ? 'text-success' : 'text-danger'}">
														{rr.message}
													</span>
												</div>
											</div>
										{/if}
									</td>
								{/if}
							</tr>
						{/each}
					</tbody>
				</Table>
			{/if}
		{/snippet}
		{#snippet footer()}
			<Button variant="secondary" type="button" onclick={close}>
				Close
			</Button>
		{/snippet}
	</Drawer>
{/if}
