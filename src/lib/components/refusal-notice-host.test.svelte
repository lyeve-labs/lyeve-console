<!-- Provides the instance the way the layout does, so a case can say what the
     engine sent and read what the refusal notice makes of it. -->
<script lang="ts">
	import RefusalNotice from './RefusalNotice.svelte';
	import { provideInstance } from '#lib/instance.svelte.ts';
	import type { Refusal } from '#lib/api/refusal.ts';
	import type { LicenseEntitlements } from '#lib/entitlements.ts';

	let { refusal, entitlements = null, roles = [] }: { refusal: Refusal; entitlements?: LicenseEntitlements | null; roles?: string[] } = $props();

	provideInstance(() => ({ entitlements, roles }));
</script>

<RefusalNotice {refusal} />
