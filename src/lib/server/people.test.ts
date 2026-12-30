import { describe, expect, it, vi } from 'vitest';
import { ApiError, type HttpClient } from '@lyeve-labs/client';
import { listPeople, reviewAccounts } from './people';

function client(get: (url: string) => Promise<unknown>): HttpClient {
	return { get: vi.fn(get) } as unknown as HttpClient;
}

describe('listPeople', () => {
	it('reads the bare array the engine answers', async () => {
		const out = await listPeople(
			client(async () => [{ id: 'u1', email: 'a@example.com', roles: ['editor'], tenant_id: 't1' }]),
		);
		expect(out).toEqual([{ id: 'u1', email: 'a@example.com', tenant_id: 't1' }]);
	});

	it('reads an enveloped answer and drops rows with no email', async () => {
		const out = await listPeople(client(async () => ({ data: [{ id: 'u1', email: 'a@example.com' }, { id: 'u2' }] })));
		expect(out).toEqual([{ id: 'u1', email: 'a@example.com', tenant_id: '' }]);
	});

	it('answers none to a caller the engine refuses', async () => {
		const out = await listPeople(
			client(async () => {
				throw new ApiError(403, 'forbidden', {});
			}),
		);
		expect(out).toEqual([]);
	});
});

describe('reviewAccounts', () => {
	const setup = { id: 'setup', email: 'setup@example.com', tenant_id: '' };
	const ana = { id: 'ana', email: 'ana@example.com', tenant_id: 'default' };
	const people = Promise.resolve([setup, { id: 'bo', email: 'bo@example.com', tenant_id: 'globex' }]);

	it('adds the accounts of no tenant in the default tenant', async () => {
		expect(await reviewAccounts(people, Promise.resolve('default'), Promise.resolve([ana]))).toEqual([setup, ana]);
	});

	it('leaves them out in any other tenant', async () => {
		expect(await reviewAccounts(people, Promise.resolve('acme'), Promise.resolve([ana]))).toEqual([ana]);
	});
});
