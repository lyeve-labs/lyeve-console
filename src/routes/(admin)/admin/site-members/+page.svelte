<script lang="ts">
	import { tick } from 'svelte';
	import {
		Alert,
		Badge,
		Button,
		Card,
		Drawer,
		Dropdown,
		EmptyState,
		Input,
		MultiSelect,
		PageShell,
		Pagination,
		SectionHeading,
		Select,
		Skeleton,
		Table,
		Toggle,
		toast,
	} from '@lyeve-labs/ui-kit';
	import ContactRound from '@lucide/svelte/icons/contact-round';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import Plus from '@lucide/svelte/icons/plus';
	import Send from '@lucide/svelte/icons/send';
		import X from '@lucide/svelte/icons/x';
	import type { ActionResult, SubmitFunction } from '$app/forms';
	import { refreshAll } from '$app/navigation';
	import { page } from '$app/state';
	import FormErrors from '#lib/components/FormErrors.svelte';
	import GateNotice from '#lib/components/GateNotice.svelte';
	import { actionWithQuery, queryWithout } from '#lib/back.ts';
	import { BUILDER_URL } from '#lib/api/connected-editors.ts';
	import { formRefusal } from '#lib/api/refusal.ts';
	import { enhance } from '#lib/enhance.ts';
	import { confirmed, drawerFailure, fieldErrors, tracked } from '#lib/forms.svelte.ts';
	import { formatDate } from '#lib/format.ts';
	import { ICON } from '#lib/icon.ts';
	import { liveFilter } from '#lib/live-filter.svelte.ts';
	import { RAISE_PINNED_CELL } from '#lib/pinned-cell.ts';
	import { unsavedEdits } from '#lib/unsaved.svelte.ts';
	import type { ActionData, PageData } from './$types';
	import { DISABLE, MEMBERS_ABSENT, REVOKE, SIGN_UP } from './words';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	type Open = NonNullable<PageData['open']>;
	type Invitation = Extract<Open['invitations']['list'], { ok: true }>['value']['rows'][number];

	const open = $derived(data.open);
	const sites = $derived(data.sites.ok ? data.sites.value : []);
	const siteName = $derived(open?.site.name ?? '');
	// A failed read keeps the columns, because the tenant may have organizations.
	const showsOrganizations = $derived(!!open && (open.organizations.length > 0 || open.organizationsFailed));
	const query = $derived(queryWithout(page.url));

	const choice = liveFilter(() => '');
	let chosen = $derived(open?.site.id ?? '');

	/** The link to a page of one list, which keeps the site and the other list's page. */
	const listHref = (list: 'members' | 'invitations') => (to: number) => {
		const next = new URLSearchParams(query);
		next.set('site', open?.site.id ?? '');
		next.set(list, String(to));
		return `/admin/site-members?${next}`;
	};

	type Failure = { action?: string; error?: string; siteSettings?: string } | null;
	const failure = drawerFailure(() => form as Failure, ['invite']);
	const errors = $derived(fieldErrors(failure.drawer));
	const typeErrors = $derived(fieldErrors(failure.page));

	const drawerEdits = unsavedEdits();
	let inviting = $state(false);
	let address = $state('');
	let organization = $state('');
	const organizationOptions = $derived([
		{ value: '', label: 'No organization' },
		...(open?.organizations ?? []).map((o) => ({ value: o.id, label: o.name })),
	]);

	// The button that opened the drawer, which gets the focus back.
	let opener: Element | null = null;

	function openInvite() {
		opener = document.activeElement;
		failure.opened();
		address = '';
		organization = '';
		inviting = true;
	}

	/** A write that met an outage may have landed, so the lists are read again and show it. */
	async function readAgain(result: ActionResult) {
		if (result.type === 'failure' && result.status >= 500) await refreshAll();
	}

	/**
	 * Applying a success moves the focus to the body. This gives it back to
	 * `from`, to the button of the row with the id `row` when `from` is gone, and
	 * otherwise to the choice of site above the lists.
	 */
	async function keepingFocus(apply: () => Promise<void>, from: Element | null, row?: string) {
		await apply();
		await tick();
		if (document.activeElement !== document.body) return;
		const places = [from !== document.body && from?.isConnected ? from : null, row ? document.getElementById(row)?.querySelector('button') : null];
		const next = places.find((place) => place) ?? document.getElementById('members-site');
		if (next instanceof HTMLElement) next.focus();
	}

	/** The submit handler for a write that says what it did. */
	const saying = (done: string, row?: string): SubmitFunction => () => async ({ result, update }) => {
		await keepingFocus(() => update({ reset: false }), document.activeElement, row);
		if (result.type === 'success') toast.success(done);
		await readAgain(result);
	};

	/** The submit handler for a write that asks first. */
	const asking = (question: string, asked: { detail: string; label: string }, done: string, row?: string): SubmitFunction => async (input) => {
		const after = await confirmed(question, asked.detail, { confirmLabel: asked.label, success: done })(input);
		return async (opts) => {
			await keepingFocus(async () => after?.(opts), document.activeElement, row);
			await readAgain(opts.result);
		};
	};

	const invite = tracked(() => {
		const done = `Invitation sent to ${address.trim()}.`;
		return async ({ result, update }) => {
			const apply = () => update({ reset: false });
			if (result.type === 'success') {
				inviting = false;
				await keepingFocus(apply, opener);
				toast.success(done);
			} else await apply();
			await readAgain(result);
		};
	});

	// Each row's forms, which the row menu submits.
	const resendForms: Record<string, HTMLFormElement | undefined> = $state({});
	const revokeForms: Record<string, HTMLFormElement | undefined> = $state({});

	function invitationActions(invitation: Invitation) {
		return [
			{ label: 'Send again', icon: Send, onclick: () => resendForms[invitation.id]?.requestSubmit() },
			{ label: 'Revoke', icon: X, variant: 'danger' as const, onclick: () => revokeForms[invitation.id]?.requestSubmit() },
		];
	}

	const senderOf = (i: Invitation) => i.invited_by_address || (i.invited_by ? 'A super admin' : 'Removed person');

	let signUp = $derived(open?.signUp.ok ? open.signUp.value : false);
	let signUpForm = $state<HTMLFormElement | null>(null);

	// The switch applies immediately, so a change that is declined or refused puts it back.
	const saveSignUp: SubmitFunction = async (input) => {
		const on = signUp;
		const back = () => (signUp = !on);
		const submit = on
			? asking(`Turn on sign-up for ${siteName}?`, SIGN_UP, 'Sign-up turned on.')
			: saying('Sign-up turned off.');
		const after = await submit({
			...input,
			cancel: () => {
				back();
				input.cancel();
			},
		});
		return async (opts) => {
			if (opts.result.type !== 'success') back();
			await after?.(opts);
		};
	};

	async function signUpChanged() {
		await tick();
		signUpForm?.requestSubmit();
	}

	let types = $derived(open?.types.ok ? open.types.value : []);
	const openable = $derived(open?.openable.ok ? open.openable.value : []);
	const typeOptions = $derived(openable.map((t) => ({ value: t.name, label: t.label })));
	const shared = $derived(openable.filter((t) => types.includes(t.name) && !t.owned).map((t) => t.label));
	const saveTypes = tracked(saying('Content types saved.'));
</script>

{#snippet inviteButton(variant: 'primary' | 'secondary')}
	<Button {variant} size="sm" onclick={openInvite}><Plus size={ICON.sm} /> New invitation</Button>
{/snippet}

{#snippet builderLink(href: string, label: string)}
	<Button {href} variant="secondary" size="sm" target="_blank" rel="noreferrer noopener" class="self-start">{label} <ExternalLink size={ICON.sm} /></Button>
{/snippet}

{#snippet organizationOf(id: string)}
	{#await open?.memberOrganizations}
		<Skeleton class="inline-block h-4 w-24 align-middle" />
	{:then found}
		{@const organization = found?.ok ? found.value.of[id] : undefined}
		{#if organization}
			<a href="/admin/organizations/{organization}" class="relative hit-area break-words text-fg transition-colors hover:text-brand"
				>{open?.organizations.find((o) => o.id === organization)?.name}</a
			>
		{:else}
			<span class="text-xs text-faint">{found?.ok && found.value.complete ? 'None' : 'Unknown'}</span>
		{/if}
	{/await}
{/snippet}

{#snippet invitedTo(invitation: Invitation)}
	{#if invitation.organization}
		<span class="break-words">{invitation.organization}</span>
	{:else}
		<span class="text-xs text-faint">{!invitation.organization_id ? 'None' : open?.organizationsFailed ? 'Unknown' : 'Deleted organization'}</span>
	{/if}
{/snippet}

<PageShell title="Site members" description="Manage who can sign in to each of your sites, and what they can use there." width="wide">
	{#snippet actions()}
		{#if open?.members.list.ok}{@render inviteButton('primary')}{/if}
	{/snippet}

	{#if !data.sites.ok}
		<GateNotice level={2} gate={data.sites.gate} title="Site members" absent={MEMBERS_ABSENT} />
	{:else if !open}
		<EmptyState level={2} title="No sites yet" description="Create a site in the builder, then invite its members here.">
			{#snippet iconSnippet()}<ContactRound size={ICON.lg} />{/snippet}
			{#snippet action()}{@render builderLink(BUILDER_URL, 'Open the builder')}{/snippet}
		</EmptyState>
	{:else}
		<form method="GET" {@attach choice.form}>
			<Select
				id="members-site"
				name="site"
				label="Site"
				options={sites.map((s) => ({ value: s.id, label: s.name }))}
				bind:value={chosen}
				onvaluechange={choice.apply}
				searchable={sites.length > 10}
				class="w-full sm:w-72"
			/>
		</form>

		<FormErrors message={failure.page?.error} refused={formRefusal(failure.page)} />
		{#if failure.page?.siteSettings}{@render builderLink(failure.page.siteSettings, 'Open site settings')}{/if}

		{#if !open.members.list.ok}
			<!-- An engine without members has no invitations and no settings for them either. -->
			<GateNotice level={2} gate={open.members.list.gate} title="Site members" absent={MEMBERS_ABSENT} />
		{:else}
			{@const members = open.members.list.value}
			<section class="flex flex-col gap-4">
				<SectionHeading level={2}>Members</SectionHeading>
				{#if open.organizationsFailed}
					<Alert tone="warn">Could not load the organizations. Reload the page to try again.</Alert>
				{/if}
				{#if members.rows.length === 0}
					<EmptyState title="No members yet" description="Invite a person by email. They join once they open the link and choose a password.">
						{#snippet iconSnippet()}<ContactRound size={ICON.lg} />{/snippet}
						{#snippet action()}{@render inviteButton('secondary')}{/snippet}
					</EmptyState>
				{:else}
					<Table actions label="Members" class={RAISE_PINNED_CELL}>
						<thead>
							<tr>
								<th scope="col">Email</th>
								{#if showsOrganizations}<th scope="col" class="max-sm:hidden">Organization</th>{/if}
								<th scope="col" class="max-sm:hidden">Joined</th>
								<th scope="col">Actions</th>
							</tr>
						</thead>
						<tbody>
							{#each members.rows as member (member.id)}
								<tr id="member-{member.id}">
									<td>
										<span class="break-all">{member.address || 'Removed person'}</span>
										{#if member.disabled}<Badge tone="neutral" size="sm">Disabled</Badge>{/if}
										<!-- A phone has no room for the other columns, so what they say goes under the address. -->
										<div class="mt-1 flex flex-col gap-0.5 text-xs text-faint sm:hidden">
											{#if showsOrganizations}<span>Organization: {@render organizationOf(member.id)}</span>{/if}
											<span>Joined: {formatDate(member.joined_at)}</span>
										</div>
									</td>
									{#if showsOrganizations}
										<td class="max-sm:hidden">
											{@render organizationOf(member.id)}
										</td>
									{/if}
									<td data-cell="nowrap" class="text-xs text-faint max-sm:hidden">{formatDate(member.joined_at)}</td>
									<td>
										<!-- An account whose person was erased stays disabled. -->
										{#if !member.address}
											<span class="flex justify-end text-xs text-faint">None</span>
										{:else if member.disabled}
											<form
												method="post"
												action={actionWithQuery('enable', query)}
												class="flex justify-end"
												use:enhance={saying(`${member.address} enabled.`, `member-${member.id}`)}
											>
												<input type="hidden" name="site" value={open.site.id} />
												<input type="hidden" name="member" value={member.id} />
												<Button variant="ghost" size="sm" type="submit" aria-label="Enable {member.address}">Enable</Button>
											</form>
										{:else}
											<form
												method="post"
												action={actionWithQuery('disable', query)}
												class="flex justify-end"
												use:enhance={asking(`Disable ${member.address}?`, DISABLE, `${member.address} disabled.`, `member-${member.id}`)}
											>
												<input type="hidden" name="site" value={open.site.id} />
												<input type="hidden" name="member" value={member.id} />
												<Button variant="ghost" size="sm" type="submit" aria-label="Disable {member.address}">Disable</Button>
											</form>
										{/if}
									</td>
								</tr>
							{/each}
						</tbody>
					</Table>
					{#await open.memberOrganizations then found}
						{#if found && !found.ok}
							<Alert tone="warn">Could not load which organization each member belongs to. Reload the page to try again.</Alert>
						{:else if found && !found.value.complete}
							<p class="text-sm text-muted">
								Your tenant has more organizations than this page reads, so some members show no organization. The
								<a href="/admin/organizations" class="link-inline">Organizations page</a> lists the accounts in each.
							</p>
						{/if}
					{/await}
					<Pagination
						page={open.members.page}
						perPage={open.perPage}
						count={members.rows.length}
						total={members.total}
						noun="members"
						href={listHref('members')}
					/>
				{/if}
			</section>

			<section class="flex flex-col gap-4">
				<SectionHeading level={2}>Open invitations</SectionHeading>
				{#if !open.invitations.list.ok}
					<GateNotice gate={open.invitations.list.gate} title="Invitations" absent="Invitations need a newer version of the builder plugin." />
				{:else if open.invitations.list.value.rows.length === 0}
					<p class="text-sm text-muted">No open invitations.</p>
				{:else}
					<Table actions label="Open invitations" class={RAISE_PINNED_CELL}>
						<thead>
							<tr>
								<th scope="col">Email</th>
								{#if showsOrganizations}<th scope="col" class="max-sm:hidden">Organization</th>{/if}
								<th scope="col" class="max-sm:hidden">Sent by</th>
								<th scope="col" class="max-sm:hidden">Expires</th>
								<th scope="col">Actions</th>
							</tr>
						</thead>
						<tbody>
							{#each open.invitations.list.value.rows as invitation (invitation.id)}
								<!-- An invitation sent again has a new id, and its address stays. -->
								<tr id="invitation-{invitation.address}">
									<td>
										<span class="break-all">{invitation.address}</span>
										{#if invitation.expired}<Badge tone="warn" size="sm">Expired</Badge>{/if}
										<div class="mt-1 flex flex-col gap-0.5 text-xs text-faint sm:hidden">
											{#if showsOrganizations}<span>Organization: {@render invitedTo(invitation)}</span>{/if}
											<span class="break-all">Sent by: {senderOf(invitation)}</span>
											<span>Expires: {formatDate(invitation.expires_at)}</span>
										</div>
									</td>
									{#if showsOrganizations}
										<td class="max-sm:hidden">
											{@render invitedTo(invitation)}
										</td>
									{/if}
									<td class="max-sm:hidden"><span class="break-all">{senderOf(invitation)}</span></td>
									<td data-cell="nowrap" class="text-xs text-faint max-sm:hidden">{formatDate(invitation.expires_at)}</td>
									<td>
										<div class="flex items-center justify-end">
											<Dropdown items={invitationActions(invitation)}>
												{#snippet trigger({ toggle, attrs })}
													<Button variant="ghost" size="sm" aria-label="Actions for {invitation.address}" {...attrs} onclick={toggle}>
														<Ellipsis size={ICON.sm} />
													</Button>
												{/snippet}
											</Dropdown>
											<form
												method="post"
												action={actionWithQuery('resend', query)}
												class="hidden"
												bind:this={resendForms[invitation.id]}
												use:enhance={saying(`Invitation sent to ${invitation.address} again. The earlier link no longer works.`, `invitation-${invitation.address}`)}
											>
												<input type="hidden" name="site" value={open.site.id} />
												<input type="hidden" name="address" value={invitation.address} />
												<input type="hidden" name="organization" value={invitation.organization_id ?? ''} />
											</form>
											<form
												method="post"
												action={actionWithQuery('revoke', query)}
												class="hidden"
												bind:this={revokeForms[invitation.id]}
												use:enhance={asking(
													`Revoke the invitation for ${invitation.address}?`,
													REVOKE,
													`Invitation for ${invitation.address} revoked.`,
												)}
											>
												<input type="hidden" name="site" value={open.site.id} />
												<input type="hidden" name="id" value={invitation.id} />
											</form>
										</div>
									</td>
								</tr>
							{/each}
						</tbody>
					</Table>
					<Pagination
						page={open.invitations.page}
						perPage={open.perPage}
						count={open.invitations.list.value.rows.length}
						total={open.invitations.list.value.total}
						noun="invitations"
						href={listHref('invitations')}
					/>
				{/if}
			</section>

			<section class="flex flex-col gap-4">
				<SectionHeading level={2}>Settings</SectionHeading>
				<div class="grid items-start gap-4 lg:grid-cols-2">
					<Card>
						{#if !open.signUp.ok}
							<GateNotice gate={open.signUp.gate} title="Sign-up" absent={MEMBERS_ABSENT} />
						{:else}
							<form method="post" action={actionWithQuery('signUp', query)} bind:this={signUpForm} use:enhance={saveSignUp}>
								<input type="hidden" name="site" value={open.site.id} />
								<Toggle
									name="sign_up"
									label="Sign-up"
									hint="When this is on, anyone who has the site's address can create an account."
									bind:checked={signUp}
									onchange={signUpChanged}
								/>
							</form>
						{/if}
					</Card>
					<Card>
						{#if !open.types.ok}
							<GateNotice gate={open.types.gate} title="Content types" absent={MEMBERS_ABSENT} />
						{:else if !open.openable.ok}
							<GateNotice gate={open.openable.gate} title="Content types" absent="Choosing content types needs the schema plugin." />
						{:else}
							<form method="post" action={actionWithQuery('types', query)} use:enhance={saveTypes.enhance} class="flex flex-col items-start gap-4">
								<input type="hidden" name="site" value={open.site.id} />
								<MultiSelect
									id="member-types"
									name="types"
									label="Content types open to members"
									bind:value={types}
									options={typeOptions}
									searchable
									hint="Permission rules for the site member role decide what members can do with each one."
									error={typeErrors.types}
									class="w-full"
								/>
								{#if shared.length > 0}
									<Alert tone="warn" title="Some entries have no owner">
										A rule that lets members read {shared.join(', ')} shows every entry to every member.
									</Alert>
								{/if}
								<Button variant="secondary" type="submit" loading={saveTypes.pending}>Save</Button>
							</form>
						{/if}
					</Card>
				</div>
			</section>
		{/if}
	{/if}
</PageShell>

<Drawer dirty={drawerEdits.dirty} bind:open={inviting} title="Invite a member to {siteName}">
	<form
		{@attach drawerEdits.form}
		method="post"
		action={actionWithQuery('invite', query)}
		id="invite-form"
		use:enhance={invite.enhance}
		class="flex flex-col gap-4"
	>
		<FormErrors message={failure.drawer?.error} fields={errors} refused={formRefusal(failure.drawer)} />
		{#if failure.drawer?.siteSettings}{@render builderLink(failure.drawer.siteSettings, 'Open site settings')}{/if}
		<input type="hidden" name="site" value={open?.site.id ?? ''} />
		<Input
			id="invite-address"
			name="address"
			type="email"
			label="Email"
			placeholder="ann@example.com"
			required
			autocomplete="off"
			hint="They get a link that works for 7 days. An address that already has an account in this tenant cannot be invited."
			bind:value={address}
			error={errors.address}
		/>
		{#if open?.organizationsFailed}
			<Alert tone="warn">Could not load the organizations, so you cannot choose one. Reload the page to try again.</Alert>
		{:else if open && open.organizations.length > 0}
			<Select
				id="invite-organization"
				name="organization"
				label="Organization"
				options={organizationOptions}
				searchable={organizationOptions.length > 10}
				hint="Members can read their organization's entries where a permission rule allows it."
				bind:value={organization}
				error={errors.organization}
			/>
		{/if}
	</form>
	{#snippet footer()}
		<Button variant="secondary" onclick={() => (inviting = false)}>Cancel</Button>
		<Button variant="primary" type="submit" form="invite-form" loading={invite.pending}>Send invitation</Button>
	{/snippet}
</Drawer>
