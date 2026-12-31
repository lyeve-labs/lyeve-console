// @vitest-environment jsdom
import { render, cleanup, fireEvent, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

const forms = vi.hoisted(() => ({ submit: null as unknown }));
vi.mock('$app/forms', () => ({
	enhance: (_form: HTMLFormElement, submit: unknown) => {
		forms.submit = submit;
		return { destroy: () => {} };
	},
}));
const state = vi.hoisted(() => ({ page: { url: new URL('http://localhost/admin/content/posts/new') } }));
vi.mock('$app/state', () => state);

import NewEntryPage from './+page.svelte';

afterEach(() => {
	cleanup();
	state.page.url = new URL('http://localhost/admin/content/posts/new');
});

const schemaDef = {
	name: 'posts',
	display_name: 'Posts',
	with_localization: true,
	fields: [{ name: 'title', field_type: 'text', required: false, unique: false, indexed: false }],
};

function data(locales: unknown) {
	return { schemaDef, relations: {}, locales, mediaChoices: [] } as never;
}

describe('new entry, the way back', () => {
	it('returns to the list it was opened from, its view, search and page kept', () => {
		state.page.url = new URL('http://localhost/admin/content/posts/new?status=draft&q=spring&offset=50');
		const { getByRole } = render(NewEntryPage, { props: { data: data({ ok: true, value: [] }), form: null } });
		expect(getByRole('link', { name: 'Posts' }).getAttribute('href')).toBe('/admin/content/posts?status=draft&q=spring&offset=50');
	});
});

describe('new entry locale', () => {
	it('names the locale picker', () => {
		const { getByLabelText } = render(NewEntryPage, {
			props: {
				data: data({ ok: true, value: [{ code: 'en', name: 'en', is_default: true }, { code: 'fr', name: 'fr', is_default: false }] }),
				form: null,
			},
		});
		expect(getByLabelText('Locale')).toBeTruthy();
	});

	it('says the locales could not be read instead of hiding the picker in silence', () => {
		const { getByText, queryByLabelText } = render(NewEntryPage, {
			props: { data: data({ ok: false, gate: { state: 'unavailable' } }), form: null },
		});
		expect(getByText(/Could not load the locales/)).toBeTruthy();
		expect(queryByLabelText('Locale')).toBeNull();
	});

	it('offers no locale on an engine without the localization plugin', () => {
		const { queryByLabelText, queryByText } = render(NewEntryPage, { props: { data: data(null), form: null } });
		expect(queryByLabelText('Locale')).toBeNull();
		expect(queryByText(/could not be read/)).toBeNull();
	});
});

describe('new entry refusals', () => {
	it('posts nothing while a field is wrong, and marks the field', async () => {
		const required = { ...schemaDef, fields: [{ ...schemaDef.fields[0], required: true }] };
		const { container } = render(NewEntryPage, { props: { data: { schemaDef: required, relations: {}, locales: null, mediaChoices: [] } as never, form: null } });
		const press = async () => {
			const cancel = vi.fn();
			await (forms.submit as (o: unknown) => Promise<unknown>)({ cancel, formData: new FormData() });
			await tick();
			return cancel;
		};
		expect(await press()).toHaveBeenCalledOnce();
		const title = container.querySelector('#field-title') as HTMLInputElement;
		expect(title.getAttribute('aria-invalid')).toBe('true');

		await fireEvent.input(title, { target: { value: 'One' } });
		expect(await press()).not.toHaveBeenCalled();
	});

	it('shows the message the plugin gave beside the field it refused', () => {
		const { container } = render(NewEntryPage, {
			props: {
				data: data(null),
				form: { error: 'The entry was not saved. Check the highlighted fields.', fieldErrors: { title: 'must be at least 3 characters' } } as never,
			},
		});
		const field = container.querySelector('[data-field-name="title"]');
		expect(field?.textContent).toContain('must be at least 3 characters');
		expect(container.textContent).toContain('1 field needs attention.');
	});

	it('offers the created entry instead of a second Create when a link did not save', () => {
		const { container, queryByRole } = render(NewEntryPage, {
			props: {
				data: data(null),
				form: { error: 'Entry created. Could not add 1 link in tags.', created: 'e1' } as never,
			},
		});
		expect(queryByRole('button', { name: 'Create' })).toBeNull();
		expect(container.querySelector('a[href="/admin/content/posts/e1"]')?.textContent).toContain('Open the entry');
	});
});

describe('new entry sent again after a lost answer', () => {
	type After = (o: unknown) => Promise<void>;
	let tried: unknown;
	/** Sends the form once, and hands back the slug it posted. */
	async function send(result: Record<string, unknown>): Promise<string> {
		const formData = new FormData();
		const after = (await (forms.submit as (o: unknown) => Promise<unknown>)({ cancel: vi.fn(), formData, formElement: document.createElement('form') })) as After;
		await after({ result, update: vi.fn(async () => {}), formElement: document.createElement('form') });
		tried = formData.get('tried');
		return String(formData.get('slug'));
	}
	const type = (container: HTMLElement, value: string) => fireEvent.input(container.querySelector('#field-title') as HTMLInputElement, { target: { value } });

	it.each([
		['the engine', { type: 'failure', status: 400, data: { error: 'Check.', unanswered: true } }],
		['the console', { type: 'error', status: 502 }],
	])('posts the slug of the first one when %s did not answer, whatever the title is now', async (_who, lost) => {
		const { container } = render(NewEntryPage, { props: { data: data(null), form: null } });
		await type(container, 'Contact');
		const first = await send(lost);
		expect(first).toMatch(/^contact-/);
		await type(container, 'Contact us');
		expect(await send({ type: 'failure', status: 422, data: { error: 'Refused.' } })).toBe(first);
		expect(await send({ type: 'success', data: { createdUnreadable: 'Entry created.' } })).toBe(first);
		expect(await send(lost), 'the next entry gets its own slug').not.toBe(first);
	});

	it('keeps the first slug through a lost create whose slug the reader typed', async () => {
		const withSlug = { ...schemaDef, fields: [...schemaDef.fields, { ...schemaDef.fields[0], name: 'slug' }] };
		const { container } = render(NewEntryPage, { props: { data: { schemaDef: withSlug, relations: {}, locales: null, mediaChoices: [] } as never, form: null } });
		const lost = { type: 'error', status: 502 };
		const slug = (value: string) => fireEvent.input(container.querySelector('#field-slug') as HTMLInputElement, { target: { value } });
		await type(container, 'Contact');
		const first = await send(lost);
		await slug('my-contact');
		expect(await send(lost)).toBe('');
		expect(tried, 'the first try with this slug').toBe('');
		await send(lost);
		expect(tried, 'the same slug again').toBe('my-contact');
		await slug('other-contact');
		await send(lost);
		expect(tried, 'another slug').toBe('');
		await slug('my-contact');
		await send(lost);
		expect(tried, 'the first typed slug again').toBe('my-contact');
		await slug('');
		expect(await send(lost)).toBe(first);
		await slug('my-contact');
		await send({ type: 'success', data: { createdUnreadable: 'Entry created.' } });
		await type(container, 'Contact');
		await slug('my-contact');
		await send(lost);
		expect(tried, 'the next entry starts over').toBe('');
	});

	it('names the entry again after a refusal, which stored nothing', async () => {
		const { container } = render(NewEntryPage, { props: { data: data(null), form: null } });
		await type(container, 'Contact');
		await send({ type: 'failure', status: 422, data: { error: 'Refused.' } });
		await type(container, 'Imprint');
		expect(await send({ type: 'redirect', status: 303, location: '/' })).toMatch(/^imprint-/);
	});
});

describe('new entry whose typed slug an earlier try may hold', () => {
	it('offers that entry and keeps Create for another slug', () => {
		const { getByRole } = render(NewEntryPage, { props: { data: data(null), form: { error: 'An entry with this slug already exists.', holder: 'e7' } as never } });
		expect(getByRole('link', { name: 'Open the entry' }).getAttribute('href')).toBe('/admin/content/posts/e7');
		expect(getByRole('button', { name: 'Create' })).toBeTruthy();
	});
});

/*
 * A role that may create but not read stays on the form after a create, so
 * the form says the entry was made and clears for the next one.
 */
describe('new entry created without read', () => {
	it('confirms the create and clears the form', async () => {
		const { container, findByText, rerender } = render(NewEntryPage, { props: { data: data(null), form: null } });
		const title = container.querySelector('input[name="title"], input#title, input[type="text"]') as HTMLInputElement;
		await fireEvent.input(title, { target: { value: 'Draft one' } });
		expect(title.value).toBe('Draft one');

		await rerender({ data: data(null), form: { createdUnreadable: 'Entry created. Your role cannot open entries of Posts.' } });

		expect(await findByText('Entry created. Your role cannot open entries of Posts.')).toBeTruthy();
		expect((container.querySelector('input[name="title"], input#title, input[type="text"]') as HTMLInputElement).value).toBe('');
	});
});

describe('new entry, drafts', () => {
	const DRAFT = 'A new entry starts as a draft, which you publish from its page.';

	it('says the entry is created as a draft when the content type has drafts', () => {
		const { container } = render(NewEntryPage, {
			props: { data: { schemaDef: { ...schemaDef, with_draft_publish: true }, relations: {}, locales: { ok: true, value: [] }, mediaChoices: [] } as never, form: null },
		});
		expect(container.textContent).toContain(DRAFT);
	});

	it('says nothing of drafts when the content type has none', () => {
		const { container } = render(NewEntryPage, { props: { data: data({ ok: true, value: [] }), form: null } });
		expect(container.textContent).not.toContain(DRAFT);
	});
});

describe('new entry, many_to_many links', () => {
	it('posts each chosen link as one to add', async () => {
		const tags = { name: 'tags', field_type: 'relation', relation_type: 'many_to_many', relation_to: 'tag' };
		const { container } = render(NewEntryPage, {
			props: {
				data: {
					schemaDef: { ...schemaDef, fields: [...schemaDef.fields, tags] },
					relations: { tag: { items: [{ id: 't1', title: 'Alpha' }], total: 1, failed: false } },
					locales: null,
					mediaChoices: [],
				} as never,
				form: null,
			},
		});
		const posted = () => JSON.parse((container.querySelector('input[name="m2m_relations"]') as HTMLInputElement).value);
		expect(posted()).toEqual({});
		await fireEvent.click(screen.getByRole('combobox', { name: /tags/i }));
		await fireEvent.click(await screen.findByRole('option', { name: /Alpha/ }));
		expect(posted()).toEqual({ tags: { add: ['t1'], remove: [] } });
	});
});

describe('new entry, a content type changed while the form is open', () => {
	const grown = {
		schemaDef: { ...schemaDef, fields: [...schemaDef.fields, { name: 'summary', field_type: 'text' }] },
		relations: {},
		locales: null,
		mediaChoices: [],
	} as never;
	const input = (name: string) => document.querySelector(`input[name="${name}"]`) as HTMLInputElement;

	it('draws a field added to the type, and keeps what the reader typed', async () => {
		const { rerender } = render(NewEntryPage, { props: { data: data(null), form: null } });
		await fireEvent.input(input('title'), { target: { value: 'Draft one' } });
		await rerender({ data: grown, form: null });
		expect(input('title').value).toBe('Draft one');
		expect(input('summary').value).toBe('');
	});

	it('starts a field over when its type changed', async () => {
		const typed = (type: string) =>
			({ schemaDef: { ...schemaDef, fields: [...schemaDef.fields, { name: 'live', field_type: type }] }, relations: {}, locales: null, mediaChoices: [] }) as never;
		const { rerender } = render(NewEntryPage, { props: { data: typed('boolean'), form: null } });
		await fireEvent.input(input('title'), { target: { value: 'Draft one' } });
		await rerender({ data: typed('text'), form: null });
		expect(input('title').value).toBe('Draft one');
		expect(input('live').value).toBe('');
	});

	it('keeps the next entry being typed when a reload follows a create the reader cannot open', async () => {
		const { rerender } = render(NewEntryPage, { props: { data: data(null), form: { createdUnreadable: 'Entry created.' } as never } });
		await fireEvent.input(input('title'), { target: { value: 'Draft two' } });
		// A reload brings new data and leaves the form result as it was.
		await rerender({ data: grown });
		expect(input('title').value).toBe('Draft two');
		// The next create answers with a result of its own, which clears again.
		await rerender({ form: null });
		await rerender({ form: { createdUnreadable: 'Entry created.' } as never });
		expect(input('title').value).toBe('');
	});

	it('starts over with the added field after a create the reader cannot open', async () => {
		const { rerender } = render(NewEntryPage, { props: { data: data(null), form: null } });
		await fireEvent.input(input('title'), { target: { value: 'Draft one' } });
		await rerender({ data: grown, form: { createdUnreadable: 'Entry created.' } as never });
		expect(input('title').value).toBe('');
		expect(input('summary').value).toBe('');
	});
});
