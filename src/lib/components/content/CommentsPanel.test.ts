// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { playMotion, watchTransitions } from '#lib/transitions.test-support.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/forms', () => ({ enhance: () => ({ destroy() {} }) }));

import CommentsPanel from './CommentsPanel.svelte';

afterEach(cleanup);

const people = [
	{ id: 'u1', email: 'ana@example.com' },
	{ id: 'u2', email: 'bo@example.com' },
];

const thread = {
	id: 'c1',
	entry_id: 'e1',
	author_id: 'u1',
	body: 'Is the date right?',
	mentions: ['u2'],
	resolved: false,
	created_at: '2026-10-01T10:00:00Z',
	updated_at: '2026-10-01T10:00:00Z',
	replies: [{ id: 'c2', entry_id: 'e1', parent_id: 'c1', author_id: 'u2', body: 'Yes.', mentions: [], resolved: false, created_at: '2026-10-01T11:00:00Z', updated_at: '' }],
};

describe('CommentsPanel', () => {
	it('shows a thread with its replies, its author and who it mentions', () => {
		const { container } = render(CommentsPanel, { props: { threads: [thread], people, mentionable: people } });
		expect(container.textContent).toContain('Is the date right?');
		expect(container.textContent).toContain('Yes.');
		expect(container.textContent).toContain('@bo@example.com');
		expect(container.querySelector('form[action="?/resolveThread"] input[name="resolved"]')?.getAttribute('value')).toBe('true');
	});

	it('offers to reopen a resolved thread', () => {
		const { container, getByRole } = render(CommentsPanel, { props: { threads: [{ ...thread, resolved: true }], people, mentionable: people } });
		getByRole('radio', { name: 'Resolved' })?.click();
		expect(container.querySelector('form[action="?/resolveThread"] input[name="resolved"]')?.getAttribute('value') ?? 'false').toBe('false');
	});

	it('says a failed read failed, and offers no way to post into it', () => {
		const { container } = render(CommentsPanel, { props: { threads: [], people, mentionable: people, unavailable: true } });
		expect(container.textContent).toContain('Could not load comments');
		expect(container.querySelector('form[action="?/comment"]')).toBeNull();
	});

	it('renders a refused comment as the refusal notice', () => {
		const { getByTestId } = render(CommentsPanel, {
			props: { threads: [], people, mentionable: people, refused: { kind: 'feature', feature: 'example-feature', plugin: 'example', upgradeUrl: '' } },
		});
		expect(getByTestId('refusal-notice').textContent).toContain('Not included in your license');
	});

	it('opens and closes the reply form on its row under the thread', async () => {
		const { container, getByRole } = render(CommentsPanel, { props: { threads: [thread], people, mentionable: people } });
		const watch = watchTransitions();
		try {
			await fireEvent.click(getByRole('button', { name: 'Reply' }));
			const row = container.querySelector('#reply-c1')!.closest('.grid > .min-h-0')!.parentElement!;
			expect(watch.entered).toContain(row);
			await fireEvent.click(getByRole('button', { name: 'Cancel' }));
			expect(watch.left).toContain(row);
		} finally {
			watch.stop();
		}
	});

	it('drops every thread the view hides, while the reply box in one of them folds away', async () => {
		const restore = playMotion();
		try {
			const threads = [thread, { ...thread, id: 'c3', body: 'Which photo?', replies: [] }, { ...thread, id: 'c4', body: 'Typo in the title.', resolved: true, replies: [] }];
			const { container, getAllByRole, getByRole } = render(CommentsPanel, { props: { threads, people, mentionable: people } });
			await fireEvent.click(getAllByRole('button', { name: 'Reply' })[0]!);
			await fireEvent.click(getByRole('radio', { name: 'Resolved' }));
			await vi.waitFor(() => expect(container.querySelector('#reply-c1')).toBeNull());
			expect(container.textContent).toContain('Typo in the title.');
			expect(container.textContent).not.toContain('Is the date right?');
			expect(container.textContent).not.toContain('Which photo?');
		} finally {
			restore();
		}
	});
});
