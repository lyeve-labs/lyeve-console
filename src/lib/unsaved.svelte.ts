import { beforeNavigate, goto } from '$app/navigation';
import { confirm } from '@lyeve-labs/ui-kit';
import type { Attachment } from 'svelte/attachments';

/**
 * Posts whose result is being applied. A redirect an action answers with is
 * the reader's own save or publish, never the reader leaving, so the guard
 * lets it through. enhance in src/lib/enhance.ts counts each one here.
 */
let applying = 0;

/** What each guarded form held when it was filled or last saved. */
const baselines = new Map<HTMLFormElement, string | null>();

/**
 * A form's values as one comparable string. A chosen file counts by its name
 * and size, which is all a reader would lose.
 */
function snapshot(form: HTMLFormElement): string {
	const values = [...new FormData(form)].map(([key, value]) => [key, typeof value === 'string' ? value : `${value.name}:${value.size}`]);
	return JSON.stringify(values);
}

/**
 * Reads the form once its controls have drawn. A control can write its value
 * after mount, and reading it before then would call an untouched form edited.
 */
function settle(form: HTMLFormElement) {
	baselines.set(form, null);
	requestAnimationFrame(() => {
		if (baselines.has(form)) baselines.set(form, snapshot(form));
	});
}

/**
 * Runs the part of a post that applies its result. Once the action took it,
 * every guarded form reads its values again: the one that posted was saved,
 * one nobody had edited was refilled by the reload, and one whose values the
 * reload replaced lost its edits anyway. A form still holding what the reader
 * typed keeps its baseline, so a preview or a sibling post never clears it.
 * A refused post changes nothing.
 */
export async function applyingResult(form: HTMLFormElement, result: { type: string }, apply: () => Promise<void>) {
	const before = new Map<HTMLFormElement, { values: string; edited: boolean }>();
	for (const [guarded, baseline] of baselines) {
		if (!guarded.isConnected) continue;
		const values = snapshot(guarded);
		before.set(guarded, { values, edited: baseline !== null && values !== baseline });
	}
	applying++;
	try {
		await apply();
	} finally {
		applying--;
	}
	if (result.type !== 'success' && result.type !== 'redirect') return;
	requestAnimationFrame(() => {
		for (const guarded of baselines.keys()) {
			if (!guarded.isConnected) continue;
			const was = before.get(guarded);
			const values = snapshot(guarded);
			if (guarded === form || !was || !was.edited || values !== was.values) baselines.set(guarded, values);
		}
	});
}

function edited(): boolean {
	for (const [form, baseline] of baselines) {
		if (baseline !== null && form.isConnected && snapshot(form) !== baseline) return true;
	}
	return false;
}

function discard(): Promise<boolean> {
	return confirm('Discard your unsaved changes?', 'They have not been saved. Save first to keep them.', { confirmLabel: 'Discard' });
}

/**
 * Asks before the reader leaves a page holding edits nobody saved.
 *
 * A form opts in with the returned attachment, and the guard compares what
 * it holds with what it held when it was filled. A page whose edits live in
 * its own state passes `dirty` instead, or as well. A link or Back inside the
 * console asks in the kit's dialog and goes on once the answer is yes. A
 * reload, a closed tab or a link off the console gets the browser's own
 * question, which is the only one a page may ask there.
 *
 *     const unsaved = guardUnsaved();
 *     <form {@attach unsaved.form} ...>
 *
 * Called while the page's component initializes, as beforeNavigate requires.
 */
export function guardUnsaved({ dirty = () => false, ask = discard }: { dirty?: () => boolean; ask?: () => Promise<boolean> } = {}) {
	const holding = () => dirty() || edited();
	let leaving = false;

	beforeNavigate(({ cancel, to, willUnload }) => {
		if (leaving || willUnload || !to || applying > 0 || !holding()) return;
		cancel();
		void (async () => {
			if (!(await ask())) return;
			leaving = true;
			try {
				await goto(to.url);
			} finally {
				leaving = false;
			}
		})();
	});

	$effect(() => {
		const unload = (e: BeforeUnloadEvent) => {
			if (holding()) e.preventDefault();
		};
		window.addEventListener('beforeunload', unload);
		return () => window.removeEventListener('beforeunload', unload);
	});

	const form: Attachment<HTMLFormElement> = (node) => {
		settle(node);
		return () => {
			baselines.delete(node);
		};
	};

	return { form };
}
