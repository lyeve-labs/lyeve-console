// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SubmitFunction } from '$app/forms';
import { toast } from '@lyeve-labs/ui-kit';

const forms = vi.hoisted(() => ({ handlers: new Map<string, SubmitFunction>() }));
vi.mock('$app/forms', () => ({
	enhance: (el: HTMLFormElement, fn?: SubmitFunction) => {
		if (fn) forms.handlers.set(el.getAttribute('action') ?? '', fn);
		return { destroy() {} };
	},
}));
const nav = vi.hoisted(() => ({ refreshAll: vi.fn(async () => {}) }));
vi.mock('$app/navigation', () => nav);

import ImportDrawer from './ImportDrawer.svelte';
import { SIGN_IN_AGAIN } from '#lib/session.ts';
import { pageServed } from '#lib/served.test-support.ts';

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});
beforeEach(() => {
	forms.handlers.clear();
	nav.refreshAll.mockClear();
	HTMLFormElement.prototype.requestSubmit = vi.fn();
});

async function answer(result: unknown) {
	const submit = forms.handlers.get('?/import') as SubmitFunction;
	const after = (await submit({} as never)) as (a: unknown) => Promise<void>;
	await after({ result });
}

function setup() {
	const { component } = render(ImportDrawer, { props: { tenant: 'harbor' } });
	flushSync(() => component.show());
}

const plan = {
	applied: false,
	plan: { schemas: [{ name: 'articles', action: 'create', ddl: ['CREATE TABLE _articles ()'] }] },
	// The engine keys a rename by the name it ends with and writes the line
	// out as its value.
	renamed: { blog_post: 'Blog Post -> blog_post', 'product.product_name': 'productName -> product_name' },
	notes: [{ schema: 'articles', field: 'body', message: 'Rich text becomes text.' }],
};

const ENDED = [
	['a redirect', { type: 'redirect', status: 303, location: '/login?ended=1' }],
	['a 401', { type: 'error', error: { status: 401, message: 'Your session ended. Sign in again.' } }],
] as const;

describe('ImportDrawer', () => {
	it('opens on Check, off until there is a file or a paste', async () => {
		setup();
		const check = screen.getByRole('button', { name: 'Check' }) as HTMLButtonElement;
		expect(check.disabled).toBe(true);
		await fireEvent.input(screen.getByLabelText('Or paste the definitions'), { target: { value: 'schemas: []' } });
		expect(check.disabled).toBe(false);
	});

	it('posts the check without the apply flag, then the run with it', async () => {
		setup();
		await fireEvent.input(screen.getByLabelText('Or paste the definitions'), { target: { value: 'schemas: []' } });
		const form = document.getElementById('schema-import-form') as HTMLFormElement;
		await fireEvent.click(screen.getByRole('button', { name: 'Check' }));
		expect(new FormData(form).get('apply')).toBe('false');
		await answer({ type: 'success', data: plan });
		await fireEvent.click(screen.getByRole('button', { name: 'Import' }));
		expect(new FormData(form).get('apply')).toBe('true');
		expect(HTMLFormElement.prototype.requestSubmit).toHaveBeenCalledTimes(2);
	});

	it('shows the plan, the renames and the notes before anything runs', async () => {
		setup();
		await answer({ type: 'success', data: plan });
		const shown = screen.getByTestId('import-plan');
		expect(shown.textContent).toContain('articles');
		expect(shown.textContent).toContain('Creates');
		expect(shown.textContent).toContain('Blog Post to blog_post');
		expect(shown.textContent).toContain('product.productName to product_name');
		expect(shown.textContent).not.toContain('->');
		expect(shown.textContent).toContain('articles.body: Rich text becomes text.');
	});

	it('offers no import while a content type points at one that is not here', async () => {
		setup();
		await answer({ type: 'success', data: { ...plan, plan: { schemas: [{ name: 'articles', action: 'create', missing: ['authors'] }] } } });
		expect(screen.getByText(/articles depends on a content type that is in neither the file nor this engine/)).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Import' })).toBeNull();
	});

	it('shows no change and offers no import when every content type already matches', async () => {
		setup();
		await answer({ type: 'success', data: { ...plan, plan: { schemas: [{ name: 'articles', action: 'unchanged' }] } } });
		const shown = screen.getByTestId('import-plan');
		expect(shown.textContent).toContain('Unchanged');
		expect(shown.textContent).not.toContain('Changes');
		expect(shown.textContent).toContain('Every content type in the file already matches.');
		expect(screen.queryByRole('button', { name: 'Import' })).toBeNull();
	});

	it('does not say that every content type matches while an unchanged one points at a missing one', async () => {
		setup();
		await answer({ type: 'success', data: { ...plan, plan: { schemas: [{ name: 'articles', action: 'unchanged', missing: ['authors'] }] } } });
		expect(screen.getByText(/articles depends on a content type that is in neither the file nor this engine/)).toBeTruthy();
		expect(screen.getByTestId('import-plan').textContent).not.toContain('already matches');
	});

	it('counts only the content types an import changed, and says when it changed none', async () => {
		const success = vi.spyOn(toast, 'success');
		const info = vi.spyOn(toast, 'info');
		const ran = (...actions: string[]) => ({
			type: 'success',
			data: { ...plan, applied: true, plan: { schemas: actions.map((action, i) => ({ name: `type_${i}`, action })) } },
		});
		setup();
		await answer(ran('unchanged', 'update'));
		expect(success).toHaveBeenCalledExactlyOnceWith('Imported one content type');
		await answer(ran('unchanged', 'unchanged'));
		expect(success).toHaveBeenCalledTimes(1);
		expect(info).toHaveBeenCalledExactlyOnceWith('Nothing was imported. Every content type in the file already matches.');
	});

	it.each([{ type: 'failure', data: { error: 'Could not import the definitions. Try again.', plan: null } }, { type: 'error' }])(
		'throws the plan away when the next check ends in $type',
		async (result) => {
			setup();
			await answer({ type: 'success', data: { ...plan, plan: { schemas: [{ name: 'articles', action: 'unchanged' }] } } });
			await answer(result);
			expect(screen.getByText('Could not import the definitions. Try again.')).toBeTruthy();
			expect(screen.queryByTestId('import-plan')).toBeNull();
		},
	);

	it('keeps the plan when an import fails, so it can be run again', async () => {
		setup();
		await fireEvent.input(screen.getByLabelText('Or paste the definitions'), { target: { value: 'schemas: []' } });
		await answer({ type: 'success', data: plan });
		await fireEvent.click(screen.getByRole('button', { name: 'Import' }));
		await answer({ type: 'failure', data: { error: 'Check whether the content types were imported, then try again.', plan: null } });
		expect(screen.getByTestId('import-plan')).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Import' })).toBeTruthy();
	});

	it('throws the plan away once the paste changes', async () => {
		setup();
		await answer({ type: 'success', data: plan });
		await fireEvent.input(screen.getByLabelText('Or paste the definitions'), { target: { value: 'changed' } });
		expect(screen.queryByTestId('import-plan')).toBeNull();
	});

	it('shows a refusal at the top of the form, above the fields', async () => {
		setup();
		await answer({ type: 'failure', data: { error: 'The file is not YAML.' } });
		const message = screen.getByText('The file is not YAML.');
		const form = message.closest('form') as HTMLFormElement;
		expect(form.getAttribute('action')).toBe('?/import');
		const firstField = form.querySelector('#import-source, [id^="import-source"]') as HTMLElement;
		expect(message.compareDocumentPosition(firstField) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	it('claims nothing about an import whose answer was lost, and says to repeat a check', async () => {
		setup();
		await fireEvent.input(screen.getByLabelText('Or paste the definitions'), { target: { value: 'schemas: []' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Check' }));
		await answer({ type: 'error' });
		expect(screen.getByText('Could not import the definitions. Try again.')).toBeTruthy();
		await answer({ type: 'success', data: plan });
		await fireEvent.click(screen.getByRole('button', { name: 'Import' }));
		await answer({ type: 'error' });
		expect(screen.getByText('Check whether the content types were imported, then try again.')).toBeTruthy();
	});

	it.each(ENDED)('says the session ended and keeps what was pasted, told by %s', async (_, ended) => {
		setup();
		const paste = screen.getByLabelText('Or paste the definitions') as HTMLTextAreaElement;
		await fireEvent.input(paste, { target: { value: 'schemas: []' } });
		await answer(ended);
		expect(screen.getByText(SIGN_IN_AGAIN)).toBeTruthy();
		expect(paste.value).toBe('schemas: []');
	});

	it('closes and reloads once the import ran', async () => {
		pageServed(true);
		setup();
		await answer({ type: 'success', data: { ...plan, applied: true } });
		expect(screen.queryByRole('button', { name: 'Check' })).toBeNull();
		expect(nav.refreshAll).toHaveBeenCalled();
	});

	it('starts from no plan when opened again', async () => {
		const { component } = render(ImportDrawer, { props: { tenant: 'harbor' } });
		flushSync(() => component.show());
		await answer({ type: 'failure', data: { error: 'The file is not YAML.' } });
		flushSync(() => component.show());
		expect(screen.queryByText('The file is not YAML.')).toBeNull();
	});
});
