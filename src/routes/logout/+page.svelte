<script lang="ts">
	import { Alert, Button } from '@lyeve-labs/ui-kit';
	import AuthShell from '#lib/components/AuthShell.svelte';
	import PageTitle from '#lib/components/PageTitle.svelte';
	import type { ActionData } from './$types';

	let { form }: { form: ActionData } = $props();
</script>

<!-- Reached only when signing out failed, or by typing the address. A real
     post, so the retry works on a page that never hydrated. -->
<PageTitle title="Sign out" />
<AuthShell title="Sign out">
	<form method="POST" class="space-y-5">
		{#if form?.error}
			<Alert tone="danger">{form.error}</Alert>
		{/if}
		<Button type="submit" class="w-full">{form?.error ? 'Try again' : 'Sign out'}</Button>
	</form>
</AuthShell>
