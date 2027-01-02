<script lang="ts">
	/**
	 * The strip every customization page carries.
	 *
	 * Brand, menu, dashboard and pages are separate features of one settings
	 * document. Each is a route with its own load and form actions, so a save
	 * on one reruns only that tab's load and leaves the others' unsaved edits
	 * alone.
	 */
	import { Tabs } from '@lyeve-labs/ui-kit';

	interface Props {
		/** Which feature is on screen. */
		active: 'brand' | 'menu' | 'dashboard' | 'pages';
	}

	let { active }: Props = $props();

	const items = [
		{ id: 'brand', label: 'Brand', href: '/admin/settings/customization' },
		{ id: 'menu', label: 'Menu', href: '/admin/settings/customization/menu' },
		{ id: 'dashboard', label: 'Dashboard', href: '/admin/settings/customization/dashboard' },
		{ id: 'pages', label: 'Pages', href: '/admin/settings/customization/pages' }
	];
</script>

<Tabs {items} {active} label="Customization" />
