<script lang="ts">
	import { Alert, Button, Card, CopyField, Input, PageShell, PasswordInput, SectionHeading, Table, motion } from '@lyeve-labs/ui-kit';
	import type { ActionData, PageData } from './$types';
	import { enhance } from '#lib/enhance.ts';
	import { tracked } from '#lib/forms.svelte.ts';
	import BookOpen from '@lucide/svelte/icons/book-open';
	import Check from '@lucide/svelte/icons/check';
	import Key from '@lucide/svelte/icons/key';
	import KeySquare from '@lucide/svelte/icons/key-square';
	import X from '@lucide/svelte/icons/x';
	import { ICON } from '#lib/icon.ts';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	// svelte-ignore state_referenced_locally
	let tokenEmail = $state(data.user?.email ?? '');
	let tokenPassword = $state('');
	const issue = tracked(() => async ({ update }) => {
		await update({ reset: false });
	});
	const tokenResult = $derived(form && 'token' in form ? (form.token ?? '') : '');
	const tokenError = $derived(form && 'tokenError' in form ? form.tokenError : '');
	const superAdmin = $derived(data.user.roles.includes('super_admin'));
	const operator = $derived(superAdmin || data.user.roles.includes('admin'));

	// The engine refuses a viewer and an editor every content type no access
	// rule allows, and lets an admin do everything until a rule names admin.
	type Capability = boolean | 'rule';
	const roleCapabilities: { role: string; read: Capability; write: Capability; schemas: Capability }[] = [
		{ role: 'viewer', read: 'rule', write: false, schemas: false },
		{ role: 'editor', read: 'rule', write: 'rule', schemas: false },
		{ role: 'admin', read: true, write: true, schemas: true },
	];
</script>

<!-- The icon carries no name of its own, so the cell states the answer in text.
     A screen reader reads the cell, not the glyph inside it. -->
{#snippet capability(allowed: Capability)}
	{#if allowed === 'rule'}
		<span class="text-muted">With a rule</span>
	{:else if allowed}
		<Check size={ICON.sm} class="text-success" aria-hidden="true" />
		<span class="sr-only">Allowed</span>
	{:else}
		<X size={ICON.sm} class="text-danger" aria-hidden="true" />
		<span class="sr-only">Not allowed</span>
	{/if}
{/snippet}

<PageShell title="API access" description="See how external apps authenticate to the content API and what each role can do, and get a token to try it." width="wide">
	{#snippet actions()}
		<Button variant="secondary" size="sm" href="/admin/api-reference">
			<BookOpen size={ICON.sm} /> API reference
		</Button>
		{#if superAdmin}
			<Button variant="secondary" size="sm" href="/admin/api-keys">
				<Key size={ICON.sm} /> API keys
			</Button>
		{/if}
		{#if operator}
			<Button variant="secondary" size="sm" href="/admin/admin-tokens">
				<KeySquare size={ICON.sm} /> Admin tokens
			</Button>
		{/if}
	{/snippet}

	<section class="flex flex-col gap-4">
		<SectionHeading>How an app authenticates</SectionHeading>
		<Card>
			<div class="flex flex-col gap-4 text-sm">
				<p class="text-fg">
					External apps call the content API under <span class="font-mono">/api/v1</span> with a
					<strong>Bearer JWT</strong>, which you can get for an account's email and password below, or with an API key in the
					<span class="font-mono">X-API-Key</span> header. A super admin creates API keys on the API keys page.
				</p>
				<p class="text-muted">
					Scripts that call the admin API under <span class="font-mono">/api/admin</span> use an
					{#if operator}<a href="/admin/admin-tokens" class="text-brand hover:underline">admin token</a>{:else}admin token{/if}:
					a Bearer credential that an administrator creates with named grants. It expires within 90 days, and every request made with it is logged.
				</p>
				<div class="flex flex-col gap-2">
					<p class="font-medium text-muted">Role capabilities</p>
					<Table label="Role capabilities">
						<thead>
							<tr>
								<th scope="col">Role</th>
								<th scope="col">Read content</th>
								<th scope="col">Write content</th>
								<th scope="col">Manage content types</th>
							</tr>
						</thead>
						<tbody>
							{#each roleCapabilities as row (row.role)}
								<tr>
									<td data-cell="nowrap" class="font-medium">{row.role}</td>
									<td data-cell="nowrap">{@render capability(row.read)}</td>
									<td data-cell="nowrap">{@render capability(row.write)}</td>
									<td data-cell="nowrap">{@render capability(row.schemas)}</td>
								</tr>
							{/each}
						</tbody>
					</Table>
					<p class="text-xs text-faint">
						A viewer or an editor can use only the content types that a rule on the
						<a href="/admin/settings/permissions" class="text-brand hover:underline">Permissions</a> page allows. A rule that names the
						admin role narrows what an admin can do.
					</p>
				</div>
				<div class="flex flex-col gap-1">
					<p class="font-medium text-muted">Example</p>
					<pre class="overflow-x-auto rounded-lg bg-surface-2 p-3 text-xs text-fg">curl -H "Authorization: Bearer $TOKEN" \
  "$API_HOST/api/v1/content/articles"</pre>
				</div>
			</div>
		</Card>
	</section>

	<section class="flex flex-col gap-4">
		<SectionHeading>Get an API token</SectionHeading>
		<Card>
			<div class="flex flex-col gap-4">
				<p class="text-sm text-muted">
					Exchange an account's email and password for a Bearer token, the same way an external app gets one. Give service accounts the
					<span class="font-mono text-xs">viewer</span> or
					<span class="font-mono text-xs">editor</span> role on the
					{#if superAdmin}<a href="/admin/users" class="text-brand hover:underline">Users</a>{:else}Users{/if} page. Only a super admin can open it.
				</p>
				<form method="POST" action="?/token" use:enhance={issue.enhance} class="flex flex-col gap-4">
					<div class="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
						<Input id="tok-email" name="email" label="Email" type="email" bind:value={tokenEmail} autocomplete="off" />
						<PasswordInput id="tok-pw" name="password" label="Password" bind:value={tokenPassword} autocomplete="current-password" />
					</div>
					<div class="flex justify-end">
						<Button type="submit" variant="primary" disabled={!tokenEmail || !tokenPassword} loading={issue.pending}>Generate token</Button>
					</div>
				</form>

				{#if tokenError}
					<div data-testid="token-error">
						<Alert tone="danger">{tokenError}</Alert>
					</div>
				{/if}

				{#if tokenResult}
					<div class="grid" transition:motion.collapse|global>
						<div class="min-h-0">
							<!-- Keyed on the token, so a new one arrives masked again. -->
							{#key tokenResult}
								<CopyField id="bearer-token" label="Bearer token" value={tokenResult} secret copyLabel="Copy the token" />
							{/key}
						</div>
					</div>
				{/if}
			</div>
		</Card>
	</section>
</PageShell>
