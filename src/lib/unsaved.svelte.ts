import { beforeNavigate, goto } from '$app/navigation';
import { confirm } from '@lyeve-labs/ui-kit';
import type { Attachment } from 'svelte/attachments';

/**
 * Forms a drawer or a dialog watches, each with what reads it again as saved.
 * A post that stays open, such as a settings panel, is saved once its result
 * applies, and applyingResult tells the panel here.
 */
const panels = new Map<HTMLFormElement, () => void>();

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
	if (result?.type !== 'success' && result?.type !== 'redirect') return;
	const saved = panels.get(form);
	if (saved) requestAnimationFrame(saved);
	if (baselines.size === 0) return;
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

/** What each page guard and each open drawer or dialog says about its own edits. */
const holders = new Set<() => boolean>();

/** Whether anything on the page holds edits nobody saved, a drawer's form included. */
export function holdsEdits(): boolean {
	return edited() || [...holders].some((holds) => holds());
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
	// Set from the reader's yes until the navigation it allowed has finished.
	let leaving = false;
	let unstarted: ReturnType<typeof setTimeout> | undefined;
	// The link or search form the reader used last, which a yes uses again.
	let link: HTMLAnchorElement | null = null;
	let search: HTMLFormElement | null = null;
	let submitter: HTMLElement | null = null;

	beforeNavigate((navigation) => {
		const { cancel, to, type, willUnload, complete } = navigation;
		const delta = navigation.type === 'popstate' ? navigation.delta : undefined;
		if (leaving) {
			clearTimeout(unstarted);
			void Promise.resolve(complete)
				.catch(() => {})
				.finally(() => (leaving = false));
			return;
		}
		if (willUnload || !to || applying > 0 || !holding()) return;
		cancel();
		const used = type === 'link' && link?.isConnected && link.href === to.url.href ? link : null;
		const submitted = type === 'form' && search?.isConnected ? search : null;
		void (async () => {
			if (!(await ask())) return;
			// The navigation goes ahead the way it was asked for. Back and
			// Forward move by the same step rather than adding an entry, and a
			// link or a search form is used again, so its own replace, scroll
			// and focus options hold. Only a call from code is taken again by
			// its address. A navigation that never starts frees the guard here.
			leaving = true;
			unstarted = setTimeout(() => (leaving = false), 1000);
			if (type === 'popstate' && delta) history.go(delta);
			else if (used) used.click();
			else if (submitted) submitted.requestSubmit((submitter as HTMLButtonElement | null)?.form === submitted ? submitter : undefined);
			else await goto(to.url);
		})();
	});

	$effect(() => {
		holders.add(dirty);
		return () => {
			holders.delete(dirty);
		};
	});

	$effect(() => {
		const unload = (e: BeforeUnloadEvent) => {
			if (!leaving && holding()) e.preventDefault();
		};
		const note = (e: Event) => {
			if (e.type === 'submit') {
				search = e.target as HTMLFormElement;
				// The button pressed names the value the form sends with it.
				submitter = (e as SubmitEvent).submitter;
			}
			else link = (e.target as Element | null)?.closest?.('a') ?? null;
		};
		window.addEventListener('beforeunload', unload);
		document.addEventListener('click', note, true);
		document.addEventListener('submit', note, true);
		return () => {
			window.removeEventListener('beforeunload', unload);
			document.removeEventListener('click', note, true);
			document.removeEventListener('submit', note, true);
		};
	});

	const form: Attachment<HTMLFormElement> = (node) => {
		settle(node);
		return () => {
			baselines.delete(node);
		};
	};

	return { form };
}

/**
 * Whether the forms in one drawer or dialog hold edits nobody saved, for the
 * kit's `dirty`, which then asks before Escape, the scrim or the close cross
 * drops them.
 *
 *     const edits = unsavedEdits();
 *     <Drawer bind:open dirty={edits.dirty}>
 *       <form {@attach edits.form} ...>
 *
 * Each form is compared with what it held when it opened, so a value typed
 * and deleted again is no edit. A successful post reads it as saved, and a
 * reset reads it again. A kit control keeps its value in a hidden input that
 * fires no event, so a click or a key anywhere reads the forms again once
 * the control has drawn, the open list of a select included.
 */
export function unsavedEdits() {
	const forms = new Map<HTMLFormElement, string | null>();
	let dirty = $state(false);
	const read = () => {
		let held = false;
		for (const [node, baseline] of forms) {
			if (baseline !== null && node.isConnected && snapshot(node) !== baseline) held = true;
		}
		dirty = held;
	};

	const holds = () => dirty;
	const form: Attachment<HTMLFormElement> = (node) => {
		const take = () => {
			if (!forms.has(node)) return;
			forms.set(node, snapshot(node));
			read();
		};
		forms.set(node, null);
		holders.add(holds);
		panels.set(node, take);
		// Read once the controls have drawn, as settle does for a page.
		const opened = requestAnimationFrame(take);
		let later = 0;
		const soon = () => {
			cancelAnimationFrame(later);
			later = requestAnimationFrame(read);
		};
		const now = () => {
			read();
			soon();
		};
		document.addEventListener('input', now, true);
		document.addEventListener('change', now, true);
		document.addEventListener('click', soon, true);
		document.addEventListener('keyup', soon, true);
		node.addEventListener('reset', soon);
		return () => {
			cancelAnimationFrame(opened);
			cancelAnimationFrame(later);
			document.removeEventListener('input', now, true);
			document.removeEventListener('change', now, true);
			document.removeEventListener('click', soon, true);
			document.removeEventListener('keyup', soon, true);
			node.removeEventListener('reset', soon);
			forms.delete(node);
			if (forms.size === 0) holders.delete(holds);
			panels.delete(node);
			read();
		};
	};

	return {
		form,
		get dirty() {
			return dirty;
		},
	};
}
