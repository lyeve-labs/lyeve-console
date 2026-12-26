<script lang="ts">
	import MarkGlyph from './MarkGlyph.svelte';
	import type { Mark } from './rules.svelte';

	/** The key above the matrix: each mark with the word for it. */
	const KEY: { mark: Mark; label: string }[] = [
		{ mark: 'stored', label: 'Allowed by its own rule' },
		{ mark: 'inherited', label: 'Allowed by an inherited rule' },
		{ mark: 'default', label: 'Allowed by default' },
		{ mark: 'none', label: 'Denied' },
		{ mark: 'no-effect', label: 'No effect for this role' },
		{ mark: 'exempt', label: 'Exempt' },
	];
</script>

<ul class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted" aria-label="Key" data-testid="mark-key">
	{#each KEY as item (item.mark)}
		<li class="flex items-center gap-1.5"><MarkGlyph mark={item.mark} />{item.label}</li>
	{/each}
</ul>
