<script lang="ts">
	import { useShell } from '#lib/shell.svelte.ts';
	import { focusMode } from './focus.svelte.ts';

	let { refit }: { refit: () => void } = $props();
	const shell = useShell();
	const focus = focusMode(() => refit());
</script>

<button type="button" onclick={() => (focus.on = !focus.on)}>Focus</button>
<!-- Stands in for the frame the shell draws from the ask. -->
<div data-testid="frame">{shell?.focus ? 'away' : 'shown'}</div>
