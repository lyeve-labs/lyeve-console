<script lang="ts">
	/**
	 * The strip every API lab carries.
	 *
	 * Each lab is a route rather than a panel, so a lab can be linked and
	 * reloaded, and no lab pays for another's reads. The gRPC lab reads the
	 * listener's status, which only a super admin may read, so the strip hides
	 * it from everyone else.
	 */
	import { Tabs } from '@lyeve-labs/ui-kit';

	interface Props {
		/** Which lab is on screen. */
		active: 'rest' | 'graphql' | 'grpc' | 'streams';
		/** Whether the reader may open the gRPC lab. */
		superAdmin: boolean;
	}

	let { active, superAdmin }: Props = $props();

	const items = $derived([
		{ id: 'rest', label: 'REST', href: '/admin/api-labs' },
		{ id: 'graphql', label: 'GraphQL', href: '/admin/api-labs/graphql' },
		...(superAdmin ? [{ id: 'grpc', label: 'gRPC', href: '/admin/api-labs/grpc' }] : []),
		{ id: 'streams', label: 'Streams', href: '/admin/api-labs/streams' }
	]);
</script>

<Tabs {items} {active} label="API labs" />
