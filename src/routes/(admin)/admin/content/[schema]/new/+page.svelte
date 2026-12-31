<script lang="ts">
	import { Alert, Card, Breadcrumb, Button, PageShell, Select } from '@lyeve-labs/ui-kit';
	import type { PageData, ActionData } from './$types';
	import type { SchemaField } from '@lyeve-labs/client';
	import { enhance, mayHaveLanded } from '#lib/enhance.ts';
	import { page } from '$app/state';
	import { untrack } from 'svelte';
	import Globe from '@lucide/svelte/icons/globe';
	import { crumbsAfter } from '#lib/breadcrumb.ts';
	import { listPath, listQueryFrom } from '#lib/utils/entry-view.ts';
	import { buildEmpty, fieldTypes, validate, serialize, changedLinks } from '#lib/utils/content-form.ts';
	import { authoredSlug, entryIdentity } from '#lib/utils/new-entry.ts';
	import ContentForm from '#lib/components/ContentForm.svelte';
	import { ICON } from '#lib/icon.ts';
	import { couldNotLoad } from '#lib/outage.ts';
	import { tracked } from '#lib/forms.svelte.ts';
	import { guardUnsaved } from '#lib/unsaved.svelte.ts';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	// A form holding edits asks before the reader leaves the page.
	const unsaved = guardUnsaved();

	let userFields = $derived(
		(data.schemaDef?.fields ?? []).filter((f: SchemaField) => !f.system),
	);

	// svelte-ignore state_referenced_locally
	let formValues = $state<Record<string, unknown>>(buildEmpty(data.schemaDef?.fields ?? []));
	// A reload can bring a field the type gained or retyped while the form is
	// open. It gets its empty value before the draw, because a field needs one
	// when it first shows. Every other field keeps what the reader typed.
	// svelte-ignore state_referenced_locally
	let filledTypes = fieldTypes(userFields);
	$effect.pre(() => {
		const types = fieldTypes(userFields);
		const empty = Object.entries(buildEmpty(userFields));
		untrack(() => {
			formValues = Object.fromEntries(empty.map(([key, blank]) => [key, types[key] === filledTypes[key] ? formValues[key] : blank]));
		});
		filledTypes = types;
	});
	let validationErrors = $state<Record<string, string>>({});
	let errorKeys = $state<Record<string, string>>({});
	let pathErrors = $state<Record<string, string>>({});
	// The slug of a create that got no answer. Every later one sends it again, so
	// it meets the entry the first one may have made instead of adding another.
	// One the reader typed is sent beside it when a lost create had it, so the
	// same slug reads as a retry whatever was tried in between.
	let lostSlug = '';
	const lostTyped = new Set<string>();
	// enhance posts the form whatever an onsubmit handler decided, so a wrong
	// field cancels the post here.
	const create = tracked(({ cancel, formData }) => {
		const errors = validate(userFields, formValues, true);
		if (Object.keys(errors).length > 0) {
			validationErrors = errors;
			errorKeys = {};
			pathErrors = {};
			cancel();
			return;
		}
		const values = JSON.parse(serialized()) as Record<string, unknown>;
		const typed = authoredSlug(values);
		const slug = typed ? '' : entryIdentity(values, userFields, lostSlug).slug;
		formData.set('slug', slug);
		formData.set('tried', lostTyped.has(typed) ? typed : '');
		return async ({ result, update }) => {
			if (mayHaveLanded(result)) {
				lostSlug = slug || lostSlug;
				if (typed) lostTyped.add(typed);
			} else if (result.type === 'success') {
				lostSlug = '';
				lostTyped.clear();
			}
			await update();
		};
	});

	// Locale. Default to first locale's code or 'en'. A schema that is not
	// localized, or an instance without the localization plugin, has none.
	let locales = $derived(data.locales?.ok ? data.locales.value : []);
	// svelte-ignore state_referenced_locally
	let selectedLocale = $state((locales.find((l) => l.is_default) ?? locales[0])?.code ?? 'en');

	let serialized = $derived(() => {
		const base = JSON.parse(serialize(userFields, formValues)) as Record<string, unknown>;
		if (locales.length > 0) base._locale = selectedLocale;
		return JSON.stringify(base);
	});
	let m2mRelations = $derived(JSON.stringify(changedLinks(userFields, {}, formValues)));

	// A value the plugin refused comes back by field, so each control marks its
	// own message the way a value refused before sending does.
	$effect(() => {
		if (form && 'fieldErrors' in form && form.fieldErrors) {
			validationErrors = form.fieldErrors as Record<string, string>;
			errorKeys = ('errorKeys' in form && form.errorKeys ? form.errorKeys : {}) as Record<string, string>;
			pathErrors = ('pathErrors' in form && form.pathErrors ? form.pathErrors : {}) as Record<string, string>;
		}
	});

	// The entry was created for a role that cannot open it, so the page stays
	// and the form starts over for the next one. Each create hands a new form
	// result, so a second one clears the form again.
	let createdUnreadable = $derived(
		form && 'createdUnreadable' in form && typeof form.createdUnreadable === 'string' ? form.createdUnreadable : '',
	);
	// Derived and untracked, so a reload that brings no new result never
	// clears the next entry being typed.
	const answer = $derived(form);
	$effect(() => {
		if (!answer || !('createdUnreadable' in answer)) return;
		formValues = untrack(() => buildEmpty(userFields));
		validationErrors = {};
		errorKeys = {};
		pathErrors = {};
	});

	// Set once the create answered but a link did not land. The entry exists,
	// so the form offers the entry instead of a second Create.
	let created = $derived(form && 'created' in form && typeof form.created === 'string' ? form.created : '');

	// The entry that has the typed slug, which an earlier try may have made. The
	// reader can also change the slug, so Create stays beside it.
	let holder = $derived(form && 'holder' in form && typeof form.holder === 'string' ? form.holder : '');

	let schemaName = $derived(data.schemaDef?.name ?? '');
	let schemaLabel = $derived(data.schemaDef?.display_name || schemaName);

	// New entry carries the list's view and page, so the way back, and the
	// create's redirect, land on the list the reader left.
	const back = $derived({ href: `${listPath(schemaName)}${listQueryFrom(page.url)}`, label: schemaLabel });
</script>

<PageShell
	title="New entry"
	description={`Add an entry to ${schemaLabel}.`}
	width="wide"
	{back}
>
	{#snippet breadcrumb()}
		<Breadcrumb items={crumbsAfter(back, [
			{ label: 'Content', href: '/admin/content' },
			{ label: schemaLabel, href: `/admin/content/${schemaName}` },
			{ label: 'New entry' },
		])} />
	{/snippet}

	{#snippet actions()}
		{#if locales.length > 0}
			<div class="flex items-end gap-2">
				<Globe size={ICON.sm} class="mb-2.5 text-muted" aria-hidden="true" />
				<Select
					id="entry-locale"
					label="Locale"
					searchable
					options={locales.map((l) => ({ value: l.code, label: `${l.name} (${l.code})` }))}
					value={selectedLocale}
					onvaluechange={(v) => (selectedLocale = v)}
				/>
			</div>
		{/if}
	{/snippet}

	{#if createdUnreadable}
		<Alert tone="success" announce>{createdUnreadable}</Alert>
	{/if}

	{#if data.locales && !data.locales.ok}
		<Alert tone="warn">
			{couldNotLoad('the locales')} If you save now, the entry has no locale. Reload the page to try again.
		</Alert>
	{/if}

	<form
		{@attach unsaved.form}
		method="POST"
		use:enhance={create.enhance}
	>
		<!-- Serialized data hidden field. Reactive, always current -->
		<input type="hidden" name="data" value={serialized()} />
		<input type="hidden" name="m2m_relations" value={m2mRelations} />

		<Card class="space-y-5">
			<ContentForm
				fields={userFields}
				{formValues}
				{validationErrors}
				{errorKeys}
				{pathErrors}
				relations={data.relations}
				mediaChoices={data.mediaChoices}
				error={form?.error}
				label="New {schemaLabel} entry"
			/>
		</Card>

		<div class="mt-5 flex items-center justify-end gap-3">
			{#if created}
				<Button href={`/admin/content/${schemaName}/${encodeURIComponent(created)}`}>Open the entry</Button>
			{:else}
				<!-- The engine opens every new entry as a draft, and with drafts on
				     the reader publishes it as a step of its own. -->
				{#if data.schemaDef?.with_draft_publish}
					<p class="text-sm text-muted">A new entry starts as a draft, which you publish from its page.</p>
				{/if}
				{#if holder}
					<Button variant="secondary" href={`/admin/content/${schemaName}/${encodeURIComponent(holder)}`}>Open the entry</Button>
				{/if}
				<Button type="submit" loading={create.pending}>Create</Button>
			{/if}
		</div>
	</form>
</PageShell>
