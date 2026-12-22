<script lang="ts" module>
	import type { SchemaField } from '@lyeve-labs/client';
	import { MAX_FIELD_DEPTH } from '#lib/schema/editor.ts';
	import { parseError } from './JsonFieldEditor.svelte';

	type Doc = Record<string, unknown>;

	const isObject = (v: unknown): v is Doc => v !== null && typeof v === 'object' && !Array.isArray(v);

	/** Whether obj holds only keys that fields of field declare, which the engine requires of every write. */
	function declaredOnly(field: SchemaField, obj: Doc): boolean {
		const names = new Set((field.fields ?? []).map((f) => f.name));
		return Object.keys(obj).every((k) => names.has(k));
	}

	/**
	 * Whether a json field with fields can show its value as a form: nothing
	 * yet, an object holding only its fields, or with Repeatable a list of
	 * such objects. Anything else is edited as JSON, where a key the engine
	 * refuses can be seen and removed. A field inside that does not fit is
	 * edited as JSON inside the form.
	 */
	export function fitsFields(field: SchemaField, value: unknown): boolean {
		if (value === undefined || value === null || value === '') return true;
		if (field.repeatable) return Array.isArray(value) && value.every((v) => isObject(v) && declaredOnly(field, v));
		return isObject(value) && declaredOnly(field, value);
	}

	/** Whether the entry form draws a json field's value, held as JSON text, as a form of its fields. */
	export function jsonFormDrawn(field: SchemaField, value: unknown): boolean {
		if (field.field_type !== 'json' || !field.fields?.length) return false;
		const text = typeof value === 'string' ? value : value === null || value === undefined ? '' : JSON.stringify(value);
		if (text.trim() === '') return true;
		return parseError(text) === null && fitsFields(field, JSON.parse(text));
	}

	/** Whether a field inside a json field at depth shows its own fields as a form. */
	export function nestsForm(child: SchemaField, depth: number): boolean {
		return child.field_type === 'json' && (child.fields?.length ?? 0) > 0 && depth + 1 < MAX_FIELD_DEPTH;
	}

	/**
	 * The path of every control the form draws for a json field's value, as the
	 * engine names a refusal: address.city, or lines[2].sku in a list.
	 */
	export function controlPaths(field: SchemaField, value: unknown, path: string, depth: number): Set<string> {
		const out = new Set<string>();
		const objects = field.repeatable
			? (Array.isArray(value) ? value : []).map((item, i) => [`${path}[${i}]`, item] as const)
			: [[path, value] as const];
		for (const [at, obj] of objects) {
			for (const child of field.fields ?? []) {
				const p = `${at}.${child.name}`;
				const v = isObject(obj) ? obj[child.name] : undefined;
				if (nestsForm(child, depth) && fitsFields(child, v)) {
					for (const q of controlPaths(child, v, p, depth + 1)) out.add(q);
				} else {
					out.add(p);
				}
			}
		}
		return out;
	}

	/** A control's id from its path, so lines[2].sku is field-lines-2-sku. */
	export const controlId = (base: string, path: string) =>
		`${base}-${path.replace(/[^A-Za-z0-9_]+/g, '-').replace(/-$/, '')}`;

	/** What one item of a list is called, from the list's label: Lines holds lines, Addresses addresses. */
	export function itemNoun(label: string): string {
		if (/ies$/i.test(label)) return label.slice(0, -3) + 'y';
		if (/(ss|x|ch|sh)es$/i.test(label)) return label.slice(0, -2);
		if (/[^s]s$/i.test(label)) return label.slice(0, -1);
		return 'Item';
	}
</script>

<script lang="ts">
	import { tick } from 'svelte';
	import { Button, Checkbox, DatePicker, DateTimePicker, Input, SortableList, motion } from '@lyeve-labs/ui-kit';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import { ICON } from '#lib/icon.ts';
	import { focusControl } from '#lib/focus-control.ts';
	import { datetimeInput, datetimeStored } from '#lib/utils/content-form.ts';
	import { humanizeFieldName } from '#lib/utils/entry-identity.ts';
	import JsonDraftField from './JsonDraftField.svelte';
	import JsonFields from './JsonFields.svelte';
	import OptionsChoice from './OptionsChoice.svelte';

	/**
	 * The fields of a json field as a form, or with Repeatable a list of such
	 * forms that can be added, removed and put in order. A field inside takes
	 * the control its type takes on the entry form, and holds the JSON kind
	 * the engine checks it against: a string, a number or a boolean. A value
	 * the operator does not touch is passed on as it was read.
	 */
	let {
		field,
		value,
		onchange,
		path,
		depth,
		idBase,
		pathErrors = {},
		suffix = '',
		onrestructure = () => {},
	}: {
		/** A json field with fields. */
		field: SchemaField;
		/** Its value: nothing yet, an object, or a list of objects. */
		value: unknown;
		/** The new value. Undefined once a list or object is emptied of everything. */
		onchange: (next: unknown) => void;
		/** Its path as the engine names a refusal. */
		path: string;
		/** Its level, 1 for a field of the content type. */
		depth: number;
		idBase: string;
		/** Each refusal of a value inside, by its path. */
		pathErrors?: Record<string, string>;
		/** Added to each control's name, such as ", line 3", so the controls of two items never share one. */
		suffix?: string;
		/** Called when an item is added, removed or moved, which moves every path below it. */
		onrestructure?: () => void;
	} = $props();

	function labelOf(f: SchemaField): string {
		const words = humanizeFieldName(f.name);
		return words.charAt(0) + words.slice(1).toLowerCase();
	}

	/** obj with name set to v, or without name when v is empty. */
	function withKey(obj: unknown, name: string, v: unknown): Doc {
		const next: Doc = isObject(obj) ? { ...obj } : {};
		if (v === undefined || v === '') delete next[name];
		else next[name] = v;
		return next;
	}

	const noun = $derived(itemNoun(labelOf(field)));

	// Each item keeps an id of its own, so its controls move with it when the
	// list is put in another order.
	const items = $derived(field.repeatable && Array.isArray(value) ? (value as Doc[]) : []);
	let nextId = 0;
	const newId = () => `item-${nextId++}`;
	// svelte-ignore state_referenced_locally
	let ids = $state<string[]>(items.map(() => newId()));
	$effect.pre(() => {
		if (ids.length !== items.length) ids = items.map((_, i) => ids[i] ?? newId());
	});
	const rows = $derived(items.map((_, i) => ({ id: ids[i] ?? `pending-${i}`, label: `${noun} ${i + 1}` })));

	/** The item the operator removed last, which Undo puts back where it was. */
	let removed = $state<{ item: Doc; id: string; index: number } | null>(null);
	let list: HTMLDivElement | undefined = $state();

	function addItem() {
		removed = null;
		ids = [...ids, newId()];
		onrestructure();
		onchange([...items, {}]);
	}

	/**
	 * Moves focus into the item now at index, or to the add button when none
	 * is left there. The item is found by its id, because a removed item stays
	 * in the list, inert, while it fades out.
	 */
	async function focusItem(index: number) {
		await tick();
		const id = ids[index];
		const left = id === undefined ? undefined : list?.querySelector(`[data-item="${id}"]`);
		focusControl(left ?? list?.querySelector('[data-add-item] button'));
	}

	function removeItem(i: number) {
		removed = { item: items[i], id: ids[i], index: i };
		ids = ids.filter((_, j) => j !== i);
		onrestructure();
		onchange(items.filter((_, j) => j !== i));
		void focusItem(i);
	}

	function undoRemove() {
		if (!removed) return;
		const { item, id, index } = removed;
		removed = null;
		const at = Math.min(index, items.length);
		ids = [...ids.slice(0, at), id, ...ids.slice(at)];
		onrestructure();
		onchange([...items.slice(0, at), item, ...items.slice(at)]);
		void focusItem(at);
	}

	function moveItem(from: number, to: number, order: { id: string }[]) {
		removed = null;
		ids = order.map((r) => r.id);
		const next = [...items];
		const [moved] = next.splice(from, 1);
		next.splice(to, 0, moved);
		onrestructure();
		onchange(next);
	}
</script>

<!-- Each control carries its name with the item it belongs to, read by a
     screen reader, and shows the field's own label above it. -->
{#snippet caption(child: SchemaField)}
	<span class="text-sm font-medium text-fg" aria-hidden="true">
		{labelOf(child)}{#if child.required}<span class="text-danger ms-0.5">*</span>{/if}
	</span>
{/snippet}

{#snippet object(obj: unknown, at: string, set: (next: Doc) => void, named: string)}
	<div class="flex min-w-0 flex-1 flex-col gap-3">
		{#each field.fields ?? [] as child (child.name)}
			{@const p = `${at}.${child.name}`}
			{@const v = isObject(obj) ? obj[child.name] : undefined}
			{@const cid = controlId(idBase, p)}
			{@const label = `${labelOf(child)}${named}`}
			{@const error = pathErrors[p]}
			{@const hint = child.help_text?.trim() || undefined}
			{@const put = (next: unknown) => set(withKey(obj, child.name, next))}
			{#if nestsForm(child, depth) && fitsFields(child, v)}
				<fieldset class="flex min-w-0 flex-col gap-3 border-l border-line ps-3">
					<legend class="mb-2 text-sm font-medium text-fg">{labelOf(child)}</legend>
					{#if hint}<p class="text-xs text-muted">{hint}</p>{/if}
					<JsonFields
						field={child}
						value={v}
						onchange={put}
						path={p}
						depth={depth + 1}
						{idBase}
						{pathErrors}
						suffix={named}
						{onrestructure}
					/>
				</fieldset>
			{:else}
				<div class="flex min-w-0 flex-col gap-1.5">
					{@render caption(child)}
					{#if child.field_type === 'json'}
						<JsonDraftField kind="json" id={cid} {label} {hint} value={v} onchange={put} required={child.required} {error} class="[&_label]:sr-only" />
					{:else if child.options?.length}
						<OptionsChoice
							field={child}
							id={cid}
							{label}
							labelHidden
							{error}
							{hint}
							bind:value={() => (v === undefined || v === null ? '' : String(v)), (next: string) => put(next || undefined)}
						/>
					{:else if child.field_type === 'boolean'}
						<Checkbox id={cid} {label} labelHidden {error} {hint} checked={v === true} onchange={(checked: boolean) => put(checked)} />
					{:else if child.field_type === 'number' || child.field_type === 'integer' || child.field_type === 'decimal'}
						<JsonDraftField kind="number" id={cid} {label} {hint} value={v} onchange={put} required={child.required} {error} class="[&_label]:sr-only" />
					{:else if child.field_type === 'date'}
						<DatePicker
							id={cid}
							{label}
							{error}
							{hint}
							class="[&_label]:sr-only"
							required={child.required}
							bind:value={() => (typeof v === 'string' ? v : ''), (next: string) => put(next || undefined)}
						/>
					{:else if child.field_type === 'datetime'}
						{@const shown = typeof v === 'string' && v ? datetimeInput(v) : ''}
						<!-- A value the operator leaves alone stays as it was read, so a
						     stored fraction finer than the picker shows is kept. -->
						<DateTimePicker
							id={cid}
							{label}
							{error}
							{hint}
							class="[&_label]:sr-only"
							required={child.required}
							seconds={/T\d{2}:\d{2}:\d{2}/.test(shown)}
							bind:value={() => shown.replace(/\.\d+$/, ''), (next: string) => {
								if (next === shown.replace(/\.\d+$/, '')) return;
								put(next ? datetimeStored(next) : undefined);
							}}
						/>
					{:else}
						<Input
							id={cid}
							{label}
							{error}
							{hint}
							class="[&_label]:sr-only"
							type={child.field_type === 'email' ? 'email' : child.field_type === 'url' ? 'url' : 'text'}
							required={child.required}
							autocomplete="off"
							bind:value={() => (v === undefined || v === null ? '' : String(v)), (next: string) => put(next)}
						/>
					{/if}
				</div>
			{/if}
		{/each}
	</div>
{/snippet}

{#if field.repeatable}
	<div class="flex flex-col gap-3" bind:this={list}>
		{#if items.length === 0}
			<p class="text-sm text-faint">No {labelOf(field).toLowerCase()} yet.</p>
		{:else}
			<SortableList label="{labelOf(field)}{suffix}" items={rows} onmove={(m) => moveItem(m.from, m.to, m.items)}>
				{#snippet row(item, i)}
					<fieldset class="flex min-w-0 flex-1 items-start gap-2 py-2" data-testid="json-item" data-item={item.id}>
						<legend class="sr-only">{item.label}{suffix}</legend>
						<div class="flex min-w-0 flex-1 flex-col gap-2">
							<span class="text-sm font-medium text-muted" aria-hidden="true">{item.label}</span>
							{@render object(
								items[i],
								`${path}[${i}]`,
								(next) => onchange(items.map((x, j) => (j === i ? next : x))),
								`${suffix}, ${item.label.toLowerCase()}`,
							)}
						</div>
						<Button variant="ghost" size="sm" aria-label="Remove {item.label.toLowerCase()}{suffix}" onclick={() => removeItem(i)}>
							<Trash2 size={ICON.sm} />
						</Button>
					</fieldset>
				{/snippet}
			</SortableList>
		{/if}
		{#if removed}
			<div class="flex items-center gap-2 text-sm text-muted" role="status" transition:motion.fade>
				<span>{noun} {removed.index + 1} removed.</span>
				<Button variant="ghost" size="sm" onclick={undoRemove}>Undo</Button>
			</div>
		{/if}
		<div data-add-item>
			<Button variant="secondary" size="sm" onclick={addItem}>
				<Plus size={ICON.sm} /> Add {noun.toLowerCase()}
			</Button>
		</div>
	</div>
{:else}
	{@render object(value, path, (next) => onchange(next), suffix)}
{/if}
