import type { FieldType, Schema, SchemaField } from '@lyeve-labs/client';

/**
 * What the schema builder checks while the operator types, what a save would
 * change in the database, and the undo stack. Pure, so the page stays a view
 * over it and each rule is tested on its own.
 */

/*
 * The public delivery marks, until the client package types them. Both travel
 * in the definition the builder saves, and an absent mark reads as false.
 */
declare module '@lyeve-labs/client' {
	interface Schema {
		/** The published entries are served without a credential, on routes a CDN may cache. */
		public_delivery?: boolean;
		/** Each entry records the account that owns it. */
		with_owner?: boolean;
		/** Each entry records the organization its owner was in. The engine refuses it without `with_owner`. */
		with_organization?: boolean;
	}
	interface SchemaField {
		/** Never served on the public delivery routes. A system field cannot carry it. */
		private?: boolean;
		/** How a rich_text field stores its value: html, or a document. */
		format?: string;
		/** The values a text field may hold. */
		options?: string[];
		/** The field a slug is built from when a create leaves the slug empty. */
		source?: string;
		/** Set when the entry is created, and refused on an update that changes it. */
		read_only?: boolean;
		/** The fields of the object a json field holds. */
		fields?: SchemaField[];
		/** The json field holds a list of those objects rather than one. */
		repeatable?: boolean;
		/** The rules a value is held to, such as the moves between a field's options. */
		validation?: { rule: string; params?: Record<string, unknown>; message?: string }[];
	}
	interface Schema {
		/** Indexes over two or more fields of the content type. */
		indexes?: SchemaIndex[];
	}
}

/*
 * The catalog keys above, the index shape and the slug type below are in the
 * client's next release. This alias and those declarations go once the
 * console depends on that release.
 */
export interface SchemaIndex {
	fields: string[];
	unique?: boolean;
}

/** Every field type the builder offers: the client's, and slug. */
export type BuilderFieldType = FieldType | 'slug';

/** A field's type, read as the builder's wider union. */
export const typeOf = (f: { field_type: string }): BuilderFieldType => f.field_type as BuilderFieldType;

/** The engine's identifier rule, which every table and column name passes. */
const IDENTIFIER = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const MAX_IDENTIFIER = 63;

/**
 * Names the engine adds to a table itself. A field called one of them saves
 * a second column of the same name, which the database refuses after the
 * definition has already been read as valid.
 */
export const RESERVED_FIELD_NAMES = ['id', 'tenant_id', 'created_at', 'updated_at', 'deleted_at', '_locale'] as const;

export interface Problem {
	/** The field the problem belongs to, or null for the schema itself. */
	fieldId: string | null;
	/** The id of the control that fixes it, so the problems list can focus it. */
	target: string;
	/**
	 * Where it is, in the words the editor shows: the machine name, a field
	 * by its name, or a field not named yet by its type and its row.
	 */
	where: string;
	/** What is wrong or missing, as a sentence that makes sense beside `where`. */
	message: string;
}

/** A field as the problems list names it. A new one has no name yet, so its type and row stand in. */
function fieldWhere(f: SchemaField, row: number): string {
	if (f.name) return `Field ${f.name}`;
	return `New ${f.field_type.replace(/_/g, ' ')} field, row ${row}`;
}

function identifierProblem(name: string, what: string): string | null {
	if (!name) return `Enter a ${what} name.`;
	if (name.length > MAX_IDENTIFIER) return `The ${what} name is longer than ${MAX_IDENTIFIER} characters.`;
	if (!IDENTIFIER.test(name)) return `Use only letters, digits and underscores in the ${what} name, and do not start it with a digit.`;
	return null;
}

/**
 * The field types a translation makes sense on.
 *
 * Free text and nothing else, which the engine enforces rather than merely
 * documents. A translated number is a different number, a translated date is a
 * different instant, and a translated relation, media reference or uid points
 * at something that does not exist. A unique field is refused from the other
 * direction: one constraint cannot be satisfied in several languages at once.
 */
export const LOCALIZABLE_FIELD_TYPES = ['text', 'rich_text', 'url'] as const;

/** Whether a field of this type may carry the localized mark. */
export function isLocalizableFieldType(fieldType: string): boolean {
	return (LOCALIZABLE_FIELD_TYPES as readonly string[]).includes(fieldType);
}

/** Whether this field may be marked localized, and why not when it may not. */
export function localizableProblem(field: {
	field_type: string;
	unique?: boolean;
}): string | null {
	if (!isLocalizableFieldType(field.field_type)) {
		return `A ${field.field_type.replace(/_/g, ' ')} field is the same value in every language.`;
	}
	if (field.unique) {
		return 'A unique field is a key, and one key cannot cover several languages.';
	}
	return null;
}

/**
 * Clears the localized mark once the field can no longer carry it, and
 * returns why, or null when nothing was cleared.
 *
 * The engine refuses the mark rather than dropping it, so a mark left on a
 * field that changed type or became unique fails the whole save. The builder
 * drops it at the moment of the change instead, and the reason it returns is
 * shown beside the control, so nobody goes on believing the field translates.
 */
export function dropUnlocalizableMark(field: {
	field_type: string;
	unique?: boolean;
	localized?: boolean;
}): string | null {
	if (!field.localized) return null;
	const why = localizableProblem(field);
	if (why === null) return null;
	field.localized = false;
	return why;
}

/** The control that edits a field's name, by the id the page gives it. */
export const fieldNameTarget = (fieldId: string) => `field-name-${fieldId}`;

/** The field types a slug may be built from: the ones whose value is plain text. */
export const SLUG_SOURCE_TYPES = ['text', 'email', 'url'] as const;

/**
 * How many levels of fields a definition holds, counted from a field of the
 * content type. A json field's fields are the second level and theirs the
 * third, which take no fields of their own.
 */
export const MAX_FIELD_DEPTH = 3;

/** The field types a field inside a json field may not have. */
export const NESTED_REFUSED_TYPES = ['relation', 'media', 'rich_text'] as const;

/** The most fields one index names. The tenant column leads every index, and MySQL keys at most 16 columns. */
export const MAX_INDEX_FIELDS = 15;

/**
 * Why a field's options cannot be saved, or null. The engine takes options on
 * a text field only, and the builder clears them on any other type.
 */
function optionsProblem(f: SchemaField): string | null {
	const options = f.options;
	if (!options) return null;
	if (options.length === 0) return 'Enter at least one option, or empty the box.';
	if (options.some((o) => o === '')) return 'Remove the empty line between the options.';
	const twice = options.find((o, i) => options.indexOf(o) !== i);
	if (twice !== undefined) return `Remove the second ${twice} from the options.`;
	if (f.default !== undefined && f.default !== null && !options.includes(f.default as string)) {
		return `Add the default value, ${String(f.default)}, to the options.`;
	}
	return null;
}

/** Why a slug's source cannot be saved, or null. A slug may have no source. */
function sourceProblem(s: Schema, f: SchemaField, renaming: Renaming | null): string | null {
	if (typeOf(f) !== 'slug' || !f.source) return null;
	if (f.source === f.name) return 'A slug cannot be built from itself. Choose another field.';
	const src = named(s, f.source, renaming);
	if (!src) return `${f.source} is not a field of this content type. Choose another field.`;
	if (!(SLUG_SOURCE_TYPES as readonly string[]).includes(src.field_type)) {
		return `${src.name} is ${article(src.field_type)} ${src.field_type} field. Choose a text, email or url field.`;
	}
	return null;
}

const article = (word: string) => (/^[aeiou]/.test(word) ? 'an' : 'a');

/**
 * The problems of the fields inside a json field, each named by its path
 * through the field names and targeted by its path through the row indexes.
 */
function nestedProblems(f: SchemaField, fieldId: string, at: string, named: string, out: Problem[]) {
	if (f.repeatable && !f.fields?.length) {
		out.push({ fieldId, target: `json-repeatable-${at}`, where: `Field ${named}`, message: 'Add a field for each item to hold, or clear Repeatable.' });
	}
	const children = f.fields ?? [];
	const count = new Map<string, number>();
	for (const n of children) count.set(n.name.toLowerCase(), (count.get(n.name.toLowerCase()) ?? 0) + 1);
	children.forEach((n, i) => {
		const path = `${at}.${i}`;
		const where = n.name ? `Field ${named}.${n.name}` : `New field in ${named}, row ${i + 1}`;
		const name = identifierProblem(n.name, 'field');
		if (name) out.push({ fieldId, target: fieldNameTarget(path), where, message: name });
		else if ((count.get(n.name.toLowerCase()) ?? 0) > 1) {
			out.push({ fieldId, target: fieldNameTarget(path), where, message: `${n.name} is used by more than one field here.` });
		}
		const options = optionsProblem(n);
		if (options) out.push({ fieldId, target: `options-${path}`, where, message: options });
		nestedProblems(n, fieldId, path, `${named}.${n.name || 'new field'}`, out);
	});
}

/**
 * The problems of the indexes over several fields. Each names two to
 * MAX_INDEX_FIELDS fields of the content type that keep a column an index
 * can key, and no two name the same fields in the same order. An index that
 * is not unique may also name a timestamp the content type keeps.
 */
function indexProblems(s: Schema, out: Problem[], renaming: Renaming | null) {
	const seen = new Set<string>();
	(s.indexes ?? []).forEach((ix, i) => {
		const push = (message: string) => out.push({ fieldId: null, target: `index-fields-${i}`, where: `Index ${i + 1}`, message });
		if (ix.fields.length < 2) return push('Choose at least two fields.');
		if (ix.fields.length > MAX_INDEX_FIELDS) return push(`Choose at most ${MAX_INDEX_FIELDS} fields.`);
		for (const name of ix.fields) {
			if (name === 'created_at' || name === 'updated_at') {
				if (!s[`with_${name}`]) return push(`This content type does not keep ${name}. Turn it on in Table settings, or remove it from the index.`);
				if (ix.unique) return push(`A unique index cannot include ${name}, which the engine sets on every entry. Remove it, or clear Unique.`);
				continue;
			}
			const f = named(s, name, renaming);
			if (!f) return push(`${name} is not a field of this content type. Remove it from the index.`);
			if (f.field_type === 'json' || f.field_type === 'rich_text') {
				return push(`An index cannot include ${name}, ${article(f.field_type)} ${f.field_type} field. Remove it.`);
			}
			if (f.field_type === 'relation' && f.relation_type && f.relation_type !== 'belongs_to') {
				return push(`An index cannot include ${name}, a ${f.relation_type} relation, which keeps no column on this table. Remove it.`);
			}
		}
		const key = ix.fields.join('\u0000');
		if (seen.has(key)) return push('Another index has the same fields in the same order.');
		seen.add(key);
	});
}

/** A plain decimal as the engine reads one: a sign, digits, a point and digits, with at least one digit. */
const PLAIN_DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)$/;

/** The engine's bound on a number column: a magnitude it stores alike on every dialect. */
const MAX_STORABLE_NUMBER = 1e28;

/** The most significant digits a JSON number holds for certain. */
const MAX_FLOAT_DIGITS = 15;

/** A JSON number as plain decimal text, or null when it holds more digits than a double keeps. */
function plainNumber(n: number): string | null {
	if (!Number.isFinite(n)) return null;
	const mantissa = n.toExponential().split('e')[0].replace(/[-.]/g, '');
	if (mantissa.length > MAX_FLOAT_DIGITS) return null;
	return n.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 });
}

/** Whether a decimal(precision, scale) column holds v, read as the engine reads it. */
function decimalFits(v: unknown, precision: number, scale: number): boolean {
	let text: string | null;
	if (typeof v === 'string') text = v;
	else if (typeof v === 'number') text = plainNumber(v);
	else return false;
	if (text === null || !PLAIN_DECIMAL.test(text)) return false;
	const [whole, frac = ''] = text.replace(/^[+-]/, '').split('.');
	return whole.replace(/^0+/, '').length <= precision - scale && frac.replace(/0+$/, '').length <= scale;
}

/** A slug as the engine takes one: lowercase words of letters and digits joined by single hyphens, at most 255 characters. */
function isSlug(s: string): boolean {
	if (s === '' || [...s].length > 255 || s.normalize('NFC') !== s) return false;
	return s.split('-').every((part) => /^[\p{L}\p{Nd}][\p{L}\p{Nd}\p{M}]*$/u.test(part) && [...part].every((c) => c.toLowerCase() === c));
}

/** The most characters a text value holds in a column an index keys, on every database. */
const KEYED_TEXT_CHARS = 255;

/** The types stored as text, which an index bounds to KEYED_TEXT_CHARS. */
const TEXT_LIKE_TYPES = new Set<BuilderFieldType>(['text', 'slug', 'rich_text', 'email', 'url', 'media']);

/** The longest plain text a rich text default keeps here, well under every limit the engine cuts rich text at. */
const MAX_PLAIN_RICH_TEXT_BYTES = 16384;

/** Whether an index keys f: its own index or unique mark, or one of the content type's indexes. */
function keyed(f: SchemaField, s?: Schema): boolean {
	if (f.indexed || f.unique) return true;
	const name = f.name.toLowerCase();
	return (s?.indexes ?? []).some((ix) => ix.fields.some((n) => n.toLowerCase() === name));
}

/** Whether year, month and day name a day of the calendar, from year 1. */
function realDay(year: number, month: number, day: number): boolean {
	if (year < 1 || month < 1 || month > 12 || day < 1) return false;
	const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
	return day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

const DATE_SHAPE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The shapes the engine reads a date or datetime in: to the minute with a T, or to the second, a fraction and a zone. */
const INSTANT_SHAPE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})|[T ](\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-](\d{2}):(\d{2}))?)?$/;

function isDate(s: string): boolean {
	const m = DATE_SHAPE.exec(s);
	return m !== null && realDay(Number(m[1]), Number(m[2]), Number(m[3]));
}

function isInstant(s: string): boolean {
	const m = INSTANT_SHAPE.exec(s);
	if (m === null || !realDay(Number(m[1]), Number(m[2]), Number(m[3]))) return false;
	const [hour, minute] = m[4] !== undefined ? [m[4], m[5]] : [m[6], m[7]];
	if (hour !== undefined && (Number(hour) > 23 || Number(minute) > 59 || Number(m[8]) > 59)) return false;
	return m[9] === undefined || (Number(m[9]) <= 23 && Number(m[10]) <= 59);
}

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An http or https address with a host, and nothing a request line refuses. */
const WEB_URL_SHAPE = /^https?:\/\/[A-Za-z0-9.-]*[A-Za-z0-9][A-Za-z0-9.-]*(?::\d{1,5})?(?:[/?#][\x21-\x7e]*)?$/i;

function isWebURL(s: string): boolean {
	return WEB_URL_SHAPE.test(s) && !/%(?![0-9a-f]{2})/i.test(s);
}

/**
 * Whether a field's default is a value its type takes, by the checks the
 * engine runs on a value of that type: the value's kind, a whole number in
 * range for an integer, the digits a decimal holds, a slug's shape, an
 * address for an email field, and one of the options when there are any. An
 * empty default passes, as it does there.
 *
 * A url, uid, date or datetime default is held to the engine's own reading of
 * such a value, because a database column or the url rule refuses the rest on
 * the first create that leaves the field out. A text default is held to the
 * length an indexed column stores. Where this cannot tell exactly, it answers
 * false: the default is then removed and the row says so, rather than kept
 * and refused later with nothing on screen to fix it.
 */
export function defaultFits(f: SchemaField, s?: Schema): boolean {
	const v = f.default;
	if (v === undefined || v === null || v === '' || f.field_type === 'relation') return true;
	if (Array.isArray(v) ? v.length === 0 : typeof v === 'object' && Object.keys(v).length === 0) return true;
	const type = typeOf(f);
	switch (type) {
		case 'boolean':
			return typeof v === 'boolean';
		case 'number':
			if (typeof v === 'string') return PLAIN_DECIMAL.test(v.trim()) && Math.abs(Number(v)) < MAX_STORABLE_NUMBER;
			return typeof v === 'number' && Math.abs(v) < MAX_STORABLE_NUMBER;
		case 'integer':
			if (typeof v === 'number') return Number.isInteger(v) && Math.abs(v) < 2 ** 53;
			return typeof v === 'string' && /^[+-]?\d+$/.test(v) && Math.abs(Number(v)) <= Number.MAX_SAFE_INTEGER;
		case 'decimal': {
			const precision = f.precision ?? 18;
			return decimalFits(v, precision, decimalScale(f));
		}
		case 'json':
			return true;
		case 'uid':
			return typeof v === 'string' && UUID_SHAPE.test(v);
		case 'date':
			return typeof v === 'string' && isDate(v);
		case 'datetime':
			return typeof v === 'string' && isInstant(v);
	}
	if (typeof v !== 'string' || !TEXT_LIKE_TYPES.has(type)) return false;
	if (keyed(f, s) && [...v].length > KEYED_TEXT_CHARS) return false;
	switch (type) {
		case 'slug':
			return isSlug(v);
		case 'email':
			return /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/.test(v);
		case 'url':
			return isWebURL(v);
		case 'rich_text':
			return !v.includes('<') && new TextEncoder().encode(v).length <= MAX_PLAIN_RICH_TEXT_BYTES;
	}
	return !f.options?.length || f.options.includes(v);
}

/**
 * Deletes the keys a field's type cannot carry, after its type changed, and
 * reports whether that removed the default. The engine refuses each of them
 * on another type rather than dropping it, and the builder offers no control
 * for them there, so a key left behind would fail the save with nothing on
 * screen to clear it.
 */
export function clearForType(f: SchemaField, s?: Schema): boolean {
	const type = typeOf(f);
	if (type !== 'decimal') {
		delete f.precision;
		delete f.scale;
	}
	if (type !== 'text') delete f.options;
	if (type !== 'slug') delete f.source;
	if (type !== 'json') {
		delete f.fields;
		delete f.repeatable;
	}
	if (type === 'relation') delete f.read_only;
	if (type !== 'rich_text') delete f.format;
	// The default was checked against the old type, and the builder has no
	// control to change it, so one the new type refuses would block every save.
	if (defaultFits(f, s)) return false;
	delete f.default;
	return true;
}

/**
 * A field whose name is being typed, and the name its references used when
 * the typing started. The slugs and the indexes name a field by its name, so
 * they keep that name until the new one is committed, and until then they
 * are read as naming the field by its row.
 */
export interface Renaming {
	fieldId: string;
	from: string;
}

/**
 * Starts a rename of a field, or returns null when its references cannot be
 * told apart from another field's, because it has no name or shares one.
 */
export function startRename(s: Schema, f: SchemaField): Renaming | null {
	if (!f.id || !f.name || s.fields.some((x) => x !== f && x.name === f.name)) return null;
	return { fieldId: f.id, from: f.name };
}

/**
 * Commits a rename: the slugs built from the field and the indexes that name
 * it take its new name. An empty name, or one another field holds, is left
 * for the problems list, and the references keep the old one.
 */
export function commitRename(s: Schema, r: Renaming | null) {
	const f = r && s.fields.find((x) => x.id === r.fieldId);
	if (!r || !f) return;
	const to = f.name;
	if (!to || to === r.from || s.fields.some((x) => x !== f && x.name === to)) return;
	for (const x of s.fields) if (x.source === r.from) x.source = to;
	for (const ix of s.indexes ?? []) ix.fields = ix.fields.map((n) => (n === r.from ? to : n));
}

/** The field a reference names, read through a rename in progress. */
function named(s: Schema, name: string, renaming: Renaming | null): SchemaField | undefined {
	if (renaming && name === renaming.from) {
		const f = s.fields.find((x) => x.id === renaming.fieldId);
		if (f) return f;
	}
	return s.fields.find((x) => x.name === name && !x.system);
}

/** Takes a removed field out of the slugs built from it and the indexes that name it. */
export function dropFieldRefs(s: Schema, name: string) {
	if (!name || s.fields.some((x) => x.name === name)) return;
	for (const x of s.fields) if (x.source === name) delete x.source;
	for (const ix of s.indexes ?? []) ix.fields = ix.fields.filter((n) => n !== name);
}

/** A field's options as the box shows them, one value a line. */
export const optionsText = (f: SchemaField): string => (f.options ?? []).join('\n');

/**
 * Writes the options box into the field. Empty lines before the first value
 * and after the last are left out, so a new line typed or pasted at the end
 * stores nothing, and an empty box stores no options, so the field takes any
 * text. A line ending pasted from another system loses its carriage return.
 */
export function setOptions(f: SchemaField, text: string) {
	const lines = text.replace(/\r/g, '').split('\n');
	while (lines.length > 0 && lines[0] === '') lines.shift();
	while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
	if (lines.length === 0) delete f.options;
	else f.options = lines;
}

/**
 * Everything that would make a save fail, in the order the page shows it.
 *
 * Duplicates compare without case: MySQL and SQL Server fold column names, so
 * `Title` and `title` are one column there and two here.
 */
export function problemsOf(schema: Schema, others: Schema[], isNew: boolean, renaming: Renaming | null = null): Problem[] {
	const out: Problem[] = [];
	const nameProblem = identifierProblem(schema.name, 'table');
	const tableWhere = 'Machine name';
	if (nameProblem) out.push({ fieldId: null, target: 'schema-name', where: tableWhere, message: nameProblem });
	else if (isNew && others.some((s) => s.name.toLowerCase() === schema.name.toLowerCase())) {
		out.push({ fieldId: null, target: 'schema-name', where: tableWhere, message: `A content type named ${schema.name} already exists.` });
	}

	const seen = new Map<string, number>();
	for (const f of schema.fields) {
		if (f.system) continue;
		const key = f.name.toLowerCase();
		seen.set(key, (seen.get(key) ?? 0) + 1);
	}

	let row = 0;
	for (const f of schema.fields) {
		if (f.system) continue;
		row++;
		const id = f.id ?? f.name;
		const target = fieldNameTarget(id);
		const where = fieldWhere(f, row);
		const p = identifierProblem(f.name, 'field');
		if (p) out.push({ fieldId: id, target, where, message: p });
		else if ((RESERVED_FIELD_NAMES as readonly string[]).includes(f.name.toLowerCase())) {
			out.push({ fieldId: id, target, where, message: `${f.name} is a system column. Choose another name.` });
		} else if ((seen.get(f.name.toLowerCase()) ?? 0) > 1) {
			out.push({ fieldId: id, target, where, message: `${f.name} is used by more than one field.` });
		}
		if (f.field_type === 'decimal') {
			// The engine's defaults when the definition names neither.
			const most = Math.min(f.precision ?? 18, 30);
			if (decimalScale(f) > most) {
				out.push({ fieldId: id, target: `decimal-scale-${id}`, where, message: `Enter a scale of at most ${most}.` });
			}
		}
		if (f.field_type === 'relation') {
			if (!f.relation_to) {
				out.push({ fieldId: id, target: `relation-target-${id}`, where, message: 'Choose the content type this relation points at.' });
			} else if (f.relation_to === schema.name && f.relation_type !== 'has_many') {
				out.push({ fieldId: id, target: `relation-type-${id}`, where, message: 'A relation to its own content type has to be Has many.' });
			}
			if (f.read_only) out.push({ fieldId: id, target: `read-only-${id}`, where, message: 'A relation field cannot be read-only.' });
		}
		const options = optionsProblem(f);
		if (options) out.push({ fieldId: id, target: `options-${id}`, where, message: options });
		const source = sourceProblem(schema, f, renaming);
		if (source) out.push({ fieldId: id, target: `slug-source-${id}`, where, message: source });
		if (f.field_type === 'json') nestedProblems(f, id, id, f.name || 'new field', out);
	}
	indexProblems(schema, out, renaming);
	return out;
}

/** The code and params the engine answers a refused definition with. */
export interface Refused {
	code?: unknown;
	params?: unknown;
}

/** The codes whose params say where a refused definition is. */
const DEFINITION_CODES = ['SCHEMA_DEFINITION_INVALID', 'SCHEMA_SELF_MANY_TO_MANY'];

/**
 * The engine's save refusal as a problem on the control that fixes it, or
 * null when it names none, which leaves it to the banner.
 *
 * A refusal that carries a definition code is placed by its params alone: the
 * field's path, the definition key and an index's position. One without a
 * code is placed by its words, because an older schema plugin answers no
 * code and its message is all there is to read.
 */
export function refusalProblem(s: Schema, message: string, refused: Refused = {}): Problem | null {
	if (typeof refused.code === 'string' && DEFINITION_CODES.includes(refused.code)) {
		const params = refused.params && typeof refused.params === 'object' ? (refused.params as Record<string, unknown>) : {};
		return codedProblem(s, message, params);
	}
	return wordedProblem(s, message);
}

/** A row's name as a refusal shows it: a character outside these as a question mark, cut to 64. */
const shownName = (name: string) => Array.from(name, (c) => (/[A-Za-z0-9_\-:]/.test(c) ? c : '?')).join('').slice(0, 64);

/**
 * The row a refusal's field path names, and its path through the row indexes.
 * A segment is matched as the engine shows a name, so a refused name that
 * held a dot, sent back with a question mark, still finds its row.
 */
function rowAt(s: Schema, path: string): { fieldId: string; at: string; field: SchemaField; nested: boolean } | null {
	const [head, ...rest] = path.split('.');
	const top = s.fields.find((f) => !f.system && shownName(f.name) === head);
	if (!top) return null;
	const fieldId = top.id ?? top.name;
	let at = fieldId;
	let field: SchemaField = top;
	for (const part of rest) {
		const i = (field.fields ?? []).findIndex((n) => shownName(n.name) === part);
		if (i < 0) return null;
		at = `${at}.${i}`;
		field = field.fields![i];
	}
	return { fieldId, at, field, nested: rest.length > 0 };
}

/**
 * The control that sets a definition key on a row, or null when the row
 * shows none for it. A nested row has only its name, type, options and the
 * repeatable box of a json field.
 */
function keyTarget(key: unknown, f: SchemaField, at: string, nested: boolean): string | null {
	switch (key) {
		case 'name':
			return fieldNameTarget(at);
		case 'field_type':
			return `field-type-${at}`;
		case 'options':
			return f.field_type === 'text' ? `options-${at}` : null;
		case 'repeatable':
			return f.field_type === 'json' ? `json-repeatable-${at}` : null;
	}
	if (nested) return null;
	switch (key) {
		case 'read_only':
			return `read-only-${at}`;
		case 'source':
			return typeOf(f) === 'slug' ? `slug-source-${at}` : null;
		case 'precision':
			return f.field_type === 'decimal' ? `decimal-precision-${at}` : null;
		case 'scale':
			return f.field_type === 'decimal' ? `decimal-scale-${at}` : null;
		case 'relation_to':
			return f.field_type === 'relation' ? `relation-target-${at}` : null;
	}
	return null;
}

function codedProblem(s: Schema, message: string, params: Record<string, unknown>): Problem | null {
	const why = sentence(/validation error: ([^\n]+)/.exec(message)?.[1] ?? message);
	if (params.key === 'indexes') {
		const i = params.index;
		if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= (s.indexes?.length ?? 0)) return null;
		return { fieldId: null, target: `index-fields-${i}`, where: `Index ${i + 1}`, message: why };
	}
	// The builder has no control for the cross-field rules, and a refusal
	// that names no field has no row to land on.
	if (typeof params.field !== 'string') return null;
	const row = rowAt(s, params.field);
	if (!row) return null;
	const target = keyTarget(params.key, row.field, row.at, row.nested) ?? fieldNameTarget(row.at);
	return { fieldId: row.fieldId, target, where: `Field ${params.field}`, message: why };
}

/**
 * A refusal without a code, placed by its words. The engine names what it
 * refused at the start of its message: a field by its path through the field
 * names, such as lines.sku, or an index by its position. The words after the
 * path pick the control: the options box, the slug's source, the read-only
 * box, the repeatable box or the type, and the name otherwise.
 */
function wordedProblem(s: Schema, message: string): Problem | null {
	const index = /\bindexes\[(\d+)\]: validation error: ([^\n]+)/.exec(message);
	if (index) {
		const i = Number(index[1]);
		if (i >= (s.indexes?.length ?? 0)) return null;
		return { fieldId: null, target: `index-fields-${i}`, where: `Index ${i + 1}`, message: sentence(index[2]) };
	}
	const named = /\bfield "([^"]+)": validation error: ([^\n]+)/.exec(message);
	if (!named) return null;
	const [head, ...rest] = named[1].split('.');
	const top = s.fields.find((f) => !f.system && f.name === head);
	if (!top) return null;
	const fieldId = top.id ?? top.name;
	let at = fieldId;
	let node: SchemaField = top;
	for (const part of rest) {
		const i = (node.fields ?? []).findIndex((n) => n.name === part);
		if (i < 0) return null;
		at = `${at}.${i}`;
		node = node.fields![i];
	}
	const why = named[2];
	const target = /option/.test(why)
		? `options-${at}`
		: /source|built from itself/.test(why)
			? `slug-source-${at}`
			: /read_only/.test(why)
				? `read-only-${at}`
				: /repeatable/.test(why)
					? `json-repeatable-${at}`
					: /field_type|cannot be (relation|media|rich_text)\b/.test(why)
						? `field-type-${at}`
						: fieldNameTarget(at);
	return { fieldId, target, where: `Field ${named[1]}`, message: sentence(why) };
}

/** The engine's reason as a sentence: a capital first and a period last. */
function sentence(why: string): string {
	const t = why.trim().replace(/[.]+$/, '');
	return `${t.charAt(0).toUpperCase()}${t.slice(1)}.`;
}

export interface Change {
	renames: { from: string; to: string }[];
	drops: string[];
	retypes: { name: string; from: string; to: string }[];
	/** System columns the save removes. */
	systemDrops: string[];
}

/** The column that holds each entry's owner. */
export const OWNER_COLUMN = '_owner';

const SYSTEM_FLAGS: [keyof Schema, string][] = [
	['with_created_at', 'created_at'],
	['with_updated_at', 'updated_at'],
	['with_soft_delete', 'deleted_at'],
	['with_owner', OWNER_COLUMN],
	['with_organization', '_org'],
];

/**
 * What a save does to columns that may already hold data.
 *
 * Fields are matched by the id the page gives each row, not by name, so a
 * field whose name changed is a rename. The engine diffs by name, and without
 * this it reads a rename as a new column and a dropped one, and the data in
 * the old column goes with the drop.
 */
export function changesOf(saved: Schema | null, next: Schema): Change {
	const change: Change = { renames: [], drops: [], retypes: [], systemDrops: [] };
	if (!saved) return change;
	const before = new Map(saved.fields.filter((f) => !f.system && f.id).map((f) => [f.id as string, f]));
	const after = new Map(next.fields.filter((f) => !f.system && f.id).map((f) => [f.id as string, f]));
	for (const [id, old] of before) {
		const now = after.get(id);
		if (!now) {
			change.drops.push(old.name);
			continue;
		}
		if (now.name && now.name !== old.name) {
			// A relation's key column is not named after the field, so the
			// column rename route cannot move it. Renaming one is a drop of the
			// old relation and a new one, and the dialog says so.
			if (old.field_type === 'relation' || now.field_type === 'relation') change.drops.push(old.name);
			else change.renames.push({ from: old.name, to: now.name });
		}
		if (now.field_type !== old.field_type) {
			change.retypes.push({ name: now.name || old.name, from: old.field_type, to: now.field_type });
		} else if (now.field_type === 'decimal' && decimalType(now) !== decimalType(old)) {
			// A new precision or scale rewrites the column the way a new type does.
			change.retypes.push({ name: now.name || old.name, from: decimalType(old), to: decimalType(now) });
		}
	}
	for (const [flag, column] of SYSTEM_FLAGS) {
		if (saved[flag] && !next[flag]) change.systemDrops.push(column);
	}
	return change;
}

/**
 * A decimal field's scale. One left out is 2, or the precision when that is
 * smaller, as the engine reads it.
 */
export function decimalScale(f: SchemaField): number {
	return f.scale ?? Math.min(2, f.precision ?? 18);
}

/** A decimal field's column type, with the engine's defaults where the definition names none. */
function decimalType(f: SchemaField): string {
	return `decimal(${f.precision ?? 18},${decimalScale(f)})`;
}

/** Whether a change touches data that already exists. */
export function isRisky(c: Change): boolean {
	return c.renames.length + c.drops.length + c.retypes.length + c.systemDrops.length > 0;
}

/** The definition as the engine stores it: the page's row ids are its own. */
export function wireSchema(s: Schema): Schema {
	return { ...s, fields: s.fields.map(({ id: _id, ...f }) => f as SchemaField) };
}

/** A comparable form, so dirty is a comparison and an undo back to the saved state clears it. */
export function canonical(s: Schema | null): string {
	return s ? JSON.stringify(wireSchema(s)) : '';
}

/**
 * What a run of a table's queue did. A canceled change is a drop, or a clear
 * of one tenant's values, whose column a definition uses again, so the engine
 * kept the column and its values instead of running it.
 */
export function appliedMessage(applied: number, canceled: number): string {
	const ran = applied === 1 ? 'Applied one queued change' : `Applied ${applied} queued changes`;
	if (canceled === 0) return ran;
	const kept = canceled === 1 ? 'One was canceled because a content type still uses its column.' : `${canceled} were canceled because a content type still uses their columns.`;
	return `${ran}. ${kept}`;
}

/** How long after an edit the next one still joins the same undo step. */
export const COALESCE_MS = 800;

/**
 * An undo stack of serialized snapshots.
 *
 * Stored as strings because the schema on screen is a Svelte proxy and a held
 * reference would change under the entry that remembers it. Edits closer
 * together than `COALESCE_MS` replace the top entry, so typing a name is one
 * step rather than one per key.
 */
export function createSchemaHistory(initial: Schema, now: () => number = Date.now) {
	let stack = [JSON.stringify(initial)];
	let index = 0;
	let lastPush = 0;
	return {
		push(s: Schema) {
			const snap = JSON.stringify(s);
			if (snap === stack[index]) return;
			const t = now();
			stack = stack.slice(0, index + 1);
			if (index > 0 && t - lastPush < COALESCE_MS) stack[index] = snap;
			else {
				stack.push(snap);
				index++;
			}
			lastPush = t;
		},
		undo(): Schema | null {
			if (index === 0) return null;
			index--;
			lastPush = 0;
			return JSON.parse(stack[index]) as Schema;
		},
		redo(): Schema | null {
			if (index >= stack.length - 1) return null;
			index++;
			lastPush = 0;
			return JSON.parse(stack[index]) as Schema;
		},
		canUndo: () => index > 0,
		canRedo: () => index < stack.length - 1,
	};
}

export type SchemaHistory = ReturnType<typeof createSchemaHistory>;
