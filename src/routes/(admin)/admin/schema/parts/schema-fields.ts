import type { Schema, SchemaField } from '@lyeve-labs/client';
import type { SelectOption } from '@lyeve-labs/ui-kit';
import { relationKind } from '#lib/relations.ts';
import { dropFieldRefs } from '#lib/schema/editor.ts';

/**
 * The field types, grouped and searchable.
 *
 * The labels stay the machine names the API stores, so what the picker says
 * is what the schema holds and what the docs call it. The friendly words go
 * in `keywords`, where they find the row without renaming it.
 */
export const FIELD_TYPE_OPTIONS: SelectOption[] = [
	{ value: 'text', label: 'text', group: 'Text', keywords: ['string', 'varchar', 'enum', 'options'] },
	{ value: 'rich_text', label: 'rich_text', group: 'Text', keywords: ['html', 'body', 'wysiwyg'] },
	{ value: 'email', label: 'email', group: 'Text' },
	{ value: 'url', label: 'url', group: 'Text', keywords: ['link', 'href'] },
	{ value: 'slug', label: 'slug', group: 'Text', keywords: ['permalink', 'url segment'] },
	{ value: 'uid', label: 'uid', group: 'Text', keywords: ['identifier', 'uuid'] },
	{ value: 'number', label: 'number', group: 'Numbers and dates', keywords: ['float', 'double'] },
	{ value: 'integer', label: 'integer', group: 'Numbers and dates', keywords: ['int', 'bigint', 'whole number'] },
	{ value: 'decimal', label: 'decimal', group: 'Numbers and dates', keywords: ['numeric', 'money', 'price', 'currency'] },
	{ value: 'boolean', label: 'boolean', group: 'Numbers and dates', keywords: ['true', 'false', 'flag'] },
	{ value: 'date', label: 'date', group: 'Numbers and dates' },
	{ value: 'datetime', label: 'datetime', group: 'Numbers and dates', keywords: ['timestamp'] },
	{ value: 'json', label: 'json', group: 'Structured', keywords: ['object', 'array', 'list', 'component'] },
	{ value: 'media', label: 'media', group: 'Structured', keywords: ['image', 'file', 'upload'] },
	// Its own group, so the heading says the word. Under Structured it would
	// sit below the fold of a picker that opens scrolled to the top, past
	// media, where nobody looking for relations thinks to scroll.
	{ value: 'relation', label: 'relation', group: 'Relations', keywords: ['foreign key', 'fk', 'reference', 'join', 'belongs to', 'has many'] },
];

/** Names a field in a control's accessible name, before it has been named. */
export function fieldLabel(f: SchemaField): string {
	return f.name || 'new field';
}

/** Returns true if a field is a timestamp column (created_at / updated_at). */
export function isTimestamp(f: SchemaField) {
	return f.name === 'created_at' || f.name === 'updated_at';
}

/**
 * How many field rows fill a window of this height below the editor's
 * header. A row is one line where the editor is wide and wraps where it is
 * narrow. The sizes come from a saved type of plain fields in a 900 px tall
 * window: its first row starts 421 px down at 1440 px wide and 600 px down at
 * 390, and a row with its gap takes 88 px on one line and 210 px wrapped. A
 * wrong guess only moves when a row draws: too many costs time in the click,
 * and too few fades the last rows in on screen one frame later.
 */
export function firstFieldRows(windowHeight: number, wide: boolean) {
	const header = 400;
	const row = wide ? 88 : 210;
	return Math.max(1, Math.ceil((windowHeight - header) / row));
}

export function addField(schema: Schema) {
	schema.fields = [
		...schema.fields,
		{ id: crypto.randomUUID(), name: '', field_type: 'text', required: false, unique: false, indexed: false },
	];
}

/**
 * A relation is a field whose type is relation, and that is the one fact
 * the editor never said. This adds one already typed, so the panel that
 * asks for the kind and the target opens without a trip through the picker.
 */
export function addRelation(schema: Schema, target?: string) {
	schema.fields = [
		...schema.fields,
		{
			id: crypto.randomUUID(),
			name: target ? relationFieldName(schema, target) : '',
			field_type: 'relation',
			relation_type: 'belongs_to',
			relation_to: target,
			required: false,
			unique: false,
			indexed: false,
		},
	];
}

/**
 * A relation drawn on the canvas arrives with a target and no name. It is
 * named after the target, or parent when a schema points at itself, with a
 * number added when the schema already has a field of that name.
 */
export function relationFieldName(s: Schema, target: string): string {
	const base = target === s.name ? 'parent' : target.toLowerCase();
	const taken = new Set(s.fields.map((f) => f.name));
	if (!taken.has(base)) return base;
	let n = 2;
	while (taken.has(`${base}_${n}`)) n++;
	return `${base}_${n}`;
}

/**
 * Removes a row at once. It is one undo away, and a save that would drop a
 * column with data in it says so, with the row count, before it runs.
 */
export function removeField(schema: Schema, fieldId: string) {
	const field = schema.fields.find((f) => f.id === fieldId);
	if (!field || field.system) return;
	schema.fields = schema.fields.filter((f) => f.id !== fieldId);
	dropFieldRefs(schema, field.name);
}

/**
 * No relation stores a column under its own name, so Idx on one indexes
 * nothing and the save fails naming a column the operator never typed. A
 * belongs_to is indexed by its foreign key already. The other three kinds
 * keep no column here at all, so Req on them has nothing to make NOT NULL
 * and the engine skips relations in validation besides.
 *
 * A json field cannot be an index key: MySQL refuses one and SQL Server
 * stores the value where no index reaches, so the engine refuses the save.
 */
export function inertFlags(field: SchemaField): { indexed: string | null; required: string | null } {
	if (field.field_type === 'json') {
		return { indexed: 'A json field cannot be indexed.', required: null };
	}
	if (field.field_type !== 'relation') return { indexed: null, required: null };
	const kind = relationKind(field.relation_type);
	return {
		indexed:
			kind.type === 'belongs_to'
				? 'Already indexed by its foreign key.'
				: 'This relation has no column here to index.',
		required:
			kind.type === 'belongs_to'
				? null
				: 'This relation has no column here to require. Its key is stored in ' + kind.storage + '.',
	};
}

export function dropInertFlags(field: SchemaField) {
	const inert = inertFlags(field);
	if (inert.indexed) field.indexed = false;
	if (inert.required) field.required = false;
	if (field.field_type === 'json') field.unique = false;
}

/**
 * One line for each field type, under the row that has it. The picker keeps
 * the machine names the API stores, so this is where a reader learns what
 * each one holds.
 */
export const FIELD_TYPE_DESCRIPTIONS: Record<string, string> = {
	text: 'Plain text of any length.',
	rich_text: 'Formatted text with headings, links and lists.',
	email: 'An email address. A malformed one is refused.',
	url: 'A web address.',
	uid: 'An identifier in UUID form.',
	slug: 'A URL segment such as my-first-post, built from another field when left empty.',
	number: 'A number that can have decimals.',
	integer: 'A whole number.',
	decimal: 'An exact number with a fixed count of decimals, for prices and money.',
	boolean: 'Yes or no.',
	date: 'A calendar date with no time.',
	datetime: 'A date and a time.',
	json: 'Structured data, such as an object or a list.',
	media: 'A file from the Media library.',
	relation: 'A link to entries of another content type.',
};

/** The content API path a content type answers on, from its machine name. */
export function contentApiPath(name: string): string {
	return `/api/v1/content/${name}`;
}
