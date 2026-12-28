<script lang="ts">
	import {
		Alert,
		Badge,
		Button,
		Checkbox,
		CheckboxGroup,
		Drawer,
		Dropdown,
		ListToolbar,
		Select,
		EmptyState,
		FilterChips,
		Input,
		PageShell,
		PasswordInput,
		Pagination,
		SearchInput,
		Table,
		toast,
	} from '@lyeve-labs/ui-kit';
	import type { PageData, ActionData } from './$types';
	import type { KeysLeft } from './+page.server';
	import type { SubmitFunction } from '$app/forms';
	import { enhance } from '#lib/enhance.ts';
	import { refreshAll } from '$app/navigation';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import KeyRound from '@lucide/svelte/icons/key-round';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import UserCheck from '@lucide/svelte/icons/user-check';
	import Users from '@lucide/svelte/icons/users';
	import FormErrors from '#lib/components/FormErrors.svelte';
	import GateNotice from '#lib/components/GateNotice.svelte';
	import { formRefusal } from '#lib/api/refusal.ts';
	import { confirmed, fieldErrors, tracked } from '#lib/forms.svelte.ts';
	import { MEMBER_ROLE, ROLE_OPTIONS, accountRoleOptions, roleName } from '#lib/roles.ts';
	import { DELETE_DETAIL, accountCreatedText, passkeysRemovedText } from '#lib/api/users.ts';
	import { formatCount, formatDate, plural } from '#lib/format.ts';
	import { pageHref, pageNumber } from '#lib/api/list.ts';
	import { filterHref } from '#lib/back.ts';
	import { page } from '$app/state';
	import { liveFilter } from '#lib/live-filter.svelte.ts';
	import { ICON } from '#lib/icon.ts';
	import { unsavedEdits } from '#lib/unsaved.svelte.ts';
	import StepUpField from '#lib/components/admin-tokens/StepUpField.svelte';
	import { RAISE_PINNED_CELL } from '#lib/pinned-cell.ts';

	const userEdits = unsavedEdits();
	const passwordEdits = unsavedEdits();

	type User = Extract<PageData['users'], { ok: true }>['value'][number];

	let { data, form }: { data: PageData; form: ActionData } = $props();

	/*
	 * Every action answers into the one `form`, so each failure names its
	 * action and each surface shows only its own. A drawer shows a failure only
	 * when it came back after the drawer opened, so a failed delete never
	 * appears inside the next New user form as if that form had failed.
	 */
	type Failure = { action?: string; error?: string; fields?: Record<string, string>; needsMfa?: boolean; rolesSaved?: boolean };
	const failure = $derived(form && typeof form === 'object' && 'error' in form ? (form as Failure) : null);
	let accountOpenedOver = $state.raw<unknown>(null);
	let passwordOpenedOver = $state.raw<unknown>(null);
	const accountFailure = $derived(
		form !== accountOpenedOver && (failure?.action === 'create' || failure?.action === 'updateRoles' || failure?.action === 'approve' || failure?.action === 'enable') ? failure : null
	);
	const passwordFailure = $derived(
		form !== passwordOpenedOver && failure?.action === 'setPassword' ? failure : null
	);
	const pageFailure = $derived(
		failure && failure.action !== 'create' && failure.action !== 'updateRoles' && failure.action !== 'approve' && failure.action !== 'enable' && failure.action !== 'setPassword'
			? failure
			: null
	);
	const errors = $derived(fieldErrors(accountFailure));
	const passwordErrors = $derived(fieldErrors(passwordFailure));
	// A seat refusal renders with the numbers and the link the engine sent.
	const refused = $derived(formRefusal(accountFailure));
	// A new super admin and a set password are confirmed with your own code,
	// or your password without one. A refusal that names the code switches it.
	const mfa = $derived(data.mfaEnrolled || !!accountFailure?.needsMfa || !!passwordFailure?.needsMfa);
	let secret = $state('');

	// One drawer for every write. A null target is a new account. A user is the
	// account whose roles are being changed, or the one being approved.
	let open = $state(false);
	let editing = $state<User | null>(null);
	let approving = $state(false);
	let email = $state('');
	let password = $state('');
	let roles = $state<string[]>(['viewer']);
	let tenant = $state('');
	// A tenant is chosen only on an install with several. With one, the engine
	// resolves it on its own. The tenants stream in after the accounts.
	function tenantOptions(tenants: { slug: string; name: string }[]) {
		return [
			{ value: '', label: 'Choose a tenant' },
			...tenants.map((t) => ({ value: t.slug, label: t.name && t.name !== t.slug ? `${t.name} (${t.slug})` : t.slug })),
		];
	}

	// The custom roles the rules name, and any other role the account being
	// edited holds, so saving the drawer never drops a role it did not show.
	const roleOptions = $derived(accountRoleOptions([...(data.customRoles ?? []), ...(editing?.roles ?? [])]));
	// Making someone a super admin asks for your confirmation. An account that
	// already is one keeps the role without it.
	const grantsSuperAdmin = $derived(roles.includes('super_admin') && !editing?.roles.includes('super_admin'));

	// An account that holds any other role is no site member, so the drawer
	// never offers the member role beside one and says what a role takes away.
	const isMember = (user: User | null) => user?.roles.includes(MEMBER_ROLE) === true;

	function openCreate() {
		accountOpenedOver = form;
		editing = null;
		approving = false;
		email = '';
		password = '';
		roles = ['viewer'];
		tenant = '';
		secret = '';
		open = true;
	}

	function openEdit(user: User) {
		accountOpenedOver = form;
		editing = user;
		approving = false;
		email = user.email;
		password = '';
		roles = user.roles.filter((role) => role !== MEMBER_ROLE);
		secret = '';
		open = true;
	}

	function openApprove(user: User) {
		openEdit(user);
		approving = true;
		roles = [];
	}
	// A disabled account that holds roles is only enabled, and so is a waiting
	// one whose roles were saved by an approval that then failed to enable it.
	const enableOnly = $derived(approving && ((editing?.roles.length ?? 0) > 0 || accountFailure?.rolesSaved === true));

	// Each row's delete form, which the row menu submits.
	const deleteForms: Record<string, HTMLFormElement | undefined> = $state({});

	/**
	 * A row's actions in words, least destructive first. Saving roles alone
	 * would keep a waiting account disabled and drop its badge, so a waiting
	 * account is approved instead of edited.
	 */
	function rowActions(user: User) {
		return [
			...(offersApproval(user) ? [{ label: 'Approve', icon: UserCheck, onclick: () => openApprove(user) }] : []),
			...(awaitsApproval(user) ? [] : [{ label: 'Edit roles', icon: Pencil, onclick: () => openEdit(user) }]),
			{ label: 'Set password', icon: KeyRound, onclick: () => openSetPassword(user) },
			{ label: 'Delete', icon: Trash2, variant: 'danger' as const, onclick: () => deleteForms[user.id]?.requestSubmit() },
		];
	}

	/**
	 * Deleting an account cannot be undone, so the row asks first and names the
	 * account it is about to destroy. enhance awaits this before it sends
	 * anything, so canceling here means the request is never made.
	 */
	function deleteAccount(user: User): SubmitFunction {
		const ask = confirmed(`Delete user ${user.email}?`, DELETE_DETAIL, { confirmLabel: 'Delete', success: `${user.email} deleted.` });
		return async (input) => {
			const after = await ask(input);
			if (!after) return;
			return async (answer) => {
				await after(answer);
				if (answer.result.type === 'success') noteKeysLeft(user, 'Deleting an account', answer.result.data);
			};
		};
	}

	// The password drawer is its own, not a third mode of the one above: it
	// holds no email or roles, and a refusal from the engine has to land on
	// its control and never on the create form's password.
	let passwordOpen = $state(false);
	let passwordFor = $state<User | null>(null);
	let newPassword = $state('');
	// Each opening starts from the recommended choice, not the last account's.
	let removePasskeys = $state(true);
	// The API keys that outlive the sessions a set password and a delete both
	// end, one notice for each account until it is dismissed. Only the account's
	// own tenant is counted, and an account can create keys in every tenant it
	// works in, so with several the page says what was not checked.
	type Notice = { id: string; email: string; after: string; keys: KeysLeft; severalTenants: boolean; order: number };
	let notices = $state<Notice[]>([]);
	let noticed = 0;

	const dismiss = (id: string) => (notices = notices.filter((n) => n.id !== id));

	function noteKeysLeft(user: User, after: string, result: Record<string, unknown> | undefined) {
		dismiss(user.id);
		const keys = (result?.keysLeft ?? null) as KeysLeft;
		const order = ++noticed;
		notices.push({ id: user.id, email: user.email, after, keys, severalTenants: false, order });
		void addTenantNote(order);
	}

	/**
	 * Marks the notice once the tenants arrive, so a count never waits for them.
	 * They are read once, because every reload of the page streams them again.
	 * A list that cannot be read counts as several.
	 */
	async function addTenantNote(order: number) {
		let several = true;
		try {
			const tenants = await data.tenants;
			several = tenants.ok ? tenants.value.length > 1 : tenants.gate.state !== 'absent';
		} catch {
			// The note says what was not checked, which holds here too.
		}
		const notice = notices.find((n) => n.order === order);
		if (notice) notice.severalTenants = several;
	}

	function openSetPassword(user: User) {
		passwordOpenedOver = form;
		passwordFor = user;
		newPassword = '';
		removePasskeys = true;
		secret = '';
		passwordOpen = true;
	}

	/**
	 * A set password ends every session the account held, so the toast says
	 * so: the operator is about to tell the user, and "done" alone leaves them
	 * to find out they were signed out everywhere.
	 */
	const savePassword: SubmitFunction = () => {
		const user = passwordFor;
		const subject = user?.email ?? '';
		return async ({ result, update }) => {
			if (result.type === 'success') {
				passwordOpen = false;
				newPassword = '';
				await refreshAll();
				const saved = result.data as { passkeysRemoved?: number } | undefined;
				const removed = passkeysRemovedText(saved?.passkeysRemoved);
				toast.success(`Password set for ${subject}. Their sessions have ended.${removed ? ` ${removed}` : ''}`);
				if (user) noteKeysLeft(user, 'Setting a password', result.data);
			} else {
				await update({ reset: false });
			}
		};
	};

	/** Closes the drawer and reloads the list once the write lands. A failure keeps it open beside the message. */
	const saveAccount: SubmitFunction = () => {
		const subject = email;
		const created = !editing;
		const approved = approving;
		const chosenTenant = tenant;
		return async ({ result, update }) => {
			if (result.type === 'success') {
				open = false;
				await refreshAll();
				toast.success(
					created
						? accountCreatedText(subject, page.url.origin, chosenTenant)
						: approved
							? `Approved ${subject}. They can sign in now.`
							: `Updated roles for ${subject}`,
				);
			} else {
				await update();
			}
		};
	};

	// The engine searches every account by address and filters it by role, so
	// a match past the first page shows on the first. Both live in the URL, so
	// the pager and a reload keep them.
	const live = liveFilter(() => data.q);
	const filtered = $derived(Boolean(data.q || data.role));
	const roleFilters = $derived(
		[{ value: '', label: 'All' }, ...ROLE_OPTIONS].map((o) => ({
			...o,
			href: filterHref(page.url, 'role', o.value),
		})),
	);
	const rows = $derived(data.users.ok ? data.users.value : []);
	// Only the sign-in plugin knows which accounts wait for approval. An erased
	// account is disabled with no role too, so the row's state cannot say.
	const waiting = $derived(new Set<string>(data.waiting ?? []));
	const awaitsApproval = (user: User) => user.disabled === true && waiting.has(user.id);
	// A disabled account that holds roles is let in by enabling it. One with no
	// role that nobody holds for approval, such as an erased account, is not.
	// A site's member is enabled on the Site members page, where the engine
	// checks that the tenant has room for one more.
	const offersApproval = (user: User) => awaitsApproval(user) || (user.disabled === true && user.roles.some((role) => role !== MEMBER_ROLE));

	/*
	 * Links, not goto(). A click that lands before the page hydrates reaches no
	 * handler at all, and an href works from the server-rendered document.
	 *
	 * There is no page count beside them because the endpoint sends no row
	 * count. hasMore is a single row read past the end of the page, so the page
	 * can say whether there is another one and will not claim a total nobody
	 * measured.
	 */

	const saveAccountSubmit = tracked(saveAccount);
	const savePasswordSubmit = tracked(savePassword);
</script>

<PageShell
	title="Users"
	description="Manage the accounts that sign in to the console."
	width="wide"
>
	{#snippet actions()}
		{#if data.users.ok}
			<Button variant="primary" size="sm" onclick={openCreate}>
				<Plus size={ICON.sm} /> New user
			</Button>
		{/if}
	{/snippet}

	<FormErrors message={pageFailure?.error} />
	{#each notices as { id, email: creator, after, keys, severalTenants } (id)}
		{#if keys}
			<Alert
				tone="warn"
				title={keys.state === 'failed'
					? `Could not check the API keys of ${creator}`
					: `${formatCount(keys.count)} active API ${plural(keys.count, 'key', 'keys')} ${creator} created ${plural(keys.count, 'is', 'are')} not revoked`}
				dismissible
				ondismiss={() => dismiss(id)}
			>
				{after} does not revoke API keys.
				{#if keys.otherTenant}
					Sign in to the tenant {keys.otherTenant} to review them, and revoke any that should stop working.
				{:else}
					<a href="/admin/api-keys?created_by={id}&status=active" class="link-inline">Review the keys</a> and revoke any that should stop working.
				{/if}
				{#if severalTenants}
					{keys.state === 'failed'
						? 'Review the keys of any other tenant the account worked in too.'
						: "Only the account's own tenant was checked, so review the keys of any other tenant it worked in."}
				{/if}
			</Alert>
		{:else if severalTenants}
			<Alert tone="info" title="{creator} may have API keys left" dismissible ondismiss={() => dismiss(id)}>
				{after} does not revoke API keys. No active key in the account's own tenant names it as the creator. Older keys name no creator, and the
				other tenants were not checked.
			</Alert>
		{/if}
	{/each}
	{#if data.waitingFailed}
		<Alert tone="warn">Could not load which accounts wait for approval. Reload the page to try again.</Alert>
	{/if}

	<!-- The kit's empty state titles itself as an h3. This names the list
	     under the page title so a heading list never skips a level. -->
	<h2 class="sr-only">Accounts</h2>

	{#if !data.users.ok}
		<GateNotice gate={data.users.gate} title="Users" absent="The accounts list needs a newer version of the engine." />
	{:else}
		{#if rows.length > 0 || filtered}
			<form method="GET" {@attach live.form}>
				{#if data.role}<input type="hidden" name="role" value={data.role} />{/if}
				<ListToolbar label="Filter users">
					{#snippet search()}
						<label for="user-search" class="sr-only">Search users</label>
						<SearchInput
							id="user-search"
							name="q"
							bind:value={live.value}
							oninput={live.input}
							placeholder="Email address"
						/>
					{/snippet}
					{#snippet filters()}
						<FilterChips label="Role" value={data.role} options={roleFilters} />
					{/snippet}
				</ListToolbar>
			</form>
		{/if}

		{#if rows.length === 0 && filtered}
			<EmptyState title="No users match these filters" description="Clear the search or choose another role.">
				{#snippet action()}
					<Button variant="secondary" href="/admin/users">Clear filters</Button>
				{/snippet}
			</EmptyState>
		{:else if rows.length === 0}
		<EmptyState
			title="No users yet"
			description="Create an account to give someone access to the console."
		>
			{#snippet iconSnippet()}
				<Users size={ICON.lg} />
			{/snippet}
			{#snippet action()}
				<Button variant="secondary" onclick={openCreate}>
					<Plus size={ICON.sm} /> New user
				</Button>
			{/snippet}
		</EmptyState>
		{:else}
			<Table actions label="Users" class={RAISE_PINNED_CELL}>
				<thead>
					<tr>
						<th scope="col">Email</th>
						<th scope="col">Roles</th>
						<th scope="col">Created</th>
						<th scope="col">Actions</th>
					</tr>
				</thead>
				<tbody>
					{#each rows as user (user.id)}
						<tr>
							<td data-cell="nowrap">
								<div class="flex flex-wrap items-center gap-2">
									<span>{user.email}</span>
									<!-- Such an account belongs to one tenant, and its address can
									     repeat in another, so two rows may show the same address. -->
									{#if user.tenant_local}
										<Badge tone="neutral">Signs in through your identity provider</Badge>
									{/if}
								</div>
							</td>
							<td data-cell="nowrap">
								<div class="flex flex-wrap gap-1">
									{#each user.roles as held (held)}
										<Badge>{roleName(held)}</Badge>
									{/each}
									{#if awaitsApproval(user)}
										<Badge tone="warn">Waiting for approval</Badge>
									{:else if user.disabled}
										<Badge tone="neutral">Disabled</Badge>
									{/if}
									{#if user.roles.length === 0 && !user.disabled}
										<span class="text-xs text-faint">none</span>
									{/if}
								</div>
							</td>
							<td data-cell="nowrap" class="text-xs text-faint">{formatDate(user.created_at, 'Unknown')}</td>
							<td>
								<!-- One menu of actions in words. Four bare icons, Delete red on
								     every row, read as a list of errors and named nothing until
								     hovered. The delete form stays in the row, so its confirmation
								     and its result are the row's own. -->
								<div class="flex items-center justify-end">
									<Dropdown items={rowActions(user)}>
										{#snippet trigger({ toggle, attrs })}
											<Button variant="ghost" size="sm" aria-label="Actions for {user.email}" {...attrs} onclick={toggle}>
												<Ellipsis size={ICON.sm} />
											</Button>
										{/snippet}
									</Dropdown>
									<form
										method="POST"
										action="?/delete"
										class="hidden"
										bind:this={deleteForms[user.id]}
										use:enhance={deleteAccount(user)}
									>
										<input type="hidden" name="id" value={user.id} />
										<input type="hidden" name="tenant_id" value={user.tenant_id} />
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
			count={rows.length}
			hasNext={data.hasMore}
			noun="accounts"
			href={pageHref('/admin/users', data.limit, {
				...(data.role ? { role: data.role } : {}),
				...(data.q ? { q: data.q } : {}),
			})}
		/>
		{/if}
	{/if}
</PageShell>

<!-- Create and edit share the drawer, as every list in the admin does. The
     roles are the only field an existing account exposes for editing. The
     email and the password stay as the engine holds them. -->
<Drawer
	dirty={userEdits.dirty}
	bind:open
	title={approving && editing ? `Approve ${editing.email}` : editing ? `Edit ${editing.email}` : 'New user'}
	description={enableOnly ? 'Approving lets them sign in.' : approving ? 'Choose their roles. Approving lets them sign in.' : undefined}
>
	<form {@attach userEdits.form}
		method="POST"
		action={enableOnly ? '?/enable' : approving ? '?/approve' : editing ? '?/updateRoles' : '?/create'}
		id="user-form"
		use:enhance={saveAccountSubmit.enhance}
		class="flex flex-col gap-4"
	>
		<FormErrors message={accountFailure?.error} fields={errors} {refused} />

		{#if editing}
			<input type="hidden" name="id" value={editing.id} />
			<Input id="new-email" label="Email" value={email} disabled />
		{:else}
			<Input
				id="new-email"
				label="Email"
				name="email"
				type="email"
				bind:value={email}
				required
				autocomplete="off"
				error={errors.email}
			/>
			<PasswordInput
				id="new-pw"
				label="Password"
				name="password"
				bind:value={password}
				required
				autocomplete="new-password"
				hint="No email is sent, so give them this password yourself. The password policy applies. By default it needs at least 12 characters, with upper case, lower case and a digit, and no common passwords."
				error={errors.password}
			/>
			{#await data.tenants}
				<!-- Until the tenants arrive, a create still asks the console to
				     check for a tenant, so one sent in that moment is not let
				     through without the choice the form would have offered. -->
				<input type="hidden" name="tenant_required" value="1" />
			{:then tenants}
				{#if !tenants.ok}
					<!-- Without the roster the form cannot offer the choice. Saying so
					     here keeps a refusal for a missing tenant from reading as a
					     fault in the fields the operator filled in. -->
					<Alert tone="warn" title="Could not load the tenants">
						You cannot choose a tenant for this account. On an engine with several tenants, each account needs one. Reload the page to try again.
					</Alert>
				{:else if tenants.value.length > 1}
					<input type="hidden" name="tenant_required" value="1" />
					<Select
						id="new-tenant"
						name="tenant_id"
						label="Tenant"
						searchable
						required
						bind:value={tenant}
						options={tenantOptions(tenants.value)}
						hint="The account signs in to this tenant only."
						error={errors.tenant_id}
					/>
				{/if}
			{/await}
		{/if}

		{#if !enableOnly}
			{#if isMember(editing)}
				<Alert tone="warn" title="This account is a site member">
					Saving a role here removes the site member role. The person can then no longer sign in on the site, and can sign in to the console.
					{#if editing?.disabled}
						To let them sign in on the site again, enable them on the <a href="/admin/site-members" class="link-inline">Site members page</a>.
					{/if}
				</Alert>
			{/if}
			<CheckboxGroup
				name="roles"
				label="Roles"
				options={roleOptions}
				bind:value={roles}
				error={errors.roles}
				hint="Only an admin or a super admin can open Content and Media, so give the admin role to anyone who edits entries in the console."
			/>
			{#if data.customRolesFailed}
				<Alert tone="warn">Could not load the custom roles. Reload the page to try again.</Alert>
			{/if}
			{#if grantsSuperAdmin}
				<StepUpField id="user-step" {mfa} passwordName="current_password" bind:value={secret} error={errors.step_up} />
			{/if}
		{/if}
	</form>
	{#snippet footer()}
		<Button variant="secondary" onclick={() => (open = false)}>Cancel</Button>
		<Button variant="primary" type="submit" form="user-form" loading={saveAccountSubmit.pending}>{approving ? 'Approve' : editing ? 'Save' : 'Create'}</Button>
	{/snippet}
</Drawer>

<!-- The engine judges the password, so the form states no rule of its own
     and shows the refusal it gets back on the control. A super admin sets a
     password here. -->
<Drawer dirty={passwordEdits.dirty}
	bind:open={passwordOpen}
	title={passwordFor ? `Set password for ${passwordFor.email}` : 'Set password'}
	description="Saving signs the user out of every session."
>
	<form {@attach passwordEdits.form}
		method="POST"
		action="?/setPassword"
		id="password-form"
		use:enhance={savePasswordSubmit.enhance}
		class="flex flex-col gap-4"
	>
		<FormErrors message={passwordFailure?.error} fields={passwordErrors} />

		{#if passwordFor}
			<input type="hidden" name="id" value={passwordFor.id} />
		{/if}
		<PasswordInput
			id="set-pw"
			label="New password"
			name="new_password"
			bind:value={newPassword}
			required
			autocomplete="new-password"
			error={passwordErrors.new_password}
		/>
		<Checkbox
			id="set-pw-remove-passkeys"
			name="remove_passkeys"
			label="Remove this account's passkeys"
			description="Recommended. They can add their passkeys again after signing in."
			bind:checked={removePasskeys}
		/>
		<StepUpField id="set-pw-step" {mfa} passwordName="current_password" bind:value={secret} error={passwordErrors.step_up} />
	</form>
	{#snippet footer()}
		<Button variant="secondary" onclick={() => (passwordOpen = false)}>Cancel</Button>
		<Button variant="primary" type="submit" form="password-form" loading={savePasswordSubmit.pending}>Set password</Button>
	{/snippet}
</Drawer>
