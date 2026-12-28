<script lang="ts">
	/**
	 * The strip both audit pages carry.
	 *
	 * Entries and retention are one plugin over one table, so they share one
	 * strip. A legal hold is raised by somebody already reading the entries it
	 * protects.
	 *
	 * These are routes rather than panels in one page. Each half keeps its own
	 * load and its own form actions, a filtered view stays a link somebody can
	 * keep, and neither page pays to render the other's data.
	 */
	import { Tabs } from '@lyeve-labs/ui-kit';

	interface Props {
		/** Which half is on screen. */
		active: 'entries' | 'retention' | 'sinks';
		/** Entry count, when the page has already read it. */
		entries?: number;
		/** Policies plus holds, when the page has already read them. */
		rules?: number;
		/** Streaming destinations, when the page has already read them. */
		sinks?: number;
	}

	let { active, entries, rules, sinks }: Props = $props();

	const items = $derived([
		{ id: 'entries', label: 'Entries', href: '/admin/audit-log', count: entries },
		{ id: 'retention', label: 'Retention and holds', href: '/admin/audit-log/retention', count: rules },
		{ id: 'sinks', label: 'Streaming', href: '/admin/audit-log/sinks', count: sinks }
	]);
</script>

<Tabs {items} {active} label="Audit log" />
