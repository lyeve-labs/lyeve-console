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

	describe('on a narrow screen', () => {
		// jsdom lays nothing out, so the screen, the count's place in the
		// toolbar and the list's width are given here as a phone draws them.
		function lay(screen: number, countLeft: number, listWidth: number) {
			const restore = [
				stub(document.documentElement, 'clientWidth', screen),
				stub(HTMLElement.prototype, 'offsetWidth', listWidth),
			];
			const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: countLeft } as DOMRect);
			return () => {
				restore.forEach((r) => r());
				rect.mockRestore();
			};
		}

		function stub(target: object, key: string, value: number) {
			const own = Object.getOwnPropertyDescriptor(target, key);
			Object.defineProperty(target, key, { configurable: true, get: () => value });
			return () => {
				if (own) Object.defineProperty(target, key, own);
				else delete (target as Record<string, unknown>)[key];
			};
		}

		const edges = (panel: HTMLElement, countLeft: number, listWidth: number) => {
			const shift = Number.parseFloat(panel.style.translate || '0');
			return { left: countLeft + shift, right: countLeft + shift + listWidth };
		};

		for (const [screen, countLeft] of [
			[390, 200],
			[320, 150],
		]) {
			it(`keeps the list inside a ${screen} px screen`, async () => {
				// The list is capped two gutters short of the screen.
				const width = screen - 32;
				const restore = lay(screen, countLeft, width);
				try {
					const { getByRole, getByTestId } = setup();
					await fireEvent.click(getByRole('button', { name: '2 problems' }));
					const { left, right } = edges(getByTestId('p-list'), countLeft, width);
					expect(left).toBeGreaterThanOrEqual(0);
					expect(right).toBeLessThanOrEqual(screen);
				} finally {
					restore();
				}
			});
		}

		it('leaves a list that fits under its count', async () => {
			const restore = lay(1440, 600, 384);
			try {
				const { getByRole, getByTestId } = setup();
				await fireEvent.click(getByRole('button', { name: '2 problems' }));
				expect(getByTestId('p-list').style.translate).toBe('');
			} finally {
				restore();
			}
		});
	});
});
