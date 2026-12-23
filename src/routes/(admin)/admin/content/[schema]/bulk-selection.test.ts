// @vitest-environment jsdom
import { render, cleanup, fireEvent, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SubmitFunction } from '$app/forms';

vi.mock('$app/navigation', () => ({ goto: vi.fn(async () => {}), afterNavigate: vi.fn(), beforeNavigate: vi.fn() }));

const forms = vi.hoisted(() => ({ submits: new Map<string, SubmitFunction>() }));
vi.mock('$app/forms', () => ({
	enhance: (el: HTMLFormElement, fn?: SubmitFunction) => {
		if (fn) forms.submits.set(el.getAttribute('action') ?? '', fn);
		return { destroy: () => {} };
	},
}));

const kit = vi.hoisted(() => ({ confirm: vi.fn(async () => false), success: vi.fn<(message: string, options?: unknown) => number>(() => 1), error: vi.fn(), dismiss: vi.fn() }));
vi.mock('@lyeve-labs/ui-kit', async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, confirm: kit.confirm, toast: { ...(actual.toast as object), success: kit.success, error: kit.error, dismiss: kit.dismiss } };
});

import { tick } from 'svelte';
import ContentListPage from './+page.svelte';
import type { PageData } from './$types';

beforeEach(() => {
	forms.submits.clear();
	kit.confirm.mockReset();
	kit.confirm.mockResolvedValue(false);
	kit.success.mockReset();
	kit.error.mockReset();
	kit.dismiss.mockReset();
});
afterEach(cleanup);

const ROWS = [
	{ id: 'a1', title: 'The launch post' },
	{ id: 'b2', title: 'Pricing update' },
	{ id: 'c3', title: 'Hiring' },
].map(({ id, title }) => ({
	id,
	created_at: '2026-01-01T00:00:00Z',
	updated_at: '2026-01-02T00:00:00Z',
	data: { title, _status: 'draft' },
}));

function show({ drafts = true, actions = null as string[] | null, roles = ['admin'], rows = ROWS } = {}) {
	const data = {
		user: { roles },
		schemas: { ok: true, value: [{ name: 'posts', display_name: 'Posts' }] },
		schemaDef: {
			name: 'posts',
			display_name: 'Posts',
			fields: [{ name: 'title', field_type: 'string', system: false }],
			with_draft_publish: drafts,
			with_updated_at: false,
		},
		access: { hidden: [], actions },
		items: { ok: true, value: rows },
		activeSchema: 'posts',
		status: null,
		limit: 100,
		offset: 0,
		total: ROWS.length,
		q: '',
		view: { filters: [], match: 'all', sort: '-updated_at', columns: ['created_at'], status: null, limit: 100 },
	} as unknown as PageData;
	return Object.assign(render(ContentListPage, { props: { data, form: null as never } }), { data });
}

const box = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement;
const posted = (action: string) =>
	[...(document.querySelector(`form[action="?/${action}"]`) as HTMLFormElement).querySelectorAll('input[name="id"]')].map(
		(i) => (i as HTMLInputElement).value,
	);

/** Runs a form's submit handler and hands it `result` as the action's answer, with `update` as the reload. */
async function send(action: string, result: unknown, { submitter, update = async () => {} }: { submitter?: HTMLElement; update?: () => Promise<void> } = {}) {
	const formData = new FormData();
	const cancel = vi.fn();
	const after = (await forms.submits.get(`?/${action}`)?.({ formData, cancel, submitter } as never)) as
		| ((a: unknown) => Promise<void>)
		| undefined;
	if (after) await after({ result, update });
	return { formData, cancel };
}

describe('selecting entries in the list', () => {
	it('offers the actions only while something is selected', async () => {
		show();
		expect(screen.queryByRole('button', { name: /Publish/ })).toBeNull();

		await fireEvent.click(box('Select Pricing update'));

		expect(screen.getByTestId('selected-count').textContent).toBe('1 selected');
		expect(screen.getByRole('button', { name: /Publish/ })).toBeTruthy();
		expect(screen.getByRole('button', { name: /Unpublish/ })).toBeTruthy();
		expect(screen.getByRole('button', { name: /^Delete$/ })).toBeTruthy();
		expect(posted('publishEntries')).toEqual(['b2']);
	});

	it('selects every entry on the page, reads the count out, and clears', async () => {
		show();
		await fireEvent.click(box('Select every entry on this page'));

		expect(posted('deleteEntries')).toEqual(['a1', 'b2', 'c3']);
		expect(screen.getByTestId('selection-note').textContent).toBe('3 entries selected.');
		expect(box('Select Hiring').checked).toBe(true);

		await fireEvent.click(screen.getByRole('button', { name: /Clear/ }));

		expect(posted('deleteEntries')).toEqual([]);
		expect(screen.getByTestId('selection-note').textContent).toBe('No entries selected.');
		expect(screen.queryByTestId('selected-count')).toBeNull();
		expect(document.activeElement).toBe(box('Select every entry on this page'));
	});

	it('marks select-all as partly checked while only some entries are selected', async () => {
		show();
		await fireEvent.click(box('Select Hiring'));
		expect(box('Select every entry on this page').indeterminate).toBe(true);
	});

	it('offers publish and unpublish only on a type with drafts, as the entry page does', async () => {
		show({ drafts: false });
		await fireEvent.click(box('Select Hiring'));
		expect(screen.queryByRole('button', { name: /Publish/ })).toBeNull();
		expect(screen.getByRole('button', { name: /^Delete$/ })).toBeTruthy();
	});

	it('offers only what the reader may do', async () => {
		show({ actions: ['read', 'update'] });
		await fireEvent.click(box('Select Hiring'));
		expect(screen.getByRole('button', { name: /Publish/ })).toBeTruthy();
		expect(screen.queryByRole('button', { name: /^Delete$/ })).toBeNull();
	});

	// The engine lets only an admin or a super admin publish, and lets any
	// role that may update an entry move it back to draft.
	it('offers Publish only to a role the engine lets publish', async () => {
		show({ roles: ['editor'] });
		await fireEvent.click(box('Select Hiring'));
		expect(screen.queryByRole('button', { name: /^Publish$/ })).toBeNull();
		expect(screen.getByRole('button', { name: /Unpublish/ })).toBeTruthy();
		cleanup();

		show({ roles: ['super_admin'] });
		await fireEvent.click(box('Select Hiring'));
		expect(screen.getByRole('button', { name: /^Publish$/ })).toBeTruthy();
	});

	it('draws a selection for a reader who may update, and none for one who may neither update nor delete', () => {
		show({ actions: ['read', 'update'] });
		expect(screen.getAllByRole('checkbox')).toHaveLength(ROWS.length + 1);
		cleanup();

		show({ actions: ['read'] });
		expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
	});
});

describe('acting on the selection', () => {
	it('publishes at once, without asking', async () => {
		show();
		await fireEvent.click(box('Select every entry on this page'));
		await send('publishEntries', { type: 'success', data: { bulk: { action: 'publish', done: ['a1', 'b2', 'c3'], failed: [] } } });

		expect(kit.confirm).not.toHaveBeenCalled();
		expect(kit.success).toHaveBeenCalledWith('3 entries published.', { action: expect.objectContaining({ label: 'Undo' }) });
		expect(posted('publishEntries')).toEqual([]);
	});

	it('names each failed entry with its reason, applies the rest and keeps the failed ones selected', async () => {
		show();
		await fireEvent.click(box('Select every entry on this page'));
		await send('unpublishEntries', {
			type: 'success',
			data: {
				bulk: {
					action: 'unpublish',
					done: ['a1'],
					failed: [
						{ id: 'b2', reason: 'entry is locked by a release' },
						{ id: 'c3', reason: 'Check whether it changed, then try again.' },
					],
				},
			},
		});

		const alert = document.body.textContent ?? '';
		expect(alert).toContain('1 entry unpublished. Could not unpublish 2 entries. They are still selected, so you can try again.');
		expect(alert).toContain('Pricing update: entry is locked by a release');
		expect(alert).toContain('Hiring');
		expect(posted('unpublishEntries')).toEqual(['b2', 'c3']);
		expect(screen.getByTestId('selected-count').textContent).toBe('2 selected');
	});

	it('keeps the pressed button focusable while it posts, and focus on it after a partial failure', async () => {
		show();
		await fireEvent.click(box('Select every entry on this page'));
		const pressed = screen.getByRole('button', { name: /Unpublish/ });
		pressed.focus();
		const after = (await forms.submits.get('?/unpublishEntries')?.({
			formData: new FormData(),
			cancel: vi.fn(),
			submitter: pressed,
		} as never)) as (a: unknown) => Promise<void>;
		await tick();

		// A disabled button drops focus, so only the other two are disabled.
		expect((pressed as HTMLButtonElement).disabled).toBe(false);
		expect(pressed.getAttribute('aria-disabled')).toBe('true');
		expect((screen.getByRole('button', { name: /^Publish$/ }) as HTMLButtonElement).disabled).toBe(true);
		expect((screen.getByRole('button', { name: /^Delete$/ }) as HTMLButtonElement).disabled).toBe(true);

		// The kit's confirm, or a reload, can leave focus on the page body.
		pressed.blur();
		await after({
			result: { type: 'success', data: { bulk: { action: 'unpublish', done: ['a1'], failed: [{ id: 'b2', reason: 'locked' }] } } },
			update: async () => {},
		});

		expect(document.activeElement).toBe(screen.getByRole('button', { name: /Unpublish/ }));
	});

	// Someone else can delete a selected entry before the action reaches it.
	// The reload drops it from the list, so it cannot stay selected.
	it('does not call a failed entry selected once the reloaded list no longer has it, and focuses the list', async () => {
		const { rerender, data } = show();
		await fireEvent.click(box('Select every entry on this page'));
		const pressed = screen.getByRole('button', { name: /^Publish$/ });
		await send(
			'publishEntries',
			{ type: 'success', data: { bulk: { action: 'publish', done: ['a1', 'c3'], failed: [{ id: 'b2', reason: 'content not found' }] } } },
			{
				submitter: pressed,
				update: () => rerender({ data: { ...data, items: { ok: true, value: ROWS.filter((r) => r.id !== 'b2') } }, form: null as never }),
			},
		);

		const alert = document.body.textContent ?? '';
		expect(alert).toContain('2 entries published. Could not publish 1 entry. It is no longer in the list.');
		expect(alert).not.toContain('still selected');
		expect(alert).toContain('Pricing update: content not found');
		expect(screen.queryByTestId('selected-count')).toBeNull();
		expect(document.activeElement).toBe(box('Select every entry on this page'));
	});

	it('keeps selected only the failed entries the reloaded list still has, and says which went', async () => {
		const { rerender, data } = show();
		await fireEvent.click(box('Select every entry on this page'));
		const pressed = screen.getByRole('button', { name: /Unpublish/ });
		await send(
			'unpublishEntries',
			{
				type: 'success',
				data: {
					bulk: {
						action: 'unpublish',
						done: ['a1'],
						failed: [
							{ id: 'b2', reason: 'entry is locked by a release' },
							{ id: 'c3', reason: 'content not found' },
						],
					},
				},
			},
			{
				submitter: pressed,
				update: () => rerender({ data: { ...data, items: { ok: true, value: ROWS.filter((r) => r.id !== 'c3') } }, form: null as never }),
			},
		);

		expect(document.body.textContent).toContain(
			'1 entry unpublished. Could not unpublish 2 entries. 1 is still selected, so you can try again. 1 is no longer in the list.',
		);
		expect(posted('unpublishEntries')).toEqual(['b2']);
		expect(screen.getByTestId('selected-count').textContent).toBe('1 selected');
		expect(document.activeElement).toBe(screen.getByRole('button', { name: /Unpublish/ }));
	});

	it('reads no count once a reload has emptied the selection', async () => {
		const { rerender, data } = show();
		await fireEvent.click(box('Select every entry on this page'));
		expect(screen.getByTestId('selection-note').textContent).toBe('3 entries selected.');
		await send(
			'publishEntries',
			{ type: 'success', data: { bulk: { action: 'publish', done: ['a1', 'c3'], failed: [{ id: 'b2', reason: 'content not found' }] } } },
			{ update: () => rerender({ data: { ...data, items: { ok: true, value: ROWS.filter((r) => r.id !== 'b2') } }, form: null as never }) },
		);

		expect(screen.queryByTestId('selected-count')).toBeNull();
		expect(screen.getByTestId('selection-note').textContent).toBe('');
	});

	it('reads no stale count when a reload keeps part of the selection', async () => {
		const { rerender, data } = show();
		await fireEvent.click(box('Select every entry on this page'));
		await send(
			'unpublishEntries',
			{
				type: 'success',
				data: {
					bulk: {
						action: 'unpublish',
						done: ['a1'],
						failed: [
							{ id: 'b2', reason: 'entry is locked by a release' },
							{ id: 'c3', reason: 'content not found' },
						],
					},
				},
			},
			{ update: () => rerender({ data: { ...data, items: { ok: true, value: ROWS.filter((r) => r.id !== 'c3') } }, form: null as never }) },
		);

		expect(screen.getByTestId('selected-count').textContent).toBe('1 selected');
		expect(screen.getByTestId('selection-note').textContent).not.toContain('3 entries');
	});

	/** What a screen reader hears for one outcome: toasts, a selection note that gained new text, and failure alerts. An emptied note says nothing. */
	async function heard(result: unknown) {
		show();
		await fireEvent.click(box('Select every entry on this page'));
		const note = screen.getByTestId('selection-note').textContent;
		await send('unpublishEntries', result);
		return (
			kit.success.mock.calls.length +
			([note, ''].includes(screen.getByTestId('selection-note').textContent) ? 0 : 1) +
			document.querySelectorAll('[role="alert"]').length
		);
	}

	it('says a full success once, in the toast', async () => {
		const said = await heard({ type: 'success', data: { bulk: { action: 'unpublish', done: ['a1', 'b2', 'c3'], failed: [] } } });
		expect(said).toBe(1);
		expect(kit.success).toHaveBeenCalledWith('3 entries unpublished.');
	});

	it('says a partial failure once, in the alert that also counts the successes', async () => {
		const said = await heard({
			type: 'success',
			data: { bulk: { action: 'unpublish', done: ['a1'], failed: [{ id: 'b2', reason: 'locked' }, { id: 'c3', reason: 'locked' }] } },
		});
		expect(said).toBe(1);
		expect(kit.success).not.toHaveBeenCalled();
	});

	it('asks before deleting, naming how many entries go', async () => {
		show();
		await fireEvent.click(box('Select every entry on this page'));
		const { cancel } = await send('deleteEntries', { type: 'success' });

		const [title, detail, options] = kit.confirm.mock.calls[0] as unknown as [string, string, { confirmLabel?: string }];
		expect(title).toBe('Delete 3 entries?');
		expect(detail).toBe('Their revisions and translations are deleted too.');
		expect(options.confirmLabel).toBe('Delete');
		expect(cancel).toHaveBeenCalledTimes(1);
	});

	it('deletes with the confirmation once the reader agrees', async () => {
		kit.confirm.mockResolvedValue(true);
		show();
		await fireEvent.click(box('Select Hiring'));
		const { formData, cancel } = await send('deleteEntries', {
			type: 'success',
			data: { bulk: { action: 'delete', done: ['c3'], failed: [] } },
		});

		expect(cancel).not.toHaveBeenCalled();
		expect(formData.get('confirmed')).toBe('yes');
		expect(kit.success).toHaveBeenCalledWith('1 entry deleted.');
	});
});

describe('undoing a bulk publish', () => {
	afterEach(() => vi.restoreAllMocks());

	/** The rows with their statuses, in the order of ROWS. */
	const withStatus = (...statuses: string[]) => ROWS.map((r, i) => ({ ...r, data: { ...r.data, _status: statuses[i] } }));
	const undo = () => {
		const options = kit.success.mock.calls[0]?.[1] as { action?: { label: string; run: () => void } } | undefined;
		return options?.action;
	};
	const restored = () =>
		[...(document.querySelector('form[action="?/restoreEntries"]') as HTMLFormElement).querySelectorAll('input')].map(
			(i) => `${i.name}=${i.value}`,
		);
	const publishAll = async (rows = withStatus('draft', 'published', 'archived')) => {
		const shown = show({ rows });
		await fireEvent.click(box('Select every entry on this page'));
		await send('publishEntries', { type: 'success', data: { bulk: { action: 'publish', done: ['a1', 'b2', 'c3'], failed: [] } } });
		return shown;
	};

	it('puts back the earlier status of each entry the publish changed, naming the status the publish set', async () => {
		const submitted = vi.spyOn(HTMLFormElement.prototype, 'requestSubmit').mockImplementation(() => {});
		await publishAll();

		undo()?.run();
		await vi.waitFor(() => expect(submitted).toHaveBeenCalledTimes(1));
		expect(restored()).toEqual(['id=a1', 'status=draft', 'set=published', 'id=c3', 'status=archived', 'set=published']);

		await send('restoreEntries', { type: 'success', data: { bulk: { action: 'restore', done: ['a1', 'c3'], failed: [] } } });
		expect(kit.success).toHaveBeenLastCalledWith('2 entries restored to their earlier status.');
	});

	it('lists each entry the Undo could not put back with its reason, in the alert a failed publish uses', async () => {
		vi.spyOn(HTMLFormElement.prototype, 'requestSubmit').mockImplementation(() => {});
		await publishAll(withStatus('draft', 'draft', 'draft'));

		undo()?.run();
		await vi.waitFor(() => expect(restored()).toHaveLength(9));
		await send('restoreEntries', {
			type: 'success',
			data: {
				bulk: {
					action: 'restore',
					done: ['a1'],
					failed: [
						{ id: 'b2', reason: "Someone changed this entry's status after you published it." },
						{ id: 'c3', reason: 'entry is locked by a release' },
					],
				},
			},
		});

		const alert = document.body.textContent ?? '';
		expect(alert).toContain('1 entry restored to its earlier status. Could not restore the earlier status of 2 entries.');
		expect(alert).toContain("Pricing update: Someone changed this entry's status after you published it.");
		expect(alert).toContain('Hiring: entry is locked by a release');
		expect(kit.success).toHaveBeenCalledTimes(1);
		expect(kit.error).not.toHaveBeenCalled();
	});

	it('offers no Undo after an unpublish', async () => {
		show({ rows: withStatus('published', 'published', 'draft') });
		await fireEvent.click(box('Select every entry on this page'));
		await send('unpublishEntries', { type: 'success', data: { bulk: { action: 'unpublish', done: ['a1', 'b2', 'c3'], failed: [] } } });
		expect(kit.success).toHaveBeenCalledWith('3 entries unpublished.');
		expect(kit.success.mock.calls[0]).toHaveLength(1);
	});

	it('offers no Undo when nothing changed status', async () => {
		await publishAll(withStatus('published', 'published', 'published'));
		expect(kit.success).toHaveBeenCalledWith('3 entries published.');
		expect(kit.success.mock.calls[0]).toHaveLength(1);
	});

	it('offers no Undo after a partial failure, which keeps its alert', async () => {
		show({ rows: withStatus('draft', 'draft', 'draft') });
		await fireEvent.click(box('Select every entry on this page'));
		await send('publishEntries', { type: 'success', data: { bulk: { action: 'publish', done: ['a1'], failed: [{ id: 'b2', reason: 'locked' }] } } });
		expect(kit.success).not.toHaveBeenCalled();
		expect(document.body.textContent).toContain('Could not publish 1 entry.');
	});

	it('offers no Undo of a delete, which the engine cannot bring back', async () => {
		kit.confirm.mockResolvedValue(true);
		show();
		await fireEvent.click(box('Select Hiring'));
		await send('deleteEntries', { type: 'success', data: { bulk: { action: 'delete', done: ['c3'], failed: [] } } });
		expect(kit.success).toHaveBeenCalledWith('1 entry deleted.');
	});

	it('keeps its Undo open when a load keeps the content type, such as a page turn', async () => {
		const { rerender, data } = await publishAll();
		await rerender({ data: { ...data, offset: 50 }, form: null as never });
		expect(kit.dismiss).not.toHaveBeenCalled();
	});

	it('names an entry the Undo could not put back even after a status filter took it off the list', async () => {
		vi.spyOn(HTMLFormElement.prototype, 'requestSubmit').mockImplementation(() => {});
		const { rerender, data } = await publishAll(withStatus('draft', 'draft', 'draft'));
		await rerender({ data: { ...data, items: { ok: true, value: [] } }, form: null as never });

		undo()?.run();
		await vi.waitFor(() => expect(restored()).toHaveLength(9));
		await send('restoreEntries', {
			type: 'success',
			data: { bulk: { action: 'restore', done: ['a1', 'c3'], failed: [{ id: 'b2', reason: 'This entry no longer exists.' }] } },
		});
		expect(document.body.textContent).toContain('Pricing update: This entry no longer exists.');
	});

	it('closes its Undo when the reader switches to another content type', async () => {
		const { rerender, data } = await publishAll();
		expect(kit.dismiss).not.toHaveBeenCalled();
		await rerender({ data: { ...data, activeSchema: 'pages' }, form: null as never });
		expect(kit.dismiss).toHaveBeenCalledWith(1);
	});

	it('closes its Undo when the reader leaves the list', async () => {
		const { unmount } = await publishAll();
		unmount();
		expect(kit.dismiss).toHaveBeenCalledWith(1);
	});
});
