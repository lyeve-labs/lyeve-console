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
	import type { Schema } from '@lyeve-labs/client';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import { enhance } from '#lib/enhance.ts';
	import { ICON } from '#lib/icon.ts';
	import FormErrors from '#lib/components/FormErrors.svelte';
	import { MAX_CONDITIONS, type PublicRule } from '#lib/api/public-search.ts';
	import type { Refusal } from '#lib/api/refusal.ts';
	import { tracked } from '#lib/forms.svelte.ts';
	import { unsavedEdits } from '#lib/unsaved.svelte.ts';

	/** The rule of one public content type, opened through `edit`. */
	let {
		open = $bindable(false),
		permissionsAvailable,
		canEditPermissions = false,
		error = undefined,
		fields: fieldErrors = {},
		refused = null,
	}: {
		open?: boolean;
		permissionsAvailable: boolean;
		canEditPermissions?: boolean;
		/** A failed save, already filtered by the page to this drawer and to after it opened. */
		error?: string;
		fields?: Record<string, string>;
		refused?: Refusal | null;
	} = $props();

	const drawerEdits = unsavedEdits();

	interface Row {
		key: number;
		field: string;
		values: string[];
		/** What the reader types for a text field, one value on each line. */
		text: string;
		/** A stored value a line cannot show, so the row is kept as it is. */
		kept: boolean;
	}

	let type = $state.raw<Schema | null>(null);
	let stored = $state.raw<PublicRule | null>(null);
	let source = $state('all');
	let chosen = $state<string[]>([]);
	let rows = $state<Row[]>([]);
	let nextKey = 0;
	let opener: Element | null = null;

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

	const valueOptions = (row: Row) =>
		[...new Set([...(fieldOf(row.field)?.options ?? []), ...(stored?.condition[row.field] ?? [])])].map((v) => ({ value: v, label: v }));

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
		type = of;
		stored = rule;
		source = rule.source;
		chosen = [...(rule.fields ?? [])];
		rows = Object.entries(rule.condition ?? {}).map(([field, values]) => ({
			key: nextKey++,
			field,
			values: [...values],
			text: values.join('\n'),
			kept: values.some((v) => v.trim() === '' || /[\r\n]/.test(v)),
		}));
		open = true;
	}

	function changeField(row: Row, field: string) {
		row.field = field;
		row.values = [];
		row.text = '';
		row.kept = false;
	}

	const save = tracked(() => async ({ result, update }) => {
		if (result.type !== 'failure') open = false;
		await update({ reset: false });
		if (result.type === 'success' && opener instanceof HTMLElement) opener.focus();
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
					hint={titleIsPrivate ? 'A search always matches the tags too.' : 'A search always matches the title and the tags too.'}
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
							error={row.field === '' ? fieldErrors[`field-${i}`] : undefined}
							bind:value={() => row.field, (name) => changeField(row, name ?? '')}
						/>
						{#if row.kept}
							<Alert tone="info">This condition has an empty value or one with a line break, which you cannot edit here. Saving keeps it.</Alert>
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
							<Button variant="ghost" size="sm" aria-label={row.field ? `Delete the condition on ${row.field}` : 'Delete the empty condition'} onclick={() => (rows = rows.filter((r) => r.key !== row.key))}>
								<Trash2 size={ICON.sm} /> Delete
							</Button>
						</div>
					</div>
				{/each}
				{#if rows.length < Math.min(MAX_CONDITIONS, conditionNames.length)}
					<div>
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
