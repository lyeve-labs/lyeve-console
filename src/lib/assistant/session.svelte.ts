/**
 * One conversation with the assistant, as the panel shows it.
 *
 * This is the one place the panel reaches the network, and only the console's
 * own routes: a form action answers once, and the assistant answers as a
 * stream. The console's route calls the engine as the person, so the browser
 * never holds the session.
 *
 * A proposal that targets the open form goes into that form as suggestions,
 * which the person accepts or rejects field by field and the page's own Save
 * posts. A flow draft waits in the panel until the person puts it on the
 * canvas of the flow it was asked about, where the page's own Save posts it,
 * or discards it. Any other proposal waits in the panel, shown in full,
 * until the person runs or rejects it.
 */

import type { AssistValue, FormAssistController } from '@lyeve-labs/ui-kit';
import { EventReader, type ApiProposal, type FlowProposal, type PlanEntry, type Step, type Usage } from './events';
import { fitFlow, formContext, type AssistantRequest } from './request';
import type { FlowScreen } from './screen.svelte';
import type { RefusalKind } from './refusal';
import type { ReadonlyURL } from '$app/state';

export const ASK_URL = '/admin/assistant';
export const RUN_URL = '/admin/assistant/run';

export type Turn =
	| { kind: 'person'; id: number; text: string }
	| {
			kind: 'message';
			id: number;
			text: string;
			/** writing: its pieces are still arriving. stopped: the person stopped it. interrupted: the stream ended before the rest came. */
			state: 'writing' | 'whole' | 'stopped' | 'interrupted';
	  }
	| {
			kind: 'proposal';
			id: number;
			proposal: ApiProposal;
			state: 'waiting' | 'running' | 'done' | 'failed' | 'rejected';
			outcome?: string;
	  }
	| {
			kind: 'form';
			id: number;
			form: string;
			values: { name: string; value: unknown; reason?: string }[];
			applied: string[];
			skipped: string[];
	  }
	| {
			kind: 'flow';
			id: number;
			proposal: FlowProposal;
			/** The flow the prompt was sent from. The draft goes onto that flow alone. */
			flow: string;
			state: 'waiting' | 'placed' | 'discarded';
	  }
	| { kind: 'failure'; id: number; text: string };

/** Whether a turn is the reply being written, until its whole text arrives. */
const beingWritten = (t: Turn): t is Extract<Turn, { kind: 'message' }> => t.kind === 'message' && t.state === 'writing';

/** A turn before it has an id, one shape per kind. */
type NewTurn = Turn extends infer T ? (T extends Turn ? Omit<T, 'id'> : never) : never;

/**
 * idle: nothing asked yet or the last answer finished. working: an answer is
 * streaming. stopped: the person stopped it. failed: the answer broke off.
 * refused: the route turned the request away, with `refusal` saying why.
 */
export type Status = 'idle' | 'working' | 'stopped' | 'failed' | 'refused';

export interface PageContext {
	path: string;
	title: string;
}

/**
 * The page as the request describes it. The title is the route's pattern,
 * never the document's title, because an entry's tab title is a value from
 * the entry, and that value may sit in a field marked No AI.
 */
export function pageContext(page: { url: ReadonlyURL; route: { id: string | null } }): PageContext {
	return { path: page.url.pathname, title: page.route.id ?? '' };
}

interface Deps {
	fetch?: typeof fetch;
	/** The form the panel works on, when one is open. */
	form?: () => FormAssistController | undefined;
	/** The flow editor, when one is open. */
	flow?: () => FlowScreen | null | undefined;
	/** Whether the browser has a connection. */
	online?: () => boolean;
}

export class AssistantSession {
	turns = $state<Turn[]>([]);
	plan = $state<PlanEntry[]>([]);
	steps = $state<Step[]>([]);
	status = $state<Status>('idle');
	refusal = $state<RefusalKind | 'offline' | null>(null);
	usage = $state<Usage | null>(null);
	lastPrompt = $state('');
	/** What the message box holds, so a page can open the panel with a question in it. */
	composer = $state('');
	/** The last prompt went without the open flow, because the flow is past the size the assistant reads. */
	flowTooLarge = $state(false);

	#conversation = '';
	#abort: AbortController | null = null;
	#next = 0;
	readonly #fetch: typeof fetch;
	readonly #form: () => FormAssistController | undefined;
	readonly #flow: () => FlowScreen | null | undefined;
	readonly #online: () => boolean;

	constructor(deps: Deps = {}) {
		this.#fetch = deps.fetch ?? ((input, init) => fetch(input, init));
		this.#form = deps.form ?? (() => undefined);
		this.#flow = deps.flow ?? (() => undefined);
		this.#online = deps.online ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false);
	}

	get working(): boolean {
		return this.status === 'working';
	}

	#push(turn: NewTurn): void {
		this.turns = [...this.turns, { ...turn, id: this.#next++ } as Turn];
	}

	/** Starts a new conversation. */
	reset(): void {
		this.stop();
		this.turns = [];
		this.plan = [];
		this.steps = [];
		this.usage = null;
		this.status = 'idle';
		this.refusal = null;
		this.#conversation = '';
	}

	stop(): void {
		if (!this.#abort) return;
		this.#abort.abort();
		this.#abort = null;
		this.status = 'stopped';
		this.#cut('stopped');
	}

	/** Writes a reply's text into the turn its pieces are in, or into a new turn. */
	#write(text: string, state: 'writing' | 'whole'): void {
		if (this.turns.some(beingWritten)) this.turns = this.turns.map((t) => (beingWritten(t) ? { ...t, text, state } : t));
		else this.#push({ kind: 'message', text, state });
	}

	/** Drops the pieces of a reply whose call failed. Its message never comes. */
	#drop(): void {
		this.turns = this.turns.filter((t) => !beingWritten(t));
	}

	/** Keeps the pieces of a reply that ended early, marked with why. */
	#cut(state: 'stopped' | 'interrupted'): void {
		this.turns = this.turns.map((t) => (beingWritten(t) ? { ...t, state } : t));
	}

	/** Sends a prompt with the page and the form open on it, and reads the answer as it streams. */
	async ask(prompt: string, page: PageContext): Promise<void> {
		const text = prompt.trim();
		if (text === '' || this.working) return;
		this.lastPrompt = text;
		this.#push({ kind: 'person', text });
		this.status = 'working';
		this.refusal = null;
		this.steps = [];

		const form = this.#form();
		const flow = this.#flow();
		const flowContext = flow ? fitFlow(flow.context()) : null;
		this.flowTooLarge = !!flow && !flowContext;
		const body: AssistantRequest = {
			prompt: text,
			page,
			...(this.#conversation ? { conversation_id: this.#conversation } : {}),
			...(form ? { form: formContext(form) } : {}),
			...(flowContext ? { flow: flowContext } : {}),
		};
		const abort = new AbortController();
		this.#abort = abort;
		let res: Response;
		try {
			res = await this.#fetch(ASK_URL, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
				body: JSON.stringify(body),
				signal: abort.signal,
			});
		} catch {
			if (abort.signal.aborted) return;
			this.#refuse(this.#online() ? 'outage' : 'offline');
			return;
		}
		if (!res.ok || !res.body) {
			const answer = (await res.json().catch(() => null)) as { refusal?: RefusalKind } | null;
			this.#refuse(answer?.refusal ?? 'failed');
			return;
		}
		await this.#read(res.body, { form: form?.label, flow: flowContext ? flow?.id : undefined }, abort);
	}

	#refuse(kind: RefusalKind | 'offline'): void {
		this.#abort = null;
		this.refusal = kind;
		this.status = 'refused';
	}

	async #read(stream: ReadableStream<Uint8Array>, from: { form?: string; flow?: string }, abort: AbortController): Promise<void> {
		const reader = stream.getReader();
		const decoder = new TextDecoder();
		const events = new EventReader();
		let failed = false;
		// The engine closes every answer with done or error.
		let ended = false;
		try {
			for (;;) {
				const { value, done } = await reader.read();
				if (done) break;
				for (const event of events.push(decoder.decode(value, { stream: true }))) {
					switch (event.type) {
						case 'delta':
							this.#write((this.turns.find(beingWritten)?.text ?? '') + event.text, 'writing');
							break;
						case 'message':
							this.#write(event.text, 'whole');
							break;
						case 'plan':
							this.plan = event.entries;
							break;
						case 'step': {
							this.#drop();
							const at = this.steps.findIndex((s) => s.id === event.step.id);
							this.steps = at === -1 ? [...this.steps, event.step] : this.steps.map((s, i) => (i === at ? event.step : s));
							break;
						}
						case 'proposal':
							if (event.proposal.kind === 'api') this.#push({ kind: 'proposal', proposal: event.proposal, state: 'waiting' });
							else if (event.proposal.kind === 'flow') this.#push({ kind: 'flow', proposal: event.proposal, flow: from.flow ?? '', state: 'waiting' });
							else this.#fill(event.proposal.values, from.form);
							break;
						case 'usage':
							this.usage = event.usage;
							break;
						case 'done':
							ended = true;
							if (event.conversationId) this.#conversation = event.conversationId;
							break;
						case 'error':
							ended = true;
							failed = true;
							this.#drop();
							this.#push({ kind: 'failure', text: event.message || 'The assistant could not answer. Try again in a moment.' });
							break;
					}
				}
			}
		} catch {
			// A lost connection leaves the answer without its end, as a stream that closes partway does.
		}
		if (abort.signal.aborted) return;
		if (!ended || this.turns.some(beingWritten)) {
			failed = true;
			this.#cut('interrupted');
			this.#push({
				kind: 'failure',
				text: this.#online() ? 'The answer stopped before it finished. Try again.' : "You're offline. Ask again once you reconnect.",
			});
		}
		this.#abort = null;
		this.status = failed ? 'failed' : 'idle';
	}

	/** Puts suggested values into the form the prompt was sent with, if it is still open. */
	#fill(values: { name: string; value: unknown; reason?: string }[], formLabel: string | undefined): void {
		const form = this.#form();
		const target = form && form.label === formLabel ? form : undefined;
		const result = target
			? target.suggest(Object.fromEntries(values.map((v) => [v.name, v.value as AssistValue])))
			: { applied: [], skipped: values.map((v) => ({ name: v.name })) };
		this.#push({
			kind: 'form',
			form: formLabel ?? '',
			values,
			applied: result.applied,
			skipped: result.skipped.map((s) => s.name),
		});
	}

	/** Whether the flow a draft was asked about is the one open on the page now. */
	flowOpen(flow: string): boolean {
		return flow !== '' && this.#flow()?.id === flow;
	}

	/**
	 * Puts a clean flow draft on the canvas of the flow it was asked about.
	 * The canvas takes it as one change, so one undo takes it back, and
	 * nothing is saved until the person saves the flow. `handBack` says the
	 * panel closes off the page, which then takes focus.
	 */
	place(id: number, handBack = false): void {
		const turn = this.turns.find((t) => t.id === id);
		if (!turn || turn.kind !== 'flow' || turn.state !== 'waiting') return;
		const { definition, problems } = turn.proposal;
		const screen = this.#flow();
		if (!definition || problems.length > 0 || !screen || screen.id !== turn.flow) return;
		screen.put(definition, handBack);
		this.#settle(id, 'placed');
	}

	/** Discards a flow draft. The canvas does not change. */
	discard(id: number): void {
		const turn = this.turns.find((t) => t.id === id);
		if (turn?.kind === 'flow' && turn.state === 'waiting') this.#settle(id, 'discarded');
	}

	#settle(id: number, state: 'placed' | 'discarded'): void {
		this.turns = this.turns.map((t) => (t.id === id && t.kind === 'flow' ? { ...t, state } : t));
	}

	/** Selects the node a problem names, when the flow the draft was asked about is the one open. */
	reveal(flow: string, nodeId: string): void {
		if (this.flowOpen(flow)) this.#flow()?.reveal(nodeId);
	}

	/** Rejects a proposed request. Nothing is sent. */
	reject(id: number): void {
		this.turns = this.turns.map((t) => (t.id === id && t.kind === 'proposal' && t.state === 'waiting' ? { ...t, state: 'rejected' } : t));
	}

	/** Runs a proposed request with the person's own session, once they approved it. */
	async run(id: number): Promise<void> {
		const turn = this.turns.find((t) => t.id === id);
		if (!turn || turn.kind !== 'proposal' || turn.state !== 'waiting') return;
		const set = (patch: Partial<Extract<Turn, { kind: 'proposal' }>>) => {
			this.turns = this.turns.map((t) => (t.id === id && t.kind === 'proposal' ? { ...t, ...patch } : t));
		};
		set({ state: 'running' });
		const { method, path, query, body } = turn.proposal;
		try {
			const res = await this.#fetch(RUN_URL, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ method, path, query, body }),
			});
			const answer = (await res.json().catch(() => null)) as { ok?: boolean; status?: number; message?: string } | null;
			if (answer?.ok) set({ state: 'done', outcome: `Done, status ${answer.status}.` });
			else set({ state: 'failed', outcome: answer?.message || 'Could not run the request. Try again.' });
		} catch {
			set({
				state: 'failed',
				outcome: this.#online() ? 'Check whether your change was saved, then try again.' : "You're offline. Run it again once you reconnect.",
			});
		}
	}
}
