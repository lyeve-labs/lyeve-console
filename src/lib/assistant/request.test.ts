import { describe, expect, it } from 'vitest';
import { readRequest } from './request';

describe('the request the console forwards', () => {
	it('keeps only what the panel sends, so the browser cannot choose the provider', () => {
		const out = readRequest({
			prompt: '  Write the summary  ',
			provider_id: 'p1',
			extra: true,
			conversation_id: '7f0c4f53-8e0a-4a3c-9df4-6c2c2f1e3a10',
			page: { path: '/admin/content/articles/new', title: 'New entry' },
			form: { label: 'New Articles entry', fields: [{ name: 'title', label: 'title', kind: 'text', value: 'Hi', bogus: 1 }] },
		});
		expect(out).toEqual({
			prompt: 'Write the summary',
			conversation_id: '7f0c4f53-8e0a-4a3c-9df4-6c2c2f1e3a10',
			page: { path: '/admin/content/articles/new', title: 'New entry' },
			form: { label: 'New Articles entry', fields: [{ name: 'title', label: 'title', kind: 'text', value: 'Hi' }] },
		});
	});

	it('drops the value and the name of a withheld field even if the browser sent them', () => {
		const out = readRequest({ prompt: 'x', form: { label: 'F', fields: [{ name: 'notes', label: 'notes', kind: 'text', withheld: true, value: 'secret' }] } });
		expect(out?.form?.fields).toEqual([{ label: 'notes', kind: 'text', withheld: true }]);
	});

	it('refuses an empty prompt and a conversation id that is not one', () => {
		expect(readRequest({ prompt: '   ' })).toBeNull();
		expect(readRequest({ prompt: 'x', conversation_id: '../x' })).toEqual({ prompt: 'x' });
	});

	it('forwards the flow editor state cut to the bounds the AI plugin keeps, measured in bytes', () => {
		const out = readRequest({
			prompt: 'Explain the join node',
			flow: {
				definition: { name: 'Orders', nodes: [{ id: 'join' }] },
				node_id: 'join',
				problems: [
					{ node_id: 'join', path: '/config/left_key', message: 'required', extra: 1 },
					{ node_id: 'é'.repeat(33), path: '/'.repeat(1100), message: 'é'.repeat(2100) },
					...Array.from({ length: 250 }, () => ({ path: '/x', message: 'm' })),
				],
				extra: true,
			},
		});
		const bytes = (s: string) => new TextEncoder().encode(s).length;
		expect(out?.flow?.definition).toEqual({ name: 'Orders', nodes: [{ id: 'join' }] });
		expect(out?.flow?.node_id).toBe('join');
		expect(out?.flow?.problems).toHaveLength(200);
		expect(out?.flow?.problems[0]).toEqual({ node_id: 'join', path: '/config/left_key', message: 'required' });
		// 33 two-byte characters are 66 bytes, past the 64 a node id may have.
		const long = out!.flow!.problems[1];
		expect(long.node_id).toBeUndefined();
		expect(bytes(long.path)).toBe(1024);
		expect(long.message).toBe('é'.repeat(2048));
		expect(readRequest({ prompt: 'x', flow: { definition: {}, node_id: 'é'.repeat(33) } })?.flow).toEqual({ definition: {}, problems: [] });
	});

	it('forwards the prompt without a flow past 256 KiB, and refuses a flow with no definition', () => {
		expect(readRequest({ prompt: 'x', flow: { definition: { description: 'é'.repeat(130 << 10) } } })).toEqual({ prompt: 'x' });
		expect(readRequest({ prompt: 'x', flow: { node_id: 'join' } })).toBeNull();
		expect(readRequest({ prompt: 'x', flow: { definition: [] } })).toBeNull();
	});
});
