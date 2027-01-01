<script lang="ts">
	import { Alert } from '@lyeve-labs/ui-kit';
	import Info from '@lucide/svelte/icons/info';

	let { later = false }: { later?: boolean } = $props();
</script>

<Info />
<Alert title="There as the page loads">It was drawn before the page ran.</Alert>
{#if later}
	<Alert title="Opened by the reader">It was not there before.</Alert>
{/if}
