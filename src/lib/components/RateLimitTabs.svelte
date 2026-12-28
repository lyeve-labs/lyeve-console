<script lang="ts">
	/**
	 * The strip the four rate limit pages carry. An admin's sidebar opens the
	 * tenant controls and a super admin's opens the limits, and every reader
	 * gets all four tabs, as the single page before the split showed an admin
	 * every section but the instance-only controls inside them.
	 */
	import { Tabs } from '@lyeve-labs/ui-kit';

	interface Props {
		/** Which page is on screen. */
		active: 'limits' | 'live' | 'tenant' | 'refusals';
	}

	let { active }: Props = $props();

	const items = [
		{ id: 'limits', label: 'Limits', href: '/admin/settings/rate-limits' },
		{ id: 'live', label: 'Right now', href: '/admin/settings/rate-limits/live' },
		{ id: 'tenant', label: 'Tenant controls', href: '/admin/settings/rate-limits/tenant' },
		{ id: 'refusals', label: 'Refusal history', href: '/admin/settings/rate-limits/tenant/refusals' }
	];
</script>

<Tabs {items} {active} label="Rate limits" />
