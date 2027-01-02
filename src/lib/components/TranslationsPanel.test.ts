// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SchemaField } from '@lyeve-labs/client';
import type { Translation } from '#lib/api/localization.ts';
import { BUSY, OUTAGE } from '#lib/outage.ts';
const served = vi.hoisted(() => ({ refreshAll: vi.fn(async () => {}) }));
vi.mock('$app/navigation', () => ({ refreshAll: served.refreshAll }));

import TranslationsPanel from './TranslationsPanel.svelte';

const forms = vi.hoisted(() => ({ submits: new Map<HTMLFormElement, unknown>() }));
vi.mock('$app/forms', () => ({
	enhance: (node: HTMLFormElement, submit?: unknown) => {
		forms.submits.set(node, submit);
		return { destroy: () => forms.submits.delete(node) };
	},
}));

// TipTap builds its editor after mount, which jsdom cannot drive, so the
// kit's Textarea stands in for it and holds the HTML the editor would.
vi.mock('./RichTextEditor.svelte', async () => ({
	default: (await import('@lyeve-labs/ui-kit')).Textarea,
}));

afterEach(cleanup);

const field = (name: string, field_type: SchemaField['field_type'], extra: Partial<SchemaField> = {}): SchemaField => ({
	name,
	field_type,
	required: false,
	unique: false,
	indexed: false,
	...extra,
});

const fields = [field('title', 'text'), field('price', 'number')];
const locales = { default_locale: 'en', enabled_locales: ['en', 'fr', 'de'], fallback_chain: ['fr'] };

const row = (locale: string, translation_status: Translation['translation_status'], title = ''): Translation => ({
	locale,
	title,
	body: { title },
	translation_status,
	updated_at: '2026-09-19T10:00:00Z',
});

function mount(translations: Translation[], extra: Record<string, unknown> = {}) {
	return render(TranslationsPanel, { props: { fields, locales, translations, ...extra } });
}

function hidden(name: string): HTMLInputElement {
	return document.querySelector(`input[name="${name}"]`) as HTMLInputElement;
}

const write = (locale: string, name: string, html: string) =>
	fireEvent.input(document.getElementById(`translation-${locale}-${name}`) as HTMLElement, { target: { value: html } });

describe('TranslationsPanel', () => {
	it('gives the Locales link a touch-sized target', () => {
		mount([]);
		const link = screen.getByRole('link', { name: 'Locales' });
		expect(link.className).toContain('relative');
		expect(link.className).toContain('hit-area');
	});

	it('offers every enabled locale but the default as a tab, and wears the beta badge', () => {
		mount([]);
		expect(screen.getByText('Beta')).toBeTruthy();
		const tabs = screen.getAllByRole('tab').map((t) => t.textContent?.trim());
		expect(tabs).toEqual(['fr', 'de']);
	});

	it('names an outdated translation in the strip and highlights it on the tab', () => {
		mount([row('fr', 'outdated', 'Bonjour'), row('de', 'translated', 'Hallo')]);
		expect(screen.getAllByRole('tab').map((t) => t.textContent?.trim())).toEqual(['fr, outdated', 'de']);
		const panel = screen.getByTestId('translation-fr');
		expect(panel.getAttribute('data-status')).toBe('outdated');
		expect(screen.getByText('Outdated')).toBeTruthy();
		expect(screen.getByText(/The source changed after this was translated/)).toBeTruthy();
		expect(screen.getByRole('button', { name: /Mark translated/ })).toBeTruthy();
	});

	it('offers no mark action once a translation is translated', async () => {
		mount([row('fr', 'outdated', 'Bonjour'), row('de', 'translated', 'Hallo')]);
		await fireEvent.click(screen.getByRole('tab', { name: 'de' }));
		expect(screen.getByTestId('translation-de').getAttribute('data-status')).toBe('translated');
		expect(screen.queryByRole('button', { name: /Mark translated/ })).toBeNull();
	});

	it('serializes only the text fields, for the active locale, and says whether the row exists', async () => {
		mount([row('fr', 'draft', 'Bonjour')]);
		expect(hidden('locale').value).toBe('fr');
		expect(hidden('exists').value).toBe('true');
		expect(screen.queryByRole('spinbutton')).toBeNull();

		const title = screen.getByRole('textbox', { name: /^title/ }) as HTMLInputElement;
		expect(title.value).toBe('Bonjour');
		await fireEvent.input(title, { target: { value: 'Salut' } });
		expect(JSON.parse(hidden('data').value)).toEqual({ title: 'Salut' });

		// A locale with no row yet is a create, and the save form says so.
		await fireEvent.click(screen.getByRole('tab', { name: 'de' }));
		expect(hidden('locale').value).toBe('de');
		expect(hidden('exists').value).toBe('false');
		expect(JSON.parse(hidden('data').value)).toEqual({ title: '' });
	});

	it('gives a rich text field a label its editor is named by', () => {
		mount([row('fr', 'draft', 'Bonjour')], { fields: [field('title', 'text'), field('body', 'rich_text')] });
		expect(document.getElementById('translation-fr-body-label')?.textContent).toContain('body');
	});

	it('counts a document rich text value as written and saves it back unchanged', () => {
		const stored = { document: { type: 'doc', content: [] }, html: '<p>Salut</p>' };
		mount([{ ...row('fr', 'draft', 'Bonjour'), body: { title: 'Bonjour', body: stored } }], {
			fields: [field('title', 'text'), field('body', 'rich_text')],
		});
		expect(screen.getByTestId('completeness-fr').textContent).toContain('2 of 2');
		expect(screen.queryByText(/while this is empty/)).toBeNull();
		expect(JSON.parse(hidden('data').value)).toEqual({ title: 'Bonjour', body: stored });
	});

	it('keeps an edit when switching tabs and back', async () => {
		mount([]);
		const title = screen.getByRole('textbox', { name: /^title/ }) as HTMLInputElement;
		await fireEvent.input(title, { target: { value: 'Salut' } });
		await fireEvent.click(screen.getByRole('tab', { name: 'de' }));
		await fireEvent.click(screen.getByRole('tab', { name: 'fr' }));
		expect((screen.getByRole('textbox', { name: /^title/ }) as HTMLInputElement).value).toBe('Salut');
	});

	it.each(['text', 'rich_text'] as const)('lets a required %s field stay empty, as the line under it says', (type) => {
		const required = [field('title', type, { required: true }), field('summary', type, { required: true })];
		mount([row('fr', 'draft', 'Bonjour')], { fields: required });
		for (const name of ['title', 'summary']) {
			const box = document.getElementById(`translation-fr-${name}`) as HTMLInputElement;
			expect(box.required, name).toBe(false);
			expect(box.getAttribute('aria-required'), name).not.toBe('true');
		}
	});

	it('opens on the locale a refusal was about and shows it there', () => {
		mount([], { error: 'Failed to save the translation.', errorLocale: 'de' });
		expect(hidden('locale').value).toBe('de');
		expect(screen.getByText('Failed to save the translation.')).toBeTruthy();
	});

	it('points at the locales page when nothing is enabled beyond the default', () => {
		render(TranslationsPanel, {
			props: { fields, locales: { ...locales, enabled_locales: ['en'] }, translations: [] },
		});
		expect(screen.queryByRole('tab')).toBeNull();
		expect(screen.getByRole('link', { name: 'locales' }).getAttribute('href')).toBe(
			'/admin/settings/localization',
		);
		// A link inside a sentence that differs only by its color fails a
		// reader who cannot tell the colors apart.
		expect(screen.getByRole('link', { name: 'locales' }).classList).toContain('underline');
	});

	it('names the plugin only when it does not run', () => {
		mount([], { gate: { state: 'absent' } });
		expect(screen.getByText('The localization plugin is not running on this engine, so translations are not available.')).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
		expect(screen.queryByRole('tab')).toBeNull();
	});

	it.each([
		['an outage', { state: 'unavailable' }, 'The engine is unavailable, so translations did not load. Try again in a moment.'],
		['a failed read', { state: 'error', message: 'Could not load translations.' }, 'Could not load translations.'],
		['a refusal for the rate', { state: 'busy' }, BUSY.body],
	])('says %s in its own words and offers another try', (_, gate, sentence) => {
		mount([], { gate });
		expect(screen.getByText(sentence)).toBeTruthy();
		expect(screen.queryByText(/plugin is not running/)).toBeNull();
		expect(screen.getByRole('button', { name: OUTAGE.action })).toBeTruthy();
		expect(screen.queryByText(/has not been saved/)).toBeNull();
	});

	it('says a refused role in the console\'s words, with no second try', () => {
		mount([], { gate: { state: 'forbidden' } });
		expect(screen.getByText('Your role cannot open translations. Ask a super admin if you need it.')).toBeTruthy();
		expect(screen.queryByRole('button', { name: OUTAGE.action })).toBeNull();
	});
});

/*
 * How far along, and what a reader gets meanwhile.
 *
 * The panel states a denominator to be complete against, and names the
 * fallback chain beside the boxes, so an empty box says which locale reaches
 * the reader instead.
 */
describe('TranslationsPanel progress and fallback', () => {
	const field = (name: string, over: Record<string, unknown> = {}) =>
		({ name, field_type: 'text', required: false, unique: false, indexed: false, ...over }) as never;

	const panel = (over: Record<string, unknown> = {}) =>
		render(TranslationsPanel, {
			props: {
				fields: [field('title', { localized: true }), field('body', { localized: true })],
				locales: { default_locale: 'en', enabled_locales: ['en', 'fr', 'es'], fallback_chain: [] },
				translations: [],
				...over,
			} as never,
		});

	it('measures the locale on screen', () => {
		const { container } = panel({
			translations: [
				{ locale: 'fr', title: 'Bonjour', body: {}, translation_status: 'draft' },
			],
		});
		const bar = container.querySelector('[data-testid="completeness-fr"]');
		expect(bar?.textContent).toContain('1 of 2');
		expect(bar?.textContent).toContain('50%');
	});

	it('an untranslated locale reads as nothing written', () => {
		const { container } = panel();
		expect(container.querySelector('[data-testid="completeness-fr"]')?.textContent).toContain('0 of 2');
	});

	// The reader gets the source, and the box is the only place that can say so
	// while somebody is looking at it.
	it('says an empty field falls through to the source', () => {
		const { container } = panel();
		expect(container.textContent).toContain('see the source while this is empty');
	});

	it('says a new translation saves the source title as it is now when its title is empty', () => {
		const { container } = panel();
		const hint = container.querySelector('[data-field-name="title"]')?.textContent ?? '';
		expect(hint).toContain(
			'A new translation needs a title. If you leave it empty, it copies the current source title, and later changes to the source do not update it.',
		);
		expect(hint).not.toContain('see the source while this is empty');
	});

	it('says a saved title stays, and an empty field reads from the source, once the locale has a translation', async () => {
		const { container } = panel({
			locales: { default_locale: 'en', enabled_locales: ['en', 'fr', 'es'], fallback_chain: ['es'] },
			translations: [
				{ locale: 'fr', title: 'Bonjour', body: { title: 'Bonjour' }, translation_status: 'draft' },
				{ locale: 'es', title: 'Hola', body: { title: 'Hola', body: 'Texto' }, translation_status: 'translated' },
			],
		});
		await fireEvent.input(document.getElementById('translation-fr-title') as HTMLInputElement, { target: { value: '' } });
		expect(container.querySelector('[data-field-name="title"]')?.textContent).toContain(
			'If you leave it empty, the title saved for fr stays as it is.',
		);
		// The reader of fr gets the fr row, so an empty body comes from the source, not from es.
		const body = container.querySelector('[data-field-name="body"]')?.textContent ?? '';
		expect(body).toContain('see the source while this is empty');
		expect(body).not.toContain('in es');
	});

	// The chain is the whole reason this is per field rather than per locale.
	it('names the locale the reader actually gets, when it is not the source', () => {
		const { container } = panel({
			locales: { default_locale: 'en', enabled_locales: ['en', 'fr', 'es'], fallback_chain: ['es'] },
			translations: [
				{ locale: 'es', title: 'Hola', body: { body: 'Texto' }, translation_status: 'translated' },
			],
		});
		expect(container.textContent).toContain('in es');
	});

	// A schema nobody has marked shows every text field, and that has to read
	// as the fallback it is rather than as a decision somebody made.
	it('says when it is guessing from the field types', () => {
		const { container } = panel({ fields: [field('title'), field('body')] });
		expect(container.textContent).toContain('No field on this content type is marked');
	});

	it('says nothing about guessing once the schema is marked', () => {
		const { container } = panel();
		expect(container.textContent).not.toContain('No field on this content type is marked');
	});
});

describe('TranslationsPanel with a rich text box typed in and cleared', () => {
	const rich = [field('title', 'text'), field('body', 'rich_text')];
	const cleared = async (html: string) => {
		const seen = { dirty: false };
		render(TranslationsPanel, {
			props: {
				fields: rich,
				locales,
				translations: [],
				get dirty() {
					return seen.dirty;
				},
				set dirty(v: boolean) {
					seen.dirty = v;
				},
			},
		});
		await write('fr', 'body', html);
		return seen;
	};

	it.each(['<p></p>', '<h2></h2>', '<ul><li><p></p></li></ul>'])('counts %s as empty text', async (html) => {
		const seen = await cleared(html);
		expect(JSON.parse(hidden('data').value)).toEqual({ title: '', body: '' });
		expect(seen.dirty).toBe(false);
		expect(screen.getByTestId('completeness-fr').textContent).toContain('0 of 2');
		expect(screen.getByText('Readers of fr see the source while this is empty.')).toBeTruthy();
	});

	it.each(['<p></p>', '', { document: { type: 'doc', content: [] }, html: '<p></p>' }])('says a stored %j hides the source until a save', (body) => {
		const stored = { ...row('fr', 'draft', 'Bonjour'), body: { title: 'Bonjour', body } };
		mount([stored], { fields: rich });
		expect(screen.getByText('This field is saved empty, which replaces the source. Save to use the source instead.')).toBeTruthy();
		expect(screen.queryByText(/see the source while this is empty/)).toBeNull();
	});

	it.each(['<p>Salut</p>', '<p><img src="/a.png"></p>', '<hr>'])('keeps %s', async (html) => {
		const seen = await cleared(html);
		expect(JSON.parse(hidden('data').value)).toEqual({ title: '', body: html });
		expect(seen.dirty).toBe(true);
	});
});

describe('TranslationsPanel without update', () => {
	it('shows the translations with no save and no mark translated', () => {
		const { container } = mount([row('fr', 'outdated', 'Bonjour')], { readOnly: true });
		expect(screen.getByTestId('translation-read-only').textContent).toContain('Bonjour');
		expect(container.querySelector('form[action="?/saveTranslation"]')).toBeNull();
		expect(container.querySelector('form[action="?/markTranslated"]')).toBeNull();
		expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
		expect(screen.getByText('The source changed after this was translated.')).toBeTruthy();
	});

	it('posts both writes with the list query the entry page carries', () => {
		const { container } = mount([row('fr', 'outdated', 'Bonjour')], { listQuery: '?q=launch&offset=50' });
		expect(container.querySelector('form[action="?q=launch&offset=50&/saveTranslation"]')).toBeTruthy();
		expect(container.querySelector('form[action="?q=launch&offset=50&/markTranslated"]')).toBeTruthy();
	});

	it('keeps both writes while the rules allow an update', () => {
		const { container } = mount([row('fr', 'outdated', 'Bonjour')]);
		expect(container.querySelector('form[action="?/saveTranslation"]')).toBeTruthy();
		expect(container.querySelector('form[action="?/markTranslated"]')).toBeTruthy();
		expect(screen.queryByTestId('translation-read-only')).toBeNull();
	});
});

describe('TranslationsPanel after a write', () => {
	type After = (o: { result: { type: string }; formElement: HTMLFormElement; update: () => Promise<void> }) => Promise<void>;
	type Submit = (o: { cancel: () => void; formData: FormData; formElement: HTMLFormElement }) => Promise<After>;
	const box = (locale: string) => document.getElementById(`translation-${locale}-title`) as HTMLInputElement;
	const open = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));
	const type = (locale: string, value: string) => fireEvent.input(box(locale), { target: { value } });
	const later = (t: Translation): Translation => ({ ...t, updated_at: '2026-09-19T11:00:00Z' });

	/** Posts the open tab's form and applies the result the way enhance does. */
	async function save(result: string, reload: () => Promise<void>) {
		const form = screen.getByRole('button', { name: 'Save' }).closest('form') as HTMLFormElement;
		const after = await (forms.submits.get(form) as Submit)({ cancel: vi.fn(), formData: new FormData(form), formElement: form });
		return () => after({ result: { type: result }, formElement: form, update: reload });
	}

	it('keeps the text typed in another language when one is saved', async () => {
		const { rerender } = mount([]);
		await type('fr', 'Bonjour');
		await open('de');
		await type('de', 'Hallo');
		await (await save('redirect', () => rerender({ translations: [row('de', 'draft', 'Hallo')] })))();
		expect(box('de').value).toBe('Hallo');
		await open('fr');
		expect(box('fr').value).toBe('Bonjour');
	});

	const failed = { translations: [], gate: { state: 'unavailable' as const } };

	it('says that typed text is kept while the translations are unread, and reads the page again without leaving it', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(null)));
		const { rerender } = mount([row('fr', 'draft', 'Bonjour')]);
		await type('fr', 'Salut');
		await rerender(failed);
		expect(screen.getByText('The text you typed is kept on this page, but it has not been saved.')).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: OUTAGE.action }));
		await vi.waitFor(() => expect(served.refreshAll).toHaveBeenCalledOnce());
		await rerender({ translations: [row('fr', 'draft', 'Bonjour')], gate: null });
		expect(box('fr').value).toBe('Salut');
		vi.unstubAllGlobals();
	});

	it('keeps the open tab and the other language through a save whose reload failed', async () => {
		const { rerender } = mount([]);
		await type('fr', 'Bonjour');
		await open('de');
		await type('de', 'Hallo');
		await (await save('redirect', () => rerender(failed)))();
		await rerender({ translations: [row('de', 'draft', 'Hallo')], gate: null });
		expect(box('de').value).toBe('Hallo');
		await open('fr');
		expect(box('fr').value).toBe('Bonjour');
	});

	it('fills an emptied box with the stored title once a read works again, although nothing changed', async () => {
		const stored = [row('fr', 'draft', 'Bonjour')];
		const { rerender } = mount(stored);
		await type('fr', '');
		await (await save('redirect', () => rerender(failed)))();
		await rerender({ translations: stored, gate: null });
		expect(box('fr').value).toBe('Bonjour');
	});

	it('keeps typed text when a translation is marked translated or the entry is restored', async () => {
		const { rerender } = mount([row('fr', 'outdated', 'Bonjour'), row('de', 'draft', 'Hallo')]);
		await type('fr', 'Salut');
		await rerender({ translations: [later(row('fr', 'translated', 'Bonjour')), row('de', 'outdated', 'Hallo')] });
		expect(box('fr').value).toBe('Salut');
	});

	it('shows the text stored since for a box nobody typed in', async () => {
		const { rerender } = mount([row('fr', 'draft', 'Bonjour'), row('de', 'draft', 'Hallo')]);
		await open('de');
		await type('de', 'Guten Tag');
		await rerender({ translations: [later(row('fr', 'draft', 'Salut')), row('de', 'draft', 'Hallo')] });
		expect(box('de').value).toBe('Guten Tag');
		await open('fr');
		expect(box('fr').value).toBe('Salut');
	});

	it('shows the title the save stored for a box left empty', async () => {
		const { rerender } = mount([row('fr', 'draft', 'Bonjour')]);
		await type('fr', '');
		await (await save('redirect', () => rerender({ translations: [later(row('fr', 'draft', 'Bonjour'))] })))();
		expect(box('fr').value).toBe('Bonjour');
	});

	it('shows the stored title again when the save of an empty box changed nothing', async () => {
		mount([row('fr', 'draft', 'Bonjour')]);
		await type('fr', '');
		await (await save('redirect', async () => {}))();
		expect(box('fr').value).toBe('Bonjour');
	});

	it('keeps what is typed while the save runs', async () => {
		const { rerender } = mount([row('fr', 'draft', 'Bonjour')]);
		await type('fr', 'Salut');
		const apply = await save('redirect', () => rerender({ translations: [later(row('fr', 'draft', 'Salut'))] }));
		await type('fr', 'Salut à tous');
		await apply();
		expect(box('fr').value).toBe('Salut à tous');
	});

	it('takes the text stored since for a rich text box that was typed in and cleared', async () => {
		const rich = [field('title', 'text'), field('body', 'rich_text')];
		const { rerender } = mount([], { fields: rich });
		await write('fr', 'body', '<p></p>');
		const stored = { ...row('fr', 'draft', 'Bonjour'), body: { title: 'Bonjour', body: '<p>Salut</p>' } };
		await rerender({ fields: rich, translations: [stored] });
		expect(JSON.parse(hidden('data').value)).toEqual({ title: 'Bonjour', body: '<p>Salut</p>' });
	});

	it('keeps the typed text after a refused save, and through the next reload', async () => {
		const { rerender } = mount([row('fr', 'draft', 'Bonjour')]);
		await type('fr', 'Salut');
		await (await save('failure', async () => {}))();
		await rerender({ translations: [later(row('fr', 'outdated', 'Bonjour'))] });
		expect(box('fr').value).toBe('Salut');
	});
});
