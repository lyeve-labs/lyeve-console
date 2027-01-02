// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tick } from 'svelte';

const goto = vi.fn();
vi.mock('$app/navigation', () => ({ goto: (...args: unknown[]) => goto(...args) }));

// jsdom lays nothing out, so the row reports the width each case names.
// The report follows the call that asked for it, as it does in a browser.
// Svelte keeps one observer per page, made at the first bound size, which
// is why the width is read at each report rather than fixed at the stub.
let rowWidth = 0;
beforeEach(() => {
	vi.stubGlobal(
		'ResizeObserver',
		class {
			constructor(private report: (entries: unknown[]) => void) {}
			observe(target: Element) {
				const rect = { width: rowWidth, height: 40, top: 0, left: 0, right: rowWidth, bottom: 40, x: 0, y: 0 };
				queueMicrotask(() => this.report([{ target, contentRect: rect, borderBoxSize: [], contentBoxSize: [] }]));
			}
			unobserve() {}
			disconnect() {}
		},
	);
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	goto.mockReset();
});

const { default: FlowToolbar } = await import('./FlowToolbar.svelte');

function setup(width: number) {
	rowWidth = width;
	const ondisable = vi.fn();
	const ondelete = vi.fn();
	const onrun = vi.fn();
	const view = render(FlowToolbar, {
		props: {
			back: { href: '/admin/flows', label: 'Flows' },
			flowId: 'f1',
			shortcuts: true,
			overflow: [{ label: 'Export', onclick: vi.fn() }],
			name: 'Orders',
			onname: vi.fn(),
			slug: 'orders',
			status: 'active',
			version: 1,
			dirty: true,
			pillHint: 'Published',
			problems: [],
			showProblems: false,
			onjump: vi.fn(),
			showPalette: false,
			showInspector: false,
			history: { canUndo: true, canRedo: false },
			onundo: vi.fn(),
			onredo: vi.fn(),
			focus: true,
			can: { create: true, read: true, update: true, delete: true, activate: true },
			ondisable,
			ondelete,
			ontest: vi.fn(),
			testing: false,
			onrun,
			writes: {
				save: { disabled: false, variant: 'primary', hint: 'Save the draft' },
				publish: { disabled: true, variant: 'secondary', hint: 'Nothing to publish' },
			},
			saving: false,
			publishing: false,
			showKeys: false,
		},
	});
	return { ...view, ondisable, ondelete, onrun };
}

async function menuItems(view: ReturnType<typeof setup>) {
	await tick();
	await fireEvent.click(view.getByRole('button', { name: 'More actions' }));
	return view.getAllByRole('menuitem').map((item) => item.textContent?.trim());
}

describe('FlowToolbar on a narrow row', () => {
	it('moves the shortcuts, Run and the lifecycle into More actions, which then reach them', async () => {
		const view = setup(934);
		expect(await menuItems(view)).toEqual(['Run', 'Datasources', 'Variables', 'Export', 'Disable flow', 'Delete flow']);
		await fireEvent.click(view.getByRole('menuitem', { name: 'Variables' }));
		expect(goto).toHaveBeenCalledWith('/admin/flows/variables?flow=f1');
		await fireEvent.click(view.getByRole('button', { name: 'More actions' }));
		await fireEvent.click(view.getByRole('menuitem', { name: 'Delete flow' }));
		expect(view.ondelete).toHaveBeenCalledOnce();
	});

	it('keeps the menu to its own rows on a row wide enough for every control', async () => {
		expect(await menuItems(setup(1440))).toEqual(['Export']);
	});

	it('keeps the menu to its own rows before the row is measured', async () => {
		expect(await menuItems(setup(0))).toEqual(['Export']);
	});
});

describe('FlowToolbar back link', () => {
	// The link is an arrow alone below 1,760px of row, so its name shows on
	// hover and on focus there, the way every icon button's hint does.
	const bubble = (link: HTMLElement) =>
		[...(link.parentElement?.children ?? [])].find((el) => el !== link && el.textContent?.trim() === 'Flows') as HTMLElement | undefined;

	it('shows its name on hover and on focus', async () => {
		const view = setup(934);
		const link = view.getByRole('link', { name: 'Flows' });
		expect(bubble(link)?.classList).toContain('invisible');
		await fireEvent.mouseEnter(link.parentElement as HTMLElement);
		await waitFor(() => expect(bubble(link)?.classList).not.toContain('invisible'));
		await fireEvent.mouseLeave(link.parentElement as HTMLElement);
		await fireEvent.focusIn(link);
		expect(bubble(link)?.classList).not.toContain('invisible');
	});
});

describe('FlowToolbar controls that leave a narrow row', () => {
	// Each icon button sits in its hint's wrapper, a flex item of the row. A
	// button hidden inside it leaves the empty wrapper and its gap on the row,
	// 56px across the five, so the wrapper is what has to leave.
	const NARROW_HIDE = '.\\@max-\\[1280px\\]\\/flowbar\\:hidden';

	it('take their hint wrappers with them', () => {
		const view = setup(1440);
		const controls = [
			view.getByRole('link', { name: 'Datasources' }),
			view.getByRole('link', { name: 'Variables' }),
			view.getByRole('button', { name: 'Run' }),
			view.getByRole('button', { name: 'Disable flow' }),
			view.getByRole('button', { name: 'Delete flow' }),
		];
		for (const control of controls) {
			const leaving = control.closest(NARROW_HIDE);
			expect(leaving, control.getAttribute('aria-label') ?? '').toBeTruthy();
			expect(leaving?.contains(control.parentElement), control.getAttribute('aria-label') ?? '').toBe(true);
			expect(leaving).not.toBe(control);
		}
	});

	it('take the focus toggle and its hint out below 768 pixels, where it changes nothing', () => {
		const toggle = setup(700).getByRole('button', { name: 'Exit focus mode' });
		const leaving = toggle.closest('.max-md\\:hidden');
		expect(leaving?.contains(toggle.parentElement)).toBe(true);
		expect(leaving).not.toBe(toggle);
	});
});

describe('FlowToolbar status hint', () => {
	// The kit places a hint from its trigger's box. Below the status is the
	// toolbar's second row beside a docked assistant.
	it('opens above the status, clear of a second row of buttons', async () => {
		vi.stubGlobal('innerHeight', 900);
		const view = setup(664);
		const trigger = view.getByTestId('flow-status').parentElement as HTMLElement;
		trigger.getBoundingClientRect = () => new DOMRect(455, 72, 140, 22);
		await fireEvent.mouseEnter(trigger);
		const hint = view.getByText('Published', { selector: '[role=tooltip]' });
		await waitFor(() => expect(hint.classList).not.toContain('invisible'));
		expect(parseFloat(hint.style.top)).toBeLessThan(72);
	});
});
