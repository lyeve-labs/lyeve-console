<script lang="ts">
	import { assistField } from '@lyeve-labs/ui-kit';
	import type { SchemaField } from '@lyeve-labs/client';
	import AssistChoice from './AssistChoice.svelte';
	import { parseError } from './JsonFieldEditor.svelte';
	import JsonFields, { controlPaths } from './JsonFields.svelte';

	/**
	 * A json field with fields, as a form over the JSON text the entry form
	 * holds. The text changes only when the operator edits a control, so a
	 * value left alone is saved as it was read.
	 */
	let {
		field,
		value = $bindable(''),
		id,
		name = undefined,
		hint = undefined,
		noAI = false,
		required = false,
		error = undefined,
		pathErrors = {},
	}: {
		field: SchemaField;
		/** The value as JSON text. */
		value?: string;
		id: string;
		/** The key a FormAssist knows the field by. Without one the form does not register. */
		name?: string;
		hint?: string;
		noAI?: boolean;
		required?: boolean;
		error?: string;
		/** Each refusal of a value inside, by its path, such as lines[2].sku. */
		pathErrors?: Record<string, string>;
	} = $props();

	// Adding, removing or moving an item moves every path below it, so a
	// refusal read before that would land on another item. It is dropped
	// until the next save answers. The answer shows in the same update that
	// brings it, so the form can move focus to the control it refuses.
	let movedUnder = $state.raw<{ pathErrors: Record<string, string>; error: string | undefined } | null>(null);
	const restructured = $derived(movedUnder !== null && movedUnder.pathErrors === pathErrors && movedUnder.error === error);
	const shownErrors = $derived(restructured ? {} : pathErrors);

	const doc = $derived(value.trim() === '' || parseError(value) ? undefined : JSON.parse(value));

	// A refusal inside the value is shown on its control. One that names no
	// control, or the field itself, is shown under the form.
	const loose = $derived.by(() => {
		if (restructured) return [];
		const own = Object.entries(pathErrors).filter(([p]) => p.startsWith(`${field.name}.`) || p.startsWith(`${field.name}[`));
		if (own.length === 0) return error ? [error] : [];
		const placed = controlPaths(field, doc, field.name, 1);
		return own.filter(([p]) => !placed.has(p)).map(([, m]) => m);
	});

	// The form registers with an assistant as one field holding the value as
	// JSON text, as the JSON editor does, and the controls inside paint with it.
	const assist = assistField({
		get name() {
			return name;
		},
		get label() {
			return name;
		},
		get hint() {
			return hint;
		},
		kind: 'multiline',
		get required() {
			return required;
		},
		get noAI() {
			return noAI;
		},
		accepts: (v) => typeof v === 'string' && parseError(v) === null,
		get value() {
			return value;
		},
		set value(v) {
			value = v as string;
		},
	});
</script>

<!-- The field's label above names the group, and the hint and any refusal
     that names no control inside describe it. -->
<div
	class="flex flex-col gap-3"
	data-testid="json-fields"
	role="group"
	aria-labelledby="{id}-label"
	aria-describedby={[loose.length > 0 ? `${id}-error` : '', hint ? `${id}-hint` : ''].filter(Boolean).join(' ') || undefined}
>
	<AssistChoice field={assist} />
	<JsonFields
		{field}
		value={doc}
		onchange={(next) => (value = next === undefined ? '' : JSON.stringify(next, null, 2))}
		path={field.name}
		depth={1}
		idBase={id}
		pathErrors={shownErrors}
		onrestructure={() => (movedUnder = { pathErrors, error })}
	/>
	{#each loose as message, i (i)}
		<p id={i === 0 ? `${id}-error` : undefined} class="text-xs text-danger">{message}</p>
	{/each}
	{#if hint}
		<p id="{id}-hint" class="text-xs text-muted">{hint}</p>
	{/if}
</div>
