<script lang="ts">
	/**
	 * The strip the two import pages carry.
	 *
	 * The mapping templates are a list of their own with their own drawer and
	 * actions, so they are a route beside the paginated history rather than a
	 * section under it.
	 */
	import { Tabs } from '@lyeve-labs/ui-kit';

	interface Props {
		/** Which page is on screen. */
		active: 'history' | 'templates';
	}

	let { active }: Props = $props();

	const items = [
		{ id: 'history', label: 'History', href: '/admin/imports' },
		{ id: 'templates', label: 'Mapping templates', href: '/admin/imports/templates' },
	];
</script>

<Tabs {items} {active} label="Imports" />
