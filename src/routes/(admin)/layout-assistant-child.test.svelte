<!-- Stands in for a page that opens the assistant with a question, the way
     the flow editor does, so the layout's half of the channel can be
     asserted alone. -->
<script lang="ts">
	import { useAssistantScreen } from '#lib/assistant/screen.svelte.ts';

	const assistant = useAssistantScreen();
</script>

<span data-testid="assistant-available">{assistant?.available ? 'yes' : 'no'}</span>
<button type="button" data-testid="ask-assistant" onclick={() => assistant?.ask('Explain the join node.')}>ask</button>
