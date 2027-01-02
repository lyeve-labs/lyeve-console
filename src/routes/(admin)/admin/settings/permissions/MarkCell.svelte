<script lang="ts">
	import MarkGlyph from './MarkGlyph.svelte';
	import { applies, schemaLabel, type Action, type RuleMatrix } from './rules.svelte';

	/** One role's grant of one action on one resource. */
	let {
		rules,
		role,
		schema,
		action,
	}: { rules: RuleMatrix; role: string; schema: string; action: Action } = $props();
</script>

{#if applies(action, schema)}
	<MarkGlyph mark={rules.markFor(role, schema, action)} />
	<span class="sr-only">{rules.markText(role, schema, action)}</span>
{:else}
	<span class="sr-only">{action} does not apply to {schemaLabel(schema)}.</span>
{/if}
