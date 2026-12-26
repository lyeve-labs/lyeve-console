<script lang="ts" module>
	import type { EntryCard } from '#lib/utils/entry-layouts.ts';

	/** One entry on the board, with the address of its edit page. */
	export type BoardEntry = EntryCard & { href: string; status?: string };
</script>

<script lang="ts">
	/**
	 * The entries of one content type as cards, in a column per option of one
	 * field. A move posts to the page's `moveEntry` action, and the kit's board
	 * puts the card back with the reason when the post is refused.
	 */
	import { tick } from 'svelte';
	import { Badge, Board, type BoardMove } from '@lyeve-labs/ui-kit';
	import type { SubmitFunction } from '$app/forms';
	import type { SchemaField } from '@lyeve-labs/client';
	import { enhance } from '#lib/enhance.ts';
	import { boardColumns, moveRefusal } from '#lib/utils/entry-layouts.ts';

	let {
		field,
		entries,
		label,
		typeLabel,
		canMove,
	}: { field: SchemaField; entries: BoardEntry[]; label: string; typeLabel: string; canMove: boolean } = $props();

	// The type's access rules decide, not a fixed role, so the sentence names the rules.
	const notAllowed = $derived(`The access rules on ${typeLabel} let you view its entries but not move them.`);

	/**
	 * How many cards a column draws, and how many more each request adds. Every
	 * card on the page is measured again on each move, so a board that drew all
	 * of a long column would take seconds to answer one.
	 */
	const STEP = 25;
	let drawn = $state<Record<string, number>>({});
	const columns = $derived(
		boardColumns(field, entries).map((column) => ({ ...column, cards: column.cards.slice(0, drawn[column.id] ?? STEP) })),
	);

	function onloadmore(column: string) {
		drawn[column] = (drawn[column] ?? STEP) + STEP;
	}

	type Post = { id: string; from: string; to: string; settle: (refusal?: { text: string }) => void };
	/** The move the form holds. Each post keeps its own, so two moves can wait at once. */
	let post = $state.raw<Post | null>(null);
	let form = $state<HTMLFormElement>();

	async function onmove({ card, from, to }: BoardMove<BoardEntry>) {
		const refusal = canMove ? moveRefusal(field, from, to) : notAllowed;
		if (refusal) throw new Error(refusal);
		const answered = new Promise<{ text: string } | undefined>((settle) => (post = { id: card.id, from, to, settle }));
		await tick();
		form?.requestSubmit();
		const refused = await answered;
		// With no sentence the board says to check whether the change was saved.
		if (refused) throw new Error(refused.text);
	}

	const submit: SubmitFunction = () => {
		const sent = post;
		return async ({ result, update }) => {
			if (result.type === 'failure') return sent?.settle({ text: String(result.data?.error ?? '') });
			if (result.type === 'error') return sent?.settle({ text: '' });
			try {
				await update({ reset: false });
			} finally {
				sent?.settle();
			}
		};
	};
</script>

<form class="hidden" method="POST" action="?/moveEntry" use:enhance={submit} bind:this={form}>
	<input type="hidden" name="id" value={post?.id ?? ''} />
	<input type="hidden" name="field" value={field.name} />
	<input type="hidden" name="from" value={post?.from ?? ''} />
	<input type="hidden" name="to" value={post?.to ?? ''} />
</form>

{#if !canMove}
	<p class="text-sm text-muted">{notAllowed}</p>
{/if}

<!-- The columns scroll inside a board no taller than the window, so its
     sideways scrollbar stays in reach. The board has no read-only form, so a
     reader who may not move a card gets one with its handles taken out. -->
<Board {columns} {label} {onmove} {onloadmore} level={3} class={['max-h-[80dvh]', !canMove && '[&_[data-handle]]:hidden'].filter(Boolean).join(' ')}>
	{#snippet card(entry: BoardEntry)}
		<a href={entry.href} class="relative hit-area font-medium text-fg transition-colors hover:text-brand">{entry.label}</a>
		{#if entry.status}
			<div class="mt-1">
				<Badge tone={entry.status === 'published' ? 'success' : entry.status === 'archived' ? 'neutral' : 'warn'}>{entry.status}</Badge>
			</div>
		{/if}
	{/snippet}
</Board>
