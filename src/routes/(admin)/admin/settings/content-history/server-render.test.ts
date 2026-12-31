import { render } from 'svelte/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('$app/forms', () => ({ enhance: () => ({ destroy() {} }) }));
vi.mock('$app/state', () => ({ page: { url: new URL('http://localhost/admin/settings/content-history') } }));

import Page from './+page.svelte';

const STORED = {
	history_mode: 'selected',
	schemas: ['article'],
	keep_days: 14,
	keep_versions: 20,
	activity_enabled: false,
	activity_keep_days: 60,
};

function drawn(settings: Record<string, unknown>): string {
	const data = {
		settings: { ok: true, value: { settings, locked: [], env: { history: 'console', activity: 'console' } } },
		usage: { ok: false, gate: { state: 'absent' } },
		schemas: { ok: true, value: [{ name: 'article', label: 'Articles' }] },
		readsOlder: true,
	};
	return render(Page, { props: { data, form: null } as never }).body;
}

/** The value of a number box in the markup, or null when it is not drawn. */
function valueOf(html: string, id: string): string | null {
	const tag = html.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`))?.[0];
	return tag?.match(/value="([^"]*)"/)?.[1] ?? null;
}

// A box that opens once the page has loaded pushes what is below it down.
describe('the content history settings as the server draws them', () => {
	it('opens the boxes of the limits a tenant stored, with their values', () => {
		const html = drawn(STORED);
		expect(['keep-days', 'keep-versions', 'activity-keep-days'].map((id) => valueOf(html, id))).toEqual(['14', '20', '60']);
		expect(html).toContain('Content types that keep history');
	});

	it('draws no box for a tenant that keeps everything', () => {
		const html = drawn({ ...STORED, history_mode: 'all', keep_days: 0, keep_versions: 0, activity_keep_days: 0 });
		for (const id of ['keep-days', 'keep-versions', 'activity-keep-days']) expect(html).not.toContain(`id="${id}"`);
		expect(html).not.toContain('Content types that keep history');
	});
});
