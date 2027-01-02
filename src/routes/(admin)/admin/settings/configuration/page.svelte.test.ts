// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/forms', () => ({ enhance: () => ({ destroy() {} }) }));

import ConfigurationPage from './+page.svelte';
import { firstLoad } from '#lib/progressive.svelte.ts';

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

const settings = [
	{ key: 'jwt_expiry_secs', source: 'admin', value: '900', editable: true, description: 'How long a session token lives.', default: '3600' },
	{ key: 'database_url', source: 'env', value: 'postgres://db', editable: false },
	{ key: 'smtp_password', source: 'file', origin: '/etc/lyeve/lyeve.yaml', editable: false, secret: true, pinned_by: 'file' },
];

function props(over: Record<string, unknown> = {}, form: unknown = null) {
	return {
		data: {
			provenance: { ok: true, value: { settings, counts: { env: 1, file: 1, admin: 1 }, suppressed: [] } },
			plugin: null,
			...over,
		},
		form,
	} as never;
}

/** The block that holds one setting: the widest ancestor of its name that names no other setting. */
function row(key: string): HTMLElement {
	let el = screen.getByText(key, { selector: 'code' }) as HTMLElement;
	const others = settings.map((s) => s.key).filter((k) => k !== key);
	while (el.parentElement && !others.some((k) => el.parentElement?.textContent?.includes(k))) el = el.parentElement;
	return el;
}

describe('the configuration page', () => {
	it('saves an editable setting from its own row', async () => {
		render(ConfigurationPage, { props: props() });
		const input = screen.getByLabelText('jwt_expiry_secs') as HTMLInputElement;
		await fireEvent.input(input, { target: { value: '1800' } });
		const form = input.closest('form') as HTMLFormElement;
		expect(form.getAttribute('action')).toBe('?/save');
		const sent = new FormData(form);
		expect([sent.get('key'), sent.get('value'), sent.get('secret')]).toEqual(['jwt_expiry_secs', '1800', 'false']);
	});

	it('says what pins a setting it cannot edit, and never shows a stored secret', () => {
		render(ConfigurationPage, { props: props() });
		expect(row('database_url').textContent).toContain('Set by an environment variable, which always wins.');
		expect(row('database_url').querySelector('form')).toBeNull();
		const secret = row('smtp_password');
		expect(secret.textContent).toContain('Set in /etc/lyeve/lyeve.yaml. Tag the value !overridable there to edit it here.');
		expect(secret.textContent).toContain('Stored, not shown.');
	});

	it('says where to set one that no tag or saved value can change', () => {
		const fixed = [
			{ key: 'kms_region', source: 'file', value: 'eu-west-1', origin: '/etc/lyeve/lyeve.yaml', editable: false, pinned_by: 'operator' },
			{ key: 'jwt_alg', source: 'default', editable: false, pinned_by: 'env_only' },
			{ key: 'lyeve_license_key', source: 'default', editable: false, secret: true, pinned_by: 'boot' },
		];
		render(ConfigurationPage, { props: props({ provenance: { ok: true, value: { settings: fixed, counts: {}, suppressed: [] } } }) });
		const text = document.body.textContent ?? '';
		expect(text).toContain('Set in /etc/lyeve/lyeve.yaml. Change it there, then restart the engine.');
		expect(text).toContain('This cannot be changed here. Set it in the environment or the configuration file, then restart the engine.');
		expect(text).toContain('This cannot be changed here. Set its environment variable, then restart the engine.');
		expect(text).not.toContain('Tag the value');
		expect(text).toContain('kms_region: <value>');
		expect(text, 'the engine does not read this one from the file').not.toContain('jwt_alg: <value>');
		expect(text, 'the only secret has no value').not.toContain('Stored, not shown.');
		expect(text).toContain('Not set.');
	});

	it('saves a setting the engine reads at start and says it applies at the next restart', async () => {
		const atStart = { key: 'refresh_token_ttl_secs', source: 'default', editable: true, read_at_start: true };
		render(ConfigurationPage, {
			props: props(
				{ provenance: { ok: true, value: { settings: [atStart], counts: {}, suppressed: [] } } },
				{ key: 'refresh_token_ttl_secs', success: true }
			),
		});
		const input = screen.getByLabelText('refresh_token_ttl_secs') as HTMLInputElement;
		expect(input.closest('form')?.getAttribute('action')).toBe('?/save');
		expect(document.body.textContent).toContain('A saved value applies at the next restart.');
		expect(document.body.textContent).toContain('Saved. It applies when the engine next restarts.');
		expect(document.body.textContent).not.toContain('Saved. It applies now.');
	});

	it('shows a refused save under the setting it belongs to only', () => {
		render(ConfigurationPage, { props: props({}, { key: 'jwt_expiry_secs', error: 'jwt_expiry_secs must be at least 60' }) });
		expect(row('jwt_expiry_secs').textContent).toContain('jwt_expiry_secs must be at least 60');
		expect(screen.getAllByRole('alert').filter((a) => a.textContent?.includes('at least 60'))).toHaveLength(1);
	});

	it('filters by name or by what a setting does', async () => {
		render(ConfigurationPage, { props: props() });
		await fireEvent.input(screen.getByPlaceholderText('Name or what it does'), { target: { value: 'session token' } });
		expect(screen.queryByText('database_url', { selector: 'code' })).toBeNull();
		expect(screen.getByText('jwt_expiry_secs', { selector: 'code' })).toBeTruthy();
		await fireEvent.input(screen.getByPlaceholderText('Name or what it does'), { target: { value: 'nothing like this' } });
		expect(screen.getByText('No settings match this search')).toBeTruthy();
	});

	it('warns about settings an empty variable holds empty', () => {
		render(ConfigurationPage, {
			props: props({ provenance: { ok: true, value: { settings, counts: {}, suppressed: ['redis_url'] } } }),
		});
		expect(screen.getByText('Set to empty by an environment variable')).toBeTruthy();
		expect(screen.getByText('redis_url')).toBeTruthy();
	});

	it('lists only the settings of the plugin it was opened for', () => {
		render(ConfigurationPage, { props: props({ plugin: { name: 'auth', found: true, keys: ['jwt_expiry_secs'] } }) });
		expect(screen.getByText(/Showing the settings of the/)).toBeTruthy();
		expect(screen.queryByText('database_url', { selector: 'code' })).toBeNull();
		expect(screen.getByRole('link', { name: 'Show every setting' }).getAttribute('href')).toBe('/admin/settings/configuration');
	});

	it('says a failed read is a failure, not an engine with nothing set', () => {
		const { container } = render(ConfigurationPage, { props: props({ provenance: { ok: false, gate: { state: 'unavailable' } } }) });
		expect(container.textContent).not.toContain('No settings to show');
		expect(screen.queryByLabelText('jwt_expiry_secs')).toBeNull();
	});

	describe('a long list', () => {
		const many = Array.from({ length: 60 }, (_, i) => ({ key: `setting_${i}`, source: 'admin', value: '', editable: true }));
		const renderMany = () =>
			render(ConfigurationPage, {
				props: props({ provenance: { ok: true, value: { settings: many, counts: { admin: 60 }, suppressed: [] } } }),
			});

		afterEach(() => {
			firstLoad.done = false;
		});

		it('draws every setting at once on a full page load, as the server rendered it', () => {
			const { container } = renderMany();
			expect(container.querySelectorAll('form')).toHaveLength(60);
		});

		it('after a client-side navigation, draws the first settings with the page and the rest after it paints', () => {
			vi.useFakeTimers();
			firstLoad.done = true;
			const { container } = renderMany();
			const drawn = () => container.querySelectorAll('form').length;
			expect(drawn()).toBe(12);

			for (let i = 0; i < 3; i++) {
				vi.advanceTimersToNextFrame();
				vi.advanceTimersToNextTimer();
				flushSync();
			}
			expect(drawn()).toBe(60);
			expect(screen.getByLabelText('setting_59')).toBeTruthy();
		});
	});
});
