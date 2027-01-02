import { describe, it, expect, vi } from 'vitest';
import type { HttpClient } from '@lyeve-labs/client';
import { applyMigrations, dismissMigration, pendingMigrations, retryMigration } from './migrate';

/** A client whose two verbs are spies, answering with whatever the case gives them. */
function client(answer: unknown): HttpClient {
	return {
		get: vi.fn(async () => answer),
		post: vi.fn(async () => answer),
	} as unknown as HttpClient;
}

describe('pendingMigrations', () => {
	it('reads the count off the engine answer', async () => {
		const c = client({ pending: 4 });

		expect((await pendingMigrations(c)).pending).toBe(4);
		expect(c.get).toHaveBeenCalledWith('/api/admin/migrate');
	});

	it('carries zero through as zero', async () => {
		expect((await pendingMigrations(client({ pending: 0 }))).pending).toBe(0);
	});

	/*
	 * Absent is not zero. Zero paints the header chip green and states that the
	 * database matches the schemas, which is a claim about an answer nobody got.
	 */
	it('reports an unreadable count as unknown', async () => {
		expect((await pendingMigrations(client({}))).pending).toBeNull();
		expect((await pendingMigrations(client(null))).pending).toBeNull();
		expect((await pendingMigrations(client({ pending: '2' }))).pending).toBeNull();
		expect((await pendingMigrations(client({ pending: Number.NaN }))).pending).toBeNull();
	});

	// The header asks before it applies, and it can only ask about what it read.
	it('reads the queued statements, keeping only well-formed ones', async () => {
		const drop = { schema_name: 'posts', description: 'drop column _posts.title' };
		const read = await pendingMigrations(client({ pending: 1, items: [drop, { schema_name: 3 }, null] }));

		expect(read.items).toEqual([drop]);
		expect((await pendingMigrations(client({ pending: 0 }))).items).toEqual([]);
	});

	it('reads the statements that failed, keeping only well-formed ones', async () => {
		const drop = { schema_name: 'posts', version: 3, description: 'drop column _posts.title' };
		const read = await pendingMigrations(
			client({ pending: 0, items: [], failed: [drop, { schema_name: 'posts', description: 'no version' }, null] })
		);

		expect(read.failed).toEqual([drop]);
	});

	// An empty list would say that none failed, which such an engine never said.
	it('leaves the failed list out when the engine sends none', async () => {
		expect((await pendingMigrations(client({ pending: 0, items: [] }))).failed).toBeUndefined();
	});

	it('lets a refusal reach the caller, who decides what it means', async () => {
		const c = {
			get: vi.fn(async () => {
				throw new Error('503 database unavailable');
			}),
		} as unknown as HttpClient;

		await expect(pendingMigrations(c)).rejects.toThrow('503 database unavailable');
	});
});

describe('applyMigrations', () => {
	it('posts to the apply endpoint and answers with how many ran', async () => {
		const c = client({ applied: 2 });

		expect(await applyMigrations(c)).toBe(2);
		expect(c.post).toHaveBeenCalledWith('/api/admin/migrate/apply', undefined);
	});

	it('sends no body, because the endpoint takes none', async () => {
		const c = client({ applied: 0 });

		await applyMigrations(c);

		expect((c.post as ReturnType<typeof vi.fn>).mock.calls[0][1]).toBeUndefined();
	});

	it('throws the engine refusal so the action can relay its message', async () => {
		const c = {
			post: vi.fn(async () => {
				throw new Error('migration 059 failed');
			}),
		} as unknown as HttpClient;

		await expect(applyMigrations(c)).rejects.toThrow('migration 059');
	});
});

describe('a decision about a failed statement', () => {
	it.each([
		[retryMigration, 'retry'],
		[dismissMigration, 'dismiss'],
	])('names the statement in the path', async (decide, verb) => {
		const c = client(undefined);

		await decide(c, 'blog posts', 3);

		expect(c.post).toHaveBeenCalledWith(`/api/admin/migrate/failed/blog%20posts/3/${verb}`, undefined);
	});
});
