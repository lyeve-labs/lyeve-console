import { describe, expect, it } from 'vitest';
import type { Schema, SchemaField } from '@lyeve-labs/client';
import { appliedMessage, canonical, changesOf, clearForType, defaultFits, createSchemaHistory, commitRename, dropFieldRefs, isRisky, optionsText, problemsOf, refusalProblem, setOptions, startRename, COALESCE_MS, localizableProblem, dropUnlocalizableMark, isLocalizableFieldType, LOCALIZABLE_FIELD_TYPES } from './editor';

const field = (id: string, name: string, over: Partial<SchemaField> = {}): SchemaField => ({
	id,
	name,
	field_type: 'text',
	required: false,
	unique: false,
	indexed: false,
	...over,
});
const schema = (name: string, fields: SchemaField[], over: Partial<Schema> = {}): Schema => ({ name, display_name: name, fields, ...over });

describe('problemsOf', () => {
	it('passes a schema the engine would accept', () => {
		expect(problemsOf(schema('posts', [field('a', 'title')]), [], false)).toEqual([]);
	});

	it('asks for a table name and refuses one the engine would not take', () => {
		expect(problemsOf(schema('', []), [], true)[0]).toMatchObject({ target: 'schema-name', message: 'Enter a table name.' });
		expect(problemsOf(schema('2posts', []), [], true)[0].message).toMatch(/do not start it with a digit/);
	});

	it('refuses a new schema whose name is taken, whatever its case', () => {
		const p = problemsOf(schema('Posts', []), [schema('posts', [])], true);
		expect(p[0].message).toBe('A content type named Posts already exists.');
	});

	it('refuses a column the engine adds itself', () => {
		const [p] = problemsOf(schema('posts', [field('a', 'created_at')]), [], false);
		expect(p).toMatchObject({ fieldId: 'a', target: 'field-name-a' });
		expect(p.message).toMatch(/is a system column/);
	});

	it('refuses two fields that fold to one column', () => {
		const p = problemsOf(schema('posts', [field('a', 'Title'), field('b', 'title')]), [], false);
		expect(p.map((x) => x.fieldId)).toEqual(['a', 'b']);
	});

	it('asks a relation for its target and keeps a self relation to has_many', () => {
		const loose = problemsOf(schema('posts', [field('a', 'author', { field_type: 'relation', relation_type: 'belongs_to' })]), [], false);
		expect(loose[0].target).toBe('relation-target-a');
		const self = problemsOf(
			schema('posts', [field('a', 'parent', { field_type: 'relation', relation_type: 'belongs_to', relation_to: 'posts' })]),
			[],
			false,
		);
		expect(self[0].message).toMatch(/Has many/);
	});

	it('says where a new field is and exactly what it is missing', () => {
		const fresh = schema('posts', [
			field('s', 'id', { system: true }),
			field('a', 'title'),
			field('b', '', { field_type: 'relation', relation_type: 'belongs_to' }),
		]);
		expect(problemsOf(fresh, [], false)).toEqual([
			{ fieldId: 'b', target: 'field-name-b', where: 'New relation field, row 2', message: 'Enter a field name.' },
			{ fieldId: 'b', target: 'relation-target-b', where: 'New relation field, row 2', message: 'Choose the content type this relation points at.' },
		]);
	});

	it('names a field that has a name by it, and keeps the message free of it', () => {
		const [p] = problemsOf(schema('posts', [field('a', 'my title')]), [], false);
		expect(p.where).toBe('Field my title');
		expect(p.message).toMatch(/^Use only letters, digits and underscores in the field name/);
	});

	it('holds the save while a decimal scale is larger than its precision allows', () => {
		const decimal = (over: Partial<SchemaField>) => schema('posts', [field('a', 'price', { field_type: 'decimal', ...over })]);
		expect(problemsOf(decimal({ precision: 2, scale: 4 }), [], false)).toEqual([
			{ fieldId: 'a', target: 'decimal-scale-a', where: 'Field price', message: 'Enter a scale of at most 2.' },
		]);
		expect(problemsOf(decimal({ precision: 38, scale: 31 }), [], false)[0].message).toBe('Enter a scale of at most 30.');
		expect(problemsOf(decimal({ precision: 20, scale: 4 }), [], false)).toEqual([]);
		expect(problemsOf(decimal({}), [], false)).toEqual([]);
		expect(problemsOf(decimal({ precision: 1 }), [], false)).toEqual([]);
	});

	it('leaves the engine-owned rows alone', () => {
		expect(problemsOf(schema('posts', [field('s', 'id', { system: true })]), [], false)).toEqual([]);
	});
});

describe('changesOf', () => {
	const saved = schema('posts', [field('a', 'title'), field('b', 'body'), field('c', 'views', { field_type: 'number' })], {
		with_created_at: true,
	});

	it('reads a changed name on the same row as a rename, not a drop and an add', () => {
		const next = schema('posts', [field('a', 'headline'), field('b', 'body'), field('c', 'views', { field_type: 'number' })], {
			with_created_at: true,
		});
		const c = changesOf(saved, next);
		expect(c).toEqual({ renames: [{ from: 'title', to: 'headline' }], drops: [], retypes: [], systemDrops: [] });
		expect(isRisky(c)).toBe(true);
	});

	it('reads a renamed relation as a drop, since its key column is not the field name', () => {
		const withRel = schema('posts', [field('r', 'author', { field_type: 'relation', relation_type: 'belongs_to', relation_to: 'people' })]);
		const next = schema('posts', [field('r', 'writer', { field_type: 'relation', relation_type: 'belongs_to', relation_to: 'people' })]);
		const c = changesOf(withRel, next);
		expect(c.renames).toEqual([]);
		expect(c.drops).toEqual(['author']);
	});

	it('names dropped rows, retyped rows and removed system columns', () => {
		const next = schema('posts', [field('a', 'title'), field('c', 'views', { field_type: 'text' }), field('d', 'new')]);
		const c = changesOf(saved, next);
		expect(c.drops).toEqual(['body']);
		expect(c.retypes).toEqual([{ name: 'views', from: 'number', to: 'text' }]);
		expect(c.systemDrops).toEqual(['created_at']);
	});

	it('counts a cleared organization setting among the columns a save removes', () => {
		const kept = schema('posts', saved.fields, { with_owner: true, with_organization: true });
		const c = changesOf(kept, schema('posts', saved.fields, { with_owner: true }));
		expect(c.systemDrops).toEqual(['_org']);
		expect(isRisky(c)).toBe(true);
	});

	it('counts a cleared owner setting among them, and a setting turned on as no risk', () => {
		const kept = schema('posts', saved.fields, { with_owner: true });
		const plain = schema('posts', saved.fields);
		expect(changesOf(kept, plain).systemDrops).toEqual(['_owner']);
		expect(isRisky(changesOf(kept, plain))).toBe(true);
		expect(isRisky(changesOf(plain, kept))).toBe(false);
	});

	it('finds nothing risky in an added field or a new schema', () => {
		expect(isRisky(changesOf(saved, schema('posts', [...saved.fields, field('d', 'x')], { with_created_at: true })))).toBe(false);
		expect(isRisky(changesOf(null, saved))).toBe(false);
	});
});

describe('changesOf, decimal columns', () => {
	const price = (over: Partial<SchemaField>) => schema('posts', [field('a', 'price', { field_type: 'decimal', ...over })]);

	it('lists a new precision or scale as a column change', () => {
		const c = changesOf(price({ precision: 10, scale: 2 }), price({ precision: 12, scale: 4 }));
		expect(c.retypes).toEqual([{ name: 'price', from: 'decimal(10,2)', to: 'decimal(12,4)' }]);
		expect(isRisky(c)).toBe(true);
	});

	it('reads an absent precision and scale as the defaults', () => {
		expect(changesOf(price({}), price({ precision: 18, scale: 2 })).retypes).toEqual([]);
		expect(changesOf(price({}), price({ scale: 0 })).retypes).toEqual([{ name: 'price', from: 'decimal(18,2)', to: 'decimal(18,0)' }]);
		expect(changesOf(price({ precision: 1 }), price({ precision: 1, scale: 1 })).retypes).toEqual([]);
	});
});

describe('appliedMessage', () => {
	it('says what ran', () => {
		expect(appliedMessage(1, 0)).toBe('Applied one queued change');
		expect(appliedMessage(3, 0)).toBe('Applied 3 queued changes');
	});
	it('says which drops were kept and why', () => {
		expect(appliedMessage(0, 1)).toBe('Applied 0 queued changes. One was canceled because a content type still uses its column.');
		expect(appliedMessage(2, 2)).toBe('Applied 2 queued changes. 2 were canceled because a content type still uses their columns.');
	});
});

describe('canonical', () => {
	it('ignores the page row ids, so the same definition compares equal', () => {
		expect(canonical(schema('p', [field('a', 't')]))).toBe(canonical(schema('p', [field('zz', 't')])));
	});
});

describe('createSchemaHistory', () => {
	it('undoes and redoes whole edits', () => {
		let t = 0;
		const h = createSchemaHistory(schema('p', []), () => t);
		t = 10_000;
		h.push(schema('p', [field('a', 'x')]));
		t = 20_000;
		h.push(schema('p', [field('a', 'x'), field('b', 'y')]));
		expect(h.undo()?.fields).toHaveLength(1);
		expect(h.undo()?.fields).toHaveLength(0);
		expect(h.undo()).toBeNull();
		expect(h.redo()?.fields).toHaveLength(1);
	});

	it('folds keystrokes that arrive close together into one step', () => {
		let t = 1_000;
		const h = createSchemaHistory(schema('p', []), () => t);
		h.push(schema('p', [field('a', 't')]));
		t += COALESCE_MS / 2;
		h.push(schema('p', [field('a', 'ti')]));
		t += COALESCE_MS / 2;
		h.push(schema('p', [field('a', 'tit')]));
		expect(h.undo()?.fields).toHaveLength(0);
	});

	it('drops the redo branch on a new edit and ignores a push of what is on top', () => {
		let t = 0;
		const h = createSchemaHistory(schema('p', []), () => t);
		t = 5_000;
		h.push(schema('p', [field('a', 'x')]));
		h.undo();
		t = 10_000;
		h.push(schema('p', [field('b', 'y')]));
		expect(h.canRedo()).toBe(false);
		h.push(schema('p', [field('b', 'y')]));
		expect(h.undo()?.fields).toHaveLength(0);
	});
});

/*
 * Translatable is a property of a field, and it is bounded. The engine refuses
 * the mark rather than ignoring it, so the builder has to agree with it or the
 * box offers something the save will reject.
 */
describe('localizableProblem', () => {
	it('allows free text', () => {
		for (const field_type of ['text', 'rich_text', 'url']) {
			expect(localizableProblem({ field_type }), field_type).toBeNull();
		}
	});

	// A translated number is a different number, and a translated relation
	// points at something that does not exist.
	it('refuses every type where a translation would change what the row means', () => {
		for (const field_type of [
			'number',
			'boolean',
			'date',
			'datetime',
			'json',
			'relation',
			'media',
			'uid',
			'email',
		]) {
			expect(localizableProblem({ field_type }), field_type).not.toBeNull();
		}
	});

	it('refuses a unique field, and says it is a key', () => {
		const why = localizableProblem({ field_type: 'text', unique: true });
		expect(why).toContain('key');
	});

	it('says why in words a person can act on', () => {
		expect(localizableProblem({ field_type: 'rich_text' })).toBeNull();
		expect(localizableProblem({ field_type: 'datetime' })).toContain('every language');
	});
});

describe('isLocalizableFieldType', () => {
	it('agrees with the list the problem reads', () => {
		for (const t of LOCALIZABLE_FIELD_TYPES) expect(isLocalizableFieldType(t), t).toBe(true);
		expect(isLocalizableFieldType('number')).toBe(false);
		expect(isLocalizableFieldType('')).toBe(false);
	});
});

/*
 * The mark follows the field. A save carrying a mark the field can no longer
 * hold is refused whole by the engine, so the builder clears it at the change
 * and hands back the reason to show.
 */
describe('dropUnlocalizableMark', () => {
	it('clears the mark when the type changes to one a translation cannot apply to', () => {
		const field = { field_type: 'text', localized: true };
		field.field_type = 'number';
		const why = dropUnlocalizableMark(field);
		expect(field.localized).toBe(false);
		expect(why).toContain('every language');
	});

	it('clears the mark when the field becomes unique', () => {
		const field = { field_type: 'text', unique: false, localized: true };
		field.unique = true;
		const why = dropUnlocalizableMark(field);
		expect(field.localized).toBe(false);
		expect(why).toContain('key');
	});

	it('keeps the mark on a field that stays localizable', () => {
		const field = { field_type: 'text', unique: false, localized: true };
		field.field_type = 'rich_text';
		expect(dropUnlocalizableMark(field)).toBeNull();
		expect(field.localized).toBe(true);
	});

	it('reports nothing when there was no mark to clear', () => {
		const field = { field_type: 'number', localized: false };
		expect(dropUnlocalizableMark(field)).toBeNull();
		expect(field.localized).toBe(false);
	});
});

describe('the field catalog keys', () => {
	/** A definition that uses every key of the catalog the way the engine accepts it. */
	const catalog = (): Schema =>
		schema(
			'orders',
			[
				field('a', 'title', { options: ['draft', 'live'], default: 'draft', read_only: true }),
				field('b', 'slug', { field_type: 'slug' as SchemaField['field_type'], source: 'title' }),
				field('c', 'lines', {
					field_type: 'json',
					repeatable: true,
					fields: [
						{ name: 'sku', field_type: 'text', required: true, unique: false, indexed: false, options: ['a1', 'b2'] },
						{ name: 'meta', field_type: 'json', required: false, unique: false, indexed: false, fields: [{ name: 'note', field_type: 'text', required: false, unique: false, indexed: false }] },
					],
				}),
				field('d', 'code', { field_type: 'integer' }),
			],
			{ indexes: [{ fields: ['title', 'code'], unique: true }] },
		);
	const targets = (s: Schema) => problemsOf(s, [], false).map((p) => p.target);

	it('passes a definition with every key valid', () => {
		expect(problemsOf(catalog(), [], false)).toEqual([]);
	});

	it('refuses options with an empty value, a value twice or a default outside them', () => {
		const s = catalog();
		s.fields[0].options = ['draft', '', 'live'];
		expect(problemsOf(s, [], false)).toEqual([
			{ fieldId: 'a', target: 'options-a', where: 'Field title', message: 'Remove the empty line between the options.' },
		]);
		s.fields[0].options = ['draft', 'live', 'draft'];
		expect(problemsOf(s, [], false)[0].message).toBe('Remove the second draft from the options.');
		s.fields[0].options = ['live'];
		expect(problemsOf(s, [], false)[0].message).toBe('Add the default value, draft, to the options.');
	});

	it('refuses a slug built from a field that is missing or holds no plain text', () => {
		const s = catalog();
		s.fields[1].source = 'heading';
		expect(problemsOf(s, [], false)).toEqual([
			{ fieldId: 'b', target: 'slug-source-b', where: 'Field slug', message: 'heading is not a field of this content type. Choose another field.' },
		]);
		s.fields[1].source = 'code';
		expect(problemsOf(s, [], false)[0].message).toBe('code is an integer field. Choose a text, email or url field.');
		s.fields[1].source = 'slug';
		expect(problemsOf(s, [], false)[0].message).toBe('A slug cannot be built from itself. Choose another field.');
	});

	it('refuses read-only on a relation', () => {
		const s = catalog();
		s.fields.push(field('e', 'author', { field_type: 'relation', relation_type: 'belongs_to', relation_to: 'authors', read_only: true }));
		expect(problemsOf(s, [], false)).toEqual([
			{ fieldId: 'e', target: 'read-only-e', where: 'Field author', message: 'A relation field cannot be read-only.' },
		]);
	});

	it('names a field inside a json field by its path, and refuses what the engine refuses there', () => {
		const s = catalog();
		const lines = s.fields[2];
		lines.fields![0].name = '2sku';
		lines.fields![1].fields![0].options = ['x', 'x'];
		expect(problemsOf(s, [], false)).toEqual([
			{ fieldId: 'c', target: 'field-name-c.0', where: 'Field lines.2sku', message: 'Use only letters, digits and underscores in the field name, and do not start it with a digit.' },
			{ fieldId: 'c', target: 'options-c.1.0', where: 'Field lines.meta.note', message: 'Remove the second x from the options.' },
		]);
		lines.fields![0].name = 'Meta';
		expect(problemsOf(s, [], false).map((p) => [p.target, p.message])).toContainEqual(['field-name-c.0', 'Meta is used by more than one field here.']);
	});

	it('asks a repeatable json field for the fields each item holds', () => {
		const s = catalog();
		s.fields[2].fields = undefined;
		expect(problemsOf(s, [], false)).toEqual([
			{ fieldId: 'c', target: 'json-repeatable-c', where: 'Field lines', message: 'Add a field for each item to hold, or clear Repeatable.' },
		]);
	});

	it.each([
		['created_at', 'with_created_at', 'with_updated_at'],
		['updated_at', 'with_updated_at', 'with_created_at'],
	] as const)('takes %s in an index that is not unique, when the content type keeps it', (name, flag, other) => {
		const s = catalog();
		const messages = () => problemsOf(s, [], false).map((p) => p.message);
		s.indexes = [{ fields: ['title', name] }];
		s[other] = true;
		expect(messages()).toEqual([`This content type does not keep ${name}. Turn it on in Table settings, or remove it from the index.`]);
		s[flag] = true;
		expect(messages()).toEqual([]);
		s.indexes[0].unique = true;
		expect(messages()).toEqual([`A unique index cannot include ${name}, which the engine sets on every entry. Remove it, or clear Unique.`]);
	});

	it('refuses an index of fewer than two fields, a field no index can key and a repeated index', () => {
		const s = catalog();
		s.indexes = [{ fields: ['title'] }];
		expect(problemsOf(s, [], false)).toEqual([
			{ fieldId: null, target: 'index-fields-0', where: 'Index 1', message: 'Choose at least two fields.' },
		]);
		s.indexes = [{ fields: ['title', 'lines'] }];
		expect(problemsOf(s, [], false)[0].message).toBe('An index cannot include lines, a json field. Remove it.');
		s.fields.push(field('e', 'body', { field_type: 'rich_text' }), field('f', 'tags', { field_type: 'relation', relation_type: 'many_to_many', relation_to: 'tags' }));
		s.indexes = [{ fields: ['title', 'body'] }, { fields: ['title', 'tags'] }, { fields: ['title', 'gone'] }];
		expect(targets(s)).toEqual(['index-fields-0', 'index-fields-1', 'index-fields-2']);
		expect(problemsOf(s, [], false).map((p) => p.message)).toEqual([
			'An index cannot include body, a rich_text field. Remove it.',
			'An index cannot include tags, a many_to_many relation, which keeps no column on this table. Remove it.',
			'gone is not a field of this content type. Remove it from the index.',
		]);
		s.indexes = [{ fields: ['title', 'code'] }, { fields: ['title', 'code'], unique: true }];
		expect(problemsOf(s, [], false)).toEqual([
			{ fieldId: null, target: 'index-fields-1', where: 'Index 2', message: 'Another index has the same fields in the same order.' },
		]);
	});

	it('clears what a field cannot carry once its type changes', () => {
		const s = catalog();
		const [title, slug, lines] = s.fields;
		clearForType(Object.assign(lines, { field_type: 'text' }));
		expect('fields' in lines || 'repeatable' in lines).toBe(false);
		clearForType(Object.assign(title, { field_type: 'number' }));
		expect('options' in title).toBe(false);
		clearForType(Object.assign(slug, { field_type: 'text' }));
		expect('source' in slug).toBe(false);
		const rel = field('e', 'author', { read_only: true, field_type: 'relation' });
		clearForType(rel);
		expect('read_only' in rel).toBe(false);
	});

	it('keeps a default the new type takes, and clears and reports one it refuses', () => {
		const price = field('h', 'price', { field_type: 'decimal', default: 0 });
		expect(clearForType(price)).toBe(false);
		expect(price.default).toBe(0);
		const tag = field('i', 'tag', { field_type: 'slug' as SchemaField['field_type'], default: 'news' });
		expect(clearForType(tag)).toBe(false);
		expect(tag.default).toBe('news');
		const shouty = field('j', 'tag', { field_type: 'slug' as SchemaField['field_type'], default: 'Big News' });
		expect(clearForType(shouty)).toBe(true);
		expect('default' in shouty).toBe(false);
	});

	it('reads a default the way the engine checks one at save', () => {
		const fits = (over: Partial<SchemaField>) => defaultFits(field('k', 'value', over));
		expect(fits({ field_type: 'boolean', default: true })).toBe(true);
		expect(fits({ field_type: 'boolean', default: 'true' })).toBe(false);
		expect(fits({ field_type: 'integer', default: '12' })).toBe(true);
		expect(fits({ field_type: 'integer', default: 1.5 })).toBe(false);
		expect(fits({ field_type: 'decimal', default: '19.90' })).toBe(true);
		expect(fits({ field_type: 'decimal', default: '19.999' })).toBe(false);
		expect(fits({ field_type: 'decimal', precision: 4, scale: 2, default: 100 })).toBe(false);
		expect(fits({ field_type: 'number', default: '2.5' })).toBe(true);
		expect(fits({ field_type: 'number', default: 1e30 })).toBe(false);
		expect(fits({ field_type: 'text', default: 3 })).toBe(false);
		expect(fits({ field_type: 'text', default: 'draft', options: ['live'] })).toBe(false);
		expect(fits({ field_type: 'email', default: 'team@example.com' })).toBe(true);
		expect(fits({ field_type: 'email', default: 'team' })).toBe(false);
		expect(fits({ field_type: 'slug' as SchemaField['field_type'], default: 'új-hír-2' })).toBe(true);
		expect(fits({ field_type: 'slug' as SchemaField['field_type'], default: 'news--today' })).toBe(false);
		expect(fits({ field_type: 'json', default: { a: 1 } })).toBe(true);
		expect(fits({ field_type: 'date', default: '' })).toBe(true);
	});

	it('keeps a text default only when a url, uid, date or datetime field takes it', () => {
		const kept = (type: string, value: string) => {
			const f = field('m', 'value', { field_type: 'text', default: value });
			f.field_type = type as SchemaField['field_type'];
			return !clearForType(f) && f.default === value;
		};
		expect(kept('url', 'https://example.com')).toBe(true);
		expect(kept('url', 'http://example.com/a?b=c#d')).toBe(true);
		expect(kept('url', 'hello')).toBe(false);
		expect(kept('url', 'ftp://example.com')).toBe(false);
		expect(kept('url', 'https://')).toBe(false);
		expect(kept('url', '/news/today')).toBe(false);
		expect(kept('uid', '0b6c2b0a-6f8e-4c1a-9a57-3a1f0f5d2e11')).toBe(true);
		expect(kept('uid', 'hello')).toBe(false);
		expect(kept('uid', '0b6c2b0a-6f8e-4c1a-9a57-3a1f0f5d2e1')).toBe(false);
		expect(kept('date', '2026-12-17')).toBe(true);
		expect(kept('date', '2026-02-30')).toBe(false);
		expect(kept('date', '17/12/2026')).toBe(false);
		expect(kept('date', 'hello')).toBe(false);
		expect(kept('datetime', '2026-12-17T10:30:00Z')).toBe(true);
		expect(kept('datetime', '2026-12-17T10:30:00.123456+02:00')).toBe(true);
		expect(kept('datetime', '2026-12-17 10:30:00')).toBe(true);
		expect(kept('datetime', '2026-12-17T10:30')).toBe(true);
		expect(kept('datetime', '2026-12-17')).toBe(true);
		expect(kept('datetime', '2026-12-17T25:00:00Z')).toBe(false);
		expect(kept('datetime', '2026-12-17 10:30')).toBe(false);
		expect(kept('datetime', 'hello')).toBe(false);
		expect(kept('rich_text', 'Hello there')).toBe(true);
		expect(kept('rich_text', '<table><tr><td>a</td></tr></table>')).toBe(false);
	});

	it('removes a text default longer than an indexed text column holds', () => {
		const long = 'a'.repeat(256);
		const retyped = (over: Partial<SchemaField>, s?: Schema) => {
			const f = field('n', 'code', { field_type: 'email', default: long, ...over });
			f.field_type = 'text';
			return clearForType(f, s);
		};
		expect(retyped({})).toBe(false);
		expect(retyped({ indexed: true })).toBe(true);
		expect(retyped({ unique: true })).toBe(true);
		const s = { name: 'item', fields: [], indexes: [{ fields: ['code'] }] } as unknown as Schema;
		expect(retyped({}, s)).toBe(true);
		const short = field('o', 'code', { field_type: 'email', default: 'a'.repeat(255), indexed: true });
		short.field_type = 'text';
		expect(clearForType(short)).toBe(false);
	});

	it('clears a format and a default once the type changes, since each was checked against the old type', () => {
		const doc = field('e', 'body', { field_type: 'text', format: 'document' } as Partial<SchemaField>);
		clearForType(doc);
		expect('format' in doc).toBe(false);
		const kept = field('f', 'body', { field_type: 'rich_text', format: 'document' } as Partial<SchemaField>);
		clearForType(kept);
		expect((kept as { format?: string }).format).toBe('document');
		const state = field('g', 'state', { field_type: 'integer', default: 'draft' });
		clearForType(state);
		expect('default' in state).toBe(false);
	});

	/** Types a name one value at a time, the way the name box reports each keystroke. */
	const typeName = (s: Schema, f: SchemaField, ...steps: string[]) => {
		for (const step of steps) f.name = step;
	};

	it('follows a field renamed into the slug and the indexes once the name is committed, never while it is typed', () => {
		const s = catalog();
		const renaming = startRename(s, s.fields[0]);
		typeName(s, s.fields[0], 'titl', 'tit', '', 'h', 'he', 'heading');
		expect(s.fields[1].source).toBe('title');
		expect(problemsOf(s, [], false, renaming)).toEqual([]);
		commitRename(s, renaming);
		expect(s.fields[1].source).toBe('heading');
		expect(s.indexes![0].fields).toEqual(['heading', 'code']);
	});

	it('keeps the references on their field when the typed name passes through another field', () => {
		const s = catalog();
		s.fields.push(field('e', 'codes'));
		s.fields[1].source = 'codes';
		s.indexes = [{ fields: ['codes', 'title'] }];
		const renaming = startRename(s, s.fields[4]);
		typeName(s, s.fields[4], 'code', 'code_');
		expect(problemsOf(s, [], false, renaming)).toEqual([]);
		commitRename(s, renaming);
		expect(s.fields[1].source).toBe('code_');
		expect(s.indexes[0].fields).toEqual(['code_', 'title']);
	});

	it('leaves the references alone when the committed name is empty or taken', () => {
		const s = catalog();
		let renaming = startRename(s, s.fields[0]);
		typeName(s, s.fields[0], '');
		commitRename(s, renaming);
		expect(s.fields[1].source).toBe('title');
		s.fields[0].name = 'title';
		renaming = startRename(s, s.fields[0]);
		typeName(s, s.fields[0], 'code');
		commitRename(s, renaming);
		expect(s.fields[1].source).toBe('title');
		expect(s.indexes![0].fields).toEqual(['title', 'code']);
	});

	it('takes no references for a field whose name another field shares', () => {
		const s = catalog();
		s.fields.push(field('e', 'title'));
		expect(startRename(s, s.fields[0])).toBeNull();
	});

	it('drops a removed field from the slugs and indexes that name it', () => {
		const s = catalog();
		s.fields.splice(0, 1);
		dropFieldRefs(s, 'title');
		expect('source' in s.fields[0]).toBe(false);
		expect(s.indexes![0].fields).toEqual(['code']);
	});

	it('writes options from one value a line, and stores none for an empty box', () => {
		const f = field('a', 'state');
		setOptions(f, 'draft\nlive');
		expect(f.options).toEqual(['draft', 'live']);
		expect(optionsText(f)).toBe('draft\nlive');
		setOptions(f, '');
		expect('options' in f).toBe(false);
	});

	it('stores no empty line at the end, no carriage return, and reports only an empty line between values', () => {
		const f = field('a', 'state');
		setOptions(f, 'draft\n');
		expect(f.options).toEqual(['draft']);
		setOptions(f, 'draft\r\nlive\r\n\r\n');
		expect(f.options).toEqual(['draft', 'live']);
		setOptions(f, '\n\n');
		expect('options' in f).toBe(false);
		setOptions(f, 'draft\n\nlive');
		expect(f.options).toEqual(['draft', '', 'live']);
		expect(problemsOf(schema('posts', [f]), [], false)[0].message).toBe('Remove the empty line between the options.');
	});

	describe('refusalProblem', () => {
		const said = (rest: string) => `invalid content type: ${rest}`;

		it('lands a refusal of a field inside a json field on that field by its path', () => {
			expect(refusalProblem(catalog(), said('field "lines.meta": validation error: a field inside a json field cannot be relation'))).toEqual({
				fieldId: 'c',
				target: 'field-type-c.1',
				where: 'Field lines.meta',
				message: 'A field inside a json field cannot be relation.',
			});
			expect(refusalProblem(catalog(), said('field "lines.meta.note": validation error: identifier "x y" contains invalid characters'))?.target).toBe('field-name-c.1.0');
		});

		it('lands each key refusal on the control that sets the key', () => {
			const at = (rest: string) => refusalProblem(catalog(), said(rest))?.target;
			expect(at('field "title": validation error: option "a" is listed twice')).toBe('options-a');
			expect(at('field "lines.sku": validation error: the default is not one of the options')).toBe('options-c.0');
			expect(at('field "slug": validation error: source "x" names no field of this content type')).toBe('slug-source-b');
			expect(at('field "title": validation error: a relation field cannot be read_only')).toBe('read-only-a');
			expect(at('field "lines": validation error: repeatable needs fields, the fields each item holds')).toBe('json-repeatable-c');
			expect(at('indexes[0]: validation error: index _cuidx_orders_title_code_9f86d081 over title, code takes up to 2048 bytes an entry, and this database keys at most 1700')).toBe('index-fields-0');
			expect(at('field "code": validation error: the default is not a whole number within the int64 range')).toBe('field-name-d');
		});

		it('lands nothing for a refusal that names no control', () => {
			expect(refusalProblem(catalog(), said('cross_field_validation: validation error: required_if names two fields'))).toBeNull();
			expect(refusalProblem(catalog(), 'Could not save the content type. Try again.')).toBeNull();
			expect(refusalProblem(catalog(), said('field "nowhere": validation error: nope'))).toBeNull();
		});

		describe('with the code and params the engine answers', () => {
			const invalid = (params: Record<string, unknown>) => ({ code: 'SCHEMA_DEFINITION_INVALID', params });
			// Worded so the reading of the sentence would land it elsewhere or nowhere.
			const reworded = 'The value list repeats itself.';

			it('lands the refusal by its params, whatever the message says', () => {
				expect(refusalProblem(catalog(), reworded, invalid({ field: 'title', key: 'options' }))).toEqual({
					fieldId: 'a',
					target: 'options-a',
					where: 'Field title',
					message: 'The value list repeats itself.',
				});
				expect(refusalProblem(catalog(), said('field "title": validation error: option "a" is listed twice'), invalid({ field: 'title', key: 'read_only' }))?.target).toBe('read-only-a');
			});

			it('follows a nested path to the field it names', () => {
				expect(refusalProblem(catalog(), reworded, invalid({ field: 'lines.sku', key: 'options' }))).toMatchObject({ fieldId: 'c', target: 'options-c.0', where: 'Field lines.sku' });
				expect(refusalProblem(catalog(), reworded, invalid({ field: 'lines.meta.note', key: 'field_type' }))?.target).toBe('field-type-c.1.0');
				expect(refusalProblem(catalog(), reworded, invalid({ field: 'lines.meta', key: 'repeatable' }))?.target).toBe('json-repeatable-c.1');
			});

			it('lands each key on the control that sets it', () => {
				const at = (field: string, key: string) => refusalProblem(catalog(), reworded, invalid({ field, key }))?.target;
				expect(at('title', 'name')).toBe('field-name-a');
				expect(at('title', 'field_type')).toBe('field-type-a');
				expect(at('slug', 'source')).toBe('slug-source-b');
				expect(at('lines', 'repeatable')).toBe('json-repeatable-c');
			});

			it('lands an index refusal on that index by its position', () => {
				expect(refusalProblem(catalog(), reworded, invalid({ key: 'indexes', index: 0 }))).toEqual({
					fieldId: null,
					target: 'index-fields-0',
					where: 'Index 1',
					message: 'The value list repeats itself.',
				});
				expect(refusalProblem(catalog(), reworded, invalid({ key: 'indexes', index: 3 }))).toBeNull();
			});

			it('leaves a cross-field rule to the banner, because the builder has no control for the rules', () => {
				expect(refusalProblem(catalog(), said('field "title": validation error: required_if names two fields'), invalid({ key: 'cross_field_validation' }))).toBeNull();
			});

			it('lands a key with no control of its own on the name of the field', () => {
				expect(refusalProblem(catalog(), reworded, invalid({ field: 'code', key: 'default' }))?.target).toBe('field-name-d');
				expect(refusalProblem(catalog(), reworded, invalid({ field: 'lines.sku', key: 'help_text' }))?.target).toBe('field-name-c.0');
				// The read-only box is on the top row only.
				expect(refusalProblem(catalog(), reworded, invalid({ field: 'lines.sku', key: 'read_only' }))?.target).toBe('field-name-c.0');
				// A key the engine names later than this console reads the same way.
				expect(refusalProblem(catalog(), reworded, invalid({ field: 'title', key: 'something_new' }))?.target).toBe('field-name-a');
			});

			it('finds a refused name the engine marked, and leaves an unknown field to the banner', () => {
				const s = catalog();
				s.fields[3].name = 'co.de';
				expect(refusalProblem(s, reworded, invalid({ field: 'co?de', key: 'name' }))?.target).toBe('field-name-d');
				s.fields[2].fields![0].name = 'sk u';
				expect(refusalProblem(s, reworded, invalid({ field: 'lines.sk?u', key: 'name' }))?.target).toBe('field-name-c.0');
				expect(refusalProblem(catalog(), reworded, invalid({ field: 'nowhere', key: 'name' }))).toBeNull();
				expect(refusalProblem(catalog(), reworded, invalid({ field: 'lines.nowhere', key: 'name' }))).toBeNull();
				expect(refusalProblem(catalog(), reworded, invalid({ key: 'name' }))).toBeNull();
			});

			it('lands a many_to_many to its own type on the target it names', () => {
				const s = catalog();
				Object.assign(s.fields[3], { field_type: 'relation', relation_type: 'many_to_many', relation_to: 'orders' });
				expect(refusalProblem(s, reworded, { code: 'SCHEMA_SELF_MANY_TO_MANY', params: { field: 'code', key: 'relation_to' } })?.target).toBe('relation-target-d');
			});

			it('reads the words when the body carries no code', () => {
				expect(refusalProblem(catalog(), said('field "title": validation error: option "a" is listed twice'), {})?.target).toBe('options-a');
				expect(refusalProblem(catalog(), reworded, {})).toBeNull();
			});
		});
	});
});
