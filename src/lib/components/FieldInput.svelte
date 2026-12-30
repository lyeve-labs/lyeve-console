<script lang="ts">
	import {
		Autocomplete,
		Button,
		Checkbox,
		DatePicker,
		DateTimePicker,
		Input,
		MultiSelect,
		NumberInput,
		Textarea,
	} from '@lyeve-labs/ui-kit';
	import type { SchemaField, Content } from '@lyeve-labs/client';
	import { ENTRY_ID, ENTRY_ID_REFUSED, entryLabel, humanizeFieldName } from '#lib/utils/entry-identity.ts';
	import RichTextEditor from './RichTextEditor.svelte';
	import JsonFieldEditor from './JsonFieldEditor.svelte';
	import { jsonFormDrawn } from './JsonFields.svelte';
	import JsonFieldsForm from './JsonFieldsForm.svelte';
	import OptionsChoice from './OptionsChoice.svelte';
	import { typeOf } from '#lib/schema/editor.ts';
	import { richTextHtml } from '#lib/utils/content-form.ts';
	import MediaPicker from './media/MediaPicker.svelte';
	import type { MediaChoice } from '#lib/api/media.ts';
	import { formatCount } from '#lib/format.ts';
	import { registerOptionLabels } from '#lib/assistant/option-labels.ts';
	import type { InverseEntries } from './content/inverse-entries';
	import { RelationSearch } from './content/relation-search.svelte';

	type TextareaEv = Event & { currentTarget: HTMLTextAreaElement };

	let {
		field,
		value = $bindable<unknown>(''),
		relationItems = [],
		relationTotal = undefined,
		relationFailed = false,
		relationRefused = undefined,
		linksFailed = false,
		inverse = undefined,
		relationAssistantLabels = undefined,
		mediaChoices = [],
		id,
		error,
		errorKey,
		pathErrors = {},
		locked = false,
		required = field.required,
		slugSource = undefined,
	}: {
		field: SchemaField;
		value?: unknown;
		relationItems?: Content[];
		/** How many entries the related schema holds. Above the items' count, the picker is cut. */
		relationTotal?: number;
		/** The related schema could not be read, so the picker has nothing to offer. */
		relationFailed?: boolean;
		/** The related type's name, when the reader's role may not view its entries. */
		relationRefused?: string;
		/** The entry's own links in this many_to_many field could not be read, so the picker cannot show them. */
		linksFailed?: boolean;
		/** The entries a has_one or has_many resolves to. Absent while the entry is not created. */
		inverse?: InverseEntries;
		/** The name an assistant reads for each related entry, by id, in place of the one shown. */
		relationAssistantLabels?: Record<string, string>;
		/** Published library files, offered by a media field's picker. Null when the library could not be read. */
		mediaChoices?: MediaChoice[] | null;
		/**
		 * The id the field's own <Label for=...> points at. Every branch below
		 * puts it on the control it renders, so the label names the control.
		 */
		id?: string;
		/**
		 * The field's validation message. Handed to the control rather than
		 * printed beside it, so it reaches aria-invalid and the paragraph the
		 * control already wires with aria-describedby. Printed alongside, it
		 * would be an unreferenced paragraph that a screen reader never reaches.
		 */
		error?: string;
		/** The key inside a json value that the error is about. */
		errorKey?: string;
		/** Each refusal of a value inside a json field, by its path, such as lines[2].sku. */
		pathErrors?: Record<string, string>;
		/** A read-only field of an entry that exists and holds a value: shown, never edited. */
		locked?: boolean;
		/** Whether the form asks for a value, which a slug the engine builds on create is not. */
		required?: boolean;
		/** The label of the field a new entry's empty slug is built from, on create only. */
		slugSource?: string;
	} = $props();

	/*
	 * Every control that posts a value carries the field's name, so the
	 * FormAssist around the form can describe and fill it, and a field marked
	 * No AI or private is withheld there. The help text is the control's hint:
	 * the editor reads it under the field and the assistant follows it.
	 */
	const name = $derived(field.name);
	const noAI = $derived(field.no_ai === true || field.private === true);
	const help = $derived(field.help_text?.trim() || undefined);

	/** The help text, then the hint the control has of its own. */
	function withHelp(own?: string): string | undefined {
		return [help, own].filter(Boolean).join(' ') || undefined;
	}

	const text = {
		get: () => String(value ?? ''),
		set: (next: string) => {
			value = next;
		},
	};

	// A relation option's name, resolved the same way a listing row's is. An ID
	// entered by hand for an entry the list does not hold is its own option,
	// so the picker still shows what the form posts.
	// While the reader searches, the options are the matches alone.
	let relationOptions = $derived.by(() => {
		if (search.results) return search.results;
		const known = relationItems.map((item) => ({ value: item.id, label: entryLabel(item) }));
		const held = (Array.isArray(value) ? (value as unknown[]) : [value])
			.map((v) => String(v ?? ''))
			.filter((v) => v !== '' && !known.some((o) => o.value === v));
		return [...known, ...held.map((v) => ({ value: v, label: search.labels[v] ?? v }))];
	});

	// The person reads each entry by its name. When that name may be a value
	// the related type keeps from the assistant, the assistant reads another.
	$effect(() => {
		if (!relationAssistantLabels) return;
		return registerOptionLabels(name, new Map(Object.entries(relationAssistantLabels)));
	});

	// The picker is one page of the related collection. Past that page it
	// cannot find an entry, so it says so and takes an ID entered by hand.
	const relationCut = $derived(relationTotal !== undefined && relationTotal > relationItems.length);
	const relationCutNote = $derived(
		relationCut
			? `Showing ${formatCount(relationItems.length)} of ${formatCount(relationTotal ?? 0)} entries in ${field.relation_to}.`
			: undefined,
	);

	// Past the first page either picker searches the whole related type as the
	// reader types. A failed search falls back to the first page and says so.
	const search = new RelationSearch(() => field.relation_to ?? '');
	$effect(() => () => search.stop());
	const searchNote = $derived(
		search.failed ? `Could not search the entries in ${field.relation_to}. Change the search to try again.` : relationCutNote,
	);
	// The title of every linked entry, so its chip stays while search results
	// replace the options. An entry added by ID that no list has named shows its ID.
	const relationLabels = $derived.by(() => {
		const known = new Map(relationItems.map((item) => [item.id, entryLabel(item)]));
		return Object.fromEntries(selectedIds.map((v) => [v, known.get(v) ?? search.labels[v] ?? v]));
	});

	let typedId = $state('');
	let typedError = $state('');

	/** Puts the ID entered by hand in the picker: one more link, or the one choice. */
	function useTypedId() {
		const id = typedId.trim();
		if (!id) return;
		if (!ENTRY_ID.test(id)) {
			typedError = ENTRY_ID_REFUSED;
			return;
		}
		typedId = '';
		typedError = '';
		if (field.relation_type === 'many_to_many') {
			if (!selectedIds.includes(id)) value = [...selectedIds, id];
		} else {
			value = id;
		}
	}

	let selectedIds = $derived(
		Array.isArray(value) ? (value as unknown[]).map(String).filter(Boolean) : [],
	);

	/**
	 * A number field holds a number or nothing, and NumberInput has no empty
	 * state to show, so an unset optional number reads as zero until it is
	 * touched. The form value is left alone until the operator changes it, so an
	 * untouched blank still serializes to null rather than to a zero nobody
	 * typed.
	 */
	let numberValue = $derived(typeof value === 'number' ? value : Number(value) || 0);

	// A format example at the field's scale, such as 0.00 for a scale of 2.
	function decimalExample(f: SchemaField): string {
		const scale = f.scale ?? 2;
		return scale > 0 ? `0.${'0'.repeat(scale)}` : '0';
	}

	// A datetime is the local wall clock the form utilities convert to and from
	// the stored UTC instant. The kit's DateTimePicker reads minutes or seconds
	// and nothing finer, so a stored fraction is dropped from what it is shown.
	// The value itself changes only when the operator edits the field.
	let dateTimeValue = $derived(String(value ?? '').replace(/\.\d+$/, ''));
	let dateTimeSeconds = $derived(/T\d{2}:\d{2}:\d{2}$/.test(dateTimeValue));

	// The form state holds a json field as text. A value loaded as an object
	// is shown as the text it saves as.
	const jsonText = $derived(
		typeof value === 'string' ? value : value === null || value === undefined ? '' : JSON.stringify(value, null, 2),
	);


	/** Names the multi-select's trigger by the label the form draws, whose id is the field's id and `-label`. */
	function nameTrigger(node: HTMLElement) {
		if (id) node.querySelector('[role="combobox"]')?.setAttribute('aria-labelledby', `${id}-label`);
	}
	// A json field with fields is a form over the value the text holds. A
	// value that does not have their shape is edited as JSON.
	const fielded = $derived(!locked && jsonFormDrawn(field, jsonText));
	const fieldLabel = $derived.by(() => {
		const words = humanizeFieldName(field.name);
		return words.charAt(0) + words.slice(1).toLowerCase();
	});
	const lockedHint = $derived(withHelp('You cannot change a read-only value once it is saved.'));
	// A read-only field that can still be set says what follows the save.
	const readOnlyNote = $derived(field.read_only && !locked ? 'You cannot change it once you save it.' : undefined);
	const shownHelp = $derived(withHelp(readOnlyNote));
	const slugHint = $derived(
		withHelp(
			[
				slugSource
					? `Use up to 255 lowercase letters and digits joined by hyphens, or leave it empty to build it from ${slugSource}.`
					: 'Use up to 255 lowercase letters and digits joined by hyphens.',
				readOnlyNote,
			]
				.filter(Boolean)
				.join(' '),
		),
	);
	// What a locked field shows: the text of its value, as the form holds it.
	const lockedText = $derived(
		field.field_type === 'rich_text'
			? richTextHtml(value).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
			: field.field_type === 'json'
				? jsonText
				: String(value ?? ''),
	);

</script>

<!-- No name, so the form never posts the half-entered text. Enter puts the ID
     in the picker rather than saving the entry without it. -->
{#snippet entryId(action: string)}
	<div class="flex min-w-0 items-end gap-2">
		<Input
			label="Entry ID"
			hint="For an entry not in the list."
			class="min-w-0 flex-1"
			error={typedError || undefined}
			bind:value={typedId}
			oninput={() => (typedError = '')}
			onkeydown={(e: KeyboardEvent) => {
				if (e.key !== 'Enter') return;
				e.preventDefault();
				useTypedId();
			}}
		/>
		<Button variant="secondary" onclick={useTypedId}>{action}</Button>
	</div>
{/snippet}

{#if locked}
	<!-- Nothing here is posted: the save sends the stored value, which the
	     engine refuses to see changed. No name, so an assistant never fills it. -->
	{#if field.field_type === 'boolean'}
		<Checkbox {id} {error} hint={lockedHint} checked={Boolean(value)} label={field.name} labelHidden disabled />
	{:else if field.field_type === 'date'}
		<DatePicker {id} {error} hint={lockedHint} value={String(value ?? '')} disabled />
	{:else if field.field_type === 'datetime'}
		<DateTimePicker {id} {error} hint={lockedHint} value={dateTimeValue} seconds={dateTimeSeconds} disabled />
	{:else if field.field_type === 'json' || field.field_type === 'rich_text'}
		<Textarea {id} {error} hint={lockedHint} value={lockedText} rows={4} mono={field.field_type === 'json'} disabled />
	{:else}
		<Input {id} {error} hint={lockedHint} type="text" value={lockedText} autocomplete="off" disabled />
	{/if}

{:else if field.field_type === 'text' && field.options?.length}
	<OptionsChoice
		{field}
		{id}
		{error}
		{name}
		{noAI}
		label={field.name}
		labelHidden
		labeledBy={id ? `${id}-label` : undefined}
		hint={shownHelp}
		bind:value={() => String(value ?? ''), (next: string) => { value = next; }}
	/>

{:else if typeOf(field) === 'slug'}
	<Input
		{id}
		{error}
		type="text"
		{name}
		{noAI}
		hint={slugHint}
		bind:value={text.get, text.set}
		placeholder="my-first-entry"
		{required}
		autocomplete="off"
	/>

{:else if field.field_type === 'json' && fielded}
	<JsonFieldsForm
		{field}
		id={id ?? `field-${field.name}`}
		{error}
		{pathErrors}
		{name}
		{noAI}
		{required}
		hint={shownHelp}
		bind:value={() => jsonText, (next: string) => { value = next; }}
	/>

{:else if field.field_type === 'rich_text'}
	<RichTextEditor bind:value={value as string} required={field.required} {id} label={field.name} labelledby={id ? `${id}-label` : undefined} {name} hint={shownHelp} {noAI} />

	{#if error}
		<!-- TipTap edits a contenteditable div and takes no describedby of its
		     own, so this paragraph carries the id the control would point at. -->
		<p id={id ? `${id}-error` : undefined} class="text-xs text-danger">{error}</p>
	{/if}

{:else if field.field_type === 'boolean'}
	<!-- A checkbox, not a switch: `<label for>` binds to it, so the field's own
	     label names it and clicking that label toggles the value. A div is not
	     a labelable element, so a switch wrapped in one would leave the label
	     pointing at nothing. -->
	<Checkbox
		{id}
		{error}
		{name}
		{noAI}
		hint={shownHelp}
		bind:checked={() => Boolean(value), (checked: boolean) => { value = checked; }}
		label={field.name}
		labelHidden
		required={field.required}
	/>

{:else if field.field_type === 'json'}
	<JsonFieldEditor
		{id}
		{error}
		{errorKey}
		{name}
		hint={withHelp(
			(field.fields?.length ?? 0) > 0
				? `Edit it as JSON until it matches the fields of ${fieldLabel}.`
				: readOnlyNote,
		)}
		{noAI}
		bind:value={() => jsonText, (next: string) => { value = next; }}
		required={field.required}
	/>

{:else if field.field_type === 'relation'}
	{#if field.relation_type === 'has_one' || field.relation_type === 'has_many'}
		<!-- The key lives on the other table, so nothing typed here can be
		     saved: a has_one value would go to the insert as a column that
		     does not exist, and a has_many selection never reaches the
		     request. What can be shown is what points here. -->
		<div {id} class="rounded-md border border-line bg-surface-2 px-3 py-2 text-sm" data-testid="inverse-relation">
			{#if !inverse}
				<p class="text-faint">Linked entries show here after you create this entry.</p>
			{:else if inverse.state === 'forbidden'}
				<p class="text-muted">Your role cannot view entries of {inverse.type}.</p>
			{:else if inverse.state === 'failed'}
				<p class="text-danger">Could not load the linked entries. Reload the page to try again.</p>
			{:else if inverse.state === 'unresolved'}
				<p class="text-danger">
					This relation is incomplete, so its linked entries cannot be shown. Ask an administrator to fix it in the schema builder.
				</p>
			{:else if inverse.items.length > 0}
				<ul class="space-y-0.5">
					{#each inverse.items as item (item.id)}
						<li><a href={item.href} class="text-brand underline-offset-2 hover:underline">{item.label}</a></li>
					{/each}
				</ul>
				{#if inverse.total > inverse.items.length}
					<p class="mt-1 text-xs text-muted">
						<span>Showing the first {formatCount(inverse.items.length)} of {formatCount(inverse.total)} linked entries.</span>
						{#if inverse.listHref}
							<a href={inverse.listHref} class="text-brand underline underline-offset-2">View all {formatCount(inverse.total)}</a>
						{/if}
					</p>
				{/if}
			{:else}
				<p class="text-faint">No linked entries yet.</p>
			{/if}
			<p class="mt-1 text-xs text-faint">
				This link is set on the <code class="text-muted">{field.relation_to}</code> entry.
				Change it there, not here.
			</p>
		</div>
	{:else if field.relation_type === 'many_to_many'}
		{#if relationRefused}
			<p class="text-xs text-muted">Your role cannot view entries of {relationRefused}.</p>
		{:else if linksFailed}
			<p class="text-xs text-danger">
				Could not load the linked entries. Reload the page to try again. Saving leaves the links as they are.
			</p>
		{:else if relationFailed}
			<p class="text-xs text-danger">
				Could not load the entries in <code>{field.relation_to}</code>. Reload the page to try again.
			</p>
		{:else if relationItems.length > 0}
			<!-- The kit names this trigger only by a label of its own, and the
			     form draws the field's label itself, so the trigger is pointed
			     at that label. Unnamed, it is a combobox a screen reader
			     announces with no name. -->
			<div class="contents" {@attach nameTrigger}>
			<MultiSelect
				{id}
				{error}
				{name}
				{noAI}
				bind:value={() => selectedIds, (ids: string[]) => { value = ids; }}
				options={relationOptions}
				placeholder="Select {field.relation_to ?? 'entries'}"
				hint={withHelp(searchNote)}
				searchable
				required={field.required}
				onquery={relationCut ? (q: string) => search.query(q) : undefined}
				filter={search.results ? false : undefined}
				loading={search.loading}
				noun="entries"
				valueLabels={relationLabels}
			/>
			</div>
			{#if relationCut}{@render entryId('Add ID')}{/if}
		{:else if relationTotal === 0}
			<p class="text-xs text-faint">
				<code class="text-muted">{field.relation_to}</code> has no entries yet.
			</p>
		{:else}
			<p class="text-xs text-faint">
				No entries of <code class="text-muted">{field.relation_to}</code> to choose from.
			</p>
		{/if}
	{:else if relationItems.length > 0}
		<!-- A combobox, not a select: the reader finds an entry by typing. -->
		<Autocomplete
			{id}
			{error}
			{name}
			{noAI}
			bind:value={() => String(value ?? ''), (next: string) => { value = next || null; }}
			options={relationOptions}
			placeholder="Search {field.relation_to ?? 'entries'}"
			hint={withHelp(searchNote)}
			required={field.required}
			onquery={relationCut ? (q: string) => search.query(q) : undefined}
			filter={search.results ? false : undefined}
			loading={search.loading}
			noun="entries"
		/>
		{#if relationCut}{@render entryId('Use ID')}{/if}
	{:else}
		<Input
			{id}
			{error}
			{name}
			{noAI}
			type="text"
			bind:value={text.get, text.set}
			placeholder="UUID"
			hint={withHelp(relationRefused
				? `Your role cannot view entries of ${relationRefused}. Enter an ID by hand.`
				: relationFailed
					? `Could not load the entries in ${field.relation_to}. Enter an ID by hand, or reload the page to try again.`
					: relationTotal === 0
						? `${field.relation_to} has no entries yet. Enter an ID by hand.`
						: `Enter the ID of an entry in ${field.relation_to}.`)}
			required={field.required}
		/>
	{/if}

{:else if field.field_type === 'number'}
	<NumberInput
		{id}
		{error}
		{name}
		{noAI}
		hint={shownHelp}
		bind:value={() => numberValue, (next: number) => { value = next; }}
		required={field.required}
	/>

{:else if field.field_type === 'integer'}
	<!-- Text, not a number input: a number input reads what is typed as a
	     double, which rounds past 2^53, so a long whole number would show
	     and save different digits from the ones typed. -->
	<Input
		{id}
		{error}
		type="text"
		inputmode="numeric"
		{name}
		{noAI}
		hint={shownHelp}
		bind:value={text.get, text.set}
		required={field.required}
		autocomplete="off"
	/>

{:else if field.field_type === 'decimal'}
	<!-- Text, not a number input: a decimal is exact digits, and a number
	     input reads what is typed as a double, so 0.10 would come back 0.1
	     and a long value would round. -->
	<Input
		{id}
		{error}
		type="text"
		inputmode="decimal"
		{name}
		{noAI}
		hint={shownHelp}
		bind:value={text.get, text.set}
		placeholder={decimalExample(field)}
		required={field.required}
		autocomplete="off"
	/>

{:else if field.field_type === 'date'}
	<DatePicker
		{id}
		{error}
		{name}
		{noAI}
		hint={shownHelp}
		bind:value={() => String(value ?? ''), (next: string) => { value = next || null; }}
		required={field.required}
	/>

{:else if field.field_type === 'datetime'}
	<DateTimePicker
		{id}
		{error}
		{name}
		{noAI}
		hint={shownHelp}
		bind:value={() => dateTimeValue, (next: string) => { value = next || null; }}
		seconds={dateTimeSeconds}
		required={field.required}
	/>

{:else if field.field_type === 'email'}
	<Input
		{id}
		{error}
		type="email"
		{name}
		{noAI}
		hint={shownHelp}
		bind:value={text.get, text.set}
		placeholder="user@example.com"
		required={field.required}
		autocomplete="off"
	/>

{:else if field.field_type === 'url'}
	<Input
		{id}
		{error}
		type="url"
		{name}
		{noAI}
		hint={shownHelp}
		bind:value={text.get, text.set}
		placeholder="https://"
		required={field.required}
		autocomplete="off"
	/>

{:else if field.field_type === 'media'}
	<!-- A library file is stored by its public path, which a site prefixes
	     with its own address. An outside file by its full URL. -->
	<div class="flex flex-col gap-2">
		<Input
			{id}
			{error}
			{name}
			{noAI}
			bind:value={text.get, text.set}
			placeholder="/api/v1/media/... or https://example.com/image.jpg"
			hint={withHelp('Choose a published file from the library, or enter the URL of a file hosted elsewhere.')}
			required={field.required}
			autocomplete="off"
		/>
		<div>
			<MediaPicker choices={mediaChoices} onpick={(c) => (value = c.public_url)} />
		</div>
	</div>

{:else if field.field_type === 'uid'}
	<!-- The server assigns this, so an editable box would only let an
	     operator type a value the write refuses. -->
	<Input
		{id}
		{error}
		type="text"
		readonly
		value={String(value ?? '')}
		placeholder="Assigned on save"
		hint="Set automatically. It cannot be edited."
		autocomplete="off"
		mono
	/>

{:else}
	<!-- text and any unknown types -->
	<Input
		{id}
		{error}
		type="text"
		{name}
		{noAI}
		hint={shownHelp}
		bind:value={text.get, text.set}
		required={field.required}
		autocomplete="off"
	/>
{/if}
