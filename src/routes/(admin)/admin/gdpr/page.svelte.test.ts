// @vitest-environment jsdom
import { render, cleanup, fireEvent } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/forms', () => ({ enhance: () => ({ destroy: () => {} }) }));
vi.mock('$app/state', () => ({ page: { url: new URL('http://admin/admin/gdpr') } }));

import GdprPage from './+page.svelte';

afterEach(cleanup);

// A confirmation takes its text two frames after it mounts, so a test that
// says one is absent looks only after those frames have passed.
async function twoFrames(): Promise<void> {
	await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
	await tick();
}

const said = (c: HTMLElement) => (c.textContent ?? '').replace(/\s+/g, ' ');

function erased(errors: string[] | undefined, extra: Record<string, unknown> = {}) {
	return {
		data: { stepUp: null } as never,
		form: {
			action: 'erase',
			ok: true,
			subject: 'jane@example.com',
			result: { identifier: 'jane@example.com', total_rows: 12, errors, ...extra },
		} as never,
	};
}

// The only sentence the engine sends when an eraser fails.
const ERASERS_FAILED = 'one or more erasers failed';

// An erasure that failed in one plugin leaves the subject's data there. A
// green "complete" that clears itself would close the request on data that
// is still held.
describe('Privacy request erasure outcome', () => {
	it('calls an erasure with failures incomplete and says where to look', async () => {
		const { container, findByText } = render(GdprPage, { props: erased([ERASERS_FAILED]) });
		await findByText('Erasure incomplete');
		await twoFrames();
		const text = said(container);
		expect(text).toContain('Erasure incomplete');
		expect(text).not.toContain('Erasure complete');
		expect(text).toContain('but some data is still stored.');
		expect(text).toContain('Check the engine log for the part that failed, fix the cause, then run the erasure again.');
		const items = [...container.querySelectorAll('li')].map((li) => li.textContent?.trim());
		expect(items).toEqual([ERASERS_FAILED]);
	});

	it('keeps the incomplete erasure on screen until it is dismissed', async () => {
		vi.useFakeTimers();
		try {
			const { container } = render(GdprPage, { props: erased([ERASERS_FAILED]) });
			await vi.advanceTimersByTimeAsync(60_000);
			await tick();
			expect(said(container)).toContain('Erasure incomplete');
		} finally {
			vi.useRealTimers();
		}
	});

	// A legal hold stops the erasure before anything is erased. The engine
	// answers with no rows and no errors and names the holds.
	it('says a held erasure erased nothing and names the holds', async () => {
		const { container, findByText } = render(GdprPage, {
			props: erased([], { total_rows: 0, holds: [{ id: 'h1', reason: 'Litigation 42' }, { id: 'h2' }] }),
		});
		await findByText('Erasure held');
		await twoFrames();
		const text = said(container);
		expect(text).toContain('Erasure held');
		expect(text).not.toContain('Erasure complete');
		expect(text).toContain('Nothing was erased');
		expect(text).toContain('under audit retention, then run the erasure again');
		const items = [...container.querySelectorAll('li')].map((li) => li.textContent?.trim());
		expect(items).toEqual(['Litigation 42', 'h2']);
	});

	// An address another account in the tenant also holds keeps its rows.
	// The engine answers unfinished and names no failed part, and a repeat
	// erases nothing more, so the page offers neither.
	it('says records were kept when the answer is unfinished and names no failed part', async () => {
		vi.useFakeTimers();
		try {
			const { container } = render(GdprPage, {
				props: erased(['not finished: rows kept under a shared address'], { total_rows: 3, complete: false }),
			});
			await vi.advanceTimersByTimeAsync(60_000);
			await tick();
			const text = said(container);
			expect(text).toContain('Erasure kept some records');
			expect(text).toContain("cannot be told apart from another account's data in this tenant");
			expect(text).toContain('Erased 3 rows');
			expect(text).not.toContain('Erasure complete');
			expect(text).not.toContain('Erasure incomplete');
			expect(text).not.toContain('which part failed');
			expect(text).not.toContain('Run the erasure again');
			expect(container.querySelectorAll('li')).toHaveLength(0);
		} finally {
			vi.useRealTimers();
		}
	});

	it('still calls an unfinished erasure that names its failed parts incomplete', () => {
		const { container } = render(GdprPage, {
			props: erased(['not finished: forms', 'repeat the request to finish the erasure'], {
				complete: false,
				failed: ['forms'],
			}),
		});
		const text = said(container);
		expect(text).toContain('Erasure incomplete');
		expect(text).toContain('Check the engine log for the part that failed, fix the cause, then run the erasure again.');
		expect(text).not.toContain('Erasure kept some records');
	});

	// Nothing failed here, so the engine log holds no cause to fix. Only the end
	// of a hold on another account lets a repeat finish.
	const WAITS = {
		complete: false,
		failed: ['account'],
		awaits_hold: true,
	};

	it('says what an erasure waits for when only a hold on another account is in its way', () => {
		const { container } = render(GdprPage, {
			props: erased(['not finished: account', 'some rows were kept'], { ...WAITS, total_rows: 3 }),
		});
		const text = said(container);
		expect(text).toContain('Erasure waiting for a legal hold');
		expect(text).toContain('Erased 3 rows for jane@example.com');
		expect(text).toContain('a legal hold covers another account');
		expect(text).toContain('stays signed out and locked');
		expect(text).toContain('Run the erasure again once that hold has ended');
		expect(text).not.toContain('Erasure incomplete');
		expect(text).not.toContain('engine log');
	});

	// The repeat never reaches rows shared with another account of the tenant,
	// so the reader has to hear of them while the erasure waits.
	it('lists every reason while an erasure waits, the rows that stay for good included', () => {
		const reasons = [
			'not finished: account',
			'the account was not erased: it is signed out and locked until every other part has erased',
			"some rows were kept because a legal hold covers another account's data; repeat the request once that hold has ended to finish the erasure",
			"not finished: some rows were kept because they cannot be told apart from another account's data",
		];
		const { container } = render(GdprPage, { props: erased(reasons, WAITS) });
		expect(said(container)).toContain('Erasure waiting for a legal hold');
		const items = [...container.querySelectorAll('li')].map((li) => li.textContent?.trim());
		expect(items).toEqual(reasons);
	});

	it('sends the reader to the log when a part failed while a hold is in the way too', () => {
		const { container } = render(GdprPage, {
			props: erased(['not finished: mail, account', 'some rows were kept'], {
				...WAITS,
				failed: ['mail', 'account'],
				awaits_hold: false,
			}),
		});
		expect(said(container)).toContain('Check the engine log for the part that failed');
		expect(said(container)).not.toContain('Erasure waiting for a legal hold');
	});

	it('calls an erasure with no failures complete', async () => {
		const { container } = render(GdprPage, { props: erased([]) });
		await vi.waitFor(() => expect(said(container)).toContain('Erasure complete'));
		expect(said(container)).toContain('Erased 12 rows');
		expect(said(container)).not.toContain('Some records need a manual check');
	});

	// The confirmation of a complete erasure clears itself, so what is left to
	// check by hand has a message of its own that stays.
	it.each([
		['Erasure complete', {}, []],
		['Erasure incomplete', { complete: false, failed: ['forms'] }, ['not finished: forms']],
		['Erasure kept some records', { complete: false }, ['not finished: rows kept under a shared address']],
		['Erasure waiting for a legal hold', WAITS, ['not finished: account']],
		['Erasure held', { complete: false, holds: [{ id: 'h1' }] }, []],
	])('keeps the records to check by hand on screen beside "%s"', async (outcome, extra, errors) => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			const warning = 'Audit log entries with an account id that cannot be read: 3.';
			const { container } = render(GdprPage, { props: erased(errors, { ...extra, warnings: [warning] }) });
			await twoFrames();
			expect(said(container)).toContain(outcome);
			await vi.advanceTimersByTimeAsync(60_000);
			await tick();
			const text = said(container);
			expect(text).toContain('Some records need a manual check');
			expect(text).toContain('Data about jane@example.com may still be stored.');
			expect(text).toContain(warning);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('the export download under a finger', () => {
	// The link is drawn as a small button, so it grows to the control size
	// under a finger as a Button does.
	it('grows the Download JSON link to the control size', () => {
		const { getByRole } = render(GdprPage, {
			props: { data: { stepUp: null } as never, form: { action: 'export', ok: true, subject: 'jane@example.com', result: { identifier: 'jane@example.com', plugins: {}, errors: [], summary: { total_records: 0, plugins_with_data: 0, plugins_queried: 1 } } } as never },
		});
		expect(getByRole('link', { name: /Download JSON/ }).classList.contains('coarse:min-h-control')).toBe(true);
	});
});

describe('an export some plugins could not finish', () => {
	const partial = (errors: { index: number; error: string; section?: string }[], scope?: { tenants_requested: number; tenants_covered: number }) => ({
		data: { stepUp: null } as never,
		form: {
			action: 'export',
			ok: true,
			subject: 'jane@example.com',
			result: { identifier: 'jane@example.com', plugins: {}, errors, scope, summary: { total_records: 4, plugins_with_data: 1, plugins_queried: 3 } },
		} as never,
	});

	it('warns above the download that the file is incomplete, in the console words', () => {
		const { getByText, getByRole } = render(GdprPage, { props: partial([{ index: 1, error: 'pq: relation "orders" does not exist' }, { index: 2, error: 'dial tcp: i/o timeout' }]) });
		const warning = getByText('This export is incomplete').closest('[role="alert"]') as HTMLElement;
		expect(warning.textContent).toContain('2 plugins could not export this subject');
		const download = getByRole('link', { name: /Download JSON/ });
		expect(warning.compareDocumentPosition(download) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	const notice = (...answer: Parameters<typeof partial>) => {
		const { getByText } = render(GdprPage, { props: partial(...answer) });
		return getByText('This export is incomplete').closest('[role="alert"]') as HTMLElement;
	};

	it('names the tenants an export did not cover, and where to export every tenant', () => {
		const shown = notice([
			{ index: -1, error: 'the subject has an account in a tenant this export did not read: globex' },
			{ index: -1, error: 'the subject is a member of a tenant this export did not read: initech' },
		]);
		expect(said(shown)).toContain('This subject also belongs to tenants this export does not cover: globex, initech.');
		expect(shown.querySelector('a[href="/admin/api-reference?api=admin"]')).not.toBeNull();
		expect(said(shown)).toContain('copy the curl request for POST /api/admin/gdpr/export from the API reference, put this subject in its body and add "all_tenants": true.');
		expect(said(shown)).toContain('check whose records they are before you send the file');
		expect(said(shown)).not.toMatch(/could not export|[Ee]xport again/);
	});

	it('says that an export covered no tenant, whether or not it names one', () => {
		const unnamed = said(notice([], { tenants_requested: 1, tenants_covered: 0 }));
		expect(unnamed).toContain('This export covers no tenant, because you are not signed in to one. To cover every tenant,');
		cleanup();
		const named = said(notice([{ index: -1, error: 'the subject has an account in a tenant this export did not read: globex' }], { tenants_requested: 2, tenants_covered: 0 }));
		expect(named).toContain('This export covers no tenant');
		expect(named).not.toContain('also belongs to');
	});

	it('asks for a look by hand when records are shared with another account', () => {
		const shown = notice([{ index: -1, error: "some rows were left out because they cannot be told apart from another account's data" }]);
		expect(said(shown)).toContain('Exporting again does not add them. Look for records under this subject\'s address yourself, and check whose they are');
		expect(said(shown)).not.toContain('could not export');
	});

	it('names a plugin that is not running and asks to export once it runs', () => {
		const shown = notice([{ index: -1, section: 'forms', error: 'the forms plugin is not running, so the rows it kept were not read' }]);
		expect(said(shown)).toContain('The forms plugin is not running. Any data stored there about this subject is not in the file. See why under Plugins, and export again once it runs.');
		expect(said(shown)).not.toContain('could not export');
	});

	it('counts only the plugins that failed beside the other reasons', () => {
		const shown = notice([
			{ index: 1, error: 'export failed for plugin' },
			{ index: -1, section: 'forms', error: 'the forms plugin is not running, so the rows it kept were not read' },
			{ index: -1, section: 'events', error: 'the events plugin is not running, so the rows it kept were not read' },
		]);
		expect(said(shown)).toContain('One plugin could not export');
		expect(said(shown)).toContain('These plugins are not running: forms, events.');
	});

	// A line of the file wider than a phone stretched the notice with it.
	it('keeps the notice inside the screen beside a long line of the file', () => {
		const cell = notice([{ index: 1, error: 'export failed for plugin' }]).closest('section > .grid > div');
		expect(cell?.classList.contains('min-w-0')).toBe(true);
	});

	it('lets the keyboard scroll the exported data', () => {
		const { getByRole } = render(GdprPage, { props: partial([]) });
		expect(getByRole('group', { name: 'Exported data' }).tabIndex).toBe(0);
	});

	it('sends a reader to the file for a reason it does not know', () => {
		expect(said(notice([{ index: -1, error: 'a reason a later engine adds' }]))).toContain('The errors list in the file says why.');
	});

	it('keeps the exporters raw error text out of the page, except in the file itself', () => {
		const { container } = render(GdprPage, { props: partial([{ index: 1, error: 'pq: relation "orders" does not exist' }]) });
		const outside = [...container.querySelectorAll('section')].map((el) => {
			const copy = el.cloneNode(true) as HTMLElement;
			copy.querySelectorAll('pre').forEach((pre) => pre.remove());
			return copy.textContent ?? '';
		});
		expect(outside.join(' ')).not.toContain('pq: relation');
	});
});

describe('what a person proves before exporting or erasing', () => {
	const stepUp = (factors: string[], form: unknown = null) => ({
		data: { stepUp: { ok: true, value: { factors } } } as never,
		form: form as never,
	});

	it('ticks the stored factors and says what each one asks', () => {
		const { container } = render(GdprPage, { props: stepUp(['password', 'email']) });
		const ticked = [...container.querySelectorAll('input[name="factors"]:checked')].map((i) => (i as HTMLInputElement).value);
		expect(ticked).toEqual(['password', 'email']);
		expect(said(container)).toContain('Someone without two-factor authentication set up cannot export or erase their own data while this is ticked.');
		expect(said(container)).toContain('With nothing ticked, being signed in is enough.');
	});

	it('names the erasure beside the export, and what a site member always confirms', () => {
		const { container, getByRole } = render(GdprPage, { props: stepUp([]) });
		expect(getByRole('heading', { name: 'Before a person exports or erases their own data' })).toBeTruthy();
		expect(said(container)).toContain('download a copy of their own data or erase their own account');
		expect(said(container)).toContain('A site member always confirms their password.');
	});

	it('ticks nothing when no step is required', () => {
		const { container } = render(GdprPage, { props: stepUp([]) });
		expect(container.querySelectorAll('input[name="factors"]:checked')).toHaveLength(0);
	});

	it('leaves the setting out while its routes do not answer', () => {
		const { container } = render(GdprPage, { props: { data: { stepUp: null } as never, form: null as never } });
		expect(said(container)).not.toContain('Before a person exports or erases their own data');
	});

	it('draws a failed read as a failure with a way to try again', () => {
		const { container, getByRole } = render(GdprPage, {
			props: { data: { stepUp: { ok: false, gate: { state: 'unavailable' } } } as never, form: null as never },
		});
		expect(said(container)).toContain('did not load');
		expect(getByRole('link', { name: /try again/i })).toBeTruthy();
		expect(container.querySelector('input[name="factors"]')).toBeNull();
	});

	it('confirms a save', async () => {
		const { container } = render(GdprPage, { props: stepUp(['code'], { action: 'stepUp', ok: true }) });
		await vi.waitFor(() => expect(said(container)).toContain('Requirements saved. They apply on every tenant, the next time a person exports or erases their own data.'));
	});

	it('says why the section is empty while its plugin is stopped', () => {
		const { container, getByTestId } = render(GdprPage, {
			props: { data: { stepUp: { ok: false, stopped: { state: 'not-built' } } } as never, form: null as never },
		});
		expect(getByTestId('not-running').dataset.plugin).toBe('analytics');
		expect(container.querySelector('input[name="factors"]')).toBeNull();
	});

	it('shows a license refusal on save with its way forward', () => {
		const refused = { kind: 'feature', feature: 'example-feature', plugin: 'example', upgradeUrl: '' };
		const { container } = render(GdprPage, {
			props: stepUp(['code'], { action: 'stepUp', error: 'This needs example-feature.', refused }),
		});
		expect(container.querySelector('form[action="?/stepUp"] [data-testid="refusal-notice"]')).not.toBeNull();
	});

	it('keeps a refused save on screen', async () => {
		const { container } = render(GdprPage, {
			props: stepUp(['email'], { action: 'stepUp', error: 'Email is not set up, so an emailed code cannot be required.' }),
		});
		await vi.waitFor(() => expect(said(container)).toContain('Email is not set up'));
		await twoFrames();
		expect(said(container)).not.toContain('Requirements saved.');
	});
});

// Each erasure outcome that stays until dismissed offers the reader a way
// to dismiss it.
describe('Privacy request erasure outcome that stays', () => {
	it.each([
		['Erasure held', erased([], { total_rows: 0, holds: [{ id: 'h1' }] })],
		[
			'Erasure waiting for a legal hold',
			erased(['not finished: account'], { complete: false, failed: ['account'], awaits_hold: true }),
		],
		['Erasure kept some records', erased(['not finished: rows kept under a shared address'], { total_rows: 3, complete: false })],
		['Erasure incomplete', erased([ERASERS_FAILED])],
	])('offers to dismiss %s', async (title, props) => {
		const { findByText, getByRole, queryByText } = render(GdprPage, { props });
		await findByText(title);
		await fireEvent.click(getByRole('button', { name: 'Close' }));
		await tick();
		expect(queryByText(title)).toBeNull();
	});

	const TO_CHECK = 'Some records need a manual check';
	const warned = (identifier: string) => erased([], { identifier, warnings: ['Three entries.'] });

	// Every form on the page shares one answer, and an export is how a reader
	// looks for what the erasure left.
	it('keeps the records to check after the subject is exported', async () => {
		const { container, findByText, rerender } = render(GdprPage, { props: warned('jane@example.com') });
		const title = await findByText(TO_CHECK);
		expect(title.closest('[role="alert"]')).not.toBeNull();
		await rerender({
			form: { action: 'export', ok: true, subject: 'jane@example.com', result: { identifier: 'jane@example.com', plugins: {}, errors: [], summary: { total_records: 0, plugins_with_data: 0, plugins_queried: 1 } } } as never,
		});
		await twoFrames();
		expect(said(container)).toContain('Data about jane@example.com may still be stored.');
	});

	it('shows the records of the next erasure after the first were dismissed', async () => {
		const { container, findByText, getAllByRole, queryByText, rerender } = render(GdprPage, { props: warned('jane@example.com') });
		await findByText(TO_CHECK);
		await fireEvent.click(getAllByRole('button', { name: 'Close' }).at(-1)!);
		await tick();
		expect(queryByText(TO_CHECK)).toBeNull();
		await rerender({ form: warned('john@example.com').form });
		await findByText(TO_CHECK);
		expect(said(container)).toContain('Data about john@example.com may still be stored.');
	});

	it('takes the message away when the next erasure leaves nothing to check', async () => {
		const { container, findByText, rerender } = render(GdprPage, { props: warned('jane@example.com') });
		await findByText(TO_CHECK);
		await rerender({ form: erased([]).form });
		await vi.waitFor(() => expect(said(container)).not.toContain(TO_CHECK));
	});

	// The records to check come after the outcome, each with its own button.
	it('offers to dismiss the records to check by hand on their own', async () => {
		const { findByText, getAllByRole, queryByText } = render(GdprPage, {
			props: erased([ERASERS_FAILED], { complete: false, failed: ['forms'], warnings: ['Three entries.'] }),
		});
		await findByText('Some records need a manual check');
		await fireEvent.click(getAllByRole('button', { name: 'Close' }).at(-1)!);
		await tick();
		expect(queryByText('Some records need a manual check')).toBeNull();
		expect(queryByText('Erasure incomplete')).not.toBeNull();
	});
});
