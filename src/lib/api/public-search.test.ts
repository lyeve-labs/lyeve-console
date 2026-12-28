import { describe, expect, it, vi } from 'vitest';
import type { HttpClient, Schema } from '@lyeve-labs/client';
import { exposureText, getPublicSearch, postedRule, type PublicRule } from './public-search';

const type = (more: Partial<Schema> = {}) => ({ name: 'comments', fields: [], ...more }) as unknown as Schema;

function rule(source: PublicRule['source'], effective: Partial<PublicRule['effective']> = {}): PublicRule {
	return { source, fields: [], condition: {}, effective: { answers: true, restricted: true, fields: [], condition: {}, ...effective } };
}

describe('getPublicSearch', () => {
	const read = (body: unknown) => getPublicSearch({ get: vi.fn().mockResolvedValue(body) } as unknown as HttpClient);

	it('reads the list, its rules and whether visitors can have a permission rule', async () => {
		const rules = { comments: rule('all') };
		expect(await read({ schemas: ['comments'], rules, permissions_available: true })).toEqual({ schemas: ['comments'], rules, permissionsAvailable: true });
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
		['no chosen field', rule('search'), 'Visitors can search title and tags in every published entry.'],
		['a title named twice', rule('search', { fields: ['text', 'title'] }), 'Visitors can search title, tags and text in every published entry.'],
		['a hidden title', rule('permissions', { fields: ['text'], hide_title: true }), 'Visitors can search tags and text in every published entry.'],
		['many fields', rule('search', { fields: many }), 'Visitors can search title, tags, f0, f1, f2, f3 and 5 more fields in every published entry.'],
		[
			'a condition',
			rule('search', { condition: { status: ['approved', 'featured'], lang: ['en'] } }),
			'Visitors can search title and tags in published entries where status is "approved" or "featured", and lang is "en".',
		],
		['a blank value and one that holds an or', rule('search', { condition: { lang: ['', 'en or de'] } }), 'Visitors can search title and tags in published entries where lang is empty or "en or de".'],
		['a field named tags', rule('search', { fields: ['tags', 'text'] }), 'Visitors can search title, tags and text in every published entry.'],
		[
			'a condition whose field was made private',
			{ ...rule('search', { condition: { lang: [] } }), condition: { lang: ['en'] } },
			'Visitors find no entries, because the condition uses lang, which is private or no longer exists.',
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

	// Assigned to a plain object, the condition would vanish and the rule widen.
	it('keeps a condition on a field named __proto__', () => {
		const posted = postedRule('{"source":"search","fields":[],"conditions":[{"field":"__proto__","values":["a"]}]}');
		expect(JSON.stringify(posted?.rule.condition)).toBe('{"__proto__":["a"]}');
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
