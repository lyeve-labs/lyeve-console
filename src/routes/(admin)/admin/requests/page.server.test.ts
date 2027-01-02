import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isHttpError } from '@sveltejs/kit';
import { ApiError } from '@lyeve-labs/client';

const EMPLOYEE = { id: 'u1', email: 'ana@example.com', roles: ['editor'] };
const session = vi.hoisted(() => ({ user: null as unknown, post: vi.fn() }));
vi.mock('#lib/server/authz.ts', () => ({
	loadUser: vi.fn(async () => session.user),
	requireUser: vi.fn(async () => session.user),
	authedClient: vi.fn(() => ({ post: session.post })),
}));

import { actions, load } from './+page.server';
import { REQUEST_FIELDS, REQUEST_TYPES, type RequestType } from './request-types';

const COMPLETE: Record<RequestType, Record<string, string>> = {
	time_off_request: { starts_on: '2027-02-01', ends_on: '2027-02-05', kind: 'vacation', note: 'Family trip' },
	expense_request: {
		amount: '12.50',
		currency: 'USD',
		spent_on: '2027-01-10',
		description: 'Train ticket',
		receipt_url: 'https://example.com/r.pdf',
	},
	equipment_request: { item: 'Monitor', reason: 'Second screen', needed_by: '2027-03-01', estimated_cost: '300' },
	access_request: { system: 'Payroll', access_level: 'read', reason: 'Month end', until: '2027-04-01' },
};

async function send(type: string, values: Record<string, string>) {
	const form = new FormData();
	form.set('request_type', type);
	for (const [name, value] of Object.entries(values)) form.set(name, value);
	const answer = await actions.default({ request: { formData: async () => form } } as never);
	return answer as { status?: number; data?: Record<string, unknown>; sent?: boolean };
}

const refusal = (status: number, body: Record<string, unknown>) =>
	new ApiError(status, String(body.error ?? status), body);

beforeEach(() => {
	session.user = EMPLOYEE;
	session.post.mockReset().mockResolvedValue({ id: 'e1' });
});

describe('opening the page', () => {
	it.each(['editor', 'admin', 'super_admin'])('admits %s', async (role) => {
		session.user = { ...EMPLOYEE, roles: [role] };
		await expect(load({} as never)).resolves.toEqual({});
	});

	it('refuses a role the content API takes no write from', async () => {
		session.user = { ...EMPLOYEE, roles: ['viewer'] };
		const threw = await Promise.resolve(load({} as never)).catch((e: unknown) => e);
		expect(isHttpError(threw, 403)).toBe(true);
	});
});

describe('sending a request', () => {
	it.each(REQUEST_TYPES.map((t) => t.value))('writes a %s to its own content type', async (type) => {
		expect(await send(type, COMPLETE[type])).toEqual({ sent: true });
		expect(session.post).toHaveBeenCalledExactlyOnceWith(`/api/v1/content/${type}`, {
			data: { ...COMPLETE[type], requester_email: 'ana@example.com', request_state: 'submitted' },
		});
		// Every field the form shows is in the example above.
		expect(Object.keys(COMPLETE[type]).sort()).toEqual(REQUEST_FIELDS[type].map((f) => f.name).sort());
	});

	it('takes who asked and the state from the server, whatever the form carries', async () => {
		await send('equipment_request', {
			item: 'Monitor',
			requester_email: 'someone.else@example.com',
			request_state: 'approved',
			tenant_id: 'other',
		});
		expect(session.post.mock.calls[0][1]).toEqual({
			data: { item: 'Monitor', requester_email: 'ana@example.com', request_state: 'submitted' },
		});
	});

	it('leaves out what was left empty', async () => {
		await send('expense_request', { amount: '5', description: 'Tea', currency: ' ', spent_on: '', receipt_url: '' });
		expect(Object.keys(session.post.mock.calls[0][1].data).sort()).toEqual([
			'amount',
			'description',
			'request_state',
			'requester_email',
		]);
	});
});

describe('what the form refuses before sending', () => {
	it.each(REQUEST_TYPES.map((t) => t.value))('asks for the required fields of a %s and keeps the input', async (type) => {
		const answer = await send(type, {});
		expect(answer.status).toBe(400);
		expect(Object.keys(answer.data?.fields as object).sort()).toEqual(
			REQUEST_FIELDS[type].filter((f) => f.required).map((f) => f.name).sort(),
		);
		expect(answer.data?.type).toBe(type);
		expect(session.post).not.toHaveBeenCalled();
	});

	it.each([
		['time_off_request', 'starts_on', '2027-02-30'],
		['time_off_request', 'ends_on', '2027-01-31'],
		['time_off_request', 'kind', 'sabbatical'],
		['expense_request', 'amount', '12,50'],
		['expense_request', 'amount', '-1'],
		['expense_request', 'amount', '1.005'],
		['expense_request', 'receipt_url', 'javascript:alert(1)'],
		['access_request', 'access_level', 'owner'],
	] as const)('marks a %s whose %s is %s', async (type, field, value) => {
		const answer = await send(type, { ...COMPLETE[type], [field]: value });
		expect(answer.status).toBe(400);
		expect(Object.keys(answer.data?.fields as object)).toEqual([field]);
		expect((answer.data?.values as Record<string, string>)[field]).toBe(value);
		expect(session.post).not.toHaveBeenCalled();
	});

	it('refuses a content type that is not a request', async () => {
		const answer = await send('posts', { title: 'x' });
		expect(answer.status).toBe(400);
		expect(session.post).not.toHaveBeenCalled();
	});
});

describe('what the engine refuses', () => {
	const values = COMPLETE.expense_request;

	it('puts a 422 beside the field it names, under the label the reader sees', async () => {
		session.post.mockRejectedValue(
			refusal(422, { errors: [{ field: 'amount', message: 'amount holds at most 12 digits' }] }),
		);
		const answer = await send('expense_request', values);
		expect(answer.status).toBe(422);
		expect(answer.data).toEqual({
			type: 'expense_request',
			values,
			error: 'Check the highlighted fields.',
			fields: { amount: 'Amount holds at most 12 digits' },
		});
	});

	it.each([
		['the API message when it carries a code', { code: 'validation.too_long' }, 'Enter a shorter text.'],
		['the console sentence when it carries none', {}, 'Check this value.'],
	])('puts a 400 beside the field it names, with %s', async (_case, extra, shown) => {
		session.post.mockRejectedValue(refusal(400, { error: 'Enter a shorter text.', field: 'description', ...extra }));
		const answer = await send('expense_request', values);
		expect(answer.data?.fields).toEqual({ description: shown });
		expect(answer.data?.values).toEqual(values);
	});

	it('never shows the name of a field the form does not have', async () => {
		session.post.mockRejectedValue(
			refusal(422, { errors: [{ field: 'requester_email', message: 'requester_email must be an email' }] }),
		);
		const answer = await send('expense_request', values);
		expect(answer.data?.error).toBe('Could not send your request. Try again.');
		expect(answer.data?.values).toEqual(values);
	});

	it.each([
		[403, 'Your role cannot send this request. Ask an administrator.'],
		[404, 'This kind of request is not set up yet. Ask an administrator.'],
	])('says what a %i means and keeps the input', async (status, message) => {
		session.post.mockRejectedValue(refusal(status, { error: 'forbidden', code: 'X' }));
		expect(await send('expense_request', values)).toMatchObject({
			status,
			data: { type: 'expense_request', values, error: message },
		});
	});

	it.each([
		['a 503', refusal(503, { error: 'pq: connection refused' })],
		['a dropped connection', new TypeError('fetch failed')],
	])('keeps the input on %s and shows no transport text', async (_what, failure) => {
		session.post.mockRejectedValue(failure);
		const answer = await send('expense_request', values);
		expect(answer).toMatchObject({ status: 503, data: { type: 'expense_request', values } });
		expect(answer.data?.error).toMatch(/^Could not confirm that your request was sent\./);
	});
});
