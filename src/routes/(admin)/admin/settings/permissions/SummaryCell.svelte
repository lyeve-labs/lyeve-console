<script lang="ts">
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import Contrast from '@lucide/svelte/icons/contrast';
	import Minus from '@lucide/svelte/icons/minus';
	import ShieldCheck from '@lucide/svelte/icons/shield-check';
	import { ICON } from '#lib/icon.ts';
	import { EXEMPT_ROLE, type Action, type RuleMatrix, type TriState } from './rules.svelte';

	/**
	 * A collapsed role's grant of one action, as an icon and a word: None,
	 * Some or All. The word carries the state, so it never depends on color,
	 * and the sentence beside it says the whole of it to a screen reader.
	 */
	let { rules, role, action }: { rules: RuleMatrix; role: string; action: Action } = $props();

	const WORD: Record<TriState, string> = { none: 'None', some: 'Some', all: 'All' };
</script>

{#if role === EXEMPT_ROLE}
	<ShieldCheck size={ICON.sm} class="inline-block align-middle text-violet" aria-hidden="true" data-mark="exempt" />
	<span class="sr-only">
		{role} is always allowed {action} on every content type. The role is exempt from these rules.
	</span>
{:else}
	{@const state = rules.summaryState(role, action)}
	<span
		class="inline-flex items-center gap-1 text-xs {state === 'none' ? 'text-muted' : 'text-fg'}"
		aria-hidden="true"
		data-summary={state}
	>
		{#if state === 'all'}
			<CircleCheck size={ICON.xs} class="shrink-0 text-brand" />
		{:else if state === 'some'}
			<Contrast size={ICON.xs} class="shrink-0 text-brand" />
		{:else}
			<Minus size={ICON.xs} class="shrink-0" />
		{/if}
		{WORD[state]}
	</span>
	<span class="sr-only">{rules.summaryText(role, action)}</span>
{/if}
