// @vitest-environment jsdom
import { render, cleanup, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { tick } from 'svelte';

const navigation = vi.hoisted(() => ({ refreshAll: vi.fn(async () => {}) }));
vi.mock('$app/navigation', () => ({ goto: vi.fn(), refreshAll: navigation.refreshAll }));
const forms = vi.hoisted(() => ({ submits: new Map<HTMLFormElement, unknown>() }));
vi.mock('$app/forms', () => ({
	enhance: (node: HTMLFormElement, submit?: unknown) => {
		forms.submits.set(node, submit);
		return { destroy: () => forms.submits.delete(node) };
	},
}));

import SettingsPage from './+page.svelte';
import { outlineSkips } from '#lib/test-outline.ts';
import { pageServed } from '#lib/served.test-support.ts';

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

type After = (o: { result: { type: string }; update: () => Promise<void> }) => Promise<void>;

/** Sends the form through its enhance handler, as a click would, and returns the result callback. */
async function send(form: HTMLFormElement): Promise<After> {
	const submit = forms.submits.get(form) as (o: { cancel: () => void; formData: FormData; formElement: HTMLFormElement }) => Promise<After>;
	const after = await submit({ cancel: vi.fn(), formData: new FormData(form), formElement: form });
	await tick();
	return after;
}

const ok = (value: unknown) => ({ ok: true, value });

const text = (name: string, more: Record<string, unknown> = {}) => ({ name, field_type: 'text', ...more });
const BLOG = {
	name: 'blog',
	fields: [
		text('title'),
		text('summary'),
		text('author_email', { private: true }),
		text('status', { options: ['pending', 'approved'] }),
		text('lang'),
		{ name: 'pinned', field_type: 'boolean' },
		{ name: 'likes', field_type: 'integer' },
	],
};
const ALL = { source: 'all', fields: [], condition: {}, effective: { answers: true, restricted: false, fields: null, condition: null } };

/** The public list as the load answers it, each type with the rule given or no limit. */
function listed(name?: string, rule: Record<string, unknown> = ALL, more: Record<string, unknown> = {}) {
	return ok({ schemas: name ? [name] : [], rules: name ? { [name]: rule } : {}, permissionsAvailable: true, ...more });
}

/** A rule limited to chosen fields and entries, with what it applies now. */
function limited(fields: string[], condition: Record<string, string[]>) {
	return { source: 'search', fields, condition, effective: { answers: true, restricted: true, fields, condition } };
}

function data(overrides: Record<string, unknown> = {}) {
	return {
		ranking: ok({
			id: '',
			schema_name: '*',
			title_weight: 1,
			body_weight: 0.4,
			tag_weight: 0.2,
			boost_rules: [],
			created_at: '',
			updated_at: '',
		}),
		publicSearch: listed(),
		schemas: ok([BLOG]),
		canReindex: false,
		...overrides,
	};
}

/** Each heading level that follows one more than a level shallower, in document order. */
function skippedLevels(): string[] {
	const levels = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((h) => ({ level: Number(h.tagName[1]), text: h.textContent?.trim() ?? '' }));
	return levels.filter((h, i) => i > 0 && h.level > levels[i - 1].level + 1).map((h) => `h${h.level} ${h.text}`);
}

describe('Search settings refusals', () => {
	it('names public search in lower case inside the role refusal', () => {
		const { container } = render(SettingsPage, {
			props: { data: data({ publicSearch: { ok: false, gate: { state: 'forbidden' } } }) as never, form: null },
		});
		expect(container.textContent).toContain('Your role cannot open public search.');
	});

	it('names the schemas in lower case inside the role refusal', () => {
		const { container } = render(SettingsPage, {
			props: { data: data({ schemas: { ok: false, gate: { state: 'forbidden' } } }) as never, form: null },
		});
		expect(container.textContent).toContain('Your role cannot open the content types.');
	});
});

describe('Search settings', () => {
	it('puts its settings cards one level under the page title', () => {
		render(SettingsPage, { props: { data: data({ publicSearch: listed('blog'), canReindex: true }) as never, form: null } });
		expect(document.querySelector('h1')).not.toBeNull();
		expect(skippedLevels()).toEqual([]);
		for (const name of ['Public search', 'Ranking weights', 'Index']) {
			expect(screen.getByRole('heading', { level: 2, name })).toBeTruthy();
		}
	});

	it('offers each schema for public search in a searchable picker', () => {
		const { container } = render(SettingsPage, {
			props: { data: data({ publicSearch: listed('blog') }) as never, form: null },
		});
		expect(container.querySelector('input[type="hidden"][name="schemas"]')?.getAttribute('value')).toBe('blog');
		expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
	});

	// SvelteKit resets a form after a success, which empties boxes whose values
	// were set by the page rather than written in its markup.
	it('keeps the saved weights in their boxes', async () => {
		const { container } = render(SettingsPage, { props: { data: data() as never, form: null } });
		const form = container.querySelector('form[action="?/ranking"]') as HTMLFormElement;
		const after = await send(form);
		const update = vi.fn(async () => {});
		await after({ result: { type: 'success' }, update });
		expect(update).toHaveBeenCalledWith(expect.objectContaining({ reset: false }));
	});

	it('offers no weights and no Save when the ranking read failed', () => {
		const { getByText, queryByLabelText } = render(SettingsPage, {
			props: { data: data({ ranking: { ok: false, gate: { state: 'unavailable' } } }) as never, form: null },
		});
		expect(getByText(/ranking weights did not load/)).toBeTruthy();
		expect(queryByLabelText('Title')).toBeNull();
	});

	it('says the schemas could not be read instead of calling them empty', () => {
		const { getByText, queryByText } = render(SettingsPage, {
			props: {
				data: data({ schemas: { ok: false, gate: { state: 'error', message: 'Could not load schemas.' } } }) as never,
				form: null,
			},
		});
		expect(getByText('Could not load schemas.')).toBeTruthy();
		expect(queryByText('No content types yet')).toBeNull();
	});

	it('offers the index to a super admin only', () => {
		render(SettingsPage, { props: { data: data() as never, form: null } });
		expect(screen.queryByRole('button', { name: 'Rebuild index' })).toBeNull();
		cleanup();
		render(SettingsPage, { props: { data: data({ canReindex: true }) as never, form: null } });
		expect(screen.getByRole('button', { name: 'Rebuild index' })).toBeTruthy();
	});
});

describe('Search settings public request', () => {
	// The field shows the request it copies, so what lands on the clipboard
	// is what the reader read.
	it('shows the example request in a field that copies exactly that', () => {
		render(SettingsPage, { props: { data: data({ publicSearch: listed('blog') }) as never, form: null } });
		const field = screen.getByLabelText('Example GET request') as HTMLTextAreaElement;
		expect(field.value).toBe('/api/v1/search/blog?q=kettle');
		expect(field.readOnly).toBe(true);
		expect(screen.getByRole('button', { name: 'Copy the request' })).toBeTruthy();
	});

	// The snippet can quote any field that is matched, so the picker must not
	// promise that the body stays out of the results.
	it('says which fields a search of a new public type matches', () => {
		const { container } = render(SettingsPage, { props: { data: data() as never, form: null } });
		expect(container.textContent).toContain('A search matches every field that is not private, and the snippet can quote any of them');
	});
});

describe('What visitors can find', () => {
	const page = (publicSearch: unknown, form: unknown = null, more = {}) =>
		render(SettingsPage, { props: { data: data({ publicSearch, ...more }) as never, form: form as never } });
	const edit = async () => {
		screen.getByRole('button', { name: 'Edit the public search rule of blog' }).click();
		await tick();
	};
	/** What the open drawer would post as the rule. */
	const posted = () => JSON.parse((document.querySelector('input[name="rule"]') as HTMLInputElement).value);

	it('says what a search of each public type exposes', () => {
		const { container } = page(listed('blog', limited(['summary'], { status: ['approved'] })));
		expect(container.textContent).toContain('Visitors can search title and summary and see the tags in published entries where status is "approved".');
	});

	it('asks for a newer plugin where the plugin has no rules', () => {
		const { container } = page(listed('blog', ALL, { rules: null }));
		expect(container.textContent).toContain('Limiting what visitors can find needs a newer version of the search plugin.');
		expect(container.textContent).not.toContain('until you limit it with a rule');
		expect(screen.queryByRole('heading', { name: 'What visitors can find' })).toBeNull();
	});

	it('offers no editor for a public type that was deleted', () => {
		const { container } = page(listed('gone', { ...ALL, effective: { answers: false, restricted: true, fields: [], condition: {} } }));
		expect(container.textContent).toContain('Visitors cannot search it, because this content type was deleted or belongs to a plugin.');
		expect(screen.queryByRole('button', { name: /Edit the public search rule/ })).toBeNull();
	});

	it('opens on the stored rule and posts it back unchanged', async () => {
		page(listed('blog', limited(['summary'], { status: ['approved'], pinned: ['true'], lang: ['en', 'de'] })));
		await edit();
		expect((document.querySelector('input[name="schema"]') as HTMLInputElement).value).toBe('blog');
		expect(posted()).toEqual({
			source: 'search',
			fields: ['summary'],
			conditions: [
				{ field: 'status', values: ['approved'] },
				{ field: 'pinned', values: ['true'] },
				{ field: 'lang', values: ['en', 'de'] },
			],
		});
	});

	// Split on its line break, the value would become two and admit more entries.
	it.each([
		['a line break', 'lang', 'one\ntwo', 'allows "one'],
		['nothing in it', 'lang', '', 'allows empty'],
		['neither true nor false', 'pinned', 'yes', 'allows "yes"'],
	])('shows and keeps a stored value with %s', async (_what, field, value, shown) => {
		page(listed('blog', limited([], { [field]: [value] })));
		await edit();
		expect(document.body.textContent).toContain(`This condition ${shown}`);
		expect(posted().conditions).toEqual([{ field, values: [value] }]);
	});

	it('posts a condition with no field rather than leaving it out', async () => {
		page(listed('blog', limited([], {})));
		await edit();
		screen.getByRole('button', { name: 'Add condition' }).click();
		await tick();
		expect(posted().conditions).toEqual([{ field: '', values: [] }]);
		screen.getByRole('button', { name: 'Delete the empty condition' }).click();
		await tick();
		expect(posted().conditions).toEqual([]);
		await tick();
		expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add condition' }));
	});

	// The refusal names a row by its place, so it must not outlive the fault it
	// reports or land on the row that moves up.
	it('drops a refusal once the condition is filled in', async () => {
		const { rerender } = page(listed('blog', limited([], { status: [] })));
		await edit();
		await rerender({ form: { action: 'publicRule', id: 'blog', fields: { 'field-0': 'Choose a field.', 'values-0': 'Choose or enter at least one value.' } } as never });
		const drawer = screen.getByRole('dialog');
		expect(drawer.textContent).not.toContain('Choose a field.');
		expect(drawer.textContent).toContain('Choose or enter at least one value.');
		screen.getByRole('combobox', { name: /^Values/ }).click();
		await tick();
		screen.getByRole('option', { name: 'approved' }).click();
		await tick();
		expect(drawer.textContent).not.toContain('Choose or enter at least one value.');
	});

	it('offers no private field, and only text and boolean fields for a condition', async () => {
		page(listed('blog', limited([], {})));
		await edit();
		screen.getByRole('button', { name: 'Add condition' }).click();
		await tick();
		const offered = async (label: RegExp) => {
			screen.getByRole('combobox', { name: label }).click();
			await tick();
			return screen.getAllByRole('option').map((o) => o.textContent?.trim());
		};
		expect(await offered(/^Fields/)).toEqual(['summary', 'status', 'lang', 'pinned', 'likes']);
		screen.getByRole('combobox', { name: /^Fields/ }).click();
		await tick();
		expect(await offered(/^Field(?!s)/)).toEqual(['title', 'summary', 'status', 'lang', 'pinned']);
	});

	it('offers the visitors rule only where the engine has one', async () => {
		page(listed('blog', ALL, { permissionsAvailable: false }));
		await edit();
		expect((screen.getByRole('radio', { name: /What visitors can read/ }) as HTMLInputElement).disabled).toBe(true);
	});

	it('links Permissions for a super admin only', async () => {
		const rule = { ...limited(['summary'], {}), source: 'permissions' };
		page(listed('blog', rule));
		await edit();
		expect(screen.queryByRole('link', { name: 'Open Permissions' })).toBeNull();
		cleanup();
		page(listed('blog', rule), null, { canReindex: true });
		await edit();
		expect(screen.getByRole('link', { name: 'Open Permissions' }).getAttribute('href')).toBe('/admin/settings/permissions');
	});

	it('keeps the drawer open on a refused save and closes it on a saved one', async () => {
		page(listed('blog'));
		await edit();
		const form = document.querySelector('form[action="?/publicRule"]') as HTMLFormElement;
		const refused = await send(form);
		await refused({ result: { type: 'failure' }, update: async () => {} });
		await tick();
		expect(screen.getByRole('dialog', { name: 'Public search of blog' })).toBeTruthy();
		const saved = await send(form);
		await saved({ result: { type: 'success' }, update: async () => {} });
		await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
	});

	it('shows a failure in the drawer it belongs to, and not in one opened after it', async () => {
		const failure = { action: 'publicRule', id: 'blog', error: 'Could not save the rule. Try again.' };
		const { rerender } = page(listed('blog'));
		await edit();
		await rerender({ form: failure as never });
		expect(screen.getByRole('dialog').textContent).toContain(failure.error);
		cleanup();
		page(listed('blog'), failure);
		await edit();
		expect(screen.getByRole('dialog').textContent).not.toContain(failure.error);
	});

	const NEWS = { name: 'news', fields: [text('title')] };
	const two = () => ok({ schemas: ['blog', 'news'], rules: { blog: ALL, news: ALL }, permissionsAvailable: true });
	const open = async (name: string) => {
		screen.getByRole('button', { name: `Edit the public search rule of ${name}` }).click();
		await tick();
	};

	it('leaves the drawer opened after it alone when a save ends late', async () => {
		page(two(), null, { schemas: ok([BLOG, NEWS]) });
		await open('blog');
		const late = await send(document.querySelector('form[action="?/publicRule"]') as HTMLFormElement);
		await open('news');
		await late({ result: { type: 'success' }, update: async () => {} });
		await tick();
		expect(screen.getByRole('dialog', { name: 'Public search of news' })).toBeTruthy();
	});

	it.each([
		['its reason', { error: 'Could not save the rule. Try again.' }, 'Could not save the rule. Try again.'],
		['what to do', { fields: { 'field-0': 'Choose a field.' } }, 'Complete each condition, then save again.'],
	])('shows a late failure above the list with its content type and %s', async (_what, failed, sentence) => {
		const { rerender, container } = page(two(), null, { schemas: ok([BLOG, NEWS]) });
		await open('blog');
		const late = await send(document.querySelector('form[action="?/publicRule"]') as HTMLFormElement);
		await open('news');
		await late({ result: { type: 'failure' }, update: () => rerender({ form: { action: 'publicRule', id: 'blog', ...failed } as never }) });
		await tick();
		expect(screen.getByRole('dialog').textContent).not.toContain('Could not save');
		expect(screen.getByRole('dialog').textContent).not.toContain('attention');
		const alert = [...container.querySelectorAll('[role="alert"]')].find((a) => a.textContent?.includes(sentence));
		expect(alert?.textContent).toContain('blog');
	});

	it('leaves the focus in the drawer opened after a save that ends late', async () => {
		page(two(), null, { schemas: ok([BLOG, NEWS]) });
		await open('blog');
		const late = await send(document.querySelector('form[action="?/publicRule"]') as HTMLFormElement);
		await open('news');
		const radio = screen.getByRole('radio', { name: /Only what you choose/ });
		radio.focus();
		await late({ result: { type: 'success' }, update: async () => radio.blur() });
		expect(document.activeElement).toBe(radio);
	});

	it('leaves the focus in a drawer opened while the page reads its data again', async () => {
		pageServed(true);
		page(two(), null, { schemas: ok([BLOG, NEWS]) });
		await open('blog');
		const saved = await send(document.querySelector('form[action="?/publicRule"]') as HTMLFormElement);
		let radio: HTMLElement | undefined;
		navigation.refreshAll.mockImplementationOnce(async () => {
			await open('news');
			radio = screen.getByRole('radio', { name: /Only what you choose/ });
			radio.focus();
		});
		await saved({ result: { type: 'success' }, update: async () => radio?.blur() });
		expect(document.activeElement).toBe(radio);
	});

	it.each([
		['the end of the session', { type: 'error', status: 401 }],
		['a redirect', { type: 'redirect' }],
	])('reads no data again when a save ends in %s', async (_end, result) => {
		page(listed('blog'));
		await edit();
		const ended = await send(document.querySelector('form[action="?/publicRule"]') as HTMLFormElement);
		navigation.refreshAll.mockClear();
		const update = vi.fn(async () => {});
		await ended({ result, update });
		expect(navigation.refreshAll).not.toHaveBeenCalled();
		expect(update).toHaveBeenCalledOnce();
	});

	it('shows a refusal that ends late above the list when its own drawer was opened again', async () => {
		const { rerender, container } = page(listed('blog'));
		await edit();
		const late = await send(document.querySelector('form[action="?/publicRule"]') as HTMLFormElement);
		screen.getByRole('button', { name: 'Cancel' }).click();
		await tick();
		await edit();
		await late({ result: { type: 'failure' }, update: () => rerender({ form: { action: 'publicRule', id: 'blog', fields: { 'field-0': 'Choose a field.' } } as never }) });
		expect(screen.getByRole('dialog').textContent).not.toContain('attention');
		expect(container.textContent).toContain('Complete each condition, then save again.');
	});

	it('reports no failure while a corrected save that outlived its drawer is applied', async () => {
		const { rerender, container } = page(listed('blog'));
		await edit();
		const form = document.querySelector('form[action="?/publicRule"]') as HTMLFormElement;
		const refused = await send(form);
		await refused({ result: { type: 'failure' }, update: () => rerender({ form: { action: 'publicRule', id: 'blog', error: 'Could not save the rule. Try again.' } as never }) });
		const corrected = await send(form);
		screen.getByRole('button', { name: 'Cancel' }).click();
		await tick();
		let shown: string | null = null;
		await corrected({
			result: { type: 'success' },
			update: async () => {
				await tick();
				shown = container.textContent;
			},
		});
		expect(shown).not.toContain('Could not save the rule');
	});

	it('says that a search may match the tags, not that it does', async () => {
		page(listed('blog', limited([], {})));
		await edit();
		expect(screen.getByRole('dialog').textContent).toContain('Results also show the tags, and a search may match them.');
	});

	it('does not repeat above the list a refusal its drawer already showed', async () => {
		const { rerender, container } = page(listed('blog'));
		await edit();
		const refused = await send(document.querySelector('form[action="?/publicRule"]') as HTMLFormElement);
		await refused({ result: { type: 'failure' }, update: () => rerender({ form: { action: 'publicRule', id: 'blog', fields: { 'field-0': 'Choose a field.' } } as never }) });
		expect(screen.getByRole('dialog').textContent).toContain('1 field needs attention.');
		screen.getByRole('button', { name: 'Cancel' }).click();
		await tick();
		expect(container.textContent).not.toContain('Complete each condition');
	});

	it('says a rule cannot be shown rather than reading another object for it', () => {
		const odd = { name: 'constructor', fields: [text('title')] };
		const { container } = page(ok({ schemas: ['constructor'], rules: {}, permissionsAvailable: true }), null, { schemas: ok([odd]) });
		expect(container.textContent).toContain('This rule cannot be shown here.');
	});

	it('returns the focus to the button that opened a saved rule', async () => {
		page(listed('blog'));
		const button = screen.getByRole('button', { name: 'Edit the public search rule of blog' });
		button.focus();
		await edit();
		const saved = await send(document.querySelector('form[action="?/publicRule"]') as HTMLFormElement);
		// The drawer hands the focus back as it closes, and applying a success
		// then moves it to the body.
		const update = async () => {
			await vi.waitFor(() => expect(document.activeElement).toBe(button));
			button.blur();
		};
		await saved({ result: { type: 'success' }, update });
		expect(document.activeElement).toBe(button);
	});

	it('keeps stored names the content type no longer has on offer, so they can be removed', async () => {
		page(listed('blog', limited(['old_text'], { old_state: ['approved'] })));
		await edit();
		expect(posted()).toMatchObject({ fields: ['old_text'], conditions: [{ field: 'old_state', values: ['approved'] }] });
		const names = async (label: RegExp) => {
			screen.getByRole('combobox', { name: label }).click();
			await tick();
			return screen.getAllByRole('option').map((o) => o.textContent?.trim());
		};
		expect(await names(/^Fields/)).toContain('old_text');
		screen.getByRole('combobox', { name: /^Fields/ }).click();
		await tick();
		expect(await names(/^Field(?!s)/)).toContain('old_state');
	});

	it('keeps a stored visitors rule selectable where the engine no longer has one', async () => {
		page(listed('blog', { ...limited([], {}), source: 'permissions' }, { permissionsAvailable: false }));
		await edit();
		const radio = screen.getByRole('radio', { name: /What visitors can read/ }) as HTMLInputElement;
		expect([radio.checked, radio.disabled]).toEqual([true, false]);
	});

	it('opens a content type whose option field is named constructor', async () => {
		const odd = { name: 'odd', fields: [text('constructor', { options: ['a'] })] };
		page(listed('odd', limited([], { constructor: ['a'] })), null, { schemas: ok([odd]) });
		await open('odd');
		expect(posted().conditions).toEqual([{ field: 'constructor', values: ['a'] }]);
		cleanup();
		page(listed('odd', limited([], {})), null, { schemas: ok([odd]) });
		await open('odd');
		screen.getByRole('button', { name: 'Add condition' }).click();
		await tick();
		screen.getByRole('combobox', { name: /^Field(?!s)/ }).click();
		await tick();
		screen.getByRole('option', { name: 'constructor' }).click();
		await tick();
		expect(screen.getByRole('combobox', { name: /^Values/ })).toBeTruthy();
	});

	it('keeps unsaved choices of public types when a rule is saved', async () => {
		const choices = () => [...document.querySelectorAll<HTMLInputElement>('input[name="schemas"]')].map((i) => i.value);
		const { rerender } = page(listed('blog'), null, { schemas: ok([BLOG, NEWS]) });
		screen.getByRole('combobox', { name: /Searchable by anyone/ }).click();
		await tick();
		screen.getByRole('option', { name: 'news' }).click();
		await tick();
		expect(choices()).toEqual(['blog', 'news']);
		await rerender({ data: data({ publicSearch: listed('blog', limited([], {})), schemas: ok([BLOG, NEWS]) }) as never });
		expect(choices()).toEqual(['blog', 'news']);
		await rerender({ data: data({ publicSearch: listed('news'), schemas: ok([BLOG, NEWS]) }) as never });
		expect(choices()).toEqual(['news']);
	});

	it('shows a deleted public type in the picker, so it can be removed', () => {
		page(listed('gone'));
		expect(screen.getByRole('button', { name: /gone/ })).toBeTruthy();
	});
});

describe('heading outline', () => {
	it('steps its headings down one level at a time', () => {
		const { container } = render(SettingsPage, { props: { data: data({ canReindex: true }) as never, form: null } });
		expect(outlineSkips(container)).toEqual([]);
	});
});

describe('Search settings rebuild', () => {
	it('shows Rebuild index pending while the index is rebuilt', async () => {
		render(SettingsPage, { props: { data: data({ canReindex: true }), form: null } as never });
		const form = document.querySelector('form[action="?/reindex"]') as HTMLFormElement;
		const button = screen.getByRole('button', { name: 'Rebuild index' });
		const after = await send(form);
		expect(button.getAttribute('aria-busy')).toBe('true');
		await after({ result: { type: 'success' }, update: async () => {} });
		await tick();
		expect(button.getAttribute('aria-busy')).toBeNull();
	});
});
