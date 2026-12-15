<script lang="ts">
	/**
	 * What a page shows for a feature this instance does not serve.
	 *
	 * The heading names the feature and the line under it names the cause:
	 * the license, for a 402 or a license gate, the engine, for a module
	 * missing from the build, or the tenant a plugin is withheld from. A link appears where the
	 * reader can follow it: where the engine or the license module says the
	 * feature is turned on, or the license page for a reader who can open it.
	 * Anyone else is told to ask a super admin.
	 */
	import { Badge, EmptyState } from '@lyeve-labs/ui-kit';
	import Lock from '@lucide/svelte/icons/lock';
	import { ICON } from '#lib/icon.ts';
	import { forwardFor, useInstance } from '#lib/instance.svelte.ts';
	import { isExternalHref } from '#lib/links.ts';
	import UpgradeLink from '#lib/components/UpgradeLink.svelte';
	import { NOT_ENABLED, NOT_IN_LICENSE, TURNED_OFF, upgradeWords } from '#lib/api/refusal.ts';

	let {
		title,
		description = '',
		url = undefined,
		compact = false,
		level = 3,
		cause = 'license',
		class: cls = '',
	}: {
		/** The feature's name. */
		title: string;
		/** What the feature does, in a sentence or two. */
		description?: string;
		/** The link the engine sent with the refusal or the plugin's status, when it sent one. */
		url?: string | null;
		/** A small marker for a header or a toolbar, in place of the card. */
		compact?: boolean;
		/**
		 * The heading level of the title. 3 by default, for a block inside a
		 * section. A caller placed straight under the page title passes 2.
		 */
		level?: 2 | 3;
		/**
		 * Why the feature is missing: the license, the engine that does not
		 * carry it, or a tenant it is withheld from, whose description says
		 * who turns it back on.
		 */
		cause?: 'license' | 'engine' | 'tenant';
		class?: string;
	} = $props();

	const instance = useInstance();
	const STATE = $derived(cause === 'tenant' ? TURNED_OFF : cause === 'license' ? NOT_IN_LICENSE : NOT_ENABLED);
	const ASK = $derived(cause === 'license' ? 'Ask a super admin for a license that includes it.' : 'Ask a super admin to add it.');
	// Neither a license nor a build turns a withheld plugin back on.
	const forward = $derived(cause === 'tenant' ? null : forwardFor(instance, url));
	const target = $derived(forward && 'link' in forward ? forward.link : null);
	const ask = $derived(forward !== null && 'ask' in forward);
	// Another origin opens in a tab of its own, so it cannot reach back into
	// the admin session through window.opener.
	const away = $derived(target !== null && isExternalHref(target.href));
	// A link that opens a plan or an add-on is named by what it opens, as a
	// refusal names it.
	const targetLabel = $derived(target === null ? '' : upgradeWords(target));
</script>

{#snippet lock()}
	<Lock size={ICON.lg} />
{/snippet}

{#snippet detail()}
	{#if description}<p>{description}</p>{/if}
	{#if ask}<p>{ASK}</p>{/if}
{/snippet}

{#snippet enable()}
	{#if target}
		<UpgradeLink link={{ href: target.href, label: targetLabel }} />
	{/if}
{/snippet}

{#snippet marker()}
	<Badge tone="neutral"><Lock size={ICON.xs} aria-hidden="true" /> {STATE}</Badge>
{/snippet}

<!-- Tests find every form by the test id, which nothing else carries. -->
{#if compact}
	{#if target}
		<a
			data-testid="not-enabled"
			href={target.href}
			target={away ? '_blank' : undefined}
			rel={away ? 'noopener noreferrer' : undefined}
			title={description || title}
			class="relative hit-area inline-flex rounded-full {cls}"
		>
			{@render marker()}
		</a>
	{:else}
		<span data-testid="not-enabled" title={ask ? `${description || title} ${ASK}` : description || title} class="inline-flex {cls}">
			{@render marker()}
		</span>
	{/if}
{:else}
	<div data-testid="not-enabled" class={cls}>
		<EmptyState
			{title}
			{level}
			description="{STATE}."
			iconSnippet={lock}
			children={description || ask ? detail : undefined}
			action={target ? enable : undefined}
		/>
	</div>
{/if}
