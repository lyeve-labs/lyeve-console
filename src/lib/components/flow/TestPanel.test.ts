// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TestPanel from './TestPanel.svelte';
import { fixtureRun } from '#lib/flow/fixtures.ts';

afterEach(cleanup);

function setup(isTest: boolean) {
	return render(TestPanel, {
		props: {
			triggerJSON: '{}',
			live: false,
			untilNode: '',
			nodeOptions: [],
			contributed: false,
			error: '',
			testing: false,
			run: { ...fixtureRun, is_test: isTest },
			focus: null,
			onrun: vi.fn(),
		},
	});
}

describe('TestPanel', () => {
	it('offers Run again after a test run', () => {
		expect(setup(true).queryByRole('button', { name: 'Run again' })).not.toBeNull();
	});

	it('offers no Run again after a live run, because it would start a test of the draft instead', () => {
		expect(setup(false).queryByRole('button', { name: 'Run again' })).toBeNull();
	});
});
