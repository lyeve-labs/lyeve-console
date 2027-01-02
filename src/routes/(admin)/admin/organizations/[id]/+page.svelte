<script lang="ts">
	import { Alert, Badge, Button, Drawer, EmptyState, Input, PageShell, Pagination, SectionHeading, Table, toast } from '@lyeve-labs/ui-kit';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import FormErrors from '#lib/components/FormErrors.svelte';
	import GateNotice from '#lib/components/GateNotice.svelte';
	import { enhance } from '#lib/enhance.ts';
	import { confirmed, drawerFailure, fieldErrors, tracked } from '#lib/forms.svelte.ts';
	import { formatDate } from '#lib/format.ts';
	import { ICON } from '#lib/icon.ts';
	import { pageHref, pageNumber } from '#lib/api/list.ts';
	import { formRefusal } from '#lib/api/refusal.ts';
	import { RAISE_PINNED_CELL } from '#lib/pinned-cell.ts';
	import { unsavedEdits } from '#lib/unsaved.svelte.ts';
	import type { ActionData, PageData } from './$types';
	import { ORGANIZATIONS_ABSENT } from '../access';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const organization = $derived(data.organization);
	const drawerEdits = unsavedEdits();

	type Failure = { action?: string; error?: string } | null;
	const failure = drawerFailure(() => form as Failure, ['add']);
	const errors = $derived(fieldErrors(failure.drawer));

	let open = $state(false);
	let email = $state('');

	function openAdd() {
		failure.opened();
		email = '';
		open = true;
	}

	const add = tracked(() => {
		const done = `${email.trim()} added to ${organization.name}.`;
		return async ({ result, update }) => {
			if (result.type !== 'failure' && result.type !== 'error') open = false;
			await update({ reset: false });
			if (result.type === 'success') toast.success(done);
		};
	});
</script>

{#snippet addAccount()}
	<Button variant="secondary" size="sm" onclick={openAdd}><Plus size={ICON.sm} /> Add account</Button>
{/snippet}

<PageShell
	title={organization.name}
	description="Choose which accounts belong to this organization."
	width="wide"
	back={{ href: '/admin/organizations', label: 'Organizations' }}
>
	<FormErrors message={failure.page?.error} refused={formRefusal(failure.page)} />

	<section class="flex flex-col gap-4">
		<div class="flex items-center justify-between gap-4">
			<SectionHeading level={2}>Accounts</SectionHeading>
			{#if data.accounts.ok && data.accounts.value.rows.length > 0}{@render addAccount()}{/if}
		</div>
		{#if !data.accounts.ok}
			<GateNotice gate={data.accounts.gate} title="this organization's accounts" absent={ORGANIZATIONS_ABSENT} />
		{:else if data.accounts.value.rows.length === 0}
			<EmptyState title="No accounts yet" description="Add an account to let its person read this organization's entries.">
				{#snippet action()}{@render addAccount()}{/snippet}
			</EmptyState>
		{:else}
			<Table actions label="Accounts" class={RAISE_PINNED_CELL}>
				<thead>
					<tr>
						<th scope="col">Account</th>
						<th scope="col" class="max-sm:hidden">Added</th>
						<th scope="col">Actions</th>
					</tr>
				</thead>
				<tbody>
					{#each data.accounts.value.rows as account (account.id)}
						<tr>
							<td>
								<span class="break-all">{account.email}</span>
								{#if account.disabled}<Badge tone="neutral" size="sm">Disabled</Badge>{/if}
							</td>
							<td data-cell="nowrap" class="text-xs text-faint max-sm:hidden">{formatDate(account.joined_at)}</td>
							<td>
								<form
									method="post"
									action="?/remove"
									class="flex justify-end"
									use:enhance={confirmed(
										`Remove ${account.email} from ${organization.name}?`,
										"It stops reading the organization's entries immediately. The account itself stays.",
										{ confirmLabel: 'Remove', success: `${account.email} removed.` },
									)}
								>
									<input type="hidden" name="account" value={account.id} />
									<Button variant="ghost" size="sm" type="submit" aria-label="Remove {account.email}"><Trash2 size={ICON.sm} /></Button>
								</form>
							</td>
						</tr>
					{/each}
				</tbody>
			</Table>
			<Pagination
				page={pageNumber(data.offset, data.limit)}
				perPage={data.limit}
				count={data.accounts.value.rows.length}
				total={data.accounts.value.total}
				noun="accounts"
				href={pageHref(`/admin/organizations/${organization.id}`, data.limit)}
			/>
		{/if}
	</section>
</PageShell>

<Drawer dirty={drawerEdits.dirty} bind:open title="Add an account to {organization.name}">
	<form {@attach drawerEdits.form} method="post" action="?/add" id="account-form" use:enhance={add.enhance} class="flex flex-col gap-4">
		<FormErrors message={failure.drawer?.error} fields={errors} refused={formRefusal(failure.drawer)} />
		<Input
			id="account-email"
			name="email"
			type="email"
			label="Account email"
			required
			autocomplete="off"
			hint={data.findsEveryAccount
				? 'Enter the address as the account has it, accents included. If accounts in several tenants use it, only the one whose home is this tenant can be added.'
				: 'Enter the address of a member of one of your sites. A super admin can add any other account.'}
			bind:value={email}
			error={errors.email}
		/>
		<Alert tone="info" title="What this person will be able to read">
			Every entry that belongs to {organization.name}, in each content type whose permission rule covers the organization's entries. An
			account belongs to one organization, so adding it here removes it from any other.
		</Alert>
	</form>
	{#snippet footer()}
		<Button variant="secondary" onclick={() => (open = false)}>Cancel</Button>
		<Button variant="primary" type="submit" form="account-form" loading={add.pending}>Add account</Button>
	{/snippet}
</Drawer>
