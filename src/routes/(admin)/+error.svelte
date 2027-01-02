<script lang="ts">
	import { page } from '$app/state';
	import { PageShell } from '@lyeve-labs/ui-kit';
	import ErrorPanel from '#lib/components/ErrorPanel.svelte';
	import { BUSY, OUTAGE } from '#lib/outage.ts';

	// SvelteKit passes no props to +error.svelte. The status and the error body
	// are only reachable through the page state.
	const status = $derived(page.status);
	const message = $derived(page.error?.message ?? '');

	// The list each detail page's record belongs to, by the route that failed,
	// so a record that no longer exists leads back to where it was listed.
	const LISTS: Record<string, { href: string; label: string }> = {
		'/(admin)/admin/releases/[id]': { href: '/admin/releases', label: 'releases' },
		'/(admin)/admin/flows/[id]': { href: '/admin/flows', label: 'flows' },
		'/(admin)/admin/experiments/[id]': { href: '/admin/experiments', label: 'experiments' },
		'/(admin)/admin/ai/transcripts/[id]': { href: '/admin/ai/transcripts', label: 'transcripts' },
		'/(admin)/admin/ai/providers/[id]': { href: '/admin/ai/providers', label: 'providers' },
		'/(admin)/admin/ai/prompts/[use_case]': { href: '/admin/ai/prompts', label: 'prompts' },
		'/(admin)/admin/settings/customization/pages/[slug]': { href: '/admin/settings/customization/pages', label: 'pages' },
	};
	const list = $derived(page.route.id ? LISTS[page.route.id] : undefined);
</script>

<!-- Inside the console's frame, so it takes the page gutter and rhythm every
     other screen takes rather than centering itself in a viewport it does not
     own. -->
<PageShell
	title="Could not open this page"
	documentTitle={status === 404
		? 'Not found'
		: status === 401
			? 'Not signed in'
			: status === 402 || status === 403
				? 'No access'
				: status === 429
					? BUSY.title
					: status === 503
						? OUTAGE.title
						: 'Could not open this page'}
	titleHidden
	width="wide"
>
	<ErrorPanel level={2} {status} {message} {list} homeHref="/admin" homeLabel="Dashboard" />
</PageShell>
