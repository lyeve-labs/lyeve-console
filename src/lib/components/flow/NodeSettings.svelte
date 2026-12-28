<script lang="ts" module>
	/** The node a form was drawn for. A rename moves the id and keeps the object, so the form stays. */
	export interface DrawnNode {
		id: string;
		type: string;
	}
</script>

<script lang="ts">
	import { Alert, Collapsible, Input, SectionHeading } from '@lyeve-labs/ui-kit';
	import { untrack, type ComponentProps } from 'svelte';
	import InlineDataEditor from './InlineDataEditor.svelte';
	import NodeConfigForm from './NodeConfigForm.svelte';
	import { nodeById, specFor, updateNode, upstreamOf } from '#lib/flow/graph.ts';
	import { FILL_NODE } from '#lib/flow/fill.ts';
	import { isInlineDataSchema } from '#lib/flow/inline.ts';
	import type { FlowDefinition, FlowNode, NodeSpec } from '#lib/flow/types.ts';
	import type { ValidationError } from '#lib/api/flows.ts';

	type Lists = Pick<
		ComponentProps<typeof NodeConfigForm>,
		'schemas' | 'datasources' | 'datasourcesGate' | 'flows' | 'selfId' | 'events' | 'tables' | 'onintrospect'
	>;

	/** What a reader edits on one node: its name, its settings and its id. */
	interface Props extends Lists {
		drawn: DrawnNode;
		definition: FlowDefinition;
		catalog: NodeSpec[];
		errors: ValidationError[];
		warnings: ValidationError[];
		/** Whether Advanced is open, which the reader keeps from one node to the next. */
		advanced: boolean;
		onchange: (def: FlowDefinition) => void;
		onrename: (drawn: DrawnNode, id: string) => void;
	}

	let { drawn, definition, catalog, errors, warnings, advanced = $bindable(), onchange, onrename, ...lists }: Props = $props();

	// A field that writes as it loses focus does so after a press on the canvas
	// has moved the selection. The form holds the node it was drawn for, so the
	// text goes there and not to the node pressed.
	const held = untrack(() => drawn);
	const node = $derived(nodeById(definition, held.id));
	const nodeSpec = $derived(node ? specFor(catalog, node.type) : undefined);
	const upstream = $derived(node ? upstreamOf(definition, node.id) : []);
	const nodeErrors = $derived(node ? errors.filter((e) => e.node_id === node.id) : []);
	const nodeWarnings = $derived(node ? warnings.filter((w) => w.node_id === node.id) : []);

	function patch(next: Partial<FlowNode>) {
		// Looked up again, because a field can also write as its form is removed,
		// and an undo can leave a node of another type under the same id.
		if (nodeById(definition, held.id)?.type === held.type) onchange(updateNode(definition, held.id, next));
	}

	/** The engine writes a warning as a clause, and the inspector shows it as a sentence. */
	function asSentence(message: string): string {
		const s = message.charAt(0).toUpperCase() + message.slice(1);
		return s.endsWith('.') ? s : `${s}.`;
	}
</script>

{#if node}
	<Input id="node-name" label="Name" value={node.name ?? ''} oninput={(e) => patch({ name: e.currentTarget.value })} />
	{#if nodeSpec && isInlineDataSchema(nodeSpec.config_schema)}
		<InlineDataEditor
			schema={nodeSpec.config_schema}
			value={node.config}
			errors={nodeErrors}
			idPrefix="node-{node.id}"
			onchange={(config) => patch({ config })}
		/>
	{:else if nodeSpec}
		<NodeConfigForm
			{...lists}
			schema={nodeSpec.config_schema}
			value={node.config}
			errors={nodeErrors}
			idPrefix="node-{node.id}"
			fillNode={node.type === FILL_NODE}
			onchange={(config) => patch({ config })}
		/>
	{:else}
		<p class="text-sm text-danger">{node.type} is not a known node type, so its settings cannot be edited here.</p>
	{/if}
	{#if nodeWarnings.length > 0}
		<div data-testid="node-warnings">
			<Alert tone="warn">
				{#each nodeWarnings as w (w.path + w.message)}
					<p>{asSentence(w.message)}</p>
				{/each}
			</Alert>
		</div>
	{/if}
	{#if upstream.length > 0}
		<!-- What an expression in the form above can name, so the reader
		     does not have to look up each id on the canvas. -->
		<div class="flex flex-col gap-1" data-testid="upstream-outputs">
			<SectionHeading level={3} variant="eyebrow">Upstream outputs</SectionHeading>
			<ul class="flex flex-col gap-1 text-xs">
				{#each upstream as u (u.id)}
					<li><code class="font-mono text-fg">nodes.{u.id}.output</code>{#if u.name}<span class="ml-2 text-faint">{u.name}</span>{/if}</li>
				{/each}
			</ul>
		</div>
	{/if}
	<!-- The id is what expressions and edges name the node by. It is set
	     once and read everywhere, so it folds away under the settings the
	     reader came to change. -->
	<Collapsible label="Advanced" class="-mx-1" bind:open={advanced}>
		<div class="px-1 pb-1 pt-2">
			<Input
				id="node-id"
				label="Id"
				value={node.id}
				hint="Referenced as nodes.{node.id}.output. Change it before wiring edges."
				onchange={(e) => onrename(held, e.currentTarget.value.trim())}
			/>
		</div>
	</Collapsible>
{/if}
