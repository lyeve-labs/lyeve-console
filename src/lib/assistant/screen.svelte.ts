/**
 * What a page may tell the assistant panel and ask of it.
 *
 * The layout mounts the panel and a page never sees it. A form reaches the
 * panel through the kit on its own, and the flow editor, whose definition
 * lives in the page rather than in a form, reaches it here: while a flow is
 * open its page sets `flow`, and the panel reads it when a prompt is sent
 * and puts a draft back through it. This is context rather than a
 * module-level `$state`, for the reason `shell.svelte.ts` gives.
 */
import { getContext, setContext } from 'svelte';
import type { FlowContext } from './request';

/** The flow editor open under the shell. */
export interface FlowScreen {
	/** The flow it edits, so a draft goes only onto the flow it was asked about. */
	id: string;
	/** Whether the editor keeps an undo history, so Ctrl+Z takes a placed draft back. The list editor keeps none. */
	undoable: boolean;
	/** The definition on the canvas, saved or not, the selected node and the problems, as they are now. */
	context(): FlowContext;
	/**
	 * Puts a drafted definition on the canvas. Nothing is saved until the
	 * page's own Save. With `handBack` the panel has closed off the page it
	 * covered, so the page takes focus onto the canvas.
	 */
	put(definition: Record<string, unknown>, handBack?: boolean): void;
	/** Selects a node on the canvas and brings it into view, when the canvas has it. */
	reveal(nodeId: string): void;
}

export class AssistantScreen {
	flow = $state.raw<FlowScreen | null>(null);

	readonly #available: () => boolean;
	readonly #ask: (question: string) => void;

	constructor(available: () => boolean, ask: (question: string) => void) {
		this.#available = available;
		this.#ask = ask;
	}

	/** Whether the shell has the panel. */
	get available(): boolean {
		return this.#available();
	}

	/** Opens the panel with the question in its message box, not sent. */
	ask(question: string): void {
		this.#ask(question);
	}
}

export const ASSISTANT_SCREEN_KEY = Symbol('lyeve-console-assistant-screen');

/** The layout calls this once. */
export function provideAssistantScreen(available: () => boolean, ask: (question: string) => void): AssistantScreen {
	return setContext(ASSISTANT_SCREEN_KEY, new AssistantScreen(available, ask));
}

/** A page reads this. It is undefined when it renders outside the layout, as under a unit test. */
export function useAssistantScreen(): AssistantScreen | undefined {
	return getContext<AssistantScreen | undefined>(ASSISTANT_SCREEN_KEY);
}
