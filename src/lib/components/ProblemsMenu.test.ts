// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ProblemsMenu from './ProblemsMenu.svelte';
import { watchTransitions } from '#lib/transitions.test-support.ts';

afterEach(cleanup);

const problems = [
	{ key: 'a', where: 'New relation field, row 3', what: 'Name the field.' },
	{ key: 'b', where: 'New relation field, row 3', what: 'Choose the content type this relation points at.' },
];

function setup(list = problems) {
	const onjump = vi.fn();
	const result = render(ProblemsMenu, { props: { problems: list, title: 'Fix these before saving', id: 'p-list', onjump } });
	return { ...result, onjump };
}

describe('ProblemsMenu', () => {
	it('renders nothing while there is no problem', () => {
		const { container } = setup([]);
		expect(container.querySelector('button')).toBeNull();
	});

	it('opens a list of where and what from the count', async () => {
		const { getByRole, getByTestId, queryByTestId } = setup();
		const trigger = getByRole('button', { name: '2 problems' });
		expect(trigger.getAttribute('aria-expanded')).toBe('false');
		expect(queryByTestId('p-list')).toBeNull();
		await fireEvent.click(trigger);
		expect(trigger.getAttribute('aria-expanded')).toBe('true');
		const list = getByTestId('p-list');
		expect(list.getAttribute('aria-label')).toBe('Fix these before saving');
		expect(list.textContent).toContain('New relation field, row 3');
		expect(list.textContent).toContain('Choose the content type this relation points at.');
	});

	it('jumps to the problem picked and closes', async () => {
		const { getByRole, queryByTestId, onjump } = setup();
		await fireEvent.click(getByRole('button', { name: '2 problems' }));
		await fireEvent.click(getByRole('button', { name: /Choose the content type/ }));
		expect(onjump).toHaveBeenCalledWith(problems[1]);
		await new Promise((r) => setTimeout(r, 0));
		expect(queryByTestId('p-list')).toBeNull();
	});

	it('closes on Escape and hands focus back to the count', async () => {
		const { getByRole, getByTestId } = setup();
		const trigger = getByRole('button', { name: '2 problems' });
		await fireEvent.click(trigger);
		await fireEvent.keyDown(getByTestId('p-list'), { key: 'Escape' });
		expect(trigger.getAttribute('aria-expanded')).toBe('false');
		expect(document.activeElement).toBe(trigger);
	});

	it('closes on a press outside it', async () => {
		const { getByRole } = setup();
		const trigger = getByRole('button', { name: '2 problems' });
		await fireEvent.click(trigger);
		await fireEvent.pointerDown(document.body);
		expect(trigger.getAttribute('aria-expanded')).toBe('false');
	});

	it('plays the panel out when the last problem is fixed with the list open', async () => {
		const { getByRole, getByTestId, rerender } = setup();
		await fireEvent.click(getByRole('button', { name: '2 problems' }));
		const panel = getByTestId('p-list');
		const watch = watchTransitions();
		try {
			await rerender({ problems: [] });
			expect(watch.left).toContain(panel);
		} finally {
			watch.stop();
		}
	});

	describe('in the room it has', () => {
		// jsdom lays nothing out, so the screen, the count's place in the
		// toolbar, the list's width and a column that clips are given here as
		// a browser draws them. The values are read live, so a test can resize.
		type Layout = { screen: number; countLeft: number; listWidth: number; column?: { left: number; right: number } };

		function lay(layout: Layout) {
			const restore = [
				stub(document.documentElement, 'clientWidth', () => layout.screen),
				stub(HTMLElement.prototype, 'offsetWidth', () => layout.listWidth),
			];
			const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
				if (this.dataset.column !== undefined && layout.column) return layout.column as DOMRect;
				return { left: layout.countLeft } as DOMRect;
			});
			return () => {
				restore.forEach((r) => r());
				rect.mockRestore();
			};
		}

		function stub(target: object, key: string, value: () => number) {
			const own = Object.getOwnPropertyDescriptor(target, key);
			Object.defineProperty(target, key, { configurable: true, get: value });
			return () => {
				if (own) Object.defineProperty(target, key, own);
				else delete (target as Record<string, unknown>)[key];
			};
		}

		/** A column that clips its overflow, as the flow editor's column does. */
		function column(): HTMLElement {
			const el = document.createElement('div');
			el.dataset.column = '';
			el.style.overflow = 'hidden';
			return document.body.appendChild(el);
		}

		const edges = (panel: HTMLElement, layout: Layout) => {
			const shift = Number.parseFloat(panel.style.translate || '0');
			const width = Number.parseFloat(panel.style.maxWidth) || layout.listWidth;
			return { left: layout.countLeft + shift, right: layout.countLeft + shift + width };
		};

		async function open(target?: HTMLElement) {
			const onjump = vi.fn();
			const view = render(ProblemsMenu, { props: { problems, title: 'Fix these before saving', id: 'p-list', onjump }, ...(target ? { target } : {}) });
			await fireEvent.click(view.getByRole('button', { name: '2 problems' }));
			return view.getByTestId('p-list');
		}

		for (const [screen, countLeft] of [
			[390, 200],
			[320, 150],
		]) {
			it(`keeps the list inside a ${screen} px screen`, async () => {
				// The list is capped two gutters short of the screen.
				const layout = { screen, countLeft, listWidth: screen - 32 };
				const restore = lay(layout);
				try {
					const { left, right } = edges(await open(), layout);
					expect(left).toBeGreaterThanOrEqual(16);
					expect(right).toBeLessThanOrEqual(screen - 16);
				} finally {
					restore();
				}
			});
		}

		it('keeps the list inside a column that clips, where the screen still has room', async () => {
			// The assistant docked beside the editor leaves its column 480 px wide.
			const layout = { screen: 1440, countLeft: 520, listWidth: 384, column: { left: 240, right: 720 } };
			const restore = lay(layout);
			try {
				const { left, right } = edges(await open(column()), layout);
				expect(left).toBeGreaterThanOrEqual(240 + 16);
				expect(right).toBeLessThanOrEqual(720 - 16);
			} finally {
				restore();
			}
		});

		it('narrows the list to a column narrower than it', async () => {
			const layout = { screen: 1440, countLeft: 300, listWidth: 384, column: { left: 240, right: 560 } };
			const restore = lay(layout);
			try {
				const { left, right } = edges(await open(column()), layout);
				expect(left).toBeGreaterThanOrEqual(240 + 16);
				expect(right).toBeLessThanOrEqual(560 - 16);
			} finally {
				restore();
			}
		});

		it('fits again when the screen turns or the column changes size while the list is open', async () => {
			const observed: Array<() => void> = [];
			vi.stubGlobal(
				'ResizeObserver',
				class {
					constructor(cb: () => void) {
						observed.push(cb);
					}
					observe() {}
					disconnect() {}
				}
			);
			const layout: Layout = { screen: 1440, countLeft: 600, listWidth: 384, column: { left: 0, right: 1440 } };
			const restore = lay(layout);
			try {
				const panel = await open(column());
				expect(panel.style.translate).toBe('');

				// A phone turned from landscape to portrait.
				Object.assign(layout, { screen: 390, countLeft: 200, listWidth: 358, column: { left: 0, right: 390 } });
				window.dispatchEvent(new Event('resize'));
				expect(edges(panel, layout).right).toBeLessThanOrEqual(390 - 16);

				// The assistant docks and the column narrows with the screen unchanged.
				Object.assign(layout, { screen: 1440, countLeft: 520, listWidth: 384, column: { left: 240, right: 720 } });
				observed.forEach((cb) => cb());
				const { left, right } = edges(panel, layout);
				expect(left).toBeGreaterThanOrEqual(240 + 16);
				expect(right).toBeLessThanOrEqual(720 - 16);
			} finally {
				restore();
				vi.unstubAllGlobals();
			}
		});

		it('leaves a list that fits under its count', async () => {
			const restore = lay({ screen: 1440, countLeft: 600, listWidth: 384 });
			try {
				expect((await open()).style.translate).toBe('');
			} finally {
				restore();
			}
		});
	});
});
