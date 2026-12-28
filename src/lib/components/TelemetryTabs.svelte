<script lang="ts">
	/**
	 * The strip both telemetry pages carry.
	 *
	 * Browsing the metrics is a reading, and the destination and the exporters
	 * are export configuration, so each is a route with its own load and its
	 * own form actions.
	 */
	import { Tabs } from '@lyeve-labs/ui-kit';

	interface Props {
		/** Which page is on screen. */
		active: 'metrics' | 'export';
	}

	let { active }: Props = $props();

	const items = [
		{ id: 'metrics', label: 'Metrics', href: '/admin/observability/telemetry' },
		{ id: 'export', label: 'Export', href: '/admin/observability/telemetry/export' },
	];
</script>

<Tabs {items} {active} label="Telemetry" />
