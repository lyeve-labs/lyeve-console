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
		canMove,
	}: { field: SchemaField; entries: BoardEntry[]; label: string; canMove: boolean } = $props();

	// The type's permissions decide, not a fixed role, so the sentence names no role.
	const NOT_ALLOWED = 'You can view these entries but not move them.';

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

	/** The shortest the board gets, in pixels, and `max-h-80` below. Below it the page scrolls, because a shorter board shows too few cards. */
	const FLOOR = 320;

	/**
	 * Sizes the board to the height its page has left, so the sideways
	 * scrollbar and each column's Load more stay in the window and a column
	 * scrolls while the page does not. The box is made taller than the window
	 * for one read, so the space under it is measured whatever height it had,
	 * and nothing is painted in between.
	 */
	function fitToPage(box: HTMLElement) {
		let scroller = box.parentElement;
		while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
		if (!scroller || typeof ResizeObserver === 'undefined') return;
		const page = scroller;
		const measure = () => {
			box.style.maxHeight = 'none';
			box.style.height = `${page.clientHeight * 2}px`;
			const top = box.getBoundingClientRect().top - page.getBoundingClientRect().top - page.clientTop + page.scrollTop;
			const below = page.scrollHeight - top - box.offsetHeight;
			box.style.height = '';
			box.style.maxHeight = `${Math.max(FLOOR, Math.floor(page.clientHeight - top - below))}px`;
		};
		measure();
		// The window's height and the filters above the board both move the space it has.
		const watch = new ResizeObserver(measure);
		watch.observe(page);
		if (page.firstElementChild) watch.observe(page.firstElementChild);
		return () => watch.disconnect();
	}

	function onloadmore(column: string) {
		drawn[column] = (drawn[column] ?? STEP) + STEP;
	}

	type Post = { id: string; from: string; to: string; settle: (refusal?: { text: string }) => void };
	/** The move the form holds. Each post keeps its own, so two moves can wait at once. */
	let post = $state.raw<Post | null>(null);
	let form = $state<HTMLFormElement>();

	async function onmove({ card, from, to }: BoardMove<BoardEntry>) {
		const refusal = canMove ? moveRefusal(field, from, to) : NOT_ALLOWED;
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
	<p class="text-sm text-muted">{NOT_ALLOWED}</p>
{/if}

<!-- The columns scroll inside a board sized to the space the page has left.
     Until that is measured the board is drawn at its floor, so the page never
     overflows and its scrollbar never comes and goes. The board has no
     read-only form, so a reader who may not move a card gets one with its
     handles taken out. -->
<div class="flex max-h-80 min-h-0 flex-col" {@attach fitToPage}>
	<Board {columns} {label} {onmove} {onloadmore} level={3} class={canMove ? '' : '[&_[data-handle]]:hidden'}>
		{#snippet card(entry: BoardEntry)}
			<a href={entry.href} class="relative hit-area font-medium text-fg transition-colors hover:text-brand">{entry.label}</a>
			{#if entry.status}
				<div class="mt-1">
					<Badge tone={entry.status === 'published' ? 'success' : entry.status === 'archived' ? 'neutral' : 'warn'}>{entry.status}</Badge>
				</div>
			{/if}
		{/snippet}
	</Board>
</div>
