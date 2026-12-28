<script lang="ts">
	/**
	 * The strip the three search pages carry.
	 *
	 * Running a query is a daily task, and the synonyms, the public search and
	 * the ranking weights are setup. Each is its own route, so a query reloads
	 * only the results and each setting keeps its own load and form actions.
	 */
	import { Tabs } from '@lyeve-labs/ui-kit';

	interface Props {
		/** Which page is on screen. */
		active: 'search' | 'synonyms' | 'settings';
	}

	let { active }: Props = $props();

	const items = [
		{ id: 'search', label: 'Search', href: '/admin/search' },
		{ id: 'synonyms', label: 'Synonyms', href: '/admin/search/synonyms' },
		{ id: 'settings', label: 'Settings', href: '/admin/search/settings' },
	];
</script>

<Tabs {items} {active} label="Search" />
