<script lang="ts">
	import { Button, Checkbox, Input, Select, Textarea } from '@lyeve-labs/ui-kit';
	import type { FieldType, SchemaField } from '@lyeve-labs/client';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import { ICON } from '#lib/icon.ts';
	import { MAX_FIELD_DEPTH, NESTED_REFUSED_TYPES, clearForType, fieldNameTarget, optionsText, setOptions } from '#lib/schema/editor.ts';
	import { FIELD_TYPE_OPTIONS } from './schema-fields';
	import NestedFields from './NestedFields.svelte';

	/**
	 * The fields of the object a json field holds, and whether it holds a list
	 * of them. A field inside takes a scalar type, options on text, Required,
	 * and the fields of a json field of its own down to the depth the engine
	 * takes. Each control's id ends in the field's path through the row
	 * indexes, so a problem or a refusal of the save lands on it.
	 */
	let {
		parent,
		at,
		named,
		depth,
		canWrite,
		problemAt,
	}: {
		/** The json field whose fields these are. */
		parent: SchemaField;
		/** Its path through the row indexes, the row id first. */
		at: string;
		/** Its path through the field names, as a refusal names it. */
		named: string;
		/** Its level, 1 for a field of the content type. */
		depth: number;
		canWrite: boolean;
		problemAt: (target: string) => string | undefined;
	} = $props();

	const TYPES = FIELD_TYPE_OPTIONS.filter((o) => !(NESTED_REFUSED_TYPES as readonly string[]).includes(o.value));

	function add() {
		parent.fields = [...(parent.fields ?? []), { name: '', field_type: 'text', required: false, unique: false, indexed: false }];
	}

	/** Removes a field, and the key with the last one, so a json field with none saves as it was. */
	function remove(i: number) {
		const next = (parent.fields ?? []).filter((_, j) => j !== i);
		if (next.length > 0) parent.fields = next;
		else delete parent.fields;
	}

	function setType(child: SchemaField, next: string) {
		if (next === child.field_type) return;
		child.field_type = next as FieldType;
		clearForType(child);
	}
</script>

<div class="flex flex-col gap-3" data-testid="json-fields-{at}">
	<Checkbox
		id="json-repeatable-{at}"
		size="sm"
		label="Repeatable"
		description="Accept a list of items with these fields instead of one."
		checked={parent.repeatable === true}
		readonly={!canWrite}
		onchange={(checked) => (parent.repeatable = checked || undefined)}
		error={problemAt(`json-repeatable-${at}`)}
	/>
	{#if parent.fields?.length}
		<ul class="flex flex-col gap-2" aria-label="Fields of {named}">
			{#each parent.fields as child, i}
				{@const path = `${at}.${i}`}
				{@const label = `${named}.${child.name || 'new field'}`}
				<li class="rounded-md border border-line/60 bg-surface p-2">
					<div class="flex flex-wrap items-center gap-3">
						<Input
							id={fieldNameTarget(path)}
							aria-label="Field name, in {named}"
							autocomplete="off"
							placeholder="field_name"
							bind:value={child.name}
							readonly={!canWrite}
							error={problemAt(fieldNameTarget(path))}
							class="min-w-32 flex-1"
						/>
						<label for="field-type-{path}" class="sr-only">Type, {label}</label>
						<Select
							id="field-type-{path}"
							searchable
							options={TYPES}
							value={child.field_type}
							readonly={!canWrite}
							onvaluechange={(v) => setType(child, v)}
							error={problemAt(`field-type-${path}`)}
							class="w-36 shrink-0"
						/>
						<span class="flex shrink-0 items-center gap-1.5">
							<span class="text-xs text-faint" aria-hidden="true">Required</span>
							<Checkbox
								size="sm"
								label="Required, {label}"
								labelHidden
								checked={child.required === true}
								readonly={!canWrite}
								onchange={(checked) => (child.required = checked)}
							/>
						</span>
						{#if canWrite}
							<button
								type="button"
								onclick={() => remove(i)}
								aria-label="Remove field {label}"
								class="relative hit-area flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-faint transition-colors hover:bg-surface-2 hover:text-danger"
							>
								<Trash2 size={ICON.sm} />
							</button>
						{/if}
					</div>
					{#if child.field_type === 'text'}
						<div class="mt-2">
							<Textarea
								id="options-{path}"
								label="Options of {label}"
								hint="One value a line. Leave empty to accept any text."
								rows={2}
								value={optionsText(child)}
								readonly={!canWrite}
								oninput={(e: Event & { currentTarget: HTMLTextAreaElement }) => setOptions(child, e.currentTarget.value)}
								error={problemAt(`options-${path}`)}
							/>
						</div>
					{:else if child.field_type === 'json' && depth + 1 < MAX_FIELD_DEPTH}
						<div class="mt-2 border-l border-line ps-3">
							<NestedFields parent={child} at={path} named={label} depth={depth + 1} {canWrite} {problemAt} />
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
	{#if canWrite}
		<Button variant="outline" size="sm" class="w-fit border-dashed" onclick={add}>
			<Plus size={ICON.sm} /> Add field to {named}
		</Button>
	{/if}
</div>
