<script lang="ts">
	import { Button } from '@lyeve-labs/ui-kit';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import type { Permission } from '@lyeve-labs/client';
	import { ICON } from '#lib/icon.ts';
	import { EXEMPT_ROLE, schemaLabel } from './rules.svelte';

	/**
	 * Edit or add the rule on one row, and remove it when there is one. The
	 * page owns the drawer and the removal, so the buttons only call back.
	 */
	let {
		role,
		schema,
		perm,
		onedit,
		ondelete,
	}: {
		role: string;
		schema: string;
		perm: Permission | undefined;
		onedit: (role: string, schema: string) => void;
		ondelete: (perm: Permission) => void;
	} = $props();
</script>

<!-- min-w-max keeps the icons their size when a phone narrows the table,
     because the button's own grid gives the cell no minimum. -->
<div class="flex min-w-max justify-end gap-1">
	<Button
		variant="ghost"
		size="sm"
		disabled={role === EXEMPT_ROLE}
		aria-label="{perm ? 'Edit' : 'Add'} rule for {role} on {schemaLabel(schema)}"
		onclick={() => onedit(role, schema)}
	>
		{#if perm}
			<Pencil size={ICON.sm} />
		{:else}
			<Plus size={ICON.sm} />
		{/if}
	</Button>
	{#if perm}
		<Button
			variant="ghost"
			size="sm"
			aria-label="Remove rule for {role} on {schemaLabel(schema)}"
			onclick={() => ondelete(perm)}
		>
			<Trash2 size={ICON.sm} class="text-danger" />
		</Button>
	{/if}
</div>
