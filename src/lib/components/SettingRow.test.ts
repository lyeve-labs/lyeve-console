// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActionResult, SubmitFunction } from '$app/forms';
import { tick } from 'svelte';
import SettingRow from './SettingRow.svelte';

// enhance hands back the row's submit function, so a test can hold a save in
// flight and then finish it.
const forms = vi.hoisted(() => ({ submit: null as SubmitFunction | null }));
vi.mock('$app/forms', () => ({
	enhance: (_el: HTMLFormElement, fn?: SubmitFunction) => {
		if (fn) forms.submit = fn;
		return { destroy() {} };
	},
}));

afterEach(cleanup);

const base = { id: 'set-SMTP_HOST', name: 'SMTP_HOST', label: 'host', saved: 'Saved.' };

/*
 * Save is a statement that something changed, so it stays disabled until the draft differs from
 * what is stored, and comes back when the draft returns to it.
 */
describe('SettingRow', () => {
	it('keeps Save disabled until the value differs from the stored one', async () => {
		const { container } = render(SettingRow, { props: { ...base, value: 'mail.example' } });
		const input = container.querySelector<HTMLInputElement>('input[name="value"]')!;
		const save = container.querySelector<HTMLButtonElement>('button[type="submit"]')!;

		expect(input.value).toBe('mail.example');
		expect(save.disabled).toBe(true);
		await fireEvent.input(input, { target: { value: 'smtp.example' } });
		expect(save.disabled).toBe(false);
		await fireEvent.input(input, { target: { value: 'mail.example' } });
		expect(save.disabled).toBe(true);
	});

	it('treats anything typed into a secret as a change, since the stored value never returns', async () => {
		const { container } = render(SettingRow, {
			props: { ...base, name: 'SMTP_PASS', secret: true, value: null },
		});
		const input = container.querySelector<HTMLInputElement>('input[name="value"]')!;
		const save = container.querySelector<HTMLButtonElement>('button[type="submit"]')!;

		expect(input.value).toBe('');
		expect(save.disabled).toBe(true);
		await fireEvent.input(input, { target: { value: 'hunter2' } });
		expect(save.disabled).toBe(false);
		expect(container.querySelector('input[name="secret"]')?.getAttribute('value')).toBe('true');
	});

	it('posts the key it stands for and shows only its own outcome', () => {
		const own = render(SettingRow, {
			props: { ...base, value: 'x', result: { key: 'SMTP_HOST', success: true } },
		});
		expect(own.container.querySelector('input[name="key"]')?.getAttribute('value')).toBe('SMTP_HOST');
		expect(own.container.textContent).toContain('Saved.');

		const other = render(SettingRow, {
			props: { ...base, value: 'x', result: { key: 'SMTP_PORT', error: 'refused' } },
		});
		expect(other.container.textContent).not.toContain('refused');
	});

	/*
	 * Orca speaks none of a region marked as a status, and no screen reader
	 * announces a region that arrives holding its text, so the outcome lands
	 * in a region that was on the page and empty before the save.
	 */
	it('announces its own save from a live region mounted empty', async () => {
		const view = render(SettingRow, { props: { ...base, value: 'x' } });
		const live = view.getByTestId('setting-saved-SMTP_HOST');
		expect(live.tagName).toBe('DIV');
		expect(live.getAttribute('aria-live')).toBe('polite');
		expect(live.getAttribute('aria-atomic')).toBe('true');
		expect(live.hasAttribute('role')).toBe(false);
		expect(live.textContent).toBe('');

		await view.rerender({ result: { key: 'SMTP_HOST', success: true } });

		expect(view.getByTestId('setting-saved-SMTP_HOST')).toBe(live);
		expect(live.textContent).toBe('Saved.');
		expect(view.container.querySelector('[role="status"]')).toBeNull();
		// The region is the message a sighted reader sees, so nothing hides it
		// from a screen reader and nothing repeats it.
		expect(live.hasAttribute('aria-hidden')).toBe(false);
		expect(live.className).toContain('empty:sr-only');
		expect(view.getAllByText('Saved.')).toHaveLength(1);
	});

	/*
	 * A second save of the same row leaves the same sentence in place, and a
	 * region whose text does not change says nothing. It empties while the save
	 * is in flight, so the sentence arrives again.
	 */
	it('announces a second save of the same row again', async () => {
		const view = render(SettingRow, { props: { ...base, value: 'x', result: { key: 'SMTP_HOST', success: true } } });
		const live = view.getByTestId('setting-saved-SMTP_HOST');
		expect(live.textContent).toBe('Saved.');

		const finish = (await forms.submit!({} as never)) as (arg: {
			result: ActionResult;
			update: () => Promise<void>;
		}) => Promise<void>;
		await tick();
		expect(live.textContent).toBe('');

		await finish({ result: { type: 'success', status: 200, location: '/admin/settings' }, update: async () => {} });
		await view.rerender({ result: { key: 'SMTP_HOST', success: true } });
		expect(view.getByTestId('setting-saved-SMTP_HOST')).toBe(live);
		expect(live.textContent).toBe('Saved.');
	});

	/*
	 * SvelteKit resets a form after a successful post, which empties a bound
	 * field, so the update here resets the form as SvelteKit's own does.
	 */
	type View = { container: HTMLElement; rerender: (props: Record<string, unknown>) => Promise<void> };
	async function save(view: View, reload: Record<string, unknown>, result: ActionResult) {
		const form = view.container.querySelector('form')!;
		const formData = new FormData(form);
		const finish = (await forms.submit!({ formData, formElement: form } as never)) as (arg: {
			result: ActionResult;
			formData: FormData;
			update: (opts?: { reset?: boolean }) => Promise<void>;
		}) => Promise<void>;
		return () =>
			finish({
				result,
				formData,
				update: async (opts) => {
					if (result.type === 'success' && opts?.reset !== false) form.reset();
					await view.rerender(reload);
				},
			});
	}
	const stored = (value: string): ActionResult => ({ type: 'success', status: 200, location: '/admin/settings', data: { success: true, value } });
	const field = (view: View) => view.container.querySelector<HTMLInputElement>('input[name="value"]')!;
	const button = (view: View) => view.container.querySelector<HTMLButtonElement>('button[type="submit"]')!;

	it('keeps the saved value in the field and disables Save', async () => {
		const view = render(SettingRow, { props: { ...base, value: 'mail.example' } });
		await fireEvent.input(field(view), { target: { value: 'smtp.example' } });
		const finish = await save(view, { value: 'smtp.example' }, stored('smtp.example'));
		await finish();
		await tick();
		expect(field(view).value).toBe('smtp.example');
		expect(button(view).disabled).toBe(true);
	});

	it('shows the value as it was stored when that differs from what was typed', async () => {
		const view = render(SettingRow, { props: { ...base, value: '720h' } });
		await fireEvent.input(field(view), { target: { value: ' 168h ' } });
		const finish = await save(view, { value: '168h' }, stored('168h'));
		await finish();
		await tick();
		expect(field(view).value).toBe('168h');
		expect(button(view).disabled).toBe(true);
	});

	it('keeps what was typed while the save was in flight', async () => {
		const view = render(SettingRow, { props: { ...base, value: 'mail.example' } });
		await fireEvent.input(field(view), { target: { value: 'smtp.example' } });
		const finish = await save(view, { value: 'smtp.example' }, stored('smtp.example'));
		await fireEvent.input(field(view), { target: { value: 'smtp.example.org' } });
		await finish();
		await tick();
		expect(field(view).value).toBe('smtp.example.org');
		expect(button(view).disabled).toBe(false);
	});

	/*
	 * A second save starts a reload of its own, and SvelteKit then drops the
	 * first one's, so the first save finishes with the old value on the page.
	 */
	it('keeps the saved value when a second save drops the first one\'s reload', async () => {
		const view = render(SettingRow, { props: { ...base, value: '168h' } });
		await fireEvent.input(field(view), { target: { value: '169h' } });
		const first = await save(view, {}, stored('169h'));
		const second = await save(view, { value: '169h' }, stored('169h'));
		await first();
		await tick();
		expect(field(view).value).toBe('169h');
		await second();
		await tick();
		expect(field(view).value).toBe('169h');
		expect(button(view).disabled).toBe(true);
	});

	it('disables Save once a reload that comes late brings the saved value', async () => {
		const view = render(SettingRow, { props: { ...base, value: '' } });
		await fireEvent.input(field(view), { target: { value: '168h' } });
		const finish = await save(view, {}, stored('168h'));
		await finish();
		await view.rerender({ value: '168h' });
		expect(field(view).value).toBe('168h');
		expect(button(view).disabled).toBe(true);
	});

	it('keeps a refused value so it can be corrected', async () => {
		const view = render(SettingRow, { props: { ...base, value: 'mail.example' } });
		await fireEvent.input(field(view), { target: { value: 'nope' } });
		const finish = await save(view, {}, { type: 'failure', status: 409, location: '/admin/settings' });
		await finish();
		await tick();
		expect(field(view).value).toBe('nope');
		expect(button(view).disabled).toBe(false);
	});

	it('empties a secret once it is stored', async () => {
		const view = render(SettingRow, { props: { ...base, name: 'SMTP_PASS', secret: true, value: null } });
		await fireEvent.input(field(view), { target: { value: 'hunter2' } });
		const finish = await save(view, {}, stored('hunter2'));
		await finish();
		await tick();
		expect(field(view).value).toBe('');
		expect(button(view).disabled).toBe(true);
	});

	it('empties a secret whose row the reload draws as plain', async () => {
		const view = render(SettingRow, { props: { ...base, name: 'RELAY_SIGNING', secret: true, value: null } });
		await fireEvent.input(field(view), { target: { value: 'hunter2' } });
		const finish = await save(view, { secret: false }, stored('hunter2'));
		await finish();
		await tick();
		expect(field(view).value).toBe('');
	});

	it('keeps a refused secret so it can be corrected', async () => {
		const view = render(SettingRow, { props: { ...base, name: 'SMTP_PASS', secret: true, value: null } });
		await fireEvent.input(field(view), { target: { value: 'hunter2' } });
		const finish = await save(view, {}, { type: 'failure', status: 409, location: '/admin/settings' });
		await finish();
		await tick();
		expect(field(view).value).toBe('hunter2');
		expect(button(view).disabled).toBe(false);
	});
});
