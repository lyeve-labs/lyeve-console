// @vitest-environment jsdom
import { render, cleanup } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
	page: { status: 500, error: null as { message: string } | null, url: new URL('http://admin.test/admin/content/posts?page=2'), route: { id: null as string | null } },
}));

vi.mock('$app/state', () => state);
vi.mock('$app/navigation', () => ({ onNavigate: () => {} }));
vi.mock('$app/paths', () => ({ asset: (path: string) => path }));

import AdminError from './+error.svelte';
import UnderRootLayout from '../root-layout-page.test.svelte';
import { OUTAGE } from '#lib/outage.ts';

afterEach(cleanup);

function renderAt(status: number, message = '') {
	state.page.status = status;
	state.page.error = message ? { message } : null;
	// Under the root layout, which states the format the tab title takes.
	return render(UnderRootLayout, { props: { page: AdminError } });
}

describe('Admin error page', () => {
	it('shows the status code carried by the page state', () => {
		const { getByText } = renderAt(403);
		expect(getByText('403')).toBeTruthy();
	});

	// "Not found", the record's own sentence and a 404 badge said one thing
	// three times, and the way out was the dashboard rather than the list.
	it('says a missing record in one sentence and leads back to its list', () => {
		state.page.route = { id: '/(admin)/admin/releases/[id]' as never };
		const { getByRole, queryByText, queryByRole } = renderAt(404, 'This release no longer exists.');
		expect(getByRole('heading', { level: 2, name: 'This release no longer exists.' })).toBeTruthy();
		expect(getByRole('link', { name: 'Back to releases' }).getAttribute('href')).toBe('/admin/releases');
		expect(queryByText('Not found')).toBeNull();
		expect(queryByText('404')).toBeNull();
		expect(queryByRole('link', { name: /dashboard/i })).toBeNull();
		state.page.route = { id: null };
	});

	it('leads to the dashboard from a missing page that has no list', () => {
		const { getByRole, queryByText } = renderAt(404);
		expect(getByRole('heading', { level: 2, name: 'That page or record does not exist.' })).toBeTruthy();
		expect(getByRole('link', { name: /dashboard/i }).getAttribute('href')).toBe('/admin');
		expect(queryByText('404')).toBeNull();
	});

	// SvelteKit names an unknown route by its status text, in title case.
	it('says the console sentence for a 404 the framework named', () => {
		const { getByRole, queryByText } = renderAt(404, 'Not Found');
		expect(getByRole('heading', { level: 2, name: 'That page or record does not exist.' })).toBeTruthy();
		expect(queryByText('Not Found')).toBeNull();
	});

	it('offers a sign-in link for 401', () => {
		const { getByText, getByRole } = renderAt(401);
		expect(getByText('Not signed in')).toBeTruthy();
		expect(getByRole('link', { name: /sign in/i }).getAttribute('href')).toBe('/login');
	});

	// The reader of a 403 is signed in. The way out is the dashboard, and the
	// load's own words say which role the page needs.
	it('renders the access-denied face for 403 with the reason and the dashboard', () => {
		const { getByText, getByRole, queryByRole } = renderAt(403, 'Only a super admin can open this page.');
		expect(getByText('No access')).toBeTruthy();
		expect(getByText('Only a super admin can open this page.')).toBeTruthy();
		expect(getByRole('link', { name: /dashboard/i }).getAttribute('href')).toBe('/admin');
		expect(queryByRole('link', { name: /sign in/i })).toBeNull();
	});

	it("keeps the server face for 500, with the console's sentence as its description", () => {
		const { getByText, queryByText } = renderAt(500, 'Could not load this record.');
		expect(getByText('Could not complete the request')).toBeTruthy();
		expect(getByText('Could not load this record. Reload the page to try again.')).toBeTruthy();
		expect(queryByText('What the engine returned')).toBeNull();
	});

	it('renders the outage face for 503, with a retry of the same address', () => {
		const { getByText, getByRole, queryByRole } = renderAt(503, 'The customization could not be read.');
		expect(getByText(OUTAGE.title)).toBeTruthy();
		expect(getByText(OUTAGE.body)).toBeTruthy();
		expect(getByRole('link', { name: OUTAGE.action }).getAttribute('href')).toBe('/admin/content/posts?page=2');
		expect(queryByRole('link', { name: /sign in/i })).toBeNull();
		expect(document.title).toContain(OUTAGE.title);
	});
});
