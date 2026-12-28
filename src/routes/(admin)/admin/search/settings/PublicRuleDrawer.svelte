<script lang="ts">
	import {
		Alert,
		Button,
		CheckboxGroup,
		Drawer,
		MultiSelect,
		RadioGroup,
		SectionHeading,
		Select,
		Textarea,
	} from '@lyeve-labs/ui-kit';
	import { tick } from 'svelte';
	import { refreshAll } from '$app/navigation';
	import type { Schema } from '@lyeve-labs/client';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import { enhance } from '#lib/enhance.ts';
	import { ICON } from '#lib/icon.ts';
	import FormErrors from '#lib/components/FormErrors.svelte';
	import { MAX_CONDITIONS, valuesText, type PublicRule } from '#lib/api/public-search.ts';
	import type { Refusal } from '#lib/api/refusal.ts';
	import { tracked } from '#lib/forms.svelte.ts';
	import { unsavedEdits } from '#lib/unsaved.svelte.ts';

	/** The rule of one public content type, opened through `edit`. */
	let {
		late = $bindable(false),
		permissionsAvailable,
		canEditPermissions = false,
		error = undefined,
		fields: fieldErrors = {},
		refused = null,
	}: {
		/** The last failed save ended after its drawer closed, so the page shows it. */
		late?: boolean;
		permissionsAvailable: boolean;
		canEditPermissions?: boolean;
		/** A failed save, already filtered by the page to this drawer and to after it opened. */
		error?: string;
		fields?: Record<string, string>;
		refused?: Refusal | null;
	} = $props();

	const drawerEdits = unsavedEdits();
	let open = $state(false);

	interface Row {
		key: number;
		field: string;
		values: string[];
		/** What the reader types for a text field, one value on each line. */
		text: string;
		/** A stored value its control cannot show, so the row is kept as it is. */
		kept: boolean;
	}

	let type = $state.raw<Schema | null>(null);
	let stored = $state.raw<PublicRule | null>(null);
	let source = $state('all');
	let chosen = $state<string[]>([]);
	let rows = $state<Row[]>([]);
	let nextKey = 0;
	let opener: Element | null = null;
	/** Counts the openings, so a save that ends late knows its drawer is gone. */
	let opening = 0;
	let addRow = $state<HTMLElement>();

	const publicFields = $derived((type?.fields ?? []).filter((f) => !f.private && !f.system));
	const fieldOf = (name: string) => publicFields.find((f) => f.name === name);
	const kindOf = (name: string) => {
		const field = fieldOf(name);
		if (field?.field_type === 'boolean') return 'boolean';
		return field?.options?.length ? 'options' : 'text';
	};
	const titleIsPrivate = $derived((type?.fields ?? []).some((f) => f.name === 'title' && f.private));

	// A stored name the content type no longer offers stays on the list, so it
	// can be seen and removed.
	const fieldOptions = $derived(
		[...new Set([...publicFields.map((f) => f.name).filter((n) => n !== 'title'), ...(stored?.fields ?? [])])].map((n) => ({ value: n, label: n })),
	);
	const conditionNames = $derived([
		...new Set([
			...publicFields.filter((f) => f.field_type === 'text' || f.field_type === 'boolean').map((f) => f.name),
			...Object.keys(stored?.condition ?? {}),
		]),
	]);
	const conditionOptions = (row: Row) =>
		conditionNames.filter((n) => n === row.field || !rows.some((r) => r.field === n)).map((n) => ({ value: n, label: n }));

	const storedValues = (field: string) => (stored && Object.hasOwn(stored.condition, field) ? stored.condition[field] : []);
	const valueOptions = (row: Row) =>
		[...new Set([...(fieldOf(row.field)?.options ?? []), ...storedValues(row.field)])].map((v) => ({ value: v, label: v }));

	const valuesOf = (row: Row) =>
		row.kept || kindOf(row.field) !== 'text' ? row.values : [...new Set(row.text.split('\n').filter((line) => line.trim() !== ''))];

	const posted = $derived(
		JSON.stringify({ source, fields: chosen, conditions: rows.map((row) => ({ field: row.field, values: valuesOf(row) })) }),
	);

	const sources = $derived([
		{ value: 'all', label: 'Every field', description: 'Visitors can find every published entry. Private fields are never matched.' },
		{ value: 'search', label: 'Only what you choose', description: 'Choose the fields a search matches and the entries it finds.' },
		{
			value: 'permissions',
			label: 'What visitors can read',
			description: permissionsAvailable
				? 'Follows the @anonymous rule on the Permissions page. A field you add later can be searched until you mask it there.'
				: 'Permission rules for visitors are not available on this engine.',
			disabled: !permissionsAvailable && stored?.source !== 'permissions',
		},
	]);

	/** Opens the drawer on a content type's stored rule. */
	export function edit(of: Schema, rule: PublicRule) {
		opener = document.activeElement;
		opening++;
		type = of;
		stored = rule;
		source = rule.source;
		chosen = [...(rule.fields ?? [])];
		rows = Object.entries(rule.condition ?? {}).map(([field, values]) => ({
			key: nextKey++,
			field,
			values: [...values],
			text: values.join('\n'),
			kept: values.some((v) =>
				kindOf(field) === 'boolean' ? v !== 'true' && v !== 'false' : v.trim() === '' || /[\r\n]/.test(v),
			),
		}));
		open = true;
	}

	function changeField(row: Row, field: string) {
		row.field = field;
		row.values = [];
		row.text = '';
		row.kept = false;
	}

	async function deleteRow(row: Row) {
		rows = rows.filter((r) => r.key !== row.key);
		await tick();
		addRow?.querySelector('button')?.focus();
	}

	const save = tracked(() => {
		const sentFrom = opening;
		return async ({ result, update }) => {
			// The reader may have closed this drawer, and opened another, before
			// the answer came. Neither is this save's to close.
			const stillOpen = open && opening === sentFrom;
			if (result.type === 'failure') {
				late = !stillOpen;
				await update({ reset: false });
				return;
			}
			if (stillOpen) open = false;
			// An ended session or a dropped connection fails the read as well,
			// and that would replace the error page this result shows.
			if (result.type !== 'success') {
				await update({ reset: false });
				return;
			}
			// Applying a success moves the focus to the body. The data is read
			// first, because the reader can open another drawer in that time.
			await refreshAll();
			const focus = stillOpen && !open ? opener : document.activeElement;
			await update({ reset: false, refreshAll: false });
			if (focus instanceof HTMLElement) focus.focus();
		};
	});
</script>

{#if type}
	<Drawer dirty={drawerEdits.dirty} bind:open title="Public search of {type.name}">
		<form {@attach drawerEdits.form} method="POST" action="?/publicRule" id="public-rule-form" class="flex flex-col gap-4" use:enhance={save.enhance}>
			<FormErrors message={error} fields={fieldErrors} {refused} />
			<input type="hidden" name="schema" value={type.name} />
			<input type="hidden" name="rule" value={posted} />

			<RadioGroup label="What a visitor's search matches" options={sources} bind:value={source} />

			{#if source === 'permissions' && canEditPermissions}
				<div><Button variant="secondary" size="sm" href="/admin/settings/permissions">Open Permissions</Button></div>
			{:else if source === 'search'}
				<MultiSelect
					id="rule-fields"
					label="Fields"
					hint={titleIsPrivate ? 'Results also show the tags, and a search may match them.' : 'A search always matches the title too. Results also show the tags, and a search may match them.'}
					placeholder="Choose fields"
					searchable
					options={fieldOptions}
					bind:value={chosen}
				/>

				<SectionHeading level={3}>Conditions</SectionHeading>
				<p class="text-xs text-muted">Visitors find only the entries that meet every condition. With no condition, they find every published entry.</p>
				{#each rows as row, i (row.key)}
					<div class="flex flex-col gap-3 rounded-md border border-line p-3">
						<Select
							id="condition-field-{row.key}"
							label="Field"
							placeholder="Choose a field"
							options={conditionOptions(row)}
							error={row.field === '' || row.field === '__proto__' ? fieldErrors[`field-${i}`] : undefined}
							bind:value={() => row.field, (name) => changeField(row, name ?? '')}
						/>
						{#if row.kept}
							<Alert tone="info">This condition allows {valuesText(row.values)}, which you cannot edit here. Saving keeps it.</Alert>
						{:else if row.field !== '' && kindOf(row.field) === 'boolean'}
							<CheckboxGroup
								label="Values"
								orientation="horizontal"
								options={[{ value: 'true', label: 'True' }, { value: 'false', label: 'False' }]}
								error={valuesOf(row).length === 0 ? fieldErrors[`values-${i}`] : undefined}
								bind:value={row.values}
							/>
						{:else if row.field !== '' && kindOf(row.field) === 'options'}
							<MultiSelect
								id="condition-values-{row.key}"
								label="Values"
								placeholder="Choose values"
								options={valueOptions(row)}
								error={valuesOf(row).length === 0 ? fieldErrors[`values-${i}`] : undefined}
								bind:value={row.values}
							/>
						{:else if row.field !== ''}
							<Textarea
								id="condition-values-{row.key}"
								label="Values"
								hint="Enter one value on each line. An entry matches when its field is exactly one of them."
								rows={3}
								error={valuesOf(row).length === 0 ? fieldErrors[`values-${i}`] : undefined}
								bind:value={row.text}
							/>
						{/if}
						<div>
							<Button variant="ghost" size="sm" aria-label={row.field ? `Delete the condition on ${row.field}` : 'Delete the empty condition'} onclick={() => deleteRow(row)}>
								<Trash2 size={ICON.sm} /> Delete
							</Button>
						</div>
					</div>
				{/each}
				{#if rows.length < Math.min(MAX_CONDITIONS, conditionNames.length)}
					<div bind:this={addRow}>
						<Button variant="secondary" size="sm" onclick={() => rows.push({ key: nextKey++, field: '', values: [], text: '', kept: false })}>
							<Plus size={ICON.sm} /> Add condition
						</Button>
					</div>
				{/if}
			{/if}
		</form>
		{#snippet footer()}
			<Button variant="secondary" onclick={() => (open = false)}>Cancel</Button>
			<Button variant="primary" type="submit" form="public-rule-form" loading={save.pending}>Save</Button>
		{/snippet}
	</Drawer>
{/if}
