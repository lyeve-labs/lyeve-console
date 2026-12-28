<script lang="ts">
	/**
	 * The strip the two review pages carry.
	 *
	 * The assignments are every reviewer's daily queue and the definitions are
	 * an administrator's setup, so each is its own route. Only an administrator
	 * may open the definitions, and a strip with one tab would offer nothing,
	 * so the strip draws only for an administrator.
	 */
	import { Tabs } from '@lyeve-labs/ui-kit';

	interface Props {
		/** Which page is on screen. */
		active: 'assignments' | 'definitions';
		/** Whether the reader may open the definitions. */
		operator: boolean;
	}

	let { active, operator }: Props = $props();

	const items = [
		{ id: 'assignments', label: 'Assignments', href: '/admin/reviews' },
		{ id: 'definitions', label: 'Definitions', href: '/admin/reviews/definitions' },
	];
</script>

{#if operator}
	<Tabs {items} {active} label="Reviews" />
{/if}
