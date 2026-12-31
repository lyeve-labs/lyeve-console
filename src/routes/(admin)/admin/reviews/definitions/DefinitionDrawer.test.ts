// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/forms', () => ({ enhance: () => ({ destroy() {} }) }));

import DefinitionDrawer from './DefinitionDrawer.svelte';
import { expectReachable, expectReadOnlyChoice } from '#lib/read-only.test-support.ts';
import { watchTransitions } from '#lib/transitions.test-support.ts';

afterEach(cleanup);

function props(over: Record<string, unknown> = {}) {
	return {
		open: true,
		schemas: { ok: true, value: ['article'] },
		people: {},
		stagesLocked: false,
		...over,
	} as never;
}

describe('the definition drawer', () => {
	it('serializes the drawer stages in order into one field', async () => {
		render(DefinitionDrawer, { props: props() });
		const hidden = () => JSON.parse((document.querySelector('input[name="stages"]') as HTMLInputElement).value);
		expect(hidden()).toEqual([
			{
				name: '',
				required_role: '',
				sla_duration_seconds: 0,
				quorum: 1,
				escalate_kind: 'none',
				escalate_to: '',
				condition_field: '',
				condition_op: 'equals',
				condition_value: '',
			},
		]);
		await fireEvent.input(screen.getByRole('textbox', { name: /Stage name/ }), { target: { value: 'Copy edit' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Add stage' }));
		const names = screen.getAllByRole('textbox', { name: /Stage name/ });
		await fireEvent.input(names[1], { target: { value: 'Sign-off' } });
		await fireEvent.keyDown(screen.getByRole('button', { name: 'Move Sign-off' }), { key: 'ArrowUp', altKey: true });
		expect(hidden().map((s: { name: string }) => s.name)).toEqual(['Sign-off', 'Copy edit']);
		expect((document.querySelector('input[name="publish_on_approve"]') as HTMLInputElement).value).toBe('true');
	});

	it('closes the paid stage settings when the read says the install would refuse them', async () => {
		render(DefinitionDrawer, { props: props({ stagesLocked: true }) });
		const quorum = document.querySelector('input[id^="stage-quorum-"]') as HTMLInputElement;
		expect(quorum.disabled).toBe(true);
		expect(document.querySelector('[data-testid="stage-paid-settings"] [data-testid="not-enabled"]')).not.toBeNull();
	});

	it('keeps the paid settings readable by keyboard, and posts what it posted', async () => {
		render(DefinitionDrawer, { props: props({ stagesLocked: true }) });
		const stages = () => (document.querySelector('input[name="stages"]') as HTMLInputElement).value;
		const before = stages();
		const field = document.querySelector('input[id^="stage-condition-field-"]') as HTMLInputElement;
		expectReachable(field);
		expect(field.readOnly).toBe(true);

		// An SLA of 0 leaves nothing to escalate, so the choice does not apply.
		const escalate = screen.getByRole('radiogroup', { name: 'Escalate to' });
		for (const radio of within(escalate).getAllByRole('radio')) expect((radio as HTMLButtonElement).disabled).toBe(true);
		expect(stages()).toBe(before);

		const sla = document.querySelector('input[id^="stage-sla-"]') as HTMLInputElement;
		await fireEvent.input(sla, { target: { value: '24' } });
		await expectReadOnlyChoice(escalate);
		expect(JSON.parse(stages())[0].escalate_kind).toBe('none');
	});

	it('holds a stage already filled in when the settings lock', async () => {
		const people = { 'u-1': 'ana@example.com', 'u-2': 'bo@example.com' };
		const { rerender } = render(DefinitionDrawer, { props: props({ people }) });
		const input = (id: string) => document.querySelector(`input[id^="${id}"]`) as HTMLInputElement;
		await fireEvent.input(input('stage-sla-'), { target: { value: '24' } });
		await fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Escalate to' })).getByRole('radio', { name: 'A user' }));
		await fireEvent.click(screen.getByRole('combobox', { name: 'User' }));
		await fireEvent.click(screen.getByRole('option', { name: 'ana@example.com' }));
		await fireEvent.input(input('stage-condition-field-'), { target: { value: 'category' } });
		await fireEvent.input(input('stage-condition-value-'), { target: { value: 'news' } });
		const stages = () => (document.querySelector('input[name="stages"]') as HTMLInputElement).value;
		const before = stages();
		expect(JSON.parse(before)[0]).toMatchObject({ escalate_to: 'u-1', condition_field: 'category', condition_value: 'news' });

		await rerender(props({ people, stagesLocked: true }));
		const user = screen.getByRole('combobox', { name: 'User' });
		expectReachable(user);
		await fireEvent.click(user);
		await fireEvent.keyDown(user, { key: 'ArrowDown' });
		expect(screen.queryByRole('option')).toBeNull();
		await expectReadOnlyChoice(screen.getByRole('radiogroup', { name: 'Escalate to' }));
		await expectReadOnlyChoice(screen.getByRole('radiogroup', { name: 'Compares' }));
		expectReachable(input('stage-condition-value-'));
		expect(input('stage-condition-value-').readOnly).toBe(true);
		expect(stages()).toBe(before);
	});

	it('opens them when it would take them', async () => {
		render(DefinitionDrawer, { props: props() });
		expect((document.querySelector('input[id^="stage-quorum-"]') as HTMLInputElement).disabled).toBe(false);
	});

	it('picks the escalation user by email and saves their id', async () => {
		render(DefinitionDrawer, { props: props({ people: { 'u-ada': 'ada@example.com', 'u-jon': 'jon@example.com' } }) });
		const sla = document.querySelector('input[id^="stage-sla-"]') as HTMLInputElement;
		await fireEvent.input(sla, { target: { value: '24' } });
		await fireEvent.click(screen.getByRole('radio', { name: 'A user' }));
		expect(screen.queryByRole('textbox', { name: /User id/ })).toBeNull();
		await fireEvent.click(screen.getByRole('combobox', { name: /^User/ }));
		await fireEvent.click(screen.getByRole('option', { name: 'jon@example.com' }));
		const stages = JSON.parse((document.querySelector('input[name="stages"]') as HTMLInputElement).value);
		expect(stages[0]).toMatchObject({ escalate_kind: 'user', escalate_to: 'u-jon' });
	});

	it('keeps the typed id when the page could not read the directory', async () => {
		render(DefinitionDrawer, { props: props() });
		await fireEvent.input(document.querySelector('input[id^="stage-sla-"]') as HTMLInputElement, { target: { value: '24' } });
		await fireEvent.click(screen.getByRole('radio', { name: 'A user' }));
		expect(screen.getByRole('textbox', { name: /User id/ })).toBeTruthy();
	});

	it('orders the stages with the kit list, its handle beside each stage title', async () => {
		render(DefinitionDrawer, { props: props() });
		await fireEvent.click(screen.getByRole('button', { name: 'Add stage' }));
		const rows = screen.getByRole('list', { name: 'Stages' }).querySelectorAll(':scope > li');
		expect(rows).toHaveLength(2);
		for (const [i, li] of [...rows].entries()) {
			expect(li.classList.contains('items-start')).toBe(true);
			expect(li.querySelector(`[aria-label="Move stage ${i + 1}"]`)).not.toBeNull();
			expect(li.querySelector(`[aria-label="Remove stage ${i + 1}"]`)).not.toBeNull();
			expect(li.textContent).toContain(`Stage ${i + 1}`);
		}
		expect(screen.queryByRole('button', { name: /Move stage \d (up|down)/ })).toBeNull();
	});

	it('sets the slug in the code font and leaves its label and hint in the text font', () => {
		render(DefinitionDrawer, { props: props() });
		const slug = document.getElementById('definition-slug') as HTMLInputElement;
		expect(slug.className).toContain('font-mono');
		expect(slug.parentElement?.closest('.font-mono')).toBeNull();
	});
});

/** Whether a collapse row holding `el` started its entrance (or exit). */
const onRow = (list: Element[], el: Element | null) => !!el && list.some((row) => row.classList.contains('grid') && row.contains(el));

describe('the stages in motion', () => {
	it('fades a stage in on Add stage and out on remove', async () => {
		render(DefinitionDrawer, { props: props() });
		const watch = watchTransitions();
		try {
			await fireEvent.click(screen.getByRole('button', { name: 'Add stage' }));
			const stages = screen.getByRole('list', { name: 'Stages' }).querySelectorAll(':scope > li');
			expect(watch.entered).toContain(stages[1]);
			const remove = [...stages[1].querySelectorAll('button')].find((b) => /Remove stage/.test(b.getAttribute('aria-label') ?? ''))!;
			await fireEvent.click(remove);
			expect(watch.left).toContain(stages[1]);
		} finally {
			watch.stop();
		}
	});

	it('opens the escalation target and the condition value on their rows', async () => {
		render(DefinitionDrawer, { props: props() });
		await fireEvent.input(document.querySelector('input[id^="stage-sla-"]') as HTMLInputElement, { target: { value: '24' } });
		const watch = watchTransitions();
		try {
			await fireEvent.click(screen.getByRole('radio', { name: 'A role' }));
			expect(onRow(watch.entered, document.querySelector('input[id^="stage-escalate-"]'))).toBe(true);
			await fireEvent.input(document.querySelector('input[id^="stage-condition-field-"]') as HTMLInputElement, { target: { value: 'category' } });
			expect(onRow(watch.entered, document.querySelector('input[id^="stage-condition-value-"]'))).toBe(true);
		} finally {
			watch.stop();
		}
	});
});
