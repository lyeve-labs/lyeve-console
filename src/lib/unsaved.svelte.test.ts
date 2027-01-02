// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Leave = (n: {
	cancel: () => void;
	to: { url: URL } | null;
	type: string;
	willUnload: boolean;
	delta?: number;
	complete?: Promise<void>;
}) => void;
const nav = vi.hoisted(() => ({ guards: [] as unknown[], goto: vi.fn(async () => {}) }));
vi.mock('$app/navigation', () => ({
	beforeNavigate: (fn: unknown) => nav.guards.push(fn),
	goto: nav.goto,
}));
const kit = vi.hoisted(() => ({ confirm: vi.fn(async () => true) }));
vi.mock('@lyeve-labs/ui-kit', () => ({ confirm: kit.confirm }));

import { applyingResult, guardUnsaved, holdsEdits, unsavedEdits } from './unsaved.svelte.ts';

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
const settled = async () => {
	await frame();
	await frame();
};

let stop: () => void = () => {};
let forms: HTMLFormElement[] = [];

/** A guarded page with one form per value, each holding one named field. */
async function page(...values: string[]) {
	stop = $effect.root(() => {
		const unsaved = guardUnsaved();
		forms = values.map((value, i) => {
			const form = document.createElement('form');
			form.innerHTML = `<input name="f${i}" value="${value}" />`;
			document.body.append(form);
			unsaved.form(form);
			return form;
		});
	});
	await frame();
}
const type = (form: HTMLFormElement, value: string) => ((form.elements[0] as HTMLInputElement).value = value);
const leave = (over: Partial<Parameters<Leave>[0]> = {}) => {
	const cancel = vi.fn();
	(nav.guards.at(-1) as Leave)({ cancel, to: { url: new URL('http://localhost/admin/users') }, type: 'link', willUnload: false, ...over });
	return cancel;
};
/** Lets the reader's yes run. */
const answered = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
	nav.guards = [];
	nav.goto.mockClear();
	kit.confirm.mockClear();
});

afterEach(() => {
	stop();
	for (const form of forms) form.remove();
	document.body.innerHTML = '';
	vi.restoreAllMocks();
});

describe('guardUnsaved, after a post', () => {
	it('reads a form a sibling post refilled as saved, so leaving does not ask', async () => {
		await page('saved layout', '');
		await applyingResult(forms[1], { type: 'success' }, async () => void type(forms[0], 'stock layout'));
		await settled();
		expect(leave()).not.toHaveBeenCalled();
	});

	it('keeps the edits in a form a sibling post left alone', async () => {
		await page('saved layout', '');
		type(forms[0], 'typed layout');
		await applyingResult(forms[1], { type: 'success' }, async () => {});
		await settled();
		expect(leave()).toHaveBeenCalled();
	});
});

describe('guardUnsaved, after the reader discards', () => {
	it('takes Back again by the same step instead of adding an entry', async () => {
		const go = vi.spyOn(history, 'go').mockImplementation(() => {});
		await page('saved');
		type(forms[0], 'typed');
		expect(leave({ type: 'popstate', delta: -1 })).toHaveBeenCalled();
		await answered();
		expect(go).toHaveBeenCalledWith(-1);
		expect(nav.goto).not.toHaveBeenCalled();
	});

	it('uses the link again, so its own options hold', async () => {
		await page('saved');
		type(forms[0], 'typed');
		const link = document.createElement('a');
		link.href = 'http://localhost/admin/users';
		link.dataset.sveltekitReplacestate = '';
		document.body.append(link);
		const clicks = vi.fn((e: Event) => e.preventDefault());
		link.addEventListener('click', clicks);
		link.click();
		expect(leave()).toHaveBeenCalled();
		await answered();
		expect(clicks).toHaveBeenCalledTimes(2);
		expect(nav.goto).not.toHaveBeenCalled();
	});

	it('submits a search form again with the button that was pressed', async () => {
		await page('saved');
		type(forms[0], 'typed');
		const search = document.createElement('form');
		search.innerHTML = '<button name="view" value="list">List</button><button name="view" value="grid">Grid</button>';
		document.body.append(search);
		const pressed: (string | undefined)[] = [];
		search.addEventListener('submit', (e) => {
			e.preventDefault();
			pressed.push((e.submitter as HTMLButtonElement | null)?.value);
		});
		(search.querySelectorAll('button')[1] as HTMLButtonElement).click();
		expect(leave({ type: 'form' })).toHaveBeenCalled();
		await answered();
		expect(pressed).toEqual(['grid', 'grid']);
		expect(nav.goto).not.toHaveBeenCalled();
	});

	it('lets every step of the allowed navigation through until it finishes', async () => {
		await page('saved');
		type(forms[0], 'typed');
		leave({ type: 'goto' });
		await answered();
		expect(nav.goto).toHaveBeenCalled();
		let finish: () => void = () => {};
		const complete = new Promise<void>((resolve) => (finish = resolve));
		expect(leave({ type: 'goto', complete })).not.toHaveBeenCalled();
		expect(leave({ type: 'goto' })).not.toHaveBeenCalled();
		finish();
		await answered();
		expect(leave()).toHaveBeenCalled();
	});
});

describe('unsavedEdits', () => {
	let edits: ReturnType<typeof unsavedEdits>;
	let form: HTMLFormElement;
	let detach: (() => void) | void;

	beforeEach(async () => {
		form = document.createElement('form');
		form.innerHTML = '<input name="name" value="Orders" /><input type="hidden" name="kind" value="list" />';
		document.body.append(form);
		stop = $effect.root(() => {
			edits = unsavedEdits();
			detach = edits.form(form);
		});
		await frame();
	});

	const typed = (value: string) => {
		const input = form.elements.namedItem('name') as HTMLInputElement;
		input.value = value;
		input.dispatchEvent(new Event('input', { bubbles: true }));
	};

	it('reads an untouched form as clean', () => {
		expect(edits.dirty).toBe(false);
	});

	it('reads a typed value as an edit at once', () => {
		typed('Invoices');
		expect(edits.dirty).toBe(true);
	});

	it('says that the page holds edits while the form is open', () => {
		expect(holdsEdits()).toBe(false);
		typed('Invoices');
		expect(holdsEdits()).toBe(true);
		detach?.();
		detach = undefined;
		expect(holdsEdits()).toBe(false);
	});

	it('reads a value typed and deleted again as clean', () => {
		typed('Orders, archived');
		typed('Orders');
		expect(edits.dirty).toBe(false);
	});

	it('reads a control that writes a hidden input after a click', async () => {
		(form.elements.namedItem('kind') as HTMLInputElement).value = 'single';
		document.body.click();
		await frame();
		expect(edits.dirty).toBe(true);
	});

	it('reads the form as saved after a successful post, and keeps the edit after a refused one', async () => {
		typed('Invoices');
		await applyingResult(form, { type: 'failure' }, async () => {});
		await frame();
		expect(edits.dirty).toBe(true);
		await applyingResult(form, { type: 'success' }, async () => {});
		await frame();
		expect(edits.dirty).toBe(false);
		typed('Orders');
		expect(edits.dirty).toBe(true);
	});

	it('reads a reset form again', async () => {
		typed('Invoices');
		form.reset();
		await frame();
		expect(edits.dirty).toBe(false);
	});

	it('drops a form that closed', () => {
		typed('Invoices');
		detach?.();
		expect(edits.dirty).toBe(false);
	});
});
