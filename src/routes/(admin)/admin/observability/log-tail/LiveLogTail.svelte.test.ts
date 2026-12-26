// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LiveLogTail from './LiveLogTail.svelte';
import { watchTransitions } from '#lib/transitions.test-support.ts';

/** jsdom has no EventSource. The stub records its listeners so a case can play the stream. */
class StubEventSource {
	static CONNECTING = 0;
	static OPEN = 1;
	static CLOSED = 2;
	static all: StubEventSource[] = [];
	listeners = new Map<string, ((e: MessageEvent) => void)[]>();
	closed = false;
	readyState = StubEventSource.CONNECTING;

	constructor(public url: string) {
		StubEventSource.all.push(this);
	}

	addEventListener(type: string, fn: (e: MessageEvent) => void) {
		this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
	}

	emit(type: string, data: unknown = null) {
		for (const fn of this.listeners.get(type) ?? []) fn({ data: JSON.stringify(data) } as MessageEvent);
	}

	close() {
		this.closed = true;
		this.readyState = StubEventSource.CLOSED;
	}
}

const last = () => StubEventSource.all.at(-1) as StubEventSource;
let sequence = 0;
const entry = (message: string, level = 0) => ({ timestamp: '2026-01-01T00:00:00Z', level, message, sequence: ++sequence });

const badge = (container: HTMLElement) =>
	[...container.querySelectorAll('span')].find((el) => /^(Connected|Connecting|Refused|Not running)$/.test(el.textContent?.trim() ?? ''))?.textContent?.trim();

beforeEach(() => {
	StubEventSource.all = [];
	vi.stubGlobal('EventSource', StubEventSource);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe('LiveLogTail', () => {
	it('opens one stream at the INFO level and reads Connecting until it opens', async () => {
		const { container } = render(LiveLogTail, { props: { running: true } });
		expect(StubEventSource.all).toHaveLength(1);
		expect(last().url).toBe('/api/admin/logs/stream?min_level=info');
		expect(badge(container)).toBe('Connecting');
		expect(container.textContent).toContain('Waiting for log entries');

		last().emit('open');
		await tick();
		expect(badge(container)).toBe('Connected');
	});

	it('puts the newest entry last, as a tail does, and counts them', async () => {
		const { container } = render(LiveLogTail, { props: { running: true } });
		last().emit('log', entry('first'));
		last().emit('log', entry('second', 8));
		await tick();
		const rows = [...container.querySelectorAll('tbody tr')].map((r) => r.textContent ?? '');
		expect(rows[1]).toContain('second');
		expect(rows[1]).toContain('ERROR');
		expect(rows[0]).toContain('first');
		expect(container.textContent).toContain('2 entries');
	});

	it('adds lines inside the box that held the wait, at a height reserved before they arrive', async () => {
		const { container, getByText } = render(LiveLogTail, { props: { running: true } });
		const box = getByText('Waiting for log entries').closest('.overflow-y-auto') as HTMLElement;
		expect(box.classList.contains('h-96'), 'the box reserves its height').toBe(true);

		last().emit('log', entry('first'));
		await tick();
		expect(container.querySelector('tbody')?.closest('.overflow-y-auto')).toBe(box);
		expect(box.classList.contains('h-96')).toBe(true);
	});

	it('cuts a long message when it arrives, so the table holds a bounded amount', async () => {
		const { container } = render(LiveLogTail, { props: { running: true } });
		last().emit('log', entry('x'.repeat(50_000)));
		await tick();
		const cell = [...container.querySelectorAll('tbody td')].find((td) => td.textContent?.startsWith('x'));
		expect(cell?.textContent).toBe(`${'x'.repeat(2000)}\u2026`);
	});

	it('holds what arrives while paused, adds it on resume, and clears on request', async () => {
		const { container, getByRole } = render(LiveLogTail, { props: { running: true } });
		last().emit('log', entry('before the pause'));
		await tick();
		const pause = getByRole('button', { name: 'Pause' });
		expect(pause.getAttribute('aria-pressed')).toBe('false');
		await fireEvent.click(pause);
		expect(pause.getAttribute('aria-pressed')).toBe('true');
		last().emit('log', entry('during the pause'));
		await tick();
		expect(container.textContent).not.toContain('during the pause');
		await fireEvent.click(pause);
		expect(pause.getAttribute('aria-pressed')).toBe('false');
		expect(container.textContent).toContain('during the pause');
		await fireEvent.click(getByRole('button', { name: /clear/i }));
		expect(container.textContent).not.toContain('before the pause');
		expect(StubEventSource.all).toHaveLength(1);
	});

	it('leaves a dropped stream to the browser and reads Connecting while it reconnects', async () => {
		const { container } = render(LiveLogTail, { props: { running: true } });
		last().emit('open');
		await tick();
		last().readyState = StubEventSource.CONNECTING;
		last().emit('error');
		await tick();
		expect(badge(container)).toBe('Connecting');
		expect(StubEventSource.all).toHaveLength(1);
		expect(last().closed).toBe(false);
	});

	it('shows a refusal with Try again, which opens one new stream on the same filter', async () => {
		const { container, getByRole } = render(LiveLogTail, { props: { running: true } });
		last().readyState = StubEventSource.CLOSED;
		last().emit('error');
		await tick();
		expect(badge(container)).toBe('Refused');
		expect(container.textContent).toContain('Could not connect to the live log tail');
		expect(container.textContent).not.toContain('Waiting for log entries');

		await fireEvent.click(getByRole('button', { name: /try again/i }));
		await tick();
		expect(StubEventSource.all).toHaveLength(2);
		expect(last().url).toBe('/api/admin/logs/stream?min_level=info');
		expect(badge(container)).toBe('Connecting');
	});

	it('keeps its stream when the same flag arrives again, and closes it when the plugin stops', async () => {
		const { container, rerender } = render(LiveLogTail, { props: { running: true } });
		const first = last();
		await rerender({ running: true });
		expect(StubEventSource.all).toHaveLength(1);
		expect(first.closed).toBe(false);

		await rerender({ running: false });
		expect(first.closed).toBe(true);
		expect(StubEventSource.all).toHaveLength(1);
		expect(badge(container)).toBe('Not running');
		expect(container.textContent).toContain('The logging plugin is not running on this engine, so the live log tail is not available.');
	});

	it('opens nothing while the plugin does not run, and closes its stream on unmount', async () => {
		render(LiveLogTail, { props: { running: false } });
		expect(StubEventSource.all).toHaveLength(0);
		cleanup();

		const { unmount } = render(LiveLogTail, { props: { running: true } });
		const first = last();
		unmount();
		await tick();
		expect(first.closed).toBe(true);
		expect(StubEventSource.all).toHaveLength(1);
	});
});

/**
 * jsdom lays nothing out, so the box is given a height, a content height and
 * an offset to scroll, which stops at the bottom as a browser's does.
 */
function layOut(box: HTMLElement, at: { top: number; height: number }) {
	Object.defineProperty(box, 'scrollTop', { configurable: true, get: () => at.top, set: (v: number) => (at.top = Math.min(v, at.height - 100)) });
	Object.defineProperty(box, 'scrollHeight', { configurable: true, get: () => at.height });
	Object.defineProperty(box, 'clientHeight', { configurable: true, get: () => 100 });
}

describe('LiveLogTail rows arriving', () => {
	it('fades a new row in at the bottom', async () => {
		const { container } = render(LiveLogTail, { props: { running: true } });
		last().emit('log', entry('first'));
		await tick();
		const watch = watchTransitions();
		try {
			last().emit('log', entry('second'));
			await tick();
			const bottom = [...container.querySelectorAll('tbody tr')].at(-1) as HTMLElement;
			expect(bottom.textContent).toContain('second');
			expect(watch.entered).toContain(bottom);
		} finally {
			watch.stop();
		}
	});

	it('follows the newest line while the reader is at the bottom', async () => {
		const { container } = render(LiveLogTail, { props: { running: true } });
		for (const m of ['one', 'two', 'three']) last().emit('log', entry(m));
		await tick();
		const box = container.querySelector('tbody')!.closest('.overflow-y-auto') as HTMLElement;
		const at = { top: 200, height: 300 };
		layOut(box, at);

		last().emit('log', entry('four'));
		at.height = 320;
		await tick();
		await tick();
		expect(at.top).toBe(220);
	});

	it('keeps following when the drawn lines grow after the box scrolled itself', async () => {
		const { container } = render(LiveLogTail, { props: { running: true } });
		for (const m of ['one', 'two', 'three']) last().emit('log', entry(m));
		await tick();
		const box = container.querySelector('tbody')!.closest('.overflow-y-auto') as HTMLElement;
		const at = { top: 200, height: 300 };
		layOut(box, at);

		last().emit('log', entry('four'));
		at.height = 420;
		await tick();
		await tick();
		expect(at.top).toBe(320);

		// The drawn lines grow after the box scrolled, and the box's own scroll
		// reports only then.
		at.height = 428;
		await fireEvent.scroll(box);

		last().emit('log', entry('after'));
		at.height = 448;
		await tick();
		await tick();
		expect(at.top).toBe(348);
	});

	it('keeps following when the browser moves the box down as the lines grow after it scrolled itself', async () => {
		const { container } = render(LiveLogTail, { props: { running: true } });
		for (const m of ['one', 'two', 'three']) last().emit('log', entry(m));
		await tick();
		const box = container.querySelector('tbody')!.closest('.overflow-y-auto') as HTMLElement;
		const at = { top: 200, height: 300 };
		layOut(box, at);

		last().emit('log', entry('four'));
		at.height = 420;
		await tick();
		await tick();
		expect(at.top).toBe(320);

		// Lines above the one the browser holds in view grow a frame later, and
		// the browser moves the box down with them, short of the bottom.
		at.height = 436;
		at.top = 328;
		await fireEvent.scroll(box);
		expect(at.top).toBe(336);

		last().emit('log', entry('after'));
		at.height = 456;
		await tick();
		await tick();
		expect(at.top).toBe(356);
	});

	// The browser's scroll anchoring holds this reader, so the box keeps it on.
	// A reader scrolled up does not follow, so every scroll here is measured.
	it('holds a scrolled-up reader while the oldest lines leave the top, and when the lines grow', async () => {
		const { container } = render(LiveLogTail, { props: { running: true } });
		for (let i = 0; i < 200; i++) last().emit('log', entry(`line ${i}`));
		await tick();
		const box = container.querySelector('tbody')!.closest('.overflow-y-auto') as HTMLElement;
		const at = { top: 3000, height: 9000 };
		layOut(box, at);
		await fireEvent.scroll(box);

		// The cap takes the oldest lines off the top, and the browser moves the
		// box up by their height to keep the reader's line in place.
		for (const m of ['new 1', 'new 2']) last().emit('log', entry(m));
		await tick();
		await tick();
		expect(container.querySelectorAll('tbody tr')).toHaveLength(200);
		expect(container.querySelector('tbody tr')?.textContent).toContain('line 2');
		expect(at.top).toBe(3000);
		at.top = 2910;
		await fireEvent.scroll(box);

		// Lines above the reader's grow, and the browser moves the box down.
		at.top = 2918;
		at.height = 9016;
		await fireEvent.scroll(box);

		last().emit('log', entry('new 3'));
		await tick();
		await tick();
		expect(at.top).toBe(2918);
	});

	it('follows again once the reader scrolls back to where the box last scrolled itself', async () => {
		const { container } = render(LiveLogTail, { props: { running: true } });
		for (const m of ['one', 'two', 'three']) last().emit('log', entry(m));
		await tick();
		const box = container.querySelector('tbody')!.closest('.overflow-y-auto') as HTMLElement;
		const at = { top: 200, height: 300 };
		layOut(box, at);

		last().emit('log', entry('four'));
		await tick();
		await tick();
		expect(at.top).toBe(200);

		at.top = 100;
		await fireEvent.scroll(box);
		at.top = 200;
		await fireEvent.scroll(box);

		last().emit('log', entry('five'));
		at.height = 320;
		await tick();
		await tick();
		expect(at.top).toBe(220);
	});

	it('keeps following a reader who scrolled back to the bottom when the lines grow after', async () => {
		const { container } = render(LiveLogTail, { props: { running: true } });
		for (const m of ['one', 'two', 'three']) last().emit('log', entry(m));
		await tick();
		const box = container.querySelector('tbody')!.closest('.overflow-y-auto') as HTMLElement;
		const at = { top: 200, height: 300 };
		layOut(box, at);

		at.top = 100;
		await fireEvent.scroll(box);
		at.top = 200;
		await fireEvent.scroll(box);
		at.height = 308;

		last().emit('log', entry('four'));
		at.height = 328;
		await tick();
		await tick();
		expect(at.top).toBe(228);
	});

	it('stays where the reader scrolled when a line arrives before their scroll reports', async () => {
		const { container } = render(LiveLogTail, { props: { running: true } });
		for (const m of ['one', 'two', 'three']) last().emit('log', entry(m));
		await tick();
		const box = container.querySelector('tbody')!.closest('.overflow-y-auto') as HTMLElement;
		const at = { top: 200, height: 300 };
		layOut(box, at);

		last().emit('log', entry('four'));
		await tick();
		await tick();
		expect(at.top).toBe(200);

		// The reader moved the box, and the browser reports it a frame later.
		at.top = 100;
		last().emit('log', entry('five'));
		at.height = 320;
		await tick();
		await tick();
		expect(at.top).toBe(100);

		await fireEvent.scroll(box);
		last().emit('log', entry('six'));
		at.height = 340;
		await tick();
		await tick();
		expect(at.top).toBe(100);
	});

	it('leaves a reader who scrolled up on the line they read, during the tail and on resume', async () => {
		const { container, getByRole } = render(LiveLogTail, { props: { running: true } });
		for (const m of ['one', 'two', 'three']) last().emit('log', entry(m));
		await tick();
		const box = container.querySelector('tbody')!.closest('.overflow-y-auto') as HTMLElement;
		const at = { top: 30, height: 300 };
		layOut(box, at);
		await fireEvent.scroll(box);

		last().emit('log', entry('four'));
		await tick();
		await tick();
		expect(at.top).toBe(30);

		const pause = getByRole('button', { name: 'Pause' });
		await fireEvent.click(pause);
		for (let i = 0; i < 20; i++) last().emit('log', entry(`held ${i}`));
		await fireEvent.click(pause);
		await tick();
		await tick();
		expect(at.top).toBe(30);
		expect([...container.querySelectorAll('tbody tr')].at(-1)?.textContent).toContain('held 19');
	});
});

describe('LiveLogTail words', () => {
	it('labels the keyword box and says how to apply it, with no placeholder to remember', () => {
		const { getByLabelText, container } = render(LiveLogTail, { props: { running: true } });
		const box = getByLabelText('Keyword') as HTMLInputElement;
		expect(box.id).toBe('tail-keyword');
		expect(box.getAttribute('placeholder') ?? '').toBe('');
		expect(container.textContent).toContain('Press Enter to apply.');
	});

	it('tells the reader to reconnect with Try again, and the product does not speak', async () => {
		const { container } = render(LiveLogTail, { props: { running: true } });
		last().readyState = StubEventSource.CLOSED;
		last().emit('error');
		await tick();
		expect(container.textContent).toContain('The connection was refused. Choose Try again to reconnect.');
	});

	it('names the four columns of the table', async () => {
		const { container } = render(LiveLogTail, { props: { running: true } });
		last().emit('log', entry('first'));
		await tick();
		const heads = [...container.querySelectorAll('thead th')].map((th) => th.textContent?.trim());
		expect(heads).toEqual(['Time', 'Level', 'Message', 'Source']);
		for (const th of container.querySelectorAll('thead th')) expect(th.getAttribute('scope')).toBe('col');
	});
});
