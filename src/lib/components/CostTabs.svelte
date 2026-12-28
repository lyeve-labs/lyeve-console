<script lang="ts">
	/**
	 * The strip the three tenant cost pages carry.
	 *
	 * This month's spend is a reading, and budgets and prices are two settings
	 * changed at different times, so each is a page with its own load and its
	 * own form actions.
	 */
	import { Tabs } from '@lyeve-labs/ui-kit';

	interface Props {
		/** Which page is on screen. */
		active: 'month' | 'budgets' | 'prices';
	}

	let { active }: Props = $props();

	const items = [
		{ id: 'month', label: 'This month', href: '/admin/tenants/costs' },
		{ id: 'budgets', label: 'Budgets', href: '/admin/tenants/costs/budgets' },
		{ id: 'prices', label: 'Prices', href: '/admin/tenants/costs/prices' }
	];
</script>

<Tabs {items} {active} label="Tenant costs" />
