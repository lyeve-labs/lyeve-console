// @vitest-environment jsdom
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

import ImportWizard from './ImportWizard.svelte';

const nav = vi.hoisted(() => ({ goto: vi.fn(async () => {}), refreshAll: vi.fn(async () => {}) }));
vi.mock('$app/navigation', () => nav);

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

const schemas = [{ name: 'order', fields: [{ name: 'placed_at', field_type: 'datetime' }] }];

const template = {
	id: 't1',
	name: 'Orders',
	content_type: 'order',
	field_mappings: [{ source_field: 'Placed', target_field: 'placed_at' }],
	created_at: '2026-10-01T00:00:00Z',
	updated_at: '2026-10-01T00:00:00Z',
};

describe('the import wizard', () => {
	it('says why no content type is offered when the list was not read', () => {
		render(ImportWizard, { props: { open: true, schemas: null, onstarted: vi.fn() } });
		expect(document.body.textContent).toContain('Could not load the content types');
	});

	it('says the saved mappings could not be read rather than offering none', () => {
		render(ImportWizard, { props: { open: true, schemas, templatesFailed: true, onstarted: vi.fn() } });
		expect(document.body.textContent).toContain('Could not load the mapping templates. Reload the page to try again.');
	});

	it('says there is no content type yet when the tenant has none', () => {
		render(ImportWizard, { props: { open: true, schemas: [], onstarted: vi.fn() } });
		expect(document.body.textContent).toContain('No content types yet');
	});

	it('takes a workbook and states the column and cell limits before the upload', () => {
		render(ImportWizard, { props: { open: true, schemas, onstarted: vi.fn() } });
		const text = document.body.textContent ?? '';
		expect(text).toContain('an Excel workbook (XLSX)');
		expect(text).toContain('1,024 columns');
		expect(text).toContain('cells (columns times rows)');
		expect((document.getElementById('import-file') as HTMLInputElement).accept).toContain('.xlsx');
	});

	it('accepts by extension alone, the names the format is read from', () => {
		render(ImportWizard, { props: { open: true, schemas, onstarted: vi.fn() } });
		expect((document.getElementById('import-file') as HTMLInputElement).accept).toBe(
			'.csv,.json,.ndjson,.jsonl,.yaml,.yml,.xlsx',
		);
	});

	it('names the accepted formats in a short line instead of the raw extension list', () => {
		render(ImportWizard, { props: { open: true, schemas, onstarted: vi.fn() } });
		const text = document.body.textContent ?? '';
		expect(text).toContain('CSV, JSON, NDJSON, JSONL, YAML, or XLSX');
		expect(text).not.toContain('.csv,.json');
	});

	it('writes the chosen file size in the unit the rest of the admin uses', async () => {
		render(ImportWizard, { props: { open: true, schemas, onstarted: vi.fn() } });
		const input = document.getElementById('import-file') as HTMLInputElement;
		const picked = new File([new Uint8Array(3 * 1024 * 1024)], 'orders.csv', { type: 'text/csv' });
		Object.defineProperty(input, 'files', { value: [picked] });
		await fireEvent.change(input);
		await waitFor(() => expect(document.body.textContent).toContain('3.0 MB of the 50 MB limit.'));
		expect(document.body.textContent).not.toContain('3,072 KB');
	});

	it('offers the saved templates on the first step', () => {
		render(ImportWizard, { props: { open: true, schemas, templates: [template], onstarted: vi.fn() } });
		expect(screen.getByText('Mapping template')).toBeTruthy();
	});

	it('asks for no template when none is saved', () => {
		render(ImportWizard, { props: { open: true, schemas, onstarted: vi.fn() } });
		expect(screen.queryByText('Mapping template')).toBeNull();
	});

	it('offers every sheet of a workbook and reads the one chosen', async () => {
		const sent: Record<string, unknown>[] = [];
		const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
			const body = JSON.parse(String(init.body)) as Record<string, unknown>;
			sent.push(body);
			const columns = body.sheet === 'Returns' ? ['Returned'] : ['Placed'];
			return new Response(
				JSON.stringify({
					source_format: 'xlsx',
					source_name: 'orders.xlsx',
					columns,
					rows: [],
					total_rows: 0,
					errors: [],
					export: false,
					schemas: {},
					sheets: ['Orders', 'Returns'],
				}),
				{ status: 200, headers: { 'content-type': 'application/json' } },
			);
		});
		vi.stubGlobal('fetch', fetchMock);
		render(ImportWizard, { props: { open: true, schemas, onstarted: vi.fn() } });

		await fireEvent.click(screen.getByRole('radio', { name: 'From a web address' }));
		await fireEvent.input(document.getElementById('import-url') as HTMLInputElement, {
			target: { value: 'https://example.com/orders.xlsx' },
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Read the file' }));
		await waitFor(() => expect(document.body.textContent).toContain('The workbook has 2 sheets'));
		expect(sent[0].sheet).toBeUndefined();

		await fireEvent.click(document.getElementById('import-sheet-read') as HTMLElement);
		await fireEvent.click(screen.getByRole('option', { name: 'Returns' }));
		await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
		expect(sent[1].sheet).toBe('Returns');
	});

	it('offers no sheet choice for a workbook of one sheet', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(
				async () =>
					new Response(
						JSON.stringify({
							source_format: 'xlsx',
							source_name: 'orders.xlsx',
							columns: ['Placed'],
							rows: [],
							total_rows: 0,
							errors: [],
							export: false,
							schemas: {},
							sheets: ['Orders'],
						}),
						{ status: 200, headers: { 'content-type': 'application/json' } },
					),
			),
		);
		render(ImportWizard, { props: { open: true, schemas, onstarted: vi.fn() } });
		await fireEvent.click(screen.getByRole('radio', { name: 'From a web address' }));
		await fireEvent.input(document.getElementById('import-url') as HTMLInputElement, {
			target: { value: 'https://example.com/orders.xlsx' },
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Read the file' }));
		await waitFor(() => expect(document.body.textContent).toContain('orders.xlsx'));
		expect(document.getElementById('import-sheet-read')).toBeNull();
	});

	it('says what to do about a sheet past the column bound, by its code', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(
				async () =>
					new Response(
						JSON.stringify({ error: 'failed to parse file: reworded', code: 'bulk_import.too_many_columns' }),
						{ status: 400, headers: { 'content-type': 'application/json' } },
					),
			),
		);
		render(ImportWizard, { props: { open: true, schemas, onstarted: vi.fn() } });
		await fireEvent.click(screen.getByRole('radio', { name: 'From a web address' }));
		await fireEvent.input(document.getElementById('import-url') as HTMLInputElement, {
			target: { value: 'https://example.com/orders.xlsx' },
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Read the file' }));
		await waitFor(() => expect(document.body.textContent).toContain('Delete the columns the import does not need'));
	});
});

describe('a wizard request that the engine did not answer in its own words', () => {
	async function readWith(answer: () => Promise<Response>) {
		vi.stubGlobal('fetch', vi.fn(answer));
		render(ImportWizard, { props: { open: true, schemas, onstarted: vi.fn() } });
		await fireEvent.click(screen.getByRole('radio', { name: 'From a web address' }));
		await fireEvent.input(document.getElementById('import-url') as HTMLInputElement, {
			target: { value: 'https://example.com/orders.csv' },
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Read the file' }));
	}

	// The browser's own words for a request that never arrived are not the console's.
	it('says the request did not reach the engine instead of printing the transport error', async () => {
		await readWith(async () => {
			throw new TypeError('Failed to fetch');
		});
		await waitFor(() => expect(document.body.textContent).toContain('The engine is unavailable, so nothing was imported. Try again in a moment.'));
		expect(document.body.textContent).not.toContain('Failed to fetch');
	});

	// The engine stores the job before it answers a start, so a start whose
	// connection dropped may already be importing. Saying nothing was imported
	// would invite a second, duplicate import.
	it('claims no outcome for a start whose request did not come back', async () => {
		const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) => {
				if (url.endsWith('/preview')) {
					return json({ source_format: 'csv', source_name: 'orders.csv', columns: ['placed_at'], rows: [], total_rows: 1, errors: [], export: false, schemas: {} });
				}
				if (url.endsWith('/validate')) return json({ total_rows: 1, valid_rows: 1, error_rows: 0, errors: [] });
				throw new TypeError('network error');
			}),
		);
		render(ImportWizard, { props: { open: true, schemas, onstarted: vi.fn() } });
		await fireEvent.click(screen.getByRole('radio', { name: 'From a web address' }));
		await fireEvent.input(document.getElementById('import-url') as HTMLInputElement, {
			target: { value: 'https://example.com/orders.csv' },
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Read the file' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Dry run' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Import 1 row' }));
		await waitFor(() => expect(document.body.textContent).toContain('Could not confirm whether the import started. Check the entries before you try again.'));
		expect(document.body.textContent).not.toContain('Nothing was imported');
		expect(document.body.textContent).not.toContain('network error');
	});

	it('says the same when a proxy answers the start with a page of its own', async () => {
		const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) => {
				if (url.endsWith('/preview')) {
					return json({ source_format: 'csv', source_name: 'orders.csv', columns: ['placed_at'], rows: [], total_rows: 1, errors: [], export: false, schemas: {} });
				}
				if (url.endsWith('/validate')) return json({ total_rows: 1, valid_rows: 1, error_rows: 0, errors: [] });
				return new Response('<html>Bad Gateway</html>', { status: 502 });
			}),
		);
		render(ImportWizard, { props: { open: true, schemas, onstarted: vi.fn() } });
		await fireEvent.click(screen.getByRole('radio', { name: 'From a web address' }));
		await fireEvent.input(document.getElementById('import-url') as HTMLInputElement, {
			target: { value: 'https://example.com/orders.csv' },
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Read the file' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Dry run' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Import 1 row' }));
		await waitFor(() => expect(document.body.textContent).toContain('Could not confirm whether the import started. Check the entries before you try again.'));
		expect(document.body.textContent).not.toContain('Nothing was imported');
		expect(document.body.textContent).not.toContain('Bad Gateway');
	});

	it('reads out a dry run that every row passes', async () => {
		const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) => {
				if (url.endsWith('/preview')) {
					return json({ source_format: 'csv', source_name: 'orders.csv', columns: ['placed_at'], rows: [], total_rows: 1, errors: [], export: false, schemas: {} });
				}
				return json({ total_rows: 1, valid_rows: 1, error_rows: 0, errors: [] });
			}),
		);
		render(ImportWizard, { props: { open: true, schemas, onstarted: vi.fn() } });
		await fireEvent.click(screen.getByRole('radio', { name: 'From a web address' }));
		await fireEvent.input(document.getElementById('import-url') as HTMLInputElement, {
			target: { value: 'https://example.com/orders.csv' },
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Read the file' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Dry run' }));
		const region = (await screen.findByText(/Every row passes\./)).closest('[aria-live="polite"]');
		expect(region?.getAttribute('aria-atomic')).toBe('true');
		expect(region?.textContent).toContain('Every row passes.');
	});

	// The console renews the engine's short token only on a request its own
	// server handles, so a request sent straight to the engine can carry one
	// that lapsed on a live session. Rerunning the loads renews it, and the
	// chosen file and mapping stay where they are.
	it('renews the session and reads the file again after a 401', async () => {
		nav.goto.mockClear();
		nav.refreshAll.mockClear();
		const statuses = [401];
		const answer = vi.fn(async () => {
			const status = statuses.shift() ?? 400;
			return new Response(JSON.stringify(status === 401 ? { error: 'unauthorized', code: 'unauthorized' } : { error: 'The file has no header row.', code: 'bad_request' }), { status, headers: { 'content-type': 'application/json' } });
		});
		await readWith(answer);
		await waitFor(() => expect(document.body.textContent).toContain('The file has no header row.'));
		expect(answer).toHaveBeenCalledTimes(2);
		expect(nav.refreshAll).toHaveBeenCalledTimes(1);
		expect(nav.goto).not.toHaveBeenCalled();
	});

	it('keeps the engine words of a 5xx and a code-less 4xx off the screen', async () => {
		await readWith(async () => new Response(JSON.stringify({ error: 'pq: relation "sys_jobs" does not exist', code: 'internal' }), { status: 500, headers: { 'content-type': 'application/json' } }));
		await waitFor(() => expect(document.body.textContent).toContain('Could not complete the request. Nothing was imported. Try again.'));
		expect(document.body.textContent).not.toContain('pq:');
		cleanup();
		await readWith(async () => new Response(JSON.stringify({ error: 'Request Entity Too Large' }), { status: 413, headers: { 'content-type': 'application/json' } }));
		await waitFor(() => expect(document.body.textContent).toContain('The file is larger than the 50 MB an import takes.'));
		expect(document.body.textContent).not.toContain('Request Entity Too Large');
	});

	it('says to sign in again when the renewed request is refused too, and keeps the wizard open', async () => {
		nav.goto.mockClear();
		await readWith(async () => new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers: { 'content-type': 'application/json' } }));
		await waitFor(() => expect(document.body.textContent).toContain('Your session ended. Sign in again in another tab, then try again here.'));
		expect(nav.goto).not.toHaveBeenCalled();
		expect(document.body.textContent).not.toContain('unauthorized');
		expect((document.getElementById('import-url') as HTMLInputElement).value).toBe('https://example.com/orders.csv');
	});
});

// An engine that sends dry_run_counts says how many rows the import would
// skip. An older one sends none, so the check says that it cannot tell them
// from the rows it would import.
describe('the check of a create-only import', () => {
	const orders = {
		id: 't2',
		name: 'Orders by date',
		content_type: 'order',
		mode: 'create' as const,
		upsert_key: 'placed_at',
		field_mappings: [{ source_field: 'placed_at', target_field: 'placed_at' }],
		created_at: '2026-10-01T00:00:00Z',
		updated_at: '2026-10-01T00:00:00Z',
	};

	async function check(over: Record<string, unknown>, result: Record<string, unknown>): Promise<string> {
		const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) =>
				url.endsWith('/preview')
					? json({ source_format: 'csv', source_name: 'orders.csv', columns: ['placed_at'], rows: [], total_rows: 2, errors: [], export: false, schemas: {} })
					: json({ total_rows: 2, valid_rows: 2, error_rows: 0, errors: [], ...result }),
			),
		);
		const chosen = { ...orders, ...over };
		render(ImportWizard, { props: { open: true, schemas, templates: [chosen], onstarted: vi.fn() } });
		await fireEvent.click(document.getElementById('import-template') as HTMLElement);
		await fireEvent.click(screen.getByRole('option', { name: 'Orders by date (order)' }));
		await fireEvent.click(screen.getByRole('radio', { name: 'From a web address' }));
		await fireEvent.input(document.getElementById('import-url') as HTMLInputElement, {
			target: { value: 'https://example.com/orders.csv' },
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Read the file' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Dry run' }));
		await screen.findByText('Rows in the file');
		return (document.body.textContent ?? '').replace(/\s+/g, ' ');
	}

	it('says a row that matches an entry is skipped when the import has a key', async () => {
		expect(await check({}, {})).toContain('Would import or skip');
		// The notice draws its words after the region that reads them out.
		await screen.findByText(/Every row passes\. Rows that match an existing entry are skipped\. A dry run cannot say how many\./);
	});

	it('says so beside rejected rows too', async () => {
		const text = await check({}, { total_rows: 3, valid_rows: 2, error_rows: 1, errors: [{ row_index: 1, message: 'bad date' }] });
		expect(text).toContain('Import now to add the 2 good rows, except those that match an existing entry.');
	});

	it('counts the skipped rows apart when the engine does', async () => {
		const text = await check({}, { total_rows: 5, valid_rows: 5, dry_run_counts: { create: 3, update: 0, skip: 2, refuse: 0 } });
		expect(text).toMatch(/Would import ?3/);
		expect(text).toMatch(/Would be skipped ?2/);
		expect(text).not.toContain('or skip');
		await screen.findByText(/Every row passes\. 2 rows match an existing entry or an earlier row, and will be skipped\./);
		expect(document.body.textContent).not.toContain('cannot say how many');
		expect(screen.getByRole('button', { name: 'Import 3 rows' }).hasAttribute('disabled')).toBe(false);
	});

	it('counts one skipped row beside rejected rows', async () => {
		const text = await check(
			{},
			{
				total_rows: 4,
				valid_rows: 3,
				error_rows: 1,
				errors: [{ row_index: 1, message: 'bad date' }],
				dry_run_counts: { create: 2, update: 0, skip: 1, refuse: 1 },
			},
		);
		expect(text).toContain('Import now to add the 2 good rows. 1 row matches an existing entry or an earlier row, and will be skipped.');
	});

	it('offers no import when every row would be skipped, and says why', async () => {
		await check({}, { dry_run_counts: { create: 0, update: 0, skip: 2, refuse: 0 } });
		expect(screen.getByRole('button', { name: 'Import 0 rows' }).hasAttribute('disabled')).toBe(true);
		await screen.findByText(/There is nothing to import\. Every row matches an existing entry or an earlier row\./);
		expect(document.body.textContent).not.toContain('Every row passes');
	});

	it('does not say to import now when the rest of the rows are rejected', async () => {
		const text = await check(
			{},
			{
				valid_rows: 1,
				error_rows: 1,
				errors: [{ row_index: 1, message: 'bad date' }],
				dry_run_counts: { create: 0, update: 0, skip: 1, refuse: 1 },
			},
		);
		await screen.findByText(
			/There is nothing to import\. 1 row matches an existing entry or an earlier row, and will be skipped\. Go back to change the mapping, or fix the file/,
		);
		expect(text).not.toContain('Import now');
		expect(screen.getByRole('button', { name: 'Import 0 rows' }).hasAttribute('disabled')).toBe(true);
	});

	it('says so when an engine without the counts rejects every row', async () => {
		const text = await check({}, { valid_rows: 0, error_rows: 2, errors: [{ row_index: 0, message: 'bad date' }, { row_index: 1, message: 'bad date' }] });
		await screen.findByText(/There is nothing to import\. Go back to change the mapping, or fix the file and start again from the Source step\./);
		expect(text).not.toContain('Import now');
	});

	it('points at the mapping when an update rejects the whole file', async () => {
		const text = await check(
			{ mode: 'upsert' },
			{
				valid_rows: 0,
				error_rows: 2,
				errors: [{ row_index: -1, message: "source_field 'placed_at' not found in data" }],
				dry_run_counts: { create: 0, update: 0, skip: 0, refuse: 2 },
			},
		);
		await screen.findByText(/There is nothing to import\. Go back to change the mapping/);
		expect(text).not.toContain('Import now');
		expect(document.body.textContent).not.toContain('Every row');
	});

	it('says that a file with only a header has no rows', async () => {
		await check({ mode: 'upsert' }, { total_rows: 0, valid_rows: 0, dry_run_counts: { create: 0, update: 0, skip: 0, refuse: 0 } });
		await screen.findByText('The file has no rows to import.');
		expect(document.body.textContent).not.toContain('Every row');
	});

	it('counts created and updated rows together in an update', async () => {
		const text = await check({ mode: 'upsert' }, { dry_run_counts: { create: 1, update: 1, skip: 0, refuse: 0 } });
		expect(text).toMatch(/Would import ?2/);
		expect(text).not.toContain('Would be skipped');
	});

	it('promises every row when no key can match one', async () => {
		const text = await check({ upsert_key: '' }, {});
		await screen.findByText(/Every row passes\./);
		expect(text).toContain('Would import');
		expect(text).not.toContain('or skip');
		expect(document.body.textContent).not.toContain('are skipped');
	});
});
