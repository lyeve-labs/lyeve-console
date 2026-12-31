// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type HttpClient } from '@lyeve-labs/client';

vi.mock('$app/forms', () => ({ enhance: () => ({ destroy() {} }) }));

import AddToRelease from '#lib/components/content/AddToRelease.svelte';
import { loadReleases, loadReview } from './entry-panels';

afterEach(cleanup);

const ENTRY = 'e1e1e1e1-0000-4000-8000-000000000000';
const open = [
	{ id: 'r1', name: 'Spring', status: 'draft' },
	{ id: 'r2', name: 'Summer', status: 'scheduled' },
];

/** A client whose release list answers `held` for the narrowed read and every open release otherwise. */
function client(held: Record<string, unknown>): HttpClient {
	return {
		get: vi.fn(async (path: string) => (path.includes('entry_id=') ? held : { data: open })),
	} as unknown as HttpClient;
}

async function drawn(held: Record<string, unknown>) {
	const releases = await loadReleases(client(held), ENTRY);
	if (!releases) throw new Error('the releases read as not served');
	render(AddToRelease, { props: { releases: releases.open, holding: releases.holding } });
	return releases;
}

describe('the release card on an engine without the entry filter', () => {
	it('names no release as holding the entry when the answer does not repeat the entry', async () => {
		const releases = await drawn({ data: open });
		expect(releases.holding).toEqual([]);
		expect(screen.queryByText(/^In (a release|\d+ releases):/)).toBeNull();
		expect(screen.queryByRole('link', { name: 'Spring' })).toBeNull();
		expect(screen.queryByRole('link', { name: 'Summer' })).toBeNull();
	});

	it('names the releases holding the entry when the answer repeats it', async () => {
		await drawn({ entry_id: ENTRY.toUpperCase(), data: [open[0]] });
		expect(screen.getByText(/In a release:/)).toBeTruthy();
		expect(screen.getByRole('link', { name: 'Spring' }).getAttribute('href')).toBe('/admin/releases/r1');
		expect(screen.queryByRole('link', { name: 'Summer' })).toBeNull();
	});
});

describe('the review of an entry that could not be read', () => {
	const review = (failure: unknown) =>
		loadReview({ get: vi.fn(async () => Promise.reject(failure)) } as unknown as HttpClient, ENTRY, true, { id: 'u1', roles: ['editor'] });

	it.each([
		['an outage', new ApiError(503, 'down', {}), { state: 'unavailable' }],
		['an engine that was not reached', new TypeError('fetch failed'), { state: 'unavailable' }],
		['a refusal for the request rate', new ApiError(429, 'slow down', {}), { state: 'busy' }],
		['a role that may not read it', new ApiError(403, 'forbidden', {}), { state: 'forbidden' }],
		['any other failure', new ApiError(500, 'boom', {}), { state: 'error', message: 'Could not load the review.' }],
	])('names %s', async (_what, failure, gate) => {
		expect((await review(failure))?.gate).toEqual(gate);
	});

	it('reads a 404 as an entry under no review', async () => {
		expect(await review(new ApiError(404, 'not found', {}))).toMatchObject({ assignment: null, gate: null });
	});
});
