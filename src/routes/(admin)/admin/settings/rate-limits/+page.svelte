<script lang="ts">
	import {
		Alert,
		Badge,
		Button,
		EmptyState,
		PageShell,
		SectionHeading,
		Stat,
		Table,
		Pagination,
	} from '@lyeve-labs/ui-kit';
	import { enhance } from '#lib/enhance.ts';
	import { confirmed, drawerFailure } from '#lib/forms.svelte.ts';
	import { formatCount, plural } from '#lib/format.ts';
	import type { SubmitFunction } from '$app/forms';
	import Copy from '@lucide/svelte/icons/copy';
	import Gauge from '@lucide/svelte/icons/gauge';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Plus from '@lucide/svelte/icons/plus';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import NotEnabled from '#lib/components/NotEnabled.svelte';
	import GateNotice from '#lib/components/GateNotice.svelte';
	import RateLimitTabs from '#lib/components/RateLimitTabs.svelte';
	import {
		audienceLabel,
		blocksEverything,
		rateLabel,
		scopeLabel,
		scopeTone,
		windowLabel,
		type Protection,
		type RateRule,
	} from '#lib/api/rate-limit.ts';
	import type { ActionData, PageData } from './$types';
	import { pageHref, pageNumber } from '#lib/api/list.ts';
	import { ICON } from '#lib/icon.ts';
	import RuleDrawer from './RuleDrawer.svelte';
	import GlobalDrawer from './GlobalDrawer.svelte';
	import ProtectionDrawer from './ProtectionDrawer.svelte';
	import { RAISE_PINNED_CELL } from '#lib/pinned-cell.ts';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	/*
	 * Every form here reports through the one `form`, so each failure names the
	 * action that caused it. A drawer shows only its own action's failure, and
	 * only one that came back after it opened, so a failed delete never reads
	 * as a failure of the next form opened. The page shows the row actions'.
	 */
	const failure = drawerFailure(() => form as { action?: string; error?: string } | null, ['rule', 'global', 'protection']);
	const failureOf = (action: string) => (failure.drawer?.action === action ? (failure.drawer.error ?? '') : '');
	const ruleError = $derived(failureOf('rule'));
	const globalError = $derived(failureOf('global'));
	const protectionError = $derived(failureOf('protection'));
	const formError = $derived(
		failure.page?.action === 'delete' || failure.page?.action === 'resetProtection' ? (failure.page.error ?? '') : '',
	);
	const blocking = $derived(data.rules.filter(blocksEverything));
	const overview = $derived(data.overview);
	// Unknown is its own state: a failed read is neither locked nor unlocked.
	const customEnabled = $derived(overview?.custom_licensed ?? null);
	const unenforced = $derived(data.rules.filter((r) => !r.enforced));
	// The rules are paged, so the count comes from the engine's total when it
	// states one, not from the rows on this page.
	const stored = $derived(data.total ?? data.rules.length);
	// The engine states no total of the enforced ones, so on a paged list the
	// figure says it counts this page.
	const paged = $derived(data.hasMore || data.offset > 0);
	const canEditProtections = $derived(data.superAdmin && customEnabled === true);
	const protectionActions = $derived(
		canEditProtections || (data.superAdmin && (overview?.protections ?? []).some((p) => p.customized)),
	);

	/**
	 * Whether this reader may change or delete a rule. A rule with no tenant
	 * applies to every tenant, and the plugin keeps those for a super admin, so
	 * an admin sees them listed beside their own and cannot change them.
	 */
	const canChange = (r: RateRule) => data.superAdmin || Boolean(r.tenant_id);

	/*
	 * Each drawer owns its fields and is opened through the function it
	 * exports. The page stamps the result each one opened over, because the
	 * failure tags above are read against that one stamp.
	 */
	let ruleDrawer = $state<ReturnType<typeof RuleDrawer>>();
	let globalDrawer = $state<ReturnType<typeof GlobalDrawer>>();
	let protectionDrawer = $state<ReturnType<typeof ProtectionDrawer>>();

	function openCreate() {
		failure.opened();
		ruleDrawer?.openCreate();
	}

	function openEdit(r: RateRule) {
		failure.opened();
		ruleDrawer?.openEdit(r);
	}

	function openDuplicate(r: RateRule) {
		failure.opened();
		ruleDrawer?.openDuplicate(r, data.rules.map((x) => x.endpoint));
	}

	function openGlobal() {
		failure.opened();
		globalDrawer?.openGlobal(overview?.global);
	}

	function openProtection(p: Protection) {
		failure.opened();
		protectionDrawer?.openProtection(p);
	}

	function removeRule(r: RateRule): SubmitFunction {
		return confirmed(
			`Delete rule ${r.endpoint}?`,
			r.enforced
				? 'That endpoint stops being limited by it immediately.'
				: 'The rule is not being enforced, so nothing changes for callers.',
			{ confirmLabel: 'Delete', success: 'Rule deleted' },
		);
	}

	function resetOne(p: Protection): SubmitFunction {
		return confirmed(
			`Reset ${p.name}?`,
			`It returns to ${windowLabel(p.default_requests, p.default_window_seconds)}.`,
			{ confirmLabel: 'Reset', success: `Reset ${p.name}` },
		);
	}
</script>

<PageShell
	title="Rate limits"
	description="See and change each rate limit on this engine."
	width="wide"
	back={{ href: '/admin/settings', label: 'Settings' }}
>
	{#snippet actions()}
		{#if data.gate.state === 'ok' && customEnabled === true}
			<Button variant="primary" size="sm" onclick={openCreate}>
				<Plus size={ICON.sm} /> New rule
			</Button>
		{/if}
	{/snippet}

	<RateLimitTabs active="limits" />

	{#if data.gate.state !== 'ok'}
		<GateNotice
			level={2}
			gate={data.gate}
			title="Rate limits"
			absent="Rate limiting is not included in this build."
		/>
	{:else}
		{#if formError}
			<Alert tone="danger">{formError}</Alert>
		{/if}
		{#if !overview}
			<Alert tone="warn">
				Could not load the global limit, the protections or whether custom rules are enabled. The custom rules below are listed, but whether they are enforced is unknown. Reload the page to try again.
			</Alert>
		{/if}

		<div class="grid gap-4 sm:grid-cols-2">
			<Stat size="sm" label="Custom rules" value={formatCount(stored)} />
			<Stat
				size="sm"
				label={paged ? 'Enforced on this page' : 'Enforced'}
				value={data.rules.filter((r) => r.enforced).length}
				tone={unenforced.length > 0 ? 'warn' : 'neutral'}
			/>
		</div>

		{#if overview}
			<section class="flex flex-col gap-4">
				<SectionHeading level={2}>Global limit</SectionHeading>
				<Table actions={data.superAdmin} label="Global limit" class={RAISE_PINNED_CELL}>
					<thead>
						<tr>
							<th scope="col">Applies to</th>
							<th scope="col">Rate</th>
							<th scope="col">Burst</th>
							<th scope="col">State</th>
							{#if data.superAdmin}
								<th scope="col"><span class="sr-only">Actions</span></th>
							{/if}
						</tr>
					</thead>
					<tbody>
						{#if overview.global}
							<tr>
								<td data-cell="nowrap" class="text-xs">Per address, tenants without their own limit</td>
								<td data-cell="nowrap" class="text-xs text-faint">{rateLabel(overview.global.rate)}</td>
								<td data-cell="nowrap" class="font-mono text-xs">{formatCount(overview.global.burst)}</td>
								<td data-cell="nowrap">
									<Badge tone={overview.global.enabled ? 'success' : 'neutral'}>
										{overview.global.enabled ? 'On' : 'Off'}
									</Badge>
								</td>
								{#if data.superAdmin}
									<td>
										<div class="flex justify-end">
											<Button
												variant="ghost"
												size="sm"
												aria-label="Edit the global limit"
												onclick={openGlobal}
											>
												<Pencil size={ICON.sm} />
											</Button>
										</div>
									</td>
								{/if}
							</tr>
						{:else}
							<tr>
								<td colspan={data.superAdmin ? 5 : 4} class="text-xs text-muted">
									The global limit is missing. It is created each time the engine starts.
								</td>
							</tr>
						{/if}
					</tbody>
				</Table>
			</section>

		{/if}

		{#if overview && data.superAdmin}
			<!-- Instance-wide sign-in thresholds. The engine returns them to a
			     super admin only: on a shared instance they would tell a
			     tenant's admin how fast to pace a credential-stuffing run. -->
			<section class="flex flex-col gap-4">
				<SectionHeading level={2}>Sign-in and reset protections</SectionHeading>
				<p class="text-xs text-muted">
					These are built in and enforced on every engine.
					{#if customEnabled === false}
						Your license does not include changing them.
					{/if}
				</p>
				<Table actions={protectionActions} label="Protections" class={RAISE_PINNED_CELL}>
					<thead>
						<tr>
							<th scope="col">Protection</th>
							<th scope="col">Limit</th>
							<th scope="col">Shipped value</th>
							{#if protectionActions}
								<th scope="col"><span class="sr-only">Actions</span></th>
							{/if}
						</tr>
					</thead>
					<tbody>
						{#each overview.protections as p (p.name)}
							<tr>
								<td>
									<span class="font-mono text-xs text-fg">{p.name}</span>
									<span class="block text-xs text-muted">{p.description}</span>
								</td>
								<td data-cell="nowrap" class="text-xs">
									{windowLabel(p.requests, p.window_seconds)}
									{#if p.customized}
										<Badge tone="warn">Changed</Badge>
									{/if}
								</td>
								<td data-cell="nowrap" class="text-xs text-faint">
									{windowLabel(p.default_requests, p.default_window_seconds)}
								</td>
								{#if protectionActions}
									<td>
										<div class="flex items-center justify-end gap-1">
											{#if canEditProtections}
												<Button
													variant="ghost"
													size="sm"
													aria-label="Edit {p.name}"
													onclick={() => openProtection(p)}
												>
													<Pencil size={ICON.sm} />
												</Button>
											{/if}
											{#if data.superAdmin && p.customized}
												<form method="POST" action="?/resetProtection" use:enhance={resetOne(p)}>
													<input type="hidden" name="name" value={p.name} />
													<Button
														variant="ghost"
														size="sm"
														type="submit"
														aria-label="Reset {p.name} to its shipped value"
													>
														<RotateCcw size={ICON.sm} />
													</Button>
												</form>
											{/if}
										</div>
									</td>
								{/if}
							</tr>
						{/each}
					</tbody>
				</Table>
			</section>
		{/if}

		<section class="flex flex-col gap-4">
			<SectionHeading level={2}>Custom rules</SectionHeading>
			{#if customEnabled === false}
				<NotEnabled
					title="Custom rate limits"
					description="Set limits for an endpoint, a tenant or a role, counted by address or by signed-in account. You can also change the built-in sign-in and reset limits."
				/>
				{#if data.rules.some((r) => r.enforced)}
					<!-- The license gates changing a rule, not enforcing one. An older
					     plugin did stop enforcing, and its rows carry the badge below. -->
					<Alert tone="brand">
						Saved rules that are turned on still apply. Your license lets you delete a custom rule but not change it.
					</Alert>
				{/if}
			{/if}

			{#if blocking.length > 0}
				<!-- A stored rule with a burst of zero is a closed door whatever
				     the rate says. -->
				<Alert tone="danger">
					{blocking.length}
					{plural(blocking.length, 'rule blocks', 'rules block')} every request, not only the excess. A burst or rate of zero refuses even the first request.
				</Alert>
			{/if}

			{#if data.rules.length === 0}
				{#if customEnabled !== false}
					<EmptyState
						title="No custom rules yet"
						description="Only the global limit and the protections above apply."
					>
						{#snippet iconSnippet()}
							<Gauge size={ICON.lg} />
						{/snippet}
						{#snippet action()}
							{#if customEnabled === true}
								<Button variant="secondary" onclick={openCreate}>
									<Plus size={ICON.sm} /> New rule
								</Button>
							{/if}
						{/snippet}
					</EmptyState>
				{/if}
			{:else}
				<Table actions label="Custom rules" class={RAISE_PINNED_CELL}>
					<thead>
						<tr>
							<th scope="col">Endpoint</th>
							<th scope="col">Tenant</th>
							<th scope="col">Who</th>
							<th scope="col">Rate</th>
							<th scope="col">Burst</th>
							<th scope="col"><span class="sr-only">Actions</span></th>
						</tr>
					</thead>
					<tbody>
						{#each data.rules as r (r.id)}
							<tr>
								<td data-cell="nowrap">
									<span class="font-mono text-xs text-fg">{r.endpoint}</span>
									{#if !r.enabled}
										<Badge tone="neutral">Disabled</Badge>
									{:else if !r.enforced}
										<Badge tone="warn">Not enforced</Badge>
									{:else if blocksEverything(r)}
										<Badge tone="danger">Blocks everything</Badge>
									{/if}
								</td>
								<td data-cell="nowrap">
									<!-- An empty tenant means every tenant, which is what
									     leaving the field blank gives you. An empty cell
									     would read as "not applicable". -->
									<Badge tone={scopeTone(r)}>{scopeLabel(r)}</Badge>
								</td>
								<td data-cell="nowrap" class="text-xs">{audienceLabel(r)}</td>
								<td data-cell="nowrap" class="text-xs text-faint">{rateLabel(r.rate)}</td>
								<td data-cell="nowrap" class="font-mono text-xs">{formatCount(r.burst)}</td>
								<td>
									<div class="flex items-center justify-end gap-1">
										{#if !canChange(r)}
											<span class="text-xs text-muted">Only a super admin can change a rule for every tenant.</span>
										{/if}
										{#if customEnabled === true && canChange(r)}
											<Button
												variant="ghost"
												size="sm"
												aria-label="Edit the rule for {r.endpoint}"
												onclick={() => openEdit(r)}
											>
												<Pencil size={ICON.sm} />
											</Button>
										{/if}
										{#if customEnabled === true}
											<Button
												variant="ghost"
												size="sm"
												aria-label="Duplicate the rule for {r.endpoint}"
												onclick={() => openDuplicate(r)}
											>
												<Copy size={ICON.sm} />
											</Button>
										{/if}
										{#if canChange(r)}
											<form method="POST" action="?/delete" use:enhance={removeRule(r)}>
												<input type="hidden" name="id" value={r.id} />
												<Button
													variant="ghost"
													size="sm"
													type="submit"
													aria-label="Delete the rule for {r.endpoint}"
												>
													<Trash2 size={ICON.sm} />
												</Button>
											</form>
										{/if}
									</div>
								</td>
							</tr>
						{/each}
					</tbody>
				</Table>
				<Pagination
					page={pageNumber(data.offset, data.limit)}
					perPage={data.limit}
					count={data.rules.length}
					total={data.total ?? undefined}
					hasNext={data.hasMore}
					noun="rules"
					href={pageHref('/admin/settings/rate-limits', data.limit)}
				/>
			{/if}
		</section>

		{#if overview && overview.engine.length > 0}
			<section class="flex flex-col gap-4">
				<SectionHeading level={2}>Engine limits</SectionHeading>
				<p class="text-xs text-muted">
					These come from the engine's environment. Change them there, then restart the engine. Requests are checked against these and the limits above, except that a tenant limit replaces the global limit and the per-address engine limit for that tenant's requests. Health checks are never limited.
				</p>
				<Table label="Engine limits">
					<thead>
						<tr>
							<th scope="col">Endpoint</th>
							<th scope="col">Rate</th>
							<th scope="col">Burst</th>
							<th scope="col">Set by</th>
						</tr>
					</thead>
					<tbody>
						{#each overview.engine as e (e.scope + e.endpoint)}
							<tr>
								<td data-cell="nowrap">
									<span class="font-mono text-xs text-fg">{e.endpoint}</span>
									{#if e.scope === 'global'}
										<Badge tone="neutral">Per address</Badge>
									{/if}
								</td>
								<td data-cell="nowrap" class="text-xs text-faint">{rateLabel(e.rate)}</td>
								<td data-cell="nowrap" class="font-mono text-xs">{formatCount(e.burst)}</td>
								<td data-cell="nowrap">
									<Badge tone={e.source === 'environment' ? 'brand' : 'neutral'}>
										{e.source === 'environment' ? e.setting : 'Shipped default'}
									</Badge>
								</td>
							</tr>
						{/each}
					</tbody>
				</Table>
			</section>
		{/if}
	{/if}
</PageShell>

<RuleDrawer bind:this={ruleDrawer} error={ruleError} routes={data.routes} superAdmin={data.superAdmin} />

<GlobalDrawer bind:this={globalDrawer} error={globalError} />

<ProtectionDrawer bind:this={protectionDrawer} error={protectionError} />
