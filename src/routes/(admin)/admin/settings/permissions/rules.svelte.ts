import type { Permission, Schema } from '@lyeve-labs/client';
import type { FlowOption } from '#lib/flow/types.ts';
import { MEMBER_ROLE, rolesInWords } from '#lib/roles.ts';
import { BUILDER_TYPES, SIGN_IN_PAGE_TYPE } from '#lib/api/connected-editors.ts';
import { ALL_FLOWS, flowResource, flowResourceLabel, isFlowResource } from '#lib/flow/permissions.ts';

/*
 * How the permission rules read: which rule applies where, what each cell of
 * the matrix draws, and what it says to a screen reader. The page, the cells
 * and the rule drawer all read one RuleMatrix, so the index over the rules is
 * built once per load and every part answers from the same rules.
 */

export const KNOWN_ROLES = ['super_admin', 'admin', 'editor'];
// Activate is the fifth action and belongs to flows alone: publish,
// disable, rollback, run and test. The engine's validator refuses it on
// a schema, so the matrix draws no mark for it there and the editor
// offers it only when the rule names a flow resource.
export const ACTIONS = ['create', 'read', 'update', 'delete', 'activate'] as const;
export type Action = (typeof ACTIONS)[number];

export const ACTION_LABEL: Record<Action, string> = {
	create: 'Create',
	read: 'Read',
	update: 'Update',
	delete: 'Delete',
	activate: 'Activate',
};

export function applies(action: Action, resource: string): boolean {
	return action !== 'activate' || isFlowResource(resource);
}

/**
 * The rule that applies to every schema without a rule of its own. A schema
 * rule replaces its actions on that schema, so a grant made here can be
 * taken back on one schema. Field masks are the exception and add up.
 */
export const WILDCARD = '*';

/**
 * The content gate answers yes for this role before it reads any rule, so a
 * rule stored under it grants nothing it did not already have and revokes
 * nothing either.
 */
export const EXEMPT_ROLE = 'super_admin';

/**
 * The role the engine allows every action on a content type, on every
 * content type, on a flow and on all flows while no rule names it there:
 * neither the resource's own rule nor its parent's. From then on the rule
 * decides, as it does for any other role.
 */
export const DEFAULT_ROLE = 'admin';

/** The role a visitor holds. Its rules belong to one tenant and only read. */
const ANONYMOUS_ROLE = '@anonymous';

/**
 * A site member's rules govern only an account that holds no other role, and
 * each one names a content type: the engine refuses one on every content type
 * or on a flow.
 */
export { MEMBER_ROLE };
export const MEMBER_ONLY = 'Applies only to accounts with no other role.';

/** Whether the engine accepts a rule for a role on a resource. */
export function takesRule(role: string, resource: string): boolean {
	return role !== MEMBER_ROLE || (resource !== WILDCARD && isContent(resource));
}

/**
 * The staff roles the engine lets create, update and delete entries. It checks
 * them before it reads any rule, so those actions on a custom role's rule
 * grant nothing. A site member writes too, where a rule allows it.
 */
const ENTRY_WRITERS = ['editor', 'admin', 'super_admin'];
export const ENTRY_WRITERS_ONLY = `Only ${rolesInWords(ENTRY_WRITERS)} can create, update or delete entries.`;

/** Whether the engine refuses a role this action on a resource whatever its rule says. */
export function refusedByRole(role: string, action: Action, resource: string): boolean {
	return action !== 'read' && action !== 'activate' && isContent(resource) && role !== ANONYMOUS_ROLE && role !== MEMBER_ROLE && !ENTRY_WRITERS.includes(role);
}

/** The rows a rule covers: a field name to the values it may hold. */
export type RowCondition = Record<string, string[]>;

const OWNER_KEY = '_owner';
const OWN_ROWS = '@me';
const ORGANIZATION_KEY = '_org';
const ORGANIZATION_ROWS = '@org';
const PARENT_ROWS = '@parent';

/** What the drawer can choose: the rows a person owns, those of their organization, and the belongs_to field whose parent they can read. */
export interface RowLimits {
	own: boolean;
	organization: boolean;
	/** Empty for no parent. */
	parent: string;
}

/** The condition a stored rule has, or null when it covers every row. */
export function conditionOf(perm: Permission | undefined): RowCondition | null {
	const condition = (perm as { row_condition?: RowCondition | null } | undefined)?.row_condition;
	return condition && Object.keys(condition).length > 0 ? condition : null;
}

/** A stored condition as the drawer's choices, or null when they cannot express it. */
export function limitsOf(condition: RowCondition | null): RowLimits | null {
	const limits: RowLimits = { own: false, organization: false, parent: '' };
	for (const [field, values] of Object.entries(condition ?? {})) {
		if (values.length !== 1) return null;
		if (field === OWNER_KEY && values[0] === OWN_ROWS) limits.own = true;
		else if (field === ORGANIZATION_KEY && values[0] === ORGANIZATION_ROWS) limits.organization = true;
		else if (field !== OWNER_KEY && field !== ORGANIZATION_KEY && values[0] === PARENT_ROWS && limits.parent === '') limits.parent = field;
		else return null;
	}
	return limits;
}

/** The condition to store for the drawer's choices. */
export function conditionFor({ own, organization, parent }: RowLimits): RowCondition | null {
	if (!own && !organization && parent === '') return null;
	return {
		...(own ? { [OWNER_KEY]: [OWN_ROWS] } : {}),
		...(organization ? { [ORGANIZATION_KEY]: [ORGANIZATION_ROWS] } : {}),
		...(parent ? { [parent]: [PARENT_ROWS] } : {}),
	};
}

/**
 * A condition in words, for the matrix and for a rule whose condition the
 * drawer cannot change. The fields of a visitor's rule all apply, and those
 * of any other role's are alternatives.
 */
export function conditionText(role: string, condition: RowCondition): string {
	const words = new Map([
		[OWNER_KEY, 'the owner'],
		[OWN_ROWS, 'this person'],
		[ORGANIZATION_KEY, 'the organization'],
		[ORGANIZATION_ROWS, "this person's"],
		[PARENT_ROWS, 'a parent they can read'],
	]);
	const named = (name: string) => words.get(name) ?? name;
	return Object.entries(condition)
		.map(([field, values]) => `${named(field)} is ${values.map(named).join(' or ')}`)
		.join(role === ANONYMOUS_ROLE ? ', and ' : ', or ');
}

/** The belongs_to fields of a content type. A relation that names no kind is one. */
export function parentFields(schema: Schema | undefined): string[] {
	return (schema?.fields ?? [])
		.filter((f) => f.field_type === 'relation' && (f.relation_type || 'belongs_to') === 'belongs_to')
		.map((f) => f.name);
}

/** Whether a content type records the account that created each entry. */
export function keepsOwner(schema: Schema | undefined): boolean {
	return schema?.with_owner === true;
}

/** Whether a content type records the organization each entry's owner was in. */
export function keepsOrganization(schema: Schema | undefined): boolean {
	return schema?.with_organization === true;
}

/** Whether a rule on this resource is about content: one content type or all of them, not a flow or a review. */
function isContent(resource: string): boolean {
	return resource !== '' && !isFlowResource(resource) && resource !== 'reviews' && !resource.startsWith('review:');
}

/** Whether a rule is one row that every tenant shares. A visitor's rule and a rule on a flow or a review belong to one tenant. */
export function sharedByTenants(role: string, resource: string): boolean {
	return role !== ANONYMOUS_ROLE && isContent(resource);
}

/** What a role's column summary reports across the schemas beneath it. */
export type TriState = 'none' | 'some' | 'all';

/** Where a single grant came from, which decides whether it can be cleared here. */
export type Mark = 'none' | 'stored' | 'inherited' | 'default' | 'exempt' | 'no-effect';

/**
 * The rule a resource inherits from: the wildcard for a schema, the
 * all-flows rule for one flow, nothing for those two themselves.
 */
export function parentOf(resource: string): string | null {
	if (resource === WILDCARD || resource === ALL_FLOWS) return null;
	return isFlowResource(resource) ? ALL_FLOWS : WILDCARD;
}

/** What the reader sees the parent rule called. */
export function parentLabel(resource: string): string {
	return parentOf(resource) === ALL_FLOWS ? 'All flows rule' : 'wildcard rule';
}

export function schemaLabel(schema: string): string {
	if (schema === WILDCARD) return 'every content type';
	return isFlowResource(schema) ? flowResourceLabel(schema) : schema;
}

/**
 * Folds a set of rows into one state by counting, never by every().
 *
 * every() is true over an empty array, so a role whose rows were all
 * filtered away would summarize as fully granted, and the operator would
 * read a blanket grant off a screen showing nothing.
 */
export function rollUp<T>(items: readonly T[], has: (item: T) => boolean): TriState {
	let granted = 0;
	for (const item of items) {
		if (has(item)) granted++;
	}
	if (granted === 0) return 'none';
	return granted === items.length ? 'all' : 'some';
}

/** What the load read: the rules, the schemas and the flows they can name. */
export interface RuleSource {
	permissions: Permission[];
	schemas: Schema[];
	flows?: FlowOption[];
	/** Whether the tenant can have sites, whose members hold a role of their own. */
	servesSites?: boolean;
	/** Whether the engine has sign-in pages for sites. */
	signInPages?: boolean;
}

export class RuleMatrix {
	#source: () => RuleSource;

	constructor(source: () => RuleSource) {
		this.#source = source;
	}

	// The site member role is listed before it has a rule wherever sites are
	// served: a new role starts from a rule on every content type, which this
	// one cannot have.
	readonly allRoles = $derived.by(() => {
		const { permissions, servesSites } = this.#source();
		const set = new Set<string>(KNOWN_ROLES);
		if (servesSites) set.add(MEMBER_ROLE);
		for (const p of permissions) set.add(p.role);
		return [...set];
	});

	// The flow resources beside the schemas: every flow of the tenant, then
	// one per flow the engine lists. A rule on `flows` reaches each
	// `flow:<slug>` with no rule of its own, the way the wildcard rule reaches
	// each schema.
	readonly resourceNames = $derived.by(() => {
		const source = this.#source();
		const schemaNames = source.schemas.map((s: Schema) => s.name);
		const flowResources = [ALL_FLOWS, ...(source.flows ?? []).map((f) => flowResource(f.slug))];
		return [...schemaNames, ...flowResources];
	});

	readonly permIndex = $derived.by(() => {
		const idx: Record<string, Record<string, Permission>> = {};
		for (const p of this.#source().permissions) {
			(idx[p.role] ??= {})[p.schema_name] = p;
		}
		return idx;
	});

	/**
	 * Every schema a role's summary is measured over: the schemas this instance
	 * defines, plus any the role still holds a rule for after the schema itself
	 * was dropped. A rule the operator can see has to count in the number above
	 * it, or the summary describes a different set of rows than the one on
	 * screen.
	 */
	readonly roleSchemas = $derived.by(() => {
		const out: Record<string, string[]> = {};
		const permissions = this.#source().permissions;
		for (const role of this.allRoles) {
			const set = new Set(this.resourceNames);
			for (const p of permissions) {
				if (p.role === role && p.schema_name !== WILDCARD) set.add(p.schema_name);
			}
			out[role] = [...set].sort((a, b) => a.localeCompare(b));
		}
		return out;
	});

	rule(role: string, schema: string): Permission | undefined {
		return this.permIndex[role]?.[schema];
	}

	/**
	 * The content type whose rows a rule can be limited to, or undefined where
	 * a rule takes no such limit: a role above row rules, a visitor, the
	 * wildcard, a flow, and a type this tenant does not define.
	 */
	limitable(role: string, resource: string): Schema | undefined {
		if (role === EXEMPT_ROLE || role === DEFAULT_ROLE || role === ANONYMOUS_ROLE) return undefined;
		return this.#source().schemas.find((s) => s.name === resource);
	}

	/** Actions the parent rule grants, which the resource inherits. The wildcard's for a schema, the all-flows rule's for a flow. */
	inheritedActions(role: string, resource: string = 'schema'): string[] {
		const parent = parentOf(resource);
		return parent ? (this.rule(role, parent)?.actions ?? []) : [];
	}

	/** Whether the role would hold the default grant on a resource without a rule of its own there. */
	defaultUnderneath(role: string, resource: string): boolean {
		if (role !== DEFAULT_ROLE || resource === '') return false;
		const parent = parentOf(resource);
		return parent === null || !this.rule(role, parent);
	}

	/** Whether the role holds the default grant on a resource, because no rule names it there. */
	byDefault(role: string, resource: string): boolean {
		return this.defaultUnderneath(role, resource) && !this.rule(role, resource);
	}

	/**
	 * The actions the engine allows a role on a resource. A resource's own rule
	 * replaces its parent's, so the parent's actions count only where the
	 * resource has no rule of its own, and the default grant only where
	 * neither names the role. An action the role cannot use never counts.
	 */
	effectiveActions(role: string, resource: string): string[] {
		if (this.byDefault(role, resource)) return ACTIONS.filter((action) => applies(action, resource));
		const actions = this.rule(role, resource)?.actions ?? this.inheritedActions(role, resource);
		return actions.filter((action) => !refusedByRole(role, action as Action, resource));
	}

	ruleCount(role: string): number {
		return Object.keys(this.permIndex[role] ?? {}).length;
	}

	/**
	 * A collapsed role still has to say what it grants. It counts what the
	 * engine allows: a schema with no rule of its own takes the wildcard rule,
	 * and a schema with one takes that rule alone.
	 */
	granted(role: string, name: string, action: Action): boolean {
		return this.effectiveActions(role, name).includes(action);
	}

	/**
	 * The resources a role's summary is measured over. With no content type
	 * at all, the wildcard stands for them: it is what a content type created
	 * later gets, and admin's default grant reaches it, so the summary still
	 * says what the role may do on content types.
	 */
	summaryResources(role: string): string[] {
		const names = this.roleSchemas[role] ?? [];
		return names.some((name) => !isFlowResource(name)) ? names : [WILDCARD, ...names];
	}

	/** The bar's state, over every resource the action applies to. */
	summaryState(role: string, action: Action): TriState {
		return rollUp(
			this.summaryResources(role).filter((name) => applies(action, name)),
			(name) => this.granted(role, name, action),
		);
	}

	/**
	 * One sentence per kind of resource, because the wildcard rule reaches
	 * every schema and no flow: "every schema" and "some flows" are both
	 * true of one role at once, and a single word for both would be wrong
	 * about one of them.
	 */
	summaryText(role: string, action: Action): string {
		const names = this.summaryResources(role);
		const clause = (kind: 'content type' | 'flow', state: TriState) => {
			if (state === 'none') return `${role} is denied ${action} on every ${kind}.`;
			if (state === 'all') return `${role} is allowed ${action} on every ${kind}.`;
			return `${role} is allowed ${action} on some ${kind}s.`;
		};
		const flows = names.filter((name) => isFlowResource(name));
		const flowClause = clause('flow', rollUp(flows, (name) => this.granted(role, name, action)));
		if (action === 'activate') return flowClause;
		const schemas = names.filter((name) => !isFlowResource(name));
		return `${clause('content type', rollUp(schemas, (name) => this.granted(role, name, action)))} ${flowClause}`;
	}

	markFor(role: string, schema: string, action: Action): Mark {
		if (role === EXEMPT_ROLE) return 'exempt';
		if (this.byDefault(role, schema)) return 'default';
		// A resource's own rule replaces its parent's, so the parent's grant
		// shows only on a resource without one. The wildcard row and the
		// all-flows row are the parents, so they inherit nothing.
		const own = this.rule(role, schema);
		if (!(own?.actions ?? this.inheritedActions(role, schema)).includes(action)) return 'none';
		if (refusedByRole(role, action, schema)) return 'no-effect';
		return own ? 'stored' : 'inherited';
	}

	markText(role: string, schema: string, action: Action): string {
		const where = schemaLabel(schema);
		switch (this.markFor(role, schema, action)) {
			case 'exempt':
				return `${role} is always allowed ${action} on ${where}. The role is exempt from these rules.`;
			case 'stored':
				return `${role} is allowed ${action} on ${where} by this rule.`;
			case 'inherited':
				return `${role} is allowed ${action} on ${where} by the ${parentLabel(schema)}, because ${where} has no rule of its own.`;
			case 'default': {
				const parent = parentOf(schema);
				const rule = parent ? `a rule for ${role} on ${where} or on ${schemaLabel(parent)}` : `a rule for ${role} on ${where}`;
				return `${role} is allowed ${action} on ${where} by default, until ${rule} is saved.`;
			}
			case 'no-effect': {
				const rule = this.rule(role, schema) ? 'this rule' : `the ${parentLabel(schema)}`;
				return `${role} is denied ${action} on ${where}. The action has no effect in ${rule}. ${ENTRY_WRITERS_ONLY}`;
			}
			default:
				if (!refusedByRole(role, action, schema) && this.rule(role, schema) && this.inheritedActions(role, schema).includes(action)) {
					return `${role} is denied ${action} on ${where}. This rule replaces the ${parentLabel(schema)}, which grants it.`;
				}
				return `${role} is denied ${action} on ${where}.`;
		}
	}

	/**
	 * Whether a rule on this resource takes away a grant the role holds
	 * without it. An empty rule still denies what it replaces: the parent
	 * rule's actions, or the default grant admin holds until a rule names
	 * admin there. Only a rule that replaces nothing does nothing.
	 */
	replacesAGrant(role: string, resource: string): boolean {
		if (resource === '') return false;
		return this.inheritedActions(role, resource).length > 0 || this.defaultUnderneath(role, resource);
	}

	/**
	 * Resources the role has no rule for yet, which is what a new rule can name.
	 * The engine leaves the builder's own content types out of its list, and
	 * without a rule on them the editor role cannot edit pages, so they are named
	 * here while the builder runs. Visitors get the finished page from the site
	 * and never read these types, so their roles are not offered them.
	 */
	unruledSchemas(role: string): { value: string; label: string }[] {
		const visitor = role === MEMBER_ROLE || role === ANONYMOUS_ROLE;
		const { servesSites, signInPages } = this.#source();
		const builderTypes = servesSites && !visitor ? BUILDER_TYPES.filter((type) => signInPages || type !== SIGN_IN_PAGE_TYPE) : [];
		return [...new Set([...(this.roleSchemas[role] ?? []), ...builderTypes])]
			.sort((a, b) => a.localeCompare(b))
			.filter((name) => !this.rule(role, name) && takesRule(role, name))
			.map((name) => ({ value: name, label: isFlowResource(name) ? flowResourceLabel(name) : name }));
	}
}
