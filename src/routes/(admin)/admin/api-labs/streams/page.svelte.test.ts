// @vitest-environment jsdom
import { render, cleanup } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

import StreamsLab from './+page.svelte';
import { headingsRepeatingTab, outlineSkips } from '#lib/test-outline.ts';

afterEach(cleanup);

function said(c: HTMLElement): string {
	return (c.textContent ?? '').replace(/\s+/g, ' ');
}

const props = () => ({ data: { user: { roles: ['admin'] } } as never });

describe('the Streams lab', () => {
	it('opens the stream lab under its own tab', () => {
		const { getByRole } = render(StreamsLab, { props: props() });
		expect(getByRole('tab', { name: 'Streams' }).getAttribute('aria-selected')).toBe('true');
	});

	// There is no sandbox on any lab, so every tab says so.
	it('keeps the no-sandbox warning', () => {
		const { container } = render(StreamsLab, { props: props() });
		expect(said(container)).toContain('a write changes data and a delete removes it');
	});
});

// The tab strip names the open view, so no heading under it says it again.
describe('the open tab', () => {
	it('is named once, by the tab', () => {
		const { container } = render(StreamsLab, { props: props() });
		expect(headingsRepeatingTab(container)).toEqual([]);
		expect(outlineSkips(container)).toEqual([]);
	});
});
