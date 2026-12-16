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

	it('keeps the list inside a column that clips, where the screen still has room', async () => {
		// jsdom lays nothing out, so the screen, the count's place in the
		// toolbar, the list's width and the column are given here as a browser
		// draws them. The assistant docked beside the editor leaves its column
		// 480 px wide, and the list opens under a count near its right edge.
		const column = { left: 240, right: 720, top: 56, bottom: 900 };
		const count = { left: 520, right: 616, top: 64, bottom: 96 };
		const el = document.body.appendChild(document.createElement('div'));
		el.style.overflow = 'hidden';
		const own = (key: string, value: number) => Object.defineProperty(el, key, { configurable: true, value });
		own('clientWidth', column.right - column.left);
		own('clientHeight', column.bottom - column.top);
		const screen = vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1440);
		const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(384);
		const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
			return (this === el ? column : count) as DOMRect;
		});
		try {
			const onjump = vi.fn();
			const view = render(ProblemsMenu, { props: { problems, title: 'Fix these before saving', id: 'p-list', onjump }, target: el });
			await fireEvent.click(view.getByRole('button', { name: '2 problems' }));
			const shift = Number.parseFloat(view.getByTestId('p-list').style.translate || '0');
			expect(count.left + shift).toBeGreaterThanOrEqual(column.left);
			expect(count.left + shift + 384).toBeLessThanOrEqual(column.right);
		} finally {
			screen.mockRestore();
			width.mockRestore();
			rect.mockRestore();
		}
	});
});
