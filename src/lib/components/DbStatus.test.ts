// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionResult, SubmitFunction } from '$app/forms';

const nav = vi.hoisted(() => ({ refreshAll: vi.fn(async () => {}), invalidate: vi.fn(async (_dep: string) => {}) }));
vi.mock('$app/navigation', () => nav);

/*
 * enhance is mocked to hand back the submit function the component gave it.
 * Driving that directly exercises what the component does with each kind of
 * ActionResult without a real submission, which in jsdom would need the whole
 * router.
 */
const forms = vi.hoisted(() => ({ submits: [] as SubmitFunction[] }));
vi.mock('$app/forms', () => ({
	enhance: (_el: HTMLFormElement, fn?: SubmitFunction) => {
		if (fn) forms.submits.push(fn);
		return { destroy: () => {} };
	},
}));

import DbStatus from './DbStatus.svelte';
import { SIGN_IN_AGAIN } from '#lib/session.ts';
import { pageServed } from '#lib/served.test-support.ts';

/** Queued statements, in the shape the engine lists them. */
const queue = [
	{ schema_name: 'posts', description: 'drop column _posts.title' },
	{ schema_name: 'posts', description: 'clear column _posts.body for tenant acme' },
	{ schema_name: 'pages', description: 'add column _pages.slug' },
];

beforeEach(() => {
	forms.submits = [];
	nav.refreshAll.mockClear();
	nav.invalidate.mockClear();
	pageServed(true);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

/** Runs the captured submit function and hands it one action result. */
async function submit(result: ActionResult, form = 0): Promise<void> {
	const done = (await forms.submits[form]({ cancel: vi.fn() } as never)) as (arg: { result: ActionResult }) => Promise<void>;
	await done({ result });
}

const ENDED = [
	['a redirect', { type: 'redirect', status: 303, location: '/login?ended=1' }],
	['a 401', { type: 'error', error: { status: 401, message: 'Your session ended. Sign in again.' } }],
] as const;

describe('DbStatus', () => {
	// A read belongs in `load` and a write in a form action, so the script here
	// makes no call of its own.
	it('asks the engine for nothing of its own', async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);

		render(DbStatus, { props: { pending: 3, redirectTo: '/admin/media' } });

		await waitFor(() => expect(screen.getByTestId('db-status')).toBeTruthy());
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('reports a database that matches the schemas', () => {
		render(DbStatus, { props: { pending: 0, redirectTo: '/admin' } });

		expect(screen.getByRole('img', { name: 'No migrations waiting.' })).toBeTruthy();
		expect(screen.queryByRole('button')).toBeNull();
		expect(document.querySelector('form')).toBeNull();
	});

	it('says the count is unknown when the shell got no answer', () => {
		// Reading no answer as zero would claim the database is in step with a
		// server that has not spoken.
		render(DbStatus, { props: { pending: null, redirectTo: '/admin' } });

		expect(screen.getByRole('img', { name: 'Could not check for migrations.' })).toBeTruthy();
		expect(screen.queryByRole('img', { name: 'No migrations waiting.' })).toBeNull();
	});

	it('makes the pending count the control that clears it', () => {
		// The count and the action are one thing, not a label pointing at a
		// control somewhere else.
		render(DbStatus, { props: { pending: 3, redirectTo: '/admin/media?limit=25' } });

		const button = screen.getByTestId('db-status');
		expect(button.textContent).toContain('3 pending');
	});

	// The header of a phone has room for the icon and the count. With the word
	// beside them the row ran over the button that opens the navigation.
	it.each([
		['pending', { pending: 12 }, '12 pending migrations'],
		['failed', { pending: 0, failed: [{ schema_name: 'posts', version: 3, description: 'drop column _posts.title' }] }, '1 failed migration'],
	])('keeps the word %s for a screen reader alone on a phone', (word, props, name) => {
		render(DbStatus, { props: { ...props, redirectTo: '/admin' } });

		const button = screen.getByRole('button', { name });
		const hidden = within(button).getByText(word);
		expect(hidden.className.split(' ')).toEqual(expect.arrayContaining(['sr-only', 'sm:not-sr-only']));
	});

	it('caps a long count on a phone and names the whole count to a screen reader', () => {
		render(DbStatus, { props: { pending: 1200, redirectTo: '/admin' } });

		const button = screen.getByRole('button', { name: '1,200 pending migrations' });
		expect(within(button).getByText('99+').className).toBe('sm:hidden');
		// With the wider padding, 99+ still pushes the row over the navigation button.
		expect(button.className.split(' ')).toContain('max-sm:px-2');
	});

	/*
	 * The queue holds every tenant's pending drops on the tables they share, and
	 * a dropped column takes its data with it. One click on a header chip that
	 * reads as a status badge applied all of it.
	 */
	it('asks before applying, naming every queued statement', async () => {
		render(DbStatus, { props: { pending: 3, items: queue, redirectTo: '/admin' } });

		const chip = screen.getByTestId('db-status');
		expect(chip.getAttribute('type')).toBe('button');
		expect(document.querySelector('form')).toBeNull();

		await fireEvent.click(chip);

		const dialog = screen.getByRole('dialog');
		for (const item of queue) expect(within(dialog).getByText(item.description)).toBeTruthy();
		const drop = within(dialog).getByText('drop column _posts.title').closest('li') as HTMLElement;
		expect(within(drop).getByText('Destroys data')).toBeTruthy();
		const clear = within(dialog).getByText('clear column _posts.body for tenant acme').closest('li') as HTMLElement;
		expect(within(clear).getByText('Destroys data')).toBeTruthy();
		const add = within(dialog).getByText('add column _pages.slug').closest('li') as HTMLElement;
		expect(within(add).queryByText('Destroys data')).toBeNull();
		expect(within(dialog).getByRole('button', { name: /apply/i }).getAttribute('type')).toBe('submit');
		expect(forms.submits).toHaveLength(1);
	});

	// The write is a form action, and the post carries the page to come back to
	// and the queue the dialog listed, which the action checks before applying.
	it('applies through the form action rather than a fetch', async () => {
		render(DbStatus, { props: { pending: 3, items: queue, redirectTo: '/admin/media?limit=25' } });
		await fireEvent.click(screen.getByTestId('db-status'));

		const form = document.querySelector('form');
		expect(form?.getAttribute('method')).toBe('POST');
		expect(form?.getAttribute('action')).toBe('/admin?/applyMigrations');

		const back = form?.querySelector('input[name="redirectTo"]') as HTMLInputElement;
		expect(back.value).toBe('/admin/media?limit=25');
		const expected = form?.querySelector('input[name="expected"]') as HTMLInputElement;
		expect(JSON.parse(expected.value)).toEqual(queue.map((item) => item.description));
	});

	// A queue that moved since the list was read is refused, and the list is read again.
	it('reads the queue again when the action says it changed', async () => {
		render(DbStatus, { props: { pending: 1, items: queue.slice(0, 1), redirectTo: '/admin' } });
		await fireEvent.click(screen.getByTestId('db-status'));

		await submit({ type: 'failure', status: 409, location: '/admin', data: { error: 'The queue changed since it was listed. Review it again.' } });

		await waitFor(() => expect(screen.getByText('The queue changed since it was listed. Review it again.')).toBeTruthy());
		expect(nav.invalidate).toHaveBeenCalledWith('app:migrations');
	});

	it('keeps the page under the dialog when a refused apply finds it not served', async () => {
		pageServed(false);
		render(DbStatus, { props: { pending: 1, redirectTo: '/admin' } });
		await fireEvent.click(screen.getByTestId('db-status'));

		await submit({ type: 'failure', status: 400, location: '/admin', data: { error: 'migration 059 failed' } });

		await waitFor(() => expect(screen.getByText('migration 059 failed')).toBeTruthy());
		expect(nav.invalidate).not.toHaveBeenCalled();
	});

	it('names the failure rather than falling silent', async () => {
		render(DbStatus, { props: { pending: 1, redirectTo: '/admin' } });
		await fireEvent.click(screen.getByTestId('db-status'));

		await submit({ type: 'failure', status: 400, location: '/admin', data: { error: 'migration 059 failed' } });

		await waitFor(() => expect(screen.getByText('migration 059 failed')).toBeTruthy());
		expect(nav.refreshAll).not.toHaveBeenCalled();
	});

	it('falls back to a message of its own when the action names none', async () => {
		render(DbStatus, { props: { pending: 1, redirectTo: '/admin' } });
		await fireEvent.click(screen.getByTestId('db-status'));

		await submit({ type: 'failure', status: 400, location: '/admin', data: {} });

		await waitFor(() => expect(screen.getByText('Could not finish applying the migrations. A statement that failed is no longer in the queue. Look for it in the History tab of its content type.')).toBeTruthy());
	});

	it('says the session ended when the engine had ended it before the apply', async () => {
		render(DbStatus, { props: { pending: 1, items: queue.slice(0, 1), redirectTo: '/admin' } });
		await fireEvent.click(screen.getByTestId('db-status'));
		await submit(ENDED[1][1]);
		expect(within(screen.getByRole('dialog')).getByText(SIGN_IN_AGAIN)).toBeTruthy();
	});

	// The apply answers a success with a redirect too, so the address tells them apart.
	it('says the session ended when the apply is sent to the sign-in page, and reloads nothing', async () => {
		render(DbStatus, { props: { pending: 1, items: queue.slice(0, 1), redirectTo: '/admin/schema' } });
		await fireEvent.click(screen.getByTestId('db-status'));

		await submit({ type: 'redirect', status: 303, location: '/login?ended=1&next=%2Fadmin%2Fschema' });

		await waitFor(() => expect(within(screen.getByRole('dialog')).getByText(SIGN_IN_AGAIN)).toBeTruthy());
		expect(nav.refreshAll).not.toHaveBeenCalled();
		expect(screen.getByTestId('db-status-live').textContent).toBe('');
	});

	it('claims no outcome when no answer came back', async () => {
		render(DbStatus, { props: { pending: 1, redirectTo: '/admin' } });
		await fireEvent.click(screen.getByTestId('db-status'));

		await submit({ type: 'error', error: { status: 500, message: 'offline' } });

		await waitFor(() => expect(screen.getByText('Could not confirm whether the migrations ran. Check your connection, then reload the page to see what is still queued.')).toBeTruthy());
	});

	/*
	 * The header is one row, and a sentence in it runs over the button that
	 * opens the navigation, so the reason is drawn in the dialog. No screen
	 * reader announces a region that arrives holding its text, so it lands in
	 * one that was in the dialog and empty before the apply.
	 */
	it('gives the reason once, in the dialog, from a live region mounted empty', async () => {
		render(DbStatus, { props: { pending: 1, items: queue.slice(0, 1), redirectTo: '/admin' } });
		await fireEvent.click(screen.getByTestId('db-status'));
		const live = screen.getByRole('dialog').querySelector('[aria-live="assertive"]') as HTMLElement;
		expect(live.textContent?.trim()).toBe('');

		await submit({ type: 'failure', status: 400, location: '/admin', data: { error: 'migration 059 failed' } });

		expect(screen.getByRole('dialog').contains(live)).toBe(true);
		expect(within(live).getByText('migration 059 failed')).toBeTruthy();
		expect(screen.getAllByText('migration 059 failed')).toHaveLength(1);
		expect(screen.getByTestId('db-status-live').textContent).toBe('');
		expect(screen.getByTestId('db-status').getAttribute('title')).toBe('1 migration waiting to be applied');
	});

	// The statements before the one that failed have run and the engine takes
	// the failed one off the queue, so the list the dialog opened with is wrong.
	// Focus leaves the apply button, because a second Enter on it would run the
	// new list before anyone read it.
	it('lists the queue as it stands after a failure, with focus off the apply button', async () => {
		const { rerender } = render(DbStatus, { props: { pending: 3, items: queue, redirectTo: '/admin' } });
		await fireEvent.click(screen.getByTestId('db-status'));
		screen.getByRole('button', { name: 'Apply 3 migrations' }).focus();
		nav.invalidate.mockImplementationOnce(async () => rerender({ pending: 1, items: queue.slice(2) }));

		await submit({ type: 'failure', status: 400, location: '/admin', data: { error: 'migration 059 failed' } });

		expect(nav.invalidate).toHaveBeenCalledWith('app:migrations');
		const dialog = screen.getByRole('dialog', { name: 'Apply 1 pending migration' });
		expect(within(dialog).getByText('migration 059 failed')).toBeTruthy();
		expect(within(dialog).getAllByRole('listitem')).toHaveLength(1);
		expect(within(dialog).getByText('add column _pages.slug')).toBeTruthy();
		expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
	});

	it('takes no second apply while the queue is read again', async () => {
		render(DbStatus, { props: { pending: 1, items: queue.slice(0, 1), redirectTo: '/admin' } });
		await fireEvent.click(screen.getByTestId('db-status'));
		const apply = screen.getByRole('button', { name: 'Apply 1 migration' });
		let read = () => {};
		nav.invalidate.mockImplementationOnce(() => new Promise<void>((resolve) => (read = resolve)));

		const done = submit({ type: 'failure', status: 400, location: '/admin', data: { error: 'migration 059 failed' } });
		await waitFor(() => expect(nav.invalidate).toHaveBeenCalled());
		expect(apply.getAttribute('aria-disabled')).toBe('true');

		read();
		await done;
		expect(apply.hasAttribute('aria-disabled')).toBe(false);
	});

	// The dialog goes with neither the last statement nor an engine that stops
	// answering, because the reason would go with it.
	it.each([
		[0, 'No statements to run.'],
		[null, 'Could not check for migrations.'],
	])('keeps the reason on screen when the queue reads %s after it', async (pending, sentence) => {
		const { rerender } = render(DbStatus, { props: { pending: 1, items: queue.slice(0, 1), redirectTo: '/admin' } });
		await fireEvent.click(screen.getByTestId('db-status'));
		screen.getByRole('button', { name: 'Apply 1 migration' }).focus();
		nav.invalidate.mockImplementationOnce(async () => rerender({ pending, items: [] }));

		await submit({ type: 'failure', status: 400, location: '/admin', data: { error: 'migration 059 failed' } });

		const dialog = screen.getByRole('dialog', { name: 'Pending migrations' });
		expect(within(dialog).getByText('migration 059 failed')).toBeTruthy();
		expect(within(dialog).getByText(sentence, { exact: false })).toBeTruthy();
		expect(within(dialog).queryByRole('button', { name: /^Apply/ })).toBeNull();
		// The button that held focus is gone, and focus on the page behind the
		// dialog is lost to a keyboard.
		expect(document.activeElement).toBe(screen.getByTestId('db-status-close'));
	});

	// Nothing answered, and reading the shell again would replace the page with
	// an error page.
	it('leaves the queue alone when no answer came back', async () => {
		render(DbStatus, { props: { pending: 1, items: queue.slice(0, 1), redirectTo: '/admin' } });
		await fireEvent.click(screen.getByTestId('db-status'));
		await submit({ type: 'error', error: { status: 500, message: 'offline' } });
		expect(nav.invalidate).not.toHaveBeenCalled();
		expect(document.activeElement).toBe(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
	});

	it('opens again to give the reason when it was closed while the apply ran', async () => {
		render(DbStatus, { props: { pending: 1, items: queue.slice(0, 1), redirectTo: '/admin' } });
		await fireEvent.click(screen.getByTestId('db-status'));
		const done = (await forms.submits[0]({ cancel: vi.fn() } as never)) as (arg: { result: ActionResult }) => Promise<void>;
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

		await done({ result: { type: 'failure', status: 400, location: '/admin', data: { error: 'migration 059 failed' } } });

		expect(within(screen.getByRole('dialog')).getByText('migration 059 failed')).toBeTruthy();
	});

	it('opens without the reason of an earlier apply', async () => {
		render(DbStatus, { props: { pending: 1, items: queue.slice(0, 1), redirectTo: '/admin' } });
		await fireEvent.click(screen.getByTestId('db-status'));
		await submit({ type: 'failure', status: 400, location: '/admin', data: { error: 'migration 059 failed' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

		await fireEvent.click(screen.getByTestId('db-status'));
		expect(screen.getByRole('dialog')).toBeTruthy();
		expect(screen.queryByText('migration 059 failed')).toBeNull();
	});

	// The action redirects so that a submission without JavaScript lands
	// somewhere. Here the count is refreshed in place instead.
	it('refreshes the shell rather than following the redirect', async () => {
		render(DbStatus, { props: { pending: 2, redirectTo: '/admin/schema' } });
		await fireEvent.click(screen.getByTestId('db-status'));

		await submit({ type: 'redirect', status: 303, location: '/admin/schema' });

		expect(nav.refreshAll).toHaveBeenCalledTimes(1);
		expect(screen.queryByText('Could not confirm whether the migrations ran. Check your connection, then reload the page to see what is still queued.')).toBeNull();
	});

	/*
	 * The chip turns to an icon, which a screen reader is not told, so a region
	 * in the header speaks the success, to a screen reader only. Orca speaks
	 * none of a region marked as a status.
	 */
	it('announces applied migrations to a screen reader only', async () => {
		render(DbStatus, { props: { pending: 2, redirectTo: '/admin/schema' } });
		const live = screen.getByTestId('db-status-live');
		expect(live.tagName).toBe('DIV');
		expect(live.getAttribute('aria-live')).toBe('polite');
		expect(live.getAttribute('aria-atomic')).toBe('true');
		expect(live.hasAttribute('role')).toBe(false);
		expect(live.textContent).toBe('');
		await fireEvent.click(screen.getByTestId('db-status'));
		await submit({ type: 'redirect', status: 303, location: '/admin/schema' });
		await waitFor(() => expect(live.textContent).toBe('Migrations applied.'));
		expect(screen.getByTestId('db-status-live')).toBe(live);
		expect(live.classList).toContain('sr-only');
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	// Focus returns to the header when the dialog's exit ends, and Orca in
	// Chrome can drop a sentence that arrives during the exit in favor of that
	// move.
	it('says the success only once the closing dialog has left', async () => {
		render(DbStatus, { props: { pending: 1, redirectTo: '/admin' } });
		const live = screen.getByTestId('db-status-live');
		await fireEvent.click(screen.getByTestId('db-status'));
		// jsdom plays no exit, so a leaving dialog is stood in by hand.
		const leaving = document.createElement('div');
		leaving.setAttribute('aria-modal', 'true');
		leaving.setAttribute('inert', '');
		document.body.append(leaving);

		const done = submit({ type: 'redirect', status: 303, location: '/admin' });
		await new Promise((r) => setTimeout(r, 10));
		expect(live.textContent).toBe('');

		leaving.remove();
		await done;
		await waitFor(() => expect(live.textContent).toBe('Migrations applied.'));
	});
});

/*
 * The engine takes a statement the database refused off the queue, so the
 * count alone reads as a database in step while its column is still there.
 */
describe('DbStatus with a failed migration', () => {
	const failed = [
		{ schema_name: 'posts', version: 3, description: 'drop column _posts.title' },
		{ schema_name: 'pages', version: 8, description: 'drop column _pages.body' },
	];
	const form = (name: string) => screen.getByRole('button', { name }).closest('form') as HTMLFormElement;

	it('names the failure where an empty queue would read as done', async () => {
		render(DbStatus, { props: { pending: 0, failed: failed.slice(0, 1), redirectTo: '/admin' } });

		expect(screen.queryByRole('img', { name: 'No migrations waiting.' })).toBeNull();
		const chip = screen.getByRole('button', { name: '1 failed migration' });
		expect(chip.getAttribute('title')).toBe('1 migration failed');

		await fireEvent.click(chip);
		const dialog = screen.getByRole('dialog', { name: 'Failed migrations' });
		expect(within(dialog).getByText('drop column _posts.title')).toBeTruthy();
		expect(within(dialog).queryByText('No statements to run.')).toBeNull();
		expect(within(dialog).queryByRole('button', { name: /^Apply/ })).toBeNull();
	});

	it('names the failed and the waiting ones together, and applies only the waiting ones', async () => {
		render(DbStatus, { props: { pending: 1, items: queue.slice(2), failed, redirectTo: '/admin' } });
		const chip = screen.getByRole('button', { name: '2 failed migrations, 1 pending' });
		expect(chip.getAttribute('title')).toBe('2 migrations failed, 1 migration waiting to be applied');

		await fireEvent.click(chip);
		const dialog = screen.getByRole('dialog', { name: 'Apply 1 pending migration' });
		expect(within(within(dialog).getByRole('region', { name: 'Failed migrations' })).getAllByRole('listitem')).toHaveLength(2);
		const expected = document.querySelector('#db-status-apply input[name="expected"]') as HTMLInputElement;
		expect(JSON.parse(expected.value)).toEqual(['add column _pages.slug']);
	});

	it('posts the statement by its content type and version', async () => {
		render(DbStatus, { props: { pending: 0, failed, redirectTo: '/admin' } });
		await fireEvent.click(screen.getByTestId('db-status'));

		const retry = form('Try again: drop column _pages.body');
		expect(retry.getAttribute('action')).toBe('/admin?/retryMigration');
		expect(Object.fromEntries(new FormData(retry))).toEqual({ schema_name: 'pages', version: '8' });
		expect(form('Dismiss: drop column _pages.body').getAttribute('action')).toBe('/admin?/dismissMigration');
	});

	// The apply form comes last in the dialog, after two forms for each statement.
	it('reads the list again after a retry, and asks before the statement runs', async () => {
		const { rerender } = render(DbStatus, { props: { pending: 0, failed: failed.slice(0, 1), redirectTo: '/admin' } });
		await fireEvent.click(screen.getByTestId('db-status'));
		const live = screen.getByTestId('db-status-settled');
		expect(live.getAttribute('aria-live')).toBe('polite');
		expect(live.textContent).toBe('');
		nav.invalidate.mockImplementationOnce(async () => rerender({ pending: 1, items: queue.slice(0, 1), failed: [] }));

		await submit({ type: 'success', status: 200, location: '/admin' });

		expect(nav.invalidate).toHaveBeenCalledWith('app:migrations');
		const dialog = screen.getByRole('dialog', { name: 'Apply 1 pending migration' });
		expect(within(dialog).queryByRole('region', { name: 'Failed migrations' })).toBeNull();
		expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
		await waitFor(() => expect(live.textContent).toBe('Migration put back in the queue.'));
	});

	it('turns green once the last one is dismissed', async () => {
		const { rerender } = render(DbStatus, { props: { pending: 0, failed: failed.slice(0, 1), redirectTo: '/admin' } });
		await fireEvent.click(screen.getByTestId('db-status'));
		nav.invalidate.mockImplementationOnce(async () => rerender({ pending: 0, items: [], failed: [] }));

		await submit({ type: 'success', status: 200, location: '/admin' }, 1);

		expect(screen.getByTestId('db-status').getAttribute('aria-label')).toBe('No migrations waiting.');
		expect(document.activeElement).toBe(screen.getByTestId('db-status-close'));
		await waitFor(() => expect(screen.getByTestId('db-status-settled').textContent).toBe('Migration dismissed.'));
	});

	// The region inside the dialog leaves with it.
	it('says the outcome outside the dialog to a reader who closed it first', async () => {
		render(DbStatus, { props: { pending: 0, failed, redirectTo: '/admin' } });
		await fireEvent.click(screen.getByTestId('db-status'));
		const answer = (await forms.submits[1]({ cancel: vi.fn() } as never)) as unknown as (input: { result: unknown }) => Promise<void>;
		await fireEvent.click(screen.getByTestId('db-status-close'));

		await answer({ result: { type: 'success', status: 200, location: '/admin' } });

		await waitFor(() => expect(screen.getByTestId('db-status-live').textContent).toBe('Migration dismissed.'));
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('keeps the page under the dialog when a refused decision finds it not served', async () => {
		pageServed(false);
		render(DbStatus, { props: { pending: 0, failed, redirectTo: '/admin' } });
		await fireEvent.click(screen.getByTestId('db-status'));

		await submit({ type: 'failure', status: 409, location: '/admin', data: { error: 'Review it again.' } });

		expect(within(screen.getByRole('dialog')).getByText('Review it again.')).toBeTruthy();
		expect(nav.invalidate).not.toHaveBeenCalled();
	});

	it('gives the reason in the dialog when the decision was refused', async () => {
		render(DbStatus, { props: { pending: 0, failed, redirectTo: '/admin' } });
		await fireEvent.click(screen.getByTestId('db-status'));

		await submit({ type: 'failure', status: 409, location: '/admin', data: { error: 'Review it again.' } });

		expect(nav.invalidate).toHaveBeenCalledWith('app:migrations');
		expect(within(screen.getByRole('dialog')).getByText('Review it again.')).toBeTruthy();
		expect(screen.getByTestId('db-status-settled').textContent).toBe('');
	});

	it('claims no outcome when no answer came back', async () => {
		render(DbStatus, { props: { pending: 0, failed, redirectTo: '/admin' } });
		await fireEvent.click(screen.getByTestId('db-status'));

		await submit({ type: 'error', error: { status: 500, message: 'offline' } });

		expect(screen.getByText('Could not confirm whether your change was saved. Check your connection, then reload the page to see the list again.')).toBeTruthy();
		expect(nav.invalidate).not.toHaveBeenCalled();
	});

	it.each(ENDED)('says the session ended instead of an outcome, told by %s', async (_, ended) => {
		pageServed(false);
		render(DbStatus, { props: { pending: 0, failed, redirectTo: '/admin' } });
		await fireEvent.click(screen.getByTestId('db-status'));

		await submit(ended);

		expect(within(screen.getByRole('dialog')).getByText(SIGN_IN_AGAIN)).toBeTruthy();
		expect(screen.getByTestId('db-status-settled').textContent).toBe('');
		expect(nav.invalidate).not.toHaveBeenCalled();
	});

	it('takes no apply and no second decision while one is on its way', async () => {
		render(DbStatus, { props: { pending: 1, items: queue.slice(2), failed, redirectTo: '/admin' } });
		await fireEvent.click(screen.getByTestId('db-status'));
		await forms.submits[0]({ cancel: vi.fn() } as never);
		expect(screen.getByRole('button', { name: 'Try again: drop column _posts.title' }).getAttribute('aria-disabled')).toBe('true');

		for (const other of forms.submits.slice(1)) {
			const cancel = vi.fn();
			await other({ cancel } as never);
			expect(cancel).toHaveBeenCalled();
		}
	});
});

/*
 * The quiet states are an icon alone, so the sentence has to reach every
 * reader: a screen reader by the name, a pointer and a keyboard by the
 * tooltip, and the state by the icon's shape rather than its color.
 */
describe('DbStatus with nothing to apply', () => {
	it.each([
		[null, 'Could not check for migrations.'],
		[0, 'No migrations waiting.'],
	])('shows its sentence on keyboard focus when pending is %s', async (pending, sentence) => {
		render(DbStatus, { props: { pending, redirectTo: '/admin' } });
		const status = screen.getByTestId('db-status');
		expect(status.getAttribute('aria-label')).toBe(sentence);
		expect(status.tabIndex).toBe(0);
		const tip = screen.getByText(sentence, { selector: 'span[aria-hidden="true"]' });
		expect(tip.className).toContain('invisible');
		await fireEvent.focusIn(status);
		expect(tip.className).not.toContain('invisible');
		await fireEvent.keyDown(status, { key: 'Escape' });
		expect(tip.className).toContain('invisible');
	});

	it('shows its sentence on hover', async () => {
		render(DbStatus, { props: { pending: 0, redirectTo: '/admin' } });
		const tip = screen.getByText('No migrations waiting.', { selector: 'span[aria-hidden="true"]' });
		await fireEvent.mouseEnter(screen.getByTestId('db-status').parentElement!);
		await waitFor(() => expect(tip.className).not.toContain('invisible'));
	});

	it('draws a different icon for each state', () => {
		const { container: unknown } = render(DbStatus, { props: { pending: null, redirectTo: '/admin' } });
		const { container: synced } = render(DbStatus, { props: { pending: 0, redirectTo: '/admin' } });
		const shape = (c: HTMLElement) => c.querySelector('[data-testid="db-status"] svg')?.getAttribute('class') ?? '';
		expect(shape(unknown)).not.toBe(shape(synced));
	});
});
