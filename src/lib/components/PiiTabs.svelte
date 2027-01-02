<script lang="ts">
	/**
	 * The strip both PII masking pages carry.
	 *
	 * The rules are a setting, and the unmasked reads are the log an auditor
	 * reads with its own filter and pages. Each is a route of its own, so the
	 * log pages without reading the rules, and a page of reads stays a link.
	 */
	import { Tabs } from '@lyeve-labs/ui-kit';

	interface Props {
		/** Which page is on screen. */
		active: 'rules' | 'reads';
	}

	let { active }: Props = $props();

	const items = [
		{ id: 'rules', label: 'Rules', href: '/admin/settings/pii' },
		{ id: 'reads', label: 'Unmasked reads', href: '/admin/settings/pii/reads' },
	];
</script>

<Tabs {items} {active} label="PII masking" />
