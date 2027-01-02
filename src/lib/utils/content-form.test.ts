import { describe, it, expect } from 'vitest';
import type { SchemaField } from '@lyeve-labs/client';
import {
	fieldKey,
	buildEmpty,
	buildFromData,
	validate,
	serialize,
	extractM2MRelations,
	changeLinks,
	isBlankRichText,
	changedLinks,
	settleLinks,
	valuesDigest,
} from './content-form';

// helpers

function field(overrides: Partial<SchemaField> & { name: string; field_type: string }): SchemaField {
	return {
		required: false,
		unique: false,
		indexed: false,
		system: false,
		...overrides,
	};
}

// fieldKey

describe('fieldKey', () => {
	it('returns field name for non-relation fields', () => {
		expect(fieldKey(field({ name: 'title', field_type: 'text' }))).toBe('title');
	});

	it('returns {name}_id for belongs_to relation', () => {
		expect(fieldKey(field({ name: 'author', field_type: 'relation', relation_type: 'belongs_to' }))).toBe('author_id');
	});

	it('uses relation_fk_name override when provided', () => {
		expect(fieldKey(field({ name: 'author', field_type: 'relation', relation_type: 'belongs_to', relation_fk_name: 'user_id' }))).toBe('user_id');
	});

	it('returns field name for has_many relations', () => {
		expect(fieldKey(field({ name: 'notes', field_type: 'relation', relation_type: 'has_many' }))).toBe('notes');
	});
});

// buildEmpty

describe('buildEmpty', () => {
	it('defaults text fields to empty string', () => {
		const result = buildEmpty([field({ name: 'title', field_type: 'text' })]);
		expect(result).toEqual({ title: '' });
	});

	it('defaults boolean fields to false', () => {
		const result = buildEmpty([field({ name: 'active', field_type: 'boolean' })]);
		expect(result).toEqual({ active: false });
	});

	it('defaults has_many / many_to_many to empty array', () => {
		const result = buildEmpty([
			field({ name: 'tags', field_type: 'relation', relation_type: 'many_to_many', relation_to: 'tags' }),
		]);
		expect(result).toEqual({ tags: [] });
	});

	it('skips system fields', () => {
		const result = buildEmpty([
			field({ name: 'id', field_type: 'uid', system: true }),
			field({ name: 'title', field_type: 'text' }),
		]);
		expect(result).toEqual({ title: '' });
	});

	it('uses FK column name for belongs_to', () => {
		const result = buildEmpty([field({ name: 'author', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'users' })]);
		expect(result).toEqual({ author_id: '' });
	});
});

// buildFromData

describe('buildFromData', () => {
	it('reads values from server data', () => {
		const result = buildFromData(
			[field({ name: 'title', field_type: 'text' })],
			{ title: 'Hello' },
		);
		expect(result).toEqual({ title: 'Hello' });
	});

	it('converts boolean values', () => {
		const result = buildFromData(
			[field({ name: 'active', field_type: 'boolean' })],
			{ active: 1 },
		);
		expect(result.active).toBe(true);
	});

	it('converts json to formatted string', () => {
		const result = buildFromData(
			[field({ name: 'meta', field_type: 'json' })],
			{ meta: { key: 'val' } },
		);
		expect(result.meta).toBe(JSON.stringify({ key: 'val' }, null, 2));
	});
});

// validate

describe('settleLinks', () => {
	const tried = { tags: { add: ['t1'], remove: ['t2'] } };

	it('sends each link whose write may have landed as the form holds it now', () => {
		expect(settleLinks({}, tried, { tags: ['t2'] })).toEqual({ tags: { add: ['t2'], remove: ['t1'] } });
		expect(settleLinks({}, tried, { tags: ['t1'] })).toEqual({ tags: { add: ['t1'], remove: ['t2'] } });
	});

	it('keeps the changes made since, and a field nobody tried', () => {
		const changes = { tags: { add: ['t1', 't3'], remove: ['t2'] }, topics: { add: [], remove: ['p1'] } };
		expect(settleLinks(changes, tried, { tags: ['t1', 't3'], topics: [] })).toEqual(changes);
	});
});

describe('validate', () => {
	it('returns empty errors when all required fields are filled', () => {
		const errors = validate(
			[field({ name: 'title', field_type: 'text', required: true })],
			{ title: 'Hello' },
		);
		expect(errors).toEqual({});
	});

	it('reports error for empty required field', () => {
		const errors = validate(
			[field({ name: 'title', field_type: 'text', required: true })],
			{ title: '' },
		);
		expect(errors.title).toBeDefined();
	});

	it('does not validate boolean fields for emptiness', () => {
		const errors = validate(
			[field({ name: 'active', field_type: 'boolean', required: true })],
			{ active: false },
		);
		expect(errors).toEqual({});
	});

	it('skips system fields', () => {
		const errors = validate(
			[field({ name: 'id', field_type: 'uid', required: true, system: true })],
			{ id: '' },
		);
		expect(errors).toEqual({});
	});
});

// serialize

describe('serialize', () => {
	it('sends nothing for a relation whose key lives on the other table', () => {
		// A has_one value sent under the field name would reach the insert as a
		// column that does not exist and fail the whole save.
		const fields = [
			field({ name: 'title', field_type: 'text' }),
			field({ name: 'editor', field_type: 'relation', relation_type: 'has_one', relation_to: 'authors' }),
			field({ name: 'notes', field_type: 'relation', relation_type: 'has_many', relation_to: 'notes' }),
			field({ name: 'author', field_type: 'relation', relation_type: 'belongs_to', relation_to: 'authors' }),
		];
		const json = serialize(fields, { title: 't', editor: 'id-1', notes: ['id-2'], author_id: 'id-3' });
		expect(JSON.parse(json)).toEqual({ title: 't', author_id: 'id-3' });
	});

	it('serializes text field', () => {
		const json = serialize([field({ name: 'title', field_type: 'text' })], { title: 'hello' });
		expect(JSON.parse(json)).toEqual({ title: 'hello' });
	});

	it('coerces number field', () => {
		const json = serialize([field({ name: 'count', field_type: 'number' })], { count: '42' });
		expect(JSON.parse(json).count).toBe(42);
	});

	it('sends a safe integer as a number and a larger one as its digits', () => {
		const fields = [field({ name: 'n', field_type: 'integer' })];
		expect(JSON.parse(serialize(fields, { n: ' 42 ' })).n).toBe(42);
		expect(JSON.parse(serialize(fields, { n: '-9223372036854775808' })).n).toBe('-9223372036854775808');
		expect(JSON.parse(serialize(fields, { n: 9007199254740991 })).n).toBe(9007199254740991);
		expect(JSON.parse(serialize(fields, { n: '' })).n).toBeNull();
	});

	it('sends an integer that is not a plain whole number as typed, for the API to refuse', () => {
		const fields = [field({ name: 'n', field_type: 'integer' })];
		expect(JSON.parse(serialize(fields, { n: '12.5' })).n).toBe('12.5');
		expect(JSON.parse(serialize(fields, { n: '1e3' })).n).toBe('1e3');
	});

	it('sends a decimal as its trimmed string, never as a number', () => {
		const fields = [field({ name: 'price', field_type: 'decimal', precision: 10, scale: 2 })];
		expect(JSON.parse(serialize(fields, { price: ' 19.90 ' })).price).toBe('19.90');
		expect(JSON.parse(serialize(fields, { price: '' })).price).toBeNull();
	});

	it('sends a decimal holding a comma as typed, for the API to refuse rather than to read as a point', () => {
		const fields = [field({ name: 'price', field_type: 'decimal', precision: 10, scale: 2 })];
		expect(JSON.parse(serialize(fields, { price: '1,000' })).price).toBe('1,000');
	});

	it('null for empty number field', () => {
		const json = serialize([field({ name: 'count', field_type: 'number' })], { count: '' });
		expect(JSON.parse(json).count).toBeNull();
	});

	it('parses JSON field', () => {
		const json = serialize([field({ name: 'meta', field_type: 'json' })], { meta: '{"a":1}' });
		expect(JSON.parse(json).meta).toEqual({ a: 1 });
	});

	it('excludes has_many / many_to_many fields', () => {
		const json = serialize(
			[field({ name: 'tags', field_type: 'relation', relation_type: 'many_to_many' })],
			{ tags: ['id1'] },
		);
		expect(JSON.parse(json)).not.toHaveProperty('tags');
	});

	it('skips system fields', () => {
		const json = serialize(
			[field({ name: 'id', field_type: 'uid', system: true })],
			{ id: 'some-id' },
		);
		expect(JSON.parse(json)).not.toHaveProperty('id');
	});
});

// extractM2MRelations

describe('extractM2MRelations', () => {
	it('returns empty array when no m2m fields', () => {
		const result = extractM2MRelations(
			[field({ name: 'title', field_type: 'text' })],
			{ title: 'hello' },
		);
		expect(result).toEqual([]);
	});

	it('extracts m2m field ids', () => {
		const result = extractM2MRelations(
			[field({ name: 'tags', field_type: 'relation', relation_type: 'many_to_many' })],
			{ tags: ['id1', 'id2'] },
		);
		expect(result).toEqual([{ fieldName: 'tags', ids: ['id1', 'id2'] }]);
	});

	it('ignores system fields', () => {
		const result = extractM2MRelations(
			[field({ name: 'tags', field_type: 'relation', relation_type: 'many_to_many', system: true })],
			{ tags: ['id1'] },
		);
		expect(result).toEqual([]);
	});
});

describe('isBlankRichText', () => {
	it.each(['', '<p></p>', '<p><br></p>', '<p>&nbsp;</p>', '<h2></h2><p> </p>', '<ol><li><p></p></li></ol>', '<pre><code></code></pre>'])(
		'reads %j as blank',
		(html) => expect(isBlankRichText(html)).toBe(true),
	);

	it.each(['<p>a</p>', '<hr>', '<p><img src="/a.png"></p>', '<picture></picture>'])('reads %j as content', (html) =>
		expect(isBlankRichText(html)).toBe(false),
	);
});

describe('changes to many_to_many links', () => {
	const tags = field({ name: 'tags', field_type: 'relation', relation_type: 'many_to_many' });
	const topics = field({ name: 'topics', field_type: 'relation', relation_type: 'many_to_many' });

	it('names what each field gained and lost, and no field left as it was', () => {
		expect(
			changedLinks([tags, topics], { tags: ['t1', 't2'], topics: ['p1'] }, { tags: ['t2', 't3'], topics: ['p1'] }),
		).toEqual({ tags: { add: ['t3'], remove: ['t1'] } });
	});

	it('counts every link of a new entry as added', () => {
		expect(changedLinks([tags, topics], {}, { tags: ['t1'], topics: [] })).toEqual({ tags: { add: ['t1'], remove: [] } });
	});

	it('makes a change to links that moved on, and adds none twice', () => {
		expect(changeLinks(['t1', 't2', 't3'], { add: ['t3', 't4'], remove: ['t1', 'gone'] })).toEqual(['t2', 't3', 't4']);
	});
});

// serialize / buildFromData / validate. rich_text & JSON edge cases

describe('serialize - JSON and text edge cases', () => {
	it('sends an empty json field as null, which the column can hold', () => {
		const fields = [field({ name: 'meta', field_type: 'json' })];
		expect(JSON.parse(serialize(fields, { meta: '' })).meta).toBeNull();
		expect(JSON.parse(serialize(fields, { meta: '  \n ' })).meta).toBeNull();
	});

	it('keeps the raw value when JSON is malformed', () => {
		const json = serialize([field({ name: 'meta', field_type: 'json' })], { meta: '{ not json' });
		expect(JSON.parse(json).meta).toBe('{ not json');
	});

	it('coerces an empty text field to null', () => {
		const json = serialize([field({ name: 'title', field_type: 'text' })], { title: '' });
		expect(JSON.parse(json).title).toBeNull();
	});
});

describe('buildFromData - relation arrays', () => {
	it('passes through an array of related ids', () => {
		const result = buildFromData(
			[field({ name: 'tags', field_type: 'relation', relation_type: 'many_to_many' })],
			{ tags: ['a', 'b'] },
		);
		expect(result.tags).toEqual(['a', 'b']);
	});

	it('defaults a missing relation to an empty array', () => {
		const result = buildFromData(
			[field({ name: 'tags', field_type: 'relation', relation_type: 'has_many' })],
			{},
		);
		expect(result.tags).toEqual([]);
	});
});

describe('serialize - boolean coercion', () => {
	it('casts truthy/falsy boolean field values', () => {
		expect(JSON.parse(serialize([field({ name: 'active', field_type: 'boolean' })], { active: true })).active).toBe(true);
		expect(JSON.parse(serialize([field({ name: 'active', field_type: 'boolean' })], { active: false })).active).toBe(false);
	});
});

describe('rich_text stored as a document', () => {
	const doc = field({ name: 'doc', field_type: 'rich_text' });
	const stored = {
		doc: {
			document: { type: 'doc', content: [{ type: 'callout', attrs: { tone: 'note' }, content: [] }] },
			html: '<h2>Pasted heading</h2><ul><li><p>one</p></li></ul>',
		},
	};

	it('opens the editor on the HTML beside the document', () => {
		expect(buildFromData([doc], stored).doc).toBe(stored.doc.html);
	});

	it('sends the stored document back when the HTML was not edited', () => {
		const posted = JSON.parse(serialize([doc], buildFromData([doc], stored), stored));
		expect(posted.doc).toEqual(stored.doc);
	});

	it('sends the edited HTML, which the engine reads into a document', () => {
		const edited = '<h2>Pasted heading</h2><ul><li><p>one</p></li></ul><p>added</p>';
		const posted = JSON.parse(serialize([doc], { doc: edited }, stored));
		expect(posted.doc).toBe(edited);
	});
});

describe('validate - rich_text', () => {
	it.each(['<hr>', '<p></p><img src="/a.png">'])('takes a required value that holds no text, such as %s', (html) => {
		expect(validate([field({ name: 'intro', field_type: 'rich_text', required: true })], { intro: html })).toEqual({});
	});

	it('reports an error when rich_text contains only empty markup', () => {
		const errors = validate(
			[field({ name: 'body', field_type: 'rich_text', required: true })],
			{ body: '<p></p>' },
		);
		expect(errors.body).toBeDefined();
	});

	it('accepts rich_text with real content', () => {
		const errors = validate(
			[field({ name: 'body', field_type: 'rich_text', required: true })],
			{ body: '<p>Hello</p>' },
		);
		expect(errors).toEqual({});
	});
});

// datetime round trip
//
// There is no vitest.config.ts. The vitest block lives in vite.config.ts and
// pins no zone, so a machine in UTC would pass a build that corrupts every
// entry an operator east or west of it saves. Each case names its own zone and
// asserts a literal.

const when = field({ name: 'when', field_type: 'datetime' });

/** Run one case under a fixed zone. Node applies process.env.TZ immediately. */
function inTZ<T>(tz: string, fn: () => T): T {
	const previous = process.env.TZ;
	process.env.TZ = tz;
	try {
		return fn();
	} finally {
		if (previous === undefined) delete process.env.TZ;
		else process.env.TZ = previous;
	}
}

function toForm(tz: string, stored: unknown): unknown {
	return inTZ(tz, () => buildFromData([when], { when: stored }).when);
}

function toApi(tz: string, formValue: unknown): unknown {
	return inTZ(tz, () => JSON.parse(serialize([when], { when: formValue })).when);
}

/** Load then save with no edit, the pass that must not shift the stored instant. */
function roundTrip(tz: string, stored: string, passes = 1): unknown {
	return inTZ(tz, () => {
		let current: unknown = stored;
		for (let i = 0; i < passes; i++) {
			const form = buildFromData([when], { when: current });
			current = JSON.parse(serialize([when], form)).when;
		}
		return current;
	});
}

describe('datetime test harness', () => {
	it('actually applies the pinned zone', () => {
		// A worker thread holds a copy of process.env, so the assignment never
		// reaches V8 and every case below would quietly read the machine's zone.
		// vite.config.ts runs this file in a forked child for that reason.
		expect(inTZ('Etc/GMT-9', () => new Date(2026, 0, 2).getTimezoneOffset())).toBe(-540);
		expect(inTZ('America/New_York', () => new Date(2026, 0, 2).getTimezoneOffset())).toBe(300);
		expect(inTZ('UTC', () => new Date(2026, 0, 2).getTimezoneOffset())).toBe(0);
	});

	it('restores the ambient zone after a case', () => {
		const before = process.env.TZ;
		inTZ('Etc/GMT-9', () => null);
		expect(process.env.TZ).toBe(before);
	});
});

describe('buildFromData - datetime is the local wall clock of the stored instant', () => {
	it('renders a positive offset zone', () => {
		// Etc/GMT-9 is UTC+9 all year, its sign inverted by POSIX. 03:04:05Z is
		// 12:04:05 there.
		expect(toForm('Etc/GMT-9', '2026-01-02T03:04:05.000Z')).toBe('2026-01-02T12:04:05');
	});

	it('renders a negative offset zone, crossing back over the date', () => {
		// America/New_York is UTC-5 in January.
		expect(toForm('America/New_York', '2026-01-02T03:04:05.000Z')).toBe('2026-01-01T22:04:05');
	});

	it('renders UTC unchanged', () => {
		expect(toForm('UTC', '2026-01-02T03:04:05.000Z')).toBe('2026-01-02T03:04:05');
	});

	it('omits seconds for a whole minute', () => {
		expect(toForm('Etc/GMT-9', '2026-01-02T03:04:00.000Z')).toBe('2026-01-02T12:04');
	});

	it('keeps milliseconds', () => {
		expect(toForm('Etc/GMT-9', '2026-01-02T03:04:05.123Z')).toBe('2026-01-02T12:04:05.123');
	});

	it('honors an offset the stored value carries', () => {
		expect(toForm('UTC', '2026-01-02T12:04:05+09:00')).toBe('2026-01-02T03:04:05');
		expect(toForm('UTC', '2026-01-02T00:04:05-03:00')).toBe('2026-01-02T03:04:05');
	});

	it('reads a zone-less stored timestamp as UTC', () => {
		// A MySQL DATETIME column renders with a space and no zone. The engine
		// stores UTC, so reading it as local would move it by the offset.
		expect(toForm('Etc/GMT-9', '2026-01-02 03:04:05')).toBe('2026-01-02T12:04:05');
	});

	it('applies the offset in force on each side of a DST boundary', () => {
		// America/New_York moves to EDT at 02:00 on 2026-03-08. Two instants an
		// hour apart land two wall clock hours apart, which no fixed offset can
		// produce.
		expect(toForm('America/New_York', '2026-03-08T06:30:00.000Z')).toBe('2026-03-08T01:30');
		expect(toForm('America/New_York', '2026-03-08T07:30:00.000Z')).toBe('2026-03-08T03:30');
	});

	it('keeps a year below 0100 out of the 1900s', () => {
		expect(toForm('UTC', '0099-01-02T03:04:05.000Z')).toBe('0099-01-02T03:04:05');
	});

	it('leaves an empty value empty', () => {
		expect(toForm('Etc/GMT-9', '')).toBe('');
		expect(toForm('Etc/GMT-9', null)).toBe('');
		expect(inTZ('Etc/GMT-9', () => buildFromData([when], {}).when)).toBe('');
	});

	it('hands back an unparseable value unchanged', () => {
		expect(toForm('Etc/GMT-9', 'nope')).toBe('nope');
		expect(toForm('Etc/GMT-9', '2026-02-30T00:00:00Z')).toBe('2026-02-30T00:00:00Z');
		expect(toForm('Etc/GMT-9', '2026-13-02T00:00:00Z')).toBe('2026-13-02T00:00:00Z');
		expect(toForm('Etc/GMT-9', '2026-01-02T25:00:00Z')).toBe('2026-01-02T25:00:00Z');
	});
});

describe('serialize - datetime is a local wall clock going back to an instant', () => {
	it('reads the form value in a positive offset zone', () => {
		expect(toApi('Etc/GMT-9', '2026-01-02T12:04')).toBe('2026-01-02T03:04:00.000Z');
	});

	it('reads the form value in a negative offset zone', () => {
		expect(toApi('America/New_York', '2026-01-01T22:04:05')).toBe('2026-01-02T03:04:05.000Z');
	});

	it('reads the form value in UTC', () => {
		expect(toApi('UTC', '2026-01-02T03:04:05.123')).toBe('2026-01-02T03:04:05.123Z');
	});

	it('uses the offset in force on each side of a DST boundary', () => {
		expect(toApi('America/New_York', '2026-03-08T01:30')).toBe('2026-03-08T06:30:00.000Z');
		expect(toApi('America/New_York', '2026-03-08T03:30')).toBe('2026-03-08T07:30:00.000Z');
	});

	it('honors an explicit zone instead of reading it as local', () => {
		expect(toApi('America/New_York', '2026-01-02T03:04:05Z')).toBe('2026-01-02T03:04:05.000Z');
	});

	it('sends null for an empty value', () => {
		expect(toApi('Etc/GMT-9', '')).toBeNull();
	});

	it('keeps the raw value when the datetime is unparseable', () => {
		expect(toApi('Etc/GMT-9', 'not-a-date')).toBe('not-a-date');
		expect(toApi('Etc/GMT-9', '2026-02-30T00:00')).toBe('2026-02-30T00:00');
	});
});

describe('datetime round trip - load then save with no edit', () => {
	it('returns the stored instant byte for byte in a positive offset zone', () => {
		expect(roundTrip('Etc/GMT-9', '2026-01-02T03:04:00.000Z')).toBe('2026-01-02T03:04:00.000Z');
	});

	it('returns the stored instant byte for byte in a negative offset zone', () => {
		expect(roundTrip('America/New_York', '2026-01-02T03:04:00.000Z')).toBe('2026-01-02T03:04:00.000Z');
	});

	it('returns the stored instant byte for byte in UTC', () => {
		expect(roundTrip('UTC', '2026-01-02T03:04:00.000Z')).toBe('2026-01-02T03:04:00.000Z');
	});

	it('keeps seconds and milliseconds', () => {
		expect(roundTrip('Etc/GMT-9', '2026-01-02T03:04:05.000Z')).toBe('2026-01-02T03:04:05.000Z');
		expect(roundTrip('Etc/GMT-9', '2026-01-02T03:04:05.123Z')).toBe('2026-01-02T03:04:05.123Z');
	});

	it('holds across a DST boundary', () => {
		expect(roundTrip('America/New_York', '2026-03-08T06:30:00.000Z')).toBe('2026-03-08T06:30:00.000Z');
		expect(roundTrip('America/New_York', '2026-03-08T07:30:00.000Z')).toBe('2026-03-08T07:30:00.000Z');
	});

	it('does not drift over repeated saves', () => {
		// A save that reads the wall clock in the wrong zone moves the instant by
		// the offset on every pass.
		expect(roundTrip('Etc/GMT-9', '2026-01-02T03:04:00.000Z', 5)).toBe('2026-01-02T03:04:00.000Z');
		expect(roundTrip('America/New_York', '2026-01-02T03:04:00.000Z', 5)).toBe('2026-01-02T03:04:00.000Z');
	});

	it('canonicalizes an offset the API sent to the same instant in UTC', () => {
		expect(roundTrip('Etc/GMT-9', '2026-01-02T12:04:05+09:00')).toBe('2026-01-02T03:04:05.000Z');
	});
});


describe('serialize, a value saved unedited', () => {
	it('sends a datetime the operator did not change exactly as stored', () => {
		const fields = [field({ name: 'published_at', field_type: 'datetime' })];
		const stored = { published_at: '2026-12-17T10:20:30.123456Z' };

		const sent = JSON.parse(serialize(fields, buildFromData(fields, stored), stored));

		expect(sent.published_at).toBe('2026-12-17T10:20:30.123456Z');
	});

	it('sends a datetime the operator changed as the instant they chose', () => {
		const fields = [field({ name: 'published_at', field_type: 'datetime' })];
		const stored = { published_at: '2026-12-17T10:20:30.123456Z' };
		const values = buildFromData(fields, stored);
		values.published_at = String(values.published_at).replace(/^2026-12-17/, '2026-12-18');

		const sent = JSON.parse(serialize(fields, values, stored));

		expect(sent.published_at).toBe('2026-12-18T10:20:30.123Z');
	});

	it('sends a read-only field that holds a value as stored, whatever the form holds', () => {
		const fields = [field({ name: 'sku', field_type: 'text', read_only: true })];
		const stored = { sku: 'SKU-1' };

		const sent = JSON.parse(serialize(fields, { sku: 'changed' }, stored));

		expect(sent.sku).toBe('SKU-1');
	});
});

describe('serialize, a number past what a double holds', () => {
	it('sends an integer past 2^53 and a long decimal as their digits', () => {
		const fields = [field({ name: 'count', field_type: 'integer' }), field({ name: 'amount', field_type: 'decimal' })];

		const sent = JSON.parse(serialize(fields, { count: '9007199254740993', amount: '12345678901234567.89' }));

		expect(sent).toEqual({ count: '9007199254740993', amount: '12345678901234567.89' });
	});
});

describe('valuesDigest', () => {
	const fields = [
		{ name: 'title', field_type: 'text' },
		{ name: 'price', field_type: 'decimal' },
		{ name: 'intro', field_type: 'rich_text' },
		{ name: 'starts', field_type: 'datetime' },
		{ name: 'extra', field_type: 'json' },
		{ name: 'views', field_type: 'integer' },
		{ name: 'live', field_type: 'boolean' },
		{ name: 'author', field_type: 'relation', relation_type: 'belongs_to' },
	] as SchemaField[];
	const same = (a: Record<string, unknown>, b: Record<string, unknown>) => valuesDigest(fields, a) === valuesDigest(fields, b);

	// Each pair is what a save sent and what the API then stored.
	it.each([
		['a decimal at its scale', { price: '7' }, { price: '7.00' }],
		['a decimal typed with extra zeros', { price: '007.10' }, { price: '7.10' }],
		['a decimal typed with a sign', { price: '+3' }, { price: '3.00' }],
		['a negative zero', { price: '-0' }, { price: '0.00' }],
		['a link the editor added attributes to', { intro: '<p><a target="_blank" rel="noopener noreferrer nofollow" href="/a">x</a>&nbsp;y</p>' }, { intro: '<p><a href="/a">x</a>\u{A0}y</p>' }],
		['spaces the editor kept', { intro: '<p>a  b <em>c</em> </p><p> d</p>' }, { intro: '<p>a b <em>c</em></p><p>d</p>' }],
		['a space on both sides of the end of a mark', { intro: '<p>a <strong>b </strong> c</p>' }, { intro: '<p>a <strong>b </strong>c</p>' }],
		['empty paragraphs', { intro: '<p>a</p><p></p><p>b</p><p> </p>' }, { intro: '<p>a</p><p>b</p>' }],
		['rich text that holds a space alone', { intro: '<p> </p>' }, { intro: '' }],
		['a code language the API does not store', { intro: '<pre><code class="language-js">x</code></pre>' }, { intro: '<pre><code>x</code></pre>' }],
		['a class on a link', { intro: '<p><a class="btn" href="/a">x</a></p>' }, { intro: '<p><a href="/a">x</a></p>' }],
		['a time', { starts: '2026-05-01T10:00:00.000Z' }, { starts: '2026-05-01T10:00:00Z' }],
		['the keys of an object', { extra: { b: 1, a: { d: 1, c: 2 } } }, { extra: { a: { c: 2, d: 1 }, b: 1 } }],
		['an integer past 2^53', { views: '9007199254740993' }, { views: '9007199254740993' }],
		['a space at the end of a mark that ends the block', { intro: '<p>a <em>b </em></p>' }, { intro: '<p>a <em>b</em></p>' }],
		['a value left empty', { title: '', live: false, author_id: null }, {}],
	])('is equal for %s', (_what, sent, stored) => {
		expect(same(sent, stored)).toBe(true);
	});

	it.each([
		['text', { title: 'One' }, { title: 'one' }],
		['a decimal', { price: '70' }, { price: '7.00' }],
		['the sign of a decimal', { price: '-7' }, { price: '7' }],
		['where a link leads', { intro: '<a href="/a">x</a>' }, { intro: '<a href="/b">x</a>' }],
		['the spaces in a code block', { intro: '<pre><code>a  b</code></pre>' }, { intro: '<pre><code>a b</code></pre>' }],
		['a space beside a mark', { intro: '<p>a <em>b</em></p>' }, { intro: '<p>a<em>b</em></p>' }],
		['text that reads like an attribute', { intro: '<p>say rel="a"</p>' }, { intro: '<p>say</p>' }],
		['the order of a list', { extra: [1, 2] }, { extra: [2, 1] }],
		['the last digit of an integer past 2^53', { views: '9007199254740993' }, { views: '9007199254740992' }],
		['the language of a code block', { intro: '<pre><code class="language-go">x</code></pre>' }, { intro: '<pre><code class="language-python">x</code></pre>' }],
		['a json false', { extra: false }, { extra: null }],
		['the two times one wall clock names when summer time ends', { starts: '2026-10-25T00:30:00Z' }, { starts: '2026-10-25T01:30:00Z' }],
		['a switch', { live: true }, { live: false }],
		['which field holds the value', { title: '7' }, { price: '7' }],
	])('differs by %s', (_what, sent, stored) => {
		expect(same(sent, stored)).toBe(false);
	});

	// The API reads a time without a zone as UTC, and the browser's zone is the reader's.
	it('reads a time that names no zone as UTC', () => {
		expect(same({ starts: '2026-05-01T10:00:00' }, { starts: '2026-05-01T10:00:00Z' })).toBe(true);
	});

	it('stays short for a long entry', () => {
		expect(valuesDigest(fields, { title: 'x'.repeat(500_000) }).length).toBeLessThan(12);
	});

	// The server reads the stored text while every other request waits.
	it.each([[' class="a"'], ['<pre>'], ['<'], ['a <'], [' <b> '], [' '], ['<p> '], ['&nbsp;'], ['<a rel="']])('reads a long text of %j in one pass', (piece) => {
		const intro = piece.repeat(Math.ceil(900_000 / piece.length));
		const start = performance.now();
		valuesDigest(fields, { intro });
		expect(performance.now() - start).toBeLessThan(2000);
	});
});
