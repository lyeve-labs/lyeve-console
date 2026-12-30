<script lang="ts">
	import { Button, Drawer, Dropdown, EmptyState, Input, PageShell, Pagination, Table, toast } from '@lyeve-labs/ui-kit';
	import BriefcaseBusiness from '@lucide/svelte/icons/briefcase-business';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import type { SubmitFunction } from '$app/forms';
	import FormErrors from '#lib/components/FormErrors.svelte';
	import GateNotice from '#lib/components/GateNotice.svelte';
	import { enhance } from '#lib/enhance.ts';
	import { confirmed, drawerFailure, fieldErrors, tracked } from '#lib/forms.svelte.ts';
	import { formatCount, formatDate, plural } from '#lib/format.ts';
	import { ICON } from '#lib/icon.ts';
	import { pageHref, pageNumber } from '#lib/api/list.ts';
	import type { Organization } from '#lib/api/organizations.ts';
	import { formRefusal } from '#lib/api/refusal.ts';
	import { RAISE_PINNED_CELL } from '#lib/pinned-cell.ts';
	import { unsavedEdits } from '#lib/unsaved.svelte.ts';
	import type { ActionData, PageData } from './$types';
	import { ORGANIZATIONS_ABSENT } from './access';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const drawerEdits = unsavedEdits();

	type Failure = { action?: string; error?: string } | null;
	const failure = drawerFailure(() => form as Failure, ['create', 'rename']);
	const errors = $derived(fieldErrors(failure.drawer));

	// One drawer for both writes: a null target is a new organization.
	let open = $state(false);
	let renaming = $state<Organization | null>(null);
	let name = $state('');

	function openDrawer(target: Organization | null) {
		failure.opened();
		renaming = target;
		name = target?.name ?? '';
		open = true;
	}

	const save = tracked(() => {
		const done = `${name.trim()} ${renaming ? 'saved' : 'created'}.`;
		return async ({ result, update }) => {
			if (result.type !== 'failure' && result.type !== 'error') open = false;
			await update({ reset: false });
			if (result.type === 'success') toast.success(done);
		};
	});

	// Each row's delete form, which the row menu submits.
	const deleteForms: Record<string, HTMLFormElement | undefined> = $state({});

	function askDelete(organization: Organization): SubmitFunction {
		// The count may be old, so a delete with accounts still goes to the
		// engine, which refuses it while one is there.
		const held = organization.accounts;
		const detail =
			held > 0
				? `Remove its ${formatCount(held)} ${plural(held, 'account')} first. An organization with accounts cannot be deleted.`
				: 'Entries that belong to it are kept. This cannot be undone.';
		return confirmed(`Delete ${organization.name}?`, detail, {
			confirmLabel: 'Delete',
			success: `${organization.name} deleted.`,
		});
	}

	function rowActions(organization: Organization) {
		return [
			{ label: 'Rename', icon: Pencil, onclick: () => openDrawer(organization) },
			{ label: 'Delete', icon: Trash2, variant: 'danger' as const, onclick: () => deleteForms[organization.id]?.requestSubmit() },
		];
	}
</script>

{#snippet newOrganization(variant: 'primary' | 'secondary')}
	<Button {variant} size="sm" onclick={() => openDrawer(null)}><Plus size={ICON.sm} /> New organization</Button>
{/snippet}

<PageShell title="Organizations" description="Group accounts into organizations, so a permission rule can share an organization's entries with its accounts." width="wide">
	{#snippet actions()}
		{#if data.organizations.ok}{@render newOrganization('primary')}{/if}
	{/snippet}

	<FormErrors message={failure.page?.error} refused={formRefusal(failure.page)} />

	{#if !data.organizations.ok}
		<GateNotice level={2} gate={data.organizations.gate} title="Organizations" absent={ORGANIZATIONS_ABSENT} />
	{:else if data.organizations.value.rows.length === 0}
		<EmptyState level={2} title="No organizations yet" description="Create one for each group of accounts that shares entries.">
			{#snippet iconSnippet()}<BriefcaseBusiness size={ICON.lg} />{/snippet}
			{#snippet action()}{@render newOrganization('secondary')}{/snippet}
		</EmptyState>
	{:else}
		<Table actions label="Organizations" class={RAISE_PINNED_CELL}>
			<thead>
				<tr>
					<th scope="col">Name</th>
					<th scope="col">Accounts</th>
					<th scope="col" class="max-sm:hidden">Created</th>
					<th scope="col">Actions</th>
				</tr>
			</thead>
			<tbody>
				{#each data.organizations.value.rows as organization (organization.id)}
					<tr>
						<td>
							<a href="/admin/organizations/{organization.id}" class="relative hit-area break-words text-fg transition-colors hover:text-brand">{organization.name}</a>
						</td>
						<td class="tabular-nums">{formatCount(organization.accounts)}</td>
						<td data-cell="nowrap" class="text-xs text-faint max-sm:hidden">{formatDate(organization.created_at)}</td>
						<td>
							<div class="flex items-center justify-end">
								<Dropdown items={rowActions(organization)}>
									{#snippet trigger({ toggle, attrs })}
										<Button variant="ghost" size="sm" aria-label="Actions for {organization.name}" {...attrs} onclick={toggle}>
											<Ellipsis size={ICON.sm} />
										</Button>
									{/snippet}
								</Dropdown>
								<form method="post" action="?/delete" class="hidden" bind:this={deleteForms[organization.id]} use:enhance={askDelete(organization)}>
									<input type="hidden" name="id" value={organization.id} />
								</form>
							</div>
						</td>
					</tr>
				{/each}
			</tbody>
		</Table>
		<Pagination
			page={pageNumber(data.offset, data.limit)}
			perPage={data.limit}
			count={data.organizations.value.rows.length}
			total={data.organizations.value.total}
			noun="organizations"
			href={pageHref('/admin/organizations', data.limit)}
		/>
	{/if}
</PageShell>

<Drawer dirty={drawerEdits.dirty} bind:open title={renaming ? `Rename ${renaming.name}` : 'New organization'}>
	<form
		{@attach drawerEdits.form}
		method="post"
		action={renaming ? '?/rename' : '?/create'}
		id="organization-form"
		use:enhance={save.enhance}
		class="flex flex-col gap-4"
	>
		<FormErrors message={failure.drawer?.error} fields={errors} refused={formRefusal(failure.drawer)} />
		{#if renaming}<input type="hidden" name="id" value={renaming.id} />{/if}
		<Input id="organization-name" name="name" label="Name" placeholder="Acme Corp" required autocomplete="off" bind:value={name} error={errors.name} />
	</form>
	{#snippet footer()}
		<Button variant="secondary" onclick={() => (open = false)}>Cancel</Button>
		<Button variant="primary" type="submit" form="organization-form" loading={save.pending}>{renaming ? 'Save' : 'Create'}</Button>
	{/snippet}
</Drawer>
