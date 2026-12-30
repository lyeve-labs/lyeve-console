<script lang="ts">
	import {
		Badge,
		Button,
		EmptyState,
		Drawer,
		Dropdown,
		Input,
		ListToolbar,
		Modal,
		PageShell,
		SegmentedControl,
		Pagination,
		SearchInput,
		Table,
		toast,
	} from '@lyeve-labs/ui-kit';
	import { enhance } from '#lib/enhance.ts';
	import Building2 from '@lucide/svelte/icons/building-2';
	import Coins from '@lucide/svelte/icons/coins';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Plus from '@lucide/svelte/icons/plus';
	import Power from '@lucide/svelte/icons/power';
	import PowerOff from '@lucide/svelte/icons/power-off';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import FormErrors from '#lib/components/FormErrors.svelte';
	import { drawerFailure, fieldErrors, tracked } from '#lib/forms.svelte.ts';
	import type { PageData, ActionData } from './$types';
	import type { SubmitFunction } from '$app/forms';
	import type { Tenant } from '@lyeve-labs/client-rest';
	import { formatDate, NO_VALUE, plural, formatCount } from '#lib/format.ts';
	import NotEnabled from '#lib/components/NotEnabled.svelte';
	import GateNotice from '#lib/components/GateNotice.svelte';
	import { ICON } from '#lib/icon.ts';
	import { pageHref, pageNumber } from '#lib/api/list.ts';
	import { filterHref, listQuery } from '#lib/back.ts';
	import { page } from '$app/state';
	import { liveFilter } from '#lib/live-filter.svelte.ts';
	import { TENANT_LIST_KEYS } from './list-keys';
	import { formRefusal } from '#lib/api/refusal.ts';
	import { unsavedEdits } from '#lib/unsaved.svelte.ts';
	import StepUpField from '#lib/components/admin-tokens/StepUpField.svelte';
	import { RAISE_PINNED_CELL } from '#lib/pinned-cell.ts';

	const drawerEdits = unsavedEdits();

	let { data, form }: { data: PageData; form: ActionData } = $props();

	// The multitenant plugin says whether this instance may create tenants.
	// Where it may not, no create control is drawn rather than drawn and
	// refused. Editing, disabling and deleting a tenant stay open either way.
	const canProvision = $derived(data.canProvision);

	type Failure = { action?: string; error?: string; fields?: { step_up?: string }; needsMfa?: boolean } | null;
	const failure = drawerFailure(() => form as Failure, ['create', 'update']);
	const errors = $derived(fieldErrors(failure.drawer));
	// A failed delete shows in the open delete dialog, and above the list when
	// no dialog is open, such as after a post made before the page hydrated.
	const deleteFailures = drawerFailure(() => form as Failure, ['delete']);

	// One drawer for both writes: a null target is a new tenant.
	let open = $state(false);
	let editing = $state<Tenant | null>(null);
	let slug = $state('');
	let name = $state('');

	/*
	 * Deleting a tenant destroys its rows and users for good, so the row opens
	 * a dialog that names the tenant and asks the person to confirm it is
	 * them: the current code once the engine asks for one, else their
	 * password. The dialog posts the answer the delete action wraps.
	 */
	let deleting = $state<Tenant | null>(null);
	let secret = $state('');
	const deleteFailure = $derived(deleting ? deleteFailures.drawer : null);
	const mfa = $derived(data.mfaEnrolled || !!deleteFailure?.needsMfa);

	function openDelete(tenant: Tenant) {
		deleteFailures.opened();
		secret = '';
		deleting = tenant;
	}

	const removeTenant: SubmitFunction = () => {
		const subject = deleting?.name ?? '';
		return async ({ result, update }) => {
			if (result.type !== 'failure' && result.type !== 'error') deleting = null;
			await update();
			if (result.type === 'success') toast.success(`${subject} deleted.`);
		};
	};
	const removeTenantSubmit = tracked(removeTenant);

	/** The tenant whose enable or disable is on its way, so only its button waits. */
	let toggling = $state<string | null>(null);

	// Each row's enable and disable form, which the row menu submits.
	const toggleForms: Record<string, HTMLFormElement | undefined> = $state({});

	/** A row's actions in words, the delete last. */
	function rowActions(tenant: Tenant) {
		return [
			{ label: 'Edit', icon: Pencil, onclick: () => openEdit(tenant) },
			tenant.enabled
				? { label: 'Disable', icon: PowerOff, onclick: () => toggleForms[tenant.id]?.requestSubmit() }
				: { label: 'Enable', icon: Power, onclick: () => toggleForms[tenant.id]?.requestSubmit() },
			{ label: 'Delete', icon: Trash2, variant: 'danger' as const, onclick: () => openDelete(tenant) },
		];
	}

	/** Enabling and disabling both leave the row in place, so the toast says it worked. */
	function toggleTenant(id: string, name: string, enabled: boolean): SubmitFunction {
		return () => {
			toggling = id;
			return async ({ result, update }) => {
				try {
					await update();
				} finally {
					toggling = null;
				}
				if (result.type === 'success') {
					toast.success(`${name} ${enabled ? 'disabled' : 'enabled'}.`);
				}
			};
		};
	}

	// The plan is a label stored with the tenant, typed rather than picked:
	// the engine keeps no list of them. It lives here rather than only in the
	// DOM, so the field keeps its value across a failed write.
	let plan = $state('');

	function openCreate() {
		failure.opened();
		editing = null;
		slug = '';
		name = '';
		plan = '';
		open = true;
	}

	function openEdit(tenant: Tenant) {
		failure.opened();
		editing = tenant;
		slug = tenant.slug;
		name = tenant.name;
		plan = tenant.plan;
		open = true;
	}

	/** Closes the drawer once the write lands. A failure keeps it open beside the message. */
	const saveTenant: SubmitFunction = () => {
		const subject = name;
		const verb = editing ? 'saved' : 'created';
		return async ({ result, update }) => {
			if (result.type !== 'failure' && result.type !== 'error') open = false;
			await update();
			if (result.type === 'success') toast.success(`${subject} ${verb}.`);
		};
	};

	// The plugin searches and filters every tenant, so a match past the first
	// page shows on the first. Both live in the URL, and a row link carries
	// them so the tenant's back link returns to the same slice.
	const live = liveFilter(() => data.q);
	const filtered = $derived(data.q !== '' || data.status !== '');
	const statusOptions = $derived(
		[
			{ value: '', label: 'All' },
			{ value: 'enabled', label: 'Enabled' },
			{ value: 'disabled', label: 'Disabled' },
		].map((o) => ({ ...o, href: filterHref(page.url, 'status', o.value) })),
	);
	const listParams = $derived(
		Object.fromEntries(TENANT_LIST_KEYS.flatMap((k) => (data[k] ? [[k, data[k]]] : []))) as Record<string, string>,
	);
	const rowQuery = $derived(listQuery(listParams));

	const saveTenantSubmit = tracked(saveTenant);

	// A notice that withholds creating speaks of the tenants below only when
	// the list holds some.
	const stillEditable = $derived(
		data.tenants.ok && data.tenants.value.length > 0 ? ' You can still edit, disable and delete the tenants below.' : '',
	);
</script>

{#snippet toolbar()}
	<form method="GET" {@attach live.form}>
		{#if data.status}<input type="hidden" name="status" value={data.status} />{/if}
		<ListToolbar label="Filter tenants">
			{#snippet search()}
				<label for="tenant-search" class="sr-only">Search tenants</label>
				<SearchInput
					id="tenant-search"
					name="q"
					bind:value={live.value}
					oninput={live.input}
					placeholder="Slug, name or plan"
				/>
			{/snippet}
			{#snippet filters()}
				<SegmentedControl label="Status" labelHidden value={data.status} options={statusOptions} />
			{/snippet}
		</ListToolbar>
	</form>
{/snippet}

<PageShell
	title="Tenants"
	description={data.tenants.ok
		? `See and manage the ${formatCount(data.total)} ${plural(data.total, 'tenant')} on this engine.`
		: 'See and manage every tenant on this engine.'}
	width="wide"
>
	{#snippet actions()}
		<Button variant="secondary" size="sm" href="/admin/tenants/costs">
			<Coins size={ICON.sm} /> Tenant costs
		</Button>
		{#if canProvision}
			<Button variant="primary" size="sm" onclick={openCreate}>
				<Plus size={ICON.sm} /> New tenant
			</Button>
		{/if}
	{/snippet}

	<FormErrors message={deleting ? undefined : failure.page?.error || undefined} />

	{#if data.tenants.ok && data.provisionGate}
		<GateNotice
			level={2}
			gate={data.provisionGate}
			title="Tenant provisioning"
			absent="Creating tenants is not included in this build.{stillEditable}"
		/>
	{:else if data.tenants.ok && !canProvision}
		<NotEnabled
			level={2}
			title="Tenant provisioning"
			description="Your license does not include creating tenants.{stillEditable}"
			url={data.provisioningUrl || null}
		/>
	{/if}

	{#if !data.tenants.ok}
		<GateNotice
			level={2}
			gate={data.tenants.gate}
			title="Tenants"
			absent="Multitenancy is not included in this build. This engine has one tenant."
		/>
	{:else if data.tenants.value.length === 0 && filtered}
		{@render toolbar()}
		<EmptyState level={2} title="No tenants match these filters" description="Clear the search or choose another status.">
			{#snippet action()}
				<Button variant="secondary" href="/admin/tenants">Clear filters</Button>
			{/snippet}
		</EmptyState>
	{:else if data.tenants.value.length === 0}
		<EmptyState
			level={2}
			title="No tenants yet"
			description={canProvision ? 'Create a tenant to start serving content on this engine.' : undefined}
		>
			{#snippet iconSnippet()}
				<Building2 size={ICON.lg} />
			{/snippet}
			{#snippet action()}
				{#if canProvision}
					<Button variant="secondary" onclick={openCreate}>
						<Plus size={ICON.sm} /> New tenant
					</Button>
				{/if}
			{/snippet}
		</EmptyState>
	{:else}
		{@render toolbar()}

		<Table actions label="Tenants" class={RAISE_PINNED_CELL}>
			<thead>
				<tr>
					<th scope="col">Slug</th>
					<th scope="col">Name</th>
					<th scope="col">Plan</th>
					<th scope="col">Status</th>
					<th scope="col">Created</th>
					<th scope="col">Actions</th>
				</tr>
			</thead>
			<tbody>
				{#each data.tenants.value as tenant (tenant.id)}
					<tr>
						<td data-cell="nowrap" class="font-mono text-xs">{tenant.slug}</td>
						<td data-cell="nowrap">
							<a href="/admin/tenants/{tenant.id}{rowQuery}" class="relative hit-area text-fg transition-colors hover:text-brand">{tenant.name}</a>
						</td>
						<td>
							{#if tenant.plan}
								<Badge tone="neutral">{tenant.plan}</Badge>
							{:else}
								<span class="text-faint">{NO_VALUE}</span>
							{/if}
						</td>
						<td>
							<Badge tone={tenant.enabled ? 'success' : 'neutral'} dot>
								{tenant.enabled ? 'Enabled' : 'Disabled'}
							</Badge>
						</td>
						<td data-cell="nowrap" class="text-xs text-faint">{formatDate(tenant.created_at, 'Unknown')}</td>
						<td>
							<!-- One menu of actions in words. A bare power icon beside a red
							     trash on every row named neither until hovered. The toggle
							     form stays in the row, so its result is the row's own, and the
							     menu's trigger waits while it runs. -->
							<div class="flex items-center justify-end">
								<Dropdown items={rowActions(tenant)}>
									{#snippet trigger({ toggle, attrs })}
										<Button
											variant="ghost"
											size="sm"
											aria-label="Actions for {tenant.name}"
											loading={toggling === tenant.id}
											{...attrs}
											onclick={toggle}
										>
											<Ellipsis size={ICON.sm} />
										</Button>
									{/snippet}
								</Dropdown>
								<form
									method="post"
									action="?/toggle"
									class="hidden"
									bind:this={toggleForms[tenant.id]}
									use:enhance={toggleTenant(tenant.id, tenant.name, tenant.enabled)}
								>
									<input type="hidden" name="id" value={tenant.id} />
									<input type="hidden" name="enabled" value={String(tenant.enabled)} />
								</form>
							</div>
						</td>
					</tr>
				{/each}
			</tbody>
		</Table>

		<!-- Links rather than a callback, so a page turns before hydration. -->
		<Pagination
			page={pageNumber(data.offset, data.limit)}
			perPage={data.limit}
			count={data.tenants.value.length}
			total={data.total}
			noun="tenants"
			href={pageHref('/admin/tenants', data.limit, listParams)}
		/>
	{/if}
</PageShell>

<Drawer dirty={drawerEdits.dirty} bind:open title={editing ? `Edit ${editing.name}` : 'New tenant'}>
	<form {@attach drawerEdits.form} method="post" action={editing ? '?/update' : '?/create'} id="tenant-form" use:enhance={saveTenantSubmit.enhance} class="flex flex-col gap-4">
		<FormErrors message={failure.drawer?.error || undefined} fields={errors} refused={formRefusal(failure.drawer)} />

		{#if editing}
			<input type="hidden" name="id" value={editing.id} />
			<!-- The slug is the tenant's address, and the engine offers no rename. -->
			<Input id="slug" label="Slug" value={slug} disabled />
		{:else}
			<Input
				id="slug"
				label="Slug"
				name="slug"
				required
				placeholder="acme_corp"
				hint="Lowercase letters, digits and underscores, starting with a letter. At most 63 characters. It cannot be changed later."
				bind:value={slug}
				error={errors.slug}
			/>
		{/if}
		<Input
			id="name"
			label="Display name"
			name="name"
			required
			placeholder="ACME Corp"
			bind:value={name}
			error={errors.name}
		/>
		<Input
			id="plan"
			label="Plan"
			name="plan"
			hint="A label saved with the tenant. Leave it empty to use free."
			bind:value={plan}
			autocomplete="off"
		/>
	</form>
	{#snippet footer()}
		<Button variant="secondary" onclick={() => (open = false)}>Cancel</Button>
		<Button variant="primary" type="submit" form="tenant-form" loading={saveTenantSubmit.pending}>{editing ? 'Save' : 'Create'}</Button>
	{/snippet}
</Drawer>

{#if deleting}
	<Modal open title="Delete {deleting.name}?" onclose={() => (deleting = null)}>
		<form method="post" action="?/delete" id="tenant-delete-form" use:enhance={removeTenantSubmit.enhance} class="flex flex-col gap-4">
			<input type="hidden" name="id" value={deleting.id} />
			<input type="hidden" name="confirmed" value="yes" />
			<p class="text-sm text-fg">
				All of its data, users and media files are deleted. Any other files, such as backups, exports and audit log archives, stay in your storage until you remove them. This cannot be undone.
			</p>
			<FormErrors message={deleteFailure?.fields?.step_up ? undefined : deleteFailure?.error || undefined} />
			<StepUpField id="tenant-delete-step" {mfa} bind:value={secret} error={deleteFailure?.fields?.step_up} />
		</form>
		{#snippet footer()}
			<Button variant="secondary" onclick={() => (deleting = null)}>Cancel</Button>
			<Button variant="danger" type="submit" form="tenant-delete-form" disabled={!secret} loading={removeTenantSubmit.pending}>Delete</Button>
		{/snippet}
	</Modal>
{/if}
