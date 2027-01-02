<script lang="ts">
	import { Alert, Badge, Button, EmptyState, Input, ListToolbar, SegmentedControl, Table, motion } from '@lyeve-labs/ui-kit';
	import { onMount, tick } from 'svelte';
	import Activity from '@lucide/svelte/icons/activity';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import { LOG_LEVELS, formatTime, logLevelLabel, logLevelTone } from '#lib/format.ts';
	import { ICON } from '#lib/icon.ts';

	interface Props {
		/** Whether the logging plugin runs, so there is a tail to follow. */
		running: boolean;
	}

	let { running }: Props = $props();

	/**
	 * One entry off the SSE tail.
	 *
	 * `level` is slog's severity integer (-4, 0, 4, 8), not the label. The
	 * engine serializes the ring buffer entry as it holds it and nothing turns
	 * the number back into a name on the way out. Typed as a string, the badge
	 * below would call a string method on a number and take the whole table
	 * down with it.
	 */
	interface LogEntry {
		timestamp: string;
		level: number;
		message: string;
		tenant_id?: string;
		plugin?: string;
		attrs?: Record<string, string>;
		sequence: number;
	}

	/**
	 * Where the tail stands. The browser retries a stream that dropped after it
	 * opened, and reports that as a connection being made again. A stream the
	 * engine refused is closed and stays closed, so retrying it on a timer only
	 * repeats the refusal. It waits for the reader to try again.
	 */
	type TailState = 'connecting' | 'open' | 'refused';

	let logEntries = $state<LogEntry[]>([]);
	let logState = $state<TailState>('connecting');
	let logPaused = $state(false);
	let logMinLevel = $state('INFO');
	let logKeyword = $state('');

	const MAX_LOG_ENTRIES = 200;

	// A message is whatever a plugin logged, so one line can be a whole
	// request body. Two hundred of those held in the table would take the
	// tab's memory, so each is cut when it arrives.
	const MAX_MESSAGE_LENGTH = 2000;

	// The stream reads the level and the keyword to build its URL, so it is
	// reopened by the effect below whenever either changes. The keyword is
	// applied after a pause, because a stream reopened on every keystroke would
	// tear down and rebuild the tail once per character.
	let appliedKeyword = $state('');
	const KEYWORD_DEBOUNCE_MS = 300;

	let logEs: EventSource | null = null;
	let logDestroyed = false;

	// The badge tells the truth: Connected only while a stream is open, and
	// Connecting from the moment one is closed until the next one opens.
	function closeLogStream() {
		logEs?.close();
		logEs = null;
		logState = 'connecting';
	}

	// A live tail is a stream, not a page read, so it stays on the client. The
	// filter is applied at the source: the stream is reopened rather than
	// filtered here, so a narrowed level also narrows what crosses the wire.
	function connectLogStream(minLevel: string, keyword: string) {
		if (logDestroyed) return;
		closeLogStream();

		const params = new URLSearchParams({ min_level: minLevel.toLowerCase() });
		if (keyword) params.set('keyword', keyword);

		const es = new EventSource(`/api/admin/logs/stream?${params}`);
		logEs = es;

		es.addEventListener('open', () => {
			if (logEs === es) logState = 'open';
		});

		es.addEventListener('log', (e: MessageEvent) => {
			try {
				const entry: LogEntry = JSON.parse(e.data as string);
				if (typeof entry.message === 'string' && entry.message.length > MAX_MESSAGE_LENGTH) {
					entry.message = `${entry.message.slice(0, MAX_MESSAGE_LENGTH)}\u2026`;
				}
				// A pause holds the table still for reading, so what arrives
				// meanwhile waits and joins the table on resume.
				if (logPaused) held = [...held, entry].slice(-MAX_LOG_ENTRIES);
				else void addLines([entry]);
			} catch { /* ignore malformed */ }
		});

		// A stream the page closed by hand never errors, so this fires only for
		// the connection that is still current, and a stale one is ignored.
		es.addEventListener('error', () => {
			if (logEs !== es) return;
			if (es.readyState === EventSource.CLOSED) {
				logEs = null;
				logState = 'refused';
			} else {
				logState = 'connecting';
			}
		});
	}

	let held: LogEntry[] = [];
	let scroller: HTMLDivElement | undefined = $state();

	// The newest line arrives at the bottom, as a tail does, so a line never
	// moves the lines already drawn and the page reads no layout shift. A
	// reader at the bottom follows the tail as the box scrolls itself. A reader
	// scrolled up stays on the line they read: new lines arrive below it, and
	// the browser's scroll anchoring holds it when the oldest leave the top.
	//
	// Whether the reader follows is set by their own scrolling. Measuring the
	// box again on each line fails once the drawn lines grow after the box
	// scrolled, because a reader still at the bottom then reads as scrolled
	// away. The box's own scroll lands where it scrolled to, so it changes
	// nothing. A scroll up by the reader stops the follow, and a move down
	// while following, by the reader or by the browser, ends at the bottom.
	// The browser reports a scroll a frame late, so each batch reads the box
	// first, or a line that arrives in that frame would pull the reader back
	// down.
	let following = true;
	let scrolledTo = 0;

	function readScroll() {
		const box = scroller;
		if (!box || box.scrollTop === scrolledTo) return;
		// The place the box last scrolled to is a number only while the reader
		// follows. A move down from it ends at the bottom, whoever made it.
		// Lines that grow a frame later above the one the browser holds in view
		// move the box down short of the bottom, and a reader who scrolls down
		// after lines grew below wants the bottom too. A box at its top has
		// nothing above for the browser to hold, so a move from there is read
		// as below.
		if (scrolledTo > 0 && box.scrollTop > scrolledTo) {
			box.scrollTop = box.scrollHeight;
			scrolledTo = box.scrollTop;
			return;
		}
		following = box.scrollHeight - box.scrollTop - box.clientHeight < 2;
		// A reader who scrolled up can come back to the place the box last
		// scrolled to, so that place is forgotten. A reader back at the bottom
		// is held there like the box's own scroll.
		scrolledTo = following ? box.scrollTop : NaN;
	}

	async function addLines(next: LogEntry[]) {
		readScroll();
		// An empty box has no line to stay on, so its first lines are followed.
		if (logEntries.length === 0) following = true;
		logEntries = [...logEntries, ...next].slice(-MAX_LOG_ENTRIES);
		if (!following) return;
		await tick();
		const box = scroller;
		if (!box) return;
		box.scrollTop = box.scrollHeight;
		scrolledTo = box.scrollTop;
	}

	function togglePause() {
		if (logPaused) {
			void addLines(held);
			held = [];
		}
		logPaused = !logPaused;
	}

	function retryLogStream() {
		connectLogStream(logMinLevel, appliedKeyword);
	}

	function setMinLevel(level: string) {
		logMinLevel = level;
	}

	function applyKeyword(e: KeyboardEvent) {
		if (e.key === 'Enter') {
			e.preventDefault();
			appliedKeyword = logKeyword.trim();
		}
	}

	$effect(() => {
		const next = logKeyword.trim();
		const timer = setTimeout(() => { appliedKeyword = next; }, KEYWORD_DEBOUNCE_MS);
		return () => clearTimeout(timer);
	});

	// The running prop reads through to the page's data, so an effect that
	// read it directly would rerun on every refresh, latency depth and saved
	// tunable, and close and empty the tail each time. The derived value
	// changes only when the flag does.
	const logTail = $derived(running);

	// This effect tracks only the two filter values and whether the plugin
	// runs. Its cleanup closes the stream it opened and nothing more, so a
	// filter change is a close followed by a reopen. The destroyed flag belongs
	// to unmount alone, below.
	$effect(() => {
		const minLevel = logMinLevel;
		const keyword = appliedKeyword;
		logEntries = [];
		if (!logTail) return;
		connectLogStream(minLevel, keyword);
		return () => closeLogStream();
	});

	onMount(() => () => {
		logDestroyed = true;
		closeLogStream();
	});
</script>

{#snippet noLogEntries()}
	<Activity size={ICON.lg} />
{/snippet}

<section class="flex flex-col gap-4">
	<div class="flex items-center gap-2">
		{#if !logTail}
			<Badge tone="neutral" dot>Not running</Badge>
		{:else if logState === 'open'}
			<Badge tone="success" dot>Connected</Badge>
		{:else if logState === 'refused'}
			<Badge tone="danger" dot>Refused</Badge>
		{:else}
			<Badge tone="warn" dot>Connecting</Badge>
		{/if}
		{#if logTail}
			<span class="text-xs text-faint">{logEntries.length} entries</span>
		{/if}
	</div>

	{#if !logTail}
		<Alert tone="brand">
			The logging plugin is not running on this engine, so the live log tail is not available.
		</Alert>
	{:else}
		{#if logState === 'refused'}
			<Alert tone="warn" title="Could not connect to the live log tail">
				<p>The connection was refused. Choose Try again to reconnect.</p>
				<div class="mt-3">
					<Button variant="secondary" size="sm" onclick={retryLogStream}>
						<RefreshCw size={ICON.sm} aria-hidden="true" /> Try again
					</Button>
				</div>
			</Alert>
		{/if}

		<ListToolbar label="Filter the log tail">
			{#snippet search()}
				<Input id="tail-keyword" label="Keyword" hint="Press Enter to apply." bind:value={logKeyword} onkeydown={applyKeyword} />
			{/snippet}
			{#snippet filters()}
				<div id="tail-level">
					<SegmentedControl
						label="Minimum level"
						labelHidden
						size="sm"
						options={LOG_LEVELS.map((lv) => ({ value: lv, label: lv }))}
						value={logMinLevel}
						onchange={setMinLevel}
					/>
				</div>
				<!-- One label with a pressed state, so a screen reader hears a toggle
				     rather than a button whose name changes under it. -->
				<Button variant={logPaused ? 'primary' : 'secondary'} aria-pressed={logPaused} onclick={togglePause}>
					Pause
				</Button>
				<Button variant="secondary" onclick={() => { logEntries = []; held = []; }}>
					<Trash2 size={ICON.sm} /> Clear
				</Button>
			{/snippet}
		</ListToolbar>

		<!-- One box of a fixed height holds the wait and then the lines, and
		     scrolls itself, so lines arriving never move the page below it. -->
		{#if logEntries.length > 0 || logState !== 'refused'}
			<div bind:this={scroller} onscroll={readScroll} class="h-96 overflow-y-auto overscroll-contain rounded-xl">
				{#if logEntries.length === 0}
					<EmptyState
						class="h-full"
						level={2}
						iconSnippet={noLogEntries}
						title="Waiting for log entries"
						description="Entries at the selected level appear here as they are written."
					/>
				{:else}
					<Table hoverable label="Live log tail">
						<thead>
							<tr>
								<th scope="col">Time</th>
								<th scope="col">Level</th>
								<th scope="col">Message</th>
								<th scope="col">Source</th>
							</tr>
						</thead>
						<tbody>
							{#each logEntries as entry (entry.sequence)}
								<tr class="align-top" transition:motion.fade>
									<td class="whitespace-nowrap font-mono text-xs">
										<!-- A timestamp that will not parse shows as it arrived, never as "Invalid Date". -->
										<span class="text-faint">{formatTime(entry.timestamp, entry.timestamp)}</span>
									</td>
									<td class="whitespace-nowrap">
										<Badge tone={logLevelTone(entry.level)}>{logLevelLabel(entry.level)}</Badge>
									</td>
									<td class="font-mono text-xs">{entry.message}</td>
									<td class="whitespace-nowrap text-xs">
										<span class="text-faint">
											{#if entry.tenant_id}<span class="mr-2">tenant {entry.tenant_id}</span>{/if}
											{#if entry.plugin}<span>plugin {entry.plugin}</span>{/if}
										</span>
									</td>
								</tr>
							{/each}
						</tbody>
					</Table>
				{/if}
			</div>
		{/if}
	{/if}
</section>
