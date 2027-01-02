<script lang="ts">
	import Ban from '@lucide/svelte/icons/ban';
	import Minus from '@lucide/svelte/icons/minus';
	import ShieldCheck from '@lucide/svelte/icons/shield-check';
	import { ICON } from '#lib/icon.ts';
	import type { Mark } from './rules.svelte';

	/**
	 * The shape of one grant, shared by the matrix and its key.
	 *
	 * Each state has a shape of its own, so the matrix reads the same without
	 * color. A stored grant is a filled dot and an inherited one a ring,
	 * because the ring comes from the parent rule and holds only until this
	 * resource has a rule of its own. The default grant admin holds until a
	 * rule names it is a dashed ring. A denial is a dash and an exempt role a
	 * shield. An action a rule lists and the role cannot use is a circle with a
	 * slash, in the ink of a denial. Every mark is drawn in currentColor, never as a background, so
	 * a forced-colors theme repaints it in its own ink instead of erasing it.
	 */
	let { mark }: { mark: Mark } = $props();
</script>

{#if mark === 'exempt'}
	<ShieldCheck size={ICON.sm} class="inline-block shrink-0 align-middle text-violet" aria-hidden="true" data-mark="exempt" />
{:else if mark === 'none'}
	<Minus size={ICON.sm} class="inline-block shrink-0 align-middle text-muted" aria-hidden="true" data-mark="none" />
{:else if mark === 'no-effect'}
	<Ban size={ICON.sm} class="inline-block shrink-0 align-middle text-muted" aria-hidden="true" data-mark="no-effect" />
{:else}
	<svg width="14" height="14" viewBox="0 0 14 14" class="inline-block shrink-0 align-middle text-brand" aria-hidden="true" data-mark={mark}>
		{#if mark === 'stored'}
			<circle cx="7" cy="7" r="7" fill="currentColor" />
		{:else if mark === 'default'}
			<circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="3 2" />
		{:else}
			<circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" stroke-width="2" />
		{/if}
	</svg>
{/if}
