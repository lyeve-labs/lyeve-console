<script lang="ts">
	/**
	 * The assistant, docked in the shell's panel.
	 *
	 * Every text the assistant sends is drawn as plain text. Nothing in a reply
	 * is read as Markdown or HTML, so a reply cannot show an image, load a file
	 * or carry a link the reader did not type. A request it proposes is shown
	 * in full, method, path, query and body, before the reader runs it. A flow
	 * draft shows its problems and, on request, its YAML, before the reader
	 * puts it on the canvas.
	 */
	import { Alert, Badge, Button, EmptyState, Textarea, type StatusTone } from '@lyeve-labs/ui-kit';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import Check from '@lucide/svelte/icons/check';
	import Circle from '@lucide/svelte/icons/circle';
	import FileCode from '@lucide/svelte/icons/file-code';
	import CircleDot from '@lucide/svelte/icons/circle-dot';
	import Square from '@lucide/svelte/icons/square';
	import SquarePen from '@lucide/svelte/icons/square-pen';
	import X from '@lucide/svelte/icons/x';
	import { ICON } from '#lib/icon.ts';
	import { formatUsd, formatCount } from '#lib/format.ts';
	import { methodTone } from '#lib/tones.ts';
	import type { AssistantSession, PageContext, Turn } from '#lib/assistant/session.svelte.ts';
	import { refusalSentence, retryable } from '#lib/assistant/refusal.ts';
	import type { ApiProposal, FlowProposal } from '#lib/assistant/events.ts';
	import { untrack } from 'svelte';
	import type { Action } from 'svelte/action';

	let {
		session,
		administrator,
		page,
		onclose,
	}: {
		session: AssistantSession;
		/** An admin or a super admin, who can change what refuses the assistant. */
		administrator: boolean;
		/** The page the reader has open, read when a message is sent. */
		page: () => PageContext;
		onclose?: () => void;
	} = $props();

	function send(text = session.composer) {
		if (text.trim() === '' || session.working) return;
		void session.ask(text, page());
		session.composer = '';
	}

	// Which flow drafts show their YAML, by turn.
	let yamlShown = $state<Record<number, boolean>>({});

	const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

	/** The card's title: the draft's nodes, its trigger counted, as the canvas draws them. */
	function draftTitle(p: FlowProposal): string {
		if (!p.definition) return 'Flow draft';
		const nodes = Array.isArray(p.definition.nodes) ? p.definition.nodes.length : 0;
		return `Flow draft, ${plural(nodes + (p.definition.trigger ? 1 : 0), 'node')}`;
	}

	let composer = $state<HTMLFormElement>();

	/**
	 * Puts focus in the message box, as the shell does when a page opens the
	 * panel with a question. It never scrolls, because a scroll could slide a
	 * column of the page that clips its overflow.
	 */
	export function focusMessage() {
		composer?.querySelector('textarea')?.focus({ preventScroll: true });
	}

	/**
	 * Runs an action whose button then leaves the panel, and puts focus in the
	 * message box rather than letting it fall to the page.
	 */
	function settle(act: () => void) {
		act();
		focusMessage();
	}

	/**
	 * Whether the shell docks the panel beside the page, which it does from
	 * lg: up. The query copies the one ui-kit's AppShell docks the panel at,
	 * its lg: breakpoint, and has to change with it.
	 */
	const docked = () => typeof window.matchMedia !== 'function' || window.matchMedia('(min-width: 1024px)').matches;

	/**
	 * Puts a draft on the canvas. Below lg: the panel covers the page, so it
	 * closes and the page takes focus onto the draft it now shows.
	 */
	function putOnCanvas(id: number) {
		if (!onclose || docked()) return settle(() => session.place(id));
		session.place(id, true);
		onclose();
	}

	/** Why a flow draft cannot go on the canvas yet, or an empty string when it can. */
	function holdReason(p: FlowProposal, flow: string): string {
		if (!p.definition) return 'This draft could not be read. Ask the assistant again.';
		if (p.problems.length > 0) return `Ask the assistant to fix ${p.problems.length === 1 ? 'the problem' : 'the problems'} before you put the draft on the canvas.`;
		if (!session.flowOpen(flow)) return 'Open the flow this draft is for to put it on the canvas.';
		return '';
	}

	// Enter sends and Shift+Enter starts a new line. The kit's Textarea takes
	// no key handler, so the composer form listens for the key as it bubbles.
	const enterSends: Action<HTMLFormElement> = (node) => {
		const keydown = (e: KeyboardEvent) => {
			if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target instanceof HTMLTextAreaElement) {
				e.preventDefault();
				send();
			}
		};
		node.addEventListener('keydown', keydown);
		return { destroy: () => node.removeEventListener('keydown', keydown) };
	};

	/** What a proposed request does, in the reader's words, from the effect its operation states. */
	function effectWords(p: ApiProposal): { label: string; tone: StatusTone } {
		switch (p.effect) {
			case 'read':
				return { label: 'Changes nothing', tone: 'neutral' };
			case 'draft':
				return { label: 'Saves a draft', tone: 'neutral' };
			case 'delete':
				return { label: 'Deletes data', tone: 'danger' };
			case 'outbound':
				return { label: 'Sends data out of the engine', tone: 'warn' };
			default:
				return { label: 'Changes data', tone: 'warn' };
		}
	}

	/** What a screen reader hears of a turn once it is finished, or an empty string for one it does not. */
	function spoken(turn: Turn): string {
		switch (turn.kind) {
			case 'message':
				return turn.state === 'whole' ? turn.text : '';
			case 'form':
				return `Suggested values for ${turn.form || 'the form'}.`;
			case 'flow':
				return `${draftTitle(turn.proposal)}.`;
			case 'proposal':
				return `Request to review. ${effectWords(turn.proposal).label}. ${turn.proposal.method} ${turn.proposal.path}`;
			default:
				return '';
		}
	}

	/** What became of a card once the reader decided on it, or an empty string before that. */
	function outcome(turn: Turn): string {
		if (turn.kind === 'flow' && turn.state === 'placed') return 'On the canvas. Save the flow to keep it.';
		if (turn.kind === 'flow' && turn.state === 'discarded') return 'Discarded. The canvas did not change.';
		if (turn.kind === 'proposal' && turn.state === 'rejected') return 'Rejected. Nothing was sent.';
		return turn.kind === 'proposal' ? (turn.outcome ?? '') : '';
	}

	// The turns since the reader's last question.
	const answer = $derived(session.turns.slice(session.turns.findLastIndex((t) => t.kind === 'person') + 1));

	const json = (v: unknown) => JSON.stringify(v, null, 2);
	const shown = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));

	const refusalText = $derived(
		session.refusal === 'offline'
			? "You're offline. Ask again once you reconnect."
			: session.refusal
				? refusalSentence(session.refusal, administrator)
				: '',
	);
	const offerRetry = $derived(session.refusal === 'offline' || (session.refusal !== null && retryable(session.refusal)));
	const offerSettings = $derived(administrator && (session.refusal === 'assistant_off' || session.refusal === 'ai_off'));

	let list = $state<HTMLDivElement>();
	let following = true;
	const drawn = () => [session.turns, session.plan, session.steps, session.status];

	// The list follows the answer only while the reader is at its end, which is
	// read before each change is drawn. A pixel of slack covers a fractional
	// scroll position, and any more would pull back a reader who scrolls up.
	$effect.pre(() => {
		drawn();
		const el = untrack(() => list);
		following = !el || el.scrollHeight - el.scrollTop - el.clientHeight <= 1;
	});
	$effect(() => {
		drawn();
		if (list && following) list.scrollTop = list.scrollHeight;
	});

	const stepsDone = $derived(session.steps.filter((s) => s.status !== 'running').length);
</script>

<div class="flex min-h-0 flex-1 flex-col" data-testid="assistant-panel">
	<!-- Below lg the shell draws the drawer's own title and close. -->
	<div class="hidden h-14 shrink-0 items-center gap-2 border-b border-line px-4 lg:flex">
		<h2 class="flex-1 text-sm font-semibold text-fg">
			<span class="flex items-center gap-2">
				Assistant
				<Badge tone="violet" size="sm">Beta</Badge>
			</span>
		</h2>
		{#if session.turns.length > 0}
			<Button variant="ghost" size="icon" aria-label="New conversation" onclick={() => session.reset()}>
				<SquarePen size={ICON.sm} aria-hidden="true" />
			</Button>
		{/if}
		{#if onclose}
			<Button variant="ghost" size="icon" aria-label="Close the assistant" onclick={onclose}>
				<X size={ICON.sm} aria-hidden="true" />
			</Button>
		{/if}
	</div>

	<!-- A tab stop, so the arrow keys scroll it in Safari too, which gives a
	     scrolling box none of its own. -->
	<!-- ui-consistency: allow nested-interactive - the box is a scrolling group, not a control, and pressing it does nothing. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div
		bind:this={list}
		role="group"
		aria-label="Conversation"
		tabindex="0"
		class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus"
		data-testid="assistant-turns"
	>
		{#if session.turns.length === 0 && session.status !== 'refused'}
			<EmptyState
				title="Ask the assistant"
				description="Ask about this page or the engine. Any change waits for you to review it."
			/>
		{/if}

		{#each session.turns as turn (turn.id)}
			{#if turn.kind === 'person'}
				<p class="ms-8 self-end whitespace-pre-wrap break-words rounded-lg bg-surface-2 px-3 py-2 text-sm text-fg" data-turn="person">{turn.text}</p>
			{:else if turn.kind === 'message'}
				<div>
					<p class="whitespace-pre-wrap break-words text-sm text-fg" data-turn="message">{turn.text}</p>
					{#if turn.state === 'stopped' || turn.state === 'interrupted'}
						<div class="mt-1"><Badge tone="neutral" size="sm">{turn.state === 'stopped' ? 'Stopped' : 'Interrupted'}</Badge></div>
					{/if}
				</div>
			{:else if turn.kind === 'failure'}
				<Alert tone="danger">
					<span>{turn.text}</span>
				</Alert>
			{:else if turn.kind === 'form'}
				<section class="rounded-lg border border-line" data-turn="form">
					<div class="flex items-center gap-2 border-b border-line px-3 py-2">
						<h3 class="min-w-0 flex-1 truncate text-sm font-semibold text-fg">Suggested values for {turn.form || 'the form'}</h3>
						{#if turn.applied.length > 0}
							<Badge tone="violet" size="sm">In the form</Badge>
						{/if}
					</div>
					<dl class="divide-y divide-line text-sm">
						{#each turn.values as v (v.name)}
							<div class="px-3 py-2">
								<dt class="font-mono text-xs text-muted">{v.name}</dt>
								<dd class="whitespace-pre-wrap break-words text-fg">{shown(v.value)}</dd>
								{#if v.reason}
									<dd class="text-xs text-muted">{v.reason}</dd>
								{/if}
							</div>
						{/each}
					</dl>
					<p class="border-t border-line px-3 py-2 text-xs text-muted">
						{#if turn.applied.length > 0 && turn.skipped.length === 0}
							Accept or reject each value in the form, then save there.
						{:else if turn.applied.length > 0}
							Accept or reject each value in the form, then save there. Not filled: {turn.skipped.join(', ')}.
						{:else}
							None of these went into a form. Open the form and ask again.
						{/if}
					</p>
				</section>
			{:else if turn.kind === 'flow'}
				{@const p = turn.proposal}
				{@const hold = holdReason(p, turn.flow)}
				<section class="rounded-lg border border-line" data-turn="flow">
					<div class="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
						<h3 class="min-w-0 flex-1 text-sm font-semibold text-fg">{draftTitle(p)}</h3>
						{#if !p.definition}
							<Badge tone="danger" size="sm">Could not be read</Badge>
						{:else if p.problems.length > 0}
							<Badge tone="danger" size="sm">{plural(p.problems.length, 'problem')}</Badge>
						{:else}
							<Badge tone="success" size="sm">No problems</Badge>
						{/if}
					</div>
					{#if p.problems.length > 0}
						<ul class="flex flex-col gap-1 px-3 py-2 text-xs" aria-label="Draft problems" data-testid="flow-problems">
							{#each p.problems as problem, i (i)}
								<li>
									{#if problem.node_id && session.flowOpen(turn.flow)}
										<Button
											variant="ghost"
											size="sm"
											full
											class="justify-start whitespace-normal text-left text-xs"
											onclick={() => session.reveal(turn.flow, problem.node_id ?? '')}
										>
											<span class="font-mono text-danger">{problem.node_id}{problem.path}</span>
											<span class="text-muted">{problem.message}</span>
										</Button>
									{:else}
										<span class="flex items-baseline gap-2 px-3 py-1.5">
											<span class="shrink-0 font-mono text-danger">{problem.node_id ?? 'flow'}{problem.path}</span>
											<span class="min-w-0 text-muted">{problem.message}</span>
										</span>
									{/if}
								</li>
							{/each}
						</ul>
					{/if}
					<!-- The YAML toggle sits above what it shows, so the row below holds
					     the two decisions alone and fits the panel at a phone's width. -->
					<div class="px-3 py-2">
						<Button
							size="sm"
							variant="ghost"
							aria-expanded={!!yamlShown[turn.id]}
							onclick={() => (yamlShown = { ...yamlShown, [turn.id]: !yamlShown[turn.id] })}
						>
							<FileCode size={ICON.sm} aria-hidden="true" />
							{yamlShown[turn.id] ? 'Hide YAML' : 'Show YAML'}
						</Button>
					</div>
					{#if yamlShown[turn.id]}
						<pre class="mx-3 mb-2 max-h-64 overflow-auto whitespace-pre rounded-md bg-surface-2 p-2 font-mono text-xs text-fg" data-testid="flow-yaml">{p.yaml}</pre>
					{/if}
					{#if turn.state === 'waiting'}
						<p class="px-3 py-2 text-xs text-muted">
							{hold || 'Putting the draft on the canvas replaces the flow there. Undo with Ctrl+Z, and save to keep it.'}
						</p>
					{/if}
					<div class="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2">
						{#if turn.state === 'waiting'}
							<Button size="sm" disabled={hold !== ''} onclick={() => putOnCanvas(turn.id)}>Put on canvas</Button>
							<Button size="sm" variant="ghost" onclick={() => settle(() => session.discard(turn.id))}>Discard</Button>
						{:else}
							<p class="text-xs text-muted">{outcome(turn)}</p>
						{/if}
					</div>
				</section>
			{:else if turn.kind === 'proposal'}
				{@const p = turn.proposal}
				{@const effect = effectWords(p)}
				<section class="rounded-lg border border-line" data-turn="proposal">
					<div class="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
						<h3 class="min-w-0 flex-1 text-sm font-semibold text-fg">Request to review</h3>
						<Badge tone={effect.tone} size="sm">{effect.label}</Badge>
					</div>
					<div class="flex flex-col gap-2 px-3 py-2 text-sm">
						<p class="flex flex-wrap items-center gap-2">
							<Badge tone={methodTone(p.method)} size="sm">{p.method}</Badge>
							<code class="break-all font-mono text-xs text-fg" data-testid="proposal-path">{p.path}</code>
						</p>
						{#if p.query && Object.keys(p.query).length > 0}
							<div>
								<p class="text-xs font-medium text-muted">Query</p>
								<pre class="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-md bg-surface-2 p-2 font-mono text-xs text-fg" data-testid="proposal-query">{json(p.query)}</pre>
							</div>
						{/if}
						{#if p.body !== undefined}
							<div>
								<p class="text-xs font-medium text-muted">Body</p>
								<pre class="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-md bg-surface-2 p-2 font-mono text-xs text-fg" data-testid="proposal-body">{json(p.body)}</pre>
							</div>
						{/if}
						{#if p.effect === 'delete' && turn.state === 'waiting'}
							<p class="text-xs text-danger">This deletes data and cannot be undone.</p>
						{:else if p.effect === 'outbound' && turn.state === 'waiting'}
							<p class="text-xs text-warn">This sends data outside the engine.</p>
						{/if}
					</div>
					<div class="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2">
						{#if turn.state === 'waiting' || turn.state === 'running'}
							<Button
								size="sm"
								variant={p.effect === 'delete' ? 'danger' : 'primary'}
								loading={turn.state === 'running'}
								onclick={() => session.run(turn.id)}
							>
								Run
							</Button>
							<Button size="sm" variant="ghost" disabled={turn.state === 'running'} onclick={() => session.reject(turn.id)}>Reject</Button>
						{:else}
							<p class="text-xs {turn.state === 'failed' ? 'text-danger' : 'text-muted'}">{outcome(turn)}</p>
						{/if}
					</div>
				</section>
			{/if}
		{/each}

		<!-- It stays mounted while empty, and the margin then takes back the gap
		     the list would leave for it. -->
		<div class="-mt-4 flex flex-col gap-4 has-[>*]:mt-0" aria-live="polite" data-testid="assistant-status">
			{#if session.plan.length > 0}
				<section class="rounded-lg border border-line" data-testid="assistant-plan">
					<h3 class="border-b border-line px-3 py-2 text-sm font-semibold text-fg">To do</h3>
					<ul class="flex flex-col gap-2 px-3 py-2 text-sm">
						{#each session.plan as entry, i (i)}
							<li class="flex items-start gap-2">
								<span class="mt-0.5 shrink-0 {entry.status === 'done' ? 'text-success' : entry.status === 'now' ? 'text-brand' : 'text-faint'}" aria-hidden="true">
									{#if entry.status === 'done'}
										<Check size={ICON.sm} />
									{:else if entry.status === 'now'}
										<CircleDot size={ICON.sm} />
									{:else}
										<Circle size={ICON.sm} />
									{/if}
								</span>
								<span class="min-w-0 flex-1">
									<span class="block whitespace-pre-wrap break-words text-fg {entry.status === 'done' ? 'line-through decoration-faint' : ''}">{entry.title}</span>
									{#if entry.detail}
										<span class="block whitespace-pre-wrap break-words text-xs text-muted">{entry.detail}</span>
									{/if}
								</span>
								<Badge tone={entry.status === 'done' ? 'success' : entry.status === 'now' ? 'brand' : 'neutral'} size="sm">
									{entry.status === 'done' ? 'Done' : entry.status === 'now' ? 'Now' : 'Next'}
								</Badge>
							</li>
						{/each}
					</ul>
				</section>
			{/if}

			{#if session.working}
				<p class="text-xs text-muted" data-testid="assistant-working">
					Working{session.steps.length > 0 ? `, ${stepsDone} of ${formatCount(session.steps.length)} steps done: ${session.steps[session.steps.length - 1].title}` : ''}
				</p>
			{:else if session.status === 'stopped'}
				<p class="text-xs text-muted">Stopped. Anything the assistant had not finished was not done.</p>
			{:else if session.status === 'failed'}
				<div>
					<Button size="sm" variant="secondary" onclick={() => send(session.lastPrompt)}>Try again</Button>
				</div>
			{/if}

			{#if session.status === 'refused'}
				<Alert tone={offerRetry ? 'danger' : 'warn'}>
					<span data-testid="assistant-refusal">{refusalText}</span>
				</Alert>
				{#if offerSettings}
					<div><Button size="sm" variant="secondary" href="/admin/ai/settings">Open AI settings</Button></div>
				{:else if offerRetry}
					<div><Button size="sm" variant="secondary" onclick={() => send(session.lastPrompt)}>Try again</Button></div>
				{/if}
			{/if}
		</div>

		{#if session.usage && !session.working}
			<p class="text-xs text-faint">{session.usage.model}, {session.usage.tokens_in + session.usage.tokens_out} tokens{session.usage.cost ? `, ${formatUsd(session.usage.cost)}` : ''}</p>
		{/if}
	</div>

	<form
		bind:this={composer}
		class="flex shrink-0 flex-col gap-2 border-t border-line p-3"
		onsubmit={(e) => {
			e.preventDefault();
			send();
		}}
		use:enterSends
	>
		{#if session.flowTooLarge}
			<p class="text-xs text-muted" data-testid="flow-too-large">This flow is too large for the assistant to read, so your message was sent without it.</p>
		{/if}
		<!-- In the hint, so it stays in view through the conversation and a screen
		     reader reads it when the box takes focus. EU AI Act Article 50(1) asks
		     that people are told, and "Assistant" alone does not tell them. -->
		<Textarea
			label="Message"
			rows={3}
			bind:value={session.composer}
			hint="This assistant is AI, not a person. Check its answers before you rely on them. Enter sends. Shift+Enter starts a new line."
		/>
		<div class="flex items-center justify-end gap-2">
			{#if session.working}
				<Button size="sm" variant="secondary" onclick={() => settle(() => session.stop())}>
					<Square size={ICON.sm} aria-hidden="true" />
					Stop
				</Button>
			{:else}
				<Button size="sm" type="submit" disabled={session.composer.trim() === ''}>
					<ArrowUp size={ICON.sm} aria-hidden="true" />
					Send
				</Button>
			{/if}
		</div>
	</form>

	<!-- The list above is not a live region, because a screen reader would read
	     every piece of a reply as it is written, and the buttons of a new card.
	     Each finished turn is added here instead, and stays until the next
	     question. The outcome of a card is added too, however old the card. -->
	<div class="sr-only" aria-live="polite" data-testid="assistant-announced">
		{#each answer as turn (turn.id)}
			{@const words = spoken(turn)}
			{#if words}<div>{words}</div>{/if}
		{/each}
		{#each session.turns as turn (turn.id)}
			{@const result = outcome(turn)}
			{#if result}<div>{result}</div>{/if}
		{/each}
	</div>
</div>
