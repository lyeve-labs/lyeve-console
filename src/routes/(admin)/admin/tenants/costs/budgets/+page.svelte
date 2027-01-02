<script lang="ts">
	import {
		Alert,
		Badge,
		Button,
		DatePicker,
		Drawer,
		EmptyState,
		Input,
		PageShell,
		SegmentedControl,
		Select,
		Table,
	} from '@lyeve-labs/ui-kit';
	import { enhance } from '#lib/enhance.ts';
	import type { SubmitFunction } from '$app/forms';
	import Coins from '@lucide/svelte/icons/coins';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import type { ActionData, PageData } from './$types';
	import CostTabs from '#lib/components/CostTabs.svelte';
	import NotEnabled from '#lib/components/NotEnabled.svelte';
	import GateNotice from '#lib/components/GateNotice.svelte';
	import FormErrors from '#lib/components/FormErrors.svelte';
	import { confirmed, drawerFailure, submitter } from '#lib/forms.svelte.ts';
	import { BUDGET_PERIODS, RESOURCE_TYPES, type BudgetPeriod, type ResourceType } from '#lib/api/cost.ts';
	import { formatDate, NO_VALUE } from '#lib/format.ts';
	import { coversWholeMonths, lastDay, periodDays } from '#lib/cost/forms.ts';
	import { ICON } from '#lib/icon.ts';
	import { unsavedEdits } from '#lib/unsaved.svelte.ts';
	import { RAISE_PINNED_CELL } from '#lib/pinned-cell.ts';

	const drawerEdits = unsavedEdits();

	let { data, form }: { data: PageData; form: ActionData } = $props();

	// The tenant list is the super admin's. An admin who can read this page
	// would be sent to a 403 by a way back that names it.
	const back = $derived(
		data.user?.roles?.includes('super_admin') ? { href: '/admin/tenants', label: 'Tenants' } : undefined,
	);

	const submit = submitter(() => (open = false), { reloadOnFailure: true });

	const budgets = $derived(data.budgets.ok ? data.budgets.value : null);
	const cutBudgets = $derived(
		(budgets ?? []).filter((b) => Date.parse(b.period_end) > Date.now() && !coversWholeMonths(b.period_start, b.period_end)),
	);

	const RESOURCE_LABEL: Record<ResourceType, string> = {
		database: 'Database',
		storage: 'Storage',
		bandwidth: 'Bandwidth',
		compute: 'Compute',
		ai: 'AI',
	};

	function money(amount: string, currency: string): string {
		return currency ? `${amount} ${currency}` : amount;
	}

	/*
	 * Both forms report through the one `form`, and each failure names its
	 * action. The drawer shows only a failed create that came back after it
	 * opened, so a failed delete is no failure of the next budget opened.
	 */
	type Result = { action?: string; error?: string; locked?: boolean; saved?: boolean } | null;
	const failure = drawerFailure(() => form as Result, ['createBudget']);
	const budgetFailure = $derived(failure.drawer?.error ? failure.drawer : null);
	const listFailure = $derived(failure.page?.error ? failure.page : null);
	const saved = $derived((form as Result)?.saved === true);

	// The budget drawer.
	let open = $state(false);
	let budgetName = $state('');
	let budgetAmount = $state('');
	let budgetCurrency = $state('USD');
	let budgetPeriod = $state<BudgetPeriod>('monthly');
	let budgetResource = $state<string | null>('');
	let budgetThresholds = $state('50, 80, 100');
	let budgetStart = $state('');
	let budgetEnd = $state('');
	// A day a person chose stays when the period changes.
	let daysChosen = $state(false);

	function followPeriod(period: BudgetPeriod) {
		if (daysChosen) return;
		const days = periodDays(period, new Date());
		budgetStart = days.first;
		budgetEnd = days.last;
	}

	function openCreate() {
		failure.opened();
		budgetName = '';
		budgetAmount = '';
		budgetCurrency = 'USD';
		budgetPeriod = 'monthly';
		budgetResource = '';
		budgetThresholds = '50, 80, 100';
		daysChosen = false;
		followPeriod('monthly');
		open = true;
	}

	const periodOptions = BUDGET_PERIODS.map((p) => ({ value: p, label: p[0].toUpperCase() + p.slice(1) }));
	const resourceOptions = [
		{ value: '', label: 'Every resource' },
		...RESOURCE_TYPES.map((r) => ({ value: r, label: RESOURCE_LABEL[r] })),
	];

	function deleteBudget(label: string): SubmitFunction {
		return confirmed(`Delete budget ${label}?`, 'Its threshold history is deleted too.', {
			confirmLabel: 'Delete',
			success: `Budget ${label} deleted.`,
		});
	}
</script>

{#snippet betaBadge()}
	<Badge tone="violet" size="sm">Beta</Badge>
{/snippet}

<PageShell
	title="Tenant costs"
	documentTitle="Budgets - Tenant costs"
	description="Set a budget and see how close spending is to it."
	width="wide"
	{back}
	badge={data.enabled ? betaBadge : undefined}
>
	{#snippet actions()}
		{#if data.enabled}
			<!-- A budget list that could not be read offers no write against it. -->
			{#if budgets}
				<Button variant="primary" size="sm" onclick={openCreate}>
					<Plus size={ICON.sm} /> New budget
				</Button>
			{/if}
		{/if}
	{/snippet}

	<CostTabs active="budgets" />

	{#if !data.enabled}
		<NotEnabled
			level={2}
			title="Tenant costs"
			description="See what each tenant's usage costs, set prices and track budgets."
			url={data.upgradeUrl}
		/>
	{:else}
		<section class="flex flex-col gap-4" aria-label="Budgets">
			{#if listFailure}
				<Alert tone={listFailure.locked ? 'warn' : 'danger'}>{listFailure.error}</Alert>
			{:else if saved}
				<Alert tone="success" autoDismiss>Budgets saved.</Alert>
			{/if}
			{#if cutBudgets.length > 0}
				<Alert tone="warn">
					Some budgets start or end partway through a month: {cutBudgets.map((b) => b.name).join(', ')}. Metered costs for a
					month that is only partly covered are not counted. Delete each one and create it again with whole months, unless you
					use it only for costs you post yourself.
				</Alert>
			{/if}
			{#if budgets && budgets.length > 0}
				<Table actions label="Budgets" class={RAISE_PINNED_CELL}>
					<thead>
						<tr>
							<th scope="col">Name</th>
							<th scope="col">Resource</th>
							<th scope="col">Period</th>
							<th scope="col">Amount</th>
							<th scope="col">Spend</th>
							<th scope="col">Window</th>
							<th scope="col">Alerts at</th>
							<th scope="col">Actions</th>
						</tr>
					</thead>
					<tbody>
						{#each budgets as budget (budget.id)}
							<tr data-testid="budget-row">
								<td data-cell="nowrap" class="font-medium text-fg">{budget.name}</td>
								<td data-cell="nowrap">{budget.resource_type ? RESOURCE_LABEL[budget.resource_type] : 'Every resource'}</td>
								<td data-cell="nowrap">{budget.period}</td>
								<td data-cell="nowrap" class="font-mono text-xs">{money(budget.amount, budget.currency)}</td>
								<td data-cell="nowrap" class="font-mono text-xs">{budget.current_spend}</td>
								<td data-cell="nowrap" class="text-xs text-muted">
									{formatDate(budget.period_start)} to {formatDate(lastDay(budget.period_end))}
								</td>
								<td data-cell="nowrap" class="text-xs text-muted">{budget.alert_thresholds.map((t) => `${t}%`).join(', ') || NO_VALUE}</td>
								<td>
									<form method="POST" action="?/deleteBudget" use:enhance={deleteBudget(budget.name)}>
										<input type="hidden" name="id" value={budget.id} />
										<Button
											variant="ghost"
											size="sm"
											type="submit"
											title="Delete"
											aria-label="Delete {budget.name}"
										>
											<Trash2 size={ICON.sm} />
										</Button>
									</form>
								</td>
							</tr>
						{/each}
					</tbody>
				</Table>
			{:else if budgets}
				<EmptyState level={2}
					title="No budgets yet"
					description="Create a budget to cap spend over a month, quarter or year, for one resource or all of them. An event is published when spend crosses a threshold."
				>
					{#snippet iconSnippet()}<Coins size={ICON.lg} />{/snippet}
					{#snippet action()}
						<Button variant="secondary" onclick={openCreate}>
							<Plus size={ICON.sm} /> New budget
						</Button>
					{/snippet}
				</EmptyState>
			{:else if !data.budgets.ok}
				<GateNotice level={2} gate={data.budgets.gate} title="the budgets" absent="Cost budgets are not included in this build." />
			{/if}
		</section>
	{/if}
</PageShell>

<Drawer dirty={drawerEdits.dirty} bind:open title="New budget">
	<form {@attach drawerEdits.form}
		method="POST"
		action="?/createBudget"
		id="budget-form"
		use:enhance={submit.enhance}
		class="flex flex-col gap-4"
	>
		<!-- A refusal for a license that does not include the ledger keeps the warn
		     tone the list gives it. Both regions stay mounted, so either message
		     arrives in a region a screen reader already watches. -->
		<FormErrors message={budgetFailure && !budgetFailure.locked ? budgetFailure.error : undefined} />
		<div class="contents" aria-live="assertive" aria-atomic="true">
			{#if budgetFailure?.locked}
				<Alert tone="warn">{budgetFailure.error}</Alert>
			{/if}
		</div>
		<input type="hidden" name="period_start" value={budgetStart} />
		<input type="hidden" name="period_end" value={budgetEnd} />
		<Input id="budget-name" name="name" label="Name" required bind:value={budgetName} placeholder="Q4 storage" />
		<div class="grid gap-4 sm:grid-cols-2">
			<Input
				id="budget-amount"
				name="amount"
				label="Amount"
				required
				hint="A decimal, in the currency beside it."
				bind:value={budgetAmount}
				autocomplete="off"
				mono
			/>
			<Input
				id="budget-currency"
				name="currency"
				label="Currency"
				bind:value={budgetCurrency}
				autocomplete="off"
				mono
			/>
		</div>
		<div class="grid gap-4 sm:grid-cols-2">
			<SegmentedControl name="period" label="Period" options={periodOptions} bind:value={budgetPeriod} onchange={followPeriod} />
			<Select
				id="budget-resource"
				name="resource_type"
				label="Resource"
				options={resourceOptions}
				bind:value={budgetResource}
			/>
		</div>
		<div class="grid gap-4 sm:grid-cols-2">
			<DatePicker id="budget-start" label="First day" hint="The first day of a month." bind:value={budgetStart} onchange={() => (daysChosen = true)} required />
			<DatePicker id="budget-end" label="Last day" hint="The last day of a month." bind:value={budgetEnd} onchange={() => (daysChosen = true)} required />
		</div>
		<Input
			id="budget-thresholds"
			name="alert_thresholds"
			label="Alert thresholds"
			hint="Percentages of the amount, comma separated. Each publishes cost.budget.exceeded once per window."
			bind:value={budgetThresholds}
			autocomplete="off"
			mono
		/>
	</form>
	{#snippet footer()}
		<Button variant="secondary" onclick={() => (open = false)}>Cancel</Button>
		<Button variant="primary" type="submit" form="budget-form" loading={submit.pending}>Create</Button>
	{/snippet}
</Drawer>
