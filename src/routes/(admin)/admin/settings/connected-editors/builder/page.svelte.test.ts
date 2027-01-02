// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Each form's submit handler, by its action, so a test can play an outcome through it.
const forms = vi.hoisted(() => ({
	submits: new Map<string, (input: unknown) => Promise<unknown>>(),
	byForm: new Map<HTMLFormElement, (input: unknown) => Promise<unknown>>(),
}));
vi.mock('$app/forms', () => ({
	enhance: (el: HTMLFormElement, submit: (input: unknown) => Promise<unknown>) => {
		forms.submits.set(el.getAttribute('action') ?? '', submit);
		forms.byForm.set(el, submit);
		return { destroy() {} };
	},
}));
vi.mock('$app/navigation', () => ({ goto: vi.fn(), refreshAll: vi.fn(async () => {}) }));
const app = vi.hoisted(() => ({
	page: { url: new URL('http://admin/admin/settings/connected-editors/builder') },
	navigating: { to: null as null | { url: URL } },
}));
vi.mock('$app/state', () => app);

const kit = vi.hoisted(() => ({ confirm: vi.fn(async (_t: string, _b?: string, _o?: unknown) => false) }));
vi.mock('@lyeve-labs/ui-kit', async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, confirm: kit.confirm };
});

import Page from './+page.svelte';
import { refreshAll } from '$app/navigation';
import { FORM_KEY_SAID, SAID, SERVER_KEY_SAID, STATIC_SITES_REFUSED } from '#lib/api/connected-editors.ts';
import { FORMS_TYPE_TAKEN, SUBMISSIONS_PUBLIC } from '#lib/api/form-destinations.ts';
import { pageServed } from '#lib/served.test-support.ts';

afterEach(cleanup);
beforeEach(() => {
	kit.confirm.mockReset();
	kit.confirm.mockResolvedValue(false);
	app.navigating.to = null;
	Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
});

function said(): string {
	return (document.body.textContent ?? '').replace(/\s+/g, ' ');
}

const SETTINGS = { allowed: true, lifetime_days: 90, show_schemas: ['posts', 'gone'], writes_per_minute: 120, max_writes_per_minute: 120 };

function props(over: Record<string, unknown> = {}, form: unknown = null) {
	return {
		data: {
			gate: { state: 'ok' },
			settings: { ok: true, value: SETTINGS },
			schemas: ['posts', 'products'],
			schemasGate: null,
			formSchemas: [],
			schemaLabels: {},
			submissions: 'absent',
			formsTypeTaken: false,
			flows: null,
			formsPreset: null,
			sites: null,
			canCreateServerKey: true,
			...over,
		} as never,
		form: form as never,
	};
}

describe('the page', () => {
	it('carries the strip with Builder settings marked', () => {
		render(Page, { props: props() });
		const tab = [...document.querySelectorAll('a[data-tab]')].find((t) => t.textContent?.trim() === 'Builder settings');
		expect(tab?.getAttribute('aria-current')).toBe('page');
	});

	it('shows four skeleton rows while the settings load', () => {
		app.navigating.to = { url: new URL('http://admin/admin/settings/connected-editors/builder') };
		const { container } = render(Page, { props: props() });
		expect(container.querySelectorAll('[data-testid="settings-loading"] > *')).toHaveLength(4);
	});

	it.each([
		[{ state: 'absent' }, 'Builder connections are not included in this build.'],
		[{ state: 'withheld' }, SAID.withheld],
	])('draws the area gate in place of the settings', (gate, words) => {
		render(Page, { props: props({ gate, settings: null }) });
		expect(said()).toContain(words);
		expect(said()).not.toContain('Writes a minute for each connection');
	});

	it('calls a tenant the plugin is withheld from turned off, as the plugin notice does', () => {
		render(Page, { props: props({ gate: { state: 'withheld' }, settings: null }) });
		expect(said()).toContain('Turned off for this tenant');
		expect(said()).not.toContain('Not enabled on this engine');
	});

	it('says so when the settings route is missing from the plugin', () => {
		render(Page, { props: props({ settings: { ok: false, gate: { state: 'absent' } } }) });
		expect(said()).toContain('Builder settings need a newer version of the builder plugin.');
	});

	it('says so offline and holds every save until the connection returns', async () => {
		render(Page, { props: props() });
		window.dispatchEvent(new Event('offline'));
		await tick();
		expect(said()).toContain("You're offline. Changes on this page wait until you reconnect.");
		const save = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Save') as HTMLButtonElement;
		expect(save.disabled).toBe(true);
		window.dispatchEvent(new Event('online'));
		await tick();
		expect(said()).not.toContain("You're offline.");
	});
});

describe('the settings card', () => {
	it('draws a refused settings read as a failure', () => {
		render(Page, { props: props({ settings: { ok: false, gate: { state: 'unavailable' } } }) });
		expect(said()).toContain('builder settings did not load');
	});

	it('states that the builder is off, and keeps saying it', () => {
		render(Page, { props: props({ settings: { ok: true, value: { ...SETTINGS, allowed: false } } }) });
		expect(said()).toContain('The builder is off. Connected browsers cannot save.');
		// A standing condition is no outcome, so it never clears itself.
		const live = [...document.querySelectorAll('[aria-live="polite"]')].some((a) => a.textContent?.includes('The builder is off'));
		expect(live).toBe(false);
	});

	const allowSwitch = () => document.querySelector('[role="switch"]') as HTMLButtonElement;

	it('switches the builder with a Toggle that applies at once', async () => {
		const submit = vi.spyOn(HTMLFormElement.prototype, 'requestSubmit').mockImplementation(() => {});
		render(Page, { props: props({ settings: { ok: true, value: { ...SETTINGS, allowed: false } } }) });
		expect(allowSwitch().getAttribute('aria-label')).toBe('Enabled');
		expect(allowSwitch().getAttribute('aria-checked')).toBe('false');
		await fireEvent.click(allowSwitch());
		await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
		const form = submit.mock.contexts[0] as HTMLFormElement;
		expect(new FormData(form).get('allowed')).toBe('on');
		// Turning it on asks nothing.
		expect(kit.confirm).not.toHaveBeenCalled();
		submit.mockRestore();
	});

	it('asks before it turns the builder off, and stays on when the person says no', async () => {
		const submit = vi.spyOn(HTMLFormElement.prototype, 'requestSubmit').mockImplementation(() => {});
		render(Page, { props: props() });
		await fireEvent.click(allowSwitch());
		await waitFor(() =>
			expect(kit.confirm).toHaveBeenCalledWith(
				'Turn off the builder?',
				'Connected browsers stop saving immediately.',
				{ confirmLabel: 'Turn off' },
			),
		);
		await tick();
		expect(allowSwitch().getAttribute('aria-checked')).toBe('true');
		expect(submit).not.toHaveBeenCalled();
		submit.mockRestore();
	});

	it('saves the other settings together under one Save', () => {
		render(Page, { props: props() });
		const cards = [...document.querySelectorAll('form[action="?/setting"]')];
		expect(cards).toHaveLength(3);
		const limits = cards.find((f) => f.querySelector('input[name="field"][value="limits"]')) as HTMLFormElement;
		expect(limits.querySelector('[name="lifetime_days"]')).not.toBeNull();
		expect(limits.querySelector('#writes-per-minute')).not.toBeNull();
		expect(limits.querySelector('input[name="schemas_offered"]')).not.toBeNull();
		const saves = [...limits.querySelectorAll('button[type="submit"]')].map((b) => b.textContent?.trim());
		expect(saves).toEqual(['Save']);
		// The switch saves itself, so its card has no Save at all.
		const allowed = cards.find((f) => f.querySelector('input[name="field"][value="allowed"]')) as HTMLFormElement;
		expect(allowed.querySelector('button[type="submit"]')).toBeNull();
	});

	it('names the lifetime and the write limit in plain words', () => {
		render(Page, { props: props() });
		expect(said()).toContain('Valid for');
		expect(said()).not.toContain('Lasts');
		expect(said()).toContain('Applies to connections approved from now on.');
		expect(said()).toContain('When a connection reaches this limit, the builder waits and saves again.');
	});

	it('draws a failed schema list as a failure, never as none to offer', () => {
		render(Page, {
			props: props({
				schemas: [],
				schemasGate: { state: 'error', message: 'Could not load content types. Pages keep showing the content types saved before.' },
			}),
		});
		expect(said()).toContain('Could not load content types. Pages keep showing the content types saved before.');
		expect(said()).toContain('Try again');
		expect(said()).not.toContain('Create a content type');
		// Nothing offered, so a Save clears no stored schema.
		expect(document.querySelector('input[name="schemas_offered"]')).toBeNull();
	});

	it('says how to offer a schema when there is none', () => {
		render(Page, { props: props({ schemas: [] }) });
		expect(said()).toContain('Create a content type to show its entries on pages.');
		expect(document.querySelector('input[name="schemas_offered"]')).toBeNull();
	});

	it('drops a schema that no longer exists', () => {
		render(Page, { props: props() });
		const labels = [...document.querySelectorAll('label')].map((l) => l.textContent?.trim());
		expect(labels).toContain('posts');
		expect(labels).not.toContain('gone');
	});

	it('says a setting saved, and lets the words clear themselves', async () => {
		render(Page, { props: props({}, { saved: { field: 'limits', settings: SETTINGS } }) });
		await vi.waitFor(() => expect(said()).toContain('Settings saved.'));
	});

	/**
	 * Posts a form through its handler the way SvelteKit applies a success: it
	 * resets the form unless told not to, then the page takes the data the load
	 * reads again and the action's answer.
	 */
	async function saveThrough(form: HTMLFormElement, rerender: (p: ReturnType<typeof props>) => Promise<void>, stored: typeof SETTINGS, answer: unknown) {
		const submit = forms.byForm.get(form);
		const after = (await submit?.({ cancel: vi.fn(), formData: new FormData(form), formElement: form })) as (opts: unknown) => Promise<void>;
		const update = async ({ reset = true }: { reset?: boolean } = {}) => {
			if (reset) HTMLFormElement.prototype.reset.call(form);
			await Promise.resolve();
			await rerender(props({ settings: { ok: true, value: { ...stored } } }, answer));
		};
		await after({ result: { type: 'success', status: 200, data: answer }, formElement: form, update });
		await tick();
	}

	const limitsForm = () => document.querySelector('input[name="field"][value="limits"]')?.closest('form') as HTMLFormElement;
	const allowedForm = () => document.querySelector('input[name="field"][value="allowed"]')?.closest('form') as HTMLFormElement;

	it('keeps a ticked content type ticked after Save', async () => {
		const before = { ...SETTINGS, show_schemas: [] };
		const { rerender } = render(Page, { props: props({ settings: { ok: true, value: before } }) });
		const box = () => document.querySelector('input[type="checkbox"][value="products"]') as HTMLInputElement;
		await fireEvent.click(box());
		expect(box().checked).toBe(true);
		const stored = { ...SETTINGS, show_schemas: ['products'] };
		await saveThrough(limitsForm(), rerender, stored, { saved: { field: 'limits', settings: stored } });
		expect(box().checked).toBe(true);
	});

	it('keeps the write limit after Save once the builder was turned on in place', async () => {
		const off = { ...SETTINGS, allowed: false };
		const { rerender } = render(Page, { props: props({ settings: { ok: true, value: off } }) });
		const on = { ...SETTINGS, allowed: true };
		await saveThrough(allowedForm(), rerender, on, { saved: { field: 'allowed', settings: on } });
		await saveThrough(limitsForm(), rerender, on, { saved: { field: 'limits', settings: on } });
		expect((document.querySelector('#writes-per-minute') as HTMLInputElement).value).toBe('120');
	});

	it('lands a refused value on its field', () => {
		render(Page, {
			props: props({}, { settingError: { field: 'writes_per_minute', message: 'Writes must be between 1 and 120 a minute.' } }),
		});
		expect(said()).toContain('Writes must be between 1 and 120 a minute.');
	});
});

describe('where forms can send', () => {
	const FORM_SETTINGS = { ...SETTINGS, form_schemas: ['form_submissions'], form_flows: ['notify', 'gone'] };
	const NONE_ALLOWED = { ...SETTINGS, form_schemas: [], form_flows: [] };
	const FORM_SCHEMAS = [
		{ name: 'form_submissions', label: 'Form submissions' },
		{ name: 'contact_messages', label: 'Contact messages' },
	];
	const flowList = (flows: unknown[], over: Record<string, unknown> = {}) => ({ ok: true, value: { flows, complete: true, eventKnown: true, ...over } });
	const FLOWS = [
		{ slug: 'notify', name: 'Notify sales', status: 'disabled', formTrigger: true },
		{ slug: 'quiet', name: 'Quiet', status: 'disabled', formTrigger: true },
		{ slug: 'nightly', name: 'Nightly report', status: 'active', formTrigger: false },
	];
	const PRESET = { ok: true, value: true };

	function formsCard(): HTMLFormElement {
		return document.querySelector('form[action="?/setting"] input[name="field"][value="forms"]')?.closest('form') as HTMLFormElement;
	}

	function notes(): string[] {
		return [...document.querySelectorAll('[data-testid="flow-notes"] li')].map((li) => (li.textContent ?? '').replace(/\s+/g, ' ').trim());
	}

	it('offers the content types and only the flows a form can start, and warns only beside allowed flows', () => {
		render(Page, { props: props({ settings: { ok: true, value: FORM_SETTINGS }, formSchemas: FORM_SCHEMAS, flows: flowList(FLOWS) }) });
		const card = formsCard();
		expect(card.textContent).toContain('Form submissions');
		expect(card.textContent).toContain('Notify sales');
		expect(card.textContent).not.toContain('Nightly report');
		expect(notes()).toEqual([
			'Notify sales: This flow is not active, so forms that send to it start nothing.',
			'gone: This flow no longer exists. Untick it, then save.',
		]);
		expect(card.querySelector('input[name="form_schemas_offered"]')).not.toBeNull();
		expect(card.querySelector('input[name="form_flows_offered"]')).not.toBeNull();
	});

	it('warns the same way when the flow list is long', () => {
		const many = Array.from({ length: 14 }, (_, i) => ({ slug: `flow-${i}`, name: `Flow ${i}`, status: 'active', formTrigger: true }));
		const allowed = { ...SETTINGS, form_schemas: ['form_submissions'], form_flows: ['flow-1', 'a-very-long-flow-slug-that-names-nothing-any-more'] };
		render(Page, { props: props({ settings: { ok: true, value: allowed }, formSchemas: FORM_SCHEMAS, flows: flowList([...many, ...FLOWS]) }) });
		expect(document.querySelector('#form-flows')).not.toBeNull();
		expect(notes()).toEqual(['a-very-long-flow-slug-that-names-nothing-any-more: This flow no longer exists. Untick it, then save.']);
		// A long slug wraps instead of widening the page.
		expect(document.querySelector('[data-testid="flow-notes"] .font-mono')?.className).toContain('break-all');
	});

	it('says the content types failed in the forms card in its own words', () => {
		render(Page, {
			props: props({
				settings: { ok: true, value: FORM_SETTINGS },
				schemasGate: { state: 'error', message: 'Could not load content types. Pages keep showing the content types saved before.' },
			}),
		});
		expect(formsCard().textContent).toContain('Could not load content types. Forms keep sending to the content types saved before.');
		expect(formsCard().textContent).not.toContain('Pages keep showing');
	});

	it('draws a failed flow list as a failure with a way to try again, and saves no flow list', () => {
		render(Page, {
			props: props({
				settings: { ok: true, value: FORM_SETTINGS },
				formSchemas: FORM_SCHEMAS,
				flows: { ok: false, gate: { state: 'error', message: 'Could not load flows.' } },
			}),
		});
		expect(said()).toContain('Could not load flows.');
		expect(said()).toContain('Try again');
		expect(said()).not.toContain('No flow starts from a builder form yet.');
		expect(formsCard().querySelector('input[name="form_flows_offered"]')).toBeNull();
	});

	it('says an older flow plugin cannot offer flows, and keeps the allowed ones', () => {
		render(Page, { props: props({ settings: { ok: true, value: FORM_SETTINGS }, formSchemas: FORM_SCHEMAS, flows: flowList(FLOWS, { eventKnown: false }) }) });
		expect(said()).toContain('Choosing flows needs a newer version of the flow plugin.');
		expect(said()).not.toContain('This flow no longer exists.');
		expect(formsCard().querySelector('input[name="form_flows_offered"]')).toBeNull();
	});

	it('says the flow plugin is not running instead of offering no flows', () => {
		render(Page, { props: props({ settings: { ok: true, value: FORM_SETTINGS }, formSchemas: FORM_SCHEMAS }) });
		expect(said()).toContain('The flow plugin is not running on this engine, so forms cannot start flows.');
	});

	it('names a type forms can no longer send to by its label', () => {
		render(Page, {
			props: props({
				settings: { ok: true, value: { ...FORM_SETTINGS, form_schemas: ['form_submissions', 'posts'] } },
				formSchemas: FORM_SCHEMAS,
				schemaLabels: { posts: 'Blog posts' },
			}),
		});
		expect(said()).toContain('Forms cannot send to Blog posts any more.');
	});

	it('carries the forms anchor a builder links to, on the card that offers the preset', () => {
		render(Page, { props: props({ settings: { ok: true, value: NONE_ALLOWED }, formsPreset: PRESET }) });
		const anchor = document.getElementById('forms');
		expect(anchor?.textContent).toContain('Where forms can send');
		expect(anchor?.querySelector('[data-testid="forms-preset"]')).not.toBeNull();
	});

	it('offers the forms preset while its submissions type is absent', () => {
		render(Page, { props: props({ settings: { ok: true, value: NONE_ALLOWED }, formsPreset: PRESET }) });
		const preset = document.querySelector('[data-testid="forms-preset"]');
		expect(preset?.textContent).toContain('Add the Forms and Form submissions content types');
		expect(preset?.querySelector('form[action="?/formsPreset"]')).not.toBeNull();
	});

	it('offers to allow the submissions type that exists already, whatever the catalog', () => {
		render(Page, { props: props({ settings: { ok: true, value: NONE_ALLOWED }, formSchemas: FORM_SCHEMAS, submissions: 'private' }) });
		expect(said()).toContain('Let forms save posts into the Form submissions content type you already have.');
		expect(document.querySelector('form[action="?/formsPreset"]')).not.toBeNull();
	});

	it('says why instead of offering the preset when the submissions type is public', () => {
		render(Page, { props: props({ settings: { ok: true, value: NONE_ALLOWED }, submissions: 'public', formsPreset: PRESET }) });
		expect(said()).toContain(SUBMISSIONS_PUBLIC);
		expect(document.querySelector('form[action="?/formsPreset"]')).toBeNull();
		expect([...document.querySelectorAll('a[href="/admin/schema"]')].map((a) => a.textContent)).toEqual(['schema builder']);
	});

	it('says why instead of offering the preset when a forms type of the tenant is in the way', () => {
		render(Page, { props: props({ settings: { ok: true, value: NONE_ALLOWED }, formsTypeTaken: true, formsPreset: PRESET }) });
		expect(said()).toContain(FORMS_TYPE_TAKEN);
		expect(document.querySelector('form[action="?/formsPreset"]')).toBeNull();
		expect(document.querySelector('[data-testid="forms-type-taken"] a')?.getAttribute('href')).toBe('/admin/schema');
	});

	it('draws a failed preset catalog as a failure', () => {
		render(Page, {
			props: props({
				settings: { ok: true, value: NONE_ALLOWED },
				formsPreset: { ok: false, gate: { state: 'error', message: 'Could not load the content type presets.' } },
			}),
		});
		expect(said()).toContain('Could not load the content type presets.');
		expect(document.querySelector('[data-testid="forms-preset-link"]')).toBeNull();
	});

	it('links the schema builder when the preset answered 404', () => {
		render(Page, { props: props({ settings: { ok: true, value: NONE_ALLOWED }, formsPreset: PRESET }, { presetMissing: true }) });
		expect(document.querySelector('form[action="?/formsPreset"]')).toBeNull();
		expect(document.querySelector('[data-testid="forms-preset-link"] a')?.getAttribute('href')).toBe('/admin/schema');
	});

	it('names what was created when the preset is applied', async () => {
		render(Page, { props: props({ settings: { ok: true, value: FORM_SETTINGS }, formSchemas: FORM_SCHEMAS }, { presetApplied: { created: true, settings: FORM_SETTINGS } }) });
		await vi.waitFor(() => expect(said()).toContain('The Forms and Form submissions content types were created. Forms can send to Form submissions now.'));
	});

	it.each([
		[{ presetCreated: true, presetError: 'created' }, true, 1],
		[{ presetCreated: true, presetError: 'created' }, false, 0],
		[{ presetError: 'refused' }, true, 0],
	])('reloads the page data only when setup created the types, the save after them failed and the page is served', async (data, served, reloads) => {
		pageServed(served);
		vi.mocked(refreshAll).mockClear();
		render(Page, { props: props({ settings: { ok: true, value: NONE_ALLOWED }, formsPreset: PRESET }) });
		const submit = forms.submits.get('?/formsPreset');
		const after = (await submit?.({ cancel: vi.fn(), formData: new FormData() })) as (opts: unknown) => Promise<void>;
		const update = vi.fn(async () => {});
		await after({ result: { type: 'failure', status: 422, data }, update });
		expect(update).toHaveBeenCalledTimes(1);
		expect(refreshAll).toHaveBeenCalledTimes(reloads);
		vi.unstubAllGlobals();
	});

	it('offers no preset once its submissions type is allowed', () => {
		render(Page, { props: props({ settings: { ok: true, value: FORM_SETTINGS }, formSchemas: FORM_SCHEMAS, formsPreset: PRESET }) });
		expect(document.querySelector('[data-testid="forms-preset"]')).toBeNull();
	});
});

describe('static sites', () => {
	const A = '0a9e2c4e-1d4b-4c9a-9f3e-5b1c2d3e4f50';
	const B = '7f1b2a3c-4d5e-4f60-8a9b-0c1d2e3f4a5b';
	const GONE = '11111111-2222-4333-8444-555555555555';
	const STATIC = { ...SETTINGS, form_schemas: [], form_flows: [], form_static_sites: [A, GONE] };
	const SITES = { ok: true, value: [{ id: A, name: 'Agency' }, { id: B, name: 'Shop' }] };

	function formsCard(): HTMLFormElement {
		return document.querySelector('form[action="?/setting"] input[name="field"][value="forms"]')?.closest('form') as HTMLFormElement;
	}

	function chosen(): string[] {
		return [...formsCard().querySelectorAll('input[name="form_static_sites"]')].map((i) => (i as HTMLInputElement).value);
	}

	it('offers the tenant\'s sites in the forms card and saves the list it offered', () => {
		render(Page, { props: props({ settings: { ok: true, value: STATIC }, sites: SITES }) });
		const card = formsCard();
		expect(card.querySelector('#form-static-sites')).not.toBeNull();
		expect(card.textContent).toContain('Static sites');
		expect(card.querySelector('input[name="form_static_sites_offered"]')).not.toBeNull();
		// A site deleted since it was chosen is not offered, so the next save drops it.
		expect(chosen()).toEqual([A]);
	});

	it('says how to get a site when the tenant has none', () => {
		render(Page, { props: props({ settings: { ok: true, value: STATIC }, sites: { ok: true, value: [] } }) });
		expect(formsCard().textContent).toContain('No sites yet. Create a site in the builder to choose it here.');
		expect(formsCard().querySelector('#form-static-sites')).toBeNull();
	});

	it('draws a failed site list as a failure with a way to try again, and saves no site list', () => {
		const message = 'Could not load sites. The static sites saved before stay as they are.';
		render(Page, { props: props({ settings: { ok: true, value: STATIC }, sites: { ok: false, gate: { state: 'error', message } } }) });
		expect(formsCard().textContent).toContain(message);
		expect(said()).toContain('Try again');
		expect(formsCard().querySelector('input[name="form_static_sites_offered"]')).toBeNull();
		expect(chosen()).toEqual([]);
	});

	it('lands a refused site list on its field, once', () => {
		render(Page, {
			props: props(
				{ settings: { ok: true, value: STATIC }, sites: SITES },
				{ settingError: { field: 'form_static_sites', message: STATIC_SITES_REFUSED } },
			),
		});
		expect(said().split(STATIC_SITES_REFUSED)).toHaveLength(2);
		expect(formsCard().textContent).toContain(STATIC_SITES_REFUSED);
	});
});

describe('previous form signing key', () => {
	const A = '0a9e2c4e-1d4b-4c9a-9f3e-5b1c2d3e4f50';
	const SITES = { ok: true, value: [{ id: A, name: 'Agency' }] };
	const card = () => document.querySelector('form[action="?/revokeFormKey"]') as HTMLFormElement;
	const REVOKED = 'Previous form signing key of Agency revoked.';

	/** Plays a post of the card through its submit handler, as enhance would. */
	async function post(site: string) {
		const formData = new FormData();
		formData.set('site', site);
		const cancel = vi.fn();
		const after = await forms.submits.get('?/revokeFormKey')!({ formData, cancel, action: new URL('http://admin'), formElement: card(), controller: new AbortController(), submitter: null });
		return { formData, cancel, after };
	}

	it('offers the sites in a Select with the specific verb on the button', () => {
		render(Page, { props: props({ sites: SITES }) });
		expect(card().textContent).toContain('Previous form signing key');
		expect(card().querySelector('#form-key-site')).not.toBeNull();
		expect(card().querySelector('select')).toBeNull();
		const buttons = [...card().querySelectorAll('button[type="submit"]')].map((b) => b.textContent?.trim());
		expect(buttons).toEqual([FORM_KEY_SAID.label]);
	});

	it('asks first, naming the site and what stops working, and sends nothing when the reader says no', async () => {
		render(Page, { props: props({ sites: SITES }) });
		const { cancel, formData } = await post(A);
		expect(kit.confirm).toHaveBeenCalledWith(
			'Revoke the previous form signing key of Agency?',
			"Forms on pages opened before the site's last production build stop working. This cannot be undone.",
			{ confirmLabel: 'Revoke previous key' },
		);
		expect(cancel).toHaveBeenCalled();
		expect(formData.get('confirmed')).toBeNull();
	});

	it('sends the confirmed post when the reader agrees', async () => {
		kit.confirm.mockResolvedValue(true);
		render(Page, { props: props({ sites: SITES }) });
		const { cancel, formData } = await post(A);
		expect(cancel).not.toHaveBeenCalled();
		expect(formData.get('confirmed')).toBe('yes');
	});

	it('asks nothing while no site is chosen, so the action says to choose one', async () => {
		render(Page, { props: props({ sites: SITES }) });
		const { cancel } = await post('');
		expect(kit.confirm).not.toHaveBeenCalled();
		expect(cancel).not.toHaveBeenCalled();
	});

	it('says the key was revoked in an alert that clears itself', async () => {
		render(Page, { props: props({ sites: SITES }, { formKeyRevoked: { site: A, status: 'revoked' } }) });
		await vi.waitFor(() => expect(card().textContent).toContain(REVOKED));
	});

	it('says so in a neutral alert when the site had no previous key, and claims no revoke', async () => {
		const none = 'Agency has no previous form signing key to revoke. A previous key lasts an hour after a production build replaces it.';
		render(Page, { props: props({ sites: SITES }, { formKeyRevoked: { site: A, status: 'none' } }) });
		await vi.waitFor(() => expect(said()).toContain(none));
		expect(card().textContent).not.toContain(REVOKED);
	});

	it('says how to get a site when the tenant has none', () => {
		const words = 'No sites yet. Create a site in the builder to choose it here.';
		render(Page, { props: props({ sites: { ok: true, value: [] } }) });
		expect(card().textContent).toContain(words);
		expect(card().querySelector('#form-key-site')).toBeNull();
	});

	it.each([[FORM_KEY_SAID.tooOld], [FORM_KEY_SAID.siteGone], [FORM_KEY_SAID.unconfirmed]])('shows a refusal once: %s', (words) => {
		render(Page, { props: props({ sites: SITES }, { formKeyError: words }) });
		expect(said().split(words)).toHaveLength(2);
		expect(card().textContent).toContain(words);
	});

	it('draws a failed site list as a failure in its own words', () => {
		render(Page, { props: props({ sites: { ok: false, gate: { state: 'error', message: 'Could not load sites. The static sites saved before stay as they are.' } } }) });
		expect(card().textContent).toContain('Could not load sites.');
		expect(card().textContent).not.toContain('static sites');
		expect(card().querySelector('button[type="submit"]')).toBeNull();
	});
});

describe('server keys', () => {
	const A = '0a9e2c4e-1d4b-4c9a-9f3e-5b1c2d3e4f50';
	const B = '7f1b2a3c-4d5e-4f60-8a9b-0c1d2e3f4a5b';
	const SITES = {
		ok: true,
		value: [
			{ id: A, name: 'Agency' },
			{ id: B, name: 'Shop' },
		],
	};
	const KEYS = { ok: true, value: [{ site: A, key_id: 'k9', bound_at: '2026-11-18T09:00:00Z' }] };
	const card = () => document.querySelector('form[action="?/createServerKey"]') as HTMLFormElement;

	it('says which sites have a server key, with the specific verb on the button', () => {
		render(Page, { props: props({ sites: SITES, serverKeys: KEYS }) });
		const rows = [...card().querySelectorAll('li')].map((li) => li.textContent?.replace(/\s+/g, ' ').trim());
		expect(rows[0]).toMatch(/^Agency Created /);
		expect(rows[1]).toBe('Shop No server key');
		const buttons = [...card().querySelectorAll('button[type="submit"]')].map((b) => b.textContent?.trim());
		expect(buttons).toEqual([SERVER_KEY_SAID.label]);
	});

	it('asks for a new key only beside a key that cannot sign members in', () => {
		const old = { ok: true, value: [{ ...KEYS.value[0], lacksSignIn: true }, { site: B, key_id: 'k8', bound_at: '2026-12-28T09:00:00Z', lacksSignIn: false }] };
		render(Page, { props: props({ sites: SITES, serverKeys: old }) });
		const rows = [...card().querySelectorAll('li')];
		expect(rows[0]?.textContent).toContain('This server key does not support member sign-in. To let members sign in to this site, create a new server key below.');
		expect(rows[1]?.textContent).not.toContain('member sign-in');
	});

	it('says a key with no role cannot read pages, and leaves out the sign-in line a new key settles too', () => {
		const old = { ok: true, value: [{ ...KEYS.value[0], lacksRole: true, lacksSignIn: true }] };
		render(Page, { props: props({ sites: SITES, serverKeys: old }) });
		const row = card().querySelector('li');
		expect(row?.textContent).toContain(SERVER_KEY_SAID.lacksRole);
		expect(row?.textContent).not.toContain('member sign-in');
	});

	it('offers no form to a person who cannot create a server key, and says who can', () => {
		render(Page, { props: props({ sites: SITES, serverKeys: KEYS, canCreateServerKey: false }) });
		expect(card().querySelector('button[type="submit"]')).toBeNull();
		expect(card().querySelector('[name="site"]')).toBeNull();
		expect(card().textContent).toContain(SERVER_KEY_SAID.needsRole);
		expect(card().querySelectorAll('li')).toHaveLength(2);
	});

	it('asks first, naming the site and how long its current key keeps working', async () => {
		render(Page, { props: props({ sites: SITES, serverKeys: KEYS }) });
		const formData = new FormData();
		formData.set('site', A);
		const cancel = vi.fn();
		await forms.submits.get('?/createServerKey')!({ formData, cancel, action: new URL('http://admin'), formElement: card(), controller: new AbortController(), submitter: null });
		expect(kit.confirm).toHaveBeenCalledWith(
			'Create a new server key for Agency?',
			'The current server key keeps working until you delete it on the API keys page, so you can deploy the new key first. Only the new key can read refused form posts and sign members in.',
			{ confirmLabel: SERVER_KEY_SAID.label },
		);
		expect(cancel).toHaveBeenCalled();
	});

	it('names no current server key for a site that has none', async () => {
		render(Page, { props: props({ sites: SITES, serverKeys: KEYS }) });
		const formData = new FormData();
		formData.set('site', B);
		await forms.submits.get('?/createServerKey')!({ formData, cancel: vi.fn(), action: new URL('http://admin'), formElement: card(), controller: new AbortController(), submitter: null });
		expect(kit.confirm).toHaveBeenCalledWith('Create a new server key for Shop?', SERVER_KEY_SAID.first, { confirmLabel: SERVER_KEY_SAID.label });
	});

	it('shows the new key once, with where to set it', async () => {
		render(Page, { props: props({ sites: SITES, serverKeys: KEYS }, { serverKeyCreated: { site: A, name: 'Server key: Agency', raw_key: 'lyeve_secret' } }) });
		await waitFor(() => expect(card().textContent).toContain('Server key of Agency created.'));
		expect((card().querySelector('#server-key-value') as HTMLInputElement | HTMLTextAreaElement).value).toBe('lyeve_secret');
		expect(card().textContent).toContain('LYEVE_API_KEY');
		expect(card().textContent).toContain("Set it as LYEVE_API_KEY on the site's server now, because it is not shown again.");
		expect(card().textContent).not.toContain(SERVER_KEY_SAID.replaced);
	});

	it('says the key cannot read the pages, and links Permissions for the one role that opens it', () => {
		const made = { site: A, name: 'Server key: Agency', raw_key: 'lyeve_secret' };
		render(Page, { props: props({ sites: SITES, serverKeys: KEYS, canEditRules: true }, { serverKeyCreated: { ...made, pagesRefused: true } }) });
		expect(card().textContent).toContain(SERVER_KEY_SAID.pagesRefused);
		expect(card().querySelector('a[href="/admin/settings/permissions"]')).toBeTruthy();
		expect(card().textContent).toContain(SERVER_KEY_SAID.noRules);
		cleanup();
		render(Page, { props: props({ sites: SITES, serverKeys: KEYS, canEditRules: false }, { serverKeyCreated: { ...made, pagesRefused: true } }) });
		expect(card().textContent).toContain(`${SERVER_KEY_SAID.pagesRefused} ${SERVER_KEY_SAID.askForRule}`);
		expect(card().querySelector('a[href="/admin/settings/permissions"]')).toBeNull();
		cleanup();
		render(Page, { props: props({ sites: SITES, serverKeys: KEYS }, { serverKeyCreated: { ...made, pagesRefused: false } }) });
		expect(card().textContent).not.toContain(SERVER_KEY_SAID.pagesRefused);
	});

	it('reads out that the key was created when it appears', async () => {
		render(Page, { props: props({ sites: SITES, serverKeys: KEYS }, { serverKeyCreated: { site: A, name: 'Server key: Agency', raw_key: 'lyeve_secret' } }) });
		await waitFor(() => expect(card().querySelector('[aria-live="polite"]')?.textContent).toContain('Server key of Agency created.'));
	});

	it('says the previous key keeps working until it is deleted, so the new key is deployed first', async () => {
		render(Page, {
			props: props({ sites: SITES, serverKeys: KEYS }, { serverKeyCreated: { site: A, name: 'Server key: Agency', raw_key: 'lyeve_secret', replaced: true } }),
		});
		await waitFor(() =>
			expect(card().textContent).toContain(
				'Server key of Agency created. The previous key keeps working until you delete it on the API keys page, so deploy the new key first.',
			),
		);
		expect((card().querySelector('#server-key-value') as HTMLInputElement | HTMLTextAreaElement).value).toBe('lyeve_secret');
	});

	it('says a plugin from before server keys is too old instead of offering the button', () => {
		render(Page, { props: props({ sites: SITES, serverKeys: { ok: false, gate: { state: 'absent' } } }) });
		expect(card().textContent).toContain(SERVER_KEY_SAID.tooOld);
		expect(card().querySelector('button[type="submit"]')).toBeNull();
	});
});
