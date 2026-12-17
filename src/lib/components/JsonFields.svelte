<script lang="ts" module>
	import type { SchemaField } from '@lyeve-labs/client';
	import { MAX_FIELD_DEPTH } from '#lib/schema/editor.ts';

	type Doc = Record<string, unknown>;

	const isObject = (v: unknown): v is Doc => v !== null && typeof v === 'object' && !Array.isArray(v);

	/**
	 * Whether a json field with fields can show its value as a form: nothing
	 * yet, an object, or with Repeatable a list of objects. Anything else is
	 * edited as JSON.
	 */
	export function fitsFields(field: SchemaField, value: unknown): boolean {
		if (value === undefined || value === null || value === '') return true;
		return field.repeatable ? Array.isArray(value) && value.every(isObject) : isObject(value);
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
</script>

<script lang="ts">
	import { Button, Checkbox, DatePicker, DateTimePicker, Input, SortableList } from '@lyeve-labs/ui-kit';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import { ICON } from '#lib/icon.ts';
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
	const rows = $derived(items.map((_, i) => ({ id: ids[i] ?? `pending-${i}`, label: `Item ${i + 1}` })));

	function addItem() {
		ids = [...ids, newId()];
		onchange([...items, {}]);
	}

	function removeItem(i: number) {
		ids = ids.filter((_, j) => j !== i);
		onchange(items.filter((_, j) => j !== i));
	}

	function moveItem(from: number, to: number, order: { id: string }[]) {
		ids = order.map((r) => r.id);
		const next = [...items];
		const [moved] = next.splice(from, 1);
		next.splice(to, 0, moved);
		onchange(next);
	}
</script>

{#snippet object(obj: unknown, at: string, set: (next: Doc) => void)}
	<div class="flex min-w-0 flex-1 flex-col gap-3">
		{#each field.fields ?? [] as child (child.name)}
			{@const p = `${at}.${child.name}`}
			{@const v = isObject(obj) ? obj[child.name] : undefined}
			{@const cid = controlId(idBase, p)}
			{@const label = labelOf(child)}
			{@const error = pathErrors[p]}
			{@const put = (next: unknown) => set(withKey(obj, child.name, next))}
			{#if nestsForm(child, depth) && fitsFields(child, v)}
				<fieldset class="flex min-w-0 flex-col gap-3 border-l border-line ps-3">
					<legend class="mb-2 text-sm font-medium text-fg">{label}</legend>
					<JsonFields field={child} value={v} onchange={put} path={p} depth={depth + 1} idBase={idBase} {pathErrors} />
				</fieldset>
			{:else if child.field_type === 'json'}
				<JsonDraftField kind="json" id={cid} {label} value={v} onchange={put} required={child.required} {error} />
			{:else if child.options?.length}
				<OptionsChoice
					field={child}
					id={cid}
					{label}
					{error}
					bind:value={() => (v === undefined || v === null ? '' : String(v)), (next: string) => put(next || undefined)}
				/>
			{:else if child.field_type === 'boolean'}
				<Checkbox
					id={cid}
					{label}
					{error}
					checked={v === true}
					onchange={(checked: boolean) => put(checked)}
				/>
			{:else if child.field_type === 'number' || child.field_type === 'integer' || child.field_type === 'decimal'}
				<JsonDraftField kind="number" id={cid} {label} value={v} onchange={put} required={child.required} {error} />
			{:else if child.field_type === 'date'}
				<DatePicker
					id={cid}
					{label}
					{error}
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
					type={child.field_type === 'email' ? 'email' : child.field_type === 'url' ? 'url' : 'text'}
					required={child.required}
					autocomplete="off"
					bind:value={() => (v === undefined || v === null ? '' : String(v)), (next: string) => put(next)}
				/>
			{/if}
		{/each}
	</div>
{/snippet}

{#if field.repeatable}
	<div class="flex flex-col gap-3">
		{#if items.length === 0}
			<p class="text-sm text-faint">No items yet.</p>
		{:else}
			<SortableList label="Items of {labelOf(field)}" items={rows} onmove={(m) => moveItem(m.from, m.to, m.items)}>
				{#snippet row(item, i)}
					<div class="flex min-w-0 flex-1 items-start gap-2 py-2" data-testid="json-item">
						{@render object(items[i], `${path}[${i}]`, (next) => onchange(items.map((x, j) => (j === i ? next : x))))}
						<Button variant="ghost" size="sm" aria-label="Remove {item.label.toLowerCase()}" onclick={() => removeItem(i)}>
							<Trash2 size={ICON.sm} />
						</Button>
					</div>
				{/snippet}
			</SortableList>
		{/if}
		<div>
			<Button variant="secondary" size="sm" onclick={addItem}>
				<Plus size={ICON.sm} /> Add item
			</Button>
		</div>
	</div>
{:else}
	{@render object(value, path, (next) => onchange(next))}
{/if}
