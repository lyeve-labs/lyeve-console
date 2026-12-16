import { describe, expect, it } from 'vitest';
import { COALESCE_MS, createHistory } from './history.ts';
import { joinFlow } from './fixtures.ts';
import type { FlowDefinition } from './types.ts';

const renamed = (name: string): FlowDefinition => ({ ...joinFlow, name });

/** A clock that steps past the coalescing window on every read, so each push is its own entry. */
function apart(): () => number {
	let t = 0;
	return () => (t += COALESCE_MS);
}

describe('createHistory', () => {
	it('starts with nothing to undo or redo', () => {
		const h = createHistory(joinFlow);
		expect(h.canUndo()).toBe(false);
		expect(h.canRedo()).toBe(false);
		expect(h.current()).toEqual(joinFlow);
	});

	it('undoes and redoes in order', () => {
		const h = createHistory(joinFlow, 100, apart());
		h.push(renamed('a'));
		h.push(renamed('b'));
		expect(h.undo()?.name).toBe('a');
		expect(h.undo()?.name).toBe(joinFlow.name);
		expect(h.undo()).toBeNull();
		expect(h.redo()?.name).toBe('a');
		expect(h.redo()?.name).toBe('b');
		expect(h.redo()).toBeNull();
	});

	it('ignores a push equal to the top, so writing an undo back is not a new entry', () => {
		const h = createHistory(joinFlow);
		h.push(renamed('a'));
		const prev = h.undo() as FlowDefinition;
		h.push(prev);
		expect(h.canRedo()).toBe(true);
		expect(h.depth()).toBe(0);
	});

	it('drops the redo branch on a new push', () => {
		const h = createHistory(joinFlow);
		h.push(renamed('a'));
		h.undo();
		h.push(renamed('c'));
		expect(h.canRedo()).toBe(false);
		expect(h.current().name).toBe('c');
	});

	it('holds snapshots, not references', () => {
		const h = createHistory(joinFlow);
		const live = renamed('a');
		h.push(live);
		live.name = 'mutated';
		expect(h.current().name).toBe('a');
	});

	it('joins keystrokes into one text value within the window into one entry', () => {
		let t = 1000;
		const h = createHistory(joinFlow, 100, () => t);
		const typed = (value: string): FlowDefinition => ({
			...joinFlow,
			nodes: joinFlow.nodes.map((n) => (n.id === 'join' ? { ...n, config: { ...n.config, left_key: value } } : n)),
		});
		h.push(typed('o'));
		t += 100;
		h.push(typed('or'));
		t += 100;
		h.push(typed('ord'));
		expect(h.depth()).toBe(1);
		expect(h.undo()?.nodes[2].config.left_key).toBe('id');
		expect(h.redo()?.nodes[2].config.left_key).toBe('ord');
	});

	it('starts a new entry after the window, on another key, and after an undo', () => {
		let t = 1000;
		const h = createHistory(joinFlow, 100, () => t);
		const named = (name: string): FlowDefinition => ({
			...joinFlow,
			nodes: joinFlow.nodes.map((n) => (n.id === 'join' ? { ...n, name } : n)),
		});
		h.push(named('J'));
		t += COALESCE_MS;
		h.push(named('Jo'));
		expect(h.depth()).toBe(2);

		t += 10;
		h.push({ ...named('Jo'), description: 'x' });
		expect(h.depth()).toBe(3);

		h.undo();
		t += 10;
		h.push({ ...named('Jo'), description: 'y' });
		expect(h.depth()).toBe(3);
		expect(h.canRedo()).toBe(false);
	});

	it('never joins a move, an added edge or a numeric change', () => {
		let t = 1000;
		const h = createHistory(joinFlow, 100, () => t);
		const moved = (x: number): FlowDefinition => ({
			...joinFlow,
			nodes: joinFlow.nodes.map((n) => (n.id === 'join' ? { ...n, position: { ...n.position, x } } : n)),
		});
		h.push(moved(1));
		t += 10;
		h.push(moved(2));
		t += 10;
		h.push({ ...moved(2), edges: [] });
		t += 10;
		h.push({ ...moved(2), edges: [], settings: { ...joinFlow.settings, max_steps: 5 } });
		t += 10;
		h.push({ ...moved(2), edges: [], settings: { ...joinFlow.settings, max_steps: 6 } });
		expect(h.depth()).toBe(5);
	});

	it('forgets the oldest entry past the limit', () => {
		const h = createHistory(joinFlow, 3, apart());
		h.push(renamed('a'));
		h.push(renamed('b'));
		h.push(renamed('c'));
		expect(h.depth()).toBe(2);
		expect(h.undo()?.name).toBe('b');
		expect(h.undo()?.name).toBe('a');
		expect(h.undo()).toBeNull();
	});
});
