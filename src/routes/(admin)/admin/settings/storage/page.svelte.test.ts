// @vitest-environment jsdom
import { render, cleanup, fireEvent } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/forms', () => ({ enhance: () => ({ destroy: () => {} }) }));

import StoragePage from './+page.svelte';
import { providerBodyFrom, type StorageProvider } from '#lib/api/storage.ts';
import { outlineSkips } from '#lib/test-outline.ts';

afterEach(cleanup);

const provider: StorageProvider = {
	id: 'p1',
	tenant_id: 'default',
	provider_type: 's3',
	name: 'Uploads bucket',
	bucket: 'uploads',
	use_ssl: true,
	path_style: false,
	cost_weight: 1,
	priority: 10,
	enabled: true,
	local_public_unsigned: false,
	created_at: '2026-10-01T00:00:00Z',
	updated_at: '2026-10-01T00:00:00Z',
};

const props = (over: Record<string, unknown> = {}) => ({
	data: { providers: [provider], health: [], region: '', tenant: 'default', gate: { state: 'ok' }, canConfigure: true, ...over } as never,
	form: null as never,
});

// The storage plugin takes a create, a change and a delete from a super
// admin only. An admin may test a provider and nothing else.
describe('Storage controls by role', () => {
	it('offers a super admin the delete', () => {
		const { container } = render(StoragePage, { props: props() });
		expect(container.querySelector('[aria-label="Delete Uploads bucket"]')).not.toBeNull();
	});

	it('withholds the delete from an admin and says who can change a provider', () => {
		const { container } = render(StoragePage, { props: props({ canConfigure: false }) });
		expect(container.querySelector('[aria-label="Delete Uploads bucket"]')).toBeNull();
		expect(container.querySelector('[aria-label="Test Uploads bucket"]')).not.toBeNull();
		expect(container.textContent).toContain('Only a super admin can add, change or delete a provider.');
	});

	it('offers the action that fills an empty list to a super admin only', () => {
		const owner = render(StoragePage, { props: props({ providers: [] }) });
		expect(owner.getAllByRole('button', { name: /new provider/i }).length).toBeGreaterThan(1);
		cleanup();

		const admin = render(StoragePage, { props: props({ providers: [], canConfigure: false }) });
		expect(admin.queryByRole('button', { name: /new provider/i })).toBeNull();
	});
});

// A provider that is on takes uploads as soon as it is saved, and the page
// says to test one first.
describe('the New provider form', () => {
	const enabled = () => (document.querySelector('input[type="hidden"][name="enabled"]') as HTMLInputElement).value;

	it('opens with Enabled off', async () => {
		const { getByRole } = render(StoragePage, { props: props() });
		await fireEvent.click(getByRole('button', { name: /new provider/i }));
		expect(enabled()).toBe('false');
	});

	it('opens with Enabled off after an enabled provider was edited', async () => {
		const { getByRole } = render(StoragePage, { props: props() });
		await fireEvent.click(getByRole('button', { name: 'Edit Uploads bucket' }));
		expect(enabled()).toBe('true');
		await fireEvent.click(getByRole('button', { name: /new provider/i }));
		expect(enabled()).toBe('false');
	});
});

describe('the provider that receives uploads', () => {
	it('marks the provider in use', () => {
		const { getByText } = render(StoragePage, { props: props({ health: [{ provider_id: 'p1', status: 'healthy' }] }) });
		expect(getByText('Receiving uploads')).toBeTruthy();
	});

	it('says so and marks none when the health report could not be loaded', () => {
		const { container, queryByText } = render(StoragePage, { props: props({ health: null }) });
		expect(container.textContent).toContain('Could not load the health of these providers.');
		expect(container.textContent).not.toContain('No provider here can receive uploads');
		expect(queryByText('Receiving uploads')).toBeNull();
	});

	it('marks none while the only provider fails its health check, and names it on its row', () => {
		const { container, queryByText } = render(StoragePage, { props: props({ health: [{ provider_id: 'p1', status: 'unhealthy' }] }) });
		expect(queryByText('Receiving uploads')).toBeNull();
		expect(container.textContent).toContain('No provider here can receive uploads');
		expect(container.querySelector('tbody')?.textContent).toContain('Out of use after failed health checks');
		const state = (health: unknown) => render(StoragePage, { props: props({ health }) }).container.querySelector('tbody td:nth-child(3) span')?.className;
		const failing = state([{ provider_id: 'p1', status: 'unhealthy' }]);
		cleanup();
		expect(failing).not.toBe(state([{ provider_id: 'p1', status: 'healthy' }]));
	});
});

describe('uploads that go to no provider of the tenant', () => {
	const text = (over: Record<string, unknown>) => (render(StoragePage, { props: props(over) }).container.textContent ?? '').replace(/\s+/g, ' ');
	const DIRECTORY = "Uploads are written to the engine's own directory.";
	const SHARED = "Uploads go to a provider of the default tenant, or to the engine's own directory if none of them can receive uploads.";

	it("sends a tenant with no provider to the default tenant's, and the default tenant to the engine's directory", () => {
		expect(text({ providers: [], tenant: 'acme' })).toContain(SHARED);
		cleanup();
		const own = text({ providers: [], tenant: 'default' });
		expect(own).toContain(DIRECTORY);
		expect(own).not.toContain(SHARED);
	});

	it('names both places when the engine does not say which tenant it is', () => {
		expect(text({ providers: [], tenant: null })).toContain(SHARED);
	});

	it.each([
		['fails its health check', { health: [{ provider_id: 'p1', status: 'unhealthy' }] }],
		['is disabled', { providers: [{ ...provider, enabled: false }] }],
	])('says where uploads go while the only provider %s', (_, state) => {
		expect(text({ ...state, tenant: 'acme' })).toContain(
			"No provider here can receive uploads, so they go to a provider of the default tenant, or to the engine's own directory if none of them can receive uploads.",
		);
		cleanup();
		expect(text({ ...state, tenant: 'default' })).toContain("No provider here can receive uploads, so they go to the engine's own directory.");
	});

	it('names no provider for a session with no tenant', () => {
		const said = text({ tenant: '', health: [{ provider_id: 'p1', status: 'healthy' }] });
		expect(said).toContain("Your session has no tenant, so this list shows every tenant's providers.");
		expect(said).not.toContain('New uploads go to');
		expect(said).not.toContain('Receiving uploads');
		cleanup();
		const empty = text({ tenant: '', providers: [] });
		expect(empty).toContain('You cannot upload files without a tenant.');
		expect(empty).not.toContain(DIRECTORY);
		expect(empty).not.toContain(SHARED);
	});

	it('says a provider whose credentials do not decrypt receives nothing, and where uploads go', () => {
		const said = text({ providers: [{ ...provider, credentials_unavailable: true }], tenant: 'default' });
		expect(said).toContain('1 provider has credentials that can no longer be decrypted, so it receives no uploads.');
		expect(said).toContain("so they go to the engine's own directory.");
	});

	it('says the health report failed when there is no provider either', () => {
		const said = text({ providers: [], health: null, tenant: null });
		expect(said).toContain('Could not load where uploads go. Reload the page to try again.');
		expect(said).not.toContain(SHARED);
	});
});

describe('a tenant pinned to a region', () => {
	const us = { ...provider, id: 'us', name: 'Virginia bucket', region: 'us-east-1', priority: 0 };
	const eu = { ...provider, id: 'eu', name: 'Ireland bucket', region: 'eu-west-1', priority: 9 };
	const health = [{ provider_id: 'us', status: 'healthy' }, { provider_id: 'eu', status: 'healthy' }];
	const text = (over: Record<string, unknown>) =>
		(render(StoragePage, { props: props({ health, region: 'eu-west-1', ...over }) }).container.textContent ?? '').replace(/\s+/g, ' ');

	it('names the provider in the region over a better one elsewhere', () => {
		const said = text({ providers: [us, eu] });
		expect(said).toContain('New uploads go to Ireland bucket.');
		expect(said).toContain("This tenant's uploads must stay in eu-west-1");
		expect(said).toContain('Outside eu-west-1');
	});

	it('names no provider when none is in the region, and says what to add', () => {
		const said = text({ providers: [us] });
		expect(said).not.toContain('New uploads go to');
		expect(said).not.toContain('Receiving uploads');
		expect(said).toContain("This tenant's uploads must stay in eu-west-1, and no provider here in that region can receive them.");
		expect(said).toContain('save it with Enabled on');
	});

	it('says whether the uploads are refused or go to the default tenant', () => {
		const SHARED = 'They go to a provider the default tenant has in that region, and are refused if none there can receive them.';
		const refused = text({ providers: [us], tenant: 'acme' });
		expect(refused).toContain('They are refused.');
		expect(refused).not.toContain(SHARED);
		cleanup();
		expect(text({ providers: [{ ...us, enabled: false }], tenant: 'acme' })).toContain(SHARED);
		cleanup();
		expect(text({ providers: [{ ...us, enabled: false }], tenant: 'default' })).toContain('They are refused.');
	});

	it('does not promise the engine directory to a tenant with no provider', () => {
		const said = text({ providers: [], health: [] });
		expect(said).not.toContain("Uploads are written to the engine's own directory.");
		expect(said).toContain("This tenant's uploads must stay in eu-west-1.");
		expect(said).toContain('They are refused until a provider in that region can receive them.');
		expect(said).not.toContain('They go to a provider the default tenant has in that region');
		cleanup();
		expect(text({ providers: [], health: [], tenant: 'acme' })).toContain('They go to a provider the default tenant has in that region');
		cleanup();
		expect(text({ providers: [], health: null, region: '' })).not.toContain("Uploads are written to the engine's own directory.");
		cleanup();
		expect(text({ providers: [], health: [], region: '' })).toContain("Uploads are written to the engine's own directory.");
	});
});

describe('the provider drawer', () => {
	const failed = { action: 'create', providerError: 'Could not create the provider. Try again.' };

	it('keeps a failed create out of an edit opened after it', async () => {
		const { getByRole } = render(StoragePage, { props: { ...props(), form: failed as never } });
		getByRole('button', { name: 'Edit Uploads bucket' }).click();
		await new Promise((r) => setTimeout(r, 0));
		const drawer = document.body.querySelector('form#provider-form');
		expect(drawer).not.toBeNull();
		expect(drawer?.textContent).not.toContain('Could not create the provider. Try again.');
	});

	it('shows a failed create that came back while the create drawer was open', async () => {
		const { getAllByRole, rerender } = render(StoragePage, { props: props() });
		getAllByRole('button', { name: /new provider/i })[0].click();
		await new Promise((r) => setTimeout(r, 0));
		await rerender({ ...props(), form: failed as never });
		expect(document.body.querySelector('form#provider-form')?.textContent).toContain('Could not create the provider. Try again.');
	});
});

describe('an edit save', () => {
	it('sends back the stored cost weight on an edit', async () => {
		const { getByRole } = render(StoragePage, { props: props() });
		getByRole('button', { name: 'Edit Uploads bucket' }).click();
		await new Promise((r) => setTimeout(r, 0));
		const drawer = document.body.querySelector('form#provider-form') as HTMLFormElement;
		expect(new FormData(drawer).get('cost_weight')).toBe('1');
	});

	// The plugin replaces the stored endpoint with whatever the save sends, so
	// an Azure row's custom endpoint has to be on the form to survive a save.
	it("carries an Azure row's stored endpoint, optional, on its edit form", async () => {
		const azure = { ...provider, provider_type: 'azure_blob', name: 'Blob store', endpoint: 'https://files.example.com' };
		const { getByRole } = render(StoragePage, { props: props({ providers: [azure] }) });
		getByRole('button', { name: 'Edit Blob store' }).click();
		await new Promise((r) => setTimeout(r, 0));
		const drawer = document.body.querySelector('form#provider-form') as HTMLFormElement;
		expect(new FormData(drawer).get('endpoint')).toBe('https://files.example.com');
		expect((drawer.querySelector('#provider-endpoint') as HTMLInputElement).required).toBe(false);
	});

	const cdn_base_url = 'https://cdn.example.com';
	const flags = { use_ssl: false, path_style: true, cost_weight: 0.4, priority: 7, enabled: false, local_public_unsigned: false };
	const stored: Record<string, Partial<StorageProvider>> = {
		s3: { ...flags, region: 'eu-west-1', bucket: 'b', endpoint: 'https://s3.example.com', cdn_base_url },
		minio: { ...flags, region: 'eu-west-1', bucket: 'b', endpoint: 'https://minio.example.com', cdn_base_url },
		gcs: { ...flags, region: 'eu-west-1', bucket: 'b', cdn_base_url },
		azure_blob: { ...flags, region: 'eu-west-1', bucket: 'b', endpoint: 'https://files.example.com', cdn_base_url },
		local: { ...flags, region: 'eu-west-1', endpoint: '/data', cdn_base_url, local_public_unsigned: true },
	};

	/** The body a save sends after an edit types over the named fields. */
	async function savedBody(type: string, over: Partial<StorageProvider>, typed: Record<string, string> = {}) {
		const row = { ...provider, provider_type: type, name: 'Store', ...stored[type], ...over };
		const { getByRole } = render(StoragePage, { props: props({ providers: [row] }) });
		getByRole('button', { name: 'Edit Store' }).click();
		await new Promise((r) => setTimeout(r, 0));
		const drawer = document.body.querySelector('form#provider-form') as HTMLFormElement;
		for (const [key, value] of Object.entries(typed)) {
			const input = drawer.querySelector(`#provider-${key}`) as HTMLInputElement;
			input.value = value;
			input.dispatchEvent(new Event('input', { bubbles: true }));
		}
		return providerBodyFrom(new FormData(drawer), false);
	}

	it.each(Object.keys(stored))('sends every stored setting of a %s provider back when only its name changes', async (type) => {
		expect(await savedBody(type, {}, { name: 'Renamed' })).toEqual({ body: { provider_type: type, name: 'Renamed', ...stored[type] } });
	});

	it.each(Object.keys(stored))('sends the region typed over the stored one of a %s provider', async (type) => {
		expect(await savedBody(type, {}, { region: 'us-east-1' })).toMatchObject({ body: { region: 'us-east-1' } });
	});

	it.each(['gcs', 'azure_blob', 'local'])('saves a %s provider whose region is cleared or was never set', async (type) => {
		const cleared = await savedBody(type, {}, { region: '' });
		cleanup();
		const never = await savedBody(type, { region: undefined });
		for (const sent of [cleared, never]) {
			expect(sent).toHaveProperty('body');
			expect((sent as { body: object }).body).not.toHaveProperty('region');
		}
	});

	it.each(['s3', 'minio'])('asks for the region of a %s provider when it is cleared or was never set', async (type) => {
		expect(await savedBody(type, {}, { region: '' })).toEqual({ error: 'Enter region.' });
		cleanup();
		expect(await savedBody(type, { region: undefined })).toEqual({ error: 'Enter region.' });
	});
});

// A heading list that jumps from h1 to h3 reads to a screen reader as a
// missing section.
describe('heading outline', () => {
	it('steps its headings down one level at a time', () => {
		const { container } = render(StoragePage, { props: props() });
		expect(outlineSkips(container)).toEqual([]);
	});

	it('steps its headings down one level at a time with nothing in it yet', () => {
		const { container } = render(StoragePage, { props: props({ providers: [] }) });
		expect(outlineSkips(container)).toEqual([]);
	});

	it('steps its headings down one level at a time while the feature is not enabled', () => {
		const { container } = render(StoragePage, { props: props({ gate: { state: 'locked', upgradeUrl: '' } }) });
		expect(container.querySelector('[data-testid="not-enabled"]')).toBeTruthy();
		expect(outlineSkips(container)).toEqual([]);
	});
});
