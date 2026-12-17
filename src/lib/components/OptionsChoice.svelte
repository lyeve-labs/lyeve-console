<script lang="ts">
	import { SegmentedControl, Select } from '@lyeve-labs/ui-kit';
	import type { SchemaField } from '@lyeve-labs/client';
	import { optionChoices } from '#lib/utils/content-form.ts';

	/**
	 * A text field with options, as a choice of them. Two to four short
	 * choices are segments, and more are a list. A value stored before the
	 * options were set stays selected and is named in the hint, so a save
	 * never replaces it unseen.
	 */
	let {
		field,
		value = $bindable<string>(''),
		id,
		label,
		labelHidden = false,
		labeledBy = undefined,
		name = undefined,
		noAI = false,
		hint = undefined,
		error = undefined,
	}: {
		field: SchemaField;
		value?: string;
		id?: string;
		/** The field's name. Segments always carry it, because a label element cannot point at them. */
		label: string;
		/** Set where a label element outside already names the list. */
		labelHidden?: boolean;
		/** The id of a visible label outside that names the segments. */
		labeledBy?: string;
		name?: string;
		noAI?: boolean;
		hint?: string;
		error?: string;
	} = $props();

	const read = $derived(optionChoices(field, value));
	const shown = $derived(
		[hint, read.stale === null ? undefined : `${read.stale} is not one of the options. Choose one before you save.`]
			.filter(Boolean)
			.join(' ') || undefined,
	);
</script>

{#if read.segmented}
	<SegmentedControl
		{id}
		{label}
		{labelHidden}
		{labeledBy}
		{name}
		{noAI}
		{error}
		hint={shown}
		options={read.choices}
		bind:value
	/>
{:else}
	<Select
		{id}
		label={labelHidden ? undefined : label}
		{name}
		{noAI}
		{error}
		hint={shown}
		options={read.choices}
		searchable={read.choices.length > 10}
		placeholder="Choose a value"
		required={field.required}
		bind:value
	/>
{/if}
