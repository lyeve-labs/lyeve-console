import type { SchemaField } from '@lyeve-labs/client';
import { typeOf } from '#lib/schema/editor.ts';

/**
 * Calendar and clock components of a timestamp, with no zone applied yet.
 * `offsetMinutes` is minutes east of UTC when the text named a zone and null
 * when it did not, which is the only thing that decides how the parts are read.
 */
type TimeParts = {
	year: number;
	month: number;
	day: number;
	hour: number;
	minute: number;
	second: number;
	ms: number;
	offsetMinutes: number | null;
};

/** What a timestamp with no zone designator means in a given direction. */
type DefaultZone = 'utc' | 'local';

/**
 * RFC 3339 and the HTML `datetime-local` value share this shape. Seconds, the
 * fraction and the zone are all optional, and MySQL renders DATETIME with a
 * space instead of the T.
 */
const TIMESTAMP_PATTERN =
	/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.(\d+))?(Z|z|[+-]\d{2}:?\d{2})?)?$/;

/**
 * Split a timestamp into integers without handing the text to the Date parser.
 *
 * `new Date('2026-01-02')` is UTC midnight by specification while
 * `new Date('2026-01-02T00:00')` is local midnight, so one parser applied to
 * both shapes lands in two different zones. Reading the digits here keeps the
 * zone decision at the call site, where the direction of the conversion is
 * known.
 */
function parseTimestamp(text: string): TimeParts | null {
	const m = TIMESTAMP_PATTERN.exec(text.trim());
	if (!m) return null;
	const [, y, mo, d, h, mi, s, frac, zone] = m;
	const hour = h ? Number(h) : 0;
	const minute = mi ? Number(mi) : 0;
	const second = s ? Number(s) : 0;
	if (hour > 23 || minute > 59 || second > 60) return null;
	let offsetMinutes: number | null = null;
	if (zone) {
		if (zone === 'Z' || zone === 'z') {
			offsetMinutes = 0;
		} else {
			const sign = zone.startsWith('-') ? -1 : 1;
			const digits = zone.slice(1).replace(':', '');
			const zh = Number(digits.slice(0, 2));
			const zm = Number(digits.slice(2, 4));
			if (zh > 23 || zm > 59) return null;
			offsetMinutes = sign * (zh * 60 + zm);
		}
	}
	return {
		year: Number(y),
		month: Number(mo),
		day: Number(d),
		hour,
		minute,
		second,
		// A Date holds milliseconds, so anything finer is truncated here rather
		// than rounded into the next millisecond.
		ms: frac ? Number(`${frac}000`.slice(0, 3)) : 0,
		offsetMinutes,
	};
}

/**
 * Turn parsed components into the instant they name.
 *
 * Parts that carry their own offset are absolute. Parts that do not are read
 * in `defaultZone`: server data is stored in UTC, and the value of an
 * the kit's DateTimePicker holds the operator's local wall clock.
 */
function instantFromParts(parts: TimeParts, defaultZone: DefaultZone): Date | null {
	const { year, month, day, hour, minute, second, ms, offsetMinutes } = parts;
	let dt: Date;
	if (offsetMinutes === null && defaultZone === 'local') {
		dt = new Date(year, month - 1, day, hour, minute, second, ms);
		// The constructor maps years 0 through 99 into the 1900s, so 0099 would
		// silently become 1999.
		dt.setFullYear(year, month - 1, day);
		// An impossible date such as February 30 rolls forward instead of
		// failing, so compare the components back.
		if (dt.getMonth() !== month - 1 || dt.getDate() !== day) return null;
	} else {
		dt = new Date(Date.UTC(year, month - 1, day, hour, minute, second, ms));
		dt.setUTCFullYear(year, month - 1, day);
		if (dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return null;
		if (offsetMinutes) dt = new Date(dt.getTime() - offsetMinutes * 60_000);
	}
	return Number.isNaN(dt.getTime()) ? null : dt;
}

/** Resolve a stored or form value to the instant it names, or null. */
function toInstant(value: unknown, defaultZone: DefaultZone): Date | null {
	if (typeof value === 'number' && Number.isFinite(value)) return new Date(value);
	if (typeof value !== 'string') return null;
	const parts = parseTimestamp(value);
	return parts ? instantFromParts(parts, defaultZone) : null;
}

function pad(n: number, width: number): string {
	return String(n).padStart(width, '0');
}

/**
 * Render an instant as the operator's local wall clock, in the value format
 * the kit's DateTimePicker reads.
 *
 * Seconds and the fraction are emitted only when they carry information, so a
 * whole minute stays the two-part value the control shows by default. The
 * picker shows no fraction, and the field drops it from the display only.
 */
function formatLocalInput(dt: Date): string {
	const date = `${pad(dt.getFullYear(), 4)}-${pad(dt.getMonth() + 1, 2)}-${pad(dt.getDate(), 2)}`;
	const time = `${pad(dt.getHours(), 2)}:${pad(dt.getMinutes(), 2)}`;
	const s = dt.getSeconds();
	const ms = dt.getMilliseconds();
	if (ms !== 0) return `${date}T${time}:${pad(s, 2)}.${pad(ms, 3)}`;
	if (s !== 0) return `${date}T${time}:${pad(s, 2)}`;
	return `${date}T${time}`;
}

/**
 * Render an instant as the UTC timestamp the API stores. Assembled from the
 * UTC components rather than taken from toISOString so the format is fixed
 * here and cannot drift with the year.
 */
function formatUtcInstant(dt: Date): string {
	const date = `${pad(dt.getUTCFullYear(), 4)}-${pad(dt.getUTCMonth() + 1, 2)}-${pad(dt.getUTCDate(), 2)}`;
	const time = `${pad(dt.getUTCHours(), 2)}:${pad(dt.getUTCMinutes(), 2)}:${pad(dt.getUTCSeconds(), 2)}`;
	return `${date}T${time}.${pad(dt.getUTCMilliseconds(), 3)}Z`;
}

/**
 * A stored datetime as the local wall clock the kit's DateTimePicker reads.
 * A value that cannot be read is handed through, so the operator sees what
 * is stored.
 */
export function datetimeInput(stored: unknown): string {
	const dt = toInstant(stored, 'utc');
	return dt ? formatLocalInput(dt) : String(stored);
}

/**
 * The day a stored value falls on, as `YYYY-MM-DD`, or an empty string when it
 * names none. A date is its own day in every zone. A datetime falls on a day
 * of the reader's zone, the one its form control shows.
 */
export function dayOf(f: SchemaField, stored: unknown): string {
	const dt = toInstant(stored, 'utc');
	if (!dt) return '';
	return (f.field_type === 'datetime' ? formatLocalInput(dt) : formatUtcInstant(dt)).slice(0, 10);
}

/** A local wall clock from the DateTimePicker as the UTC instant the API stores. */
export function datetimeStored(input: string): string {
	const dt = toInstant(input, 'local');
	return dt ? formatUtcInstant(dt) : input;
}

/** Whether a value counts as empty the way the engine counts it: absent, null, '', or an empty list or object. */
export function isEmptyValue(v: unknown): boolean {
	if (v === null || v === undefined || v === '') return true;
	if (Array.isArray(v)) return v.length === 0;
	if (typeof v === 'object') return Object.keys(v).length === 0;
	return false;
}

/**
 * Whether the form shows a read-only field locked: the entry exists and the
 * field holds a value. The engine refuses an update that changes such a
 * value, and takes one for a read-only field that holds none.
 */
export function isLocked(f: SchemaField, stored?: Record<string, unknown>): boolean {
	return f.read_only === true && stored !== undefined && !isEmptyValue(stored[fieldKey(f)]);
}

/** Whether the engine builds this slug from its source when a create leaves it empty. */
export function buildsSlug(f: SchemaField): boolean {
	return typeOf(f) === 'slug' && Boolean(f.source);
}

/** Whether the form asks for a value: a slug the engine builds on create is not asked for. */
export function isRequired(f: SchemaField, creating: boolean): boolean {
	return f.required === true && !(creating && buildsSlug(f));
}

/** What a field with options asks for: each option by name when there are a few. */
export function chooseMessage(f: SchemaField): string {
	const options = f.options ?? [];
	if (options.length === 0 || options.length > 5) return 'Choose one of the options.';
	if (options.length === 1) return `Choose ${options[0]}.`;
	return `Choose ${options.slice(0, -1).join(', ')} or ${options.at(-1)}.`;
}

/** The longest option a SegmentedControl draws as one short segment. */
const SHORT_OPTION = 20;

/**
 * The choices a field with options offers. An optional field adds None,
 * which posts nothing. A value stored before the options were set stays a
 * choice of its own, so the control shows it and the form never replaces it.
 * Two to four short choices are segments, and more are a list.
 */
export function optionChoices(
	f: SchemaField,
	value: unknown,
): { choices: { value: string; label: string }[]; stale: string | null; segmented: boolean } {
	const options = f.options ?? [];
	const held = value === null || value === undefined ? '' : String(value);
	const stale = held !== '' && !options.includes(held) ? held : null;
	const choices = [
		...(f.required ? [] : [{ value: '', label: 'None' }]),
		...options.map((o) => ({ value: o, label: o })),
		...(stale === null ? [] : [{ value: stale, label: stale }]),
	];
	const count = options.length + (f.required ? 0 : 1);
	const segmented = count <= 4 && options.every((o) => o.length <= SHORT_OPTION);
	return { choices, stale, segmented };
}

/** A rich_text value stored as a document, as the API reads it back. */
export type RichTextDocument = { document: unknown; html: string };

export function isRichTextDocument(v: unknown): v is RichTextDocument {
	return v !== null && typeof v === 'object' && 'document' in v && typeof (v as { html?: unknown }).html === 'string';
}

/**
 * The HTML of a rich_text value. A field with format document reads as an
 * object holding the document and the HTML drawn from it. Any other field
 * reads as the HTML itself.
 */
export function richTextHtml(v: unknown): string {
	if (isRichTextDocument(v)) return v.html;
	return v === null || v === undefined ? '' : String(v);
}

/**
 * Returns the key used in formValues for a field.
 * For belongs_to relation fields the FK column is {name}_id.
 */
export function fieldKey(f: SchemaField): string {
	if (f.field_type === 'relation' && (f.relation_type === 'belongs_to' || !f.relation_type)) {
		return (f.relation_fk_name ?? `${f.name}_id`);
	}
	return f.name;
}

/** Each field's type, and what a relation points at, by its form key. A form value belongs to the type it was filled for. */
export function fieldTypes(fields: SchemaField[]): Record<string, string> {
	return Object.fromEntries(
		fields.filter((f) => !f.system).map((f) => [fieldKey(f), `${f.field_type} ${f.relation_type ?? ''} ${f.relation_to ?? ''}`]),
	);
}

/**
 * Build an empty form state for creating a new entry.
 * Booleans default to false. Everything else defaults to ''.
 */
export function buildEmpty(fields: SchemaField[]): Record<string, unknown> {
	return Object.fromEntries(
		fields
			.filter((f) => !f.system)
			.map((f) => {
				if (f.field_type === 'boolean') return [fieldKey(f), false];
				if (f.field_type === 'relation' && (f.relation_type === 'has_many' || f.relation_type === 'many_to_many')) return [f.name, []];
				// A choice starts on the default the engine would fill, so the
				// control shows the value the entry is created with.
				if (f.options?.length && typeof f.default === 'string' && f.options.includes(f.default)) return [fieldKey(f), f.default];
				return [fieldKey(f), ''];
			}),
	);
}

/**
 * Build a form state from existing server data (for editing).
 * Converts server types to form-friendly representations.
 */
export function buildFromData(
	fields: SchemaField[],
	data: Record<string, unknown>,
): Record<string, unknown> {
	return Object.fromEntries(
		fields
			.filter((f) => !f.system)
			.map((f) => {
				const key = fieldKey(f);
				const v = data[key] ?? data[f.name];
				if (f.field_type === 'boolean') return [key, Boolean(v)];
				if (f.field_type === 'rich_text') return [key, richTextHtml(v)];
				if (f.field_type === 'datetime' && v) {
					// The control reads its value as local time with no zone, so a UTC
					// wall clock would shift the stored instant on every save.
					return [key, datetimeInput(v)];
				}
				if (f.field_type === 'json' && v !== null && v !== undefined) {
					return [key, typeof v === 'string' ? v : JSON.stringify(v, null, 2)];
				}
				// many_to_many / has_many: value is an array of IDs from _relations endpoint
				if (f.field_type === 'relation' && (f.relation_type === 'has_many' || f.relation_type === 'many_to_many')) {
					return [f.name, Array.isArray(v) ? v : []];
				}
				return [key, v ?? ''];
			}),
	);
}

/**
 * Client-side required field validation.
 * Returns an error map. Empty map means all fields are valid.
 */
export function validate(
	fields: SchemaField[],
	formValues: Record<string, unknown>,
	creating = false,
): Record<string, string> {
	const errors: Record<string, string> = {};
	for (const f of fields) {
		if (!isRequired(f, creating) || f.system) continue;
		const v = formValues[fieldKey(f)];
		if (f.field_type === 'boolean') continue;
		if (v === null || v === undefined || v === '') {
			errors[f.name] = f.options?.length ? chooseMessage(f) : `Enter ${f.name}.`;
		} else if (f.field_type === 'rich_text') {
			if (isBlankRichText(String(v))) errors[f.name] = `Enter ${f.name}.`;
		}
	}
	return errors;
}

/**
 * An integer field's value as the API takes it. The form holds the digits as
 * text. A JSON number past 2^53 is rounded by every JSON reader in
 * JavaScript, so a plain integer outside the safe range goes as its digit
 * string, which the API reads exactly. Anything else goes as typed, so the
 * API refuses it with its own message for the field.
 */
function integerValue(val: unknown): unknown {
	if (val === null || val === undefined) return null;
	const text = String(val).trim();
	if (text === '') return null;
	if (!/^-?\d+$/.test(text)) return text;
	const n = Number(text);
	return Number.isSafeInteger(n) ? n : text;
}

/**
 * Serialize form values to a JSON string ready to POST to the API.
 * Handles number coercion, boolean casting, JSON parsing, and the local wall
 * clock of a datetime field back to the UTC instant the API stores.
 * many_to_many / has_many fields are excluded (handled via the relations endpoint).
 * `stored` is the entry as it was read, so a document field left unedited
 * goes back as its stored document, a datetime left unedited goes back as
 * stored, and a read-only field that holds a value goes back unchanged.
 */
export function serialize(
	fields: SchemaField[],
	formValues: Record<string, unknown>,
	stored: Record<string, unknown> = {},
): string {
	const out: Record<string, unknown> = {};
	for (const f of fields) {
		if (f.system) continue;
		// Nothing here holds a value for these three: many_to_many goes to
		// the relations endpoint, and has_one and has_many are read from the
		// other table. A has_one sent under its name would reach the insert as
		// a column that does not exist and fail the whole save.
		if (f.field_type === 'relation' && (f.relation_type === 'has_one' || f.relation_type === 'has_many' || f.relation_type === 'many_to_many')) continue;
		const key = fieldKey(f);
		const val = formValues[key];
		const kept = stored[key];
		if (isLocked(f, stored)) {
			// The engine refuses an update that changes it, and reads a full
			// body that leaves it out as clearing it.
			out[key] = kept;
		} else if (f.field_type === 'datetime' && val && kept && val === datetimeInput(kept)) {
			// The control holds milliseconds at most, so the stored text goes
			// back whole: an unrelated save keeps the microseconds it holds.
			out[key] = kept;
		} else if (f.field_type === 'rich_text' && isRichTextDocument(kept) && val === kept.html) {
			// The editor shows only the HTML. The stored document can hold what
			// HTML cannot carry, so an unedited field sends the document back
			// rather than HTML the engine would read into a new one.
			out[key] = kept;
		} else if (f.field_type === 'integer') {
			out[key] = integerValue(val);
		} else if (f.field_type === 'decimal') {
			// A decimal is exact digits as a string, sent as typed less the
			// spaces around it. The API refuses a value it cannot hold rather
			// than rounding it, so nothing is rounded here either.
			const text = val === null || val === undefined ? '' : String(val).trim();
			out[key] = text === '' ? null : text;
		} else if (f.field_type === 'number') {
			out[key] = val === '' || val === null || val === undefined ? null : Number(val);
		} else if (f.field_type === 'boolean') {
			out[key] = Boolean(val);
		} else if (f.field_type === 'json' && typeof val === 'string' && val.trim() === '') {
			// The editor and the form of its fields both hold an empty value as
			// empty text, and a json column cannot store an empty string.
			out[key] = null;
		} else if (f.field_type === 'json') {
			try {
				out[key] = typeof val === 'string' ? JSON.parse(val) : val;
			} catch {
				out[key] = val;
			}
		} else if (f.field_type === 'datetime' && val) {
			// The form value is the operator's local wall clock. Reading it as UTC
			// would move the stored instant on a save that changed nothing.
			out[key] = datetimeStored(String(val));
		} else {
			out[key] = val === '' ? null : (val ?? null);
		}
	}
	return JSON.stringify(out);
}

/** A decimal without the zeros and the plus sign the API adds or drops when it stores one. */
function decimalDigits(text: string): string {
	const parts = /^([+-]?)0*(\d*)(?:\.(\d*?)0*)?$/.exec(text);
	if (!parts) return text;
	const digits = `${parts[2] || '0'}${parts[3] ? `.${parts[3]}` : ''}`;
	return parts[1] === '-' && digits !== '0' ? `-${digits}` : digits;
}

/** The elements whose edges take no space. */
const BLOCKS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'br', 'hr', 'pre']);

/** The code languages the API stores. It drops any other class. */
const LANGUAGES = new Set(
	('bash c cpp csharp css diff dockerfile go html java javascript json jsx kotlin markdown php python ruby rust ' +
		'sql svelte swift toml tsx typescript vue yaml').split(' '),
);

/**
 * Rich text without what the API drops from the editor's HTML or writes another
 * way. Outside a code block a run of white space reads as one space, also
 * across a mark, and one at the edge of a block as none. An empty paragraph is
 * dropped. One pass over the text, because a long one is read on the server.
 */
function storedHtml(html: string): string {
	const out: string[] = [];
	let code = false;
	// Whether a space here adds nothing, and the text whose last space is the
	// block's own edge if the block ends next.
	let spaced = true;
	let last = -1;
	for (const part of html.replaceAll('&nbsp;', '\u{A0}').split(/(<[^<>]*>)/)) {
		if (part.startsWith('<') && part.endsWith('>')) {
			const name = /^<\/?([a-z0-9]+)/i.exec(part)?.[1].toLowerCase() ?? '';
			if (BLOCKS.has(name)) {
				if (last >= 0) out[last] = out[last].replace(/ $/, '');
				last = -1;
				spaced = true;
				if (name === 'pre') code = !part.startsWith('</');
			}
			const language = name === 'code' ? (/ class="language-(\w+)"/.exec(part)?.[1] ?? '') : '';
			out.push(part.replace(LANGUAGES.has(language) ? / (?:target|rel)="[^"]*"/g : / (?:target|rel|class)="[^"]*"/g, ''));
			continue;
		}
		let text = code ? part : part.replace(/[ \t\n\f\r]+/g, ' ');
		if (!code && spaced && text.startsWith(' ')) text = text.slice(1);
		if (!text) continue;
		if (!code) {
			spaced = text.endsWith(' ');
			last = spaced ? out.length : -1;
		}
		out.push(text);
	}
	return out.join('').replaceAll('<p></p>', '');
}

/** A short hash (cyrb53), which needs no secure context as the browser's own does. */
function hash(text: string): string {
	let a = 0xdeadbeef;
	let b = 0x41c6ce57;
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		a = Math.imul(a ^ c, 2654435761);
		b = Math.imul(b ^ c, 1597334677);
	}
	a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
	b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
	return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/**
 * One short text for the values an entry holds, equal for what a save sent and
 * what the API then stores. The API gives a time, a decimal, rich text and an
 * object's keys back in a form of its own. An empty value counts as none, so
 * a field the reader's rules hide changes nothing.
 */
export function valuesDigest(fields: SchemaField[], data: Record<string, unknown>): string {
	const values = JSON.parse(serialize(fields, buildFromData(fields, data))) as Record<string, unknown>;
	for (const f of fields) {
		const key = fieldKey(f);
		const value = values[key];
		if (value === false && f.field_type === 'boolean') values[key] = null;
		if (typeof value !== 'string') continue;
		if (f.field_type === 'decimal') values[key] = decimalDigits(value);
		if (f.field_type === 'rich_text') values[key] = storedHtml(value);
		// By its instant, because the form's wall clock names two of them in the
		// hour a time zone repeats.
		if (f.field_type === 'datetime') values[key] = toInstant(data[key], 'utc')?.getTime() ?? value;
	}
	const held = Object.entries(values).filter(([, value]) => value !== null && value !== '');
	const sorted = (_key: string, value: unknown) =>
		value !== null && typeof value === 'object' && !Array.isArray(value)
			? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
			: value;
	return hash(JSON.stringify(Object.fromEntries(held), sorted));
}

/** The tags the editor leaves around text that is gone. An image, a rule or anything else is content. */
const TEXT_TAGS = /<\/?(?:p|h[1-6]|ul|ol|li|blockquote|pre|code|br)\b[^>]*>|&nbsp;/g;

/** Whether rich text holds nothing a reader would see, such as the `<p></p>` of an editor typed in and cleared. */
export function isBlankRichText(html: string): boolean {
	return html.replace(TEXT_TAGS, '').trim() === '';
}

/**
 * Extract many_to_many fields with their selected IDs from formValues.
 * Used by the content edit page to call the relations endpoint after saving.
 */
export function extractM2MRelations(
	fields: SchemaField[],
	formValues: Record<string, unknown>,
): Array<{ fieldName: string; ids: string[] }> {
	return fields
		.filter((f) => !f.system && f.field_type === 'relation' && f.relation_type === 'many_to_many')
		.map((f) => ({
			fieldName: f.name,
			ids: (Array.isArray(formValues[f.name]) ? formValues[f.name] as unknown[] : [])
				.map(String)
				.filter(Boolean),
		}));
}

/** The links of one many_to_many field a save adds and removes. */
export interface LinkChanges {
	add: string[];
	remove: string[];
}

/** What turns the links `from` into the links `to`. */
export function linkChanges(from: readonly string[], to: readonly string[]): LinkChanges {
	return {
		add: to.filter((id) => !from.includes(id)),
		remove: from.filter((id) => !to.includes(id)),
	};
}

/** The links `stored` with `changes` made to them. */
export function changeLinks(stored: readonly string[], changes: LinkChanges): string[] {
	const kept = stored.filter((id) => !changes.remove.includes(id));
	return [...kept, ...changes.add.filter((id) => !kept.includes(id))];
}

/**
 * The links each many_to_many field gained and lost between `stored` and
 * `formValues`, without the fields that did not change. A save posts these
 * rather than the whole set, so a link somebody else added since the entry
 * was read stays.
 */
export function changedLinks(
	fields: SchemaField[],
	stored: Record<string, unknown>,
	formValues: Record<string, unknown>,
): Record<string, LinkChanges> {
	const held = new Map(extractM2MRelations(fields, stored).map((r) => [r.fieldName, r.ids]));
	return Object.fromEntries(
		extractM2MRelations(fields, formValues)
			.map((r) => [r.fieldName, linkChanges(held.get(r.fieldName) ?? [], r.ids)] as const)
			.filter(([, { add, remove }]) => add.length + remove.length > 0),
	);
}

/**
 * `changes` for a save after one whose link writes in `tried` may or may not
 * have landed. The entry as it was read no longer says what is stored, so each
 * of those links is sent as `formValues` holds it. The save skips one that is
 * already so.
 */
export function settleLinks(
	changes: Record<string, LinkChanges>,
	tried: Record<string, LinkChanges>,
	formValues: Record<string, unknown>,
): Record<string, LinkChanges> {
	const settled = Object.entries(tried).map(([field, was]) => {
		const now = changes[field] ?? { add: [], remove: [] };
		const ids = [...new Set([...was.add, ...was.remove, ...now.add, ...now.remove])];
		const held = formValues[field] as string[];
		return [field, { add: ids.filter((id) => held.includes(id)), remove: ids.filter((id) => !held.includes(id)) }];
	});
	return { ...changes, ...Object.fromEntries(settled) };
}
