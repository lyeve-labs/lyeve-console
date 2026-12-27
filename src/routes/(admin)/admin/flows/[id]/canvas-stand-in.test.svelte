<!-- Stands in for the visual flow editor, which a build may not carry: a
     focusable surface that takes the keyboard, followed by a control, so a
     test can tell the surface from the first control in the editor. It keeps
     each move of the view the page asks for. -->
<script module lang="ts">
	export const moves: string[] = [];
</script>

<script lang="ts">
	let { definition = $bindable(), selected = $bindable() }: { definition?: unknown; selected?: unknown; [prop: string]: unknown } = $props();

	export function undo() {}
	export function redo() {}
	export function autoLayout() {}
	export function addNodeAtCenter() {}
	export function addNoteAtCenter() {}
	export function deleteSelection() {}
	export function fit() {}
	export function openingFit() {
		moves.push('fit');
	}
	export function reveal(id: string) {
		moves.push(`reveal ${id}`);
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div tabindex="0" role="application" aria-label="Flow canvas" data-definition={JSON.stringify(definition)} data-selected={JSON.stringify(selected)}></div>
<button type="button">Trigger</button>
