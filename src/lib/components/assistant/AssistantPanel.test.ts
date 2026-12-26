// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { flushSync, tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AssistantPanel from './AssistantPanel.svelte';
import { AssistantSession } from '#lib/assistant/session.svelte.ts';
import { fakeFetch, frame, liveAnswer, refusedWith, sse } from '#lib/assistant/test-support.ts';
import { AssistantScreen } from '#lib/assistant/screen.svelte.ts';

afterEach(cleanup);

const page = () => ({ path: '/admin', title: 'Dashboard' });

/** What the hidden live region holds, one entry for each announcement. */
const announced = () => [...screen.getByTestId('assistant-announced').children].map((e) => e.textContent);

async function answered(administrator: boolean, ...answer: (() => Response)[]) {
	const session = new AssistantSession({ fetch: fakeFetch(...answer).fn });
	const view = render(AssistantPanel, { props: { session, administrator, page } });
	await session.ask('Help', page());
	flushSync();
	await tick();
	return { session, ...view };
}

describe('AssistantPanel', () => {
	it('marks its heading Beta', () => {
		render(AssistantPanel, { props: { session: new AssistantSession(), administrator: false, page } });
		const heading = screen.getByRole('heading', { level: 2 });
		expect(heading.textContent?.replace(/\s+/g, ' ').trim()).toBe('Assistant Beta');
		expect(within(heading).getByText('Beta')).toBeTruthy();
	});

	it('opens on its empty state', () => {
		render(AssistantPanel, { props: { session: new AssistantSession(), administrator: false, page } });
		expect(screen.getByText('Ask the assistant')).toBeTruthy();
		expect(screen.getByLabelText('Message')).toBeTruthy();
	});

	it('says it is AI beside the message box, before the first message and after an answer', async () => {
		const sentence = 'This assistant is AI, not a person. Check its answers before you rely on them.';
		const says = () => {
			const ids = screen.getByLabelText('Message').getAttribute('aria-describedby')?.split(' ') ?? [];
			return ids.map((id) => document.getElementById(id)).find((e) => e?.textContent?.includes(sentence));
		};
		const session = new AssistantSession({ fetch: fakeFetch(sse(frame('message', { text: 'Done.' }), frame('done', {}))).fn });
		render(AssistantPanel, { props: { session, administrator: false, page } });
		expect(says()).toBeTruthy();
		expect(says()!.closest('[aria-live], [role="status"], [role="alert"], .sr-only')).toBeNull();

		await session.ask('Help', page());
		flushSync();
		await tick();
		expect(screen.queryByText('Ask the assistant')).toBeNull();
		expect(says()).toBeTruthy();
		expect(announced().join(' ')).not.toContain(sentence);
	});

	it('draws a reply holding Markdown, HTML and an image link as plain text', async () => {
		const text = '# Done\n**Saved** [docs](https://example.com) ![x](https://tracker.example/p.png) <img src="https://tracker.example/q.png">';
		const { container } = await answered(false, sse(frame('message', { text }), frame('done', {})));
		const reply = container.querySelector('[data-turn="message"]')!;
		expect(reply.textContent).toBe(text);
		expect(container.querySelector('[data-testid="assistant-panel"] img')).toBeNull();
		expect(reply.querySelector('a, strong, h1')).toBeNull();
	});

	it('shows the cost of the answer in dollars without the trailing zeros', async () => {
		const { container } = await answered(
			false,
			sse(frame('message', { text: 'Done.' }), frame('usage', { model: 'm', tokens_in: 3, tokens_out: 4, cost: '0.010000' }), frame('done', {})),
		);
		expect(container.textContent).toContain('m, 7 tokens, $0.01');
		expect(container.textContent).not.toContain('$0.010000');
		expect(screen.getByText('m, 7 tokens, $0.01').closest('[aria-live]')).toBeNull();
	});

	it('shows a proposed request in full before it runs', async () => {
		const { container } = await answered(
			false,
			sse(
				frame('proposal', {
					id: 'c1',
					kind: 'api',
					operation_id: 'updateWebhook',
					method: 'patch',
					path: '/api/admin/webhooks/w1',
					query: { dry_run: true },
					body: { url: 'https://hooks.example/in', events: ['content.created'] },
					effect: 'outbound',
				}),
				frame('done', {}),
			),
		);
		const card = container.querySelector('[data-turn="proposal"]') as HTMLElement;
		expect(within(card).getByText('PATCH')).toBeTruthy();
		expect(within(card).getByTestId('proposal-path').textContent).toBe('/api/admin/webhooks/w1');
		expect(JSON.parse(within(card).getByTestId('proposal-query').textContent!)).toEqual({ dry_run: true });
		expect(JSON.parse(within(card).getByTestId('proposal-body').textContent!)).toEqual({
			url: 'https://hooks.example/in',
			events: ['content.created'],
		});
		expect(within(card).getByText('Sends data out of the engine')).toBeTruthy();
		expect(within(card).getByRole('button', { name: 'Run' })).toBeTruthy();
		expect(within(card).getByRole('button', { name: 'Reject' })).toBeTruthy();
	});

	it('shows the plan as a to-do list with each status', async () => {
		await answered(
			false,
			sse(
				frame('plan', {
					entries: [
						{ status: 'done', title: 'Read the content type' },
						{ status: 'now', title: 'Add the author field' },
						{ status: 'next', title: 'Fill the first entry' },
					],
				}),
				frame('done', {}),
			),
		);
		const plan = screen.getByTestId('assistant-plan');
		const items = within(plan).getAllByRole('listitem').map((li) => li.textContent?.replace(/\s+/g, ' ').trim());
		expect(items).toEqual(['Read the content type Done', 'Add the author field Now', 'Fill the first entry Next']);
	});

	it.each([
		['assistant_off', true, 'The assistant is off for this tenant. Turn it on in AI settings.'],
		['assistant_off', false, 'The assistant is off for this tenant. Ask an administrator to turn it on.'],
		['no_cap', true, 'The assistant needs a monthly budget on the AI provider. Ask an administrator to set one.'],
		['api_key', false, 'The assistant works only when you sign in, not with an API key.'],
	] as const)('draws the %s refusal as a sentence (administrator %s)', async (kind, administrator, sentence) => {
		await answered(administrator, refusedWith(kind));
		expect(screen.getByTestId('assistant-refusal').textContent).toBe(sentence);
		expect(screen.queryByText('Ask the assistant')).toBeNull();
		expect(screen.queryByRole('link', { name: 'Open AI settings' }) !== null).toBe(administrator && kind === 'assistant_off');
	});

	it('offers to ask again after an answer that broke off', async () => {
		await answered(false, sse(frame('error', { message: 'The AI provider did not answer. Try again in a moment.' })));
		expect(screen.getByText('The AI provider did not answer. Try again in a moment.')).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
	});
});

describe('AssistantPanel as a reply is written', () => {
	const delta = (text: string) => frame('delta', { text });

	async function writing() {
		const live = liveAnswer();
		const session = new AssistantSession({ fetch: fakeFetch(live.answer).fn });
		const { container } = render(AssistantPanel, { props: { session, administrator: false, page } });
		const asking = session.ask('Help', page());
		await live.read();
		const list = screen.getByTestId('assistant-turns');
		const reply = () => container.querySelector<HTMLElement>('[data-turn="message"]');
		return { live, session, asking, list, reply };
	}

	it('announces a reply once it is whole, and none of its pieces', async () => {
		const { live, asking, reply } = await writing();
		await live.send(delta('Two new '));
		await live.send(delta('fields cov'));
		expect(reply()!.textContent).toBe('Two new fields cov');
		expect(reply()!.closest('[aria-live]')).toBeNull();
		expect(announced()).toEqual([]);
		await live.send(frame('message', { text: 'Two new fields cover this.' }), frame('done', {}));
		live.end();
		await asking;
		await live.read();
		expect(reply()!.textContent).toBe('Two new fields cover this.');
		expect(announced()).toEqual(['Two new fields cover this.']);
	});

	it('announces a proposed request by what it does, then its outcome, and none of its buttons', async () => {
		const proposal = { id: 'c', kind: 'api', operation_id: 'del', method: 'DELETE', path: '/api/admin/webhooks/w1', effect: 'delete' };
		const { container } = await answered(false, sse(frame('proposal', proposal), frame('done', {})));
		const card = container.querySelector<HTMLElement>('[data-turn="proposal"]')!;
		expect(announced()).toEqual(['Request to review. Deletes data. DELETE /api/admin/webhooks/w1']);
		expect(card.closest('[aria-live]') ?? card.querySelector('[aria-live]')).toBeNull();
		await fireEvent.click(within(card).getByRole('button', { name: 'Reject' }));
		expect(within(card).getByText('Rejected. Nothing was sent.')).toBeTruthy();
		expect(announced().slice(1)).toEqual(['Rejected. Nothing was sent.']);
	});

	it('keeps a stopped reply on screen, marked as stopped and not announced', async () => {
		const { live, asking, reply } = await writing();
		await live.send(delta('Two new fields cov'));
		await fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
		live.fail();
		await asking;
		await live.read();
		expect(reply()!.textContent).toBe('Two new fields cov');
		expect(within(reply()!.parentElement!).getByText('Stopped')).toBeTruthy();
		expect(announced()).toEqual([]);
		expect(document.activeElement).toBe(screen.getByLabelText('Message'));
	});

	it('marks a reply cut off partway as interrupted, above the failure and Try again', async () => {
		const { container } = await answered(false, sse(delta('Two new fields cov')));
		const kept = container.querySelector<HTMLElement>('[data-turn="message"]')!;
		expect(kept.textContent).toBe('Two new fields cov');
		expect(within(kept.parentElement!).getByText('Interrupted')).toBeTruthy();
		expect(screen.queryByText('Stopped')).toBeNull();
		const failure = screen.getByText('The answer stopped before it finished. Try again.');
		expect(kept.compareDocumentPosition(failure) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
		expect(announced()).toEqual([]);
	});

	it('follows the text at the end of the list, and stays put once the reader scrolls up', async () => {
		const { live, list } = await writing();
		// jsdom lays nothing out, so the list's height grows with its text here.
		const height = () => 300 + 10 * (list.textContent ?? '').length;
		Object.defineProperties(list, { clientHeight: { get: () => 200 }, scrollHeight: { get: height } });
		list.scrollTop = height() - 200;
		await live.send(delta('Two new '));
		expect(list.scrollTop).toBe(height());
		list.scrollTop = 120;
		await live.send(delta('fields'));
		expect(list.scrollTop).toBe(120);
		list.scrollTop = height() - 200;
		await live.send(delta(' cover this'));
		expect(list.scrollTop).toBe(height());
	});
});

describe('AssistantPanel flow draft', () => {
	const flowPage = () => ({ path: '/admin/flows/f1', title: '/(admin)/admin/flows/[id]' });
	const definition = { name: 'Welcome', trigger: { type: 'manual' }, nodes: [{ id: 'wait' }, { id: 'mail' }, { id: 'check' }] };
	const clean = { id: 'c1', kind: 'flow', definition, yaml: 'name: Welcome\nnodes: []\n', problems: [] };

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	async function drafted(proposal: Record<string, unknown>, { onclose }: { onclose?: () => void } = {}) {
		const put: Record<string, unknown>[] = [];
		const handedBack: boolean[] = [];
		const revealed: string[] = [];
		const shell = new AssistantScreen(() => true, () => {});
		shell.flow = {
			id: 'f1',
			context: () => ({ definition: {}, problems: [] }),
			put: (d, handBack) => {
				put.push(d);
				handedBack.push(handBack ?? false);
			},
			reveal: (n) => revealed.push(n),
		};
		const session = new AssistantSession({ fetch: fakeFetch(sse(frame('proposal', proposal), frame('done', {}))).fn, flow: () => shell.flow });
		const view = render(AssistantPanel, { props: { session, administrator: false, page: flowPage, onclose }, target: document.body.appendChild(document.createElement('div')) });
		await session.ask('Draft a welcome flow', flowPage());
		flushSync();
		await tick();
		const card = view.container.querySelector('[data-turn="flow"]') as HTMLElement;
		return { session, card, put, handedBack, revealed, leave: () => (shell.flow = null), ...view };
	}

	/** The width the shell docks the panel at, from lg: up, or the drawer below it. */
	function viewport(docked: boolean) {
		vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(min-width: 1024px)' ? docked : false, media: query }));
	}

	it('names the draft with its node count, the trigger counted, as the design does', async () => {
		const { card } = await drafted(clean);
		expect(within(card).getByRole('heading', { level: 3 }).textContent).toBe('Flow draft, 4 nodes');
		cleanup();
		const unread = await drafted({ ...clean, definition: null });
		expect(within(unread.card).getByRole('heading', { level: 3 }).textContent).toBe('Flow draft');
	});

	it('puts a clean draft on the canvas once, then says it waits for a save', async () => {
		const { card, put } = await drafted(clean);
		expect(within(card).getByText('No problems')).toBeTruthy();
		expect(card.textContent).toContain('Putting the draft on the canvas replaces the flow there.');
		const button = within(card).getByRole('button', { name: 'Put on canvas' }) as HTMLButtonElement;
		expect(button.disabled).toBe(false);
		button.focus();
		await fireEvent.click(button);
		expect(put).toEqual([definition]);
		// The button leaves the card, so focus goes to the message box rather than the page.
		expect(document.activeElement).toBe(screen.getByLabelText('Message'));
		expect(within(card).queryByRole('button', { name: 'Put on canvas' })).toBeNull();
		expect(within(card).queryByRole('button', { name: 'Discard' })).toBeNull();
		expect(card.textContent).toContain('On the canvas. Save the flow to keep it.');
	});

	it('stays open beside the page once the draft is on the canvas, with focus in the message box', async () => {
		viewport(true);
		const onclose = vi.fn();
		const { card, handedBack } = await drafted(clean, { onclose });
		const focus = vi.spyOn(HTMLElement.prototype, 'focus');
		await fireEvent.click(within(card).getByRole('button', { name: 'Put on canvas' }));
		expect(onclose).not.toHaveBeenCalled();
		expect(handedBack).toEqual([false]);
		expect(document.activeElement).toBe(screen.getByLabelText('Message'));
		// A focus that scrolls would slide a clipped column of the page sideways.
		expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
		focus.mockRestore();
	});

	it('closes where it covers the page once the draft is on the canvas, and hands the page focus', async () => {
		viewport(false);
		const onclose = vi.fn();
		const { card, put, handedBack } = await drafted(clean, { onclose });
		await fireEvent.click(within(card).getByRole('button', { name: 'Put on canvas' }));
		expect(put).toEqual([definition]);
		expect(handedBack).toEqual([true]);
		expect(onclose).toHaveBeenCalledOnce();
		expect(document.activeElement).not.toBe(screen.getByLabelText('Message'));
	});

	it('offers Ctrl+Z as the way back from a placed draft', async () => {
		const { card } = await drafted(clean);
		expect(card.textContent).toContain('Putting the draft on the canvas replaces the flow there. Undo with Ctrl+Z, and save to keep it.');
	});

	it('keeps the two decisions on one row and the YAML toggle beside the YAML', async () => {
		const { card } = await drafted(clean);
		const row = within(card).getByRole('button', { name: 'Put on canvas' }).parentElement as HTMLElement;
		expect(within(row).getAllByRole('button').map((b) => b.textContent?.trim())).toEqual(['Put on canvas', 'Discard']);
		await fireEvent.click(within(card).getByRole('button', { name: 'Show YAML' }));
		const toggle = within(card).getByRole('button', { name: 'Hide YAML' });
		expect(toggle.compareDocumentPosition(within(card).getByTestId('flow-yaml')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(row.contains(toggle)).toBe(false);
	});

	it('holds Put on canvas while a problem remains, and links each problem to its node', async () => {
		const { card, put, revealed } = await drafted({
			...clean,
			problems: [
				{ node_id: 'mail', path: '/config/to', message: 'required' },
				{ path: '/settings/timeout', message: 'too long' },
			],
		});
		expect(within(card).getByText('2 problems')).toBeTruthy();
		const button = within(card).getByRole('button', { name: 'Put on canvas' }) as HTMLButtonElement;
		expect(button.disabled).toBe(true);
		expect(card.textContent).toContain('Ask the assistant to fix the problems before you put the draft on the canvas.');
		await fireEvent.click(within(card).getByRole('button', { name: /mail\/config\/to/ }));
		expect(revealed).toEqual(['mail']);
		expect(card.querySelector('[data-testid="flow-problems"] button')?.className).toContain('inline-flex');
		// A problem with the flow itself names no node, so it is no link.
		expect(within(card).queryByRole('button', { name: /flow\/settings\/timeout/ })).toBeNull();
		expect(card.textContent).toContain('flow/settings/timeout');
		await fireEvent.click(button);
		expect(put).toEqual([]);
	});

	it('holds a draft that could not be read, and one whose flow is no longer open', async () => {
		const unread = await drafted({ ...clean, definition: null });
		expect((within(unread.card).getByRole('button', { name: 'Put on canvas' }) as HTMLButtonElement).disabled).toBe(true);
		expect(unread.card.textContent).toContain('This draft could not be read.');
		cleanup();
		const left = await drafted(clean);
		left.leave();
		flushSync();
		expect((within(left.card).getByRole('button', { name: 'Put on canvas' }) as HTMLButtonElement).disabled).toBe(true);
		expect(left.card.textContent).toContain('Open the flow this draft is for to put it on the canvas.');
	});

	it('draws problems as text, not links, once their flow is no longer open', async () => {
		const { card, leave } = await drafted({ ...clean, problems: [{ node_id: 'mail', path: '/config/to', message: 'required' }] });
		expect(within(card).getByRole('button', { name: /mail\/config\/to/ })).toBeTruthy();
		leave();
		flushSync();
		expect(within(card).queryByRole('button', { name: /mail\/config\/to/ })).toBeNull();
		expect(card.textContent).toContain('mail/config/to');
	});

	it('shows and hides the YAML, and discards without touching the canvas', async () => {
		const { card, put } = await drafted(clean);
		expect(within(card).queryByTestId('flow-yaml')).toBeNull();
		const toggle = within(card).getByRole('button', { name: 'Show YAML' });
		expect(toggle.getAttribute('aria-expanded')).toBe('false');
		await fireEvent.click(toggle);
		expect(within(card).getByTestId('flow-yaml').textContent).toBe('name: Welcome\nnodes: []\n');
		expect(within(card).getByRole('button', { name: 'Hide YAML' }).getAttribute('aria-expanded')).toBe('true');
		await fireEvent.click(within(card).getByRole('button', { name: 'Discard' }));
		expect(put).toEqual([]);
		expect(document.activeElement).toBe(screen.getByLabelText('Message'));
		expect(card.textContent).toContain('Discarded. The canvas did not change.');
		expect(within(card).queryByRole('button', { name: 'Put on canvas' })).toBeNull();
	});

	it('says when the flow is too large for the assistant to read', async () => {
		const shell = new AssistantScreen(() => true, () => {});
		shell.flow = { id: 'f1', context: () => ({ definition: { description: 'é'.repeat(130 << 10) }, problems: [] }), put: () => {}, reveal: () => {} };
		const session = new AssistantSession({ fetch: fakeFetch(sse(frame('done', {}))).fn, flow: () => shell.flow });
		render(AssistantPanel, { props: { session, administrator: false, page: flowPage } });
		expect(screen.queryByTestId('flow-too-large')).toBeNull();
		await session.ask('Fix it', flowPage());
		flushSync();
		expect(screen.getByTestId('flow-too-large').textContent).toBe('This flow is too large for the assistant to read, so your message was sent without it.');
	});
});
