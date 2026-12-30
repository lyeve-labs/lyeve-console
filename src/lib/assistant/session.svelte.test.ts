// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/svelte';
import { flushSync, tick } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { activeAssistForm } from '@lyeve-labs/ui-kit';
import type { FieldType, SchemaField } from '@lyeve-labs/client';
import ContentForm from '#lib/components/ContentForm.svelte';
import { ASK_URL, AssistantSession, RUN_URL, pageContext } from './session.svelte';
import { fakeFetch, frame, liveAnswer, refusedWith, sse } from './test-support';
import type { FlowScreen } from './screen.svelte';

afterEach(cleanup);

const page = { path: '/admin/content/articles/new', title: 'New entry' };
const field = (name: string, field_type: FieldType, extra: Partial<SchemaField> = {}): SchemaField => ({
	name,
	field_type,
	required: false,
	unique: false,
	indexed: false,
	...extra,
});

async function settle() {
	flushSync();
	await tick();
	flushSync();
}

describe('AssistantSession', () => {
	it('sends the page and the open form, leaving a No AI field without its value', async () => {
		const formValues = $state({ title: 'Hello', notes: 'Call the patient on Monday.' });
		render(ContentForm, {
			props: { label: 'New Articles entry', fields: [field('title', 'text', { help_text: 'The headline.' }), field('notes', 'text', { no_ai: true })], formValues },
		});
		await settle();
		const { fn, sent } = fakeFetch(sse(frame('done', { conversation_id: '' })));
		const session = new AssistantSession({ fetch: fn, form: activeAssistForm });
		await session.ask('Write a title', page);
		expect(sent[0].url).toBe(ASK_URL);
		expect(sent[0].body).toEqual({
			prompt: 'Write a title',
			page,
			form: {
				label: 'New Articles entry',
				fields: [
					{ name: 'title', label: 'title', help: 'The headline.', kind: 'text', value: 'Hello' },
					{ label: 'notes', kind: 'text', withheld: true },
				],
			},
		});
		expect(JSON.stringify(sent[0].body)).not.toContain('Call the patient');
	});

	it('describes an entry page without its tab title, which can hold a No AI value', async () => {
		document.title = 'Call the patient on Monday - LyEve Console';
		const formValues = $state({ notes: 'Call the patient on Monday' });
		render(ContentForm, { props: { label: 'Articles entry', fields: [field('notes', 'text', { no_ai: true })], formValues } });
		await settle();
		const { fn, sent } = fakeFetch(sse(frame('done', {})));
		const session = new AssistantSession({ fetch: fn, form: activeAssistForm });
		const route = { id: '/(admin)/admin/content/[schema]/[id]' };
		await session.ask('Summarize this entry', pageContext({ url: new URL('http://localhost/admin/content/articles/5c2168a8'), route }));
		expect(sent[0].body.page).toEqual({ path: '/admin/content/articles/5c2168a8', title: route.id });
		expect(JSON.stringify(sent[0].body)).not.toContain('Call the patient');
	});

	it('reads the stream into turns, the plan, the steps and the usage, and continues the conversation', async () => {
		const id = '7f0c4f53-8e0a-4a3c-9df4-6c2c2f1e3a10';
		const { fn, sent } = fakeFetch(
			sse(
				frame('step', { id: 'c1', title: 'Look up what the engine can do', status: 'running' }),
				frame('step', { id: 'c1', title: 'Look up what the engine can do', status: 'done' }),
				frame('plan', { entries: [{ status: 'now', title: 'Add the field' }] }),
				frame('message', { text: 'Here is the change.' }),
				frame('proposal', { id: 'c2', kind: 'api', operation_id: 'putSchema', method: 'PUT', path: '/api/admin/schemas/articles', body: { a: 1 }, effect: 'write' }),
				frame('usage', { model: 'm', tokens_in: 3, tokens_out: 4, cost: '0.01' }),
				frame('done', { conversation_id: id }),
			),
			sse(frame('done', { conversation_id: id })),
		);
		const session = new AssistantSession({ fetch: fn });
		await session.ask('Add an author field', page);
		expect(session.status).toBe('idle');
		expect(session.turns.map((t) => t.kind)).toEqual(['person', 'message', 'proposal']);
		expect(session.steps).toEqual([{ id: 'c1', title: 'Look up what the engine can do', status: 'done' }]);
		expect(session.plan).toEqual([{ status: 'now', title: 'Add the field' }]);
		expect(session.usage?.tokens_out).toBe(4);
		await session.ask('And make it required', page);
		expect(sent[1].body.conversation_id).toBe(id);
	});

	it('fills the open form with a form proposal, as suggestions the person reviews', async () => {
		const formValues = $state<Record<string, unknown>>({ title: '' });
		render(ContentForm, { props: { label: 'New Articles entry', fields: [field('title', 'text')], formValues } });
		await settle();
		const { fn } = fakeFetch(sse(frame('proposal', { id: 'c1', kind: 'form', values: [{ name: 'title', value: 'Five habits' }] }), frame('done', {})));
		const session = new AssistantSession({ fetch: fn, form: activeAssistForm });
		await session.ask('Write a title', page);
		await settle();
		expect(formValues.title).toBe('Five habits');
		expect(activeAssistForm()?.pending().map((p) => p.name)).toEqual(['title']);
		expect(session.turns[1]).toMatchObject({ kind: 'form', form: 'New Articles entry', applied: ['title'], skipped: [] });
	});

	it('records a refusal by its kind, and an offline browser as offline', async () => {
		const off = new AssistantSession({ fetch: fakeFetch(refusedWith('assistant_off')).fn });
		await off.ask('Hi', page);
		expect(off.status).toBe('refused');
		expect(off.refusal).toBe('assistant_off');
		const offline = new AssistantSession({ fetch: fakeFetch().fn, online: () => false });
		await offline.ask('Hi', page);
		expect(offline.refusal).toBe('offline');
	});

	it('marks an answer that ends in an error as failed', async () => {
		const { fn } = fakeFetch(sse(frame('error', { message: 'Your AI budget for this billing period is spent.' })));
		const session = new AssistantSession({ fetch: fn });
		await session.ask('Hi', page);
		expect(session.status).toBe('failed');
		expect(session.turns.at(-1)).toMatchObject({ kind: 'failure', text: 'Your AI budget for this billing period is spent.' });
	});

	it('stops an answer the person stops', async () => {
		let release!: () => void;
		const fn = (async (_url: string, init?: RequestInit) =>
			new Promise<Response>((_, reject) => {
				release = () => reject(new DOMException('aborted', 'AbortError'));
				init?.signal?.addEventListener('abort', () => release());
			})) as unknown as typeof fetch;
		const session = new AssistantSession({ fetch: fn });
		const asking = session.ask('Hi', page);
		expect(session.status).toBe('working');
		session.stop();
		await asking;
		expect(session.status).toBe('stopped');
	});

	it('runs a proposal only when the person runs it, and records a rejection without sending anything', async () => {
		const proposal = frame('proposal', { id: 'c', kind: 'api', operation_id: 'del', method: 'DELETE', path: '/api/admin/webhooks/w1', effect: 'delete' });
		const { fn, sent } = fakeFetch(
			sse(proposal, proposal, frame('done', {})),
			() => new Response(JSON.stringify({ ok: true, status: 204 }), { status: 200 }),
		);
		const session = new AssistantSession({ fetch: fn });
		await session.ask('Delete the old webhooks', page);
		const [first, second] = session.turns.filter((t) => t.kind === 'proposal');
		expect(sent).toHaveLength(1);
		session.reject(second.id);
		await session.run(first.id);
		expect(sent).toHaveLength(2);
		expect(sent[1]).toEqual({ url: RUN_URL, body: { method: 'DELETE', path: '/api/admin/webhooks/w1' } });
		expect(session.turns.filter((t) => t.kind === 'proposal').map((t) => (t.kind === 'proposal' ? t.state : ''))).toEqual(['done', 'rejected']);
	});

	it('claims nothing about a run whose answer was a page from a proxy', async () => {
		const proposal = frame('proposal', { id: 'c', kind: 'api', operation_id: 'del', method: 'DELETE', path: '/api/admin/webhooks/w1', effect: 'delete' });
		const { fn } = fakeFetch(sse(proposal, frame('done', {})), () => new Response('<html>Bad Gateway</html>', { status: 502 }));
		const session = new AssistantSession({ fetch: fn });
		await session.ask('Delete the old webhook', page);
		const asked = session.turns.find((t) => t.kind === 'proposal');
		await session.run(asked?.id ?? -1);
		expect(session.turns.find((t) => t.kind === 'proposal')).toMatchObject({ state: 'failed', outcome: 'Check whether your change was saved, then try again.' });
	});
});

describe('AssistantSession as a reply is written', () => {
	const delta = (text: string) => frame('delta', { text });
	const replies = (s: AssistantSession) => s.turns.filter((t) => t.kind === 'message').map((t) => t.kind === 'message' && [t.text, t.state]);

	it('shows the pieces joined, then exactly the whole text in the same turn', async () => {
		const live = liveAnswer();
		const session = new AssistantSession({ fetch: fakeFetch(live.answer).fn });
		const asking = session.ask('Hi', page);
		await live.send(delta('Two new '), delta('fields cov'));
		expect(replies(session)).toEqual([['Two new fields cov', 'writing']]);
		const id = session.turns.at(-1)!.id;
		await live.send(frame('message', { text: 'Two new fields cover this.' }));
		expect(replies(session)).toEqual([['Two new fields cover this.', 'whole']]);
		expect(session.turns.at(-1)!.id).toBe(id);
		await live.send(delta('Next'), frame('message', { text: 'Next one.' }), frame('done', {}));
		live.end();
		await asking;
		expect(replies(session)).toEqual([
			['Two new fields cover this.', 'whole'],
			['Next one.', 'whole'],
		]);
		expect(session.status).toBe('idle');
	});

	it('drops the pieces of a call that failed, and shows the message that comes after', async () => {
		const live = liveAnswer();
		const session = new AssistantSession({ fetch: fakeFetch(live.answer).fn });
		const asking = session.ask('Hi', page);
		await live.send(delta('Lost'), frame('step', { id: 'c1', title: 'Read the entry', status: 'failed' }));
		expect(replies(session)).toEqual([]);
		await live.send(delta('Kept'), frame('message', { text: 'Kept.' }), frame('done', {}));
		live.end();
		await asking;
		expect(replies(session)).toEqual([['Kept.', 'whole']]);
	});

	it('drops the pieces an error follows, and keeps the messages before them', async () => {
		const session = new AssistantSession({
			fetch: fakeFetch(sse(delta('First'), frame('message', { text: 'First.' }), delta('Lost'), frame('error', { message: 'Your AI budget for this billing period is spent.' }))).fn,
		});
		await session.ask('Hi', page);
		expect(replies(session)).toEqual([['First.', 'whole']]);
		expect(session.turns.at(-1)).toMatchObject({ kind: 'failure' });
		expect(session.status).toBe('failed');
	});

	it('keeps the text received so far when the person stops, marked as stopped', async () => {
		const live = liveAnswer();
		const session = new AssistantSession({ fetch: fakeFetch(live.answer, sse(delta('Whole'), frame('message', { text: 'Whole.' }), frame('done', {}))).fn });
		const asking = session.ask('Hi', page);
		await live.send(delta('Two new fields cov'));
		session.stop();
		live.fail();
		await asking;
		expect(replies(session)).toEqual([['Two new fields cov', 'stopped']]);
		expect(session.status).toBe('stopped');
		await session.ask('Again', page);
		expect(replies(session)).toEqual([
			['Two new fields cov', 'stopped'],
			['Whole.', 'whole'],
		]);
	});

	const failure = { kind: 'failure', text: 'The answer stopped before it finished. Try again.' };

	it.each([
		['partway through a reply', [delta('Two new fields cov')], [['Two new fields cov', 'interrupted']]],
		['after a whole message, before the engine ended the answer', [delta('First'), frame('message', { text: 'First.' })], [['First.', 'whole']]],
		['with done but without the message', [delta('Two new'), frame('done', {})], [['Two new', 'interrupted']]],
		['before anything arrived', [], []],
	])('reports a stream that closes %s as a failure', async (_, frames, kept) => {
		const session = new AssistantSession({ fetch: fakeFetch(sse(...frames)).fn, online: () => true });
		await session.ask('Hi', page);
		expect(replies(session)).toEqual(kept);
		expect(session.turns.at(-1)).toMatchObject(failure);
		expect(session.status).toBe('failed');
	});

	it('keeps the text received so far when the connection breaks, above the failure', async () => {
		const live = liveAnswer();
		const session = new AssistantSession({ fetch: fakeFetch(live.answer).fn, online: () => true });
		const asking = session.ask('Hi', page);
		await live.send(delta('Two new fields cov'));
		live.fail();
		await asking;
		expect(replies(session)).toEqual([['Two new fields cov', 'interrupted']]);
		expect(session.turns.at(-1)).toMatchObject(failure);
		expect(session.status).toBe('failed');
	});
});

describe('AssistantSession on a flow', () => {
	const flowPage = { path: '/admin/flows/f1', title: '/(admin)/admin/flows/[id]' };
	const clean = { id: 'c1', kind: 'flow', definition: { name: 'Welcome', nodes: [] }, yaml: 'name: Welcome\n', problems: [] };

	function flowScreen(id = 'f1') {
		const put: Record<string, unknown>[] = [];
		const revealed: string[] = [];
		const screen: FlowScreen = {
			id,
			context: () => ({ definition: { name: 'Orders', nodes: [{ id: 'join' }] }, node_id: 'join', problems: [{ node_id: 'join', path: '/config/left_key', message: 'required' }] }),
			put: (d) => put.push(d),
			reveal: (n) => revealed.push(n),
		};
		return { screen, put, revealed };
	}

	it('sends the definition on the canvas, the selected node and the problems with the prompt', async () => {
		const { screen } = flowScreen();
		const { fn, sent } = fakeFetch(sse(frame('done', {})));
		await new AssistantSession({ fetch: fn, flow: () => screen }).ask('Fix the join', flowPage);
		expect(sent[0].body.flow).toEqual({
			definition: { name: 'Orders', nodes: [{ id: 'join' }] },
			node_id: 'join',
			problems: [{ node_id: 'join', path: '/config/left_key', message: 'required' }],
		});
	});

	it('sends no flow away from the flow editor', async () => {
		const { fn, sent } = fakeFetch(sse(frame('done', {})));
		await new AssistantSession({ fetch: fn, flow: () => null }).ask('Hi', page);
		expect(sent[0].body).not.toHaveProperty('flow');
	});

	it('puts a clean draft on the canvas once, and marks it placed', async () => {
		const { screen, put } = flowScreen();
		const session = new AssistantSession({ fetch: fakeFetch(sse(frame('proposal', clean), frame('done', {}))).fn, flow: () => screen });
		await session.ask('Draft a welcome flow', flowPage);
		const turn = session.turns.find((t) => t.kind === 'flow')!;
		session.place(turn.id);
		session.place(turn.id);
		expect(put).toEqual([{ name: 'Welcome', nodes: [] }]);
		expect(session.turns.find((t) => t.id === turn.id)).toMatchObject({ state: 'placed' });
	});

	it('holds a draft with a problem, one that could not be read, and one asked about another flow', async () => {
		const open = flowScreen();
		let current: FlowScreen | null = open.screen;
		const session = new AssistantSession({
			fetch: fakeFetch(
				sse(
					frame('proposal', { ...clean, id: 'c2', problems: [{ node_id: 'mail', path: '/config/to', message: 'required' }] }),
					frame('proposal', { ...clean, id: 'c3', definition: null }),
					frame('proposal', { ...clean, id: 'c4' }),
					frame('done', {}),
				),
			).fn,
			flow: () => current,
		});
		await session.ask('Draft it', flowPage);
		current = flowScreen('f2').screen;
		for (const t of session.turns) session.place(t.id);
		expect(open.put).toEqual([]);
		expect(session.turns.filter((t) => t.kind === 'flow').map((t) => t.kind === 'flow' && t.state)).toEqual(['waiting', 'waiting', 'waiting']);
		expect(session.flowOpen('f1')).toBe(false);
	});

	it('discards a draft without touching the canvas, and selects the node a problem names', async () => {
		const { screen, put, revealed } = flowScreen();
		const session = new AssistantSession({ fetch: fakeFetch(sse(frame('proposal', clean), frame('done', {}))).fn, flow: () => screen });
		await session.ask('Draft it', flowPage);
		const turn = session.turns.find((t) => t.kind === 'flow')!;
		session.discard(turn.id);
		session.place(turn.id);
		session.reveal('f1', 'mail');
		expect(put).toEqual([]);
		expect(session.turns.find((t) => t.id === turn.id)).toMatchObject({ state: 'discarded' });
		expect(revealed).toEqual(['mail']);
	});

	it('selects no node on another flow from a draft asked about this one', async () => {
		const a = flowScreen('f1');
		const b = flowScreen('f2');
		let current = a.screen;
		const session = new AssistantSession({ fetch: fakeFetch(sse(frame('done', {}))).fn, flow: () => current });
		current = b.screen;
		session.reveal('f1', 'mail');
		expect(b.revealed).toEqual([]);
		expect(a.revealed).toEqual([]);
	});

	it('sends the prompt without a flow past 256 KiB, says so, and holds what it drafts', async () => {
		const { screen, put } = flowScreen();
		const big: FlowScreen = { ...screen, context: () => ({ definition: { description: 'é'.repeat(130 << 10) }, problems: [] }) };
		const { fn, sent } = fakeFetch(sse(frame('proposal', clean), frame('done', {})), sse(frame('done', {})));
		let current: FlowScreen = big;
		const session = new AssistantSession({ fetch: fn, flow: () => current });
		await session.ask('Fix it', flowPage);
		expect(sent[0].body).not.toHaveProperty('flow');
		expect(sent[0].body.prompt).toBe('Fix it');
		expect(session.flowTooLarge).toBe(true);
		const turn = session.turns.find((t) => t.kind === 'flow')!;
		session.place(turn.id);
		expect(put).toEqual([]);
		current = screen;
		await session.ask('Again', flowPage);
		expect(session.flowTooLarge).toBe(false);
	});
});
