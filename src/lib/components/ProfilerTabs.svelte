<script lang="ts">
	/**
	 * The strip the three profiler pages carry.
	 *
	 * Timings, memory and the CPU capture are one plugin, but a flamegraph
	 * blocks for its window and the memory trend is read on its own schedule,
	 * so each is a route with its own load and neither pays for the others.
	 */
	import { Tabs } from '@lyeve-labs/ui-kit';

	interface Props {
		/** Which page is on screen. */
		active: 'timings' | 'memory' | 'capture';
	}

	let { active }: Props = $props();

	const items = [
		{ id: 'timings', label: 'Timings', href: '/admin/observability/profiler' },
		{ id: 'memory', label: 'Memory', href: '/admin/observability/profiler/memory' },
		{ id: 'capture', label: 'Profiles', href: '/admin/observability/profiler/capture' },
	];
</script>

<Tabs {items} {active} label="Profiler" />
