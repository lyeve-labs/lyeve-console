<script lang="ts">
	import { drawerFailure, tracked } from '#lib/forms.svelte.ts';
	import {
		Alert,
		Button,
		Card,
		CopyField,
		EmptyState,
		MultiSelect,
		NumberInput,
		PageShell,
		SectionHeading,
	} from '@lyeve-labs/ui-kit';
	import { enhance } from '#lib/enhance.ts';
	import type { SubmitFunction } from '$app/forms';
	import type { PageData, ActionData } from './$types';
	import Database from '@lucide/svelte/icons/database';
	import GateNotice from '#lib/components/GateNotice.svelte';
	import SearchTabs from '#lib/components/SearchTabs.svelte';
	import { exposureText } from '#lib/api/public-search.ts';
	import type { Refusal } from '#lib/api/refusal.ts';
	import { ICON } from '#lib/icon.ts';
	import PublicRuleDrawer from './PublicRuleDrawer.svelte';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	// A rebuild reads every entry, so it can take a while.
	const reindex = tracked(() => {});
	// A reset empties the boxes, which reads as weights that were not kept.
	const saveRanking = tracked(() => async ({ update }) => update({ reset: false }));

	// Compared as text, so a reload that brings the same list, such as the one
	// after a rule is saved, keeps the choices nobody has saved yet.
	const savedChoice = $derived(JSON.stringify(data.publicSearch.ok ? data.publicSearch.value.schemas : []));
	let publicChoice = $state<string[]>([]);
	$effect.pre(() => {
		publicChoice = JSON.parse(savedChoice) as string[];
	});
	const savePublic: SubmitFunction = () => async ({ update }) => {
		await update({ reset: false });
	};

	let ruleDrawer = $state<PublicRuleDrawer>();
	const ruleFailures = drawerFailure(() => form, ['publicRule']);
	let ruleLate = $state(false);
	const ruleFailure = $derived(
		ruleFailures.drawer as { id?: string; error?: string; fields?: Record<string, string>; refused?: Refusal } | null,
	);
	// A save that failed after its drawer closed shows above the list, and any
	// other in the drawer that sent it.
	const drawerRuleFailure = $derived(ruleLate ? null : ruleFailure);
	const RULE_INCOMPLETE = 'Could not save the rule. Complete each condition, then save again.';
</script>

<PageShell
	title="Search"
	documentTitle="Settings - Search"
	description="Choose what anyone may search on your site, tune how results rank and rebuild the index."
	width="wide"
>
	<SearchTabs active="settings" />

	<div class="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
		<Card pad="sm">
			{#snippet header()}
				<SectionHeading level={2}>Public search</SectionHeading>
			{/snippet}
			{#if !data.publicSearch.ok}
				<GateNotice gate={data.publicSearch.gate} title="Public search" absent="Public search is not included in this build." />
			{:else if !data.schemas.ok}
				<GateNotice gate={data.schemas.gate} title="The content types" absent="The content type list is not included in this build." />
			{:else if data.schemas.value.length === 0}
				<EmptyState title="No content types yet" description="Build a content type, then choose here whether anyone may search it.">
					{#snippet iconSnippet()}<Database size={ICON.lg} />{/snippet}
					{#snippet action()}
						<Button variant="secondary" href="/admin/schema">Go to the schema builder</Button>
					{/snippet}
				</EmptyState>
			{:else}
				<form method="POST" action="?/publicSchemas" class="flex flex-col gap-3" use:enhance={savePublic}>
					{#if form?.publicError}
						<Alert tone="danger">{form.publicError}</Alert>
					{:else if form && 'publicSaved' in form}
						<Alert tone="success" autoDismiss>Saved.</Alert>
					{/if}
					<!-- A searchable picker rather than a box per schema, which grows
					     into a wall past a dozen. The picks travel as one field each. A
					     listed type that was deleted stays on offer, so it can be removed. -->
					<MultiSelect
						id="public-schemas"
						label="Searchable by anyone"
						hint="Anyone can search the published entries of a chosen content type on your site's own host, without credentials, and see the title, slug, tags and a snippet. A search matches every field that is not private, and the snippet can quote any of them{data.publicSearch.value.rules ? ', until you limit it with a rule' : ''}."
						placeholder="Choose content types"
						searchable
						options={[...new Set([...data.schemas.value.map((t) => t.name), ...data.publicSearch.value.schemas])].map((n) => ({ value: n, label: n }))}
						bind:value={publicChoice}
					/>
					{#each publicChoice as name (name)}
						<input type="hidden" name="schemas" value={name} />
					{/each}
					{#if publicChoice.length > 0}
						<CopyField label="Example GET request" value={`/api/v1/search/${publicChoice[0]}?q=kettle`} copyLabel="Copy the request" wrap />
					{/if}
					<div><Button variant="primary" size="sm" type="submit">Save</Button></div>
				</form>
				{@const types = data.schemas.value}
				{@const { schemas: listed, rules, permissionsAvailable } = data.publicSearch.value}
				{#if rules && listed.length > 0}
					<div class="mt-6 flex flex-col gap-3">
						<SectionHeading level={3}>What visitors can find</SectionHeading>
						{#if form && 'ruleSaved' in form}
							<Alert tone="success" autoDismiss>Rule saved.</Alert>
						{:else if ruleFailure && ruleLate}
							<Alert tone="danger" title={ruleFailure.id}>{ruleFailure.error ?? RULE_INCOMPLETE}</Alert>
						{/if}
						<ul class="flex flex-col divide-y divide-line border-y border-line">
							{#each listed as name (name)}
								{@const rule = Object.hasOwn(rules, name) ? rules[name] : undefined}
								{@const type = types.find((t) => t.name === name)}
								<li class="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
									<div class="min-w-0 flex-1 basis-60">
										<p class="break-words text-sm font-medium text-fg">{name}</p>
										<p class="break-words text-xs text-muted">{rule ? exposureText(rule, type, permissionsAvailable) : 'This rule cannot be shown here. To stop the public search of this content type, remove it above and save.'}</p>
									</div>
									{#if rule && type}
										<Button
											variant="secondary"
											size="sm"
											aria-label="Edit the public search rule of {name}"
											onclick={() => {
												ruleFailures.opened();
												ruleDrawer?.edit(type, rule);
											}}
										>
											Edit rule
										</Button>
									{/if}
								</li>
							{/each}
						</ul>
					</div>
					<PublicRuleDrawer
						bind:this={ruleDrawer}
						bind:late={ruleLate}
						{permissionsAvailable}
						canEditPermissions={data.canReindex}
						error={drawerRuleFailure?.error}
						fields={drawerRuleFailure?.fields}
						refused={drawerRuleFailure?.refused}
					/>
				{:else if listed.length > 0}
					<p class="mt-6 text-xs text-muted">Limiting what visitors can find needs a newer version of the search plugin.</p>
				{/if}
			{/if}
		</Card>

		<Card pad="sm">
			{#snippet header()}
				<SectionHeading level={2}>Ranking weights</SectionHeading>
			{/snippet}
			<!-- A failed read offers no Save: the boxes would hold weights nobody
			     read, and saving them would overwrite the real ones. -->
			{#if !data.ranking.ok}
				<GateNotice gate={data.ranking.gate} title="Ranking weights" absent="Ranking weights are not included in this build." />
			{:else}
				{@const ranking = data.ranking.value}
				<form method="POST" action="?/ranking" class="flex flex-col gap-3" use:enhance={saveRanking.enhance}>
					{#if form?.rankingError}
						<Alert tone="danger">{form.rankingError}</Alert>
					{:else if form && 'rankingSaved' in form}
						<Alert tone="success" autoDismiss>Saved.</Alert>
					{/if}
					<p class="text-xs text-muted">Set how much a match in each field counts. These weights apply to every content type without its own.</p>
					<NumberInput id="w-title" name="title_weight" label="Title" min={0} max={10} step={0.1} value={ranking.title_weight} />
					<NumberInput id="w-body" name="body_weight" label="Body" min={0} max={10} step={0.1} value={ranking.body_weight} />
					<NumberInput id="w-tag" name="tag_weight" label="Tags" min={0} max={10} step={0.1} value={ranking.tag_weight} />
					<div><Button variant="primary" size="sm" type="submit" loading={saveRanking.pending}>Save</Button></div>
				</form>
			{/if}
		</Card>

		{#if data.canReindex}
			<Card pad="sm">
				{#snippet header()}
					<SectionHeading level={2}>Index</SectionHeading>
				{/snippet}
				<form method="POST" action="?/reindex" class="flex flex-col gap-3" use:enhance={reindex.enhance}>
					{#if form?.reindexError}
						<Alert tone="danger">{form.reindexError}</Alert>
					{:else if form && 'reindexed' in form}
						<Alert tone="success" autoDismiss>{form.reindexMessage || `Rebuilt ${form.reindexed} entries.`}</Alert>
					{/if}
					<p class="text-xs text-muted">Rebuild the index from every entry. Entries are indexed when they are saved, so you only need this after data changed outside the engine.</p>
					<div><Button variant="secondary" size="sm" type="submit" loading={reindex.pending}>Rebuild index</Button></div>
				</form>
			</Card>
		{/if}
	</div>
</PageShell>
