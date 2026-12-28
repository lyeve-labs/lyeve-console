// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Page from './+page.svelte';

/*
 * enhance hands each form's submit function over here, so a test can run the
 * one behind a delete and read the question it asks.
 */
const forms = vi.hoisted(() => ({ submits: [] as { node: HTMLFormElement; submit: unknown }[] }));
vi.mock('$app/forms', () => ({
	enhance: (node: HTMLFormElement, submit?: unknown) => {
		forms.submits.push({ node, submit });
		return { destroy: () => {} };
	},
}));
const kit = vi.hoisted(() => ({ confirm: vi.fn(async () => false) }));
vi.mock('@lyeve-labs/ui-kit', async (importOriginal) => ({
	...(await importOriginal<Record<string, unknown>>()),
	confirm: kit.confirm,
}));

/** The title of the question the first delete form on the page asks. */
async function deleteTitle(): Promise<string> {
	const entry = forms.submits.find((f) => f.node.getAttribute('action') === '?/delete' && f.node.isConnected);
	const submit = entry?.submit as ((input: { cancel: () => void }) => Promise<unknown>) | undefined;
	if (!submit) throw new Error('no delete form registered a submit function');
	kit.confirm.mockClear();
	await submit({ cancel: () => {} });
	return String((kit.confirm.mock.calls[0] as unknown[] | undefined)?.[0] ?? '');
}
vi.mock('$app/navigation', () => ({ goto: vi.fn(), refreshAll: vi.fn() }));
const appState = vi.hoisted(() => ({ page: { url: new URL('http://admin/admin/api-keys') } }));
vi.mock('$app/state', () => appState);

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

function key(over: Record<string, unknown>) {
	return {
		id: 'k1',
		name: 'deploy',
		prefix: 'ly_abcd',
		roles: ['editor'],
		schemas: [],
		enabled: true,
		created_at: '2026-09-01T00:00:00Z',
		expires_at: '2026-11-01T00:00:00Z',
		...over,
	};
}

function setup(keys: unknown[] | { ok: false; gate: unknown }, over: Record<string, unknown> = {}, form: unknown = null) {
	const data = {
		keys: Array.isArray(keys) ? { ok: true, value: keys } : keys,
		usageMap: {},
		usageUnknown: [],
		catalogFailed: false,
		schemasFailed: false,
		month: '2026-10',
		total: Array.isArray(keys) ? keys.length : 0,
		limit: 50,
		offset: 0,
		q: '',
		status: '',
		schemaNames: ['pages', 'posts'],
		catalog: {
			actions: ['read', 'create', 'update', 'delete'],
			routes: [
				{ method: 'POST', path: '/api/v1/flows/{slug}', resource: 'flows', name: '{slug}', action: 'create', scope: 'flows.{slug}:create', owner: 'flow' },
				{ method: 'POST', path: '/api/v1/graphql', resource: 'graphql', action: 'read', scope: 'graphql:read', owner: 'graphql', declared: true },
			],
		},
		...over,
	};
	return render(Page, { props: { data, form } as never });
}

describe('API keys page', () => {
	it('says the admin API refuses a key with an admin role', () => {
		const { container, getByText } = setup([key({ roles: ['admin'] })]);
		expect(container.textContent).toContain('The admin API refuses a key with an admin role.');
		expect(container.textContent).toContain('These keys still work on the content API.');
		expect(getByText('Admin API: refused')).toBeTruthy();
	});

	it('raises nothing for a key without an admin role', () => {
		const { container } = setup([key({ roles: ['editor'] })]);
		expect(container.textContent).not.toContain('admin API refuses');
		expect(container.textContent).not.toContain('Admin API: refused');
	});

	it('shows the scopes each key holds, one resource a line', () => {
		const { container } = setup([
			key({ scopes: ['content.posts:read', 'content.posts:create', 'schemas:read'] }),
			key({ id: 'k2', name: 'old', scopes: [] }),
		]);
		expect(container.textContent).toContain('content.posts: read, create');
		expect(container.textContent).toContain('schemas: read');
		expect(container.textContent).toContain('none');
	});

	// A scope broken before its colon read as two scopes and made the row four
	// lines tall, so each one is a tag that keeps to one line.
	it('draws each scope as one tag that does not wrap', () => {
		const { container } = setup([key({ scopes: ['content.posts:read', 'content.posts:create', 'schemas:read'] })]);
		const cell = container.querySelector('[data-testid="key-scopes"]') as HTMLElement;
		const tags = [...cell.querySelectorAll('li > span')];
		expect(tags.map((t) => t.textContent?.trim())).toEqual(['content.posts: read, create', 'schemas: read']);
		for (const t of tags) expect(t.className).toContain('whitespace-nowrap');
	});

	it('shows the hourly and daily ceilings beside the usage', () => {
		const { container } = setup([key({ hourly_limit: 60, daily_limit: 1000 })]);
		expect(container.textContent).toMatch(/Also 60\/h, 1,?000\/day/);
	});

	const sent = (name: string) =>
		[...document.body.querySelectorAll<HTMLInputElement>(`input[type="hidden"][name="${name}"]`)].map((i) => i.value);

	// The catalog grant sits in a folded section, so a key never carries it
	// unless the reader opened the section and chose it.
	it('starts a new key able to read every schema, with the catalog folded and off', async () => {
		const { getAllByRole, getByRole } = setup([key({})]);
		await fireEvent.click(getAllByRole('button', { name: /New key/ })[0]);
		expect(getByRole('button', { name: /Content type catalog/ }).getAttribute('aria-expanded')).toBe('false');
		expect(sent('scopes')).toEqual(['content:read']);
		expect(sent('schemas')).toEqual([]);
	});

	it('grants the schema catalog once the reader ticks it', async () => {
		const { getAllByRole, getByRole, getByLabelText } = setup([key({})]);
		await fireEvent.click(getAllByRole('button', { name: /New key/ })[0]);
		await fireEvent.click(getByRole('button', { name: /Content type catalog/ }));
		await fireEvent.click(getByLabelText(/Discover content types/));
		expect(sent('scopes')).toEqual(['content:read', 'schemas:read']);
	});

	it('starts a new key with the reading role, never editor', async () => {
		const { getAllByRole } = setup([key({})]);
		await fireEvent.click(getAllByRole('button', { name: /New key/ })[0]);
		const ticked = [...document.body.querySelectorAll<HTMLInputElement>('input[name="roles"]')]
			.filter((i) => i.checked)
			.map((i) => i.value);
		expect(ticked).toEqual(['viewer']);
	});

	// The engine refuses a viewer or an editor every content type no access
	// rule names, so a first key reads nothing until a rule exists.
	it('says under Roles that a viewer or editor key needs an access rule', async () => {
		const { getAllByRole, getByRole } = setup([key({})]);
		await fireEvent.click(getAllByRole('button', { name: /New key/ })[0]);
		const note = getByRole('link', { name: 'Permissions page' });
		expect(note.getAttribute('href')).toBe('/admin/settings/permissions');
		expect(note.closest('p')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
			'A viewer or editor key uses only the content types that a rule on the Permissions page allows.',
		);
	});

	it('asks for a writing role on the Roles field when a write is ticked', async () => {
		const { getAllByRole, getByRole } = setup([key({})]);
		await fireEvent.click(getAllByRole('button', { name: /New key/ })[0]);
		const every = getByRole('group', { name: 'Actions on every content type' });
		await fireEvent.click(within(every).getByRole('checkbox', { name: 'Create' }));
		const roles = getByRole('group', { name: 'Roles' });
		expect(roles.textContent).toContain('needs the editor role');
		expect((getByRole('button', { name: 'Create' }) as HTMLButtonElement).disabled).toBe(true);
	});

	it('holds a key to the schemas and actions ticked for each', async () => {
		const { getAllByRole, getByRole, getByLabelText } = setup([key({})]);
		await fireEvent.click(getAllByRole('button', { name: /New key/ })[0]);
		await fireEvent.click(getByRole('radio', { name: 'Chosen content types' }));
		await fireEvent.click(getByLabelText('Read posts'));
		await fireEvent.click(getByLabelText('Create posts'));
		expect(sent('scopes')).toEqual(['content.posts:read', 'content.posts:create']);
		expect(sent('schemas')).toEqual(['posts']);
	});

	it('offers each route group the engine lists, with its routes', async () => {
		const { getAllByRole, getByRole } = setup([key({})]);
		await fireEvent.click(getAllByRole('button', { name: /New key/ })[0]);
		await fireEvent.click(getByRole('button', { name: /Flows/ }));
		expect(document.body.textContent).toContain('/api/v1/flows/{slug}');
		expect(document.body.querySelector('#key-names-flows')).toBeTruthy();
	});

	it('grants reading the API reference, so an AI agent can read the OpenAPI document', async () => {
		const { getAllByRole, getByRole } = setup([key({})]);
		await fireEvent.click(getAllByRole('button', { name: /New key/ })[0]);
		await fireEvent.click(getByRole('button', { name: /API reference/ }));
		expect(document.body.textContent).toContain('/api/admin/openapi.json');
		await fireEvent.click(within(getByRole('group', { name: 'Actions on API reference' })).getByLabelText('Read'));
		expect(sent('scopes')).toEqual(['content:read', 'openapi.json:read']);
	});

	it('warns that GraphQL reads every schema when the key is held to some', async () => {
		const { getAllByRole, getByRole } = setup([key({})]);
		await fireEvent.click(getAllByRole('button', { name: /New key/ })[0]);
		const warning = 'GraphQL reads every content type, whatever you chose above.';
		await fireEvent.click(getByRole('button', { name: /GraphQL/ }));
		expect(document.body.textContent).not.toContain(warning);
		await fireEvent.click(getByRole('radio', { name: 'Chosen content types' }));
		expect(document.body.textContent).toContain(warning);
	});

	it('flags a flow name that cannot be part of a scope', async () => {
		const { getAllByRole, getByRole } = setup([key({})]);
		await fireEvent.click(getAllByRole('button', { name: /New key/ })[0]);
		await fireEvent.click(getByRole('button', { name: /Flows/ }));
		const names = document.body.querySelector<HTMLInputElement>('#key-names-flows')!;
		await fireEvent.input(names, { target: { value: 'order sync' } });
		expect(document.body.textContent).toContain('"order sync" is not an endpoint name.');
	});

	it('edits a key\'s limits in a drawer with all three windows', async () => {
		const { getByRole } = setup([key({ monthly_limit: 900, daily_limit: 90, hourly_limit: 9 })]);
		await fireEvent.click(getByRole('button', { name: 'Request limits for deploy' }));
		const value = (id: string) => document.body.querySelector<HTMLInputElement>(`#${id}`)?.value;
		expect([value('key-limit-hourly_limit'), value('key-limit-daily_limit'), value('key-limit-monthly_limit')]).toEqual(['9', '90', '900']);
	});

	it('says the keys could not be read instead of inviting a first key', () => {
		const { container, queryByRole } = setup({ ok: false, gate: { state: 'error', message: 'The API keys could not be read.' } });
		expect(container.textContent).toContain('The API keys could not be read.');
		expect(container.textContent).not.toContain('No API keys yet');
		expect(queryByRole('button', { name: /New key/ })).toBeNull();
	});

	it('keeps the search and the page size on each status link, and the search on the pager', () => {
		appState.page.url = new URL('http://admin/admin/api-keys?q=deploy&status=active&limit=100&offset=100');
		const { container } = setup([key({})], { total: 120, q: 'deploy', status: 'active' });
		appState.page.url = new URL('http://admin/admin/api-keys');
		const hrefs = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href') ?? '');
		expect(hrefs).toContain('/admin/api-keys?q=deploy&limit=100&status=revoked');
		expect(hrefs).toContain('/admin/api-keys?q=deploy&limit=100');
		expect(container.querySelector('a[href="/admin/api-keys?status=active&q=deploy&limit=50&offset=50"]')).toBeTruthy();
	});

	it('offers to clear filters that match nothing, rather than inviting a first key', () => {
		appState.page.url = new URL('http://admin/admin/api-keys?q=nothing+like+it');
		const { container } = setup([], { q: 'nothing like it' });
		appState.page.url = new URL('http://admin/admin/api-keys');
		expect(container.textContent).toContain('No keys match these filters');
		expect(container.textContent).not.toContain('No API keys yet');
		expect(container.querySelector('a[href="/admin/api-keys"]')?.textContent?.trim()).toBe('Clear filters');
	});

	it('says the usage is unknown when its read failed, not that there was none', () => {
		const { container } = setup([key({})], { usageUnknown: ['k1'] });
		expect(container.textContent).toContain('Could not load usage');
	});

	it('says in the drawer that the schemas could not be read', async () => {
		const { getAllByRole, getByRole } = setup([key({})], { schemaNames: [], schemasFailed: true });
		await fireEvent.click(getAllByRole('button', { name: /New key/ })[0]);
		await fireEvent.click(getByRole('radio', { name: 'Chosen content types' }));
		expect(document.body.textContent).toContain('Could not load the content types');
		expect(document.body.textContent).not.toContain('No content types yet.');
	});

	it('names the key in the delete confirmation', async () => {
		setup([key({})]);
		expect(await deleteTitle()).toBe('Delete API key deploy?');
	});

	it('shows the new key once in a field that copies it and confirms', async () => {
		vi.useFakeTimers();
		const writeText = vi.fn(async (_text: string) => {});
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		setup([key({})], {}, { created: true, raw_key: 'ly_live_secret', key_name: 'deploy' });

		expect((screen.getByLabelText('API key') as HTMLInputElement).value).toBe('ly_live_secret');
		await fireEvent.click(screen.getByRole('button', { name: 'Copy key' }));
		await vi.advanceTimersByTimeAsync(0);
		expect(writeText).toHaveBeenCalledWith('ly_live_secret');
		expect(screen.getByText('Copied')).toBeTruthy();

		await vi.advanceTimersByTimeAsync(1500);
		expect(screen.queryByText('Copied')).toBeNull();
	});

	it('shows the whole new key across lines instead of one truncated line', () => {
		setup([key({})], {}, { created: true, raw_key: 'ly_live_secret', key_name: 'deploy' });
		const field = screen.getByLabelText('API key');
		expect(field.tagName).toBe('TEXTAREA');
		expect(field.className).toContain('wrap-anywhere');
		expect(field.className).toContain('whitespace-pre-wrap');
	});

	it('keeps the way to copy the key by hand after a copy fails', async () => {
		vi.useFakeTimers();
		const writeText = vi.fn(async (_text: string) => {
			throw new Error('denied');
		});
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		Object.defineProperty(document, 'execCommand', { value: vi.fn(() => false), configurable: true });
		setup([key({})], {}, { created: true, raw_key: 'ly_live_secret', key_name: 'deploy' });
		const hint = 'If the copy fails, select the key and copy it yourself.';

		await fireEvent.click(screen.getByRole('button', { name: 'Copy key' }));
		await vi.advanceTimersByTimeAsync(0);
		expect(screen.getByText('Could not copy. Select the value and copy it yourself.')).toBeTruthy();

		await vi.advanceTimersByTimeAsync(1500);
		expect(screen.queryByText('Could not copy. Select the value and copy it yourself.')).toBeNull();
		expect(screen.getByText(hint)).toBeTruthy();
	});
});

// Every action answers into one `form`. A failure from one action must not
// read as another form's failure.
describe('API keys failures stay with their own action', () => {
	const dialog = () => document.body.querySelector('[role="dialog"]');

	it('shows a failed revoke on the page and never inside the next New key drawer', async () => {
		const { getAllByRole } = setup([key({})], {}, { action: 'revoke', error: 'Could not revoke the API key. Try again.' });
		expect(document.body.textContent).toContain('Could not revoke the API key. Try again.');
		await fireEvent.click(getAllByRole('button', { name: /New key/ })[0]);
		expect(dialog()?.textContent).not.toContain('Could not revoke the API key. Try again.');
	});

	it('keeps a failed create out of the request limits drawer', async () => {
		const failed = { action: 'create', error: 'Check the highlighted fields.', fields: { hourly_limit: 'Too high' } };
		const { getByRole } = setup([key({})], {}, failed);
		await fireEvent.click(getByRole('button', { name: 'Request limits for deploy' }));
		expect(dialog()?.textContent).not.toContain('Check the highlighted fields.');
		expect(dialog()?.textContent).not.toContain('Too high');
	});

	it('shows a limits failure that comes back while its drawer is open', async () => {
		const rendered = setup([key({})]);
		await fireEvent.click(rendered.getByRole('button', { name: 'Request limits for deploy' }));
		const data = { keys: { ok: true, value: [key({})] }, usageMap: {}, usageUnknown: [], month: '2026-10', total: 1, limit: 50, offset: 0, schemaNames: [], catalog: null };
		await rendered.rerender({ data, form: { action: 'limit', error: 'Could not save the request limits. Try again.' } } as never);
		expect(dialog()?.textContent).toContain('Could not save the request limits. Try again.');
	});
});

describe('the action checkboxes of a new key under a finger', () => {
	// The rows wrapped 8px apart, so each checkbox's 44px hit area took part
	// of the one below it.
	const spaced = (group: HTMLElement) => !!group.querySelector('[class*="coarse:gap-y-"]');

	it('spaces the actions on every schema and on a route group so their hit areas do not overlap', async () => {
		const { getAllByRole, getByRole } = setup([key({})]);
		await fireEvent.click(getAllByRole('button', { name: /New key/ })[0]);
		expect(spaced(getByRole('group', { name: 'Actions on every content type' }))).toBe(true);
		await fireEvent.click(getByRole('button', { name: /Flows/ }));
		expect(spaced(getByRole('group', { name: 'Actions on Flows' }))).toBe(true);
	});
});

describe('server key badges', () => {
	it('names the site of a server key, and says only Server key when the site name is unknown', () => {
		setup([key({ id: 'k1', name: 'Server key: Agency' }), key({ id: 'k2', name: 'Server key: Shop' }), key({ id: 'k3', name: 'deploy' })], {
			serverKeySites: { k1: 'Agency', k2: '' },
		});
		const badges = [...document.querySelectorAll('td')].map((td) => td.textContent?.replace(/\s+/g, ' ').trim()).filter((t) => t?.startsWith('Server key:'));
		expect(badges).toEqual(['Server key: Agency Server key of Agency', 'Server key: Shop Server key']);
		expect(document.body.textContent).not.toContain('a site');
	});
});

describe('API key roles', () => {
	it('names each role in words', () => {
		const { container } = setup([key({ roles: ['super_admin', 'editor'] })]);
		const row = container.querySelector('tbody tr') as HTMLElement;
		expect(row.textContent).toContain('Super admin');
		expect(row.textContent).toContain('Editor');
		expect(row.textContent).not.toContain('super_admin');
	});
});

describe('API keys of one account', () => {
	const creator = '00000000-0000-4000-8000-0000000000a1';

	it('says the list is narrowed, and keeps the account through a search', () => {
		const { container, getByRole } = setup([key({})], { createdBy: creator });
		expect(container.textContent).toContain('Only the keys one account created');
		expect(getByRole('link', { name: 'Show every key' })).toBeTruthy();
		expect(container.querySelector<HTMLInputElement>('input[name="created_by"]')?.value).toBe(creator);
	});

	it('says no key matches when the account created none', () => {
		const { container } = setup([], { createdBy: creator });
		expect(container.textContent).toContain('No keys match these filters');
	});
});
