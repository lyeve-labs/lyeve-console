<!-- Stands in for a page with an open drawer, so a test reads whether the
     shell keeps the form while it holds typed text. -->
<script lang="ts">
	import { Input } from '@lyeve-labs/ui-kit';
	import { unsavedEdits } from '#lib/unsaved.svelte.ts';

	const edits = unsavedEdits();
</script>

<form data-testid="page-form" {@attach edits.form}><Input id="page-name" label="Name" name="name" value="" /></form>
