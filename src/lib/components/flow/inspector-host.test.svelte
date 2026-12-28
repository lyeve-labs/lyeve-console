<script lang="ts">
	import { untrack, type ComponentProps } from 'svelte';
	import FlowInspector from './FlowInspector.svelte';
	import type { FlowDefinition, Selection } from '#lib/flow/types.ts';

	type Rest = Omit<ComponentProps<typeof FlowInspector>, 'definition' | 'selected' | 'onchange' | 'onselect'>;
	let { flow, first = null, ...rest }: { flow: FlowDefinition; first?: Selection } & Rest = $props();

	// Stands in for the page, which owns both and takes what the inspector writes.
	let definition = $state.raw(untrack(() => flow));
	let selected = $state.raw(untrack(() => first));

	/** Moves the selection the way the canvas does, ahead of the next draw. */
	export function select(next: Selection) {
		selected = next;
	}
	export function replace(next: FlowDefinition) {
		definition = next;
	}
	export function held() {
		return { definition, selected };
	}
</script>

<FlowInspector {...rest} {definition} {selected} onchange={(next) => (definition = next)} onselect={(next) => (selected = next)} />
