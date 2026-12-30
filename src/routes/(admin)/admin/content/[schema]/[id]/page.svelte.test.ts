// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageData } from './$types';
import { watchTransitions } from '#lib/transitions.test-support.ts';
import { OUTAGE } from '#lib/outage.ts';

const state = vi.hoisted(() => ({ page: { url: new URL('http://localhost/admin/content/article/e1') } }));
vi.mock('$app/state', () => state);
type Leave = (n: { cancel: () => void; to: { url: URL } | null; willUnload: boolean }) => void;
const nav = vi.hoisted(() => ({ guards: [] as unknown[], goto: vi.fn(async () => {}) }));
vi.mock('$app/navigation', () => ({
	beforeNavigate: (fn: unknown) => nav.guards.push(fn),
	goto: nav.goto,
	refreshAll: vi.fn(async () => {}),
	invalidate: vi.fn(async () => {}),
}));
const forms = vi.hoisted(() => ({ submits: new Map<HTMLFormElement, unknown>(), confirm: vi.fn(async () => false) }));
vi.mock('$app/forms', () => ({
	applyAction: vi.fn(async () => {}),
	enhance: (node: HTMLFormElement, submit?: unknown) => {
		forms.submits.set(node, submit);
		return { destroy: () => forms.submits.delete(node) };
	},
}));
vi.mock('@lyeve-labs/ui-kit', async (importOriginal) => ({
	...(await importOriginal<Record<string, unknown>>()),
	confirm: forms.confirm,
}));

// TipTap builds its editor after mount, which jsdom cannot drive, so the
// kit's Textarea stands in for it and shows the value the form hands over.
vi.mock('#lib/components/RichTextEditor.svelte', async () => ({
	default: (await import('@lyeve-labs/ui-kit')).Textarea,
}));

import EntryPage from './+page.svelte';
import { valuesDigest } from '#lib/utils/content-form.ts';

afterEach(() => {
	cleanup();
	state.page.url = new URL('http://localhost/admin/content/article/e1');
});

function data(overrides: Record<string, unknown> = {}): PageData {
	return {
		canPublish: true,
		schemaDef: {
			name: 'article',
			display_name: 'Articles',
			fields: [{ name: 'title', field_type: 'text', required: false, unique: false, indexed: false }],
		},
		item: { id: 'e1', created_at: '2026-09-19T10:00:00Z', updated_at: '2026-09-19T10:00:00Z', data: { title: 'One' } },
		relations: {},
		revisions: [],
		localization: null,
		review: null,
		...overrides,
	} as unknown as PageData;
}

const localization = {
	locales: { default_locale: 'en', enabled_locales: ['en', 'fr'], fallback_chain: [] },
	translations: [{ locale: 'fr', title: 'Un', body: { title: 'Un' }, translation_status: 'outdated' }],
	gate: null,
};

describe('content entry editor, translations', () => {
	it('shows no Translations panel when the load carried none', () => {
		render(EntryPage, { props: { data: data(), form: null } });
		expect(screen.queryByTestId('translations-panel')).toBeNull();
	});

	it('renders the panel, with its beta badge, when the plugin is entitled', () => {
		render(EntryPage, { props: { data: data({ localization }), form: null } });
		expect(screen.getByTestId('translations-panel')).toBeTruthy();
		expect(screen.getByText('Beta')).toBeTruthy();
		expect(screen.getByRole('tab', { name: 'fr, outdated' })).toBeTruthy();
	});

	it('shows a translation refusal in the panel and not on the entry form', () => {
		render(EntryPage, {
			props: {
				data: data({ localization }),
				form: { error: 'Failed to save the translation.', translationLocale: 'fr' } as never,
			},
		});
		const panel = screen.getByTestId('translations-panel');
		expect(panel.textContent).toContain('Failed to save the translation.');
		expect(screen.getAllByText('Failed to save the translation.')).toHaveLength(1);
	});
});

describe('content entry editor, a copy under another slug', () => {
	const item = { ...data().item, data: { title: 'One', slug: 'about' } };

	it.each([
		['who may change the entry', undefined],
		['who may only read it', { hidden: [], actions: ['read'] }],
	])('names both slugs to a reader %s', (_who, access) => {
		render(EntryPage, { props: { data: data({ item: { ...item, copySlug: 'about-3f9a' }, access }), form: null } });
		expect(screen.getByTestId('slug-differs').textContent?.replace(/\s+/g, ' ').trim()).toBe(
			'The slug of this entry is about in the Content API and about-3f9a in the Admin API.',
		);
	});

	it('says nothing when both hold one slug', () => {
		render(EntryPage, { props: { data: data({ item: { ...item, copySlug: '' } }), form: null } });
		expect(screen.queryByTestId('slug-differs')).toBeNull();
	});
});

const review = {
	assignment: {
		id: 'a1',
		entry_id: 'e1',
		definition_id: 'd1',
		current_stage_id: 's1',
		assignee_id: 'u1',
		assigned_by: 'u2',
		assigned_at: '2026-09-19T10:00:00Z',
		status: 'pending_review',
		due_at: '2099-01-01T00:00:00Z',
		overdue_at: null,
		overdue: false,
		created_at: '',
		updated_at: '',
	},
	stages: [{ stage_id: 's1', stage_name: 'Copy edit', sla_duration_seconds: 3600, entry_time: '', exit_time: null, exceeded: false, over_seconds: 0 }],
	definitions: [],
	userId: 'u1',
	unavailable: false,
	forbidden: false,
};

describe('content entry editor, review bar', () => {
	it('shows no review bar when the plugin is not in the build', () => {
		render(EntryPage, { props: { data: data(), form: null } });
		expect(screen.queryByTestId('review-bar')).toBeNull();
	});

	it('renders the bar with the stage and the actions when the plugin is present', () => {
		render(EntryPage, { props: { data: data({ review }), form: null } });
		expect(screen.getByTestId('review-bar')).toBeTruthy();
		expect(screen.getByTestId('review-stage').textContent).toContain('Copy edit');
		expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
	});

	it('keeps a review refusal in the bar and off the entry form', () => {
		render(EntryPage, {
			props: {
				data: data({ review }),
				form: { error: 'permission denied: activate on review:editorial', review: true, reviewStatus: 403 } as never,
			},
		});
		expect(screen.getByTestId('review-bar').textContent).toContain('permission denied: activate on review:editorial');
		expect(screen.getAllByText('permission denied: activate on review:editorial')).toHaveLength(1);
		expect(screen.getByText('Not allowed')).toBeTruthy();
	});
});

describe('content entry editor, layout', () => {
	const full = () => data({ review, releases: { open: [], holding: [], failed: false } });
	const follows = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

	it('puts the fields before the review, the API address and the release', () => {
		render(EntryPage, { props: { data: full(), form: null } });
		const field = screen.getByLabelText(/title/i);
		const side = screen.getByTestId('entry-side');
		for (const el of [screen.getByTestId('review-bar'), screen.getByLabelText('API address'), screen.getByTestId('add-to-release')]) {
			expect(follows(field, el)).toBe(true);
			expect(side.contains(el)).toBe(true);
		}
	});

	it('orders the row as the fields, then the side column', () => {
		render(EntryPage, { props: { data: full(), form: null } });
		const side = screen.getByTestId('entry-side');
		const row = side.parentElement as HTMLElement;
		const [main, last] = [row.firstElementChild as HTMLElement, row.lastElementChild];
		expect(last).toBe(side);
		expect(main.contains(screen.getByLabelText(/title/i))).toBe(true);
		for (const save of screen.getAllByRole('button', { name: 'Save' })) {
			expect(main.contains(save)).toBe(true);
			expect(side.contains(save)).toBe(false);
		}
	});

	// From 1024 to 1279 the shell's sidebar leaves 752px, and a 340px column
	// beside the fields left their inputs about as narrow as on a phone.
	it('sets the side column beside the fields from xl and under them below it', () => {
		render(EntryPage, { props: { data: full(), form: null } });
		const side = screen.getByTestId('entry-side');
		const row = side.parentElement as HTMLElement;
		expect(row.classList).toContain('flex-col');
		expect(row.classList).toContain('xl:flex-row');
		expect(row.className).not.toMatch(/(^|\s)lg:/);
		expect(side.classList).toContain('xl:w-80');
		expect(side.className).not.toMatch(/(^|\s)(lg:)?w-80/);
	});

	// Save is drawn above the fields below xl and under them from xl, and Tab
	// reaches it where it is drawn, so the form holds one before the fields
	// and one after them. Which one a width draws, and that a focused field
	// clears it, is measured in a browser.
	it('holds a Save before the fields and one after them, inside the form', () => {
		render(EntryPage, { props: { data: full(), form: null } });
		const title = screen.getByLabelText(/title/i);
		const form = title.closest('form') as HTMLFormElement;
		const saves = screen.getAllByRole('button', { name: 'Save' });
		expect(saves).toHaveLength(2);
		for (const save of saves) expect(form.contains(save)).toBe(true);
		expect(follows(saves[0], title)).toBe(true);
		expect(follows(title, saves[1])).toBe(true);
	});
});

const revision = (num: number) => ({
	id: `r${num}`,
	revision_num: num,
	created_at: '2026-10-01T10:00:00Z',
	created_by: 'u1',
	data: { title: 'One' },
});

describe('content entry editor, revision history', () => {
	it('ends the history with the older revisions the plugin left out, and offers the next one', async () => {
		render(EntryPage, {
			props: {
				data: data({ revisions: [revision(9), revision(8)], revisionWindow: { hiddenOlder: 7, windowDays: 30 } }),
				form: null,
			},
		});
		await fireEvent.click(screen.getByRole('button', { name: /history/i }));
		const older = screen.getByTestId('older-hidden');
		expect(older.textContent).toContain('7 older revisions');
		expect(older.textContent).toContain('the last 30 days');
		const open = older.querySelector('input[name="rev_num"]') as HTMLInputElement;
		expect(open.value).toBe('7');
		expect(open.max).toBe('7');
	});

	it('shows no such row when the install reads every revision', async () => {
		render(EntryPage, {
			props: { data: data({ revisions: [revision(2)], revisionWindow: { hiddenOlder: 0, windowDays: null } }), form: null },
		});
		await fireEvent.click(screen.getByRole('button', { name: /history/i }));
		expect(screen.queryByTestId('older-hidden')).toBeNull();
	});

	it('renders a refused open in the history panel with the license notice, and not on the entry form', () => {
		render(EntryPage, {
			props: {
				data: data({ revisions: [revision(9)], revisionWindow: { hiddenOlder: 3, windowDays: 30 } }),
				form: {
					error: 'refused',
					revision: true,
					refused: { kind: 'feature', feature: 'example-feature', plugin: 'content', upgradeUrl: '' },
				} as never,
			},
		});
		const panel = screen.getByTestId('revision-history');
		expect(panel.querySelector('[data-testid="refusal-notice"]')).not.toBeNull();
		expect(screen.getAllByTestId('refusal-notice')).toHaveLength(1);
	});

	it('stacks the history under the entry below xl, so a narrow window keeps the form its width', () => {
		render(EntryPage, {
			props: { data: data({ revisions: [revision(2)], revisionWindow: { hiddenOlder: 0, windowDays: null } }), form: { openedRevision: revision(1) } as never },
		});
		const aside = screen.getByTestId('revision-history');
		const side = aside.parentElement as HTMLElement;
		expect(side.dataset.testid).toBe('entry-side');
		expect((side.parentElement as HTMLElement).classList).toContain('flex-col');
		expect(side.classList).toContain('xl:w-80');
		expect(side.classList).not.toContain('w-80');
	});

	type After = (o: { result: { type: string }; update: () => Promise<void> }) => Promise<void>;
	type Submit = (o: { cancel: () => void; formData: FormData; formElement: HTMLFormElement }) => Promise<After | undefined>;
	const restoreForm = () => screen.getByTestId('opened-revision').querySelector('form') as HTMLFormElement;
	const opened = () => ({ data: data({ revisions: [revision(9)], revisionWindow: { hiddenOlder: 0, windowDays: null } }), form: { openedRevision: revision(4) } as never });

	it('restores without asking when nothing is unsaved, and shows Restore pending while it runs', async () => {
		forms.confirm.mockClear();
		render(EntryPage, { props: opened() });
		const form = restoreForm();
		const after = (await (forms.submits.get(form) as Submit)({ cancel: vi.fn(), formData: new FormData(form), formElement: form })) as After;
		await tick();
		expect(forms.confirm).not.toHaveBeenCalled();
		const button = form.querySelector('button') as HTMLButtonElement;
		expect(button.getAttribute('aria-busy')).toBe('true');
		await after({ result: { type: 'success' }, update: async () => {} });
		await tick();
		expect(button.getAttribute('aria-busy')).toBeNull();
	});

	it('asks before a restore throws away unsaved edits', async () => {
		forms.confirm.mockClear();
		forms.confirm.mockResolvedValue(false);
		render(EntryPage, { props: opened() });
		await fireEvent.input(document.querySelector('input[name="title"]') as HTMLInputElement, { target: { value: 'Changed' } });
		const form = restoreForm();
		const cancel = vi.fn();
		await (forms.submits.get(form) as Submit)({ cancel, formData: new FormData(form), formElement: form });
		expect(forms.confirm).toHaveBeenCalledWith('Restore revision 4?', 'Your unsaved changes to this entry are lost.', expect.objectContaining({ confirmLabel: 'Restore' }));
		expect(cancel).toHaveBeenCalled();
	});

	it('reports a restore that landed', async () => {
		render(EntryPage, { props: { data: data(), form: { restored: 4 } as never } });
		// The kit fills an outcome's live region a tick after it mounts, so it is read out.
		expect(await screen.findByText('Revision 4 restored.')).toBeTruthy();
	});

	it('shows a revision the plugin opened, with a way to restore it', () => {
		render(EntryPage, {
			props: {
				data: data({ revisions: [revision(9)], revisionWindow: { hiddenOlder: 0, windowDays: null } }),
				form: { openedRevision: revision(4) } as never,
			},
		});
		const opened = screen.getByTestId('opened-revision');
		expect(opened.textContent).toContain('Revision 4');
		expect((opened.querySelector('input[name="rev_num"]') as HTMLInputElement).value).toBe('4');
		// The button text is text-sm, so its icon takes the text-sm rung.
		expect(opened.querySelector('button svg')?.getAttribute('width')).toBe('14');
	});
});

describe('content entry editor, a schema refusal', () => {
	it('shows the message the plugin gave beside the field it refused', () => {
		const { container } = render(EntryPage, {
			props: {
				data: data(),
				form: { error: 'The entry was not saved. Check the highlighted fields.', fieldErrors: { title: 'must be at least 3 characters' } } as never,
			},
		});
		expect(container.querySelector('[data-field-name="title"]')?.textContent).toContain('must be at least 3 characters');
	});
});

describe('content entry editor, revision count', () => {
	it('labels the history with the total and offers the next older revision past the listed ones', async () => {
		const revisions = [
			{ id: 'r600', revision_num: 600, created_at: '2026-09-19T10:00:00Z', data: { title: 'One' } },
			{ id: 'r599', revision_num: 599, created_at: '2026-09-18T10:00:00Z', data: { title: 'One' } },
		];
		render(EntryPage, { props: { data: data({ revisions, revisionTotal: 600 }), form: null } });
		const toggle = screen.getByRole('button', { name: /History \(600\)/ });
		await fireEvent.click(toggle);
		expect(screen.getByText(/Showing the newest 2 of 600 revisions/)).toBeTruthy();
		const open = screen.getByLabelText('Revision number') as HTMLInputElement;
		expect(open.name).toBe('rev_num');
		expect(open.closest('form')?.getAttribute('action')).toBe('?/openRevision');
		expect([open.value, open.min, open.max]).toEqual(['598', '1', '598']);
	});

	it('takes any older revision by number, and keeps the opener after one is open', async () => {
		const revisions = [
			{ id: 'r600', revision_num: 600, created_at: '2026-09-19T10:00:00Z', data: { title: 'One' } },
			{ id: 'r599', revision_num: 599, created_at: '2026-09-18T10:00:00Z', data: { title: 'One' } },
		];
		render(EntryPage, {
			props: { data: data({ revisions, revisionTotal: 600 }), form: { openedRevision: revision(42) } as never },
		});
		expect(screen.getByTestId('opened-revision').textContent).toContain('Revision 42');
		const open = screen.getByLabelText('Revision number') as HTMLInputElement;
		await fireEvent.input(open, { target: { value: '1' } });
		expect(open.value).toBe('1');
		expect(open.checkValidity()).toBe(true);
		const sent = new FormData(open.closest('form') as HTMLFormElement);
		expect(sent.get('rev_num')).toBe('1');
	});
});

describe('content entry editor, history off', () => {
	it('says history is off for the type and points an administrator at the settings', () => {
		render(EntryPage, { props: { data: data({ historyEnabled: false, canManageHistory: true }), form: null } });
		const off = screen.getByTestId('history-off');
		expect(off.textContent).toContain('History is off for this type.');
		expect(screen.getByRole('link', { name: 'Turn it on in settings' }).getAttribute('href')).toBe(
			'/admin/settings/content-history',
		);
		expect(screen.queryByRole('button', { name: /history/i })).toBeNull();
	});

	it('offers no settings link to a role that cannot change them', () => {
		render(EntryPage, { props: { data: data({ historyEnabled: false, canManageHistory: false }), form: null } });
		expect(screen.getByTestId('history-off').textContent).toContain('History is off for this type.');
		expect(screen.queryByRole('link', { name: 'Turn it on in settings' })).toBeNull();
	});

	it('keeps the stored versions when history was turned off after they were written', () => {
		render(EntryPage, {
			props: { data: data({ historyEnabled: false, canManageHistory: true, revisions: [revision(2)], revisionTotal: 1 }), form: null },
		});
		expect(screen.queryByTestId('history-off')).toBeNull();
		expect(screen.getByRole('button', { name: /history \(1\)/i })).toBeTruthy();
	});

	it('reads an engine that does not say as one that keeps history, as before', () => {
		render(EntryPage, { props: { data: data({ historyEnabled: null, canManageHistory: true }), form: null } });
		expect(screen.queryByTestId('history-off')).toBeNull();
	});

	it('does not call history off when the list could not be read', () => {
		render(EntryPage, {
			props: { data: data({ historyEnabled: null, revisionsFailed: true, canManageHistory: true }), form: null },
		});
		expect(screen.queryByTestId('history-off')).toBeNull();
		expect(screen.getByText('Could not load the revision history. Reload the page to try again.')).toBeTruthy();
	});
});

describe('content entry editor, many_to_many links', () => {
	const fields = [
		{ name: 'tags', field_type: 'relation', relation_type: 'many_to_many', relation_to: 'tag' },
		{ name: 'topics', field_type: 'relation', relation_type: 'many_to_many', relation_to: 'topic' },
	];
	const relations = {
		tag: { items: [{ id: 't1', title: 'Alpha' }, { id: 't2', title: 'Beta' }], total: 2, failed: false },
		topic: { items: [{ id: 'p1', title: 'Gamma' }], total: 1, failed: false },
	};

	function linkedData(linksFailed: string[]) {
		return data({
			schemaDef: { name: 'article', display_name: 'Articles', fields },
			item: { id: 'e1', created_at: '', updated_at: '', data: { tags: ['t1'] } },
			relations,
			linksFailed,
		});
	}

	it('posts no link nobody changed, and says which links could not be read', () => {
		const { container } = render(EntryPage, { props: { data: linkedData(['topics']), form: null } });

		const posted = container.querySelector('input[name="m2m_relations"]') as HTMLInputElement;
		expect(JSON.parse(posted.value)).toEqual({});
		expect(
			screen.getByText('Could not load the linked entries. Reload the page to try again. Saving leaves the links as they are.'),
		).toBeTruthy();
	});

	it('posts the link the reader removed, and nothing for a field left alone', async () => {
		const { container } = render(EntryPage, { props: { data: linkedData([]), form: null } });
		await fireEvent.click(screen.getByRole('button', { name: /Remove Alpha/ }));

		const posted = container.querySelector('input[name="m2m_relations"]') as HTMLInputElement;
		expect(JSON.parse(posted.value)).toEqual({ tags: { add: [], remove: ['t1'] } });
		expect(screen.queryByText(/Could not load the linked entries/)).toBeNull();
	});
});

describe('content entry editor under the reader\'s access rules', () => {
	const article = {
		name: 'article',
		display_name: 'Articles',
		with_draft_publish: true,
		fields: [
			{ name: 'title', field_type: 'text' },
			{ name: 'summary', field_type: 'text' },
		],
	};
	const revisions = [{ id: 'r1', revision_num: 1, created_at: '2026-09-19T10:00:00Z', created_by: 'u1', data: { title: 'One' } }];

	it('shows the entry read-only, with no write, when the rules do not allow an update', async () => {
		const { container } = render(EntryPage, {
			props: {
				data: data({
					schemaDef: article,
					access: { hidden: [], actions: ['read'] },
					item: { ...data().item, data: { title: 'One', summary: 'Short', _status: 'draft' } },
					revisions,
					releases: { open: [], holding: [], failed: false },
				}),
				form: null,
			},
		});

		expect(screen.getByText('Your role can view entries of Articles but cannot change them.')).toBeTruthy();
		expect(screen.getByTestId('entry-read-only').textContent).toContain('Short');
		expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
		expect(screen.queryByRole('button', { name: /publish/i })).toBeNull();
		expect(container.querySelector('form[action="?/save"]')).toBeNull();
		expect(container.querySelector('input[id="field-summary"]')).toBeNull();

		await fireEvent.click(screen.getByRole('button', { name: /History/ }));
		await fireEvent.click(screen.getByRole('button', { name: /summary|title/ }));
		expect(screen.queryByRole('button', { name: /Restore/ })).toBeNull();
	});

	it('shows the translations without their writes when the rules do not allow an update', () => {
		const { container } = render(EntryPage, {
			props: { data: data({ localization, access: { hidden: [], actions: ['read'] } }), form: null },
		});

		expect(screen.getByTestId('translations-panel')).toBeTruthy();
		expect(container.querySelector('form[action="?/saveTranslation"]')).toBeNull();
		expect(container.querySelector('form[action="?/markTranslated"]')).toBeNull();
	});

	it('keeps the form, Save and Publish when the rules allow an update', () => {
		render(EntryPage, {
			props: {
				data: data({
					schemaDef: article,
					access: { hidden: [], actions: ['read', 'update'] },
					item: { ...data().item, data: { title: 'One', _status: 'draft' } },
				}),
				form: null,
			},
		});

		expect(screen.queryByText('Your role can view entries of Articles but cannot change them.')).toBeNull();
		expect(screen.getAllByRole('button', { name: 'Save' }).length).toBeGreaterThan(0);
		expect(screen.getByRole('button', { name: /Publish/ })).toBeTruthy();
	});

	it('offers an editor no Publish on a draft, and says who can publish', () => {
		render(EntryPage, {
			props: {
				data: data({
					schemaDef: article,
					access: { hidden: [], actions: ['read', 'update'] },
					item: { ...data().item, data: { title: 'One', _status: 'draft' } },
					canPublish: false,
				}),
				form: null,
			},
		});

		expect(screen.getAllByRole('button', { name: 'Save' }).length).toBeGreaterThan(0);
		expect(screen.queryByRole('button', { name: /Publish/ })).toBeNull();
		expect(screen.getByText('Only an admin or a super admin can publish entries.')).toBeTruthy();
	});

	it('still offers an editor Unpublish on a published entry', () => {
		render(EntryPage, {
			props: {
				data: data({
					schemaDef: article,
					access: { hidden: [], actions: ['read', 'update'] },
					item: { ...data().item, data: { title: 'One', _status: 'published' } },
					canPublish: false,
				}),
				form: null,
			},
		});

		expect(screen.getByRole('button', { name: /Unpublish/ })).toBeTruthy();
		expect(screen.queryByText('Only an admin or a super admin can publish entries.')).toBeNull();
	});

	it('refuses a second Publish while the first post is in flight', async () => {
		type After = (o: { result: { type: string }; update: () => Promise<void> }) => Promise<void>;
		type Submit = (o: { cancel: () => void; formData: FormData; formElement: HTMLFormElement }) => Promise<After | undefined>;
		render(EntryPage, {
			props: {
				data: data({
					schemaDef: article,
					access: { hidden: [], actions: ['read', 'update'] },
					item: { ...data().item, data: { title: 'One', _status: 'draft' } },
				}),
				form: null,
			},
		});
		const button = screen.getByRole('button', { name: /Publish/ });
		const form = button.closest('form') as HTMLFormElement;
		const after = (await (forms.submits.get(form) as Submit)({ cancel: vi.fn(), formData: new FormData(form), formElement: form })) as After;
		await tick();
		expect(button.getAttribute('aria-disabled')).toBe('true');
		// The kit's guard cancels the click of a loading button, which is what
		// stops the form from submitting a second time.
		expect(await fireEvent.click(button)).toBe(false);
		await after({ result: { type: 'success' }, update: async () => {} });
		await tick();
		expect(button.getAttribute('aria-disabled')).toBeNull();
	});

	it('posts every write that returns here with the list the entry was opened from', async () => {
		state.page.url = new URL('http://localhost/admin/content/article/e1?q=launch&status=draft&offset=50');
		const { container } = render(EntryPage, {
			props: {
				data: data({
					schemaDef: article,
					access: { hidden: [], actions: ['read', 'update'] },
					item: { ...data().item, data: { title: 'One', summary: 'Short', _status: 'draft' } },
					revisions,
					releases: { open: [], holding: [], failed: false },
				}),
				form: null,
			},
		});

		const kept = '?q=launch&status=draft&offset=50';
		expect(screen.getByRole('link', { name: 'Articles' }).getAttribute('href')).toBe(`/admin/content/article${kept}`);
		expect(container.querySelector(`form[action="${kept}&/save"]`)).toBeTruthy();
		expect(container.querySelector(`form[action="${kept}&/publish"]`)).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: /History/ }));
		await fireEvent.click(screen.getByRole('button', { name: /summary|title/ }));
		expect(container.querySelector(`form[action="${kept}&/restore"]`)).toBeTruthy();
	});

	it('draws no input for a field the rules hide', () => {
		const shown = { ...article, fields: [article.fields[0]] };
		const { container } = render(EntryPage, {
			props: {
				data: data({ schemaDef: shown, access: { hidden: ['summary'], actions: ['read', 'update'] } }),
				form: null,
			},
		});

		expect(screen.queryByText('Summary')).toBeNull();
		expect(container.querySelector('#field-summary')).toBeNull();
		const posted = JSON.parse((container.querySelector('input[name="data"]') as HTMLInputElement).value);
		expect(posted).not.toHaveProperty('summary');
	});

	/** What the read-only view shows for a field, by the label above it. */
	function shown(label: string): string {
		const term = within(screen.getByTestId('entry-read-only')).getByText(label, { selector: 'dt' });
		return (term.nextElementSibling?.textContent ?? '').trim();
	}

	it('names the related entry of a belongs_to stored under its key column', () => {
		render(EntryPage, {
			props: {
				data: data({
					schemaDef: {
						name: 'post',
						display_name: 'Posts',
						fields: [
							{ name: 'title', field_type: 'text' },
							{ name: 'author', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'author' },
						],
					},
					access: { hidden: [], actions: ['read'] },
					item: { ...data().item, data: { title: 'Go', author_id: 'a1', _status: 'published' } },
					relations: {
						author: {
							items: [{ id: 'a1', schema_name: 'author', created_at: '', updated_at: '', data: { title: 'Ann' } }],
							total: 1,
							failed: false,
						},
					},
				}),
				form: null,
			},
		});

		expect(shown('Author')).toBe('Ann');
	});

	it('counts the entries that point back at a has_one or has_many, as the list does', () => {
		const back = { id: 'p1', label: 'Go', href: '/admin/content/post/p1' };
		render(EntryPage, {
			props: {
				data: data({
					schemaDef: {
						name: 'author',
						display_name: 'Authors',
						fields: [
							{ name: 'name', field_type: 'text' },
							{ name: 'posts', field_type: 'relation', relation_type: 'has_many', relation_to: 'post' },
							{ name: 'latest', field_type: 'relation', relation_type: 'has_one', relation_to: 'post' },
							{ name: 'tags', field_type: 'relation', relation_type: 'many_to_many', relation_to: 'tag' },
						],
					},
					access: { hidden: [], actions: ['read'] },
					item: { ...data().item, data: { name: 'Ann', tags: ['t1'], _status: 'published' } },
					// The panel reads a first page, and the count is the listing's.
					inverse: {
						posts: { state: 'read', items: [back], total: 25, listHref: '/admin/content/post?filters' },
						latest: { state: 'read', items: [back], total: 1, listHref: null },
					},
				}),
				form: null,
			},
		});

		expect(shown('Posts')).toBe('25 items');
		expect(shown('Latest')).toBe('1 item');
		expect(shown('Tags')).toBe('1 item');
	});

	it('says the linked entries could not be loaded, never "Not set", when that read failed', () => {
		render(EntryPage, {
			props: {
				data: data({
					schemaDef: {
						name: 'author',
						display_name: 'Authors',
						fields: [
							{ name: 'name', field_type: 'text' },
							{ name: 'posts', field_type: 'relation', relation_type: 'has_many', relation_to: 'post' },
							{ name: 'latest', field_type: 'relation', relation_type: 'has_one', relation_to: 'post' },
						],
					},
					access: { hidden: [], actions: ['read'] },
					item: { ...data().item, data: { name: 'Ann', _status: 'published' } },
					inverse: { posts: { state: 'failed' }, latest: { state: 'unresolved' } },
				}),
				form: null,
			},
		});

		expect(shown('Posts')).toBe('Could not load the linked entries. Reload the page to try again.');
		expect(shown('Latest')).toBe(
			'This relation is incomplete, so its linked entries cannot be shown. Ask an administrator to fix it in the schema builder.',
		);
	});

	it('names the role, and no reload, when the role may not read the linked type', () => {
		render(EntryPage, {
			props: {
				data: data({
					schemaDef: {
						name: 'author',
						display_name: 'Authors',
						fields: [{ name: 'posts', field_type: 'relation', relation_type: 'has_many', relation_to: 'post' }],
					},
					access: { hidden: [], actions: ['read'] },
					item: { ...data().item, data: { _status: 'published' } },
					inverse: { posts: { state: 'forbidden', type: 'Posts' } },
				}),
				form: null,
			},
		});

		expect(shown('Posts')).toBe('Your role cannot view entries of Posts.');
	});
});

describe('content entry editor, history travel', () => {
	const two = () => ({ data: data({ revisions: [revision(2), revision(1)], revisionWindow: { hiddenOlder: 0, windowDays: null } }), form: null });

	it('keeps the history shut and out of reach until it is opened, then shows it at its size', async () => {
		render(EntryPage, { props: two() });
		const toggle = screen.getByRole('button', { name: /history/i });
		const aside = screen.getByTestId('revision-history');
		expect(toggle.getAttribute('aria-expanded')).toBe('false');
		expect(toggle.getAttribute('aria-controls')).toBe(aside.id);
		expect(aside.inert).toBe(true);
		expect(aside.classList).toContain('hidden');
		await fireEvent.click(toggle);
		expect(toggle.getAttribute('aria-expanded')).toBe('true');
		expect(aside.inert).toBe(false);
		expect(aside.classList).not.toContain('hidden');
	});

	// A width or rows that travel beside the form lay out the whole form again
	// on every frame, so the history takes its size at once and its card enters
	// with transform and opacity.
	it('never animates the size of the history, and lets its card enter', () => {
		render(EntryPage, { props: two() });
		const aside = screen.getByTestId('revision-history');
		expect(aside.className).not.toMatch(/transition|grid-rows/);
		const card = aside.firstElementChild as HTMLElement;
		for (const c of ['transition-[translate,opacity]', 'duration-base', 'ease-enter', 'starting:opacity-0']) expect(card.classList).toContain(c);
	});

	it('opens the Restore control under a revision on its row', async () => {
		render(EntryPage, { props: two() });
		await fireEvent.click(screen.getByRole('button', { name: /history/i }));
		const [pick] = within(screen.getByTestId('revision-history')).getAllByRole('button');
		const watch = watchTransitions();
		try {
			await fireEvent.click(pick);
			const restore = screen.getByRole('button', { name: /Restore/ });
			const row = watch.entered.find((el) => el.classList.contains('grid') && el.contains(restore));
			expect(row).toBeTruthy();
			await fireEvent.click(pick);
			expect(watch.left).toContain(row);
		} finally {
			watch.stop();
		}
	});

	it('opens a revision opened by number on its row', async () => {
		const { rerender } = render(EntryPage, { props: two() });
		const watch = watchTransitions();
		try {
			await rerender({ ...two(), form: { openedRevision: revision(1) } as never });
			const opened = screen.getByTestId('opened-revision');
			expect(watch.entered.some((el) => el.classList.contains('grid') && el.contains(opened))).toBe(true);
		} finally {
			watch.stop();
		}
	});
});

describe('content entry editor, a rich text field stored as a document', () => {
	const schemaDef = {
		name: 'article',
		display_name: 'Articles',
		fields: [
			{ name: 'title', field_type: 'text' },
			{ name: 'doc', field_type: 'rich_text' },
		],
	};
	const stored = {
		document: { type: 'doc', content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Pasted heading' }] }] },
		html: '<h2>Pasted heading</h2>',
	};
	const page = () =>
		render(EntryPage, {
			props: { data: data({ schemaDef, item: { ...data().item, data: { title: 'One', doc: stored } } }), form: null },
		});
	const posted = (container: HTMLElement) =>
		JSON.parse((container.querySelector('input[name="data"]') as HTMLInputElement).value);

	it('opens the field on its stored content', () => {
		const { container } = page();
		const editor = container.querySelector('#field-doc') as HTMLTextAreaElement;
		expect(editor.value).toBe('<h2>Pasted heading</h2>');
	});

	it('keeps the stored document when the field is not edited', async () => {
		const { container } = page();
		await fireEvent.input(screen.getByLabelText('Title'), { target: { value: 'Two' } });
		expect(posted(container)).toMatchObject({ title: 'Two', doc: stored });
	});

	it('saves an edit as the whole HTML, the stored content included', async () => {
		const { container } = page();
		const editor = container.querySelector('#field-doc') as HTMLTextAreaElement;
		await fireEvent.input(editor, { target: { value: `${editor.value}<p>added</p>` } });
		expect(posted(container).doc).toBe('<h2>Pasted heading</h2><p>added</p>');
	});
});

describe('content entry editor, API address', () => {
	it('offers the address that reads this entry from the content API', () => {
		render(EntryPage, { props: { data: data(), form: null } });
		const field = screen.getByLabelText('API address') as HTMLInputElement;
		expect(field.value).toBe('http://localhost/api/v1/content/article/e1');
	});
});

describe('content entry editor, edits across a sibling post', () => {
	type After = (o: { result: { type: string }; update: () => Promise<void> }) => Promise<void>;
	type Submit = (o: { cancel: () => void; formData: FormData; formElement: HTMLFormElement }) => Promise<After | undefined>;
	const draft = (updated: string, status: string, title = 'One') =>
		data({ item: { id: 'e1', created_at: '2026-09-19T10:00:00Z', updated_at: updated, data: { title, _status: status } } });
	const title = () => document.querySelector('input[name="title"]') as HTMLInputElement;

	it('keeps what the reader typed when Publish reloads the entry', async () => {
		const { rerender } = render(EntryPage, { props: { data: draft('2026-09-19T10:00:00Z', 'draft'), form: null } });
		await fireEvent.input(title(), { target: { value: 'Typed' } });
		await rerender({ data: draft('2026-09-19T10:05:00Z', 'published'), form: null });
		await tick();
		expect(title().value).toBe('Typed');
	});

	it('shows the stored values after a reload when nothing was typed', async () => {
		const { rerender } = render(EntryPage, { props: { data: draft('2026-09-19T10:00:00Z', 'draft'), form: null } });
		await rerender({ data: draft('2026-09-19T10:05:00Z', 'published', 'Two'), form: null });
		await tick();
		expect(title().value).toBe('Two');
	});

	it('replaces the edits with the revision a confirmed restore wrote', async () => {
		forms.confirm.mockResolvedValue(true);
		const opened = (updated: string, title: string) => ({
			data: data({
				item: { id: 'e1', created_at: '2026-09-19T10:00:00Z', updated_at: updated, data: { title } },
				revisions: [revision(9)],
				revisionWindow: { hiddenOlder: 0, windowDays: null },
			}),
			form: { openedRevision: revision(4) } as never,
		});
		const { rerender } = render(EntryPage, { props: opened('2026-09-19T10:00:00Z', 'One') });
		await fireEvent.input(title(), { target: { value: 'Typed' } });
		const form = screen.getByTestId('opened-revision').querySelector('form') as HTMLFormElement;
		const after = (await (forms.submits.get(form) as Submit)({ cancel: vi.fn(), formData: new FormData(form), formElement: form })) as After;
		await after({ result: { type: 'redirect' }, update: async () => rerender(opened('2026-09-19T10:05:00Z', 'Restored')) });
		await tick();
		expect(title().value).toBe('Restored');
		forms.confirm.mockResolvedValue(false);
	});
});

describe('content entry editor, a reload beside typed edits', () => {
	const two = (updated: string, title: string, summary: string, status = 'draft') =>
		data({
			schemaDef: {
				name: 'article',
				display_name: 'Articles',
				with_draft_publish: true,
				fields: [
					{ name: 'title', field_type: 'text' },
					{ name: 'summary', field_type: 'text' },
				],
			},
			item: { id: 'e1', created_at: '2026-09-19T10:00:00Z', updated_at: updated, data: { title, summary, _status: status } },
		});
	const input = (name: string) => document.querySelector(`input[name="${name}"]`) as HTMLInputElement;

	it('keeps only the fields the reader changed, and takes a field saved elsewhere', async () => {
		const { rerender } = render(EntryPage, { props: { data: two('2026-09-19T10:00:00Z', 'One', 'Mine'), form: null } });
		await fireEvent.input(input('title'), { target: { value: 'Typed' } });
		await rerender({ data: two('2026-09-19T10:05:00Z', 'One', 'Theirs', 'published'), form: null });
		await tick();
		expect(input('title').value).toBe('Typed');
		expect(input('summary').value).toBe('Theirs');
	});

	it('says beside Publish that unsaved changes are not published', async () => {
		render(EntryPage, { props: { data: two('2026-09-19T10:00:00Z', 'One', 'Mine'), form: null } });
		const note = 'Publish does not include your unsaved changes. Save them first.';
		expect(screen.queryByText(note)).toBeNull();
		await fireEvent.input(input('title'), { target: { value: 'Typed' } });
		const shown = screen.getByText(note);
		expect(screen.getByRole('button', { name: /Publish/ }).getAttribute('aria-describedby')).toBe(shown.id);
	});
});

describe('content entry editor, a content type changed while the entry is open', () => {
	const at = (fields: Record<string, unknown>[], stored: Record<string, unknown>, more: Record<string, unknown> = {}) => ({
		data: data({
			schemaDef: { name: 'article', display_name: 'Articles', fields },
			item: { id: 'e1', created_at: '2026-09-19T10:00:00Z', updated_at: '2026-09-19T10:00:00Z', data: stored },
			...more,
		}),
		form: null,
	});
	const text = (name: string) => ({ name, field_type: 'text' });
	const input = (name: string) => document.querySelector(`input[name="${name}"]`) as HTMLInputElement;
	const posted = (name: string) => JSON.parse((document.querySelector(`input[name="${name}"]`) as HTMLInputElement).value);

	it('draws a field added to the type, and keeps what the reader typed', async () => {
		const { rerender } = render(EntryPage, { props: at([text('title')], { title: 'One' }) });
		await fireEvent.input(input('title'), { target: { value: 'Typed' } });
		await rerender(at([text('title'), text('summary')], { title: 'One' }));
		expect(input('title').value).toBe('Typed');
		expect(input('summary').value).toBe('');
		await fireEvent.input(input('summary'), { target: { value: 'Short' } });
		expect(posted('data')).toMatchObject({ title: 'Typed', summary: 'Short' });
	});

	it('shows the default the engine stored in an added field', async () => {
		const { rerender } = render(EntryPage, { props: at([text('title')], { title: 'One' }) });
		await rerender(at([text('title'), text('summary')], { title: 'One', summary: 'None yet' }));
		expect(input('summary').value).toBe('None yet');
	});

	it('fills a field again when its type changed', async () => {
		const { rerender } = render(EntryPage, { props: at([text('notes')], { notes: '{"a":1}' }) });
		await rerender(at([{ name: 'notes', field_type: 'json' }], { notes: { a: 2 } }));
		expect(posted('data')).toEqual({ notes: { a: 2 } });
	});

	it('drops text typed in a field whose type changed, so it never overwrites the stored value', async () => {
		const { rerender } = render(EntryPage, { props: at([text('title'), text('live')], { title: 'One', live: 'yes' }) });
		await fireEvent.input(input('title'), { target: { value: 'Typed' } });
		await fireEvent.input(input('live'), { target: { value: 'no' } });
		await rerender(at([text('title'), { name: 'live', field_type: 'boolean' }], { title: 'One', live: false }));
		expect(posted('data')).toEqual({ title: 'Typed', live: false });
	});

	it.each([
		['its target', { relation_type: 'many_to_many', relation_to: 'topic' }],
		['its kind', { relation_type: 'has_many', relation_to: 'tag' }],
	])('drops links edited before the relation changed %s', async (_what, change) => {
		const tags = { name: 'tags', field_type: 'relation', relation_type: 'many_to_many', relation_to: 'tag' };
		const relations = { tag: { items: [{ id: 't1', title: 'Alpha' }, { id: 't2', title: 'Beta' }], total: 2, failed: false } };
		const { rerender } = render(EntryPage, { props: at([tags], { tags: ['t1', 't2'] }, { relations }) });
		await fireEvent.click(screen.getByRole('button', { name: /Remove Alpha/ }));
		await rerender(at([{ ...tags, ...change }], { tags: [] }, { relations }));
		await rerender(at([tags], { tags: ['t1', 't2'] }, { relations }));
		expect(posted('m2m_relations')).toEqual({});
		expect(screen.getByRole('button', { name: /Remove Alpha/ })).toBeTruthy();
	});

	it('takes a link added elsewhere, which leaves the update time as it was', async () => {
		const tags = [text('title'), { name: 'tags', field_type: 'relation', relation_type: 'many_to_many', relation_to: 'tag' }];
		const relations = { tag: { items: [{ id: 't1', title: 'Alpha' }, { id: 't2', title: 'Beta' }], total: 2, failed: false } };
		const { rerender } = render(EntryPage, { props: at(tags, { title: 'One', tags: ['t1'] }, { relations }) });
		await fireEvent.input(input('title'), { target: { value: 'Typed' } });
		await rerender(at(tags, { title: 'One', tags: ['t1', 't2'] }, { relations }));
		expect(posted('m2m_relations')).toEqual({});
		expect(screen.getByRole('button', { name: /Remove Beta/ })).toBeTruthy();
		expect(input('title').value).toBe('Typed');
	});

	it('keeps a removed link removed and takes one added elsewhere, when a reload brings both', async () => {
		const tags = [{ name: 'tags', field_type: 'relation', relation_type: 'many_to_many', relation_to: 'tag' }];
		const items = [{ id: 't1', title: 'Alpha' }, { id: 't2', title: 'Beta' }, { id: 't3', title: 'Delta' }];
		const relations = { tag: { items, total: 3, failed: false } };
		const { rerender } = render(EntryPage, { props: at(tags, { tags: ['t1', 't2'] }, { relations }) });
		await fireEvent.click(screen.getByRole('button', { name: /Remove Alpha/ }));
		await rerender(at(tags, { tags: ['t1', 't2', 't3'] }, { relations }));
		expect(posted('m2m_relations')).toEqual({ tags: { add: [], remove: ['t1'] } });
		expect(screen.queryByRole('button', { name: /Remove Alpha/ })).toBeNull();
		expect(screen.getByRole('button', { name: /Remove Delta/ })).toBeTruthy();
	});

	it('takes the links a later read brings, so a save never deletes them', async () => {
		const tags = [{ name: 'tags', field_type: 'relation', relation_type: 'many_to_many', relation_to: 'tag' }];
		const relations = { tag: { items: [{ id: 't1', title: 'Alpha' }], total: 1, failed: false } };
		const { rerender } = render(EntryPage, { props: at(tags, {}, { relations, linksFailed: ['tags'] }) });
		expect(posted('m2m_relations')).toEqual({});
		await rerender(at(tags, { tags: ['t1'] }, { relations, linksFailed: [] }));
		expect(posted('m2m_relations')).toEqual({});
		expect(screen.getByRole('button', { name: /Remove Alpha/ })).toBeTruthy();
	});

	it('keeps a link the reader removed while a reload could not read the links', async () => {
		const tags = [{ name: 'tags', field_type: 'relation', relation_type: 'many_to_many', relation_to: 'tag' }];
		const relations = { tag: { items: [{ id: 't1', title: 'Alpha' }], total: 1, failed: false } };
		const read = () => at(tags, { tags: ['t1'] }, { relations, linksFailed: [] });
		const { rerender } = render(EntryPage, { props: read() });
		await fireEvent.click(screen.getByRole('button', { name: /Remove Alpha/ }));
		expect(posted('m2m_relations')).toEqual({ tags: { add: [], remove: ['t1'] } });
		await rerender(at(tags, {}, { relations, linksFailed: ['tags'] }));
		await rerender(read());
		expect(posted('m2m_relations')).toEqual({ tags: { add: [], remove: ['t1'] } });
	});
});

describe('content entry editor, a restore that changed nothing', () => {
	type After = (o: { result: { type: string }; update: () => Promise<void> }) => Promise<void>;
	type Submit = (o: { cancel: () => void; formData: FormData; formElement: HTMLFormElement }) => Promise<After | undefined>;
	const title = () => document.querySelector('input[name="title"]') as HTMLInputElement;
	const at = (updated: string) => ({
		data: data({
			item: { id: 'e1', created_at: '2026-09-19T10:00:00Z', updated_at: updated, data: { title: 'One' } },
			revisions: [revision(9)],
			revisionWindow: { hiddenOlder: 0, windowDays: null },
		}),
		form: { openedRevision: revision(4) } as never,
	});

	it('keeps typed edits on the next reload when the restore left the entry as it was', async () => {
		forms.confirm.mockResolvedValue(true);
		const { rerender } = render(EntryPage, { props: at('2026-09-19T10:00:00Z') });
		await fireEvent.input(title(), { target: { value: 'Typed' } });
		const form = screen.getByTestId('opened-revision').querySelector('form') as HTMLFormElement;
		const after = (await (forms.submits.get(form) as Submit)({ cancel: vi.fn(), formData: new FormData(form), formElement: form })) as After;
		await after({ result: { type: 'redirect' }, update: async () => rerender(at('2026-09-19T10:00:00Z')) });
		await fireEvent.input(title(), { target: { value: 'Typed again' } });
		await rerender(at('2026-09-19T10:05:00Z'));
		await tick();
		expect(title().value).toBe('Typed again');
		forms.confirm.mockResolvedValue(false);
	});
});

describe('content entry editor, leaving with unsaved edits', () => {
	type After = (o: { result: { type: string }; update: () => Promise<void> }) => Promise<void>;
	type Submit = (o: { cancel: () => void; formData: FormData; formElement: HTMLFormElement }) => Promise<After | undefined>;
	const list = new URL('http://localhost/admin/content/article');
	const leave = () => {
		const cancel = vi.fn();
		for (const guard of nav.guards) (guard as Leave)({ cancel, to: { url: list }, willUnload: false });
		return cancel;
	};
	const draft = () =>
		data({
			schemaDef: { name: 'article', display_name: 'Articles', with_draft_publish: true, fields: [{ name: 'title', field_type: 'text' }] },
			item: { id: 'e1', created_at: '2026-09-19T10:00:00Z', updated_at: '2026-09-19T10:00:00Z', data: { title: 'One', _status: 'draft' } },
		});

	beforeEach(() => {
		nav.guards = [];
	});

	afterEach(() => {
		nav.goto.mockClear();
		forms.confirm.mockReset();
		forms.confirm.mockResolvedValue(false);
	});

	it('lets the reader leave an entry with nothing typed', () => {
		render(EntryPage, { props: { data: draft(), form: null } });
		expect(leave()).not.toHaveBeenCalled();
	});

	it('asks before a link leaves typed edits, and goes on once the reader discards them', async () => {
		forms.confirm.mockResolvedValue(true);
		render(EntryPage, { props: { data: draft(), form: null } });
		await fireEvent.input(document.querySelector('input[name="title"]') as HTMLInputElement, { target: { value: 'Typed' } });
		expect(leave()).toHaveBeenCalled();
		expect(forms.confirm).toHaveBeenCalledWith('Discard your unsaved changes?', 'They have not been saved. Save first to keep them.', expect.objectContaining({ confirmLabel: 'Discard' }));
		await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith(list));
	});

	/** An entry whose only field besides the title is a many_to_many one, holding one link. */
	const tagged = () =>
		data({
			schemaDef: {
				name: 'article',
				display_name: 'Articles',
				with_draft_publish: true,
				fields: [
					{ name: 'title', field_type: 'text' },
					{ name: 'tags', field_type: 'relation', relation_type: 'many_to_many', relation_to: 'tag' },
				],
			},
			item: { id: 'e1', created_at: '2026-09-19T10:00:00Z', updated_at: '2026-09-19T10:00:00Z', data: { title: 'One', tags: ['t1'], _status: 'draft' } },
			relations: { tag: { items: [{ id: 't1', title: 'Alpha' }], total: 1, failed: false } },
			revisions: [{ id: 'r4', revision_num: 4, created_at: '2026-09-19T10:00:00Z', created_by: 'u1', data: { title: 'One' } }],
			revisionWindow: { hiddenOlder: 0, windowDays: null },
		});

	it('asks before a link leaves a link the reader changed, and says beside Publish that it is not included', async () => {
		render(EntryPage, { props: { data: tagged(), form: null } });
		expect(leave()).not.toHaveBeenCalled();
		expect(document.getElementById('publish-unsaved')).toBeNull();

		await fireEvent.click(screen.getByRole('button', { name: /Remove Alpha/ }));
		expect(leave()).toHaveBeenCalled();
		const unload = new Event('beforeunload', { cancelable: true });
		window.dispatchEvent(unload);
		expect(unload.defaultPrevented).toBe(true);
		expect(document.getElementById('publish-unsaved')).toBeTruthy();
	});

	const failed = () => ({ ...tagged(), item: { ...tagged().item, data: { title: 'One', _status: 'draft' } }, linksFailed: ['tags'] }) as PageData;

	it('still asks for a changed link after a reload that could not read the links', async () => {
		const { rerender } = render(EntryPage, { props: { data: tagged(), form: null } });
		await rerender({ data: failed(), form: null });
		expect(leave()).not.toHaveBeenCalled();
		await rerender({ data: tagged(), form: null });

		await fireEvent.click(screen.getByRole('button', { name: /Remove Alpha/ }));
		await rerender({ data: failed(), form: null });
		expect(leave()).toHaveBeenCalled();
		expect(document.getElementById('publish-unsaved')).toBeTruthy();
		await rerender({ data: tagged(), form: null });
		expect(screen.queryByRole('button', { name: /Remove Alpha/ })).toBeNull();
		expect(leave()).toHaveBeenCalled();
	});

	it('stops asking once a read brings the link as the reader changed it', async () => {
		const { rerender } = render(EntryPage, { props: { data: tagged(), form: null } });
		await fireEvent.click(screen.getByRole('button', { name: /Remove Alpha/ }));
		await rerender({ data: failed(), form: null });
		const removed = tagged();
		await rerender({ data: { ...removed, item: { ...removed.item, data: { title: 'One', tags: [], _status: 'draft' } } } as PageData, form: null });
		expect(leave()).not.toHaveBeenCalled();
	});

	it('asks before a restore throws away a changed link', async () => {
		forms.confirm.mockResolvedValue(false);
		const openedRevision = { id: 'r4', revision_num: 4, created_at: '2026-09-19T10:00:00Z', created_by: 'u1', data: { title: 'One' } };
		render(EntryPage, { props: { data: tagged(), form: { openedRevision } as never } });
		await fireEvent.click(screen.getByRole('button', { name: /Remove Alpha/ }));
		const form = screen.getByTestId('opened-revision').querySelector('form') as HTMLFormElement;
		const cancel = vi.fn();
		await (forms.submits.get(form) as Submit)({ cancel, formData: new FormData(form), formElement: form });
		expect(forms.confirm).toHaveBeenCalledWith('Restore revision 4?', 'Your unsaved changes to this entry are lost.', expect.objectContaining({ confirmLabel: 'Restore' }));
		expect(cancel).toHaveBeenCalled();
	});

	it('asks the browser before a reload drops typed edits', async () => {
		render(EntryPage, { props: { data: draft(), form: null } });
		await fireEvent.input(document.querySelector('input[name="title"]') as HTMLInputElement, { target: { value: 'Typed' } });
		const unload = new Event('beforeunload', { cancelable: true });
		window.dispatchEvent(unload);
		expect(unload.defaultPrevented).toBe(true);
	});

	it('asks before typed translation text is lost, and not for a change of tab', async () => {
		const two = { ...localization, locales: { ...localization.locales, enabled_locales: ['en', 'fr', 'de'] } };
		const { rerender } = render(EntryPage, { props: { data: data({ localization: two }), form: null } });
		await fireEvent.click(screen.getByRole('tab', { name: 'de' }));
		await fireEvent.click(screen.getByRole('tab', { name: 'fr, outdated' }));
		expect(leave()).not.toHaveBeenCalled();

		const title = () => document.getElementById('translation-fr-title') as HTMLInputElement;
		await fireEvent.input(title(), { target: { value: 'Une' } });
		await fireEvent.click(screen.getByRole('tab', { name: 'de' }));
		expect(leave()).toHaveBeenCalled();
		const unload = new Event('beforeunload', { cancelable: true });
		window.dispatchEvent(unload);
		expect(unload.defaultPrevented).toBe(true);

		// The entry's own form holds no edit, so Publish has nothing to warn about.
		expect(document.getElementById('publish-unsaved')).toBeNull();

		await fireEvent.click(screen.getByRole('tab', { name: 'fr, outdated' }));
		await fireEvent.input(title(), { target: { value: 'Un' } });
		expect(leave()).not.toHaveBeenCalled();

		await fireEvent.input(title(), { target: { value: 'Une' } });
		const saved = { ...two, translations: [{ ...two.translations[0], title: 'Une', body: { title: 'Une' }, translation_status: 'draft' }] };
		await rerender({ data: data({ localization: saved }), form: null });
		expect(leave()).not.toHaveBeenCalled();
	});

	it('keeps typed translation text while a reload could not read the translations', async () => {
		const unread = { locales: { default_locale: '', enabled_locales: [], fallback_chain: [] }, translations: [], gate: { state: 'unavailable' } };
		const { rerender } = render(EntryPage, { props: { data: data({ localization }), form: null } });
		const title = () => document.getElementById('translation-fr-title') as HTMLInputElement;
		await rerender({ data: data({ localization: unread }), form: null });
		expect(leave()).not.toHaveBeenCalled();
		await rerender({ data: data({ localization }), form: null });
		await fireEvent.input(title(), { target: { value: 'Une' } });
		await rerender({ data: data({ localization: unread }), form: null });
		expect(leave()).toHaveBeenCalled();
		await rerender({ data: data({ localization }), form: null });
		expect(title().value).toBe('Une');
		expect(leave()).toHaveBeenCalled();
	});

	it('does not carry typed translation text to another entry whose translations could not be read', async () => {
		const unread = { locales: { default_locale: '', enabled_locales: [], fallback_chain: [] }, translations: [], gate: { state: 'unavailable' } };
		const { rerender } = render(EntryPage, { props: { data: data({ localization }), form: null } });
		await fireEvent.input(document.getElementById('translation-fr-title') as HTMLInputElement, { target: { value: 'Une' } });
		await rerender({ data: data({ localization: unread, item: { ...data().item, id: 'e2' } }), form: null });
		expect(leave()).not.toHaveBeenCalled();
	});

	it('holds no unsaved text when another field is marked as translated', async () => {
		const typed = (lead: boolean) => ({
			...(data().schemaDef as object),
			fields: [
				{ name: 'title', field_type: 'text', localized: true },
				{ name: 'lead', field_type: 'text', localized: lead },
			],
		});
		const { rerender } = render(EntryPage, { props: { data: data({ localization, schemaDef: typed(false) }), form: null } });
		expect(document.getElementById('translation-fr-lead')).toBeNull();
		await rerender({ data: data({ localization, schemaDef: typed(true) }), form: null });
		expect(document.getElementById('translation-fr-lead')).toBeTruthy();
		expect(leave()).not.toHaveBeenCalled();
	});

	const saveForm = () => document.querySelector('form[action="?/save"]') as HTMLFormElement;
	async function postEntry() {
		const form = saveForm();
		const cancel = vi.fn();
		await (forms.submits.get(form) as Submit)({ cancel, formData: new FormData(form), formElement: form });
		await tick();
		return cancel;
	}

	it('asks before saving the entry drops typed translation text, and saves nothing when the reader keeps it', async () => {
		render(EntryPage, { props: { data: data({ localization }), form: null } });
		await fireEvent.input(document.getElementById('translation-fr-title') as HTMLInputElement, { target: { value: 'Une' } });
		expect(await postEntry()).toHaveBeenCalled();
		expect(forms.confirm).toHaveBeenCalledWith(
			'Discard your unsaved translations?',
			'Saving the entry does not save them. Save each translation first to keep it.',
			expect.objectContaining({ confirmLabel: 'Discard and save' }),
		);
		expect(saveForm().querySelector('button')?.getAttribute('aria-busy')).toBeNull();
	});

	it('saves the entry once the reader discards the typed translation text', async () => {
		forms.confirm.mockResolvedValue(true);
		render(EntryPage, { props: { data: data({ localization }), form: null } });
		await fireEvent.input(document.getElementById('translation-fr-title') as HTMLInputElement, { target: { value: 'Une' } });
		expect(await postEntry()).not.toHaveBeenCalled();
		expect(saveForm().querySelector('button')?.getAttribute('aria-busy')).toBe('true');
	});

	it('saves the entry without a question when no translation holds typed text', async () => {
		render(EntryPage, { props: { data: data({ localization }), form: null } });
		await fireEvent.input(document.querySelector('input[name="title"]') as HTMLInputElement, { target: { value: 'Typed' } });
		expect(await postEntry()).not.toHaveBeenCalled();
		expect(forms.confirm).not.toHaveBeenCalled();
	});

	it('asks before a save leaves out a changed link the page could not read', async () => {
		const { rerender } = render(EntryPage, { props: { data: tagged(), form: null } });
		await fireEvent.click(screen.getByRole('button', { name: /Remove Alpha/ }));
		await rerender({ data: failed(), form: null });
		expect(await postEntry()).toHaveBeenCalled();
		expect(forms.confirm).toHaveBeenCalledWith(
			'Discard your changed links?',
			'Saving the entry does not save them, because the links could not be loaded.',
			expect.objectContaining({ confirmLabel: 'Discard and save' }),
		);
		forms.confirm.mockResolvedValue(true);
		expect(await postEntry()).not.toHaveBeenCalled();
	});

	it('posts no change to links the page could not read, although an earlier save tried one', async () => {
		const { rerender } = render(EntryPage, { props: { data: tagged(), form: null } });
		await fireEvent.click(screen.getByRole('button', { name: /Remove Alpha/ }));
		const form = saveForm();
		const formData = new FormData(form);
		const after = (await (forms.submits.get(form) as Submit)({ cancel: vi.fn(), formData, formElement: form })) as After;
		await after({ result: { type: 'failure', status: 400, data: { triedLinks: { tags: { add: [], remove: ['t1'] } } } } as never, update: async () => {} });
		await rerender({ data: failed(), form: null });
		const posted = () => JSON.parse((document.querySelector('input[name="m2m_relations"]') as HTMLInputElement).value);
		expect(posted()).toEqual({});
		expect(await postEntry()).toHaveBeenCalled();
		await rerender({ data: tagged(), form: null });
		expect(posted()).toEqual({ tags: { add: [], remove: ['t1'] } });
	});

	it('drops the translation text of the entry the reader left', async () => {
		const none = { ...localization, translations: [] };
		const { rerender } = render(EntryPage, { props: { data: data({ localization: none }), form: null } });
		const title = () => document.getElementById('translation-fr-title') as HTMLInputElement;
		await fireEvent.input(title(), { target: { value: 'Une' } });
		await rerender({ data: data({ localization: none, item: { ...data().item, id: 'e2' } }), form: null });
		expect(title().value).toBe('');
		expect(leave()).not.toHaveBeenCalled();
	});

	it('lets the address a Publish answers with through without asking', async () => {
		render(EntryPage, { props: { data: draft(), form: null } });
		await fireEvent.input(document.querySelector('input[name="title"]') as HTMLInputElement, { target: { value: 'Typed' } });
		const form = screen.getByRole('button', { name: /Publish/ }).closest('form') as HTMLFormElement;
		const after = (await (forms.submits.get(form) as Submit)({ cancel: vi.fn(), formData: new FormData(form), formElement: form })) as After;
		let cancel = vi.fn();
		await after({ result: { type: 'redirect' }, update: async () => void (cancel = leave()) });
		expect(cancel).not.toHaveBeenCalled();
		expect(forms.confirm).not.toHaveBeenCalled();
	});
});

describe('the revision the form was opened on', () => {
	it('travels with the save, and is left out when the read carried none', () => {
		const { container } = render(EntryPage, { props: { data: data({ item: { ...data().item, etag: '"7"' } }), form: null } });
		expect(container.querySelector<HTMLInputElement>('form[action="?/save"] input[name="etag"]')?.value).toBe('"7"');
		cleanup();
		const plain = render(EntryPage, { props: { data: data(), form: null } });
		expect(plain.container.querySelector('form[action="?/save"] input[name="etag"]')).toBeNull();
	});
});

describe('content entry editor, Save', () => {
	type Applied = (o: { result: unknown; formElement: HTMLFormElement; update: () => Promise<void> }) => Promise<void>;
	type Submit = (o: { cancel: () => void; formData: FormData; formElement: HTMLFormElement }) => Promise<Applied | undefined>;
	const form = () => document.querySelector('form[action*="/save"]') as HTMLFormElement;

	/** Presses Save the way enhance does, which posts unless the handler cancels. */
	async function press() {
		const cancel = vi.fn();
		const after = await (forms.submits.get(form()) as Submit)({ cancel, formData: new FormData(form()), formElement: form() });
		return { cancel, after };
	}

	const required = {
		name: 'article',
		display_name: 'Articles',
		fields: [{ name: 'title', field_type: 'text', required: true, unique: false, indexed: false }],
	};

	it('posts nothing and asks nothing while a field is wrong', async () => {
		forms.confirm.mockClear();
		render(EntryPage, { props: { data: data({ schemaDef: required, localization }), form: null } });
		await fireEvent.input(document.getElementById('translation-fr-title') as HTMLElement, { target: { value: 'Deux' } });
		await fireEvent.input(document.getElementById('field-title') as HTMLElement, { target: { value: '' } });

		const { cancel } = await press();
		await tick();

		expect(cancel).toHaveBeenCalledOnce();
		expect(forms.confirm).not.toHaveBeenCalled();
		expect(document.getElementById('field-title')?.getAttribute('aria-invalid')).toBe('true');
	});

	it('posts an entry with nothing wrong', async () => {
		render(EntryPage, { props: { data: data({ schemaDef: required }), form: null } });
		expect((await press()).cancel).not.toHaveBeenCalled();
	});

	it('posts the revision a save left the entry at when its links failed, until the entry is read again', async () => {
		const item = (etag: string) => ({ ...data().item, etag });
		const { rerender } = render(EntryPage, { props: { data: data({ item: item('"7"') }), form: null } });
		const tag = () => (form().elements.namedItem('etag') as HTMLInputElement).value;
		expect(tag()).toBe('"7"');

		const { after } = await press();
		await after?.({ result: { type: 'failure', status: 400, data: { error: 'Entry saved.', etag: '"8"', triedLinks: {} } }, formElement: form(), update: async () => {} });
		await tick();
		expect(tag()).toBe('"8"');

		await rerender({ data: data({ item: item('"9"') }), form: null });
		expect(tag()).toBe('"9"');
	});

	it('takes back a link whose answer was lost, once the reader removes it again', async () => {
		const linked = data({
			schemaDef: {
				name: 'article',
				display_name: 'Articles',
				fields: [{ name: 'tags', field_type: 'relation', relation_type: 'many_to_many', relation_to: 'tag' }],
			},
			item: { id: 'e1', created_at: '', updated_at: '', data: { tags: ['t1'] } },
			relations: { tag: { items: [{ id: 't1', title: 'Alpha' }], total: 1, failed: false } },
		});
		const { rerender } = render(EntryPage, { props: { data: linked, form: null } });
		const posted = () => JSON.parse((form().elements.namedItem('m2m_relations') as HTMLInputElement).value);
		expect(posted()).toEqual({});

		// The save added t2, which may have landed, and the form holds t1 alone again.
		const { after } = await press();
		const triedLinks = { tags: { add: ['t2'], remove: [] } };
		await after?.({ result: { type: 'failure', status: 400, data: { error: 'Entry saved.', triedLinks } }, formElement: form(), update: async () => {} });
		await tick();
		expect(posted()).toEqual({ tags: { add: [], remove: ['t2'] } });

		await rerender({ data: { ...linked, item: { ...linked.item } } as PageData, form: null });
		expect(posted(), 'the entry was read again, so its links are known').toEqual({});
	});

	describe('after a save whose answer was lost', () => {
		const tags = [
			{ name: 'title', field_type: 'text', required: false, unique: false, indexed: false },
			{ name: 'tags', field_type: 'relation', relation_type: 'many_to_many', relation_to: 'tag' },
		];
		const items = [{ id: 't1', title: 'Alpha' }, { id: 't2', title: 'Beta' }, { id: 't3', title: 'Delta' }];
		const at = (ids: string[] | null, title = 'One') =>
			data({
				schemaDef: { name: 'article', display_name: 'Articles', fields: tags },
				item: { id: 'e1', etag: '"7"', created_at: '', updated_at: title, data: { title, ...(ids ? { tags: ids } : {}) } },
				relations: { tag: { items, total: 3, failed: false } },
				linksFailed: ids ? [] : ['tags'],
			});
		const posted = (name: string) => JSON.parse((form().elements.namedItem(name) as HTMLInputElement).value);
		const answer = async (result: unknown) => {
			const { after } = await press();
			await after?.({ result, formElement: form(), update: async () => {} });
			await tick();
		};
		const tried = () => new FormData(form()).getAll('tried');
		const holding = (title: string) => valuesDigest(tags as never, { title });
		const type = (value: string) => fireEvent.input(document.getElementById('field-title') as HTMLElement, { target: { value } });

		it('sends what each unanswered save sent beside the next one, until the entry is read again', async () => {
			const { rerender } = render(EntryPage, { props: { data: at(['t1']), form: null } });
			expect(tried()).toEqual([]);
			await type('Two');
			await answer({ type: 'failure', status: 400, data: { error: 'Check.', unanswered: true } });
			await type('Three');
			await answer({ type: 'error', status: 502, error: { message: 'Bad Gateway' } });
			await type('Four');
			await answer({ type: 'failure', status: 403, data: { error: 'No.' } });
			expect(tried()).toEqual([holding('Two'), holding('Three')]);
			await rerender({ data: at(['t1'], 'Two'), form: null });
			expect(tried()).toEqual([]);
			expect(posted('data').title).toBe('Four');
		});

		it('sends nothing of a save the session check stopped', async () => {
			render(EntryPage, { props: { data: at(['t1', 't2']), form: null } });
			await fireEvent.click(screen.getByRole('button', { name: /Remove Alpha/ }));
			await answer({ type: 'error', status: 503, error: { message: OUTAGE.body } });
			await fireEvent.click(screen.getByRole('combobox'));
			await fireEvent.click(screen.getByRole('option', { name: /Alpha/ }));
			expect(tried()).toEqual([]);
			expect(posted('m2m_relations'), 'a link somebody else may have changed since').toEqual({});
		});

		it('keeps both while only the shell reads its own part again', async () => {
			const opened = at(['t1']);
			const { rerender } = render(EntryPage, { props: { data: opened, form: null } });
			await type('Two');
			await answer({ type: 'failure', status: 400, data: { error: 'Check.', unanswered: true } });
			await answer({ ...lostLink, data: { ...lostLink.data, etag: '"8"' } });
			await answer({ type: 'failure', status: 400, data: { error: 'Check.', unanswered: true } });
			await rerender({ data: { ...opened } as PageData, form: null });
			expect(tried()).toEqual([holding('Two')]);
			expect(new FormData(form()).get('etag')).toBe('"8"');
			expect(posted('m2m_relations')).toEqual({ tags: { add: [], remove: ['t2'] } });
		});

		it.each(['publish', 'unpublish'])('sends what the entry held when the answer to %s was lost', async (action) => {
			const opened = at(['t1']);
			const schemaDef = { ...opened.schemaDef, with_draft_publish: true };
			const item = { ...opened.item, data: { ...opened.item.data, _status: action === 'publish' ? 'draft' : 'published' } };
			render(EntryPage, { props: { data: { ...opened, schemaDef, item } as PageData, form: null } });
			await type('Two');
			const status = document.querySelector(`form[action*="?/${action}"]`) as HTMLFormElement;
			const after = await (forms.submits.get(status) as Submit)({ cancel: vi.fn(), formData: new FormData(status), formElement: status });
			await after?.({ result: { type: 'failure', status: 400, data: { error: 'Check.', unanswered: true } }, formElement: status, update: async () => {} });
			await tick();
			expect(tried()).toEqual([holding('One')]);

			// Once a save may have landed, the values from before it are no longer the reader's own.
			await answer({ type: 'failure', status: 400, data: { error: 'Check.', unanswered: true } });
			const again = await (forms.submits.get(status) as Submit)({ cancel: vi.fn(), formData: new FormData(status), formElement: status });
			await again?.({ result: { type: 'failure', status: 400, data: { error: 'Check.', unanswered: true } }, formElement: status, update: async () => {} });
			await tick();
			expect(tried()).toEqual([holding('One'), holding('Two'), holding('Two')]);
		});

		it('sends a link again when the console never answered', async () => {
			render(EntryPage, { props: { data: at(['t1', 't2']), form: null } });
			await fireEvent.click(screen.getByRole('button', { name: /Remove Alpha/ }));
			await answer({ type: 'error', error: { status: 500, message: 'Internal Error' } });
			await fireEvent.click(screen.getByRole('combobox'));
			await fireEvent.click(screen.getByRole('option', { name: /Alpha/ }));
			expect(screen.getByRole('button', { name: /Remove Alpha/ })).toBeTruthy();
			expect(posted('m2m_relations'), 'the removal may have landed').toEqual({ tags: { add: ['t1'], remove: [] } });
		});

		const lostLink = { type: 'failure', status: 400, data: { error: 'Entry saved.', triedLinks: { tags: { add: ['t2'], remove: [] } } } };

		it('keeps a link the reader took back out of the field when a reload brings it', async () => {
			const { rerender } = render(EntryPage, { props: { data: at(['t1']), form: null } });
			await answer(lostLink);
			await rerender({ data: at(['t1', 't2', 't3']), form: null });
			expect(screen.queryByRole('button', { name: /Remove Beta/ })).toBeNull();
			expect(screen.getByRole('button', { name: /Remove Delta/ }), 'a link added elsewhere').toBeTruthy();
			expect(posted('m2m_relations')).toEqual({ tags: { add: [], remove: ['t2'] } });
		});

		it('keeps it out through a reload that could not read the links', async () => {
			const { rerender } = render(EntryPage, { props: { data: at(['t1']), form: null } });
			await answer(lostLink);
			await rerender({ data: at(null), form: null });
			await rerender({ data: at(['t1', 't2']), form: null });
			expect(screen.queryByRole('button', { name: /Remove Beta/ })).toBeNull();
			expect(posted('m2m_relations')).toEqual({ tags: { add: [], remove: ['t2'] } });
		});
	});
});
