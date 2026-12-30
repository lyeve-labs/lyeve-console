// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tick } from 'svelte';
import EditorPage from './+page.svelte';
import type { Entitlements } from '#lib/entitlements.ts';
import { blockedFlow, blockedRunError, fixtureCatalog, fixtureFlow, fixtureRun, fixtureTemplates, missingTypeErrors, respondingFlow, withLocked } from '#lib/flow/fixtures.ts';
import { BLOCKED_TEXT } from '#lib/flow/blocked.ts';
import { DOCK_MIN, FOCUS_KEY } from '#lib/flow/prefs.ts';
import { SHELL_KEY, type Shell } from '#lib/shell.svelte.ts';
import { ASSISTANT_SCREEN_KEY, AssistantScreen } from '#lib/assistant/screen.svelte.ts';
import CanvasStandIn, { moves } from './canvas-stand-in.test.svelte';
import { outlineSkips } from '#lib/test-outline.ts';
import { watchTransitions } from '#lib/transitions.test-support.ts';

const state = vi.hoisted(() => ({ page: { url: new URL('http://localhost/admin/flows/f1') } }));
vi.mock('$app/state', () => state);
vi.mock('$app/forms', () => ({ enhance: () => ({ destroy() {} }) }));
const nav = vi.hoisted(() => ({ guard: null as null | ((n: unknown) => void), refreshAll: vi.fn(async () => {}) }));
vi.mock('$app/navigation', () => ({
	beforeNavigate: vi.fn((fn: (n: unknown) => void) => {
		nav.guard = fn;
	}),
	goto: vi.fn(async () => {}),
	refreshAll: nav.refreshAll,
}));

// The instance the layout provides, so a refusal has a way to enable to name.
// The engine links a license module that serves an upgrade link by default.
// A case sets `bare` for a module with no link, or `none` for no module.
const module = vi.hoisted(() => ({ linked: 'served' as 'served' | 'bare' | 'none' }));
vi.mock('#lib/instance.svelte.ts', async (importOriginal) => {
	const real = await importOriginal<typeof import('#lib/instance.svelte.ts')>();
	const { licensingOf } = await import('#lib/api/license.ts');
	const licensing = licensingOf({ links: [{ rel: 'upgrade', label: 'Turn it on', url: '/admin/settings/license' }], renew: true });
	const entitlements = { plan: 'example', state: 'active', features: ['flow'], tenant_quota: 1, license_module: true } as never;
	return {
		...real,
		useInstance: () => real.instanceFrom(() => (module.linked === 'served' ? { licensing, entitlements } : module.linked === 'bare' ? { entitlements } : {})),
	};
});

// The kit's confirm renders through a container the layout mounts and this
// test does not, so the call is captured and answered here.
const kit = vi.hoisted(() => ({ confirm: vi.fn(async () => false) }));
vi.mock('@lyeve-labs/ui-kit', async (importOriginal) => ({
	...(await importOriginal<Record<string, unknown>>()),
	confirm: kit.confirm,
}));

// The page is tested with the list editor whatever the build carries, so the
// suite reads the same with the visual editor mounted and without it. A case
// that needs the page's side of the visual editor sets the flag.
const seam = vi.hoisted(() => ({ visual: false, canvas: null as unknown }));
vi.mock('#lib/canvas/flow.ts', async () => {
	const { default: FlowOutline } = await import('#lib/canvas/FlowOutline.svelte');
	return {
		get FlowCanvas() {
			return seam.canvas ?? FlowOutline;
		},
		get hasFlowCanvas() {
			return seam.visual;
		},
	};
});

// jsdom lays nothing out, so a case says how wide the editor is, and a panel
// docked in a row takes its width from the element beside it. Svelte keeps one
// observer for the life of the file, so this one is in place before the first
// render.
const PANEL_WIDTH = (DOCK_MIN - 480) / 2;
let layoutWidth = 0;
let layoutHeight = 0;
const watching = new Set<() => void>();
vi.stubGlobal(
	'ResizeObserver',
	class {
		#targets = new Set<Element>();
		#tell = () => this.report([...this.#targets].map((target) => ({ target, contentRect: { width: 0 } })));
		constructor(private report: (entries: unknown[]) => void) {}
		observe(target: Element) {
			this.#targets.add(target);
			watching.add(this.#tell);
		}
		unobserve(target: Element) {
			this.#targets.delete(target);
		}
		disconnect() {
			watching.delete(this.#tell);
		}
	}
);
Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
	configurable: true,
	get(this: HTMLElement) {
		const docked = [...(this.parentElement?.children ?? [])].filter((beside) => beside !== this && beside.classList.contains('xl:static'));
		return layoutWidth - docked.length * PANEL_WIDTH;
	},
});
Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => layoutHeight });
async function layOut(width: number) {
	layoutWidth = width;
	for (const tell of watching) tell();
	await tick();
}
beforeEach(() => {
	layoutWidth = 0;
	layoutHeight = 0;
	moves.length = 0;
});

afterEach(cleanup);

const licensed: Entitlements = { plan: 'example', state: 'active', features: ['flow'], tenant_quota: 1 };

/** The debounced validate posts through fetch. The answer is recorded, never sent. */
function validFetch() {
	return vi.fn(async () =>
		new Response(JSON.stringify({ ok: true, errors: [] }), { status: 200, headers: { 'content-type': 'application/json' } })
	);
}
/** The validate answers clean. A test run is refused with the given 422 body. */
function refusingTestFetch(body: unknown) {
	return vi.fn(async (url: string) => {
		const refused = String(url).endsWith('/test');
		return new Response(JSON.stringify(refused ? body : { ok: true, errors: [] }), {
			status: refused ? 422 : 200,
			headers: { 'content-type': 'application/json' },
		});
	});
}
let fetchMock: ReturnType<typeof validFetch> | ReturnType<typeof refusingTestFetch> = validFetch();
beforeEach(() => {
	state.page.url = new URL('http://localhost/admin/flows/f1');
	kit.confirm.mockReset();
	kit.confirm.mockResolvedValue(false);
	fetchMock = validFetch();
	vi.stubGlobal('fetch', fetchMock);
	localStorage.clear();
});

/** The layout's half of the focus channel, so the page's ask can be read. */
function shellContext(): { shell: Shell; context: Map<symbol, Shell> } {
	const shell: Shell = { focus: false };
	return { shell, context: new Map([[SHELL_KEY, shell]]) };
}

function setup(form: unknown = null, overrides: Record<string, unknown> = {}, context?: Map<symbol, unknown>) {
	return render(EditorPage, {
		context,
		props: {
			data: {
				locked: false,
				flow: fixtureFlow,
				catalog: fixtureCatalog,
				catalogGate: { state: 'ok' },
				datasources: [{ id: 'd1', name: 'warehouse', kind: 'postgres' }],
				variables: ['region'],
				schemas: [],
				runs: { ok: true, value: { rows: [fixtureRun], limit: 20, offset: 0, total: 1, hasMore: false } },
				versions: { ok: true, value: [] },
				templates: { ok: true, value: fixtureTemplates },
				entitlements: licensed,
				user: { roles: ['admin'] },
				...overrides,
			},
			form,
		} as never,
	});
}

const definitionField = (container: HTMLElement) =>
	JSON.parse((container.querySelector('#flow-save input[name="definition"]') as HTMLInputElement).value);

type Query = (role: string, options: { name: string | RegExp }) => HTMLElement;

/** Opens the toolbar's overflow menu and picks one of its items. */
async function pickOverflow(getByRole: Query, label: string) {
	await fireEvent.click(getByRole('button', { name: 'More actions' }));
	await fireEvent.click(getByRole('menuitem', { name: label }));
}

describe('flow editor page', () => {
	it('renders the palette grouped by category from the catalog, without the triggers', () => {
		const { getByTestId } = setup();
		const palette = getByTestId('node-palette');
		const groups = [...palette.querySelectorAll<HTMLElement>('[data-category]')].map((s) => s.dataset.category);
		expect(groups).toEqual(['data', 'transform', 'control', 'output', 'email']);
		expect(palette.querySelector('[data-node-type="content.query"]')).toBeTruthy();
		expect(palette.querySelector('[data-node-type="trigger.http"]')).toBeNull();
		expect(palette.querySelector('[data-node-type="note"]')).toBeTruthy();
	});

	it('filters the palette by the search text', async () => {
		const { getByTestId, getByLabelText } = setup();
		await fireEvent.input(getByLabelText('Filter node types'), { target: { value: 'join' } });
		const palette = getByTestId('node-palette');
		expect(palette.querySelectorAll('[data-node-type]')).toHaveLength(1);
		expect(palette.querySelector('[data-node-type="data.join"]')).toBeTruthy();
	});

	it('draws the fixture flow and shows the flow settings while nothing is selected', () => {
		const { getByTestId, container } = setup();
		expect(getByTestId('flow-outline').querySelectorAll('[data-node-id]')).toHaveLength(4);
		const inspector = getByTestId('flow-inspector');
		expect(inspector.textContent).toContain('Trigger type');
		expect(inspector.textContent).toContain('Run timeout');
		expect(inspector.textContent).toContain('vars.region');
		expect(container.querySelector('#flow-save input[name="name"]')).toBeTruthy();
	});

	it('renders a flow with a response node although its spec lists no outputs', () => {
		const { getByTestId } = setup(null, { flow: { ...fixtureFlow, draft: respondingFlow } });
		const canvas = getByTestId('flow-outline');
		expect(canvas.querySelectorAll('[data-node-id]')).toHaveLength(5);
		expect(canvas.querySelector('[data-node-id="respond"]')).toBeTruthy();
	});

	it('renders the selected node\'s form from its schema and writes edits into the definition', async () => {
		const { getByTestId, container } = setup();
		const header = getByTestId('flow-outline').querySelector('[data-node-id="join"] button') as HTMLElement;
		await fireEvent.click(header);

		const inspector = getByTestId('flow-inspector');
		expect(inspector.textContent).toContain('data.join');
		const leftKey = inspector.querySelector('#node-join-left_key') as HTMLInputElement;
		expect(leftKey.value).toBe('id');
		expect(inspector.querySelector('#node-join-how')).toBeTruthy();

		await fireEvent.input(leftKey, { target: { value: 'order_number' } });
		const name = inspector.querySelector('#node-name') as HTMLInputElement;
		await fireEvent.input(name, { target: { value: 'Join orders' } });

		const def = definitionField(container);
		const join = def.nodes.find((n: { id: string }) => n.id === 'join');
		expect(join.config.left_key).toBe('order_number');
		expect(join.name).toBe('Join orders');
		expect(container.textContent).toContain('Unsaved changes');
	});

	it('reseeds the canvas from the draft a rollback answered with', () => {
		const draft = { ...fixtureFlow.draft!, name: 'Rolled back', nodes: fixtureFlow.draft!.nodes.slice(0, 1), edges: [] };
		const { container, getByTestId } = setup({
			reloaded: { draft, status: 'draft', version: 1, updated_at: '2026-09-02T00:00:00Z', name: 'Rolled back', slug: 'x' },
		});
		expect(definitionField(container).name).toBe('Rolled back');
		expect(getByTestId('flow-outline').querySelectorAll('[data-node-id]')).toHaveLength(2);
		expect(container.textContent).toContain('v1');
		expect(container.textContent).not.toContain('Unsaved changes');
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('posts an import to its own route with the flow slug', async () => {
		const { container, getByRole } = setup();
		await pickOverflow(getByRole, 'Import');
		const form = container.querySelector('[role="dialog"] form') as HTMLFormElement;
		expect(form.getAttribute('action')).toBe('?/import');
		expect((form.querySelector('[name="slug"]') as HTMLInputElement).value).toBe(fixtureFlow.slug);
	});

	// The import drawer and the rest of the editor share one form result.
	it('keeps a failed save out of the import drawer opened after it', async () => {
		const { container, getByRole } = setup({ error: 'Enter a name for the flow.' });
		expect(container.textContent).toContain('Enter a name for the flow.');
		await pickOverflow(getByRole, 'Import');
		const form = container.querySelector('#flow-import-form') as HTMLFormElement;
		expect(form.textContent).not.toContain('Enter a name for the flow.');
	});

	it('shows a failed import inside the import drawer and not above the canvas', async () => {
		const { container, getByRole, rerender } = setup();
		await pickOverflow(getByRole, 'Import');
		await rerender({ form: { action: 'import', error: 'Paste a definition or choose a file.' } } as never);
		const form = container.querySelector('#flow-import-form') as HTMLFormElement;
		expect(form.textContent).toContain('Paste a definition or choose a file.');
		expect(document.body.textContent?.split('Paste a definition or choose a file.').length).toBe(2);
	});

	// The notice above the canvas leaves an import's refusal to the drawer, so
	// the way to enable it is drawn there.
	it('names the way to enable a refused import inside the import drawer', async () => {
		const { container, getByRole, rerender } = setup();
		await pickOverflow(getByRole, 'Import');
		await rerender({
			form: { action: 'import', error: '7 of 7 flows are in use, the most this instance keeps.', refusal: { nodeIds: [], limit: 7, current: 7 } },
		} as never);
		const form = container.querySelector('#flow-import-form') as HTMLFormElement;
		expect(form.textContent).toContain('7 of 7 flows are in use');
		expect(form.querySelector('a[href="/admin/settings/license"]')?.textContent).toContain('Turn it on');
	});

	it('offers no license page link from the import drawer where the page does not open', async () => {
		const refused = { action: 'import', error: '7 of 7 flows are in use, the most this instance keeps.', refusal: { nodeIds: [], limit: 7, current: 7 } };
		for (const [linked, roles] of [['none', ['admin']], ['served', ['editor']]] as const) {
			module.linked = linked;
			try {
				const { container, getByRole, rerender } = setup(null, { user: { roles } });
				await pickOverflow(getByRole, 'Import');
				await rerender({ form: refused } as never);
				const form = container.querySelector('#flow-import-form') as HTMLFormElement;
				expect(form.textContent).toContain('7 of 7 flows are in use');
				expect(form.querySelector('a[href="/admin/settings/license"]')).toBeNull();
			} finally {
				module.linked = 'served';
				cleanup();
			}
		}
	});

	it('validates the draft 500 ms after a change through the flow endpoint', async () => {
		vi.useFakeTimers();
		try {
			const { container } = setup();
			const name = container.querySelector('#flow-name') as HTMLInputElement;
			await fireEvent.input(name, { target: { value: 'Renamed' } });
			expect(fetchMock).not.toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(600);
			expect(fetchMock).toHaveBeenCalledTimes(1);
			const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
			expect(url).toBe('/api/admin/flows/f1/validate');
			expect(init.method).toBe('POST');
			expect(JSON.parse(String(init.body)).name).toBe('Renamed');
		} finally {
			vi.useRealTimers();
		}
	});

	it('counts a masked value the validation refused as a problem on the canvas', async () => {
		vi.useFakeTimers();
		try {
			const body = { error: 'A field holds a masked value. Enter the value in full and save again.', code: 'masked_value', field: 'nodes.0.config.schema' };
			vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 422, headers: { 'content-type': 'application/json' } })));
			const { container, getByRole } = setup();
			await fireEvent.input(container.querySelector('#flow-name') as HTMLInputElement, { target: { value: 'Renamed' } });
			await vi.advanceTimersByTimeAsync(600);
			expect(getByRole('button', { name: '1 problem' })).toBeTruthy();
		} finally {
			vi.useRealTimers();
		}
	});

	it('shows a run\'s steps in the Test tab with the failed step open', () => {
		const { getByTestId } = setup({ run: fixtureRun });
		const viewer = getByTestId('run-viewer');
		const steps = viewer.querySelectorAll('li');
		expect(steps).toHaveLength(3);
		expect(steps[2].textContent).toContain('join');
		expect(steps[2].textContent).toContain('Failed');
		expect(viewer.textContent).toContain('right_key missing on 3 rows');
		expect(viewer.querySelector('[aria-pressed="true"]')?.textContent).toContain('join');
		expect([...viewer.querySelectorAll('h3')].map((h) => h.textContent?.trim())).toEqual(['Input', 'Output']);
		// The failing step's status is painted on its canvas node.
		expect(getByTestId('flow-outline').querySelector('[data-node-id="join"]')?.textContent).toContain('failed');
	});

	it('opens with the drawer closed, and opens and collapses it from a kit button', async () => {
		const { getByLabelText, queryByTestId } = setup();
		expect(queryByTestId('editor-drawer-body')).toBeNull();
		const toggle = getByLabelText('Expand drawer');
		// Every kit control carries the kit's touch class, and the raw-button rule
		// refuses a hand-styled copy of a kit button.
		expect(toggle.className).toContain('coarse:min-h-control');
		await fireEvent.click(toggle);
		expect(queryByTestId('editor-drawer-body')).not.toBeNull();
		await fireEvent.click(getByLabelText('Collapse drawer'));
		expect(queryByTestId('editor-drawer-body')).toBeNull();
	});

	it('opens the drawer on the runs tab when the address names a page of runs', () => {
		state.page.url = new URL('http://localhost/admin/flows/f1?offset=20');
		try {
			const { queryByTestId } = setup();
			expect(queryByTestId('editor-drawer-body')).not.toBeNull();
		} finally {
			state.page.url = new URL('http://localhost/admin/flows/f1');
		}
	});

	it('says on a narrow screen that the editor works best on a wider one, and keeps the canvas', () => {
		const { getByTestId } = setup();
		const notice = getByTestId('flow-narrow-notice');
		expect(notice.textContent?.trim()).toBe('The flow editor works best on a wider screen.');
		expect(notice.className).toContain('md:hidden');
		expect(getByTestId('flow-outline')).toBeTruthy();
	});

	it('collapses a palette category and reopens it for a search', async () => {
		const { getByTestId, getByRole, getByLabelText } = setup();
		const palette = getByTestId('node-palette');
		await fireEvent.click(getByRole('button', { name: /^Data/ }));
		expect(getByRole('button', { name: /^Data/ }).getAttribute('aria-expanded')).toBe('false');
		await fireEvent.input(getByLabelText('Filter node types'), { target: { value: 'query' } });
		expect(getByRole('button', { name: /^Data/ }).getAttribute('aria-expanded')).toBe('true');
		expect(palette.querySelector('[data-node-type="content.query"]')).toBeTruthy();
	});

	it('keeps the keyboard hints behind the overflow menu', async () => {
		const { queryByTestId, getByRole } = setup();
		expect(queryByTestId('keyboard-hints')).toBeNull();
		await pickOverflow(getByRole, 'Shortcuts');
		expect(queryByTestId('keyboard-hints')?.textContent).toContain('remove the selection');
	});

	it('opens and closes the keyboard hints on their row under the toolbar', async () => {
		const { queryByTestId, getByRole } = setup();
		const watch = watchTransitions();
		try {
			await pickOverflow(getByRole, 'Shortcuts');
			const row = queryByTestId('keyboard-hints')!.parentElement!.parentElement!;
			expect(row.classList).toContain('grid');
			expect(watch.entered).toContain(row);
			await pickOverflow(getByRole, 'Shortcuts');
			expect(watch.left).toContain(row);
		} finally {
			watch.stop();
		}
	});

	it('keeps the toolbar to the way back, the shortcuts, a menu, the name, the status, undo, focus, delete and three actions', () => {
		const { getByRole, queryByRole, getByTestId } = setup();
		const toolbar = getByRole('toolbar', { name: 'Flow editor' });
		const names = [...toolbar.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent?.trim());
		expect(names).toEqual(['More actions', 'Node palette', 'Inspector', 'Undo', 'Redo', 'Focus mode', 'Delete flow', 'Test', 'Save', 'Publish']);
		// The layout, file and guide actions sit behind the one menu.
		expect(queryByRole('button', { name: 'Auto layout' })).toBeNull();
		expect(queryByRole('button', { name: 'Export' })).toBeNull();
		expect(getByTestId('flow-status').textContent).toContain('Draft');
		expect(toolbar.textContent).not.toContain('unpublished');
		expect(toolbar.textContent).not.toContain('valid');
	});

	it('lists the file and help actions in the overflow menu, and no layout action for the list editor', async () => {
		const { getByRole, getAllByRole } = setup();
		await fireEvent.click(getByRole('button', { name: 'More actions' }));
		// The lifecycle is in the toolbar.
		expect(getAllByRole('menuitem').map((m) => m.textContent?.trim())).toEqual([
			'Use a template',
			'Import',
			'Export',
			'Shortcuts',
			'Guide',
		]);
	});

	it('draws no datasource or variable shortcut for a role those routes refuse', () => {
		const { queryByTestId } = setup(null, { user: { roles: ['editor'] } });
		expect(queryByTestId('flow-datasources')).toBeNull();
		expect(queryByTestId('flow-variables')).toBeNull();
	});

	it('links the datasources and variables from the toolbar, carrying the way back to this flow', () => {
		const { getByTestId } = setup();
		expect(getByTestId('flow-datasources').getAttribute('href')).toBe('/admin/flows/datasources?flow=f1');
		expect(getByTestId('flow-datasources').getAttribute('aria-label')).toBe('Datasources');
		expect(getByTestId('flow-variables').getAttribute('href')).toBe('/admin/flows/variables?flow=f1');
	});

	it('deletes the flow from an icon in the danger tone, behind a confirmation', async () => {
		// A text button at the foot of the inspector would read as part of the
		// versions list above it.
		const { getByRole, queryByTestId } = setup();
		expect(queryByTestId('flow-inspector')?.textContent ?? '').not.toContain('Delete flow');
		const remove = getByRole('button', { name: 'Delete flow' });
		expect(remove.className).toContain('text-danger');
		const form = document.querySelector('form[action="?/delete"]') as HTMLFormElement;
		const submit = vi.spyOn(form, 'requestSubmit').mockImplementation(() => {});

		kit.confirm.mockResolvedValueOnce(false);
		await fireEvent.click(remove);
		await tick();
		// The title names the flow. The body says what the delete takes with it.
		expect(kit.confirm).toHaveBeenCalledWith(`Delete flow ${fixtureFlow.name}?`, expect.stringContaining('run history'), { confirmLabel: 'Delete' });
		expect(submit).not.toHaveBeenCalled();

		kit.confirm.mockResolvedValueOnce(true);
		await fireEvent.click(remove);
		await tick();
		expect(submit).toHaveBeenCalled();
	});

	it('names the save state beside the status, as the schema builder does', async () => {
		const { container, getByTestId } = setup();
		const status = getByTestId('flow-status');
		const text = () => status.textContent?.replace(/\s+/g, ' ').trim();
		expect(text()).toBe('orders_with_shipments Draft Saved');
		const name = container.querySelector('#flow-name') as HTMLInputElement;
		await fireEvent.input(name, { target: { value: 'Renamed' } });
		expect(text()).toBe('orders_with_shipments Draft Unsaved changes');
	});

	it('names the published version in the pill and keeps Publish live over unsaved changes', async () => {
		const { container, getByTestId, getByRole } = setup(null, { flow: { ...fixtureFlow, status: 'active', version: 2 } });
		expect(getByTestId('flow-status').textContent).toContain('Published v2');
		await fireEvent.input(container.querySelector('#flow-name') as HTMLInputElement, { target: { value: 'Renamed' } });
		expect(getByTestId('flow-status').textContent).toContain('Unsaved changes');
		expect((getByRole('button', { name: 'Publish' }) as HTMLButtonElement).disabled).toBe(false);
		expect(getByRole('button', { name: 'Disable flow' }).className).toContain('text-danger');
		expect(container.querySelector('form#flow-disable')?.getAttribute('action')).toBe('?/disable');
	});

	// A published flow with unsaved changes and problems carries the widest
	// toolbar. Its words need a 1,760px row, which the sidebar leaves at no
	// common window, so they follow the row's width and not the window's.
	const WIDE = '@min-[1760px]/flowbar:inline';
	const word = (el: Element, text: string) =>
		[...el.querySelectorAll('span')].find((s) => s.textContent?.trim() === text && s.children.length === 0);

	it('shows the toolbar words only on a row wide enough for all of them, named for a screen reader without them', () => {
		const { container, getByRole, getByTestId } = setup(null, { flow: { ...fixtureFlow, status: 'active', version: 2 } });
		const bar = container.querySelector('[role="toolbar"]') as HTMLElement;
		expect(bar.closest('.\\@container\\/flowbar')).toBeTruthy();
		for (const name of ['Run', 'Test', 'Datasources', 'Variables']) {
			const control = getByRole(name === 'Run' || name === 'Test' ? 'button' : 'link', { name });
			expect(control.getAttribute('aria-label')).toBe(name);
			expect(word(control, name)?.classList).toContain('hidden');
			expect(word(control, name)?.classList).toContain(WIDE);
		}
		const back = getByTestId('page-back');
		expect(back.getAttribute('aria-label')).toBe('Flows');
		expect(word(back, 'Flows')?.classList).toContain(WIDE);
		expect(bar.querySelector('[class*="2xl:"]')).toBeNull();
		expect((container.querySelector('#flow-name') as HTMLElement).closest('.w-32')).toBeTruthy();
	});

	it('keeps the problem count to its number on a narrow row, with the whole count as its name', () => {
		const { getByRole } = setup({ errors: [{ path: '/settings/timeout', message: 'not a duration' }, { path: '/trigger', message: 'required' }] });
		const count = getByRole('button', { name: '2 problems' });
		expect(word(count, 'problems')?.classList).toContain(WIDE);
		expect(count.textContent?.replace(/\s+/g, ' ').trim()).toBe('2 problems');
	});

	it('shows the problem count only while the draft is invalid, and opens the problems list from it', async () => {
		const { getByRole, queryByRole, getByTestId, queryByTestId, container } = setup({
			errors: [
				{ node_id: 'join', path: '/config/left_key', message: 'required' },
				{ path: '/settings/timeout', message: 'not a duration' },
			],
		});
		expect(queryByTestId('flow-problems')).toBeNull();
		expect(container.querySelector('[data-node-id="join"]')?.className).toContain('border-danger');
		await fireEvent.click(getByRole('button', { name: '2 problems' }));
		const list = getByTestId('flow-problems');
		// Where, in the words the canvas uses, and what, as one sentence.
		expect(list.textContent).toContain('Join');
		expect(list.textContent).toContain('Left key is required.');
		expect(list.textContent).toContain('Flow settings');
		expect(list.textContent).toContain('Timeout: not a duration.');
		expect((getByRole('button', { name: 'Publish' }) as HTMLButtonElement).disabled).toBe(true);
		// A problem selects what it names, so the inspector shows the field.
		await fireEvent.click(getByRole('button', { name: /Left key is required/ }));
		expect(getByTestId('flow-inspector').textContent).toContain('data.join');
		expect(container.querySelector('[data-node-id="join"]')?.className).toContain('border-brand');
		expect(queryByTestId('flow-problems')).toBeNull();
		expect(queryByRole('button', { name: /problem/ })).toBeTruthy();
	});

	it('prints a run failure once, on the failing step', () => {
		const { getByTestId } = setup({ run: fixtureRun });
		const viewer = getByTestId('run-viewer');
		const message = (fixtureRun.steps ?? []).find((s) => s.status === 'failed')?.error ?? '';
		expect(message).not.toBe('');
		expect(viewer.textContent?.split(message)).toHaveLength(2);
		expect(getByTestId('run-failure').textContent).toContain('Run failed at Join (join).');
		expect(getByTestId('run-failure').textContent).not.toContain(message);
	});

	it('hides the side panels below the xl breakpoint until the toolbar opens one', async () => {
		const { getByRole, getByLabelText } = setup();
		const palette = getByLabelText('Palette', { selector: 'aside' });
		const inspector = getByLabelText('Inspector', { selector: 'aside' });
		expect(palette.className).toContain('invisible');
		expect(palette.className).toContain('xl:visible');
		await fireEvent.click(getByRole('button', { name: 'Node palette' }));
		expect(palette.className).not.toContain('invisible');
		await fireEvent.click(getByRole('button', { name: 'Inspector' }));
		expect(inspector.className).not.toContain('invisible');
		expect(palette.className).toContain('invisible');
	});

	describe('an empty canvas offers three equal starts, none required', () => {
		const blank = { ...fixtureFlow, draft: { ...fixtureFlow.draft!, nodes: [], edges: [], notes: [] } };

		it('names the palette, a template and an import, as three secondary buttons', () => {
			const { getByTestId } = setup(null, { flow: blank });
			expect(getByTestId('outline-empty').textContent).toContain('No nodes yet');
			const offers = [...getByTestId('empty-offers').querySelectorAll('button')];
			expect(offers.map((b) => b.textContent?.trim())).toEqual(['Start from the palette', 'Use a template', 'Import YAML or JSON']);
			expect(new Set(offers.map((b) => b.className)).size).toBe(1);
		});

		it('opens the palette from the first offer and puts the cursor in its filter', async () => {
			const { getByRole, getByLabelText } = setup(null, { flow: blank });
			await fireEvent.click(getByRole('button', { name: 'Collapse Palette' }));
			const palette = getByLabelText('Palette', { selector: 'aside' });
			expect(palette.getAttribute('data-open')).toBe('false');
			await fireEvent.click(getByRole('button', { name: 'Start from the palette' }));
			expect(palette.getAttribute('data-open')).toBe('true');
			expect(palette.className).not.toContain('hidden');
			expect(document.activeElement?.id).toBe('palette-search');
		});

		it('opens a gallery from the second offer and applies a template in place', async () => {
			const { getByTestId, getByRole, getByText, container, queryByTestId } = setup(null, { flow: blank });
			expect(queryByTestId('template-gallery')).toBeNull();
			await fireEvent.click(getByRole('button', { name: 'Use a template' }));
			const gallery = getByTestId('template-gallery');
			// Each card offers one Use button rather than being a button itself, so a
			// saved template's delete can sit on the same card.
			const uses = [...gallery.querySelectorAll('button')].filter((b) => b.textContent?.trim() === 'Use');
			expect(uses).toHaveLength(fixtureTemplates.length);
			for (const t of fixtureTemplates) expect(gallery.textContent).toContain(t.description);
			const card = getByText('Nightly sheet export').closest('[data-testid="template-gallery"] > *') as HTMLElement;
			await fireEvent.click([...card.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Use') as HTMLElement);
			const def = definitionField(container);
			expect(def.nodes).toHaveLength(3);
			// The flow keeps its own identity. Only the graph comes from the template.
			expect(def.name).toBe(fixtureFlow.name);
			expect(def.slug).toBe(fixtureFlow.slug);
			expect(queryByTestId('template-gallery')).toBeNull();
			expect(queryByTestId('outline-empty')).toBeNull();
		});

		it('says so when the engine offered no templates, and leaves the other two doors open', async () => {
			const { getByRole, container } = setup(null, { flow: blank, templates: { ok: true, value: [] } });
			await fireEvent.click(getByRole('button', { name: 'Use a template' }));
			const dialog = container.ownerDocument.querySelector('[role="dialog"]') as HTMLElement;
			expect(dialog.textContent).toContain('No templates');
		});

		it('opens the import from the third offer, on this flow\'s slug', async () => {
			const { getByRole, container } = setup(null, { flow: blank });
			await fireEvent.click(getByRole('button', { name: 'Import YAML or JSON' }));
			const form = container.querySelector('form[action="?/import"]') as HTMLFormElement;
			expect(form).toBeTruthy();
			expect(new FormData(form).get('slug')).toBe(fixtureFlow.slug);
		});
	});

	describe('deleting the flow', () => {
		it('posts with the page query, so the delete returns to the list the flow was opened from', () => {
			state.page.url = new URL('http://localhost/admin/flows/f1?status=active&q=sync');
			const { container } = setup();
			expect(container.querySelector('form[action$="/delete"]')?.getAttribute('action')).toBe('?status=active&q=sync&/delete');
		});
	});

	describe('one header row', () => {
		it('renders no title row: the way back and the name share the toolbar, and the h1 is for assistive technology', () => {
			const { getByRole, getByTestId, container } = setup();
			const toolbar = getByRole('toolbar', { name: 'Flow editor' });
			const back = toolbar.querySelector('[data-testid="page-back"]') as HTMLAnchorElement;
			expect(back.getAttribute('href')).toBe('/admin/flows');
			expect(back.textContent?.trim()).toBe('Flows');
			expect(toolbar.querySelector('#flow-name')).toBeTruthy();
			expect(container.querySelectorAll('h1')).toHaveLength(1);
			expect(getByTestId('page-title').className).toContain('sr-only');
			expect(container.querySelector('header')).toBeNull();
		});
	});

	describe('focus mode', () => {
		it('asks the shell for the frame from the toolbar toggle, remembers it, and withdraws the ask on leaving', async () => {
			const { shell, context } = shellContext();
			const { getByTestId, unmount } = setup(null, {}, context);
			expect(shell.focus).toBe(false);
			const toggle = getByTestId('focus-toggle');
			expect(toggle.getAttribute('aria-pressed')).toBe('false');
			await fireEvent.click(toggle);
			expect(shell.focus).toBe(true);
			expect(toggle.getAttribute('aria-pressed')).toBe('true');
			expect(toggle.getAttribute('aria-label')).toBe('Exit focus mode');
			expect(localStorage.getItem(FOCUS_KEY)).toBe('1');
			// The way back never leaves the toolbar.
			expect(getByTestId('page-back')).toBeTruthy();
			unmount();
			expect(shell.focus).toBe(false);
		});

		it('opens in focus mode when the viewer left it on', async () => {
			localStorage.setItem(FOCUS_KEY, '1');
			const { shell, context } = shellContext();
			const { getByTestId } = setup(null, {}, context);
			await tick();
			expect(shell.focus).toBe(true);
			expect(getByTestId('focus-toggle').getAttribute('aria-pressed')).toBe('true');
		});

		// The window's width answers each min-width and max-width the editor asks about.
		const windowOf = (px: number) => (query: string) => {
			const min = /min-width:\s*([\d.]+)px/.exec(query);
			const max = /max-width:\s*([\d.]+)px/.exec(query);
			const matches = (!min || px >= Number(min[1])) && (!max || px <= Number(max[1]));
			return { matches, media: query, addEventListener() {}, removeEventListener() {} };
		};

		it.each([1280, 1920])('opens in focus mode at %i pixels for a viewer who never chose, and remembers nothing', async (px) => {
			vi.stubGlobal('matchMedia', windowOf(px));
			try {
				const { shell, context } = shellContext();
				setup(null, {}, context);
				await tick();
				expect(shell.focus).toBe(true);
				expect(localStorage.getItem(FOCUS_KEY)).toBeNull();
			} finally {
				vi.unstubAllGlobals();
			}
		});

		it('leaves focus mode off on a phone, where the header holds the way into the drawer', async () => {
			vi.stubGlobal('matchMedia', windowOf(390));
			try {
				const { shell, context } = shellContext();
				const { getByTestId } = setup(null, {}, context);
				await tick();
				expect(shell.focus).toBe(false);
				expect(getByTestId('focus-toggle').getAttribute('aria-pressed')).toBe('false');
			} finally {
				vi.unstubAllGlobals();
			}
		});

		it('keeps a viewer who turned focus mode off out of it', async () => {
			localStorage.setItem(FOCUS_KEY, '0');
			vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }));
			try {
				const { shell, context } = shellContext();
				setup(null, {}, context);
				await tick();
				expect(shell.focus).toBe(false);
			} finally {
				vi.unstubAllGlobals();
			}
		});

		it('toggles from Ctrl+Shift+F and lists the shortcut', async () => {
			const { shell, context } = shellContext();
			const { getByRole, queryByTestId } = setup(null, {}, context);
			await fireEvent.keyDown(window, { key: 'F', ctrlKey: true, shiftKey: true });
			expect(shell.focus).toBe(true);
			await fireEvent.keyDown(window, { key: 'f', ctrlKey: true, shiftKey: true });
			expect(shell.focus).toBe(false);
			await pickOverflow(getByRole, 'Shortcuts');
			expect(queryByTestId('keyboard-hints')?.textContent).toContain('focus mode');
		});

		it('names the key for Go to while focus mode holds its button away', async () => {
			const { context } = shellContext();
			const { getByRole, getByTestId, queryByTestId, queryByText } = setup(null, {}, context);
			const toggle = getByTestId('focus-toggle');
			await fireEvent.focusIn(toggle);
			expect(queryByText('Focus mode (Ctrl+Shift+F)')).toBeTruthy();
			expect(queryByText(/Ctrl\+K/)).toBeNull();

			await fireEvent.click(toggle);
			expect(queryByText('Exit focus mode (Ctrl+Shift+F). Go to a page with Ctrl+K, or Cmd+K on a Mac.')).toBeTruthy();

			// A hint is drawn and not read out, so the list says it in text too.
			await pickOverflow(getByRole, 'Shortcuts');
			expect(queryByTestId('keyboard-hints')?.textContent).toMatch(/Ctrl\s*K\s*go to a page, or\s*Cmd\s*K\s*on a Mac/);
		});

		it('renders without the layout, where nothing listens', async () => {
			const { getByTestId } = setup();
			await fireEvent.click(getByTestId('focus-toggle'));
			expect(getByTestId('focus-toggle').getAttribute('aria-pressed')).toBe('true');
		});
	});

	describe('the side panels collapse to strips', () => {
		it('collapses each to a strip that names it, and the strip brings it back', async () => {
			const { getByRole, getByTestId, getByLabelText } = setup();
			await fireEvent.click(getByRole('button', { name: 'Collapse Palette' }));
			await fireEvent.click(getByRole('button', { name: 'Collapse Inspector' }));
			expect(getByLabelText('Palette', { selector: 'aside' }).getAttribute('data-open')).toBe('false');
			expect(getByLabelText('Inspector', { selector: 'aside' }).getAttribute('data-open')).toBe('false');
			expect(getByTestId('panel-palette-strip').textContent).toContain('Palette');
			expect(getByTestId('panel-inspector-strip').textContent).toContain('Inspector');
			await fireEvent.click(getByRole('button', { name: 'Expand Inspector' }));
			expect(getByLabelText('Inspector', { selector: 'aside' }).getAttribute('data-open')).toBe('true');
		});
	});

	it('shows the node icon, type and a guide link in the inspector header', async () => {
		const { getByTestId, getByRole, container } = setup();
		const header = container.querySelector('[data-node-id="join"] button') as HTMLElement;
		await fireEvent.click(header);
		const head = getByTestId('inspector-header');
		expect(head.textContent).toContain('Join');
		expect(head.textContent).toContain('data.join');
		expect(head.querySelector('svg')).toBeTruthy();
		await fireEvent.click(getByRole('button', { name: 'Open the guide' }));
		expect(getByRole('tab', { name: 'Guide' }).getAttribute('aria-selected')).toBe('true');
	});

	it('renders the run output as a tree with a copy per step and a Run again', () => {
		const { getByTestId, getByRole } = setup({ run: fixtureRun });
		const viewer = getByTestId('run-viewer');
		expect(viewer.querySelector('[data-testid="json-tree"]')).toBeTruthy();
		expect(getByRole('button', { name: 'Copy step' })).toBeTruthy();
		expect(getByRole('button', { name: 'Run again' })).toBeTruthy();
	});

	it('passes the schemas to the inspector so the schema key is a picker', async () => {
		const { getByRole, container } = setup(null, {
			schemas: [{ name: 'orders', display_name: 'Orders', fields: ['total'] }],
		});
		const header = container.querySelector('[data-node-id="orders"] button') as HTMLElement;
		await fireEvent.click(header);
		expect(getByRole('combobox', { name: /content type/i })).toBeTruthy();
	});

	it('lists recent runs in the Runs tab', async () => {
		const { getByRole, container } = setup();
		await fireEvent.click(getByRole('tab', { name: /Runs/ }));
		const rows = container.querySelectorAll('[data-testid="editor-drawer"] tbody tr');
		expect(rows).toHaveLength(1);
		// The status and the kind in words, as the run viewer shows them.
		expect(rows[0].textContent).toContain('Failed');
		expect(rows[0].textContent).toContain('Test');
		expect(rows[0].textContent).not.toMatch(/\btest\b/);
		expect(rows[0].querySelector('form[action="?/run"] input[name="run_id"]')?.getAttribute('value')).toBe('r1');
	});

	// The tab is a table of runs, named for what it lists.
	it('names the runs table for its runs and pages past the first twenty', async () => {
		const runs = { ok: true, value: { rows: [fixtureRun], limit: 20, offset: 20, total: 41, hasMore: true } };
		const { getByRole, container } = setup(null, { runs });
		await fireEvent.click(getByRole('tab', { name: /Runs/ }));
		const drawer = container.querySelector('[data-testid="editor-drawer"]') as HTMLElement;
		expect(getByRole('region', { name: 'Runs' })).toBeTruthy();
		const next = [...drawer.querySelectorAll('a')].map((a) => a.getAttribute('href'));
		expect(next).toContain('/admin/flows/f1?limit=20&offset=40');
		expect(getByRole('tab', { name: /Runs/ }).textContent).toContain('41');
	});

	it('says the runs could not be read rather than that none were recorded', async () => {
		const { getByRole, container } = setup(null, { runs: { ok: false, gate: { state: 'unavailable' } } });
		await fireEvent.click(getByRole('tab', { name: /Runs/ }));
		const drawer = container.querySelector('[data-testid="editor-drawer"]') as HTMLElement;
		expect(drawer.textContent).toContain('the runs did not load');
		expect(drawer.textContent).not.toContain('No runs yet.');
	});

	it('says the node types could not be read rather than that none matches', () => {
		const { getByTestId } = setup(null, { catalog: [], catalogGate: { state: 'error', message: 'Could not load node types.' } });
		expect(getByTestId('flow-catalog-unread').textContent).toContain('Could not load node types');
		expect(getByTestId('node-palette').textContent).toContain('Could not load node types');
		expect(getByTestId('node-palette').textContent).not.toContain('No node type matches.');
	});

	// The export panel said Loading under its own error, so the reader could
	// not tell the read had ended.
	it('says the export could not be loaded and stops saying it is loading', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) =>
				String(url).includes('/export')
					? new Response('{"error":"down"}', { status: 503, headers: { 'content-type': 'application/json' } })
					: new Response(JSON.stringify({ ok: true, errors: [] }), { status: 200, headers: { 'content-type': 'application/json' } }),
			),
		);
		const { getByRole } = setup();
		await pickOverflow(getByRole, 'Export');
		await vi.waitFor(() => expect(document.body.textContent).toContain('Could not load the export.'));
		expect(document.body.textContent).not.toContain('Loading the export.');
		expect(document.body.querySelector('pre')).toBeNull();
	});

	// A page of runs is this editor at another address, and the draft survives it.
	it('pages the runs with an unsaved draft and asks nothing', async () => {
		const { container } = setup();
		await fireEvent.input(container.querySelector('#flow-name') as HTMLInputElement, { target: { value: 'Renamed' } });
		const cancel = vi.fn();
		nav.guard?.({
			cancel,
			type: 'link',
			to: { url: new URL('http://localhost/admin/flows/f1?limit=20&offset=20'), route: { id: '/(admin)/admin/flows/[id]' }, params: { id: 'f1' } },
		});
		await tick();
		expect(cancel).not.toHaveBeenCalled();
		expect(kit.confirm).not.toHaveBeenCalled();

		nav.guard?.({ cancel, type: 'link', to: { url: new URL('http://localhost/admin/flows'), route: { id: '/(admin)/admin/flows' }, params: {} } });
		await tick();
		expect(cancel).toHaveBeenCalled();
		expect(kit.confirm).toHaveBeenCalledWith(expect.stringContaining('Discard the changes'), expect.anything(), { confirmLabel: 'Discard' });
	});

	it('carries the in-product guide', async () => {
		const { getByRole, container } = setup();
		await fireEvent.click(getByRole('tab', { name: 'Guide' }));
		expect(container.textContent).toContain('nodes.<id>.output');
		expect(container.textContent).toContain('never includes a secret');
	});

	it('renders the not-enabled state when the engine answered 402', () => {
		const { getByTestId } = setup(null, { locked: true, flow: null, catalog: [] });
		expect(getByTestId('not-enabled')).toBeTruthy();
	});

	it('shows a blocked flow as a warn pill, a banner and a Publish it cannot press', () => {
		const { getByTestId, getByRole, queryByTestId } = setup(null, { flow: blockedFlow });
		const pill = getByTestId('flow-status');
		expect(pill.textContent).toContain('Blocked v2');
		expect(pill.querySelector('[class*="rounded-full"]')?.className).toContain('warn');
		expect(pill.parentElement?.querySelector('[role="tooltip"]')?.textContent).toContain(BLOCKED_TEXT);
		expect(getByTestId('flow-blocked').textContent).toContain(BLOCKED_TEXT);
		const publish = getByRole('button', { name: 'Publish' }) as HTMLButtonElement;
		expect(publish.disabled).toBe(true);
		expect(publish.parentElement?.textContent).toContain(BLOCKED_TEXT);
		expect(queryByTestId('flow-problems')).toBeNull();
	});

	it('disables Save with nothing to save and makes it the one primary once there is', async () => {
		const { container, getByRole } = setup();
		const save = () => getByRole('button', { name: 'Save' }) as HTMLButtonElement;
		const publish = () => getByRole('button', { name: 'Publish' }) as HTMLButtonElement;
		expect(save().disabled).toBe(true);
		expect(publish().className).toContain('bg-brand');
		await fireEvent.input(container.querySelector('#flow-name') as HTMLInputElement, { target: { value: 'Renamed' } });
		expect(save().disabled).toBe(false);
		expect(save().className).toContain('bg-brand');
		expect(publish().className).not.toContain('bg-brand');
	});

	it('disables Publish while the saved draft is the live version, and offers it again after an edit', async () => {
		const live = { ...fixtureFlow, status: 'active', version: 2 };
		const { container, getByRole } = setup(null, {
			flow: live,
			versions: { ok: true, value: [{ flow_id: live.id, version: 2, checksum: 'x', created_by: 'a', created_at: live.updated_at }] },
		});
		const publish = () => getByRole('button', { name: 'Publish' }) as HTMLButtonElement;
		expect(publish().disabled).toBe(true);
		expect(publish().parentElement?.textContent).toContain('This draft is already live');
		await fireEvent.input(container.querySelector('#flow-name') as HTMLInputElement, { target: { value: 'Renamed' } });
		expect(publish().disabled).toBe(false);
	});

	it('draws no banner and keeps Publish live for a published flow', () => {
		const { getByRole, queryByTestId } = setup(null, { flow: { ...fixtureFlow, status: 'active', version: 2 } });
		expect(queryByTestId('flow-blocked')).toBeNull();
		expect((getByRole('button', { name: 'Publish' }) as HTMLButtonElement).disabled).toBe(false);
	});

	it('puts the 422 naming a missing plugin on the node it names, and names the plugin in the banner', async () => {
		const { getByRole, getByTestId, container } = setup({ errors: missingTypeErrors }, { flow: blockedFlow });
		expect(container.querySelector('[data-node-id="render"]')?.className).toContain('border-danger');
		await fireEvent.click(getByRole('button', { name: '1 problem' }));
		const list = getByTestId('flow-problems');
		expect(list.textContent).toContain('render');
		expect(list.textContent).toContain('Node type "email.render" is not available');
		expect(list.textContent).toContain('needs the email plugin');
		expect(getByTestId('flow-blocked').textContent).toContain('It needs the email plugin');
		expect(getByTestId('flow-status').parentElement?.querySelector('[role="tooltip"]')?.textContent).toContain('email');
	});

	it('shows a test run the engine refused as blocked as the banner, not as a run failure', async () => {
		fetchMock = refusingTestFetch(blockedRunError);
		vi.stubGlobal('fetch', fetchMock);
		const { getByRole, getByTestId, queryByTestId, queryByText } = setup(null, { flow: { ...fixtureFlow, status: 'active', version: 1 } });
		expect(queryByTestId('flow-blocked')).toBeNull();
		await fireEvent.click(getByRole('button', { name: 'Test' }));
		await vi.waitFor(() => expect(getByTestId('flow-blocked')).toBeTruthy());
		expect(getByTestId('flow-blocked').textContent).toContain(BLOCKED_TEXT);
		expect(queryByText(blockedRunError.error)).toBeNull();
		expect((getByRole('button', { name: 'Publish' }) as HTMLButtonElement).disabled).toBe(true);
	});

	it('puts a test run refused for a missing type on the node, not in the run drawer', async () => {
		fetchMock = refusingTestFetch({ ok: false, errors: missingTypeErrors });
		vi.stubGlobal('fetch', fetchMock);
		const { getByRole, getByTestId, queryByTestId, container } = setup(null, { flow: { ...blockedFlow, status: 'active' } });
		await fireEvent.click(getByRole('button', { name: 'Test' }));
		await vi.waitFor(() => expect(getByTestId('flow-problems')).toBeTruthy());
		expect(getByTestId('flow-problems').textContent).toContain('needs the email plugin');
		expect(container.querySelector('[data-node-id="render"]')?.className).toContain('border-danger');
		expect(queryByTestId('flow-blocked')).toBeNull();
		expect(queryByTestId('run-failure')).toBeNull();
	});

	it('names the nodes this instance does not enable when a test run is refused with 402', async () => {
		const refusal = {
			error: 'payment_required',
			plugin: 'flow',
			feature: 'feature:example_feature',
			upgrade_url: '',
			ok: false,
			errors: [{ node_id: 'orders', path: '/type', message: 'db.query needs example_feature' }],
		};
		fetchMock = vi.fn(async (url: string) => {
			const refused = String(url).endsWith('/test');
			return new Response(JSON.stringify(refused ? refusal : { ok: true, errors: [] }), {
				status: refused ? 402 : 200,
				headers: { 'content-type': 'application/json' },
			});
		});
		vi.stubGlobal('fetch', fetchMock);
		const { getByRole, getByTestId, container, queryByText } = setup(null, { flow: { ...fixtureFlow, status: 'active', version: 1 } });
		await fireEvent.click(getByRole('button', { name: 'Test' }));
		await vi.waitFor(() => expect(getByTestId('flow-problems')).toBeTruthy());
		expect(container.textContent).toContain('Load orders uses a feature your license does not include.');
		expect(container.querySelector('[data-node-id="orders"]')?.className).toContain('border-danger');
		expect(queryByText('payment_required')).toBeNull();
	});

	// The console renews the engine's short token only on a request its own
	// server handles, so a test run sent straight to the engine can carry one
	// that lapsed on a live session. Rerunning the loads renews it.
	describe('a test run the engine answers with 401', () => {
		function answeringTest(statuses: number[]) {
			return vi.fn(async (url: string) => {
				if (!String(url).endsWith('/test')) {
					return new Response(JSON.stringify({ ok: true, errors: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
				}
				const status = statuses.shift() ?? 200;
				const body = status === 401 ? { error: 'unauthorized' } : fixtureRun;
				return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
			});
		}

		it('renews the session and runs the test again, keeping the draft in place', async () => {
			nav.refreshAll.mockClear();
			fetchMock = answeringTest([401]);
			vi.stubGlobal('fetch', fetchMock);
			const { getByRole, queryByText } = setup();
			await fireEvent.click(getByRole('button', { name: 'Test' }));
			await vi.waitFor(() => expect(fetchMock.mock.calls.filter((c) => String(c[0]).endsWith('/test'))).toHaveLength(2));
			expect(nav.refreshAll).toHaveBeenCalledTimes(1);
			await vi.waitFor(() => expect(queryByText('unauthorized')).toBeNull());
			vi.unstubAllGlobals();
		});

		it('says to sign in again when the renewed run is refused too', async () => {
			fetchMock = answeringTest([401, 401]);
			vi.stubGlobal('fetch', fetchMock);
			const { getByRole, container } = setup();
			await fireEvent.click(getByRole('button', { name: 'Test' }));
			await vi.waitFor(() => expect(container.textContent).toContain('Your session ended. Sign in again in another tab, then try again here.'));
			expect(container.textContent).not.toContain('unauthorized');
			vi.unstubAllGlobals();
		});
	});

	it('says the versions could not be read, offers no rollback and never calls the draft unpublished', () => {
		const live = { ...fixtureFlow, status: 'active', version: 2 };
		const { getByTestId, queryByRole, getByRole } = setup(null, { flow: live, versions: { ok: false, gate: { state: 'unavailable' } } });
		expect(getByTestId('versions-unread').textContent).toContain('Could not load versions');
		expect(queryByRole('button', { name: 'Roll back' })).toBeNull();
		const publish = getByRole('button', { name: 'Publish' }) as HTMLButtonElement;
		expect(publish.disabled).toBe(false);
		expect(publish.className).not.toContain('bg-brand');
		expect(publish.parentElement?.textContent).toContain('This draft may already be live');
	});

	it('seeds the test trigger of a contributed trigger with its type alone and says where the payload keys go', async () => {
		const flow = { ...fixtureFlow, draft: { ...fixtureFlow.draft, trigger: { type: 'email.bounced', config: { template: 'welcome' } } } };
		const { container, getByLabelText } = setup(null, { flow });
		await fireEvent.click(getByLabelText('Expand drawer'));
		const field = container.querySelector('#test-trigger') as HTMLTextAreaElement;
		expect(JSON.parse(field.value)).toEqual({ type: 'email.bounced' });
		expect(field.parentElement?.parentElement?.textContent).toContain('beside the type key');
	});

	it('keeps the built-in hint under the test trigger of a built-in trigger', async () => {
		const { container, getByLabelText } = setup();
		await fireEvent.click(getByLabelText('Expand drawer'));
		const field = container.querySelector('#test-trigger') as HTMLTextAreaElement;
		expect(field.parentElement?.parentElement?.textContent).not.toContain('beside the type key');
	});

	describe('the assistant panel', () => {
		/** The layout's half of the assistant channel, recording each question a page asks. */
		function assistantContext(available = true) {
			const asked: string[] = [];
			const screen = new AssistantScreen(() => available, (q) => asked.push(q));
			return { screen, asked, context: new Map<symbol, unknown>([[ASSISTANT_SCREEN_KEY, screen]]) };
		}

		const problem = { node_id: 'join', path: '/config/left_key', message: 'required' };

		it('hands the panel the definition on the canvas, the selected node and the problems as they change', async () => {
			const { screen, context } = assistantContext();
			const { getByTestId, container } = setup({ errors: [problem] }, {}, context);
			expect(screen.flow?.id).toBe(fixtureFlow.id);
			expect(screen.flow?.context()).toEqual({ definition: definitionField(container), problems: [problem] });
			await fireEvent.click(getByTestId('flow-outline').querySelector('[data-node-id="join"] button') as HTMLElement);
			expect(screen.flow?.context().node_id).toBe('join');
		});

		it('puts a draft on the canvas in one change, keeping the flow slug and leaving it unsaved', async () => {
			const { screen, context } = assistantContext();
			const { getByTestId, container } = setup(null, {}, context);
			const draft = { ...fixtureFlow.draft!, name: 'Drafted', slug: 'drafted', nodes: fixtureFlow.draft!.nodes.slice(0, 1), edges: [] };
			screen.flow?.put(draft as unknown as Record<string, unknown>, false);
			await tick();
			const def = definitionField(container);
			expect(def.name).toBe('Drafted');
			expect(def.slug).toBe(fixtureFlow.slug);
			expect(def.nodes).toHaveLength(1);
			expect(def.settings).toBeTruthy();
			expect(getByTestId('flow-outline').querySelectorAll('[data-node-id]')).toHaveLength(2);
			expect(container.textContent).toContain('Unsaved changes');
		});

		it('takes a placed draft back with Undo in the list editor, and puts it again with Redo', async () => {
			const { screen, context } = assistantContext();
			const { getByRole, container } = setup(null, {}, context);
			const before = definitionField(container).nodes.length;
			const draft = { ...fixtureFlow.draft!, nodes: fixtureFlow.draft!.nodes.slice(0, 1), edges: [] };
			screen.flow?.put(draft as unknown as Record<string, unknown>, false);
			await tick();
			expect(definitionField(container).nodes).toHaveLength(1);
			await fireEvent.click(getByRole('button', { name: 'Undo' }));
			await tick();
			expect(definitionField(container).nodes).toHaveLength(before);
			await fireEvent.click(getByRole('button', { name: 'Redo' }));
			await tick();
			expect(definitionField(container).nodes).toHaveLength(1);
		});

		it('closes the pane over the canvas on a put, and takes focus onto the canvas when the panel hands the page back', async () => {
			for (const handBack of [false, true]) {
				const { screen, context } = assistantContext();
				const { getByRole, getByTestId } = setup(null, {}, context);
				await fireEvent.click(getByRole('button', { name: 'Inspector' }));
				expect(getByRole('button', { name: 'Inspector' }).getAttribute('aria-pressed')).toBe('true');
				const focus = vi.spyOn(HTMLElement.prototype, 'focus');
				screen.flow?.put({ ...fixtureFlow.draft! } as unknown as Record<string, unknown>, handBack);
				await tick();
				await tick();
				expect(getByRole('button', { name: 'Inspector' }).getAttribute('aria-pressed')).toBe('false');
				const triggerRow = getByTestId('flow-outline').querySelector('li > button');
				expect(triggerRow?.getAttribute('aria-label')).toMatch(/, trigger$/);
				expect(document.activeElement === triggerRow).toBe(handBack);
				if (handBack) expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
				focus.mockRestore();
				cleanup();
			}
		});

		it('takes focus onto the canvas surface, which takes Ctrl+Z, in a build with the visual editor', async () => {
			seam.canvas = CanvasStandIn;
			try {
				const { screen, context } = assistantContext();
				const { getByRole } = setup(null, {}, context);
				const focus = vi.spyOn(HTMLElement.prototype, 'focus');
				screen.flow?.put({ ...fixtureFlow.draft! } as unknown as Record<string, unknown>, true);
				await tick();
				await tick();
				expect(document.activeElement).toBe(getByRole('application', { name: 'Flow canvas' }));
				expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
				focus.mockRestore();
			} finally {
				seam.canvas = null;
			}
		});

		it('closes the problems menu when it asks the assistant, so nothing is left open past the page edge', async () => {
			const { asked, context } = assistantContext();
			const { getByRole, queryByRole } = setup({ errors: [problem] }, {}, context);
			await fireEvent.click(getByRole('button', { name: '1 problem' }));
			await fireEvent.click(getByRole('button', { name: 'Ask the assistant about this problem' }));
			expect(asked).toHaveLength(1);
			expect(queryByRole('button', { name: 'Ask the assistant about this problem' })).toBeNull();
			expect(getByRole('button', { name: '1 problem' }).getAttribute('aria-expanded')).toBe('false');
		});

		it('selects the node a draft problem names when the canvas has it', async () => {
			const { screen, context } = assistantContext();
			const { container } = setup(null, {}, context);
			screen.flow?.reveal('nowhere');
			screen.flow?.reveal('join');
			await tick();
			expect(container.querySelector('[data-node-id="join"]')?.className).toContain('border-brand');
		});

		it('opens the panel with a question about the selected node and about a problem', async () => {
			const { asked, context } = assistantContext();
			const { getByRole, getByTestId } = setup({ errors: [problem] }, {}, context);
			await fireEvent.click(getByTestId('flow-outline').querySelector('[data-node-id="join"] button') as HTMLElement);
			await fireEvent.click(getByRole('button', { name: 'Ask the assistant about this node' }));
			await fireEvent.click(getByRole('button', { name: '1 problem' }));
			await fireEvent.click(getByRole('button', { name: 'Ask the assistant about this problem' }));
			expect(asked).toHaveLength(2);
			expect(asked[0]).toMatch(/^Explain the .+ node\.$/);
			expect(asked[1]).toMatch(/^How do I fix this problem\? .+: Left key is required\.$/);
		});

		it('draws no Assistant tab in the drawer', () => {
			const { queryByRole, getByRole, container } = setup(null, {}, assistantContext().context);
			expect(getByRole('tab', { name: 'Test' })).toBeTruthy();
			expect(queryByRole('tab', { name: 'Assistant' })).toBeNull();
			expect(container.querySelector('#flow-explain, [data-testid="assist-form"]')).toBeNull();
		});

		it('offers no way to ask without the panel, or to a role that cannot edit the flow', async () => {
			for (const [available, actions] of [
				[false, undefined],
				[true, ['read']],
			] as const) {
				const { getByTestId, queryByRole } = setup({ errors: [problem] }, actions ? { flow: { ...fixtureFlow, actions } } : {}, assistantContext(available).context);
				await fireEvent.click(getByTestId('flow-outline').querySelector('[data-node-id="join"] button') as HTMLElement);
				expect(queryByRole('button', { name: 'Ask the assistant about this node' })).toBeNull();
				expect(queryByRole('button', { name: 'Ask the assistant about this problem' })).toBeNull();
				cleanup();
			}
		});

		it('hands the panel no flow for a role that cannot edit it', () => {
			const { screen, context } = assistantContext();
			setup(null, { flow: { ...fixtureFlow, actions: ['read'] } }, context);
			expect(screen.flow).toBeNull();
		});

		it('withdraws the flow when the page closes', () => {
			const { screen, context } = assistantContext();
			const { unmount } = setup(null, {}, context);
			expect(screen.flow).not.toBeNull();
			unmount();
			expect(screen.flow).toBeNull();
		});
	});
});

describe('the room the editor has', () => {
	const PANELS = ['panel-palette', 'panel-inspector'];
	/** Two frames, which is when the page takes the shell to have settled, and one to spare. */
	const settled = async () => {
		for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
	};

	beforeEach(() => {
		seam.canvas = CanvasStandIn;
		vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.startsWith('(min-width'), media: query, addEventListener() {}, removeEventListener() {} }));
	});
	afterEach(() => {
		seam.canvas = null;
		vi.unstubAllGlobals();
		Reflect.deleteProperty(document, 'getAnimations');
	});

	it('floats the side panels where docking them would squeeze the canvas, with the toolbar to open them', async () => {
		const { getByTestId, getByRole } = setup();
		const docks = (id: string) => getByTestId(id).classList.contains('xl:static');
		const opener = getByRole('button', { name: 'Inspector' });
		await layOut(DOCK_MIN);
		expect(PANELS.map(docks)).toEqual([true, true]);
		expect(opener.closest('.xl\\:hidden')).toBeTruthy();
		await layOut(DOCK_MIN - 1);
		expect(PANELS.map(docks)).toEqual([false, false]);
		expect(PANELS.map((id) => getByTestId(id).inert)).toEqual([true, true]);
		expect(opener.closest('.xl\\:hidden')).toBeNull();
		await fireEvent.click(opener);
		expect(getByTestId('panel-inspector').inert).toBe(false);
	});

	it('brings what a problem names into view once the inspector has its room', async () => {
		const { getByRole, getByLabelText } = setup({ errors: [{ node_id: 'join', path: '/config/left_key', message: 'required' }] });
		await fireEvent.click(getByRole('button', { name: 'Collapse Inspector' }));
		const open = () => getByLabelText('Inspector', { selector: 'aside' }).getAttribute('data-open');
		const seen: string[] = [];
		const push = vi.spyOn(moves, 'push').mockImplementation((move) => seen.push(`${move}, inspector open: ${open()}`));
		await fireEvent.click(getByRole('button', { name: '1 problem' }));
		await fireEvent.click(getByRole('button', { name: /left_key|Left key/ }));
		await tick();
		push.mockRestore();
		expect(seen).toEqual(['reveal join, inspector open: true']);
	});

	it.each([
		['docked in focus mode, which takes the sidebar too', '1', DOCK_MIN - 224, DOCK_MIN],
		['floating in focus mode', '1', DOCK_MIN - 225, DOCK_MIN - 1],
		['floating beside the sidebar', '0', DOCK_MIN - 1, DOCK_MIN - 1],
	])('opens with the panels %s, so none of them moves', async (_, focus, drawn, width) => {
		localStorage.setItem(FOCUS_KEY, focus);
		// The shell as another page left it: its main area beside a 224 pixel sidebar.
		const main = document.body.appendChild(document.createElement('main'));
		Object.defineProperty(main, 'clientWidth', { value: drawn });
		main.getBoundingClientRect = () => ({ left: 224 }) as DOMRect;
		const redrawn: string[] = [];
		const watch = new MutationObserver((records) => redrawn.push(...records.map((r) => (r.target as HTMLElement).dataset.testid ?? '')));
		watch.observe(document.body, { subtree: true, attributeFilter: ['class'] });
		layoutWidth = width;
		const { getByTestId } = setup(null, {}, shellContext().context);
		await settled();
		watch.disconnect();
		main.remove();
		localStorage.removeItem(FOCUS_KEY);
		expect(PANELS.map((id) => getByTestId(id).inert)).toEqual(PANELS.map(() => width < DOCK_MIN));
		expect(redrawn.filter((id) => PANELS.includes(id))).toEqual([]);
	});

	it('keeps the panel the reader is in open as it starts to float, and closes the other', async () => {
		const { getByTestId, getByRole } = setup();
		await layOut(DOCK_MIN);
		const slug = getByRole('textbox', { name: 'Slug' });
		slug.focus();
		await layOut(DOCK_MIN - 1);
		expect(PANELS.map((id) => getByTestId(id).inert)).toEqual([true, false]);
		expect(document.activeElement).toBe(slug);
	});

	it('floats closed again after a panel opened over the canvas has docked', async () => {
		const { getByTestId, getByRole } = setup();
		await layOut(DOCK_MIN - 1);
		await fireEvent.click(getByRole('button', { name: 'Inspector' }));
		await layOut(DOCK_MIN);
		await layOut(DOCK_MIN - 1);
		expect(getByTestId('panel-inspector').inert).toBe(true);
	});

	it('floats closed from a strip, though the strip holds the focus', async () => {
		const { getByTestId, getByRole } = setup();
		await layOut(DOCK_MIN);
		await fireEvent.click(getByRole('button', { name: 'Collapse Inspector' }));
		getByRole('button', { name: 'Expand Inspector' }).focus();
		await layOut(DOCK_MIN - 1);
		expect(getByTestId('panel-inspector').inert).toBe(true);
	});

	it('opens the inspector over the canvas for a problem while the panels float, in a window of any width', async () => {
		const { getByRole } = setup({ errors: [{ node_id: 'join', path: '/config/left_key', message: 'required' }] });
		const pressed = () => getByRole('button', { name: 'Inspector' }).getAttribute('aria-pressed');
		const jump = async () => {
			await fireEvent.click(getByRole('button', { name: '1 problem' }));
			await fireEvent.click(getByRole('button', { name: /Left key is required/ }));
		};
		await layOut(DOCK_MIN);
		await jump();
		expect(pressed()).toBe('false');
		await layOut(DOCK_MIN - 1);
		await jump();
		expect(pressed()).toBe('true');
	});

	describe('beside the assistant', () => {
		/** The layout's half of the assistant, which a case opens and shuts. */
		async function beside(width: number) {
			layoutWidth = width;
			let open = $state(false);
			const screen = new AssistantScreen(() => true, () => {}, () => open);
			setup(null, {}, new Map<symbol, unknown>([[ASSISTANT_SCREEN_KEY, screen]]));
			await settled();
			moves.length = 0;
			return {
				screen,
				/** The panel opens or shuts, and the editor is laid out at the width it leaves. */
				async set(next: boolean, width: number) {
					open = next;
					await tick();
					await layOut(width);
					await settled();
				},
			};
		}

		it('fits the flow to the canvas the assistant leaves, and again once it has shut', async () => {
			const assistant = await beside(1686);
			await assistant.set(true, 1286);
			expect(moves).toEqual(['fit']);
			await assistant.set(false, 1686);
			expect(moves).toEqual(['fit', 'fit']);
		});

		it('keeps the zoom and the selected node in view, which the reader is asking about', async () => {
			const assistant = await beside(1686);
			assistant.screen.flow?.reveal('join');
			await tick();
			moves.length = 0;
			await assistant.set(true, 1286);
			expect(moves).toEqual(['reveal join']);
		});

		it('leaves the view alone where the assistant covers the page and takes no width', async () => {
			const assistant = await beside(790);
			await assistant.set(true, 790);
			expect(moves).toEqual([]);
		});

		it('leaves the view alone while the window is resized', async () => {
			await beside(1686);
			await layOut(1500);
			await settled();
			expect(moves).toEqual([]);
		});
	});

	it('fits again after a focus toggle when the shell then narrows the assistant', async () => {
		const { context } = shellContext();
		layoutWidth = 614;
		const { getByTestId } = setup(null, {}, context);
		await settled();
		moves.length = 0;
		await fireEvent.click(getByTestId('focus-toggle'));
		await tick();
		expect(moves).toEqual(['fit']);
		await layOut(694);
		await settled();
		expect(moves).toEqual(['fit', 'fit']);
		await fireEvent.click(getByTestId('focus-toggle'));
		await settled();
		expect(moves).toEqual(['fit', 'fit', 'fit']);
	});

	it.each([
		['float', DOCK_MIN + 86, DOCK_MIN - 138],
		['dock', DOCK_MIN - 138, DOCK_MIN + 86],
	])('fits again after a focus toggle that makes the panels %s, which the first fit is too early to see', async (_, from, to) => {
		const { context } = shellContext();
		layoutWidth = from;
		const { getByTestId } = setup(null, {}, context);
		await settled();
		moves.length = 0;
		// The shell has the new frame before any observer hears of it.
		layoutWidth = to;
		await fireEvent.click(getByTestId('focus-toggle'));
		await tick();
		expect(moves).toEqual(['fit']);
		await layOut(to);
		await settled();
		expect(moves).toEqual(['fit', 'fit']);
	});

	describe('while reduced motion holds a size of the shell for a few frames', () => {
		let moving: string[];
		beforeEach(() => {
			Object.assign(document, { getAnimations: () => moving.map((transitionProperty) => ({ transitionProperty })) });
		});

		it.each([
			['the sidebar', 'width', () => (layoutWidth += 224)],
			['the header alone, beside a sidebar already collapsed', 'grid-template-rows', () => (layoutHeight += 56)],
		])('fits again once %s has given its room', async (_, property, give) => {
			moving = [property];
			layoutWidth = DOCK_MIN + 176;
			setup(null, {}, shellContext().context);
			await settled();
			await settled();
			expect(moves).toEqual(['fit']);
			moving = [];
			give();
			await settled();
			expect(moves).toEqual(['fit', 'fit']);
		});

		it('starts its count again when a second size moves after the first', async () => {
			moving = ['width'];
			layoutWidth = DOCK_MIN + 176;
			setup(null, {}, shellContext().context);
			await settled();
			// One frame at rest is not the end of it.
			moving = [];
			await new Promise(requestAnimationFrame);
			moving = ['width'];
			await settled();
			expect(moves).toEqual(['fit']);
			moving = [];
			layoutWidth += 224;
			await settled();
			expect(moves).toEqual(['fit', 'fit']);
		});

		it('is not held by a color that fades', async () => {
			moving = ['background-color'];
			layoutWidth = DOCK_MIN + 176;
			setup(null, {}, shellContext().context);
			await vi.waitFor(() => expect(moves).toEqual(['fit']), { interval: 1 });
			layoutWidth += 224;
			await settled();
			expect(moves).toEqual(['fit', 'fit']);
		});
	});
});

describe('flow editor run', () => {
	it('offers Run on a published flow the reader may activate, and posts the Test tab trigger to the run action', async () => {
		const { getByRole, getByLabelText, container } = setup(null, { flow: { ...fixtureFlow, status: 'active', version: 2 } });
		expect(getByRole('button', { name: 'Run' })).toBeTruthy();
		await fireEvent.click(getByLabelText('Expand drawer'));
		const form = container.querySelector('form#flow-run') as HTMLFormElement;
		expect(form.getAttribute('action')).toBe('?/runPublished');
		const trigger = (container.querySelector('#test-trigger') as HTMLTextAreaElement).value;
		expect((form.querySelector('input[name="trigger"]') as HTMLInputElement).value).toBe(trigger);
	});

	it('offers no Run on a draft or to a role that cannot activate the flow', () => {
		const draft = setup(null, { flow: { ...fixtureFlow, status: 'draft', version: 0 } });
		expect(draft.queryByRole('button', { name: 'Run' })).toBeNull();
		cleanup();
		const viewer = setup(null, { flow: { ...fixtureFlow, status: 'active', version: 2, actions: ['read', 'update'] } });
		expect(viewer.queryByRole('button', { name: 'Run' })).toBeNull();
	});
});

describe('flow editor refusal', () => {
	afterEach(() => {
		module.linked = 'served';
	});

	const nodeRefusal = {
		error: 'orders uses a feature your license does not include.',
		refusal: { nodeIds: ['orders'], limit: null, current: null, upgradeUrl: '' },
		errors: [{ node_id: 'orders', path: '/type', message: 'not enabled here' }],
	};

	it('offers the license page to an administrator when a license module serves it', () => {
		module.linked = 'bare';
		const { getByTestId, getByRole } = setup(nodeRefusal);
		expect(getByTestId('flow-refusal').textContent).toContain('Load orders uses a feature your license does not include.');
		expect(getByRole('link', { name: 'View the license' }).getAttribute('href')).toBe('/admin/settings/license');
	});

	it('shows the sentence alone on an engine with no license module, where the page does not exist', () => {
		module.linked = 'none';
		const { getByTestId, queryByRole } = setup(nodeRefusal);
		expect(getByTestId('flow-refusal').textContent).toContain('Load orders uses a feature your license does not include.');
		expect(queryByRole('link', { name: 'View the license' })).toBeNull();
	});

	it('shows the sentence alone to a role that cannot open the license page', () => {
		const { getByTestId, queryByRole } = setup(nodeRefusal, { user: { roles: ['editor'] } });
		expect(getByTestId('flow-refusal').textContent).toContain('Load orders uses a feature your license does not include.');
		expect(queryByRole('link', { name: 'Turn it on' })).toBeNull();
		expect(queryByRole('link', { name: 'View the license' })).toBeNull();
	});

	it('renders a refusal inline with the node ids, and marks the nodes as problems', () => {
		const form = {
			error: '2 elements use what this instance does not enable: the trigger, orders.',
			refusal: { nodeIds: ['trigger', 'orders'], limit: null, current: null, upgradeUrl: '' },
			errors: [
				{ node_id: 'trigger', path: '/trigger/type', message: 'not enabled here' },
				{ node_id: 'orders', path: '/type', message: 'not enabled here' },
			],
		};
		const { getByTestId, getByRole, container } = setup(form);
		const alert = getByTestId('flow-refusal');
		expect(alert.textContent).toContain('Not included in your license');
		// The nodes by the names the canvas shows, not the ids the engine sent.
		expect(alert.textContent).toContain('2 nodes use a feature your license does not include: the trigger, Load orders.');
		expect(getByRole('link', { name: 'Turn it on' }).getAttribute('href')).toBe('/admin/settings/license');
		expect(getByRole('button', { name: /2 problems/ })).toBeTruthy();
		// One notice, not the warn alert and the danger one both saying it.
		expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1);
	});
});

describe('flow editor locked types', () => {
	it('marks what the license does not include in the palette and the trigger picker', () => {
		const { container, getByTestId } = setup(null, { catalog: withLocked(fixtureCatalog, ['trigger.http', 'data.join']) });
		expect(container.querySelector('[data-node-type="data.join"] [data-testid="node-locked"]')).not.toBeNull();
		expect(container.querySelector('[data-node-type="content.query"] [data-testid="node-locked"]')).toBeNull();
		expect(getByTestId('trigger-locked')).toBeTruthy();
	});

	it('marks a template the license does not include, and still offers it', async () => {
		const templates = [{ ...fixtureTemplates[0], enabled: false }, { ...fixtureTemplates[1], enabled: true }];
		const blank = { ...fixtureFlow, draft: { ...fixtureFlow.draft!, nodes: [], edges: [], notes: [] } };
		const { getByRole, getByTestId, getAllByTestId } = setup(null, { flow: blank, templates: { ok: true, value: templates } });
		await fireEvent.click(getByRole('button', { name: 'Use a template' }));
		expect(getAllByTestId('template-locked')).toHaveLength(1);
		const uses = [...getByTestId('template-gallery').querySelectorAll('button')].filter((b) => b.textContent?.trim() === 'Use');
		expect(uses).toHaveLength(2);
	});
});

describe('flow editor role grants', () => {
	const version = { flow_id: 'f1', version: 1, checksum: 'x', created_by: 'u1', created_at: '2026-09-01T00:00:00Z' };
	const toolbarNames = (getByRole: Query) =>
		[...getByRole('toolbar', { name: 'Flow editor' }).querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent?.trim());

	it('draws save for a flow the caller may update and hides test, publish, rollback and delete', () => {
		const { getByRole, queryByRole } = setup(null, { flow: { ...fixtureFlow, actions: ['read', 'update'] }, versions: { ok: true, value: [version] } });
		expect(toolbarNames(getByRole)).toEqual(['More actions', 'Node palette', 'Inspector', 'Undo', 'Redo', 'Focus mode', 'Save']);
		expect(queryByRole('button', { name: 'Delete flow' })).toBeNull();
		expect(queryByRole('button', { name: 'Roll back' })).toBeNull();
	});

	it('draws publish, test and rollback for a flow the caller may activate', () => {
		const { getByRole, queryByRole } = setup(null, { flow: { ...fixtureFlow, actions: ['read', 'activate'] }, versions: { ok: true, value: [version] } });
		expect(toolbarNames(getByRole)).toEqual(['More actions', 'Node palette', 'Inspector', 'Undo', 'Redo', 'Focus mode', 'Test', 'Publish']);
		expect(getByRole('button', { name: 'Roll back' })).toBeTruthy();
		expect(queryByRole('button', { name: 'Save' })).toBeNull();
	});

	it('draws everything when the engine carries no grants on the flow', () => {
		const { getByRole } = setup(null, { flow: { ...fixtureFlow, actions: undefined } });
		expect(toolbarNames(getByRole)).toEqual(['More actions', 'Node palette', 'Inspector', 'Undo', 'Redo', 'Focus mode', 'Delete flow', 'Test', 'Save', 'Publish']);
	});

	it('renders a 403 inline as a role refusal', () => {
		const { getByTestId } = setup({ error: 'permission denied: activate on flow:orders_with_shipments', forbidden: true });
		expect(getByTestId('flow-forbidden').textContent).toContain('Your role cannot do that');
		expect(getByTestId('flow-forbidden').textContent).toContain('activate on flow:orders_with_shipments');
	});
});

describe('flow editor page with a visual editor in the build', () => {
	beforeEach(() => {
		seam.visual = true;
	});
	afterEach(() => {
		seam.visual = false;
	});

	it('offers undo and redo in the toolbar and auto layout in the overflow menu', async () => {
		const { getByRole, getAllByRole } = setup();
		const toolbar = getByRole('toolbar', { name: 'Flow editor' });
		const names = [...toolbar.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent?.trim());
		expect(names).toEqual(['More actions', 'Node palette', 'Inspector', 'Undo', 'Redo', 'Focus mode', 'Delete flow', 'Test', 'Save', 'Publish']);
		await fireEvent.click(getByRole('button', { name: 'More actions' }));
		expect(getAllByRole('menuitem').map((m) => m.textContent?.trim())[0]).toBe('Auto layout');
	});

	it('lists the history and viewport shortcuts', async () => {
		const { getByRole, queryByTestId } = setup();
		await pickOverflow(getByRole, 'Shortcuts');
		expect(queryByTestId('keyboard-hints')?.textContent).toContain('undo');
		expect(queryByTestId('keyboard-hints')?.textContent).toContain('drag to pan');
	});
});

describe('heading outline', () => {
	// A collapsed side panel hides its header from xl up through the stylesheet,
	// which the test document does not apply, so the test hides it the same way.
	it('keeps the runs notice one level under the title with both side panels collapsed', async () => {
		const { getByRole, container } = setup(null, { runs: { ok: false, gate: { state: 'locked', upgradeUrl: '' } } });
		await fireEvent.click(getByRole('button', { name: 'Collapse Palette' }));
		await fireEvent.click(getByRole('button', { name: 'Collapse Inspector' }));
		await fireEvent.click(getByRole('tab', { name: /Runs/ }));
		for (const el of container.querySelectorAll('.xl\\:hidden')) el.setAttribute('hidden', '');
		expect(container.querySelector('[data-testid="not-enabled"]')).toBeTruthy();
		expect(outlineSkips(container)).toEqual([]);
	});
});
