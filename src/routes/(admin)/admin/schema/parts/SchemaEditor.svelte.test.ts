// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { flushSync, tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Schema } from '@lyeve-labs/client';
import type { Problem } from '#lib/schema/editor.ts';
import { DdlHistory } from './ddl-history.svelte';
import SchemaEditor from './SchemaEditor.svelte';
import { expectReachable, expectReadOnlyChoice } from '#lib/read-only.test-support.ts';
import { watchTransitions } from '#lib/transitions.test-support.ts';

// The console is served from the origin that routes the engine's API, so a
// copied request names this one rather than the engine's development port.
const state = vi.hoisted(() => ({ page: { url: new URL('https://cms.example.com/admin/schema') } }));
vi.mock('$app/state', () => state);

let teardown: (() => void) | undefined;
afterEach(() => {
	cleanup();
	teardown?.();
	teardown = undefined;
});

function posts(): Schema {
	return {
		name: 'posts',
		display_name: 'Posts',
		fields: [
			{ id: 'f-id', name: 'id', field_type: 'uid', required: true, unique: true, indexed: true, system: true },
			{ id: 'f-title', name: 'title', field_type: 'text', required: true, unique: false, indexed: false, localized: true },
		],
	};
}

/**
 * Renders the editor over a state object, the way the page binds it, so a
 * case reads every edit back from the schema it handed in.
 */
function setup(over: Record<string, unknown> = {}) {
	let ddl!: DdlHistory;
	// A case that sets up twice ends the first root before it builds the second.
	teardown?.();
	teardown = $effect.root(() => {
		ddl = new DdlHistory({ table: () => 'posts', isSuperAdmin: () => true, rowCounts: () => ({}) });
	});
	const onrename = vi.fn();
	const props = $state({
		schema: posts(),
		localizedCleared: {} as Record<string, string>,
		saved: posts() as Schema | null,
		schemas: [posts(), { name: 'authors', display_name: 'Authors', fields: [] }] as Schema[],
		canWrite: true,
		isNewSchema: false,
		dirty: false,
		saveError: '',
		problems: [] as Problem[],
		isSuperAdmin: false,
		ddl,
		onrename,
		...over,
	});
	render(SchemaEditor, { props });
	return { props, onrename };
}

describe('SchemaEditor', () => {
	// The tinted brand measures 3.79 to 1 on white and 3.39 on the raised
	// surface in the light theme, under the 4.5 a 14px name needs. The dashed
	// border is what marks the column as planned.
	it('says what each field type holds under its row', () => {
		setup();

		const row = document.querySelector('[data-field-row]') as HTMLElement;
		expect(row.textContent).toContain('Plain text of any length.');
	});

	it('shows the API path of a new content type while its machine name is typed', async () => {
		const { props } = setup({ schema: { name: 'notes', display_name: 'Notes', fields: [] }, saved: null, isNewSchema: true });

		expect(document.body.textContent).toContain('/api/v1/content/notes');
		props.schema.name = 'blog_posts';
		await tick();
		expect(document.body.textContent).toContain('/api/v1/content/blog_posts');
	});

	it('names a planned column in the full brand color', () => {
		setup({ schema: { name: 'notes', display_name: 'Notes', fields: [] }, saved: null, isNewSchema: true });
		const name = screen.getByText('id', { selector: 'span' });
		expect(name.classList).toContain('text-brand');
		expect(name.classList).not.toContain('text-brand/70');
	});

	it('adds a field and a typed relation to the schema it was handed', async () => {
		const { props } = setup();
		await fireEvent.click(screen.getByRole('button', { name: 'Add field' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Add relation' }));
		expect(props.schema.fields.map((f) => f.field_type)).toEqual(['uid', 'text', 'text', 'relation']);
		expect(props.schema.fields[3].relation_type).toBe('belongs_to');
	});

	it('marks a system field required only when it is, as an optional relation key is not', () => {
		const schema = posts();
		schema.fields.push(
			{ id: 'f-author', name: 'author', field_type: 'relation', relation_to: 'authors', relation_type: 'belongs_to', required: false, unique: false, indexed: false },
			{ id: 'f-author-id', name: 'author_id', field_type: 'uid', required: false, unique: false, indexed: true, system: true },
		);
		setup({ schema, saved: structuredClone(schema) });
		const noteOf = (name: string) => screen.getByText(name, { selector: 'span.text-brand' }).nextElementSibling?.textContent;
		expect(noteOf('id')).toBe('system, required, indexed');
		expect(noteOf('author_id')).toBe('system, indexed');
	});

	it('removes a user field and offers no remove on a system one', async () => {
		const { props } = setup();
		expect(screen.queryByRole('button', { name: 'Remove field id' })).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: 'Remove field title' }));
		expect(props.schema.fields.map((f) => f.name)).toEqual(['id']);
	});

	it('moves a saved table only through Rename, and holds Rename while there are edits', async () => {
		const { props, onrename } = setup();
		expect((screen.getByLabelText('Machine name') as HTMLInputElement).readOnly).toBe(true);
		await fireEvent.click(screen.getByRole('button', { name: /Rename/ }));
		expect(onrename).toHaveBeenCalledTimes(1);
		props.dirty = true;
		flushSync();
		expect((screen.getByRole('button', { name: /Rename/ }) as HTMLButtonElement).disabled).toBe(true);
	});

	it('takes the machine name of a new schema and shows its problem there', () => {
		setup({
			saved: null,
			isNewSchema: true,
			problems: [{ fieldId: null, target: 'schema-name', where: 'Machine name', message: 'Name the schema.' }],
		});
		const name = screen.getByLabelText('Machine name') as HTMLInputElement;
		expect(name.readOnly).toBe(false);
		expect(screen.getByText('Name the schema.')).toBeTruthy();
		expect(screen.queryByRole('button', { name: /Rename/ })).toBeNull();
	});

	it('announces a failed save in a live region that was already there', () => {
		const { props } = setup();
		const region = document.querySelector('[aria-live="assertive"]') as HTMLElement;
		expect(region.textContent?.trim()).toBe('');
		props.saveError = 'The schema could not be saved.';
		flushSync();
		expect(screen.getByTestId('save-error').textContent).toContain('The schema could not be saved.');
	});

	it('names each transport control by id and hint, and stores only what was narrowed', async () => {
		const { props } = setup();
		await fireEvent.click(screen.getByRole('button', { name: /Table settings/ }));
		const group = document.getElementById('transport-rest') as HTMLElement;
		expect(group.getAttribute('role')).toBe('radiogroup');
		expect(document.getElementById(group.getAttribute('aria-describedby') ?? '')?.textContent).toBe('The content API.');
		await fireEvent.click(within(group).getByRole('radio', { name: 'Read only' }));
		expect(props.schema.transports).toEqual({ rest: 'r' });
		await fireEvent.click(within(group).getByRole('radio', { name: 'Read and write' }));
		expect(props.schema.transports).toBeUndefined();
	});

	it('marks the schema for public delivery, and stores no mark once it is cleared', async () => {
		const { props } = setup();
		await fireEvent.click(screen.getByRole('button', { name: /Table settings/ }));
		const box = screen.getByRole('checkbox', { name: 'Serve on public delivery' });
		await fireEvent.click(box);
		expect(props.schema.public_delivery).toBe(true);
		await fireEvent.click(box);
		expect(props.schema.public_delivery).toBeUndefined();
	});

	const owner = () => screen.getByRole('checkbox', { name: 'Record the owner of each entry' }) as HTMLInputElement;
	const organization = () => screen.getByRole('checkbox', { name: 'Record the organization of each entry' }) as HTMLInputElement;
	const delivery = () => screen.getByRole('checkbox', { name: 'Serve on public delivery' }) as HTMLInputElement;
	const openSettings = () => fireEvent.click(screen.getByRole('button', { name: /Table settings/ }));

	it('records an owner on a type made here, which opens the organization setting and closes public delivery', async () => {
		const { props } = setup();
		await openSettings();
		expect([owner().disabled, organization().disabled, delivery().disabled]).toEqual([false, true, false]);
		await fireEvent.click(owner());
		expect(props.schema.with_owner).toBe(true);
		expect([owner().disabled, organization().disabled, delivery().disabled]).toEqual([false, false, true]);
		await fireEvent.click(owner());
		expect(props.schema.with_owner).toBeUndefined();
		expect('with_owner' in JSON.parse(JSON.stringify(props.schema))).toBe(false);
	});

	it('says entries saved before have no owner, only where such entries can exist', async () => {
		const note = 'Entries saved before you turn this on have no owner';
		setup();
		await openSettings();
		expect(document.body.textContent).toContain(note);
		cleanup();
		setup({ schema: { ...posts(), with_owner: true }, saved: { ...posts(), with_owner: true } });
		await openSettings();
		expect(owner().checked).toBe(true);
		expect(document.body.textContent).not.toContain(note);
		cleanup();
		setup({ schema: { name: 'notes', display_name: 'Notes', fields: [] }, saved: null, isNewSchema: true });
		expect(owner().disabled).toBe(false);
		expect(document.body.textContent).not.toContain(note);
	});

	it('keeps the owner while the organization setting needs it, and says what to turn off first', async () => {
		const reason = 'Stop recording the organization of each entry before you turn this off.';
		const { props } = setup({ schema: { ...posts(), with_owner: true, with_organization: true } });
		await openSettings();
		expect(owner().disabled).toBe(true);
		expect(document.body.textContent).toContain(reason);
		await fireEvent.click(organization());
		expect(owner().disabled).toBe(false);
		expect(document.body.textContent).not.toContain(reason);
		await fireEvent.click(owner());
		expect(props.schema.with_owner).toBeUndefined();
	});

	it('does not offer an owner on a type on public delivery until that is turned off', async () => {
		const reason = 'Not available while this content type is on public delivery';
		setup({ schema: { ...posts(), public_delivery: true } });
		await openSettings();
		expect(owner().disabled).toBe(true);
		expect(document.body.textContent).toContain(reason);
		await fireEvent.click(delivery());
		expect(owner().disabled).toBe(false);
		expect(document.body.textContent).not.toContain(reason);
	});

	it('offers the organization setting once a type keeps an owner, and stores no mark once it is cleared', async () => {
		const setting = { name: 'Record the organization of each entry' };
		setup();
		await fireEvent.click(screen.getByRole('button', { name: /Table settings/ }));
		expect((screen.getByRole('checkbox', setting) as HTMLInputElement).disabled).toBe(true);
		expect(document.body.textContent).toContain('Record the owner of each entry first.');
		cleanup();
		const { props } = setup({ schema: { ...posts(), with_owner: true }, saved: { ...posts(), with_owner: true } });
		await fireEvent.click(screen.getByRole('button', { name: /Table settings/ }));
		const box = screen.getByRole('checkbox', setting);
		expect(document.body.textContent).not.toContain('Record the owner of each entry first.');
		expect(document.body.textContent).toContain('Entries saved before you turn this on belong to no organization.');
		await fireEvent.click(box);
		expect(props.schema.with_organization).toBe(true);
		await fireEvent.click(box);
		expect(props.schema.with_organization).toBeUndefined();
	});

	it('lets a mark the type can no longer use be cleared, and offers it no other way', async () => {
		const cases = [
			{ name: 'Record the organization of each entry', on: { with_organization: true } },
			{ name: 'Serve on public delivery', on: { with_owner: true, public_delivery: true } },
			{ name: 'Record the owner of each entry', on: { with_owner: true, public_delivery: true } },
		];
		for (const { name, on } of cases) {
			setup({ schema: { ...posts(), ...on } });
			await fireEvent.click(screen.getByRole('button', { name: /Table settings/ }));
			const box = screen.getByRole('checkbox', { name }) as HTMLInputElement;
			expect(box.disabled).toBe(false);
			await fireEvent.click(box);
			cleanup();
		}
	});

	it('does not offer public delivery on a type whose entries belong to their owners, and says why', async () => {
		setup({ schema: { ...posts(), with_owner: true } });
		await fireEvent.click(screen.getByRole('button', { name: /Table settings/ }));
		expect((screen.getByRole('checkbox', { name: 'Serve on public delivery' }) as HTMLInputElement).disabled).toBe(true);
		expect(document.body.textContent).toContain('each entry of this content type belongs to its owner');
	});

	it('warns that public delivery serves every entry of a schema without draft and publish', async () => {
		const warning = /public delivery serves every entry/;
		setup({ schema: { ...posts(), public_delivery: true } });
		await fireEvent.click(screen.getByRole('button', { name: /Table settings/ }));
		expect(screen.getByText(warning)).toBeTruthy();
		cleanup();
		setup({ schema: { ...posts(), public_delivery: true, with_draft_publish: true } });
		await fireEvent.click(screen.getByRole('button', { name: /Table settings/ }));
		expect(screen.queryByText(warning)).toBeNull();
		cleanup();
		setup({ schema: posts() });
		await fireEvent.click(screen.getByRole('button', { name: /Table settings/ }));
		expect(screen.queryByText(warning)).toBeNull();
	});

	it('marks a field private, and offers no private box on a system field', async () => {
		const { props } = setup();
		expect(screen.queryByRole('checkbox', { name: 'Private, id' })).toBeNull();
		const box = screen.getByRole('checkbox', { name: 'Private, title' });
		await fireEvent.click(box);
		expect(props.schema.fields[1].private).toBe(true);
		await fireEvent.click(box);
		expect(props.schema.fields[1].private).toBeUndefined();
	});

	it('marks a field No AI, and offers no No AI box on a system field', async () => {
		const { props } = setup();
		expect(screen.queryByRole('checkbox', { name: 'No AI, id' })).toBeNull();
		const box = screen.getByRole('checkbox', { name: 'No AI, title' });
		await fireEvent.click(box);
		expect(props.schema.fields[1].no_ai).toBe(true);
		await fireEvent.click(box);
		expect(props.schema.fields[1].no_ai).toBeUndefined();
	});

	it('writes help text into the field, capped at 500 characters, and stores none when it is emptied', async () => {
		const { props } = setup();
		expect(screen.queryByRole('button', { name: 'Help text, id' })).toBeNull();
		const toggle = screen.getByRole('button', { name: 'Help text and options, title' });
		expect(toggle.getAttribute('aria-expanded')).toBe('false');
		await fireEvent.click(toggle);
		expect(toggle.getAttribute('aria-expanded')).toBe('true');
		const input = screen.getByLabelText('Help text') as HTMLInputElement;
		expect(input.maxLength).toBe(500);
		await fireEvent.input(input, { target: { value: 'One sentence a reader understands.' } });
		expect(props.schema.fields[1].help_text).toBe('One sentence a reader understands.');
		await fireEvent.input(input, { target: { value: '' } });
		expect(props.schema.fields[1].help_text).toBeUndefined();
	});

	it('shows the help text a saved field already has', async () => {
		const schema = posts();
		schema.fields[1].help_text = 'At most 120 characters.';
		setup({ schema });
		await fireEvent.click(screen.getByRole('button', { name: 'Help text and options, title' }));
		expect((screen.getByLabelText('Help text') as HTMLInputElement).value).toBe('At most 120 characters.');
	});

	it('says a relation into a schema that is not public is not served on public delivery', () => {
		const note = 'Public delivery does not serve this relation until Authors is public too.';
		const withRelation = (): Schema => {
			const schema = { ...posts(), public_delivery: true };
			schema.fields.push({ id: 'f-author', name: 'author', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'authors', required: false, unique: false, indexed: false });
			return schema;
		};
		setup({ schema: withRelation() });
		expect(screen.getByText(note)).toBeTruthy();
		cleanup();
		setup({ schema: withRelation(), schemas: [posts(), { name: 'authors', display_name: 'Authors', fields: [], public_delivery: true }] });
		expect(screen.queryByText(note)).toBeNull();
		cleanup();
		setup({ schema: { ...withRelation(), public_delivery: undefined } });
		expect(screen.queryByText(note)).toBeNull();
	});

	it('ties a relation kind problem to its radio group', () => {
		const schema = posts();
		schema.fields.push({ id: 'f-rel', name: 'parent', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'posts', required: false, unique: false, indexed: false });
		setup({
			schema,
			problems: [{ fieldId: 'f-rel', target: 'relation-type-f-rel', where: 'parent', message: 'The kind is wrong here.' }],
		});
		const group = document.getElementById('relation-type-f-rel') as HTMLElement;
		expect(group.getAttribute('role')).toBe('radiogroup');
		expect(document.getElementById(group.getAttribute('aria-describedby') ?? '')?.textContent).toBe('The kind is wrong here.');
	});

	it('records why a localized mark was cleared when the type can no longer carry it', async () => {
		const { props } = setup();
		await fireEvent.click(screen.getByRole('combobox', { name: 'Type, title' }));
		await fireEvent.click(screen.getByRole('option', { name: 'number' }));
		expect(props.schema.fields[1].localized).not.toBe(true);
		expect(props.localizedCleared['f-title']).toBeTruthy();
		expect(screen.getByText(/No longer translated per locale\./)).toBeTruthy();
	});

	it('gives a decimal a precision and a scale inside the engine bounds, and drops both on another type', async () => {
		const { props } = setup();
		await fireEvent.click(screen.getByRole('combobox', { name: 'Type, title' }));
		await fireEvent.click(screen.getByRole('option', { name: 'decimal' }));
		const precision = screen.getByLabelText('Precision') as HTMLInputElement;
		const scale = screen.getByLabelText('Scale') as HTMLInputElement;
		expect(precision.value).toBe('18');
		expect(scale.value).toBe('2');
		expect(precision.min).toBe('1');
		expect(precision.max).toBe('38');

		await fireEvent.input(precision, { target: { value: '50' } });
		expect(props.schema.fields[1].precision).toBe(38);
		await fireEvent.input(scale, { target: { value: '40' } });
		expect(props.schema.fields[1].scale).toBe(30);
		await fireEvent.input(scale, { target: { value: '4' } });
		await fireEvent.input(precision, { target: { value: '4' } });
		expect(props.schema.fields[1].precision).toBe(4);
		expect(props.schema.fields[1].scale).toBe(4);

		await fireEvent.click(screen.getByRole('combobox', { name: 'Type, title' }));
		await fireEvent.click(screen.getByRole('option', { name: 'text' }));
		expect('precision' in props.schema.fields[1]).toBe(false);
		expect('scale' in props.schema.fields[1]).toBe(false);
		expect(screen.queryByLabelText('Precision')).toBeNull();
	});

	it('leaves the scale alone while a precision is typed one digit at a time', async () => {
		const schema = posts();
		schema.fields[1] = { ...schema.fields[1], field_type: 'decimal', precision: 10, scale: 4, localized: undefined };
		const { props } = setup({ schema });
		const precision = screen.getByLabelText('Precision') as HTMLInputElement;
		await fireEvent.input(precision, { target: { value: '2' } });
		await fireEvent.input(precision, { target: { value: '20' } });
		expect(props.schema.fields[1].precision).toBe(20);
		expect(props.schema.fields[1].scale).toBe(4);
	});

	it('shows the value it stored after bringing a typed one inside the bounds', async () => {
		const schema = posts();
		schema.fields[1] = { ...schema.fields[1], field_type: 'decimal', precision: 38, scale: 30, localized: undefined };
		const { props } = setup({ schema });
		const precision = screen.getByLabelText('Precision') as HTMLInputElement;
		const scale = screen.getByLabelText('Scale') as HTMLInputElement;
		precision.value = '50';
		await fireEvent.input(precision);
		scale.value = '45';
		await fireEvent.input(scale);
		await tick();
		expect(props.schema.fields[1].precision).toBe(38);
		expect(precision.value).toBe('38');
		expect(props.schema.fields[1].scale).toBe(30);
		expect(scale.value).toBe('30');
	});

	it('steps from the stored value after bringing a typed one inside the bounds', async () => {
		const schema = posts();
		schema.fields[1] = { ...schema.fields[1], field_type: 'decimal', precision: 38, scale: 2, localized: undefined };
		const { props } = setup({ schema });
		const precision = screen.getByLabelText('Precision') as HTMLInputElement;
		precision.value = '50';
		await fireEvent.input(precision);
		await tick();
		const box = precision.closest('[data-field]') as HTMLElement;
		await fireEvent.click(within(box).getByRole('button', { name: 'Decrease precision' }));
		expect(props.schema.fields[1].precision).toBe(37);
		expect(precision.value).toBe('37');
	});

	it('shows an omitted scale as the precision when the precision is below 2', () => {
		const schema = posts();
		schema.fields[1] = { ...schema.fields[1], field_type: 'decimal', precision: 1, localized: undefined };
		setup({ schema });
		expect((screen.getByLabelText('Scale') as HTMLInputElement).value).toBe('1');
	});

	it('says what precision and scale mean in their hints', () => {
		const schema = posts();
		schema.fields[1] = { ...schema.fields[1], field_type: 'decimal', precision: 10, scale: 2, localized: undefined };
		setup({ schema });
		expect(screen.getByText('The most digits a value can have, from 1 to 38.')).toBeTruthy();
		expect(screen.getByText('How many of those digits come after the decimal point, from 0 to 10.')).toBeTruthy();
	});

	it('shows the scale problem on the scale box', () => {
		const schema = posts();
		schema.fields[1] = { ...schema.fields[1], field_type: 'decimal', precision: 2, scale: 4, localized: undefined };
		setup({
			schema,
			problems: [{ fieldId: 'f-title', target: 'decimal-scale-f-title', where: 'Field title', message: 'Enter a scale of at most 2.' }],
		});
		const scale = screen.getByLabelText('Scale') as HTMLInputElement;
		expect(scale.getAttribute('aria-invalid')).toBe('true');
		expect(screen.getByText('Enter a scale of at most 2.')).toBeTruthy();
	});

	it('finds the integer row, not number, when the type search reads int', async () => {
		setup();
		await fireEvent.click(screen.getByRole('combobox', { name: 'Type, title' }));
		const search = screen.getByPlaceholderText('Search');
		await fireEvent.input(search, { target: { value: 'int' } });
		const names = screen.getAllByRole('option').map((o) => o.textContent?.trim());
		expect(names).toContain('integer');
		expect(names).not.toContain('number');
	});

	it('offers no write to a role that cannot write', () => {
		setup({ canWrite: false });
		expect(screen.queryByRole('button', { name: 'Add field' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Remove field title' })).toBeNull();
		expect(screen.queryByRole('button', { name: /Rename/ })).toBeNull();
	});

	it('shows a saved table its API, and its history to a super admin only', () => {
		setup();
		expect(screen.getByRole('tab', { name: 'API' })).toBeTruthy();
		expect(screen.queryByRole('tab', { name: /History/ })).toBeNull();
		cleanup();
		setup({ isSuperAdmin: true });
		expect(screen.getByRole('tab', { name: /History/ })).toBeTruthy();
	});

	it('reads the history when its tab is first chosen', async () => {
		const { props } = setup({ isSuperAdmin: true });
		const submit = vi.fn();
		props.ddl.form = { requestSubmit: submit } as unknown as HTMLFormElement;
		expect(submit).not.toHaveBeenCalled();
		await fireEvent.click(screen.getByRole('tab', { name: /History/ }));
		expect(submit).toHaveBeenCalledTimes(1);
		expect(screen.getByTestId('schema-history')).toBeTruthy();
	});

	it('stops asking for the history once another tab is chosen', async () => {
		// The page keeps one history reader for every type it opens, so a reader
		// left open would fetch each later type's history on its definition.
		const { props } = setup({ isSuperAdmin: true });
		await fireEvent.click(screen.getByRole('tab', { name: /History/ }));
		expect(props.ddl.open).toBe(true);
		await fireEvent.click(screen.getByRole('tab', { name: 'Definition' }));
		expect(props.ddl.open).toBe(false);
	});

	it('keeps the relation help on the Definition tab and the routes on the API tab', async () => {
		setup();
		expect(screen.getByRole('button', { name: /How relations work/ })).toBeTruthy();
		expect(screen.queryByText(/^\/api\/v1\/content\/posts/)).toBeNull();
		await fireEvent.click(screen.getByRole('tab', { name: 'API' }));
		expect(screen.queryByRole('button', { name: /How relations work/ })).toBeNull();
		expect(screen.getAllByText(/^\/api\/v1\/content\/posts/).length).toBeGreaterThan(0);
	});

	// Opening a type from the rail builds the whole editor in one update, so
	// a folded block that drew its controls while shut cost that click its
	// controls for nothing.
	it('builds the table settings of a saved type when they first open', async () => {
		setup();
		const trigger = screen.getByRole('button', { name: /Table settings/ });
		const panel = document.getElementById(trigger.getAttribute('aria-controls')!)!;
		expect(panel.querySelector('*')).toBeNull();

		await fireEvent.click(trigger);
		expect(within(panel).getByRole('checkbox', { name: 'Draft and publish' })).toBeTruthy();
		expect(within(panel).getByRole('checkbox', { name: 'Serve on public delivery' })).toBeTruthy();

		// Folding it keeps what it built, so the block eases shut as it eased open.
		await fireEvent.click(trigger);
		expect(panel.inert).toBe(true);
		expect(within(panel).getByRole('checkbox', { name: 'Draft and publish' })).toBeTruthy();
	});

	it('builds the relation guide when it first opens', async () => {
		setup();
		const trigger = screen.getByRole('button', { name: /How relations work/ });
		const panel = document.getElementById(trigger.getAttribute('aria-controls')!)!;
		expect(panel.querySelector('*')).toBeNull();

		await fireEvent.click(trigger);
		expect(within(panel).getByRole('table')).toBeTruthy();
	});

	// The table scrolls sideways at 390px and holds nothing focusable, so the
	// box itself has to take focus for a keyboard to scroll it (SC 2.1.1).
	it('lets a keyboard reach the relation guide table where it scrolls', async () => {
		setup();
		const trigger = screen.getByRole('button', { name: /How relations work/ });
		const panel = document.getElementById(trigger.getAttribute('aria-controls')!)!;

		await fireEvent.click(trigger);
		const box = within(panel).getByRole('region', { name: 'How relations work' });
		expect(box.getAttribute('tabindex')).toBe('0');
		expect(box.contains(within(panel).getByRole('table'))).toBe(true);
	});

	it('draws no tabs for a table that is not saved yet', () => {
		setup({ saved: null, isNewSchema: true });
		expect(screen.queryByRole('tablist')).toBeNull();
		expect(screen.getByRole('button', { name: /How relations work/ })).toBeTruthy();
	});

	it('turns on draft and publish for a new content type', async () => {
		const { props } = setup({ schema: { name: 'notes', display_name: 'Notes', fields: [] }, saved: null, isNewSchema: true });
		const box = screen.getByRole('checkbox', { name: 'Draft and publish' });
		expect((box as HTMLInputElement).checked).toBe(false);
		expect(box.getAttribute('aria-describedby')).toBeTruthy();
		const hint = document.getElementById(box.getAttribute('aria-describedby')!.split(' ')[0])!;
		expect(hint.textContent).toBe('Entries can be saved as drafts. Only published entries are served.');
		await fireEvent.click(box);
		expect(props.schema.with_draft_publish).toBe(true);
	});

	// The engine adds the status column with a default of published, so the
	// entries a type already holds stay served when drafts are turned on.
	it('says entries already saved stay published when drafts are turned on later', async () => {
		const { props } = setup();
		await fireEvent.click(screen.getByRole('button', { name: /Table settings/ }));
		const box = screen.getByRole('checkbox', { name: 'Draft and publish' });
		const hint = document.getElementById(box.getAttribute('aria-describedby')!.split(' ')[0])!;
		expect(hint.textContent).toBe('Entries can be saved as drafts. Only published entries are served. Entries already saved stay published.');
		await fireEvent.click(box);
		expect(props.schema.with_draft_publish).toBe(true);
	});

	// Turning drafts off drops the status column, and every draft is served.
	it('keeps draft and publish on for a saved type that has it', async () => {
		const withDrafts = { ...posts(), with_draft_publish: true };
		setup({ schema: withDrafts, saved: { ...withDrafts } });
		await fireEvent.click(screen.getByRole('button', { name: /Table settings/ }));
		const box = screen.getByRole('checkbox', { name: 'Draft and publish' }) as HTMLInputElement;
		expect(box.checked).toBe(true);
		expectReachable(box);
		expect(box.getAttribute('aria-readonly')).toBe('true');
		await fireEvent.click(box);
		expect(box.checked).toBe(true);
		const hint = document.getElementById(box.getAttribute('aria-describedby')!.split(' ')[0])!;
		expect(hint.textContent).toBe('Turning this off would serve every draft.');
	});

	// The row shows a route and the button copies a curl command built from
	// it, so the button's own words say what it copies, and its description
	// names the route that sets it apart from the other rows.
	it('says on each route row that its copy button copies a curl command', async () => {
		setup();
		await fireEvent.click(screen.getByRole('tab', { name: 'API' }));
		const copies = screen.getAllByRole('button', { name: 'curl' });
		expect(copies.length).toBeGreaterThan(1);
		for (const b of copies) expect(b.textContent).toContain('curl');
		expect(screen.getByRole('button', { name: 'curl', description: /^Copy a curl request for POST / })).toBeTruthy();
	});

	it('copies a request to the page origin that sends an API key', async () => {
		const writeText = vi.fn(async (_text: string) => {});
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		setup();
		await fireEvent.click(screen.getByRole('tab', { name: 'API' }));
		expect(screen.getByRole('tabpanel', { name: 'API' }).textContent).toContain('Reads need an API key');
		expect(screen.getByRole('tabpanel', { name: 'API' }).textContent?.replace(/\s+/g, ' ')).toContain(
			'An editor key also needs an access rule on the Permissions page.',
		);
		await fireEvent.click(
			screen.getByRole('button', { name: 'curl', description: 'Copy a curl request for GET /api/v1/content/posts/{id}' }),
		);
		await tick();
		const curl = writeText.mock.calls[0][0];
		expect(curl).toContain(`'https://cms.example.com/api/v1/content/posts/<id>'`);
		expect(curl).toContain(`-H "X-API-Key: $LYEVE_API_KEY"`);
	});
});

/*
 * The headings are a row of their own above the field rows, so each heading
 * stands over its column only when every row lays out the same fixed widths
 * after the name. jsdom draws no layout, so the case compares the width each
 * row gives its columns, in order.
 */
describe('SchemaEditor column headings', () => {
	/** The fixed width of each cell after the stretching name, sr-only labels skipped. */
	function widths(cells: Element[]): string[] {
		const after = cells.slice(cells.findIndex((c) => c.classList.contains('flex-1')) + 1);
		return after
			.filter((c) => !c.classList.contains('sr-only'))
			.map((c) => [...c.classList].find((k) => /^(@xl:)?w-/.test(k))?.replace('@xl:', '') ?? 'none');
	}

	function header(): HTMLElement {
		return screen.getByText('Field', { selector: 'span' }).parentElement as HTMLElement;
	}

	/** The cells of the editable row for one field, the name input first. */
	function fieldRow(name: string): Element[] {
		const input = screen.getByDisplayValue(name);
		const cells = input.closest('.flex-wrap') as HTMLElement;
		return [...cells.children];
	}

	function lockedRow(name: string): Element[] {
		const row = screen.getByText(name, { selector: 'span.text-brand' }).closest('.rounded-lg') as HTMLElement;
		return [...row.children];
	}

	it('names every column a field row has, the translation, private, No AI and read-only boxes included', () => {
		setup();
		const names = [...header().children].map((c) => c.textContent?.trim()).filter(Boolean);
		expect(names).toEqual(['Field', 'Type', 'Req', 'Idx', 'i18n', 'Private', 'No AI', 'Read-only']);
	});

	it('gives the headings, a system row and a field row the same columns', () => {
		setup();
		const heads = widths([...header().children]);
		expect(widths(fieldRow('title'))).toEqual(heads);
		expect(widths(lockedRow('id'))).toEqual(heads);
	});

	/*
	 * The editor sits beside the navigation and the schema list, so a window
	 * wide enough for the sm: breakpoint can leave the editor too narrow for
	 * one line of columns. The rows then wrap under headings that stayed on one
	 * line. The headings and the rows' fixed widths have to follow the width of
	 * the list they sit in, through one container breakpoint.
	 */
	it('switches the headings and the row columns on the list width, not the window', () => {
		setup();
		const head = header();
		expect(head.parentElement?.classList.contains('@container')).toBe(true);
		expect(head.classList.contains('@xl:flex')).toBe(true);
		const variants = [...fieldRow('title'), ...lockedRow('id')]
			.flatMap((c) => [...c.classList])
			.filter((k) => /^[a-z@0-9]+:(w-|block|hidden|justify-)/.test(k))
			.map((k) => k.split(':')[0]);
		expect(variants.length).toBeGreaterThan(0);
		expect(new Set(variants)).toEqual(new Set(['@xl']));
	});

	it('keeps the columns in place for a reader who cannot remove a field', () => {
		setup({ canWrite: false });
		const heads = widths([...header().children]);
		expect(widths(fieldRow('title'))).toEqual(heads);
	});
});

describe('SchemaEditor for a role that cannot write', () => {
	/** A type whose rows draw every kind of control the editor has. */
	function full(): Schema {
		const s = posts();
		const flags = { required: false, unique: false, indexed: false };
		s.with_owner = true;
		s.with_draft_publish = true;
		s.with_localization = true;
		s.fields[1] = { ...s.fields[1], options: ['new', 'used'], help_text: 'Shown on the card.' };
		s.fields.push(
			{ id: 'f-price', name: 'price', field_type: 'decimal', precision: 10, scale: 2, ...flags },
			{ id: 'f-slug', name: 'slug', field_type: 'slug' as Schema['fields'][number]['field_type'], source: 'title', ...flags },
			{ id: 'f-author', name: 'author', field_type: 'relation', relation_to: 'authors', relation_type: 'has_many', relation_fk_name: 'post_id', ...flags },
			{ id: 'f-size', name: 'size', field_type: 'json', fields: [{ name: 'unit', field_type: 'text', required: true, options: ['cm', 'in'] }], ...flags } as Schema['fields'][number],
		);
		s.indexes = [{ fields: ['title', 'price'], unique: true }];
		return s;
	}

	async function openAll(schema = full()) {
		const { props } = setup({ schema, saved: JSON.parse(JSON.stringify(schema)), canWrite: false });
		await fireEvent.click(screen.getByRole('button', { name: 'Table settings' }));
		await fireEvent.click(screen.getByRole('button', { name: /, title$/, expanded: false }));
		return { props, group: screen.getByRole('group', { name: /Definition of Posts/ }) };
	}

	it('leaves each value in reach of the keyboard, but for number boxes and choices that do not apply', async () => {
		const { group } = await openAll();
		const controls = [...within(group).getAllByRole('textbox'), ...within(group).getAllByRole('combobox'), ...within(group).getAllByRole('checkbox')];
		const off = (c: HTMLElement) => c.hasAttribute('disabled');
		for (const control of controls.filter((c) => !off(c))) {
			expectReachable(control);
			expect((control as HTMLInputElement).readOnly === true || control.getAttribute('aria-readonly') === 'true', control.id).toBe(true);
		}
		const names = controls.filter(off).map((c) => c.getAttribute('aria-label') ?? (c as HTMLInputElement).labels?.[0]?.textContent?.trim());
		expect(names.map((n) => n?.match(/^Serve on public delivery|^[^.]*/)?.[0])).toEqual([
			'Serve on public delivery',
			'Translated per locale, price',
			'Translated per locale, slug',
			'Required, author',
			'Indexed, author',
			'Translated per locale, author',
			'Read-only, author',
			'Indexed, size',
			'Translated per locale, size',
		]);
		expect((screen.getByLabelText('Precision') as HTMLInputElement).disabled).toBe(true);
		expect((screen.getByLabelText('Scale') as HTMLInputElement).disabled).toBe(true);
	});

	it('leaves a recorded owner in reach while the organization holds it on', async () => {
		await openAll({ ...full(), with_organization: true });
		for (const name of [/^Record the owner/, /^Record the organization/]) {
			const box = screen.getByRole('checkbox', { name }) as HTMLInputElement;
			expect(box.checked).toBe(true);
			expectReachable(box);
			expect(box.getAttribute('aria-readonly')).toBe('true');
		}
	});

	it('disables the owner box of a type on public delivery that records no owner', async () => {
		await openAll({ ...posts(), public_delivery: true } as Schema);
		const owner = screen.getByRole('checkbox', { name: /^Record the owner/ }) as HTMLInputElement;
		expect([owner.checked, owner.disabled]).toEqual([false, true]);
	});

	it.each([
		['with most settings on', full],
		['with no setting on', posts],
	])('changes nothing when each control of a type %s is clicked and typed in', async (_, type) => {
		const { props, group } = await openAll(type());
		const before = JSON.stringify(props.schema);
		for (const box of within(group).getAllByRole('checkbox')) await fireEvent.click(box);
		for (const box of within(group).getAllByRole('combobox')) {
			await fireEvent.click(box);
			await fireEvent.keyDown(box, { key: 'ArrowDown' });
			expect(screen.queryAllByRole('option')).toHaveLength(0);
		}
		for (const choice of within(group).getAllByRole('radiogroup')) await expectReadOnlyChoice(choice);
		for (const box of within(group).getAllByRole('textbox')) {
			await fireEvent.focus(box);
			await fireEvent.blur(box);
		}
		expect(JSON.stringify(props.schema)).toBe(before);
	});

	it('lists the fields of an index in order, with nothing to move, remove or add', async () => {
		await openAll();
		const index = screen.getByTestId('index-0');
		const list = within(index).getByRole('list', { name: 'Fields of index 1' });
		expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['title', 'price']);
		expect(within(index).queryByRole('button')).toBeNull();
		expect(within(index).queryByRole('combobox')).toBeNull();
	});
});

describe('SchemaEditor remove control', () => {
	it('changes color on the fast rung that a color change takes', () => {
		setup();
		const remove = screen.getByRole('button', { name: 'Remove field title' });
		expect(remove.classList).toContain('transition-colors');
		expect(remove.classList).not.toContain('duration-base');
	});
});

describe('SchemaEditor rows drawn after the first paint', () => {
	function many(): Schema {
		const s = posts();
		for (const name of ['sku', 'price', 'stock', 'color']) {
			s.fields.push({ id: `f-${name}`, name, field_type: 'text', required: false, unique: false, indexed: false });
		}
		return s;
	}

	it('draws only the rows it is given, and nothing that follows them until every row is drawn', () => {
		const { props } = setup({ schema: many(), saved: many(), drawnRows: 2 });
		expect(document.querySelectorAll('[data-field-row]')).toHaveLength(2);
		expect(screen.queryByRole('button', { name: 'Add field' })).toBeNull();
		expect(screen.queryByTestId('schema-indexes')).toBeNull();
		expect(screen.queryByRole('button', { name: 'How relations work' })).toBeNull();

		Object.assign(props, { drawnRows: Number.POSITIVE_INFINITY });
		flushSync();
		const names = [...document.querySelectorAll<HTMLInputElement>('[data-field-row] input[aria-label="Field name"]')].map((i) => i.value);
		expect(names).toEqual(['title', 'sku', 'price', 'stock', 'color']);
		expect(screen.getByRole('button', { name: 'Add field' })).toBeTruthy();
		expect(screen.getByTestId('schema-indexes')).toBeTruthy();
		expect(screen.getByRole('button', { name: 'How relations work' })).toBeTruthy();
	});

	it.each([
		['a reader, with no Tab stop on the list or a row', false, -1],
		['a writer, with a Tab stop on each to move it from', true, 0],
	])('gives the list and every row its role for %s', (_, canWrite, stop) => {
		const { props } = setup({ schema: many(), saved: many(), drawnRows: 2, canWrite });
		Object.assign(props, { drawnRows: Number.POSITIVE_INFINITY });
		flushSync();
		const rows = [...document.querySelectorAll('[data-field-row]')];
		expect(rows.map((r) => r.getAttribute('role'))).toEqual(Array(5).fill('listitem'));
		const list = rows[0].parentElement as HTMLElement;
		expect(list.getAttribute('role')).toBe('list');
		for (const el of [list, ...rows]) expect((el as HTMLElement).tabIndex).toBe(stop);
	});

	it('draws the first rows in their order', () => {
		setup({ schema: many(), saved: many(), drawnRows: 3 });
		const names = [...document.querySelectorAll<HTMLInputElement>('[data-field-row] input[aria-label="Field name"]')].map((i) => i.value);
		expect(names).toEqual(['title', 'sku', 'price']);
	});
});

describe('SchemaEditor rows in motion', () => {
	function rowOf(el: Element): Element {
		return el.closest('[data-field-row]') as Element;
	}

	it('fades a field row in on Add field and out on remove', async () => {
		setup();
		const watch = watchTransitions();
		try {
			await fireEvent.click(screen.getByRole('button', { name: 'Add field' }));
			const added = rowOf(screen.getByRole('button', { name: 'Remove field new field' }));
			expect(added).toBeTruthy();
			expect(watch.entered).toContain(added);
			const title = rowOf(screen.getByRole('button', { name: 'Remove field title' }));
			await fireEvent.click(screen.getByRole('button', { name: 'Remove field title' }));
			expect(watch.left).toContain(title);
		} finally {
			watch.stop();
		}
	});

	it('opens the help text band on its row as its chevron turns', async () => {
		setup();
		const toggle = screen.getByRole('button', { name: 'Help text and options, title' });
		const watch = watchTransitions();
		try {
			await fireEvent.click(toggle);
			const band = document.getElementById('help-band-f-title') as HTMLElement;
			const row = watch.entered.find((el) => el.classList.contains('grid') && el.contains(band));
			expect(row).toBeTruthy();
			await fireEvent.click(toggle);
			expect(watch.left).toContain(row);
		} finally {
			watch.stop();
		}
	});

	it('opens the relation band on its row when the type becomes a relation', async () => {
		const { props } = setup();
		const watch = watchTransitions();
		try {
			props.schema.fields[1].field_type = 'relation';
			flushSync();
			const band = screen.getByTestId('relation-panel-f-title');
			expect(watch.entered.some((el) => el.classList.contains('grid') && el.contains(band))).toBe(true);
		} finally {
			watch.stop();
		}
	});
});

describe('SchemaEditor field catalog controls', () => {
	type Field = Schema['fields'][number];
	const text = (id: string, name: string, over: Partial<Field> = {}): Field => ({ id, name, field_type: 'text', required: false, unique: false, indexed: false, ...over });

	function catalog(): Schema {
		return {
			name: 'orders',
			display_name: 'Orders',
			fields: [
				{ id: 'f-id', name: 'id', field_type: 'uid', required: true, unique: true, indexed: true, system: true },
				text('f-title', 'title', { options: ['draft', 'live'] }),
				text('f-email', 'email', { field_type: 'email' }),
				text('f-count', 'count', { field_type: 'integer' }),
				text('f-slug', 'slug', { field_type: 'slug' as Field['field_type'], source: 'title' }),
				text('f-lines', 'lines', {
					field_type: 'json',
					repeatable: true,
					fields: [
						{ name: 'sku', field_type: 'text', required: true, unique: false, indexed: false },
						{ name: 'meta', field_type: 'json', required: false, unique: false, indexed: false, fields: [{ name: 'note', field_type: 'json', required: false, unique: false, indexed: false }] },
					],
				}),
			],
			indexes: [{ fields: ['title', 'count'], unique: true }],
		};
	}

	const open = (s = catalog(), over: Record<string, unknown> = {}) => setup({ schema: s, saved: JSON.parse(JSON.stringify(s)), ...over });
	const options = () => screen.getAllByRole('option').map((o) => o.textContent?.trim());

	it('offers slug as a type, and builds a slug only from a text, email or url field', async () => {
		const { props } = open();
		await fireEvent.click(screen.getByRole('combobox', { name: 'Type, count' }));
		expect(options()).toContain('slug');
		await fireEvent.click(screen.getByRole('option', { name: 'integer' }));

		const source = screen.getByRole('combobox', { name: 'Built from' });
		await fireEvent.click(source);
		expect(options()).toEqual(['None', 'title', 'email']);
		await fireEvent.click(screen.getByRole('option', { name: 'email' }));
		expect(props.schema.fields[4].source).toBe('email');
		await fireEvent.click(screen.getByRole('combobox', { name: 'Built from' }));
		await fireEvent.click(screen.getByRole('option', { name: 'None' }));
		expect('source' in props.schema.fields[4]).toBe(false);
		expect(screen.getAllByRole('combobox', { name: 'Built from' })).toHaveLength(1);
	});

	it('drops the source once a slug becomes another type', async () => {
		const { props } = open();
		await fireEvent.click(screen.getByRole('combobox', { name: 'Type, slug' }));
		await fireEvent.click(screen.getByRole('option', { name: 'text' }));
		expect('source' in props.schema.fields[4]).toBe(false);
		expect(screen.queryByRole('combobox', { name: 'Built from' })).toBeNull();
	});

	it('takes options on a text field only, one value a line, and stores none for an empty box', async () => {
		const { props } = open();
		expect(screen.queryByRole('button', { name: 'Help text and options, count' })).toBeNull();
		expect(screen.getByRole('button', { name: 'Help text, count' })).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: 'Help text and options, title' }));
		const box = screen.getByRole('textbox', { name: 'Options' }) as HTMLTextAreaElement;
		expect(box.value).toBe('draft\nlive');
		await fireEvent.input(box, { target: { value: 'draft\nlive\narchived' } });
		expect(props.schema.fields[1].options).toEqual(['draft', 'live', 'archived']);
		await fireEvent.input(box, { target: { value: '' } });
		expect('options' in props.schema.fields[1]).toBe(false);
	});

	it('keeps a default the new type takes, with no notice', async () => {
		const s = catalog();
		s.fields[1] = text('f-title', 'title', { default: 'news' });
		const { props } = open(s);
		await fireEvent.click(screen.getByRole('combobox', { name: 'Type, title' }));
		await fireEvent.click(screen.getByRole('option', { name: 'slug' }));
		expect(props.schema.fields[1].default).toBe('news');
		// A notice fills its text on a later frame, so the check waits as the positive case does.
		await expect(screen.findByText('The default did not fit the new type, so it was removed.', {}, { timeout: 300 })).rejects.toThrow();
	});

	it('says on the row that a default the new type refuses was removed', async () => {
		const s = catalog();
		s.fields[1] = text('f-title', 'title', { default: 'draft' });
		const { props } = open(s);
		await fireEvent.click(screen.getByRole('combobox', { name: 'Type, title' }));
		await fireEvent.click(screen.getByRole('option', { name: 'integer' }));
		expect('default' in props.schema.fields[1]).toBe(false);
		const note = await screen.findByText('The default did not fit the new type, so it was removed.');
		expect(note.closest('[data-field-row]')).toBe(document.getElementById('field-name-f-title')?.closest('[data-field-row]'));
	});

	it('drops the options once a text field becomes another type', async () => {
		const { props } = open();
		await fireEvent.click(screen.getByRole('combobox', { name: 'Type, title' }));
		await fireEvent.click(screen.getByRole('option', { name: 'email' }));
		expect('options' in props.schema.fields[1]).toBe(false);
	});

	it('marks a field read-only, offers no mark on a relation, and clears it when a field becomes one', async () => {
		const { props } = open();
		const box = screen.getByRole('checkbox', { name: 'Read-only, count' });
		await fireEvent.click(box);
		expect(props.schema.fields[3].read_only).toBe(true);
		await fireEvent.click(box);
		expect('read_only' in props.schema.fields[3] && props.schema.fields[3].read_only !== undefined).toBe(false);

		await fireEvent.click(box);
		await fireEvent.click(screen.getByRole('combobox', { name: 'Type, count' }));
		await fireEvent.click(screen.getByRole('option', { name: 'relation' }));
		expect('read_only' in props.schema.fields[3]).toBe(false);
		expect((screen.getByRole('checkbox', { name: /^Read-only, count/ }) as HTMLInputElement).disabled).toBe(true);
	});

	it('edits the fields of a json field to the depth the engine takes, and only for json', () => {
		open();
		expect(screen.getByTestId('json-panel-f-lines')).toBeTruthy();
		expect(screen.getAllByRole('checkbox', { name: /^Repeatable/ })).toHaveLength(2);
		expect(screen.getAllByRole('textbox', { name: 'Field name, in lines' }).map((i) => (i as HTMLInputElement).value)).toEqual(['sku', 'meta']);
		expect(screen.getByRole('textbox', { name: 'Options of lines.sku' })).toBeTruthy();
		expect((screen.getByRole('textbox', { name: 'Field name, in lines.meta' }) as HTMLInputElement).value).toBe('note');
		// note sits on the third level, which takes no fields of its own.
		expect(screen.queryByTestId('json-fields-f-lines.1.0')).toBeNull();
		expect(screen.getByTestId('json-fields-f-lines.1')).toBeTruthy();
		expect(screen.queryByTestId('json-panel-f-title')).toBeNull();
	});

	it('offers no relation, media or rich_text inside a json field', async () => {
		open();
		await fireEvent.click(screen.getByRole('combobox', { name: 'Type, lines.sku' }));
		const names = options();
		expect(names).toContain('json');
		expect(names).toContain('integer');
		for (const refused of ['relation', 'media', 'rich_text']) expect(names).not.toContain(refused);
	});

	it('adds and removes a field inside a json field, and stores no fields once the last goes', async () => {
		const s = catalog();
		s.fields[5] = text('f-lines', 'lines', { field_type: 'json' });
		const { props } = open(s);
		await fireEvent.click(screen.getByRole('button', { name: 'Add field to lines' }));
		expect(props.schema.fields[5].fields).toEqual([{ name: '', field_type: 'text', required: false, unique: false, indexed: false }]);
		await fireEvent.click(screen.getByRole('button', { name: 'Remove field lines.new field' }));
		expect('fields' in props.schema.fields[5]).toBe(false);
	});

	it('clears the fields and repeatable when a json field becomes another type', async () => {
		const { props } = open();
		await fireEvent.click(screen.getByRole('combobox', { name: 'Type, lines' }));
		await fireEvent.click(screen.getByRole('option', { name: 'text' }));
		expect('fields' in props.schema.fields[5]).toBe(false);
		expect('repeatable' in props.schema.fields[5]).toBe(false);
		expect(screen.queryByTestId('json-panel-f-lines')).toBeNull();
	});

	it('clears the fields of a json field inside one when it becomes another type', async () => {
		const { props } = open();
		await fireEvent.click(screen.getByRole('combobox', { name: 'Type, lines.meta' }));
		await fireEvent.click(screen.getByRole('option', { name: 'integer' }));
		expect(props.schema.fields[5].fields?.[1]).toEqual({ name: 'meta', field_type: 'integer', required: false, unique: false, indexed: false });
	});

	it('adds an index over fields that keep a column, and stores no indexes once the last goes', async () => {
		const { props } = open();
		await fireEvent.click(screen.getByRole('button', { name: 'Add index' }));
		expect(props.schema.indexes).toEqual([{ fields: ['title', 'count'], unique: true }, { fields: [] }]);
		await fireEvent.click(screen.getByRole('combobox', { name: 'Add a field to index 2' }));
		expect(options()).toEqual(['title', 'email', 'count', 'slug']);
		await fireEvent.click(screen.getByRole('option', { name: 'slug' }));
		await fireEvent.click(screen.getByRole('combobox', { name: 'Add a field to index 2' }));
		expect(options()).toEqual(['title', 'email', 'count']);
		await fireEvent.click(screen.getByRole('option', { name: 'title' }));
		expect(props.schema.indexes?.[1].fields).toEqual(['slug', 'title']);
		await fireEvent.click(screen.getByRole('button', { name: 'Remove index 2' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Remove index 1' }));
		expect('indexes' in props.schema).toBe(false);
	});

	it('lists an index in the order it is saved, and saves the order a move leaves', async () => {
		const { props } = open();
		const listed = () => [...(screen.getByRole('list', { name: 'Fields of index 1' }).querySelectorAll('[data-index-member]'))].map((el) => el.textContent?.trim());
		expect(listed()).toEqual(['title', 'count']);
		await fireEvent.keyDown(screen.getByRole('button', { name: 'Move title' }), { key: 'ArrowDown', altKey: true });
		expect(props.schema.indexes?.[0].fields).toEqual(['count', 'title']);
		expect(listed()).toEqual(props.schema.indexes?.[0].fields);
		await fireEvent.click(screen.getByRole('button', { name: 'Remove count from index 1' }));
		expect(props.schema.indexes?.[0].fields).toEqual(['title']);
		expect(listed()).toEqual(['title']);
	});

	it('offers a relation with no kind named in the index picker, since it is a belongs_to', async () => {
		const s = catalog();
		s.fields.push(text('f-author', 'author', { field_type: 'relation', relation_type: '' as Field['relation_type'], relation_to: 'authors' }));
		open(s);
		await fireEvent.click(screen.getByRole('button', { name: 'Add index' }));
		await fireEvent.click(screen.getByRole('combobox', { name: 'Add a field to index 2' }));
		expect(options()).toContain('author');
	});

	it('names each Required and Unique box by its field or its index', () => {
		open();
		expect(screen.getByRole('checkbox', { name: 'Required, lines.sku' })).toBeTruthy();
		expect(screen.getByRole('checkbox', { name: 'Required, lines.meta.note' })).toBeTruthy();
		expect(screen.getByRole('checkbox', { name: 'Unique, index 1' })).toBeTruthy();
	});

	it('says why a relation cannot be read-only, in its name and on screen', () => {
		const s = catalog();
		s.fields.push(text('f-author', 'author', { field_type: 'relation', relation_type: 'belongs_to', relation_to: 'authors' }));
		open(s);
		const box = screen.getByRole('checkbox', { name: /^Read-only, author/ });
		expect((box as HTMLInputElement).disabled).toBe(true);
		expect(screen.getByRole('checkbox', { name: 'Read-only, author. A relation field cannot be read-only.' })).toBeTruthy();
		expect(within(screen.getByTestId('relation-panel-f-author')).getByText('A relation field cannot be read-only.')).toBeTruthy();
	});

	it('searches the fields a slug is built from', async () => {
		open();
		await fireEvent.click(screen.getByRole('combobox', { name: 'Built from' }));
		expect(screen.getByPlaceholderText('Search')).toBeTruthy();
	});

	it('keeps a new line in the options box while the stored options leave it out', async () => {
		const { props } = open();
		await fireEvent.click(screen.getByRole('button', { name: 'Help text and options, title' }));
		const box = screen.getByRole('textbox', { name: 'Options' }) as HTMLTextAreaElement;
		await fireEvent.input(box, { target: { value: 'draft\nlive\n' } });
		expect(props.schema.fields[1].options).toEqual(['draft', 'live']);
		expect(box.value).toBe('draft\nlive\n');
	});

	it('keeps the slug and the index on a field while its name is typed, and follows it once the name is left', async () => {
		const s = catalog();
		s.fields.push(text('f-codes', 'codes'));
		s.fields[4].source = 'codes';
		s.indexes = [{ fields: ['codes', 'title'] }];
		const { props } = open(s);
		const name = document.getElementById('field-name-f-codes') as HTMLInputElement;
		await fireEvent.focus(name);
		for (const step of ['code', 'code_']) {
			await fireEvent.input(name, { target: { value: step } });
			expect(props.schema.fields[4].source).toBe('codes');
		}
		await fireEvent.blur(name);
		expect(props.schema.fields[4].source).toBe('code_');
		expect(props.schema.indexes?.[0].fields).toEqual(['code_', 'title']);

		const title = document.getElementById('field-name-f-title') as HTMLInputElement;
		await fireEvent.focus(title);
		for (const step of ['titl', '', 't', 'title']) await fireEvent.input(title, { target: { value: step } });
		await fireEvent.blur(title);
		expect(props.schema.indexes?.[0].fields).toEqual(['code_', 'title']);
	});

	it('holds the band open while its options box shows a problem, and says so on the chevron', () => {
		open(catalog(), { problems: [{ fieldId: 'f-title', target: 'options-f-title', where: 'Field title', message: 'Remove the second draft from the options.' }] });
		const chevron = screen.getByRole('button', { name: 'Help text and options, title' }) as HTMLButtonElement;
		expect(chevron.disabled).toBe(true);
		expect(chevron.getAttribute('aria-expanded')).toBe('true');
		expect(document.getElementById(chevron.getAttribute('aria-describedby') ?? '')?.textContent).toBe('Fix the options before you fold this band.');
	});

	it('lands a problem or a refusal on the control that sets the key', () => {
		open(catalog(), {
			problems: [
				{ fieldId: 'f-title', target: 'options-f-title', where: 'Field title', message: 'Remove the empty line between the options.' },
				{ fieldId: 'f-lines', target: 'field-name-f-lines.0', where: 'Field lines.sku', message: 'Enter a field name.' },
				{ fieldId: 'f-lines', target: 'field-type-f-lines.1', where: 'Field lines.meta', message: 'A field inside a json field cannot be relation.' },
				{ fieldId: 'f-slug', target: 'slug-source-f-slug', where: 'Field slug', message: 'Choose another field.' },
				{ fieldId: 'f-count', target: 'read-only-f-count', where: 'Field count', message: 'A relation field cannot be read-only.' },
				{ fieldId: 'f-lines', target: 'json-repeatable-f-lines', where: 'Field lines', message: 'Add a field for each item to hold, or clear Repeatable.' },
				{ fieldId: null, target: 'index-fields-0', where: 'Index 1', message: 'Choose at least two fields.' },
			],
		});
		const said = (id: string) => {
			const el = document.getElementById(id) as HTMLElement;
			return document.getElementById(el.getAttribute('aria-describedby')?.split(' ')[0] ?? '')?.textContent?.trim();
		};
		// The options box opens its band while it has a problem to show.
		expect(said('options-f-title')).toBe('Remove the empty line between the options.');
		expect(said('field-name-f-lines.0')).toBe('Enter a field name.');
		expect(document.body.textContent).toContain('A field inside a json field cannot be relation.');
		expect(document.body.textContent).toContain('Choose another field.');
		expect(document.body.textContent).toContain('A relation field cannot be read-only.');
		expect(document.body.textContent).toContain('Add a field for each item to hold, or clear Repeatable.');
		expect(document.body.textContent).toContain('Choose at least two fields.');
		// A problem of the type itself is not the machine name's.
		expect(screen.getByRole('textbox', { name: 'Machine name' }).getAttribute('aria-invalid')).not.toBe('true');
	});
});

describe('a picker inside a field row', () => {
	/** Opens the picker, moves two rows down and picks that row with Enter. */
	async function pickByKeys(name: string): Promise<string> {
		await fireEvent.click(screen.getByRole('combobox', { name }));
		const search = document.querySelector<HTMLInputElement>('input[role="combobox"]');
		if (!search) throw new Error(`${name} opened no search box`);
		const before = search.getAttribute('aria-activedescendant');
		await fireEvent.keyDown(search, { key: 'ArrowDown' });
		await fireEvent.keyDown(search, { key: 'ArrowDown' });
		const active = search.getAttribute('aria-activedescendant');
		if (active === before) throw new Error(`ArrowDown left the active row of ${name} on ${before}`);
		const row = document.getElementById(active ?? '')?.textContent?.trim() ?? '';
		await fireEvent.keyDown(search, { key: 'Enter' });
		return row;
	}

	it('takes the arrow keys and Enter on the type of a field', async () => {
		const { props } = setup();
		const picked = await pickByKeys('Type, title');
		expect(props.schema.fields[1].field_type).toBe(picked);
		expect(document.querySelector('input[role="combobox"]')).toBeNull();
	});

	it('closes on Escape and leaves the type as it was', async () => {
		const { props } = setup();
		await fireEvent.click(screen.getByRole('combobox', { name: 'Type, title' }));
		await fireEvent.keyDown(document.querySelector('input[role="combobox"]')!, { key: 'Escape' });
		expect(document.querySelector('input[role="combobox"]')).toBeNull();
		expect(screen.getByRole('combobox', { name: 'Type, title' }).getAttribute('aria-expanded')).toBe('false');
		expect(props.schema.fields[1].field_type).toBe('text');
	});

	it('takes the keys on the source of a slug and the type of a nested field', async () => {
		const { props } = setup({
			schema: {
				name: 'posts',
				display_name: 'Posts',
				fields: [
					{ id: 'f-title', name: 'title', field_type: 'text', required: true, unique: false, indexed: false },
					{ id: 'f-email', name: 'email', field_type: 'email', required: false, unique: false, indexed: false },
					{ id: 'f-slug', name: 'slug', field_type: 'slug', required: false, unique: false, indexed: false },
					{
						id: 'f-lines',
						name: 'lines',
						field_type: 'json',
						required: false,
						unique: false,
						indexed: false,
						fields: [{ name: 'sku', field_type: 'text', required: false, unique: false, indexed: false }],
					},
				],
			},
		});
		const source = await pickByKeys('Built from');
		expect(props.schema.fields[2].source).toBe(source);
		const type = await pickByKeys('Type, lines.sku');
		expect(props.schema.fields[3].fields?.[0].field_type).toBe(type);
	});
});
