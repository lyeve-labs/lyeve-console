<script lang="ts">
	import { Alert, Autocomplete, Button, CheckboxGroup, Drawer, Input, Select } from '@lyeve-labs/ui-kit';
	import { enhance } from '#lib/enhance.ts';
	import type { Permission } from '@lyeve-labs/client';
	import FormErrors from '#lib/components/FormErrors.svelte';
	import type { Refusal } from '#lib/api/refusal.ts';
	import { tracked } from '#lib/forms.svelte.ts';
	import { unsavedEdits } from '#lib/unsaved.svelte.ts';
	import { returnFocus } from './return-focus';

	const drawerEdits = unsavedEdits();
	import {
		ACTIONS,
		ACTION_LABEL,
		ENTRY_WRITERS_ONLY,
		EXEMPT_ROLE,
		MEMBER_ONLY,
		MEMBER_ROLE,
		applies,
		conditionFor,
		conditionOf,
		conditionText,
		keepsOrganization,
		keepsOwner,
		limitsOf,
		parentFields,
		parentLabel,
		refusedByRole,
		schemaLabel,
		sharedByTenants,
		type Action,
		type RuleMatrix,
	} from './rules.svelte';

	/**
	 * The rule editor, a drawer over the matrix. The page opens it through
	 * `edit`, because the page decides which failure is old at the moment it
	 * opens. A null schema means the resource is still to be chosen.
	 */
	let {
		rules,
		open = $bindable(false),
		flowsFailed = false,
		manyTenants = false,
		error = undefined,
		refused = null,
		ondelete,
	}: {
		rules: RuleMatrix;
		open?: boolean;
		/** The flows did not answer, so a new rule can name only a schema. */
		flowsFailed?: boolean;
		/** The engine has more than one tenant, or its tenants could not be read. */
		manyTenants?: boolean;
		/** A failed save, already filtered by the page to this drawer and to after it opened. */
		error?: string;
		refused?: Refusal | null;
		/** Delete asks through the page, which owns the confirmation and the hidden delete form. */
		ondelete: (perm: Permission) => void;
	} = $props();

	let ruleTarget = $state<{ role: string; schema: string | null } | null>(null);
	let editActions = $state<string[]>([]);
	let editFieldMask = $state('');
	let editSchema = $state('');
	let editLimits = $state<string[]>([]);
	let editParent = $state('');

	const target = $derived(ruleTarget ? (ruleTarget.schema ?? editSchema) : '');
	const storedRule = $derived(ruleTarget ? rules.rule(ruleTarget.role, target) : undefined);
	const noEffect = (action: Action) => ruleTarget !== null && refusedByRole(ruleTarget.role, action, target);
	// A stored action the role cannot use stays on offer, so it can be seen and
	// removed.
	const offered = $derived(
		ACTIONS.filter((action) => applies(action, target) && (!noEffect(action) || storedRule?.actions.includes(action))),
	);
	const storedCondition = $derived(conditionOf(storedRule));
	const storedLimits = $derived(limitsOf(storedCondition));
	const limited = $derived(ruleTarget ? rules.limitable(ruleTarget.role, target) : undefined);
	// A condition the choices cannot express, or on a rule that offers none, is
	// shown and sent back as it is. Saving it as null would open every entry.
	const kept = $derived(storedCondition !== null && (!limited || !storedLimits) ? storedCondition : null);

	// A stored limit stays on offer after its content type stops supporting it,
	// so it can be seen and removed.
	const parents = $derived.by(() => {
		const fields = parentFields(limited);
		const stored = storedLimits?.parent;
		return stored && !fields.includes(stored) ? [...fields, stored] : fields;
	});
	const limitOptions = $derived([
		...(keepsOwner(limited) || storedLimits?.own
			? [
					{
						value: 'own',
						label: 'Only entries this person owns',
						description: keepsOwner(limited)
							? 'A person owns the entries they created.'
							: 'No entries match, because this content type does not record who created them.',
					},
				]
			: []),
		...(keepsOrganization(limited) || storedLimits?.organization
			? [
					{
						value: 'organization',
						label: "Only entries of this person's organization",
						description: keepsOrganization(limited)
							? 'An entry belongs to the organization its owner was in when it was created.'
							: 'No entries match, because this content type does not record organizations.',
					},
				]
			: []),
		...(parents.length > 0
			? [
					{
						value: 'parent',
						label: 'Only entries whose parent they can read',
						description: 'This limit lets a person read entries, but not create, update or delete them.',
					},
				]
			: []),
	]);
	// Another content type can be chosen after a limit was, so what is sent
	// follows what is on offer.
	const parent = $derived(parents.includes(editParent) ? editParent : (parents[0] ?? ''));
	const chosen = (limit: string) => editLimits.includes(limit) && limitOptions.some((o) => o.value === limit);
	const condition = $derived(
		kept ??
			(limited
				? conditionFor({ own: chosen('own'), organization: chosen('organization'), parent: chosen('parent') ? parent : '' })
				: null),
	);
	// Members are strangers to each other, so a rule that shows each of them
	// everyone's entries is said before it is saved.
	const opensEveryMember = $derived(
		ruleTarget?.role === MEMBER_ROLE &&
			keepsOwner(limited) &&
			condition === null &&
			['read', 'update', 'delete'].some((action) => editActions.includes(action)),
	);

	let opener: Element | null = null;

	/** Open the drawer on a role's rule for a resource, or on a new resource for null. */
	export function edit(role: string, schema: string | null) {
		opener = document.activeElement;
		const perm = schema ? rules.rule(role, schema) : undefined;
		// A new rule starts from what applies now, its parent's actions,
		// because saving it replaces them on this resource.
		editActions = perm ? [...perm.actions] : schema ? [...rules.inheritedActions(role, schema)] : [];
		editFieldMask = perm ? perm.field_mask.join(', ') : '';
		editSchema = '';
		const limits = limitsOf(conditionOf(perm));
		editLimits = [
			...(limits?.own ? ['own'] : []),
			...(limits?.organization ? ['organization'] : []),
			...(limits?.parent ? ['parent'] : []),
		];
		editParent = limits?.parent ?? '';
		ruleTarget = { role, schema };
		open = true;
	}

	/**
	 * Returning a callback replaces SvelteKit's own handling, so this one calls
	 * update() itself. Without it load never reruns: the drawer closes over a
	 * table still showing the rule the save replaced, and a failed save closes
	 * the drawer and reports nothing.
	 */
	const saveRule = tracked(() => async ({ result, update }) => {
		if (result.type !== 'failure' && result.type !== 'error') open = false;
		await update({ reset: false });
		if (result.type === 'success') returnFocus(opener);
	});
</script>

{#if ruleTarget}
	{@const role = ruleTarget.role}
	{@const schema = ruleTarget.schema}
	{@const stored = schema ? rules.rule(role, schema) : undefined}
	{@const resource = schema ?? editSchema}
	{@const inherited = rules.inheritedActions(role, resource).filter((action) => !noEffect(action as Action))}
	{@const noGrant = !offered.some((action) => editActions.includes(action)) && editFieldMask.trim() === ''}
	{@const emptyWrite = noGrant && !rules.replacesAGrant(role, resource)}
	<Drawer dirty={drawerEdits.dirty}
		bind:open
		title="Rule for {role} on {schema === null ? 'a new resource' : schemaLabel(schema)}"
	>
		<form {@attach drawerEdits.form}
			method="POST"
			action="?/upsert"
			id="rule-form"
			use:enhance={saveRule.enhance}
			class="space-y-4"
		>
			<!-- A refused save keeps the drawer open, so the reason has to be in
			     it and not behind the panel on the page. -->
			<FormErrors message={error} {refused} />
			<input type="hidden" name="drawer" value="rule" />
			<input type="hidden" name="role" value={role} />
			<input type="hidden" name="row_condition" value={JSON.stringify(condition)} />

			{#if schema === null}
				{#if flowsFailed}
					<Alert tone="warn">Could not load flows, so only content types are listed. Reload the page to try again.</Alert>
				{/if}
				<!-- The combobox posts whatever text is in its box, so the write reads
				     the chosen option instead. A typed fragment nobody picked would
				     otherwise create a rule for a schema that does not exist. -->
				<Autocomplete
					label="Resource"
					bind:value={editSchema}
					options={rules.unruledSchemas(role)}
					placeholder="Search content types and flows"
					required
				/>
				<input type="hidden" name="schema_name" value={editSchema} />
			{:else}
				<input type="hidden" name="schema_name" value={schema} />
			{/if}

			{#if resource !== '' && inherited.length > 0}
				<Alert tone="warn" title="This rule replaces the {parentLabel(resource)} on {schemaLabel(resource)}">
					{#snippet children()}
						The {parentLabel(resource)} grants {role} {inherited.join(', ')}. On {schemaLabel(resource)} only this
						rule applies, so any action you leave clear is denied there.
					{/snippet}
				</Alert>
			{/if}

			{#if !stored && rules.byDefault(role, resource)}
				<Alert tone="warn" title="This rule replaces the default for {role} on {schemaLabel(resource)}">
					{#snippet children()}
						{role} can use {schemaLabel(resource)} by default. Once you save this rule, only the actions you choose
						apply there.
					{/snippet}
				</Alert>
			{/if}

			{#if manyTenants && sharedByTenants(role, resource)}
				<Alert tone="info">This rule applies in every tenant on this engine.</Alert>
			{/if}

			{#if role === MEMBER_ROLE}
				<Alert tone="info">{MEMBER_ONLY}</Alert>
			{/if}

			<!-- The kit's group, not a hand-rolled fieldset: a bare m-0 there outranks
			     the form's space-y-4 and sets "Field mask" on the boxes. -->
			<CheckboxGroup
				name="actions"
				label="Actions allowed for {role} on {schema === null ? 'the chosen resource' : schemaLabel(schema)}"
				orientation="horizontal"
				hint={noEffect('create') ? ENTRY_WRITERS_ONLY : undefined}
				options={offered.map((action) => ({
					value: action,
					label: ACTION_LABEL[action],
					description: noEffect(action)
						? 'It has no effect for this role. Clear it to remove it.'
						: inherited.includes(action)
							? `The ${parentLabel(resource)} grants it. If you leave it clear, it is denied here.`
							: undefined
				}))}
				bind:value={editActions}
				disabled={role === EXEMPT_ROLE}
			/>

			{#if kept}
				<Alert tone="info" title="You cannot change this rule's limit here">
					Saving the rule keeps its limit to entries where {conditionText(role, kept)}.
				</Alert>
			{:else if limited && limitOptions.length > 0}
				<CheckboxGroup
					name="row_limits"
					label="Entries this rule covers"
					options={limitOptions}
					bind:value={editLimits}
					hint={limitOptions.length > 1
						? 'Leave them all clear to cover every entry. If you choose more than one, the rule covers the entries that match any of them.'
						: 'Leave it clear to cover every entry.'}
				/>
				{#if chosen('parent')}
					<Select
						id="row-parent"
						label="Parent field"
						options={parents.map((name) => ({ value: name, label: name }))}
						bind:value={() => parent, (name) => (editParent = name ?? '')}
						hint="Choose the relation that links an entry to its parent."
					/>
				{/if}
			{/if}

			{#if opensEveryMember}
				<Alert tone="warn" title="This rule covers every member's entries">
					Without a limit, each site member can use the actions you chose on every entry of {schemaLabel(resource)}, not only their own.
				</Alert>
			{/if}

			<Input
				id="field-mask"
				label="Field mask"
				name="field_mask"
				bind:value={editFieldMask}
				placeholder="secret_token, internal_notes"
				hint="Comma-separated field names, removed from read responses for this role."
			/>

			{#if emptyWrite}
				<Alert tone="warn" title="This rule would do nothing">
					{#snippet children()}
						A rule with no action and no field mask changes nothing here, but it still counts against the
						role ceiling.
					{/snippet}
				</Alert>
			{:else if noGrant}
				<Alert tone="warn" title="This rule blocks {role}">
					{#snippet children()}
						With no action selected, {role} is denied every action on {schemaLabel(resource)}.
					{/snippet}
				</Alert>
			{/if}
		</form>
		{#snippet footer()}
			<Button variant="secondary" onclick={() => (open = false)}>Cancel</Button>
			{#if stored && emptyWrite}
				<Button
					variant="danger"
					onclick={() => {
						open = false;
						ondelete(stored);
					}}
				>
					Delete
				</Button>
			{:else}
				<Button
					variant="primary"
					type="submit"
					form="rule-form"
					disabled={emptyWrite || role === EXEMPT_ROLE || (schema === null && editSchema === '')} loading={saveRule.pending}>
					{stored ? 'Save' : 'Create'}
				</Button>
			{/if}
		{/snippet}
	</Drawer>
{/if}
