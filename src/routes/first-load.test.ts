// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ page: { data: {} as Record<string, unknown>, route: { id: null } } }));
vi.mock('$app/state', () => state);
vi.mock('$app/navigation', () => ({ onNavigate: () => {} }));
vi.mock('$app/paths', () => ({ asset: (path: string) => path }));

import Harness from './tab-title-harness.test.svelte';
import { firstLoad } from '#lib/progressive.svelte.ts';

afterEach(() => {
	cleanup();
	firstLoad.done = false;
});

describe('the root layout', () => {
	it('marks the first page as hydrated once it mounts, so later pages draw long lists in slices', () => {
		expect(firstLoad.done).toBe(false);
		render(Harness, { props: { title: 'Tenants' } });
		expect(firstLoad.done).toBe(true);
	});
});
