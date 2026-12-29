// @vitest-environment jsdom
import { render, cleanup, screen, fireEvent } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

// enhance keeps each form's submit handler, so a case can run the one a purge
// would run and read the question it asks.
const forms = vi.hoisted(() => ({
	submits: new Map<HTMLFormElement, (input: unknown) => unknown>(),
	confirm: vi.fn(async () => false),
}));
vi.mock('$app/forms', () => ({
	enhance: (node: HTMLFormElement, submit: (input: unknown) => unknown) => {
		forms.submits.set(node, submit);
		return { destroy: () => forms.submits.delete(node) };
	},
}));
vi.mock('@lyeve-labs/ui-kit', async (original) => ({
	...(await original<typeof import('@lyeve-labs/ui-kit')>()),
	confirm: forms.confirm,
}));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

import RulesPage from './+page.svelte';
import { headingsRepeatingTab, outlineSkips } from '#lib/test-outline.ts';

afterEach(cleanup);

function said(c: HTMLElement): string {
	return (c.textContent ?? '').replace(/\s+/g, ' ');
}

const rule = {
	id: 'r1',
	pattern: '/api/v1/content/posts/**',
	ttl_seconds: 3600,
	tags: ['posts'],
	enabled: true,
	created_at: '2026-10-01T00:00:00Z',
	updated_at: '2026-10-01T00:00:00Z',
};

const props = (over: Record<string, unknown> = {}, form: unknown = null) => ({
	data: {
		rules: { gate: { state: 'ok' }, rows: [rule], licensed: false, limit: { limit: 10, current: 1 } },
		gate: { state: 'ok' },
		...over,
	} as never,
	form: form as never,
});

describe('response cache rules', () => {
	it('counts the rules against the ceiling the plugin stated', () => {
		const { container } = render(RulesPage, { props: props() });
		expect(said(container)).toContain('1 of 10 rules');
		expect(said(container)).toContain('/api/v1/content/posts/**');
		expect(said(container)).toContain('1 h');
	});

	it('warns at the ceiling with the stated numbers', () => {
		const { container } = render(RulesPage, {
			props: props({
				rules: { gate: { state: 'ok' }, rows: [rule], licensed: false, limit: { limit: 10, current: 10 } },
			}),
		});
		expect(said(container)).toContain('10 of 10 rules');
		expect(said(container)).toContain('All available rules are in use');
	});

	it('shows the count alone when the install holds no ceiling', () => {
		const { container } = render(RulesPage, {
			props: props({
				rules: { gate: { state: 'ok' }, rows: [rule], licensed: true, limit: { limit: null, current: 1 } },
			}),
		});
		expect(said(container)).toContain('1 rule');
		expect(said(container)).not.toContain('of 10');
	});

	it('shows the empty state when no rule exists', () => {
		const { container } = render(RulesPage, {
			props: props({ rules: { gate: { state: 'ok' }, rows: [], licensed: false, limit: { limit: 10, current: 0 } } }),
		});
		expect(said(container)).toContain('No response cache rules yet');
		expect(said(container)).toContain('0 of 10 rules');
	});

	it('reports a failed rules read as a failure, not as no rules', () => {
		const { container } = render(RulesPage, {
			props: props({ rules: { gate: { state: 'error', message: 'The rules could not be read.' }, rows: [], licensed: null } }),
		});
		expect(said(container)).toContain('The rules could not be read.');
		expect(said(container)).not.toContain('No response cache rules yet');
	});

	it('renders a ceiling refusal from the action through the refusal notice', () => {
		render(RulesPage, {
			props: props({}, { error: 'x', refused: { kind: 'cap', cap: 'example.rules', limit: 10, current: 10, upgradeUrl: '' } }),
		});
		expect(screen.getAllByTestId('refusal-notice')[0].textContent).toContain("You're using 10 of 10 rules");
	});

	it('offers purge by rule, by tag and for everything', () => {
		render(RulesPage, { props: props() });
		expect(screen.getByRole('button', { name: 'Purge /api/v1/content/posts/**' })).toBeTruthy();
		expect(screen.getByRole('button', { name: /Purge all/ })).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Purge tag' })).toBeTruthy();
	});

	it('waits on New rule at the ceiling, with the warning as its reason', () => {
		render(RulesPage, {
			props: props({
				rules: { gate: { state: 'ok' }, rows: [rule], licensed: false, limit: { limit: 10, current: 10 } },
			}),
		});
		const button = screen.getByRole('button', { name: /New rule/ }) as HTMLButtonElement;
		expect(button.disabled).toBe(true);
		expect(button.getAttribute('aria-describedby')).toBe('rules-full');
		expect(document.getElementById('rules-full')?.textContent).toContain('All available rules are in use');
	});

	it('leaves New rule live below the ceiling', () => {
		render(RulesPage, { props: props() });
		expect((screen.getByRole('button', { name: /New rule/ }) as HTMLButtonElement).disabled).toBe(false);
	});
});

/*
 * A tag no rule carries purges nothing, so the tag is chosen from the ones
 * the rules use rather than typed, and Purge all stays its own action.
 */
describe('purge by tag', () => {
	const tagged = (tags: string[][]) =>
		props({
			rules: {
				gate: { state: 'ok' },
				rows: tags.map((t, i) => ({ ...rule, id: `r${i}`, pattern: `/api/v1/content/s${i}/**`, tags: t })),
				licensed: false,
				limit: { limit: 10, current: tags.length },
			},
		});

	it('offers the tags the rules use, once each and sorted', async () => {
		render(RulesPage, { props: tagged([['posts', 'kiosk_notice'], ['posts'], []]) });
		await fireEvent.click(screen.getByRole('combobox', { name: 'Tag' }));
		expect(screen.getAllByRole('option').map((o) => o.textContent?.trim())).toEqual(['kiosk_notice', 'posts']);
	});

	it('waits on Purge tag until a tag is chosen, then posts that tag by name', async () => {
		render(RulesPage, { props: tagged([['posts', 'kiosk_notice']]) });
		const button = screen.getByRole('button', { name: 'Purge tag' }) as HTMLButtonElement;
		const posted = () => (button.form?.querySelector('input[name="tag"]') as HTMLInputElement).value;
		expect(button.disabled).toBe(true);
		expect(screen.getByRole('combobox', { name: 'Tag' }).textContent).toContain('Choose a tag');
		expect(posted()).toBe('');

		await fireEvent.click(screen.getByRole('combobox', { name: 'Tag' }));
		await fireEvent.click(screen.getByRole('option', { name: 'kiosk_notice' }));
		expect(button.disabled).toBe(false);
		expect(posted()).toBe('kiosk_notice');
		expect(button.form?.getAttribute('action')).toBe('?/purge');
	});

	it('names the chosen tag in the question, and the next one after a change', async () => {
		render(RulesPage, { props: tagged([['posts', 'kiosk_notice']]) });
		const form = (screen.getByRole('button', { name: 'Purge tag' }) as HTMLButtonElement).form as HTMLFormElement;
		for (const tag of ['kiosk_notice', 'posts']) {
			await fireEvent.click(screen.getByRole('combobox', { name: 'Tag' }));
			await fireEvent.click(screen.getByRole('option', { name: tag }));
			await forms.submits.get(form)?.({ cancel: vi.fn(), formData: new FormData() });
			expect(forms.confirm).toHaveBeenLastCalledWith(
				`Purge the responses tagged ${tag}?`,
				expect.any(String),
				expect.objectContaining({ confirmLabel: 'Purge' }),
			);
		}
	});

	it('draws no tag field when no rule has a tag', () => {
		render(RulesPage, { props: tagged([[], []]) });
		expect(screen.queryByRole('combobox', { name: 'Tag' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Purge tag' })).toBeNull();
		expect(screen.getByRole('button', { name: /Purge all/ })).toBeTruthy();
	});

	it('keeps Purge all a form of its own that posts no tag', () => {
		render(RulesPage, { props: tagged([['posts']]) });
		const all = screen.getByRole('button', { name: /Purge all/ }) as HTMLButtonElement;
		expect(all.disabled).toBe(false);
		expect(all.form?.getAttribute('action')).toBe('?/purge');
		expect(all.form?.querySelector('[name="tag"]')).toBeNull();
		expect(all.form).not.toBe((screen.getByRole('button', { name: 'Purge tag' }) as HTMLButtonElement).form);
	});

	it('makes the tag list searchable past ten tags', async () => {
		render(RulesPage, { props: tagged([Array.from({ length: 11 }, (_, i) => `tag${i}`)]) });
		await fireEvent.click(screen.getByRole('combobox', { name: 'Tag' }));
		expect(screen.getByPlaceholderText('Search')).toBeTruthy();
	});
});

describe('a failed rule save', () => {
	// The message went to the page behind the drawer, so the open panel said
	// nothing about why the save did not happen.
	it('is said at the top of the open form', async () => {
		render(RulesPage, { props: props({}, { error: 'A rule needs a route pattern.', drawer: 'rule' }) });
		await fireEvent.click(screen.getAllByRole('button', { name: /New rule/ })[0]);
		const form = document.querySelector('#cache-rule-form') as HTMLFormElement;
		expect(form.textContent).toContain('A rule needs a route pattern.');
	});

	// A failed delete, purge, flush or circuit reset belongs to the page. Read
	// by the drawer, it greeted the next New rule as that rule's failure.
	it('keeps a failure from a row out of the drawer', async () => {
		const { container } = render(RulesPage, { props: props({}, { error: 'Could not delete the rule. Try again.' }) });
		expect(said(container)).toContain('Could not delete the rule. Try again.');
		await fireEvent.click(screen.getAllByRole('button', { name: /New rule/ })[0]);
		const form = document.querySelector('#cache-rule-form') as HTMLFormElement;
		expect(form.textContent).not.toContain('Could not delete the rule. Try again.');
	});
});

describe('the gate', () => {
	it('says the plugin is absent rather than showing an empty page', () => {
		const { container } = render(RulesPage, { props: props({ gate: { state: 'absent' }, rules: { gate: { state: 'absent' }, rows: [], licensed: null } }) });
		expect(said(container)).toContain('The cache is not included in this build.');
		expect(said(container)).not.toContain('No response cache rules yet');
	});
});

// The tab strip names the open view, so no heading under it says it again.
describe('the open tab', () => {
	it('is named once, by the tab', () => {
		const { container } = render(RulesPage, { props: props() });
		expect(headingsRepeatingTab(container)).toEqual([]);
		expect(outlineSkips(container)).toEqual([]);
	});
});
