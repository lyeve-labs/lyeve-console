// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, tick } from 'svelte';
import type { Permission, Schema } from '@lyeve-labs/client';
import RuleDrawer from './RuleDrawer.svelte';
import { RuleMatrix } from './rules.svelte';

type After = (o: { result: { type: string }; update: (o?: unknown) => Promise<void> }) => Promise<void>;
type Submit = (input: { cancel: () => void }) => Promise<After>;

const forms = vi.hoisted(() => ({ submit: null as Submit | null }));
vi.mock('$app/forms', () => ({
	enhance: (_form: HTMLFormElement, submit: Submit) => {
		forms.submit = submit;
		return { destroy() {} };
	},
}));

afterEach(cleanup);
beforeEach(() => {
	forms.submit = null;
});

let n = 0;
function rule(role: string, schema_name: string, actions: string[], field_mask: string[] = []): Permission {
	n++;
	return { id: `r${n}`, role, schema_name, actions, field_mask, created_at: '2026-01-01T00:00:00Z' } as Permission;
}

const wildcard = rule('editor', '*', ['read', 'update']);
const article = rule('editor', 'article', ['create'], ['notes']);
const rules = new RuleMatrix(() => ({
	permissions: [wildcard, article],
	schemas: [{ name: 'article' }, { name: 'page' }] as Schema[],
	flows: [{ id: 'f1', slug: 'sync', name: 'Sync' }],
}));

function setup(props: Record<string, unknown> = {}) {
	const ondelete = vi.fn();
	const view = render(RuleDrawer, { props: { rules, ondelete, ...props } as never });
	return { ...view, ondelete };
}

const ruleForm = () => document.body.querySelector('form#rule-form') as HTMLFormElement | null;

describe('RuleDrawer', () => {
	it('warns that a first rule for admin replaces its default on the resource', () => {
		const { component } = setup();
		flushSync(() => component.edit('admin', 'page'));
		expect(document.body.textContent).toContain('This rule replaces the default for admin on page');
		expect(document.body.textContent?.replace(/\s+/g, ' ')).toContain(
			'admin can use page by default. Once you save this rule, only the actions you choose apply there.',
		);
		cleanup();

		const editor = setup();
		flushSync(() => editor.component.edit('editor', 'article'));
		expect(document.body.textContent).not.toContain('This rule replaces the default');
	});

	it('stays closed until the page asks it to edit', () => {
		setup();
		expect(ruleForm()).toBeNull();
	});

	it('posts a stored rule with the field naming this drawer, its role, resource, actions and mask', () => {
		const { component } = setup();
		flushSync(() => component.edit('editor', 'article'));
		const sent = new FormData(ruleForm() as HTMLFormElement);
		expect(ruleForm()?.getAttribute('action')).toBe('?/upsert');
		expect(sent.get('drawer')).toBe('rule');
		expect(sent.get('role')).toBe('editor');
		expect(sent.get('schema_name')).toBe('article');
		expect(sent.getAll('actions')).toEqual(['create']);
		expect(sent.get('field_mask')).toBe('notes');
		expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
	});

	it('starts a new schema rule from the wildcard rule it replaces and warns what it replaces', () => {
		const { component } = setup();
		flushSync(() => component.edit('editor', 'page'));
		expect(new FormData(ruleForm() as HTMLFormElement).getAll('actions')).toEqual(['read', 'update']);
		expect(ruleForm()?.textContent).toContain('This rule replaces the wildcard rule on page');
		expect(screen.getByRole('button', { name: 'Create' })).toBeTruthy();
	});

	it('offers activate only on a flow resource', () => {
		const { component } = setup();
		flushSync(() => component.edit('editor', 'flow:sync'));
		expect(screen.getByRole('checkbox', { name: /Activate/ })).toBeTruthy();
		cleanup();
		const again = setup();
		flushSync(() => again.component.edit('editor', 'article'));
		expect(screen.queryByRole('checkbox', { name: /Activate/ })).toBeNull();
	});

	it('says the flows could not be read when a new resource is to be chosen', () => {
		const { component } = setup({ flowsFailed: true });
		flushSync(() => component.edit('editor', null));
		expect(ruleForm()?.textContent).toContain('Could not load flows');
		expect((screen.getByRole('button', { name: 'Create' }) as HTMLButtonElement).disabled).toBe(true);
	});

	it('shows the failure it is given first in its form', () => {
		const { component } = setup({ error: 'Could not save the rule. Try again.' });
		flushSync(() => component.edit('editor', 'article'));
		expect(ruleForm()?.firstElementChild?.textContent).toContain('Could not save the rule. Try again.');
	});

	it('hands a stored rule emptied of every grant to the page to delete', async () => {
		const reviewer = rule('reviewer', 'article', ['read']);
		const lone = new RuleMatrix(() => ({ permissions: [reviewer], schemas: [{ name: 'article' }] as Schema[] }));
		const { component, ondelete } = setup({ rules: lone });
		flushSync(() => component.edit('reviewer', 'article'));
		await fireEvent.click(screen.getByRole('checkbox', { name: /Read/ }));
		expect(ruleForm()?.textContent).toContain('This rule would do nothing');
		await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
		expect(ondelete).toHaveBeenCalledWith(reviewer);
	});

	it('closes on success and stays open on a failure, keeping the fields', async () => {
		const { component } = setup();
		flushSync(() => component.edit('editor', 'article'));
		const update = vi.fn(async () => {});
		await (await (forms.submit as Submit)({ cancel: () => {} }))({ result: { type: 'failure' }, update });
		await tick();
		expect(ruleForm()).toBeTruthy();
		expect(update).toHaveBeenCalledWith({ reset: false, navigate: false });
		await (await (forms.submit as Submit)({ cancel: () => {} }))({ result: { type: 'success' }, update });
		await vi.waitFor(() => expect(ruleForm()).toBeNull());
	});
});

describe('the actions a rule offers', () => {
	const WHY = 'Only an editor, an admin or a super admin can create, update or delete entries.';
	const ALL = ['Create', 'Read', 'Update', 'Delete'];
	const offered = () => ALL.filter((name) => screen.queryByRole('checkbox', { name: new RegExp(`^${name}`) }));
	const sent = () => new FormData(ruleForm() as HTMLFormElement).getAll('actions');

	function open(role: string, schema: string | null, permissions: Permission[] = []) {
		const matrix = new RuleMatrix(() => ({
			permissions,
			schemas: [{ name: 'article' }] as Schema[],
			flows: [{ id: 'f1', slug: 'sync', name: 'Sync' }],
		}));
		const view = setup({ rules: matrix });
		flushSync(() => view.component.edit(role, schema));
		return view;
	}

	it.each([
		['reviewer', 'article'],
		['reviewer', '*'],
		['viewer', 'article'],
	])('offers %s only read on %s and says why', (role, schema) => {
		open(role, schema);
		expect(offered()).toEqual(['Read']);
		expect(ruleForm()?.textContent).toContain(WHY);
	});

	it.each([
		['editor', 'article'],
		['admin', 'article'],
		['super_admin', 'article'],
		['@anonymous', 'article'],
		['site_member', 'article'],
		['reviewer', 'flow:sync'],
		['reviewer', 'flows'],
		['reviewer', 'reviews'],
		['reviewer', 'review:legal'],
	])('offers %s every action on %s', (role, schema) => {
		open(role, schema);
		expect(offered()).toEqual(ALL);
		expect(ruleForm()?.textContent).not.toContain(WHY);
	});

	it('shows a stored write action the role cannot use and lets it be removed', async () => {
		open('reviewer', 'article', [rule('reviewer', 'article', ['read', 'update'])]);
		expect(offered()).toEqual(['Read', 'Update']);
		expect(ruleForm()?.textContent).toContain(WHY);
		expect(sent()).toEqual(['read', 'update']);
		await fireEvent.click(screen.getByRole('checkbox', { name: /^Update/ }));
		expect(sent()).toEqual(['read']);
	});

	it('offers to delete a rule left with nothing once its write action is cleared', async () => {
		open('reviewer', 'article', [rule('reviewer', 'article', ['update'])]);
		await fireEvent.click(screen.getByRole('checkbox', { name: /^Update/ }));
		expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy();
	});

	it('leaves out of a new rule the write actions its wildcard rule holds', () => {
		open('reviewer', 'article', [rule('reviewer', '*', ['read', 'update'])]);
		expect(offered()).toEqual(['Read']);
		expect(sent()).toEqual(['read']);
		expect(ruleForm()?.textContent?.replace(/\s+/g, ' ')).toContain('The wildcard rule grants reviewer read.');
	});

	it('counts only the actions on offer when the chosen resource changes', async () => {
		open('reviewer', null, [rule('reviewer', 'flows', ['read'])]);
		await fireEvent.click(screen.getByRole('checkbox', { name: /^Create/ }));
		const picker = screen.getByRole('combobox', { name: /Resource/ });
		await fireEvent.focus(picker);
		await fireEvent.input(picker, { target: { value: 'article' } });
		await fireEvent.click([...document.querySelectorAll('[role="option"]')].find((o) => o.textContent?.trim() === 'article') as HTMLElement);
		expect(sent()).toEqual([]);
		expect(ruleForm()?.textContent).toContain('This rule would do nothing');
		expect((screen.getByRole('button', { name: 'Create' }) as HTMLButtonElement).disabled).toBe(true);
	});
});

describe('the entries a rule covers', () => {
	const OWN = 'Only entries this person owns';
	const PARENT = 'Only entries whose parent they can read';
	const ORGANIZATION = "Only entries of this person's organization";
	const schemas = [
		{
			name: 'task',
			with_owner: true,
			fields: [
				{ name: 'title', field_type: 'text' },
				{ name: 'project', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'project' },
				{ name: 'milestone', field_type: 'relation', relation_to: 'milestone' },
				{ name: 'tags', field_type: 'relation', relation_type: 'many_to_many', relation_to: 'tag' },
			],
		},
		{ name: 'page', fields: [{ name: 'title', field_type: 'text' }] },
		{ name: 'ticket', with_owner: true, with_organization: true, fields: [{ name: 'task', field_type: 'relation', relation_to: 'task' }] },
	] as unknown as Schema[];

	function open(role: string, schema: string, row_condition?: Record<string, string[]> | null, props: Record<string, unknown> = {}) {
		const stored = { ...rule(role, schema, ['read']), row_condition } as Permission;
		const matrix = new RuleMatrix(() => ({
			permissions: row_condition === undefined ? [] : [stored],
			schemas,
			flows: [{ id: 'f1', slug: 'sync', name: 'Sync' }],
		}));
		const view = setup({ rules: matrix, ...props });
		flushSync(() => view.component.edit(role, schema));
	}
	const posted = () => JSON.parse(String(new FormData(ruleForm() as HTMLFormElement).get('row_condition')));
	const box = (name: string) => screen.queryByRole('checkbox', { name: new RegExp(name) }) as HTMLInputElement | null;

	it.each([
		['the owner', { _owner: ['@me'] }, true, false],
		['the parent', { milestone: ['@parent'] }, false, true],
		['both', { _owner: ['@me'], project: ['@parent'] }, true, true],
		['none', null, false, false],
	])('shows a stored condition on %s and sends it back unchanged', (_what, condition, own, parent) => {
		open('editor', 'task', condition);
		expect(box(OWN)?.checked).toBe(own);
		expect(box(PARENT)?.checked).toBe(parent);
		expect(posted()).toEqual(condition);
	});

	it('sets a condition on a new rule and removes it again', async () => {
		open('editor', 'task');
		expect(posted()).toBeNull();
		await fireEvent.click(box(OWN) as HTMLInputElement);
		expect(posted()).toEqual({ _owner: ['@me'] });
		await fireEvent.click(box(PARENT) as HTMLInputElement);
		expect(posted()).toEqual({ _owner: ['@me'], project: ['@parent'] });
		await fireEvent.click(box(OWN) as HTMLInputElement);
		await fireEvent.click(box(PARENT) as HTMLInputElement);
		expect(posted()).toBeNull();
	});

	it.each([
		['the organization', { _org: ['@org'] }],
		['the owner or the organization', { _owner: ['@me'], _org: ['@org'] }],
		['all three', { _owner: ['@me'], _org: ['@org'], task: ['@parent'] }],
	])('shows a stored condition on %s and sends it back unchanged', (_what, condition) => {
		open('site_member', 'ticket', condition);
		expect(box(ORGANIZATION)?.checked).toBe(true);
		expect(box(OWN)?.checked).toBe('_owner' in condition);
		expect(box(PARENT)?.checked).toBe('task' in condition);
		expect(posted()).toEqual(condition);
	});

	it("offers an organization's entries only where the content type records one", async () => {
		open('editor', 'task', null);
		expect(box(ORGANIZATION)).toBeNull();
		cleanup();
		open('editor', 'ticket', null);
		await fireEvent.click(box(ORGANIZATION) as HTMLInputElement);
		expect(posted()).toEqual({ _org: ['@org'] });
		expect(ruleForm()?.textContent).toContain('Leave them all clear to cover every entry.');
	});

	it('keeps an organization limit in sight after the content type stops recording one', async () => {
		open('editor', 'task', { _org: ['@org'] });
		expect(ruleForm()?.textContent).toContain('this content type does not record organizations');
		await fireEvent.click(box(ORGANIZATION) as HTMLInputElement);
		expect(posted()).toBeNull();
	});

	const EVERY_MEMBER = "This rule covers every member's entries";
	it('warns that a member rule without a limit opens the entries of every member', async () => {
		open('site_member', 'task', null);
		expect(ruleForm()?.textContent).toContain('Applies only to accounts with no other role.');
		expect(ruleForm()?.textContent).toContain(EVERY_MEMBER);
		await fireEvent.click(box(OWN) as HTMLInputElement);
		expect(ruleForm()?.textContent).not.toContain(EVERY_MEMBER);
		await fireEvent.click(box(OWN) as HTMLInputElement);
		await fireEvent.click(screen.getByRole('checkbox', { name: /^Read/ }));
		await fireEvent.click(screen.getByRole('checkbox', { name: /^Create/ }));
		expect(ruleForm()?.textContent).not.toContain(EVERY_MEMBER);
	});

	it.each([
		['site_member', 'page'],
		['editor', 'task'],
	])('gives no such warning to %s on %s', (role, schema) => {
		open(role, schema, null);
		expect(ruleForm()?.textContent).not.toContain(EVERY_MEMBER);
	});

	it('follows only a belongs_to field', async () => {
		open('editor', 'task', { milestone: ['@parent'] });
		await fireEvent.click(screen.getByRole('combobox', { name: 'Parent field' }));
		expect(screen.getAllByRole('option').map((o) => o.textContent?.trim())).toEqual(['project', 'milestone']);
	});

	it('offers each limit only where the content type can have it', () => {
		open('editor', 'page', null);
		expect(box(OWN)).toBeNull();
		expect(box(PARENT)).toBeNull();
	});

	it('keeps a limit the content type no longer supports in sight, so it can be removed', async () => {
		open('editor', 'page', { _owner: ['@me'], gone: ['@parent'] });
		expect(posted()).toEqual({ _owner: ['@me'], gone: ['@parent'] });
		await fireEvent.click(box(OWN) as HTMLInputElement);
		await fireEvent.click(box(PARENT) as HTMLInputElement);
		expect(posted()).toBeNull();
	});

	it.each([
		['admin', 'task'],
		['@anonymous', 'task'],
		['editor', '*'],
		['editor', 'flow:sync'],
	])('offers no limit to %s on %s', (role, schema) => {
		open(role, schema, null);
		expect(box(OWN)).toBeNull();
		expect(box(PARENT)).toBeNull();
		expect(posted()).toBeNull();
	});

	it.each([
		['a rule for visitors', '@anonymous', 'task', { status: ['published', 'featured'], lang: ['en'] }, 'status is published or featured, and lang is en'],
		['a content type this tenant does not have', 'editor', 'elsewhere', { _owner: ['@me'], project: ['@parent'] }, 'the owner is this person, or project is a parent they can read'],
		['a content type elsewhere with an organization limit', 'editor', 'elsewhere', { _org: ['@org'] }, "the organization is this person's"],
		['a condition the form cannot express', 'editor', 'task', { title: ['draft'] }, 'title is draft'],
	])('says in words and keeps the condition of %s', (_what, role, schema, condition, words) => {
		open(role, schema, condition as unknown as Record<string, string[]>);
		const text = ruleForm()?.textContent?.replace(/\s+/g, ' ');
		expect(text).toContain(`Saving the rule keeps its limit to entries where ${words}.`);
		expect(text).not.toMatch(/@me|@parent|@org|_owner|_org/);
		expect(box(OWN)).toBeNull();
		expect(posted()).toEqual(condition);
	});

	const SHARED = 'This rule applies in every tenant';
	it.each([
		['editor', 'task', true, true],
		['editor', '*', true, true],
		['editor', 'task', false, false],
		['@anonymous', 'task', true, false],
		['editor', 'flow:sync', true, false],
	])('for %s on %s with several tenants %s, says it applies in every tenant: %s', (role, schema, manyTenants, said) => {
		open(role, schema, null, { manyTenants });
		expect(ruleForm()?.textContent?.includes(SHARED)).toBe(said);
	});
});
