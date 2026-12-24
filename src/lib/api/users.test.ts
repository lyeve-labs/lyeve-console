import { describe, expect, it, vi } from 'vitest';
import type { HttpClient } from '@lyeve-labs/client';
import { accountCreatedText, passkeysRemovedText, setUserPassword, waitingAccountIds } from './users';

describe('setUserPassword', () => {
	it('puts the password to the account under the admin users routes', async () => {
		const put = vi.fn(async () => ({ id: 'u1', email: 'a@b.co', roles: ['editor'] }));
		const client = { put } as unknown as HttpClient;

		const user = await setUserPassword('u1', 'correct horse battery', client);

		expect(put).toHaveBeenCalledWith('/api/admin/users/u1/password', {
			password: 'correct horse battery',
			remove_passkeys: true,
		});
		expect(user.email).toBe('a@b.co');
	});

	// An id is a path segment, so one carrying a slash or a space has to be
	// escaped or the route it lands on is not the one asked for.
	it('escapes the id into its path segment', async () => {
		const put = vi.fn(async () => ({}));
		const client = { put } as unknown as HttpClient;

		await setUserPassword('a/b c', 'pw', client);

		expect(put).toHaveBeenCalledWith('/api/admin/users/a%2Fb%20c/password', { password: 'pw', remove_passkeys: true });
	});

	// The engine's refusal is the only thing that says what to change, so
	// the client passes it through untouched rather than wrapping it.
	it('keeps the passkeys when asked to', async () => {
		const put = vi.fn(async () => ({}));
		const client = { put } as unknown as HttpClient;

		await setUserPassword('u1', 'correct horse battery', client, false);

		expect(put).toHaveBeenCalledWith('/api/admin/users/u1/password', {
			password: 'correct horse battery',
			remove_passkeys: false,
		});
	});

	it('lets the engine refusal through', async () => {
		const refused = new Error('password must be at least 12 characters');
		const client = { put: vi.fn(async () => { throw refused; }) } as unknown as HttpClient;

		await expect(setUserPassword('u1', 'short', client)).rejects.toBe(refused);
	});
});

describe('passkeysRemovedText', () => {
	it('says how many passkeys a reset removed, and nothing when it removed none', () => {
		expect(passkeysRemovedText(0)).toBe('');
		expect(passkeysRemovedText(undefined)).toBe('');
		expect(passkeysRemovedText(1)).toBe('1 passkey was removed.');
		expect(passkeysRemovedText(3)).toBe('3 passkeys were removed.');
	});
});

describe('accountCreatedText', () => {
	it('names the account and the address it signs in at', () => {
		expect(accountCreatedText('ada@example.com', 'https://cms.example.com')).toBe(
			'Created ada@example.com. They sign in at https://cms.example.com/login.'
		);
	});

	it('carries the tenant in the address when it is not the default one', () => {
		expect(accountCreatedText('ada@example.com', 'https://cms.example.com', 'acme')).toBe(
			'Created ada@example.com. They sign in at https://cms.example.com/login?tenant=acme.'
		);
		expect(accountCreatedText('ada@example.com', 'https://cms.example.com', 'default')).toBe(
			'Created ada@example.com. They sign in at https://cms.example.com/login.'
		);
	});
});

describe('waitingAccountIds', () => {
	it('reads the ids the sign-in plugin lists as waiting', async () => {
		const get = vi.fn(async () => ({ data: [{ id: 'u1', email: 'pat@acme.example' }, { id: 'u2' }], total_count: 2 }));
		expect(await waitingAccountIds({ get } as unknown as HttpClient)).toEqual(['u1', 'u2']);
		expect(get).toHaveBeenCalledExactlyOnceWith('/api/admin/oauth-waiting-accounts?limit=500&offset=0');
	});

	it('reads the next page when more accounts wait than one page holds', async () => {
		const ids = Array.from({ length: 501 }, (_, i) => `u${i}`);
		const get = vi
			.fn()
			.mockResolvedValueOnce({ data: ids.slice(0, 500).map((id) => ({ id })), total_count: 501 })
			.mockResolvedValueOnce({ data: [{ id: 'u500' }], total_count: 501 });

		expect(await waitingAccountIds({ get } as unknown as HttpClient)).toEqual(ids);
		expect(get).toHaveBeenCalledTimes(2);
		expect(get).toHaveBeenLastCalledWith('/api/admin/oauth-waiting-accounts?limit=500&offset=500');
	});

	it('stops at a page with no rows when the count says more remain', async () => {
		const page = Array.from({ length: 500 }, (_, i) => ({ id: `u${i}` }));
		const get = vi.fn().mockResolvedValueOnce({ data: page, total_count: 2000 }).mockResolvedValue({ data: [], total_count: 2000 });

		expect(await waitingAccountIds({ get } as unknown as HttpClient)).toHaveLength(500);
		expect(get).toHaveBeenCalledTimes(2);
	});

	it('stops after twenty pages when the count never holds', async () => {
		const page = Array.from({ length: 500 }, (_, i) => ({ id: `u${i}` }));
		const get = vi.fn(async () => ({ data: page, total_count: 1_000_000 }));

		await waitingAccountIds({ get } as unknown as HttpClient);
		expect(get).toHaveBeenCalledTimes(20);
	});

	it('fails when a later page fails', async () => {
		const page = Array.from({ length: 500 }, (_, i) => ({ id: `u${i}` }));
		const down = new Error('database error');
		const get = vi.fn().mockResolvedValueOnce({ data: page, total_count: 501 }).mockRejectedValueOnce(down);

		await expect(waitingAccountIds({ get } as unknown as HttpClient)).rejects.toBe(down);
	});

	it('reads no id from an answer without a list', async () => {
		const get = vi.fn(async () => ({}));
		expect(await waitingAccountIds({ get } as unknown as HttpClient)).toEqual([]);
	});
});
