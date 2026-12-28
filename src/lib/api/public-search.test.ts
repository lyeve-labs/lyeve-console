import { describe, expect, it, vi } from 'vitest';
import type { HttpClient, Schema } from '@lyeve-labs/client';
import { exposureText, getPublicSearch, postedRule, type PublicRule } from './public-search';

const type = (more: Partial<Schema> = {}) => ({ name: 'comments', fields: [{ name: 'status' }, { name: 'lang', private: true }], ...more }) as unknown as Schema;

function rule(source: PublicRule['source'], effective: Partial<PublicRule['effective']> = {}): PublicRule {
	return { source, fields: [], condition: {}, effective: { answers: true, restricted: true, fields: [], condition: {}, ...effective } };
}

describe('getPublicSearch', () => {
	const read = (body: unknown) => getPublicSearch({ get: vi.fn().mockResolvedValue(body) } as unknown as HttpClient);

	it('reads the list, its rules and whether visitors can have a permission rule', async () => {
		const rules = { comments: rule('all') };
		expect(await read({ schemas: ['comments'], rules, permissions_available: true })).toEqual({ schemas: ['comments'], rules, permissionsAvailable: true });
	});

	const held = JSON.parse('{"__proto__":["a"]}') as Record<string, string[]>;
	it.each([
		['stored', { ...rule('search'), condition: held }],
		['effective', rule('permissions', { condition: held })],
	])('leaves out a rule whose %s condition the page cannot be sent', async (_which, comments) => {
		const rules = { news: rule('all'), comments };
		expect((await read({ schemas: ['comments', 'news'], rules })).rules).toEqual({ news: rules.news });
	});

	it('tells a plugin without rules from one whose list is empty', async () => {
		expect(await read({ schemas: ['comments'] })).toEqual({ schemas: ['comments'], rules: null, permissionsAvailable: false });
	});
});

describe('exposureText', () => {
	const many = Array.from({ length: 9 }, (_, i) => `f${i}`);

	it.each<[string, PublicRule, string]>([
		['no limit', rule('all', { restricted: false, fields: null, condition: null }), 'Visitors can search every field in every published entry.'],
		['private fields', rule('all', { fields: ['text'] }), 'Visitors can search every field that is not private in every published entry.'],
		['no chosen field', rule('search'), 'Visitors can search title and see the tags in every published entry.'],
		['a title named twice', rule('search', { fields: ['text', 'title'] }), 'Visitors can search title and text and see the tags in every published entry.'],
		['a hidden title', rule('permissions', { fields: ['text'], hide_title: true }), 'Visitors can search text and see the tags in every published entry.'],
		['a hidden title and no field', rule('permissions', { hide_title: true }), 'Visitors can find entries by their tags at most, in every published entry.'],
		['many fields', rule('search', { fields: many }), 'Visitors can search title, f0, f1, f2, f3, f4 and 4 more fields and see the tags in every published entry.'],
		[
			'a condition',
			rule('search', { condition: { status: ['approved', 'featured'], lang: ['en'] } }),
			'Visitors can search title and see the tags in published entries where status is "approved" or "featured", and lang is "en".',
		],
		['a blank value and one that holds an or', rule('search', { condition: { lang: ['', 'en or de', 'a" or "b'] } }), 'Visitors can search title and see the tags in published entries where lang is empty, "en or de" or "a\\" or \\"b".'],
		[
			'a condition whose field was made private',
			{ ...rule('search', { condition: { lang: [] } }), condition: { lang: ['en'] } },
			'Visitors find no entries, because the condition uses lang, which is private or no longer exists.',
		],
		[
			'a visitors condition on a field the type lacks',
			rule('permissions', { fields: ['text'], condition: { old: [] } }),
			'Visitors find no entries, because the condition uses old, which this content type does not have.',
		],
		['a condition with no value', rule('search', { condition: { status: [] } }), 'Visitors find no entries, because the condition on status allows no value.'],
	])('words a rule with %s', (_name, r, sentence) => {
		expect(exposureText(r, type(), true)).toBe(sentence);
	});

	const closed = { answers: false };
	it.each<[string, PublicRule, Schema | undefined, string]>([
		['a deleted type', rule('all', closed), undefined, 'this content type was deleted or belongs to a plugin'],
		['entries with owners', rule('all', closed), type({ with_owner: true }), 'its entries belong to people or organizations'],
		['no grant for visitors', rule('permissions', closed), type(), 'no permission rule lets visitors read it'],
		['a search engine without rules', rule('search', { ...closed, fields: ['text'] }), type(), 'the search engine in use cannot apply its rule'],
	])('says why %s closes a type', (_name, r, t, why) => {
		expect(exposureText(r, t, true)).toBe(`Visitors cannot search it, because ${why}.`);
	});

	it('blames the engine, not a missing rule, where visitors can have no permission rule', () => {
		expect(exposureText(rule('permissions', closed), type(), false)).toBe(
			'Visitors cannot search it, because permission rules for visitors are not available on this engine.',
		);
	});
});

describe('postedRule', () => {
	it('drops the fields and conditions of a rule that takes neither', () => {
		const raw = JSON.stringify({ source: 'all', fields: ['text'], conditions: [{ field: '', values: [] }] });
		expect(postedRule(raw)).toEqual({ rule: { source: 'all', fields: [], condition: {} }, fields: {} });
	});

	it('names every condition without a field', () => {
		const raw = JSON.stringify({ source: 'search', fields: [], conditions: [{ field: '', values: [] }, { field: '', values: [] }] });
		expect(postedRule(raw)?.fields).toEqual({ 'field-0': 'Choose a field.', 'field-1': 'Choose a field.' });
	});

	// Assigned to a plain object the condition would vanish and the rule widen,
	// and once saved it would keep the settings page from loading.
	it('refuses a condition on a field named __proto__', () => {
		const posted = postedRule('{"source":"search","fields":[],"conditions":[{"field":"__proto__","values":["a"]}]}');
		expect(posted?.fields).toEqual({ 'field-0': 'Choose another field. A condition cannot use this one.' });
	});

	it.each([
		['text that is not JSON', '{'],
		['nothing', 'null'],
		['an unknown source', '{"source":"some","fields":[],"conditions":[]}'],
		['fields that are not names', '{"source":"search","fields":[1],"conditions":[]}'],
		['a condition that is not a list', '{"source":"search","fields":[],"conditions":{}}'],
		['a condition with no values', '{"source":"search","fields":[],"conditions":[{"field":"a"}]}'],
		['one field twice', '{"source":"search","fields":[],"conditions":[{"field":"a","values":["1"]},{"field":"a","values":["2"]}]}'],
	])('refuses %s', (_name, raw) => {
		expect(postedRule(raw)).toBeNull();
	});
});
