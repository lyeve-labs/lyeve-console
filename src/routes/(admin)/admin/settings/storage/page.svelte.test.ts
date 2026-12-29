// @vitest-environment jsdom
import { render, cleanup } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/forms', () => ({ enhance: () => ({ destroy: () => {} }) }));

import StoragePage from './+page.svelte';
import type { StorageProvider } from '#lib/api/storage.ts';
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
	data: { providers: [provider], gate: { state: 'ok' }, canConfigure: true, ...over } as never,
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

describe('the provider that receives uploads', () => {
	it('marks the provider in use', () => {
		const { getByText } = render(StoragePage, { props: props({ health: [{ provider_id: 'p1', status: 'healthy' }] }) });
		expect(getByText('Receiving uploads')).toBeTruthy();
	});

	it('says so and marks none when the health report could not be loaded', () => {
		const { container, queryByText } = render(StoragePage, { props: props({ health: null }) });
		expect(container.textContent).toContain('Could not load the health of these providers.');
		expect(container.textContent).not.toContain('No provider here can receive uploads.');
		expect(queryByText('Receiving uploads')).toBeNull();
	});

	it('marks none while the only provider fails its health check, and names it on its row', () => {
		const { container, queryByText } = render(StoragePage, { props: props({ health: [{ provider_id: 'p1', status: 'unhealthy' }] }) });
		expect(queryByText('Receiving uploads')).toBeNull();
		expect(container.textContent).toContain('No provider here can receive uploads.');
		expect(container.querySelector('tbody')?.textContent).toContain('Out of use after failed health checks');
		const state = (health: unknown) => render(StoragePage, { props: props({ health }) }).container.querySelector('tbody td:nth-child(3) span')?.className;
		const failing = state([{ provider_id: 'p1', status: 'unhealthy' }]);
		cleanup();
		expect(failing).not.toBe(state([{ provider_id: 'p1', status: 'healthy' }]));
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

	it('does not promise the engine directory to a tenant with no provider', () => {
		const said = text({ providers: [], health: [] });
		expect(said).not.toContain("Uploads are written to the engine's own directory.");
		expect(said).toContain("This tenant's uploads must stay in eu-west-1.");
		expect(said).toContain('They go to a provider the default tenant has in that region');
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
