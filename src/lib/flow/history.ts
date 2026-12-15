/**
 * An undo stack of definition snapshots.
 *
 * Snapshots are stored serialized. A definition on the canvas is a Svelte
 * proxy, and holding references to it would let a later edit rewrite what an
 * earlier entry remembers. The string is also the equality test: pushing
 * what is already on top is a no-op, which is what lets an undo that writes
 * the previous snapshot back into the page not push itself as a new entry.
 */

import type { FlowDefinition } from './types.ts';

export interface History {
	current(): FlowDefinition;
	/**
	 * Records a new state. Drops the redo branch. Ignores a state equal to the
	 * top. Consecutive edits to one text value within `COALESCE_MS` of each
	 * other replace the top entry rather than adding one, so typing a word is
	 * one undo step and not one per keystroke.
	 */
	push(def: FlowDefinition): void;
	undo(): FlowDefinition | null;
	redo(): FlowDefinition | null;
	canUndo(): boolean;
	canRedo(): boolean;
	/** Number of entries behind the current one. */
	depth(): number;
}

/** How long after a keystroke the next one still joins the same entry. */
export const COALESCE_MS = 800;

type Leaf = { path: string[]; before: unknown; after: unknown };

/**
 * The definition with its nodes and notes keyed by id, so a diff names a
 * node by what it is rather than by where it sits in the array.
 */
function keyed(def: FlowDefinition): Record<string, unknown> {
	return {
		...def,
		nodes: Object.fromEntries(def.nodes.map((n) => [n.id, n])),
		notes: Object.fromEntries((def.notes ?? []).map((n) => [n.id, n])),
	};
}

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null;
}

/** Collects differing leaves, stopping once there are more than the caller can use. */
function leafDiffs(before: unknown, after: unknown, path: string[], out: Leaf[], max: number): void {
	if (out.length > max) return;
	if (before === after) return;
	if (isRecord(before) && isRecord(after) && Array.isArray(before) === Array.isArray(after)) {
		const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
		for (const key of keys) {
			leafDiffs(before[key], after[key], [...path, key], out, max);
			if (out.length > max) return;
		}
		return;
	}
	out.push({ path, before, after });
}

const isText = (v: unknown): boolean => typeof v === 'string' || v === undefined;

/**
 * Where a text edit happened, or null when the change was anything else: more
 * than one leaf, a number, a moved node, an added edge. Only a single string
 * that changed, appeared or was cleared counts, because those are the shapes
 * a keystroke leaves behind.
 */
function textLocus(before: FlowDefinition, after: FlowDefinition): string | null {
	const diffs: Leaf[] = [];
	leafDiffs(keyed(before), keyed(after), [], diffs, 1);
	if (diffs.length !== 1) return null;
	const d = diffs[0];
	if (!isText(d.before) || !isText(d.after)) return null;
	if (typeof d.before !== 'string' && typeof d.after !== 'string') return null;
	return d.path.join('/');
}

export function createHistory(initial: FlowDefinition, limit = 100, now: () => number = Date.now): History {
	const stack: string[] = [JSON.stringify(initial)];
	let index = 0;
	let lastLocus: string | null = null;
	let lastAt = 0;

	const parse = (s: string): FlowDefinition => JSON.parse(s) as FlowDefinition;

	return {
		current: () => parse(stack[index]),
		push(def) {
			const snap = JSON.stringify(def);
			if (snap === stack[index]) return;
			const at = now();
			const locus = textLocus(parse(stack[index]), def);
			const joins = locus !== null && locus === lastLocus && at - lastAt < COALESCE_MS && index > 0;
			if (joins && index === stack.length - 1) {
				stack[index] = snap;
			} else {
				stack.splice(index + 1);
				stack.push(snap);
				if (stack.length > limit) stack.shift();
				index = stack.length - 1;
			}
			lastLocus = locus;
			lastAt = at;
		},
		undo() {
			if (index === 0) return null;
			index -= 1;
			lastLocus = null;
			return parse(stack[index]);
		},
		redo() {
			if (index >= stack.length - 1) return null;
			index += 1;
			lastLocus = null;
			return parse(stack[index]);
		},
		canUndo: () => index > 0,
		canRedo: () => index < stack.length - 1,
		depth: () => index,
	};
}
