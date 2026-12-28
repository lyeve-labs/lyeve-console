/**
 * What a visitor's search may match on the tenant's site: the content types
 * anyone may search, and the rule of each one.
 */
import type { HttpClient, Schema } from '@lyeve-labs/client';

/** A field name to the values an entry may hold in it. */
export type PublicCondition = Record<string, string[]>;

/**
 * Where a type's rule comes from: `all` limits nothing but private fields,
 * `search` is the fields and condition stored with the rule, and
 * `permissions` follows the access rule for visitors.
 */
export const RULE_SOURCES = ['all', 'search', 'permissions'] as const;
export type RuleSource = (typeof RULE_SOURCES)[number];

export interface PublicRuleInput {
	source: RuleSource;
	fields: string[];
	condition: PublicCondition;
}

export interface PublicRule extends PublicRuleInput {
	/** What a search applies now, whichever source it comes from. */
	effective: {
		/** False when a search of the type gets the same 404 as an unlisted one. */
		answers: boolean;
		/** False when every field of every published entry can be matched. */
		restricted: boolean;
		fields: string[] | null;
		condition: PublicCondition | null;
		hide_title?: boolean;
	};
}

export interface PublicSearch {
	schemas: string[];
	/** Each listed type's rule, or null from a plugin that has no rules. */
	rules: Record<string, PublicRule> | null;
	/** Whether the `permissions` source can be used on this engine. */
	permissionsAvailable: boolean;
}

const holdsProto = (rule: PublicRule) =>
	[rule.condition, rule.effective.condition].some((c) => c && Object.hasOwn(c, '__proto__'));

export async function getPublicSearch(client: HttpClient): Promise<PublicSearch> {
	const res = await client.get<{
		schemas?: string[] | null;
		rules?: Record<string, PublicRule> | null;
		permissions_available?: boolean;
	}>('/api/admin/search/public-schemas');
	// SvelteKit cannot send an object with a __proto__ key to the page, so a
	// rule that holds one is left out, and the page says it cannot be shown.
	const rules = res.rules && Object.fromEntries(Object.entries(res.rules).filter(([, rule]) => !holdsProto(rule)));
	return { schemas: res.schemas ?? [], rules: rules ?? null, permissionsAvailable: res.permissions_available === true };
}

export function setPublicSchemas(client: HttpClient, schemas: string[]): Promise<string[]> {
	return client.put<{ schemas: string[] }>('/api/admin/search/public-schemas', { schemas }).then((r) => r.schemas ?? []);
}

export function setPublicRule(client: HttpClient, schema: string, rule: PublicRuleInput): Promise<unknown> {
	return client.put(`/api/admin/search/public-schemas/${encodeURIComponent(schema)}/rule`, rule);
}

/** Whether each entry belongs to a person or an organization, which closes the type to visitors. */
function keepsPrivateRows(type: Schema): boolean {
	return type.with_owner === true || type.with_organization === true;
}

/** How many fields a sentence names before it counts the rest. */
const NAMED_FIELDS = 6;

function listed(items: string[], last: string): string {
	return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} ${last} ${items.at(-1)}`;
}

/** The values a condition allows, each quoted and escaped so that a blank, a quote or an "or" inside one cannot mislead. */
export function valuesText(values: string[]): string {
	return listed(values.map((v) => (v === '' ? 'empty' : JSON.stringify(v))), 'or');
}

function whyClosed(rule: PublicRule, type: Schema | undefined, permissionsAvailable: boolean): string {
	if (!type) return 'this content type was deleted or belongs to a plugin';
	if (keepsPrivateRows(type)) return 'its entries belong to people or organizations';
	if (rule.source === 'permissions' && !permissionsAvailable) return 'permission rules for visitors are not available on this engine';
	if (rule.source === 'permissions' && !rule.effective.fields?.length) return 'no permission rule lets visitors read it';
	return 'the search engine in use cannot apply its rule';
}

function whichEntries(condition: [string, string[]][]): string {
	if (condition.length === 0) return 'every published entry';
	return `published entries where ${condition.map(([field, values]) => `${field} is ${valuesText(values)}`).join(', and ')}`;
}

/** What visitors can find in one public type, in one sentence. */
export function exposureText(rule: PublicRule, type: Schema | undefined, permissionsAvailable: boolean): string {
	const { answers, restricted, hide_title } = rule.effective;
	if (!answers) return `Visitors cannot search it, because ${whyClosed(rule, type, permissionsAvailable)}.`;

	const condition = Object.entries(rule.effective.condition ?? {});
	const shut = condition.find(([, values]) => values.length === 0);
	if (shut) {
		const name = shut[0];
		if (type && !type.fields.some((f) => f.name === name)) {
			return `Visitors find no entries, because the condition uses ${name}, which this content type does not have.`;
		}
		// A rule that still stores values for the field had them set aside,
		// because the field was made private after the save.
		const setAside = Object.entries(rule.condition ?? {}).some(([field, values]) => field === name && values.length > 0);
		return setAside
			? `Visitors find no entries, because the condition uses ${name}, which is private or no longer exists.`
			: `Visitors find no entries, because the condition on ${name} allows no value.`;
	}

	let what: string;
	if (rule.source === 'all') {
		what = restricted ? 'every field that is not private' : 'every field';
	} else {
		// Whether a search matches the tags depends on the database, and every
		// result shows them, so the sentence says only what is true on each.
		const names = [...(hide_title ? [] : ['title']), ...(rule.effective.fields ?? []).filter((f) => f !== 'title')];
		const rest = names.length - NAMED_FIELDS;
		what = listed(rest > 1 ? [...names.slice(0, NAMED_FIELDS), `${rest} more fields`] : names, 'and');
		if (what === '') return `Visitors can find entries by their tags at most, in ${whichEntries(condition)}.`;
		what += ' and see the tags';
	}
	return `Visitors can search ${what} in ${whichEntries(condition)}.`;
}

/** One condition as the form edits and posts it. */
export interface ConditionRow {
	field: string;
	values: string[];
}

/** The most fields one condition may name, as the plugin counts them. */
export const MAX_CONDITIONS = 8;

const isNames = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string');

/**
 * The rule a form posted as JSON. An incomplete condition is refused, never
 * dropped, because a rule saved without it would show visitors more entries.
 * Null means the text is not a rule.
 */
export function postedRule(raw: string): { rule: PublicRuleInput; fields: Record<string, string> } | null {
	let value: { source?: unknown; fields?: unknown; conditions?: unknown } | null;
	try {
		value = JSON.parse(raw) as typeof value;
	} catch {
		return null;
	}
	const source = RULE_SOURCES.find((s) => s === value?.source);
	if (!value || !source || !isNames(value.fields) || !Array.isArray(value.conditions)) return null;
	const rule: PublicRuleInput = { source, fields: [], condition: {} };
	const fields: Record<string, string> = {};
	if (source !== 'search') return { rule, fields };
	rule.fields = value.fields;
	const condition = new Map<string, string[]>();
	for (const [i, row] of (value.conditions as Partial<ConditionRow>[]).entries()) {
		if (typeof row?.field !== 'string' || !isNames(row.values)) return null;
		if (row.field === '') {
			fields[`field-${i}`] = 'Choose a field.';
			continue;
		}
		if (condition.has(row.field)) return null;
		if (row.field === '__proto__') fields[`field-${i}`] = 'Choose another field. A condition cannot use this one.';
		if (row.values.length === 0) fields[`values-${i}`] = 'Choose or enter at least one value.';
		condition.set(row.field, row.values);
	}
	rule.condition = Object.fromEntries(condition);
	return { rule, fields };
}
