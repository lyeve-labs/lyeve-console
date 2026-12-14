<script lang="ts">
	/**
	 * The header control that opens the release notes bundled with this build.
	 *
	 * It sits with the header actions rather than inside the account menu,
	 * where Documentation and Support are: the dot that marks an unseen release
	 * has to show without the reader opening anything, and a closed menu would
	 * hide it. A phone's header has no room for it beside the page title, so
	 * below sm the button is put away, the account menu opens the panel and
	 * the avatar carries the dot. The panel itself stays at every width.
	 *
	 * The dot waits for the browser, because the server cannot read what this
	 * reader has seen. It is drawn over the button's corner, so it arrives
	 * without moving anything.
	 */
	import { onMount } from 'svelte';
	import { Badge, Button, Drawer, EmptyState, Indicator, SectionHeading } from '@lyeve-labs/ui-kit';
	import type { AccentTone } from '@lyeve-labs/ui-kit';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import Megaphone from '@lucide/svelte/icons/megaphone';
	import { ICON } from '#lib/icon.ts';
	import { formatDate } from '#lib/format.ts';
	import {
		CHANGELOG_URL,
		KIND_LABEL,
		PRODUCT_LABEL,
		docsUrl,
		releaseKey,
		type ReleaseItemKind,
	} from '#lib/whats-new/notes.ts';
	import type { WhatsNewReader } from '#lib/whats-new/reader.svelte.ts';

	interface Props {
		/** The state the account menu's row and the avatar's dot share. */
		reader: WhatsNewReader;
	}

	let { reader }: Props = $props();

	const releases = $derived(reader.releases);

	onMount(() => {
		reader.load();
	});

	const KIND_TONE: Record<ReleaseItemKind, AccentTone> = {
		new: 'brand',
		improved: 'violet',
		fixed: 'success',
		security: 'warn',
	};

	// Another origin, so each link opens in its own tab and cannot reach back
	// through window.opener into the console session.
	const external = { target: '_blank', rel: 'noreferrer noopener' };
</script>

<span class="hidden sm:contents">
	<Button
		variant={reader.open ? 'secondary' : 'ghost'}
		size="icon"
		class="relative"
		aria-label={reader.unseen ? "What's new, unread releases" : "What's new"}
		hint="What's new"
		aria-haspopup="dialog"
		aria-expanded={reader.open}
		onclick={() => reader.show()}
	>
		<Megaphone size={ICON.sm} aria-hidden="true" />
		{#if reader.unseen}
			<Indicator tone="brand" size="xs" class="absolute top-1.5 right-1.5" />
		{/if}
	</Button>
</span>

{#snippet allReleases()}
	<Button variant="secondary" href={CHANGELOG_URL} {...external}>
		All releases
		<ExternalLink size={ICON.sm} aria-hidden="true" />
	</Button>
{/snippet}

<!-- A list to read, not a form, so the rung is named rather than measured. The
     empty state carries its own link, so the footer would repeat it. -->
<Drawer
	bind:open={reader.open}
	title="What's new"
	description="See what changed in each release of the engine and the console."
	size="md"
	footer={releases.length > 0 ? allReleases : undefined}
>
	{#if releases.length === 0}
		<EmptyState title="No release notes yet" description="Read every release of the engine and the console on lyeve.com.">
			{#snippet action()}
				<Button variant="secondary" href={CHANGELOG_URL} {...external}>
					Open the changelog
					<ExternalLink size={ICON.sm} aria-hidden="true" />
				</Button>
			{/snippet}
		</EmptyState>
	{:else}
		<ol class="flex flex-col gap-8">
			{#each releases as release (releaseKey(release))}
				<li class="flex flex-col gap-3" data-testid="release">
					<div class="flex flex-col gap-1">
						<div class="flex flex-wrap items-baseline gap-x-2">
							<SectionHeading level={3}>{PRODUCT_LABEL[release.product]} {release.version}</SectionHeading>
							<time datetime={release.date} class="text-xs text-muted">{formatDate(release.date)}</time>
						</div>
						<p class="text-sm text-fg">{release.summary}</p>
					</div>
					{#if release.items.length > 0}
						<ul class="flex flex-col gap-2">
							{#each release.items as item, i (i)}
								<li class="flex items-start gap-2 text-sm text-fg">
									<Badge tone={KIND_TONE[item.kind]} class="shrink-0">{KIND_LABEL[item.kind]}</Badge>
									<span>
										{item.text}
										{#if item.docs}
											<a href={docsUrl(item.docs)} {...external} class="text-brand underline-offset-2 hover:underline">Read the docs</a>
										{/if}
									</span>
								</li>
							{/each}
						</ul>
					{/if}
					{#if release.upgrade?.length}
						<div class="flex flex-col gap-1 rounded-lg border border-line bg-surface-2 p-3">
							<p class="text-xs font-medium text-muted">Before you upgrade</p>
							<ul class="flex list-disc flex-col gap-1 pl-5 text-sm text-fg">
								{#each release.upgrade as note, i (i)}
									<li>{note}</li>
								{/each}
							</ul>
						</div>
					{/if}
				</li>
			{/each}
		</ol>
	{/if}

</Drawer>
