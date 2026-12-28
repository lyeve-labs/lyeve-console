<script lang="ts">
	import { Badge, Button, ButtonGroup, Dropdown, Input, Kbd, Toolbar, Tooltip, motion } from '@lyeve-labs/ui-kit';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import Ban from '@lucide/svelte/icons/ban';
	import Database from '@lucide/svelte/icons/database';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import Expand from '@lucide/svelte/icons/expand';
	import FlaskConical from '@lucide/svelte/icons/flask-conical';
	import PanelLeft from '@lucide/svelte/icons/panel-left';
	import Play from '@lucide/svelte/icons/play';
	import PanelRight from '@lucide/svelte/icons/panel-right';
	import Redo2 from '@lucide/svelte/icons/redo-2';
	import Rocket from '@lucide/svelte/icons/rocket';
	import Save from '@lucide/svelte/icons/save';
	import Shrink from '@lucide/svelte/icons/shrink';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import Undo2 from '@lucide/svelte/icons/undo-2';
	import Variable from '@lucide/svelte/icons/variable';
	import WandSparkles from '@lucide/svelte/icons/wand-sparkles';
	import type { ComponentProps } from 'svelte';
	import { goto } from '$app/navigation';
	import { hasFlowCanvas } from '#lib/canvas/flow.ts';
	import ProblemsMenu, { type ProblemItem } from '#lib/components/ProblemsMenu.svelte';
	import { fromFlow } from '#lib/flow/back.ts';
	import type { FlowAction } from '#lib/flow/permissions.ts';
	import type { WriteButtons } from '#lib/flow/publish.ts';
	import { statusTone, statusWord } from '#lib/flow/triggers.ts';
	import type { FlowStatus } from '#lib/flow/types.ts';
	import { ICON } from '#lib/icon.ts';

	interface Props {
		back: { href: string; label: string };
		flowId: string;
		/** The datasources and the variables are admin routes, so their shortcuts are drawn for an admin only. */
		shortcuts: boolean;
		overflow: ComponentProps<typeof Dropdown>['items'];
		name: string;
		onname: (name: string) => void;
		slug: string;
		status: FlowStatus;
		version: number;
		dirty: boolean;
		/** What the status pill says on hover. */
		pillHint: string;
		problems: ProblemItem[];
		showProblems: boolean;
		onjump: (problem: ProblemItem) => void;
		/** Opens the assistant with a question about a problem. Absent while the assistant is off. */
		onask?: (problem: ProblemItem) => void;
		showPalette: boolean;
		showInspector: boolean;
		/** The editor is too narrow to dock the panels, so the toolbar opens them at any window width. */
		cramped?: boolean;
		history: { canUndo: boolean; canRedo: boolean };
		onundo: () => void;
		onredo: () => void;
		focus: boolean;
		can: Record<FlowAction, boolean>;
		ondisable: () => void;
		ondelete: () => void;
		ontest: () => void;
		testing: boolean;
		/** Runs the published version for real. Absent where the page cannot. */
		onrun?: () => void;
		running?: boolean;
		writes: WriteButtons;
		saving: boolean;
		publishing: boolean;
		showKeys: boolean;
	}

	let {
		back,
		flowId,
		shortcuts,
		overflow,
		name,
		onname,
		slug,
		status,
		version,
		dirty,
		pillHint,
		problems,
		showProblems = $bindable(),
		onjump,
		onask,
		showPalette = $bindable(),
		showInspector = $bindable(),
		cramped = false,
		history,
		onundo,
		onredo,
		focus = $bindable(),
		can,
		ondisable,
		ondelete,
		ontest,
		testing,
		onrun,
		running = false,
		writes,
		saving,
		publishing,
		showKeys,
	}: Props = $props();

	// One word for where the flow stands, with the live version beside it.
	// Draft, published and disabled are the states an editor sets. Blocked
	// is the engine's, for a published flow whose version names a node type
	// that no started plugin contributes.
	const statusLabel = $derived.by(() => {
		const word = statusWord(status) || 'Draft';
		return version > 0 ? `${word} v${version}` : word;
	});

	// Below 1,280px of row the shortcuts, Run and the lifecycle leave the row
	// for More actions, so a published flow with unsaved changes and problems
	// keeps one row from a 1024px window up. The row hides them by container
	// query, and the menu adds them from the measured width. Both read pixels,
	// so a larger root font never hides a control the menu leaves out. Before
	// the first measurement the menu keeps its own rows, which is also what a
	// wide row shows, so the first paint never shifts.
	const ROOMY = 1280;
	let row = $state<DOMRectReadOnly>();
	const narrow = $derived(!!row && row.width > 0 && row.width < ROOMY);
	const menu = $derived.by(() => {
		if (!narrow) return overflow;
		const live = status === 'active' && can.activate;
		return [
			...(onrun && live ? [{ label: 'Run', icon: Play, onclick: onrun }] : []),
			...(shortcuts
				? [
						{ label: 'Datasources', icon: Database, onclick: () => goto(fromFlow('/admin/flows/datasources', flowId)) },
						{ label: 'Variables', icon: Variable, onclick: () => goto(fromFlow('/admin/flows/variables', flowId)) },
					]
				: []),
			...overflow,
			...(live ? [{ label: 'Disable flow', icon: Ban, variant: 'danger' as const, onclick: ondisable }] : []),
			...(can.delete ? [{ label: 'Delete flow', icon: Trash2, variant: 'danger' as const, onclick: ondelete }] : []),
		];
	});
</script>

<!-- Every word on the row needs 1,760px of it, which the shell's sidebar
     leaves at no common window. The words follow the row's own width, so a
     published flow with unsaved changes and problems keeps one row. -->
<div class="@container/flowbar shrink-0 border-b border-line px-3 py-2" bind:contentRect={row}>
	<Toolbar label="Flow editor">
		<!-- The name shows on hover and focus while the link is an arrow alone. -->
		<Tooltip text={back.label} position="bottom" describe={false} class="shrink-0 @min-[1760px]/flowbar:[&>span:last-child]:hidden">
			<a
				href={back.href}
				data-testid="page-back"
				aria-label={back.label}
				class="relative hit-area -ms-1 inline-flex shrink-0 items-center gap-1 rounded-md px-1 py-1 text-xs text-muted outline-none transition-colors hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
			>
				<ArrowLeft size={ICON.sm} aria-hidden="true" class="shrink-0" />
				<span class="hidden @min-[1760px]/flowbar:inline">{back.label}</span>
			</a>
		</Tooltip>
		<!-- The row reads as the schema builder's: the page's own tools on
		     the left, then the thing being edited and its state. A datasource
		     or a variable is what a node most often turns out to be missing,
		     so both are a click from the canvas. The words show once the row
		     has room for them. -->
		<!-- Each button sits in its hint's wrapper, so the wrapper is what
		     leaves the row, or an empty one would keep its gap. -->
		{#if shortcuts}
			<div class="contents @max-[1280px]/flowbar:hidden">
				<Button variant="ghost" size="sm" href={fromFlow('/admin/flows/datasources', flowId)} aria-label="Datasources" data-testid="flow-datasources">
					<Database size={ICON.sm} />
					<span class="hidden @min-[1760px]/flowbar:inline">Datasources</span>
				</Button>
				<Button variant="ghost" size="sm" href={fromFlow('/admin/flows/variables', flowId)} aria-label="Variables" data-testid="flow-variables">
					<Variable size={ICON.sm} />
					<span class="hidden @min-[1760px]/flowbar:inline">Variables</span>
				</Button>
			</div>
		{/if}
		<Dropdown items={menu} align="left">
			{#snippet trigger({ open, toggle })}
				<Button variant="ghost" size="sm" aria-label="More actions" aria-haspopup="menu" aria-expanded={open} onclick={toggle}>
					<Ellipsis size={ICON.sm} />
				</Button>
			{/snippet}
		</Dropdown>
		<Input id="flow-name" aria-label="Flow name" value={name} class="w-32 @min-[1280px]/flowbar:w-40 @min-[1760px]/flowbar:w-56" oninput={(e) => onname(e.currentTarget.value)} />
		<!-- Above, because a toolbar of two rows holds buttons right below the
		     status, and a hint over one takes its click. -->
		<Tooltip text={pillHint} position="top">
			<span class="inline-flex items-center gap-2" data-testid="flow-status">
				{#if slug}
					<code class="hidden truncate font-mono text-xs text-faint @min-[1760px]/flowbar:inline">{slug}</code>
				{/if}
				<Badge tone={statusTone(status)} dot>{statusLabel}</Badge>
				{#if dirty}
					<Badge tone="warn" dot>Unsaved<span class="hidden @min-[1280px]/flowbar:inline">{' '}changes</span></Badge>
				{:else}
					<Badge tone="success" dot>Saved</Badge>
				{/if}
			</span>
		</Tooltip>
		<ProblemsMenu id="flow-problems" title="Fix these before publishing" {problems} wordClass="hidden @min-[1760px]/flowbar:inline" bind:open={showProblems} {onjump}>
			{#snippet action(p)}
				{#if onask}
					<Button variant="ghost" size="sm" aria-label="Ask the assistant about this problem" onclick={() => onask(p)}>
						<WandSparkles size={ICON.sm} />
					</Button>
				{/if}
			{/snippet}
		</ProblemsMenu>
		{#snippet actions()}
			<!-- The panes are overlays up to xl:, and past it in a cramped editor.
			     Docked at md: they would leave a 768px window, with the shell's
			     sidebar, no canvas at all. -->
			<ButtonGroup class={cramped ? '' : 'xl:hidden'}>
				<Button variant="ghost" size="sm" aria-label="Node palette" aria-pressed={showPalette} onclick={() => { showPalette = !showPalette; showInspector = false; }}>
					<PanelLeft size={ICON.sm} />
				</Button>
				<Button variant="ghost" size="sm" aria-label="Inspector" aria-pressed={showInspector} onclick={() => { showInspector = !showInspector; showPalette = false; }}>
					<PanelRight size={ICON.sm} />
				</Button>
			</ButtonGroup>
			<ButtonGroup>
				<Button variant="ghost" size="sm" disabled={!history.canUndo} onclick={onundo} aria-label="Undo" hint="Undo (Ctrl+Z)">
					<Undo2 size={ICON.sm} />
				</Button>
				<Button variant="ghost" size="sm" disabled={!history.canRedo} onclick={onredo} aria-label="Redo" hint="Redo (Ctrl+Shift+Z)">
					<Redo2 size={ICON.sm} />
				</Button>
			</ButtonGroup>
			<div class="contents max-md:hidden">
				<Button
					variant="ghost"
					size="sm"
					aria-label={focus ? 'Exit focus mode' : 'Focus mode'}
					aria-pressed={focus}
					hint={focus ? 'Exit focus mode (Ctrl+Shift+F). Go to a page with Ctrl+K, or Cmd+K on a Mac.' : 'Focus mode (Ctrl+Shift+F)'}
					data-testid="focus-toggle"
					onclick={() => (focus = !focus)}
				>
					{#if focus}<Shrink size={ICON.sm} />{:else}<Expand size={ICON.sm} />{/if}
				</Button>
			</div>
			<!-- The flow's lifecycle, icon-only in the danger tone beside the
			     primary actions, as the schema builder places its delete. -->
			<div class="contents @max-[1280px]/flowbar:hidden">
				{#if status === 'active' && can.activate}
					<Button variant="ghost" size="sm" class="text-danger" aria-label="Disable flow" hint="Stop serving the published version" onclick={ondisable}>
						<Ban size={ICON.sm} />
					</Button>
				{/if}
				{#if can.delete}
					<Button variant="ghost" size="sm" class="text-danger" aria-label="Delete flow" hint="Delete the flow, its versions and its runs" onclick={ondelete}>
						<Trash2 size={ICON.sm} />
					</Button>
				{/if}
			</div>
			<!-- A published flow runs from here with the Test tab's trigger. A
			     Manual trigger has no other way to start. Run and Test show their
			     words on a wide row, so a published flow with unsaved changes keeps
			     the toolbar on one row. -->
			{#if onrun && status === 'active' && can.activate}
				<div class="contents @max-[1280px]/flowbar:hidden">
					<Button variant="secondary" size="sm" onclick={onrun} loading={running} aria-label="Run" hint="Run the published version for real">
						<Play size={ICON.sm} />
						<span class="hidden @min-[1760px]/flowbar:inline">Run</span>
					</Button>
				</div>
			{/if}
			{#if can.activate}
				<Button variant="secondary" size="sm" onclick={ontest} loading={testing} aria-label="Test" hint="Test the draft with the input in the Test tab">
					<FlaskConical size={ICON.sm} />
					<span class="hidden @min-[1760px]/flowbar:inline">Test</span>
				</Button>
			{/if}
			{#if can.update}
				<Button variant={writes.save.variant} size="sm" type="submit" form="flow-save" disabled={writes.save.disabled} hint={writes.save.hint} loading={saving}>
					<Save size={ICON.sm} class="@max-[1280px]/flowbar:hidden" />
					Save
				</Button>
			{/if}
			{#if can.activate}
				<Button variant={writes.publish.variant} size="sm" type="submit" form="flow-publish" disabled={writes.publish.disabled} hint={writes.publish.hint} loading={publishing}>
					<Rocket size={ICON.sm} class="@max-[1280px]/flowbar:hidden" />
					Publish
				</Button>
			{/if}
		{/snippet}
	</Toolbar>
	{#if showKeys}
		<div class="mt-2 grid" transition:motion.collapse>
			<div class="min-h-0">
				<p class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-faint" data-testid="keyboard-hints">
					<span><Kbd>Ctrl</Kbd> <Kbd>Z</Kbd> undo</span>
					<span><Kbd>Ctrl</Kbd> <Kbd>Shift</Kbd> <Kbd>Z</Kbd> redo</span>
					<span><Kbd>Del</Kbd> remove the selection</span>
					{#if hasFlowCanvas}
						<span><Kbd>Shift</Kbd> drag to select several, <Kbd>Shift</Kbd> click to add one</span>
						<span><Kbd>Space</Kbd> drag to pan</span>
						<span><Kbd>Alt</Kbd> drag off the grid</span>
						<span><Kbd>+</Kbd> <Kbd>-</Kbd> zoom, <Kbd>Shift</Kbd> <Kbd>1</Kbd> fit, <Kbd>Shift</Kbd> <Kbd>0</Kbd> 100%</span>
						<span><Kbd>Tab</Kbd> to a node, <Kbd>Enter</Kbd> to select it, arrows to nudge</span>
					{:else}
						<span><Kbd>Tab</Kbd> to a node, <Kbd>Enter</Kbd> to select it</span>
					{/if}
					<span><Kbd>Ctrl</Kbd> <Kbd>S</Kbd> save</span>
					<span><Kbd>Ctrl</Kbd> <Kbd>Shift</Kbd> <Kbd>F</Kbd> focus mode</span>
					<!-- The shell answers this key, and on a Mac to Cmd alone. The editor's own keys answer to both. -->
					<span><Kbd>Ctrl</Kbd> <Kbd>K</Kbd> go to a page, or <Kbd>Cmd</Kbd> <Kbd>K</Kbd> on a Mac</span>
				</p>
			</div>
		</div>
	{/if}
</div>
