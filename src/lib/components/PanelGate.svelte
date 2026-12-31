<script lang="ts">
	/**
	 * What a panel beside a form shows in place of what it could not read.
	 *
	 * A read that may work a moment later gets a Try again button that reads
	 * the page's data again in place. The notice every page shares retries
	 * with a link, and following one asks to discard the text typed on the
	 * page.
	 */
	import { Alert, Button } from '@lyeve-labs/ui-kit';
	import { reloadIfServed } from '#lib/forms.svelte.ts';
	import { inSentence, type Gate } from '#lib/api/gate.ts';
	import { BUSY, OUTAGE, outageFor } from '#lib/outage.ts';
	import GateNotice from './GateNotice.svelte';

	let {
		gate,
		title,
		absent,
	}: {
		gate: Gate;
		/** What the panel shows, in the plural, such as "Translations". */
		title: string;
		/** What the panel says when the route is not there. */
		absent: string;
	} = $props();

	const retry = $derived.by(() => {
		if (gate.state === 'unavailable') return { tone: 'warn' as const, title: OUTAGE.title, body: outageFor(`${inSentence(title)} did not load`) };
		if (gate.state === 'busy') return { tone: 'warn' as const, title: BUSY.title, body: BUSY.body };
		if (gate.state === 'error') return { tone: 'danger' as const, title: undefined, body: gate.message };
		return null;
	});
	let retrying = $state(false);
	async function readAgain() {
		retrying = true;
		try {
			await reloadIfServed();
		} finally {
			retrying = false;
		}
	}
</script>

{#if retry}
	<Alert tone={retry.tone} title={retry.title}>
		<p>{retry.body}</p>
		<div class="mt-3">
			<Button variant="secondary" size="sm" type="button" loading={retrying} onclick={readAgain}>{OUTAGE.action}</Button>
		</div>
	</Alert>
{:else}
	<GateNotice {gate} {title} {absent} />
{/if}
