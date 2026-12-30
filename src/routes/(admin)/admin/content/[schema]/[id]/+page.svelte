<script lang="ts">
	import FormErrors from '#lib/components/FormErrors.svelte';
	import OlderHidden from '#lib/components/OlderHidden.svelte';
	import { Alert, Badge, Breadcrumb, Button, Card, CopyField, NumberInput, PageShell, SectionHeading, confirm, motion } from '@lyeve-labs/ui-kit';
	import type { PageData, ActionData } from './$types';
	import type { SchemaField } from '@lyeve-labs/client';
	import type { ActionResult } from '$app/forms';
	import { enhance, mayHaveLanded } from '#lib/enhance.ts';
	import { page } from '$app/state';
	import Clock from '@lucide/svelte/icons/clock';
	import Eye from '@lucide/svelte/icons/eye';
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import History from '@lucide/svelte/icons/history';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import { crumbsAfter } from '#lib/breadcrumb.ts';
	import { listPath, listQueryFrom } from '#lib/utils/entry-view.ts';
	import { actionWithQuery } from '#lib/back.ts';
	import { buildFromData, validate, serialize, changedLinks, changeLinks, linkChanges, settleLinks, extractM2MRelations, fieldKey, fieldTypes, valuesDigest, type LinkChanges } from '#lib/utils/content-form.ts';
	import { isInverse } from '#lib/relations.ts';
	import { entryTitle, shortId } from '#lib/utils/entry-identity.ts';
	import { formatDateTime } from '#lib/format.ts';
	import ContentForm from '#lib/components/ContentForm.svelte';
	import FieldCell from '#lib/components/FieldCell.svelte';
	import { humanizeFieldName } from '#lib/utils/entry-identity.ts';
	import { may } from '#lib/utils/content-access.ts';
	import TranslationsPanel from '#lib/components/TranslationsPanel.svelte';
	import ReviewBar from '#lib/components/ReviewBar.svelte';
	import CommentsPanel from '#lib/components/content/CommentsPanel.svelte';
	import AddToRelease from '#lib/components/content/AddToRelease.svelte';
	import { formRefusal } from '#lib/api/refusal.ts';
	import { ICON } from '#lib/icon.ts';
	import { tracked } from '#lib/forms.svelte.ts';
	import { couldNotLoad } from '#lib/outage.ts';
	import { untrack } from 'svelte';
	import { guardUnsaved } from '#lib/unsaved.svelte.ts';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	let userFields = $derived((data.schemaDef?.fields ?? []).filter((f: SchemaField) => !f.system));

	// Pre-fill from the loaded item.
	// svelte-ignore state_referenced_locally
	let formValues = $state<Record<string, unknown>>(
		buildFromData(data.schemaDef?.fields ?? [], data.item?.data ?? {}),
	);

	// Every action on this page ends back on this same route, by a redirect
	// or by the data reload after an enhanced post, which swaps `data` without
	// remounting, so a one-time initializer would go on showing the
	// pre-action values and restore would appear to do nothing. Publish,
	// Unpublish and the side panels post their own forms and reload the entry
	// too, and the values they reload are the ones the reader may have typed
	// over. So a reload refills each field the reader has not changed since
	// the last fill, and keeps each one they have. A field someone saved from
	// another tab shows its new value, so the next Save never writes the old
	// one back. Another entry, or a restore, refills every field. A content
	// type that gained or retyped a field fills again too. So does a read that
	// brings other links, which leave the update time as it was. A field whose
	// links the reader changed takes the new ones too, with that change made to
	// them, and so does one whose links an earlier save tried to write. Plain
	// variables, not $state, so the effect does not depend on what it writes.
	const loadedVersion = () =>
		JSON.stringify([data.item?.id, data.item?.updated_at, data.item?.data, fieldTypes(userFields), data.linksFailed]);
	const fieldText = (values: Record<string, unknown>) =>
		Object.fromEntries(Object.entries(values).map(([key, value]) => [key, JSON.stringify(value)]));
	let seededVersion = loadedVersion();
	// svelte-ignore state_referenced_locally
	let seededId = data.item?.id;
	// svelte-ignore state_referenced_locally
	let seededFields = fieldText(formValues);
	// svelte-ignore state_referenced_locally
	let seededTypes = fieldTypes(userFields);
	let replacing = false;
	// The links a save tried to write and may have written, until the entry is
	// read again.
	let triedLinks = $state<Record<string, LinkChanges>>({});
	// Whether the reader changed links that the last read could not bring. A
	// save leaves them out, and they are still something to lose.
	let linksWaiting = $state(false);
	// svelte-ignore state_referenced_locally
	let readItem = data.item;
	// Before the draw, because a field needs its value when it first shows.
	$effect.pre(() => {
		// The shell can read its own part again, which brings the same entry.
		if (data.item === readItem) return;
		readItem = data.item;
		const version = loadedVersion();
		const types = fieldTypes(userFields);
		// A value typed for another type would be posted as something the
		// reader never entered, so a retyped field takes the stored one.
		const keep = (key: string) => !replacing && data.item?.id === seededId && types[key] === seededTypes[key];
		// Links this reload could not read say nothing of what is stored, so
		// the field keeps what it holds until a later one reads them.
		const unread = (key: string) => keep(key) && (data.linksFailed ?? []).includes(key);
		const tried = untrack(() => $state.snapshot(triedLinks)) as Record<string, LinkChanges>;
		triedLinks = Object.fromEntries(Object.entries(tried).filter(([key]) => unread(key)));
		if (version === seededVersion) return;
		seededVersion = version;
		const stored = buildFromData(data.schemaDef?.fields ?? [], data.item?.data ?? {});
		const current = untrack(() => $state.snapshot(formValues)) as Record<string, unknown>;
		const typed = (key: string) => keep(key) && (key in tried || JSON.stringify(current[key]) !== seededFields[key]);
		const links = new Set(extractM2MRelations(userFields, stored).map((r) => r.fieldName));
		const relinked = (key: string) => {
			const typedLinks = { [key]: linkChanges(JSON.parse(seededFields[key]), current[key] as string[]) };
			const changes = settleLinks(typedLinks, key in tried ? { [key]: tried[key] } : {}, current);
			return changeLinks(stored[key] as string[], changes[key]);
		};
		const merged = Object.fromEntries(
			Object.keys(stored).map((key) => {
				if (unread(key)) return [key, current[key]];
				if (!typed(key)) return [key, stored[key]];
				return [key, links.has(key) ? relinked(key) : current[key]];
			}),
		);
		const waiting = Object.entries(seededFields).filter(([key]) => unread(key));
		linksWaiting = waiting.some(([key]) => typed(key));
		seededFields = { ...fieldText(stored), ...Object.fromEntries(waiting) };
		seededTypes = types;
		seededId = data.item?.id;
		formValues = merged;
	});
	let validationErrors = $state<Record<string, string>>({});
	let errorKeys = $state<Record<string, string>>({});
	let pathErrors = $state<Record<string, string>>({});
	// What the next save names until the entry is read again: its revision, and
	// the digest of the values each write that got no answer would leave. `held`
	// is what the entry holds at that revision. A save whose links failed wrote
	// the entry and hands its revision back.
	const item = $derived(data.item);
	let next = $derived<{ etag?: string; held: Record<string, unknown>; tried: string[] }>({ etag: item.etag, held: item.data, tried: [] });
	// A write of the status leaves the values, so after a lost save it names
	// that save's again. The values from before it then stay somebody else's.
	function noteWrite(result: ActionResult, sent?: Record<string, unknown>) {
		if (!mayHaveLanded(result)) return;
		const digest = (!sent && next.tried.at(-1)) || valuesDigest(userFields, sent ?? next.held);
		next = { ...next, tried: [...next.tried, digest] };
	}
	// enhance posts the form whatever an onsubmit handler decided, so a wrong
	// field cancels the post here. Save goes to the list, and the translations
	// panel saves on its own, so text typed there would go with the page.
	const save = tracked(async ({ cancel, formData }) => {
		const errors = validate(userFields, formValues);
		if (Object.keys(errors).length > 0) {
			validationErrors = errors;
			errorKeys = {};
			pathErrors = {};
			cancel();
			return;
		}
		if (translationsUnsaved) {
			const discard = await confirm(
				'Discard your unsaved translations?',
				'Saving the entry does not save them. Save each translation first to keep it.',
				{ confirmLabel: 'Discard and save' },
			);
			if (!discard) {
				cancel();
				return;
			}
		}
		if (linksWaiting) {
			const discard = await confirm(
				'Discard your changed links?',
				'Saving the entry does not save them, because the links could not be loaded.',
				{ confirmLabel: 'Discard and save' },
			);
			if (!discard) {
				cancel();
				return;
			}
		}
		return async ({ result, update }) => {
			const sent = JSON.parse(String(formData.get('data')));
			if (result.type === 'failure' && result.data?.triedLinks) {
				next = { etag: result.data.etag ?? next.etag, held: sent, tried: [] };
				triedLinks = result.data.triedLinks;
			}
			noteWrite(result, sent);
			// An action that answered stopped before the links. No answer at all
			// leaves them open too.
			if (result.type === 'error' && mayHaveLanded(result)) triedLinks = JSON.parse(String(formData.get('m2m_relations')));
			await update();
		};
	});
	const setStatus = () => async ({ result, update }: { result: ActionResult; update: () => Promise<void> }) => {
		noteWrite(result);
		await update();
	};
	const publish = tracked(setStatus);
	const unpublish = tracked(setStatus);
	const openRevision = tracked(() => {});

	// What the form held when the entry was read, so a restore can tell
	// whether it would throw away edits nobody saved.
	const pristine = $derived(serialize(userFields, buildFromData(data.schemaDef?.fields ?? [], data.item?.data ?? {}), data.item?.data));
	const restore = tracked(async ({ cancel, formData }) => {
		if (dirty) {
			const revision = String(formData.get('rev_num') ?? '');
			if (!(await confirm(`Restore revision ${revision}?`, 'Your unsaved changes to this entry are lost.', { confirmLabel: 'Restore' }))) {
				cancel();
				return;
			}
		}
		// The restored values replace the form whatever it holds, which the
		// reader agreed to above. A refused restore leaves the edits alone,
		// and so does one that left the entry as it was, so the next reload
		// from Publish never takes the restore's permission.
		return async ({ result, update }) => {
			replacing = result.type !== 'failure' && result.type !== 'error';
			try {
				await update();
			} finally {
				replacing = false;
			}
		};
	});
	const restored = $derived(form && 'restored' in form ? Number(form.restored) : null);

	let serialized = $derived(serialize(userFields, formValues, data.item?.data));
	// The translations panel saves on its own, so its typed text never counts
	// as an edit of the entry, only as something the reader would lose.
	let translationsDirty = $state(false);
	const translationsUnsaved = $derived(!!data.localization && translationsDirty);
	guardUnsaved({ dirty: () => dirty || translationsUnsaved });
	// A field whose links could not be read has nothing to compare with, and
	// the page says a save leaves its links as they are, so none of its changes
	// are sent, not even one an earlier save tried.
	const linksRead = (name: string) => !(data.linksFailed ?? []).includes(name);
	let m2mRelations = $derived(
		JSON.stringify(
			settleLinks(
				changedLinks(
					userFields.filter((f) => linksRead(f.name)),
					buildFromData(userFields, data.item?.data ?? {}),
					formValues,
				),
				Object.fromEntries(Object.entries(triedLinks).filter(([name]) => linksRead(name))),
				formValues,
			),
		),
	);

	// A value the plugin refused comes back by field, so each control marks its
	// own message the way a value refused before sending does.
	$effect(() => {
		if (form && 'fieldErrors' in form && form.fieldErrors) {
			validationErrors = form.fieldErrors as Record<string, string>;
			errorKeys = ('errorKeys' in form && form.errorKeys ? form.errorKeys : {}) as Record<string, string>;
			pathErrors = ('pathErrors' in form && form.pathErrors ? form.pathErrors : {}) as Record<string, string>;
		}
	});

	let schemaName = $derived(data.schemaDef?.name ?? '');
	let schemaLabel = $derived(data.schemaDef?.display_name || schemaName);
	// Without update the reader's rules let them read the entry and change
	// nothing, so the page shows its values and offers no write.
	let canUpdate = $derived(may(data.access, 'update'));
	let canPublish = $derived(canUpdate && !!data.canPublish);
	// Edits nobody saved, a changed link included. A link is stored beside the
	// entry and not in its values, so it is compared on its own. Publish and
	// Unpublish post the stored entry, so the page says so beside them.
	let dirty = $derived(canUpdate && (serialized !== pristine || m2mRelations !== '{}' || linksWaiting));
	// The list forwards its view and page on the row link, so the way back
	// lands on the list the reader left rather than on its first page. Every
	// write posts with it, so the address an action returns to keeps it too.
	let listQuery = $derived(listQueryFrom(page.url));
	let back = $derived({ href: `${listPath(schemaName)}${listQuery}`, label: schemaLabel });
	let entryId = $derived(data.item?.id ?? '');

	// The heading names the entry the author named, not the first eight
	// characters of its id. The full id stays in the description, where it is
	// the thing an operator copies into a query.
	let resolved = $derived(
		data.item ? entryTitle(data.item, userFields) : { label: '', source: 'none' as const },
	);
	let heading = $derived(resolved.source === 'none' ? 'Untitled entry' : resolved.label);

	// The read-only view draws each field as the entry list does. A belongs_to
	// is stored under its key column and shown by the related entry's title. A
	// has_one or has_many is a key on the other content type, so its value is
	// the entries that point back. The panel reads only their first page, so the
	// value is as long as the count the listing gave.
	function shownValue(field: SchemaField): unknown {
		const stored = data.item?.data ?? {};
		if (field.field_type !== 'relation' || field.relation_type === 'many_to_many') return stored[field.name];
		if (isInverse(field)) {
			const back = data.inverse?.[field.name];
			return back?.state === 'read' ? Array.from({ length: back.total }, (_, i) => back.items[i]?.id) : undefined;
		}
		const key = stored[fieldKey(field)];
		const id = key === undefined || key === null || key === '' ? stored[field.name] : key;
		const title = data.relations?.[field.relation_to ?? '']?.items.find((e) => e.id === id)?.data.title;
		return title ? { id, title } : id;
	}

	let itemStatus = $derived((data.item?.data?._status as string) ?? 'published');
	let isPublished = $derived(itemStatus === 'published');

	// History panel
	let showHistory = $state(false);
	let selectedRev = $state<string | null>(null);

	type Revision = {
		id: string;
		revision_num: number;
		data: Record<string, unknown>;
		created_by: string;
		created_at: string;
	};
	let revisions = $derived((data.revisions ?? []) as Revision[]);

	// The plugin lists only the revisions this install reads, and says how
	// many older ones it left out and over what window. Both numbers are its
	// own, so the panel states no window of its own.
	let hiddenOlder = $derived(data.revisionWindow?.hiddenOlder ?? 0);
	let windowDays = $derived(data.revisionWindow?.windowDays ?? null);
	let olderHidden = $derived(hiddenOlder > 0 && windowDays !== null);
	// The type keeps no history and none is stored. An engine that does not
	// say reads as today, where every entry keeps history.
	let historyOff = $derived(
		data.historyEnabled === false && !data.revisionsFailed && revisions.length === 0 && hiddenOlder === 0,
	);
	// One read lists at most the engine's page ceiling. Past it, the count is
	// the plugin's total and the older revisions open one at a time by number.
	let revisionTotal = $derived(Math.max(data.revisionTotal ?? 0, revisions.length));
	let olderUnlisted = $derived(revisionTotal - revisions.length);
	// The revision just older than the oldest listed. Opening it is how the
	// panel asks, and the plugin answers 402 when it is outside the window.
	let nextOlder = $derived(
		revisions.length > 0 ? Math.min(...revisions.map((r) => r.revision_num)) - 1 : 0,
	);
	// The number the opener asks for. It starts at the next older revision and
	// takes any number down to the first, so every revision can be opened.
	let openNum = $state(0);
	$effect(() => {
		if (openNum < 1 || openNum > nextOlder) openNum = nextOlder;
	});

	// A refusal from opening or restoring a revision stays in the panel.
	let revisionError = $derived(form && 'revision' in form && form.revision === true ? (form.error ?? '') : '');
	let revisionRefusal = $derived(revisionError ? formRefusal(form) : null);
	let openedRevision = $derived(
		form && 'openedRevision' in form && form.openedRevision ? (form.openedRevision as Revision) : null,
	);
	$effect(() => {
		if (revisionError || openedRevision) showHistory = true;
	});

	// A refusal from a translation action names its locale. The entry form's
	// own refusal does not, and each panel shows only its own.
	let translationError = $derived(
		form && 'translationLocale' in form && typeof form.translationLocale === 'string'
			? { message: form.error ?? '', locale: form.translationLocale }
			: null,
	);

	// A refusal from a review action stays in the bar, with the status the
	// engine gave it, so a 403 reads as a rule rather than a broken save.
	let reviewError = $derived(
		form && 'review' in form && form.review === true
			? { message: form.error ?? '', status: typeof form.reviewStatus === 'number' ? form.reviewStatus : 0 }
			: null,
	);

	// The comments panel and the release card each show only their own
	// refusal, and neither reaches the entry form.
	let commentError = $derived(form && 'comments' in form && form.comments === true ? (form.error ?? '') : '');
	let releaseError = $derived(form && 'release' in form && form.release === true ? (form.error ?? '') : '');
	let sideRefusal = $derived(commentError || releaseError ? formRefusal(form) : null);

	function revDiff(rev: Revision): string {
		const keys = Object.keys(rev.data ?? {}).filter((k) => !['_status', '_locale'].includes(k));
		const shown = keys.slice(0, 3).join(', ');
		return keys.length > 3 ? `${shown} and ${keys.length - 3} more` : shown;
	}
</script>

<PageShell title={heading} description={entryId} width="wide" {back}>
	{#snippet breadcrumb()}
		<Breadcrumb
			items={crumbsAfter(back, [
				{ label: 'Content', href: '/admin/content' },
				{ label: schemaLabel, href: `/admin/content/${schemaName}` },
				{ label: heading },
			])}
		/>
	{/snippet}

	{#snippet actions()}
		<div class="flex flex-col items-end gap-2">
			{#if data.schemaDef?.with_draft_publish}
				<div class="flex items-center gap-2">
					<Badge tone={isPublished ? 'success' : 'warn'}>{itemStatus}</Badge>
					{#if canUpdate && isPublished}
						<form method="POST" action={actionWithQuery('unpublish', listQuery)} use:enhance={unpublish.enhance}>
							<Button variant="secondary" size="sm" type="submit" loading={unpublish.pending}>
								<EyeOff size={ICON.sm} /> Unpublish
							</Button>
						</form>
					{:else if canPublish}
						<form method="POST" action={actionWithQuery('publish', listQuery)} use:enhance={publish.enhance}>
							<Button variant="primary" size="sm" type="submit" loading={publish.pending} aria-describedby={dirty ? 'publish-unsaved' : undefined}>
								<Eye size={ICON.sm} /> Publish
							</Button>
						</form>
					{/if}
				</div>
				{#if canPublish && !isPublished && dirty}
					<p id="publish-unsaved" class="text-xs text-muted">Publish does not include your unsaved changes. Save them first.</p>
				{:else if canUpdate && !canPublish && !isPublished}
					<p class="text-xs text-muted">Only an admin or a super admin can publish entries.</p>
				{/if}
			{/if}
			<div class="flex items-center gap-2">
				{#if revisions.length > 0 || hiddenOlder > 0}
					<Button
						variant="ghost"
						size="sm"
						type="button"
						onclick={() => (showHistory = !showHistory)}
						aria-expanded={showHistory}
						aria-controls="revision-history"
					>
						<History size={ICON.sm} /> History ({revisionTotal})
					</Button>
				{/if}
				{#if data.revisionsFailed}
					<span class="text-xs text-muted">{couldNotLoad('the revision history', { reload: true })}</span>
				{/if}
				{#if historyOff}
					<span class="text-xs text-muted" data-testid="history-off">
						History is off for this type.
						{#if data.canManageHistory}
							<a href="/admin/settings/content-history" class="underline transition-colors hover:text-fg">Turn it on in settings</a>
						{/if}
					</span>
				{/if}
				<div class="flex flex-col items-end gap-1 text-xs text-faint">
					<span class="flex items-center gap-1">
						<Clock size={ICON.xs} /> Created {formatDateTime(data.item?.created_at ?? '')}
					</span>
					{#if data.schemaDef?.with_updated_at}
						<span class="flex items-center gap-1">
							<Clock size={ICON.xs} /> Updated {formatDateTime(data.item?.updated_at ?? '')}
						</span>
					{/if}
				</div>
			</div>
		</div>
	{/snippet}

	<!-- The fields come first. Review, the API address, the release and the
	     history sit in a side column from xl and stack under the entry below
	     it. From 1024 to 1279 the sidebar leaves 752px, and a 340px column
	     beside the fields left their inputs about as narrow as on a phone. -->
	<div class="flex flex-col gap-5 xl:flex-row xl:items-start">
		<div class="min-w-0 flex-1">
			{#if restored !== null}
				<div class="mb-5">
					<Alert tone="success" autoDismiss>Revision {restored} restored.</Alert>
				</div>
			{/if}
			{#if data.item?.copySlug}
				<div class="mb-5" data-testid="slug-differs">
					<Alert tone="neutral">
						<span class="wrap-anywhere">
							The slug of this entry is <strong>{data.item.data.slug}</strong> in the Content API and <strong>{data.item.copySlug}</strong> in the Admin API.
						</span>
					</Alert>
				</div>
			{/if}
			{#if !canUpdate}
				<div class="flex flex-col gap-5" data-testid="entry-read-only">
					<Alert tone="neutral">Your role can view entries of {schemaLabel} but cannot change them.</Alert>
					<Card>
						<dl class="flex flex-col gap-4">
							{#each userFields as field (field.name)}
								{@const back = isInverse(field) ? data.inverse?.[field.name] : undefined}
								<div class="flex min-w-0 flex-col gap-1">
									<dt class="text-sm font-medium text-fg">{humanizeFieldName(field.name)}</dt>
									<dd class="min-w-0 text-sm break-words text-muted">
										{#if back?.state === 'forbidden'}
											Your role cannot view entries of {back.type}.
										{:else if back?.state === 'failed'}
											<span class="text-danger">Could not load the linked entries. Reload the page to try again.</span>
										{:else if back?.state === 'unresolved'}
											<span class="text-danger">
												This relation is incomplete, so its linked entries cannot be shown. Ask an administrator to fix it in the schema builder.
											</span>
										{:else}
											<FieldCell {field} value={shownValue(field)} />
										{/if}
									</dd>
								</div>
							{/each}
						</dl>
					</Card>
				</div>
			{:else}
			<!-- Save sticks in view, so a long entry never hides it, and clear of
			     the toasts in the bottom right corner. Below xl it sticks to the
			     top, above the fields. From xl the side column holds that corner,
			     so it sticks to the bottom under them. Each place has its own
			     button, first or last in the form, so Tab reaches Save where it is
			     drawn, and the other is not drawn. Only the button takes the
			     pointer, so the fields beside it stay reachable. A focused field
			     scrolls clear of the bar: each control keeps a margin the height
			     of the bar on the side Save sticks to. -->
			{#snippet saveBar(place: string)}
				<div class="pointer-events-none sticky z-10 flex justify-end {place}">
					<Button type="submit" loading={save.pending} class="pointer-events-auto shadow-card">Save</Button>
				</div>
			{/snippet}
			<form
				method="POST"
				action={actionWithQuery('save', listQuery)}
				use:enhance={save.enhance}
				class="flex flex-col gap-5 max-xl:[&_*]:scroll-mt-16 xl:[&_*]:scroll-mb-16"
			>
				{@render saveBar('top-3 xl:hidden')}
				<input type="hidden" name="data" value={serialized} />
				<input type="hidden" name="m2m_relations" value={m2mRelations} />
				{#if next.etag}<input type="hidden" name="etag" value={next.etag} />{/if}
				{#each next.tried as digest, i (i)}<input type="hidden" name="tried" value={digest} />{/each}

				<Card>
					<div class="flex flex-col gap-5">
						<ContentForm
							fields={userFields}
							{formValues}
							{validationErrors}
							{errorKeys}
							{pathErrors}
							stored={data.item?.data}
							relations={data.relations}
							linksFailed={data.linksFailed}
							inverse={data.inverse}
							mediaChoices={data.mediaChoices}
							error={translationError || reviewError || commentError || releaseError || revisionError ? null : form?.error}
							label="{schemaLabel} entry"
						/>
					</div>
				</Card>

				{@render saveBar('bottom-4 max-xl:hidden')}
			</form>
			{/if}

			{#if data.comments}
				<div class="mt-5">
					<CommentsPanel
						threads={data.comments.threads}
						people={data.comments.people}
						mentionable={data.comments.mentionable}
						unavailable={data.comments.unavailable}
						error={commentError || undefined}
						refused={commentError ? sideRefusal : null}
					/>
				</div>
			{/if}

			{#if data.localization}
				<div class="mt-5">
					<TranslationsPanel
						fields={userFields}
						locales={data.localization.locales}
						translations={data.localization.translations}
						gate={data.localization.gate}
						error={translationError?.message}
						errorLocale={translationError?.locale}
						readOnly={!canUpdate}
						{listQuery}
						{entryId}
						bind:dirty={translationsDirty}
					/>
				</div>
			{/if}
		</div>

		<div data-testid="entry-side" class="flex min-w-0 flex-col gap-5 xl:w-80 xl:shrink-0">
			<!-- The history stays mounted, so the toggle always has its target.
			     It takes its size at once, because a width or rows that travel
			     lay out the whole form again on every frame, and its card enters
			     with transform and opacity. -->
			<aside
				id="revision-history"
				data-testid="revision-history"
				inert={!showHistory}
				class={showHistory ? '' : 'hidden'}
			>
				<div
					class="transition-[translate,opacity] duration-base ease-enter starting:translate-y-1 starting:opacity-0 xl:starting:translate-x-2 xl:starting:translate-y-0"
				>
					<Card pad="none">
						{#snippet header()}
							<SectionHeading level={3}>Revision history</SectionHeading>
						{/snippet}
						<ul class="max-h-96 divide-y divide-line overflow-y-auto">
							{#each revisions as rev (rev.id)}
								<li class="px-4 py-3 {selectedRev === rev.id ? 'bg-surface-2/60' : ''}">
									<button
										type="button"
										class="w-full rounded text-left outline-none focus-visible:ring-2
											focus-visible:ring-focus"
										onclick={() => (selectedRev = selectedRev === rev.id ? null : rev.id)}
									>
										<span class="block text-xs text-fg">{formatDateTime(rev.created_at)}</span>
										<span class="mt-0.5 block truncate text-xs text-faint">{revDiff(rev)}</span>
									</button>
									{#if selectedRev === rev.id && canUpdate}
										<div class="mt-2 grid" transition:motion.collapse>
											<div class="min-h-0">
												<form method="POST" action={actionWithQuery('restore', listQuery)} use:enhance={restore.enhance}>
													<input type="hidden" name="rev_num" value={rev.revision_num} />
													<Button variant="secondary" size="sm" type="submit" loading={restore.pending}>
														<RotateCcw size={ICON.sm} /> Restore
													</Button>
												</form>
											</div>
										</div>
									{/if}
								</li>
							{/each}
						</ul>
						{#if openedRevision}
							<div class="grid" transition:motion.collapse>
								<div class="min-h-0">
									<div class="border-t border-line px-4 py-3" data-testid="opened-revision">
										<p class="text-xs font-medium text-fg">Revision {openedRevision.revision_num}</p>
										<p class="mt-0.5 text-xs text-faint">{formatDateTime(openedRevision.created_at)}</p>
										<p class="mt-0.5 truncate text-xs text-faint">{revDiff(openedRevision)}</p>
										{#if canUpdate}
											<form method="POST" action={actionWithQuery('restore', listQuery)} use:enhance={restore.enhance} class="mt-2">
												<input type="hidden" name="rev_num" value={openedRevision.revision_num} />
												<Button variant="secondary" size="sm" type="submit" loading={restore.pending}>
													<RotateCcw size={ICON.sm} /> Restore
												</Button>
											</form>
										{/if}
									</div>
								</div>
							</div>
						{/if}
						{#if olderHidden || olderUnlisted > 0 || revisionError}
							<div class="flex flex-col gap-3 border-t border-line p-3">
								{#if olderUnlisted > 0 && !olderHidden}
									<p class="text-xs text-muted">
										Showing the newest {revisions.length} of {revisionTotal} revisions. Open an older one by its number.
									</p>
									{#if nextOlder > 0}
										{@render revisionOpener()}
									{/if}
								{/if}
								{#if olderHidden}
									<OlderHidden count={hiddenOlder} noun="revisions" {windowDays}>
										{#if nextOlder > 0}
											{@render revisionOpener()}
										{/if}
									</OlderHidden>
								{/if}
								{#if revisionError}
									<FormErrors message={revisionError} refused={revisionRefusal} />
								{/if}
							</div>
						{/if}
					</Card>
				</div>
			</aside>
			{#if data.review}
				<ReviewBar
					entryId={entryId}
					assignment={data.review.assignment}
					stages={data.review.stages}
					definitions={data.review.definitions}
					approvalsNeeded={data.review.approvalsNeeded}
					userId={data.review.userId}
					people={data.review.people}
					named={data.review.named}
					unavailable={data.review.unavailable}
					forbidden={data.review.forbidden}
					definitionsFailed={data.review.definitionsFailed}
					error={reviewError?.message}
					errorStatus={reviewError?.status}
					{listQuery}
				/>
			{/if}
			<!-- The console's origin routes the engine's API, so the address a
			     reader copies here is one their client can call. -->
			<CopyField
				id="entry-api-address"
				label="API address"
				value="{page.url.origin}/api/v1/content/{schemaName}/{encodeURIComponent(entryId)}"
				mono
			/>
			{#if data.releases && canUpdate}
				<AddToRelease
					releases={data.releases.open}
					holding={data.releases.holding}
					failed={data.releases.failed}
					error={releaseError || undefined}
					refused={releaseError ? sideRefusal : null}
					added={!!form && 'addedToRelease' in form}
				/>
			{/if}
		</div>
	</div>
</PageShell>

<!-- Opens an older revision by number, from one up to the next older than the oldest listed. -->
{#snippet revisionOpener()}
	<form method="POST" action="?/openRevision" use:enhance={openRevision.enhance} class="flex items-end gap-2" data-testid="open-revision">
		<NumberInput
			id="open-revision-num"
			name="rev_num"
			label="Revision number"
			min={1}
			max={nextOlder}
			bind:value={openNum}
			class="min-w-0 flex-1"
		/>
		<Button variant="secondary" size="sm" type="submit" loading={openRevision.pending}>Open</Button>
	</form>
{/snippet}
