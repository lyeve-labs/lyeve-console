<script lang="ts">
	import { Alert, Badge, Button, Card, Label, SectionHeading, Tabs, type StatusTone } from '@lyeve-labs/ui-kit';
	import type { SchemaField } from '@lyeve-labs/client';
	import { enhance } from '#lib/enhance.ts';
	import { reloadIfServed, tracked } from '#lib/forms.svelte.ts';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import {
		completenessOf,
		hidesSource,
		translatableFields,
		translationValues,
		usesMarkedFields,
		withStoredDocuments,
		writtenText,
		type LocalePreferences,
		type Translation,
		type TranslationStatus,
	} from '#lib/api/localization.ts';
	import type { Gate } from '#lib/api/gate.ts';
	import { BUSY, OUTAGE, outageFor } from '#lib/outage.ts';
	import GateNotice from './GateNotice.svelte';
	import FieldInput from './FieldInput.svelte';
	import FieldCell from './FieldCell.svelte';
	import { ICON } from '#lib/icon.ts';
	import { actionWithQuery } from '#lib/back.ts';
	import { plural } from '#lib/format.ts';
	import { untrack } from 'svelte';

	let {
		fields,
		locales,
		translations,
		gate = null,
		error = null,
		errorLocale = '',
		readOnly = false,
		listQuery = '',
		entryId = '',
		dirty = $bindable(false),
	}: {
		fields: SchemaField[];
		locales: LocalePreferences;
		translations: Translation[];
		/** Why the translations were not read, or null when they were. */
		gate?: Gate | null;
		/** The last action's refusal, shown under the locale it was about. */
		error?: string | null;
		errorLocale?: string;
		/** The reader's rules allow no change to the entry, so the translations show without a write. */
		readOnly?: boolean;
		/** The query of the list the entry was opened from, which each write carries back to the entry's address. */
		listQuery?: string;
		/** The entry the translations belong to. Another entry starts from its own text. */
		entryId?: string;
		/** Whether any locale holds typed text that is not saved. */
		dirty?: boolean;
	} = $props();

	// A required field may stay empty in a translation: a new one takes the
	// source title, a saved title stays, and any other field reads the source.
	let textFields = $derived(translatableFields(fields).map((f) => ({ ...f, required: false })));
	const markTranslated = tracked(() => {});

	// The source is written in the default locale, so it is never a tab: a
	// translation into the language the entry is already in is the entry.
	let targets = $derived(locales.enabled_locales.filter((l) => l !== locales.default_locale));

	let byLocale = $derived(new Map(translations.map((t) => [t.locale, t])));

	// The refused locale first, so the message lands on the tab it is about.
	function firstTab(): string {
		if (errorLocale && targets.includes(errorLocale)) return errorLocale;
		return targets[0] ?? '';
	}

	/**
	 * One field map per locale, seeded from what the plugin holds. Every
	 * action redirects back to this page, which swaps the props without
	 * remounting, so the boxes are filled again whenever a translation changes.
	 */
	function seed(): Record<string, Record<string, string>> {
		return Object.fromEntries(targets.map((l) => [l, translationValues(byLocale.get(l), textFields)]));
	}
	/** The boxes of every locale as they are compared, counted and saved. */
	function written(values: Record<string, Record<string, string>>): Record<string, Record<string, string>> {
		return Object.fromEntries(Object.entries(values).map(([l, boxes]) => [l, writtenText(boxes, textFields)]));
	}
	function version(): string {
		return [
			entryId,
			translations.map((t) => `${t.locale}:${t.updated_at}:${t.translation_status}`).join('|'),
			targets.join(','),
			textFields.map((f) => f.name).join(','),
		].join('#');
	}
	// The open tab, the field maps and the version they were seeded from.
	// svelte-ignore state_referenced_locally
	const draft = $state({ active: firstTab(), values: seed(), version: version() });

	const texts = $derived(written(draft.values));

	// One write changes one locale at most, and the reload after it brings
	// every locale back. So a box the reader has not changed since the last
	// fill takes the stored text, and one they have keeps theirs. Another entry
	// fills every box. Plain variables, not $state, so the effect does not
	// depend on what it writes.
	let filled = seed();
	// svelte-ignore state_referenced_locally
	let filledEntry = entryId;
	// A reload that could not read this entry's translations brings none, so
	// the boxes wait for one that can.
	const unread = () => gate !== null && entryId === filledEntry;
	// A fill that had to wait. The read that works next can bring the version
	// already shown, which alone would fill nothing.
	let owed = false;
	function fill() {
		owed = unread();
		if (owed) return;
		const stored = seed();
		const current = untrack(() => $state.snapshot(draft.values));
		const now = written(current);
		const before = written(filled);
		const text = (locale: string, name: string) => {
			const typed = entryId === filledEntry ? current[locale]?.[name] : undefined;
			return typed === undefined || now[locale][name] === (before[locale]?.[name] ?? '') ? stored[locale][name] : typed;
		};
		draft.values = Object.fromEntries(
			Object.entries(stored).map(([l, boxes]) => [l, Object.fromEntries(Object.keys(boxes).map((name) => [name, text(l, name)]))]),
		);
		filled = stored;
		filledEntry = entryId;
	}
	// Before the draw, because a box needs its value when it first shows.
	$effect.pre(() => {
		const v = version();
		if (unread() || (v === draft.version && !owed)) return;
		draft.version = v;
		fill();
	});
	$effect(() => {
		dirty = !readOnly && JSON.stringify(texts) !== JSON.stringify(written(gate ? filled : seed()));
	});
	$effect(() => {
		if (!gate && !targets.includes(draft.active)) draft.active = firstTab();
	});

	// The states a second read can clear. The notice every page shares retries
	// with a link, and following one asks to discard the text typed here.
	const retry = $derived.by(() => {
		if (gate?.state === 'unavailable') return { tone: 'warn' as const, title: OUTAGE.title, body: outageFor('translations did not load') };
		if (gate?.state === 'busy') return { tone: 'warn' as const, title: BUSY.title, body: BUSY.body };
		if (gate?.state === 'error') return { tone: 'danger' as const, title: undefined, body: gate.message };
		return null;
	});
	let retrying = $state(false);
	async function readAgain() {
		retrying = true;
		try {
			await reloadIfServed();
		} finally {
			retrying = false;
		}
	}

	function current(locale: string): Translation | undefined {
		return byLocale.get(locale);
	}

	function statusOf(locale: string): TranslationStatus | 'missing' {
		return current(locale)?.translation_status ?? 'missing';
	}

	const STATUS_LABEL: Record<TranslationStatus | 'missing', string> = {
		missing: 'Not started',
		draft: 'Draft',
		translated: 'Translated',
		outdated: 'Outdated',
	};
	const STATUS_TONE: Record<TranslationStatus | 'missing', StatusTone> = {
		missing: 'neutral',
		draft: 'neutral',
		translated: 'success',
		outdated: 'warn',
	};

	// An outdated translation is named in the strip itself, so the operator
	// sees which languages need attention without opening each one.
	let tabs = $derived(
		targets.map((l) => ({ id: l, label: statusOf(l) === 'outdated' ? `${l}, outdated` : l })),
	);

	let submitting = $state(false);
	let serialized = $derived(JSON.stringify(withStoredDocuments(texts[draft.active] ?? {}, current(draft.active))));

	// Whether the schema has been marked, or the panel is still guessing from
	// the field types. Worth saying, because the two answers can differ and an
	// editor should know which one they are looking at.
	let marked = $derived(usesMarkedFields(fields));

	/*
	 * How far along each locale is, measured from the boxes rather than from
	 * what was last saved, so the bar moves while somebody types. It is the
	 * same rule the plugin applies server-side: whitespace is not a
	 * translation, because a field holding a space is what a half-finished
	 * paste leaves behind.
	 */
	let progress = $derived(
		Object.fromEntries(
			targets.map((l) => [l, completenessOf(texts[l] ?? {}, textFields)]),
		),
	);
	let activeProgress = $derived(progress[draft.active]);

	/**
	 * Which locale a reader actually gets a field from.
	 *
	 * The Locales page states the chain abstractly, and standing in front of an
	 * entry the question is concrete. This walks the same chain the engine
	 * walks: the locale itself, its language when the tab carries a region, the
	 * tenant's stored chain, then the default, stopping at the default because
	 * the source fields are written in it.
	 */
	function resolvedFrom(field: string, locale: string): string {
		const chain = [locale];
		const cut = locale.search(/[-_]/);
		if (cut > 0) chain.push(locale.slice(0, cut));
		for (const l of locales.fallback_chain) chain.push(l);
		chain.push(locales.default_locale);

		const seen = new Set<string>();
		for (const l of chain) {
			if (!l || seen.has(l)) continue;
			seen.add(l);
			if (l === locales.default_locale) break;
			if ((texts[l]?.[field] ?? '').trim() !== '') return l;
		}
		return locales.default_locale;
	}
</script>

<Card>
	{#snippet header()}
		<div class="flex items-center justify-between gap-3">
			<SectionHeading level={3}>
				<span class="flex items-center gap-2">
					Translations
					<Badge tone="violet" size="sm">Beta</Badge>
				</span>
			</SectionHeading>
			<a href="/admin/settings/localization" class="relative hit-area text-xs text-muted hover:text-fg transition-colors">
				Locales
			</a>
		</div>
	{/snippet}

	<div class="flex flex-col gap-4" data-testid="translations-panel">
		{#if gate}
			{#if retry}
				<Alert tone={retry.tone} title={retry.title}>
					<p>{retry.body}</p>
					<div class="mt-3">
						<Button variant="secondary" size="sm" type="button" loading={retrying} onclick={readAgain}>{OUTAGE.action}</Button>
					</div>
				</Alert>
			{:else}
				<GateNotice
					{gate}
					title="Translations"
					absent="The localization plugin is not running on this engine, so translations are not available."
				/>
			{/if}
			{#if dirty}
				<p class="text-sm text-muted">The text you typed is kept on this page, but it has not been saved.</p>
			{/if}
		{:else if targets.length === 0}
			<p class="text-sm text-muted">
				No locales to translate into yet. Enable one under
				<a href="/admin/settings/localization" class="text-brand underline underline-offset-2">
					locales
				</a>
				to add it here as a tab.
			</p>
		{:else if textFields.length === 0}
			<p class="text-sm text-muted">This content type has no text field to translate.</p>
		{:else}
			{#if !marked}
				<!-- The schema carries no per-field mark, so these are every
				     text field rather than the ones somebody chose. Saying so
				     stops the list reading as a decision nobody made. -->
				<p class="text-xs text-faint">
					No field on this content type is marked as translated, so every text field is shown. Mark
					the ones you translate in the
					<a href="/admin/schema" class="text-brand underline underline-offset-2">
						schema builder
					</a>
					to show only those.
				</p>
			{/if}

			<Tabs items={tabs} active={draft.active} onchange={(id) => (draft.active = id)} />

			{#if draft.active && draft.values[draft.active]}
				{@const t = current(draft.active)}
				{@const status = statusOf(draft.active)}
				<div class="flex flex-col gap-4" data-testid="translation-{draft.active}" data-status={status}>
					<div class="flex flex-wrap items-center gap-2">
						<Badge tone={STATUS_TONE[status]} dot>{STATUS_LABEL[status]}</Badge>
						{#if status === 'outdated' && readOnly}
							<span class="text-xs text-warn">The source changed after this was translated.</span>
						{:else if status === 'outdated'}
							<span class="text-xs text-warn">
								The source changed after this was translated. Review it, then mark it translated.
							</span>
						{:else if status === 'missing'}
							<span class="text-xs text-faint">Readers of {draft.active} see the source until this is saved.</span>
						{/if}
						{#if t && status !== 'translated' && !readOnly}
							<form method="POST" action={actionWithQuery('markTranslated', listQuery)} use:enhance={markTranslated.enhance} class="ml-auto">
								<input type="hidden" name="locale" value={draft.active} />
								<Button variant="secondary" size="sm" type="submit" loading={markTranslated.pending}>
									<CircleCheck size={ICON.sm} /> Mark translated
								</Button>
							</form>
						{/if}
					</div>

					<!-- How far along, measured from the boxes rather than from what
					     was last saved, so it moves while somebody types. A
					     schema with nothing marked is complete rather than zero:
					     there is nothing outstanding. -->
					<div class="flex flex-col gap-1.5" data-testid="completeness-{draft.active}">
						<div class="flex items-baseline justify-between gap-2 text-xs">
							<span class="text-muted">
								{activeProgress.done} of {activeProgress.total}
								{plural(activeProgress.total, 'field')} written
							</span>
							<span class="font-mono text-faint">{activeProgress.percent}%</span>
						</div>
						<div class="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
							<div
								class="h-full transition-[width] duration-progress {activeProgress.percent === 100
									? 'bg-success'
									: 'bg-brand'}"
								style:width={`${activeProgress.percent}%`}
							></div>
						</div>
					</div>

					{#if error && errorLocale === draft.active}
						<Alert tone="danger">{error}</Alert>
					{/if}

					{#if readOnly}
						<dl class="flex flex-col gap-4" data-testid="translation-read-only">
							{#each textFields as field (field.name)}
								<div class="flex min-w-0 flex-col gap-1">
									<dt class="text-sm font-medium text-fg">{field.name}</dt>
									<dd class="min-w-0 text-sm break-words text-muted">
										<FieldCell {field} value={draft.values[draft.active][field.name]} />
									</dd>
								</div>
							{/each}
						</dl>
					{:else}
					<form
						method="POST"
						action={actionWithQuery('saveTranslation', listQuery)}
						use:enhance={() => {
							submitting = true;
							const locale = draft.active;
							const posted = $state.snapshot(draft.values[locale]);
							return async ({ result, update }) => {
								submitting = false;
								if (result.type !== 'redirect') return update();
								// Saved text is no longer the reader's own, so the box shows what
								// was stored for it, such as the title an empty box gets. A save
								// that changed nothing brings no new version, so it fills here.
								filled[locale] = posted;
								await update();
								fill();
							};
						}}
						class="flex flex-col gap-4"
					>
						<input type="hidden" name="locale" value={draft.active} />
						<input type="hidden" name="exists" value={t ? 'true' : 'false'} />
						<input type="hidden" name="data" value={serialized} />

						{#each textFields as field (field.name)}
							<div class="flex flex-col gap-1.5" data-field-name={field.name}>
								<div id="translation-{draft.active}-{field.name}-label">
									<Label
										for={field.field_type === 'rich_text' ? undefined : `translation-${draft.active}-${field.name}`}
										hint={field.field_type}
									>
										{field.name}
									</Label>
								</div>
								<FieldInput
									{field}
									id="translation-{draft.active}-{field.name}"
									bind:value={draft.values[draft.active][field.name]}
								/>
								<!-- What a reader actually gets for this field, right
								     here. The chain is stated on the Locales page and
								     nobody can work out from there whether this box
								     being empty means French or Spanish reaches the
								     reader. -->
								{#if (texts[draft.active][field.name] ?? '').trim() === ''}
									<!-- Once the locale has a translation, the reader gets that
									     one row, and a field it leaves out reads from the source.
									     The plugin keeps a saved title when a save sends none, and
									     a new translation cannot be saved without one. -->
									{@const from = t ? locales.default_locale : resolvedFrom(field.name, draft.active)}
									<p class="text-xs text-faint">
										{#if field.name === 'title' && !t}
											A new translation needs a title. If you leave it empty, it copies the current source title, and later changes to the source do not update it.
										{:else if field.name === 'title'}
											If you leave it empty, the title saved for {draft.active} stays as it is.
										{:else if hidesSource(t, field)}
											This field is saved empty, which replaces the source. Save to use the source instead.
										{:else if from === locales.default_locale}
											Readers of {draft.active} see the source while this is empty.
										{:else}
											Readers of {draft.active} see this field in {from} while this is empty.
										{/if}
									</p>
								{/if}
							</div>
						{/each}

						<div class="flex justify-end">
							<Button type="submit" size="sm" loading={submitting}>Save</Button>
						</div>
					</form>
					{/if}
				</div>
			{/if}
		{/if}
	</div>
</Card>
