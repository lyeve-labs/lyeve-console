<script lang="ts" module>
	export type EditorTab = 'definition' | 'api' | 'history';
</script>

<script lang="ts">
	import { Alert, Badge, Button, Checkbox, Collapsible, CopyButton, Input, NumberInput, SectionHeading, SegmentedControl, Select, SortableList, Tabs, Textarea, motion, type SelectOption } from '@lyeve-labs/ui-kit';
	import type { FieldType, Schema, SchemaField, TransportMode, TransportName } from '@lyeve-labs/client';
	import { dndzone, type DndEvent } from 'svelte-dnd-action';
	import { tick, untrack } from 'svelte';
	import type { Action } from 'svelte/action';
	import { page } from '$app/state';
	import BookOpen from '@lucide/svelte/icons/book-open';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import GripVertical from '@lucide/svelte/icons/grip-vertical';
	import Link2 from '@lucide/svelte/icons/link-2';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Plus from '@lucide/svelte/icons/plus';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import { collectionRoutes } from '#lib/api/collection-api.ts';
	import { curlFor } from '#lib/api/request-preview.ts';
	import { RELATION_KINDS, fkColumn, inverseCandidates, isInverse, planRelation, planSchemaRelations, tableName, type RelationType } from '#lib/relations.ts';
	import { SLUG_SOURCE_TYPES, clearForType, commitRename, decimalScale, dropUnlocalizableMark, fieldNameTarget, localizableProblem, optionsText, setOptions, startRename, typeOf, type Problem, type Renaming, type SchemaIndex } from '#lib/schema/editor.ts';
	import { ICON } from '#lib/icon.ts';
	import { methodTone } from '#lib/tones.ts';
	import NestedFields from './NestedFields.svelte';
	import SchemaHistory from './SchemaHistory.svelte';
	import type { DdlHistory } from './ddl-history.svelte';
	import { FIELD_TYPE_DESCRIPTIONS, FIELD_TYPE_OPTIONS, addField, addRelation, contentApiPath, dropInertFlags, fieldLabel, inertFlags, isTimestamp, removeField } from './schema-fields';

	/**
	 * The editor for one schema. The list view shows it beside the rail and the
	 * canvas in a panel beside the diagram, so both edit the same way.
	 *
	 * The schema is the page's own state, bound so the edits land where the
	 * page reads dirty, problems and the undo stack. The cleared-mark notes are
	 * bound too, so they outlive a switch between the list and the canvas.
	 */
	let {
		schema = $bindable(),
		localizedCleared = $bindable(),
		saved,
		schemas,
		canWrite,
		isNewSchema,
		dirty,
		saveError,
		signInAt = null,
		onreload,
		reloading = false,
		problems,
		isSuperAdmin,
		ddl,
		onrename,
		tab = $bindable('definition'),
		renaming = $bindable(null),
		drawnRows = Number.POSITIVE_INFINITY,
		rowsKey = 0,
	}: {
		schema: Schema;
		localizedCleared: Record<string, string>;
		saved: Schema | null;
		schemas: Schema[];
		canWrite: boolean;
		isNewSchema: boolean;
		dirty: boolean;
		saveError: string;
		/** The sign-in page, when the session ended and `saveError` says so. */
		signInAt?: string | null;
		/** Set when the failed save can be fixed by opening the content type again. */
		onreload?: () => void;
		reloading?: boolean;
		problems: Problem[];
		isSuperAdmin: boolean;
		ddl: DdlHistory;
		onrename: () => void;
		/** The tab on screen. The page holds it, so it outlives a switch between the list and the canvas. */
		tab?: EditorTab;
		/**
		 * The field whose name is being typed. Its slugs and indexes keep the
		 * old name until the box is left, and the page reads them through it.
		 */
		renaming?: Renaming | null;
		/** How many field rows to draw. The page draws every row unless it is opening a type. */
		drawnRows?: number;
		/**
		 * Changes when the page opens another type. The rows of the type before
		 * then go at once: each fading out on its own held every row on the page
		 * and measured it, which cost more than drawing the new type.
		 */
		rowsKey?: number;
	} = $props();

	/**
	 * A saved table has an API and, for a super admin, a history, each a tab
	 * beside its definition. A new one has only the definition, so it draws no
	 * strip. A tab that is not offered falls back to the definition.
	 */
	const tabItems = $derived<{ id: EditorTab; label: string; count?: number }[]>(
		saved
			? [
					{ id: 'definition', label: 'Definition' },
					{ id: 'api', label: 'API' },
					...(isSuperAdmin ? [{ id: 'history' as const, label: 'History', count: ddl.view?.pending || undefined }] : []),
				]
			: []
	);
	const activeTab = $derived<EditorTab>(tabItems.some((t) => t.id === tab) ? tab : 'definition');
	const tabbed = $derived(tabItems.length > 0);

	function chooseTab(id: string) {
		tab = id as EditorTab;
		// The history is read while its tab is shown, not when the table opens,
		// so a type opened later on its definition costs no request.
		ddl.open = tab === 'history';
	}

	type SystemColumn = 'with_created_at' | 'with_updated_at' | 'with_soft_delete' | 'with_draft_publish' | 'with_localization';

	/**
	 * The relation kinds, read from the module that knows what each one does.
	 *
	 * Each label is the kind in a few words, short enough for every kind to
	 * stay in sight in one row. The panel under the row names the chosen
	 * kind's cardinality and machine name, so a reader who knows `belongs_to`
	 * still finds it and a reader who does not is told what it means.
	 */
	const RELATION_OPTIONS: { value: RelationType; label: string }[] = RELATION_KINDS.map((k) => ({
		value: k.type,
		label: k.label,
	}));

	// A schema is served over every transport until it says otherwise, so each
	// control shows "Read and write" for a schema that carries no block at all
	// and one is only written once something is narrowed.
	const TRANSPORTS: { key: TransportName; label: string; hint: string }[] = [
		{ key: 'rest', label: 'REST', hint: 'The content API.' },
		{ key: 'graphql', label: 'GraphQL', hint: 'Queries, mutations, subscriptions.' },
		{ key: 'grpc', label: 'gRPC', hint: 'The content and content type services.' },
	];

	const TRANSPORT_MODE_OPTIONS: { value: TransportMode; label: string }[] = [
		{ value: 'rw', label: 'Read and write' },
		{ value: 'r', label: 'Read only' },
		{ value: 'w', label: 'Write only' },
		{ value: 'off', label: 'Not served' },
	];

	function transportMode(s: Schema, key: TransportName): TransportMode {
		return s.transports?.[key] ?? 'rw';
	}

	function setTransport(key: TransportName, mode: TransportMode) {
		const next: Partial<Record<TransportName, TransportMode>> = {
			...(schema.transports ?? {}),
			[key]: mode,
		};
		// Drop the keys that say nothing. Storing "rw" on every transport would
		// turn a default nobody chose into a decision the definition records,
		// and the next reader could not tell the two apart.
		for (const k of Object.keys(next) as TransportName[]) {
			if (next[k] === 'rw') delete next[k];
		}
		schema.transports = Object.keys(next).length > 0 ? next : undefined;
	}

	/** Which schemas a relation may point at. Only has_many may point at its own. */
	function targetOptions(from: Schema, field: SchemaField): SelectOption[] {
		return schemas
			.filter((s) => s.name !== from.name || field.relation_type === 'has_many')
			.map((s) => ({
				value: s.name,
				label: s.display_name || s.name,
				keywords: [s.name, tableName(s.name)],
			}));
	}

	/**
	 * The fields an inverse relation may read its key from, each stored by its
	 * key column. Offered only when the choice matters: two or more fields
	 * point back, or a key is already named. A named key that no field points
	 * back through stays listed, so the picker shows the value the form saves.
	 */
	function keyOptions(from: Schema, field: SchemaField): SelectOption[] | null {
		if (!isInverse(field)) return null;
		const target = schemas.find((s) => s.name === field.relation_to);
		const options = inverseCandidates(from.name, target).map((f) => ({
			value: fkColumn(f.name, f.relation_fk_name),
			label: f.name,
		}));
		if (options.length < 2 && !field.relation_fk_name) return null;
		if (field.relation_fk_name && !options.some((o) => o.value === field.relation_fk_name)) {
			options.push({ value: field.relation_fk_name, label: field.relation_fk_name });
		}
		return options;
	}

	function targetLabel(field: SchemaField): string {
		const target = schemas.find((s) => s.name === field.relation_to);
		return target?.display_name || field.relation_to || 'the other content type';
	}

	/**
	 * Keeps a row's keystrokes out of the drag zone.
	 *
	 * svelte-dnd-action puts a keydown listener on the row and reads Enter,
	 * Space and the arrow keys on it as drag commands. The listener that stops
	 * them has to be a real one on the element around the controls: an
	 * `onkeydown` attribute is delegated from the document root and runs after
	 * the event has already bubbled past the row, so stopping propagation there
	 * stops nothing. The kit's Checkbox and Select render their own input, so
	 * this is also the only element the page can reach.
	 *
	 * A picker is the exception. Its trigger and its search box read their
	 * keys through that same delegated handler, so a key stopped here never
	 * reaches the list. Both are a button or an input, whose Enter and Space
	 * the drag zone leaves alone, and the zone reads an arrow only on the row
	 * it has picked up.
	 */
	const keysStayInRow: Action<HTMLElement> = (node) => {
		const stop = (e: KeyboardEvent) => {
			if (e.target instanceof Element && e.target.closest('[role="combobox"]')) return;
			e.stopPropagation();
		};
		node.addEventListener('keydown', stop);
		return {
			destroy() {
				node.removeEventListener('keydown', stop);
			},
		};
	};

	/**
	 * Relations that will not resolve as configured.
	 *
	 * An inverse relation depends on a field of another schema, which is the one
	 * thing this page cannot show in the row that declares it. Without the
	 * summary the only way to find a broken one is to open every relation field
	 * in turn.
	 */
	let brokenRelations = $derived(planSchemaRelations(schema, schemas).filter((r) => r.plan.problem !== null));

	const problemFor = (id: string) => problems.find((p) => p.fieldId === id && p.target === fieldNameTarget(id))?.message;
	const schemaNameProblem = $derived(problems.find((p) => p.target === 'schema-name')?.message);
	const problemAt = (target: string) => problems.find((p) => p.target === target)?.message;

	/**
	 * Why a row's localized mark was just cleared, by row id. It stays beside
	 * the row until the field can carry the mark again, so the change the
	 * operator did not ask for is never silent. The page holds the record.
	 */
	function followLocalizable(field: SchemaField, key: string) {
		const why = dropUnlocalizableMark(field);
		if (why !== null) localizedCleared[key] = why;
		else if (localizableProblem(field) === null) delete localizedCleared[key];
	}

	function setFieldType(field: SchemaField, next: string, rowId: string) {
		if (next === field.field_type) return;
		field.field_type = next as FieldType;
		followLocalizable(field, rowId);
		// A relation with no type saves as a relation to nothing. The picker
		// beside this one already reads as belongs_to, so the field agrees with
		// what the operator can see rather than with an empty box behind it.
		if (next === 'relation' && !field.relation_type) field.relation_type = 'belongs_to';
		if (clearForType(field, schema)) defaultCleared[rowId] = true;
		else delete defaultCleared[rowId];
		dropInertFlags(field);
	}

	// The engine's bounds for a decimal, and the values it uses when the
	// definition names none.
	const DECIMAL_PRECISION_MIN = 1;
	const DECIMAL_PRECISION_MAX = 38;
	const DECIMAL_SCALE_MAX = 30;
	const DECIMAL_PRECISION_DEFAULT = 18;

	/** The largest scale a decimal's precision allows. */
	function maxScale(field: SchemaField): number {
		return Math.min(field.precision ?? DECIMAL_PRECISION_DEFAULT, DECIMAL_SCALE_MAX);
	}

	// A typed value is not held to the box's bounds, so it is brought inside
	// them here rather than refused at save.
	const within = (n: number, lo: number, hi: number) => Math.min(Math.max(Math.trunc(n), lo), hi);

	/**
	 * Shows the stored value in a box whose typed text was brought inside the
	 * bounds. The box's value is bound, so its steppers start from the stored
	 * value, but its text redraws only when that value changes, so a 50 typed
	 * over a stored 38 would otherwise stay on screen while 38 saves.
	 */
	function showStored(id: string, stored: number) {
		void tick().then(() => {
			const box = document.getElementById(id);
			if (box instanceof HTMLInputElement && box.value !== String(stored)) box.value = String(stored);
		});
	}

	/**
	 * Sets the precision and leaves the scale alone. The box reports each
	 * keystroke, so typing 20 passes through 2, and lowering the scale there
	 * would change it without a word. A scale the precision cannot hold is a
	 * problem the save waits on instead.
	 */
	function setPrecision(field: SchemaField, next: number, id: string) {
		field.precision = within(next, DECIMAL_PRECISION_MIN, DECIMAL_PRECISION_MAX);
		if (field.precision !== next) showStored(id, field.precision);
	}

	function setScale(field: SchemaField, next: number, id: string) {
		field.scale = within(next, 0, DECIMAL_SCALE_MAX);
		if (field.scale !== next) showStored(id, field.scale);
	}

	/**
	 * The reorder animation runs on the theme's base rung. The library takes a
	 * number rather than a class, so it gets the kit's own value for the
	 * token, which the kit holds equal to its stylesheet. Reading the token
	 * from the page instead would make the browser recalculate every style on
	 * it inside the click that opens a type.
	 */
	const FLIP_MS = motion.FALLBACK.duration.base;

	function handleDnd(e: CustomEvent<DndEvent<SchemaField>>) {
		// Keep top system fields (id, etc.) at the front, timestamp fields at the back.
		const topSys = schema.fields.filter((f) => f.system && !isTimestamp(f));
		const bottomSys = schema.fields.filter((f) => f.system && isTimestamp(f));
		const user = e.detail.items.filter((f) => !f.system);
		schema.fields = [...topSys, ...user, ...bottomSys];
	}

	/** Toggles a system column the engine manages. Removing one that exists is named at save. */
	function toggleSystemColumn(field: SystemColumn, checked: boolean) {
		schema[field] = checked;
	}

	/** Why the owner setting cannot change as the definition stands, or undefined when it can. */
	const ownerHint = $derived.by(() => {
		if (schema.with_owner) {
			return schema.with_organization ? 'Stop recording the organization of each entry before you turn this off.' : undefined;
		}
		return schema.public_delivery ? 'Not available while this content type is on public delivery, where anyone can read its published entries.' : undefined;
	});

	// Derived field groupings, updated whenever the schema changes.
	/**
	 * What a system field's row says about it, from its own flags. The id is
	 * required and indexed, and the key of an optional relation is indexed
	 * but not required.
	 */
	function systemNote(field: { required?: boolean; indexed?: boolean }): string {
		return ['system', field.required && 'required', field.indexed && 'indexed'].filter(Boolean).join(', ');
	}

	/**
	 * The schema a relation points at, when public delivery would leave the
	 * relation out because that schema is not public itself.
	 */
	function unservedTarget(field: SchemaField): string | null {
		if (!schema.public_delivery || !field.relation_to) return null;
		const target = schemas.find((s) => s.name === field.relation_to);
		if (!target || target.public_delivery) return null;
		return target.display_name || target.name;
	}

	/** What the chevron band of a row holds: help text, and a text field's options. */
	const bandName = (field: SchemaField) => (field.field_type === 'text' ? 'Help text and options' : 'Help text');

	/** Whether the options box of a row has a problem to show, which holds its band open. */
	const bandHeld = (field: SchemaField, rowId: string) => field.field_type === 'text' && problemAt(`options-${rowId}`) !== undefined;

	const bandOpen = (field: SchemaField, rowId: string) => helpOpen[rowId] === true || bandHeld(field, rowId);

	// A band a problem opened stays open once the problem is fixed, so it
	// never folds away under the box being typed in.
	$effect(() => {
		for (const field of schema.fields) {
			const id = field.id ?? field.name;
			if (bandHeld(field, id) && !untrack(() => helpOpen[id])) helpOpen[id] = true;
		}
	});

	/**
	 * The fields a slug may be built from: the named text, email and url
	 * fields of this content type. A source that no longer qualifies stays
	 * listed, so the picker shows the value the form saves beside its problem.
	 */
	function sourceOptions(field: SchemaField): SelectOption[] {
		const options: SelectOption[] = [{ value: '', label: 'None' }];
		for (const f of schema.fields) {
			if (f.system || !f.name || f === field) continue;
			if ((SLUG_SOURCE_TYPES as readonly string[]).includes(f.field_type)) options.push({ value: f.name, label: f.name });
		}
		if (field.source && !options.some((o) => o.value === field.source)) options.push({ value: field.source, label: field.source });
		return options;
	}

	/**
	 * The fields an index may still take: each named field that keeps a
	 * column an index can key and the index does not name yet. A relation
	 * with no kind named is a belongs_to.
	 */
	function indexOptions(ix: SchemaIndex): SelectOption[] {
		const keyable = (f: SchemaField) =>
			f.field_type !== 'json' && f.field_type !== 'rich_text' && (f.field_type !== 'relation' || (f.relation_type || 'belongs_to') === 'belongs_to');
		return schema.fields
			.filter((f) => !f.system && f.name && keyable(f) && !ix.fields.includes(f.name))
			.map((f) => ({ value: f.name, label: f.name }));
	}

	function addIndex() {
		schema.indexes = [...(schema.indexes ?? []), { fields: [] }];
	}

	/** Removes an index, and the key with the last one, so a type with none saves as it was. */
	function removeIndex(i: number) {
		const next = (schema.indexes ?? []).filter((_, j) => j !== i);
		if (next.length > 0) schema.indexes = next;
		else delete schema.indexes;
	}

	/** The schema plugin refuses longer help text. */
	const HELP_TEXT_MAX = 500;

	/**
	 * The rows whose default the last type change removed, by row id. The
	 * builder shows no default, so the row says so once, and the note clears
	 * itself.
	 */
	let defaultCleared = $state<Record<string, boolean>>({});

	/** Which rows show their help text band, by row id. */
	let helpOpen = $state<Record<string, boolean>>({});

	/**
	 * The table settings open for a new type, where they are chosen, and fold
	 * for a saved one. The relation guide starts folded. A folded block shows
	 * nothing, so neither builds its contents until it first opens, and a
	 * click on a saved type in the rail builds only what is on screen. Once
	 * built, the contents stay, so a block eases shut the way it eased open.
	 * No problem or refusal targets a control inside either block.
	 */
	let settingsOpen = $derived(isNewSchema);
	let settingsBuilt = $state(false);
	let relationsOpen = $state(false);
	let relationsBuilt = $state(false);
	$effect(() => {
		if (settingsOpen) settingsBuilt = true;
		if (relationsOpen) relationsBuilt = true;
	});

	/*
	 * The guide's table scrolls sideways on a phone and holds nothing that
	 * takes focus, so its box is the tab stop a keyboard scrolls it from. The
	 * attributes are spread, as the kit's Table does it, because the compiler
	 * reads a literal tabindex on a region as a defect, and here it is the fix.
	 */
	const RELATIONS_GUIDE = 'How relations work';
	const relationsScroll = { tabindex: 0, role: 'region', 'aria-label': RELATIONS_GUIDE };

	let topSysFields = $derived(schema.fields.filter((f) => f.system && !isTimestamp(f)));
	let userFields = $derived(schema.fields.filter((f) => !f.system));
	/*
	 * A type picked from the list draws the rows that fill the window in the
	 * click, and the page adds the rest after the first paint. What follows
	 * the rows waits for the last one, so a row joins only below what is
	 * already drawn and nothing on screen moves. Dragging waits too, because
	 * the zone pairs its items with the rows drawn.
	 */
	let allRowsDrawn = $derived(drawnRows >= userFields.length);
	let shownFields = $derived(allRowsDrawn ? userFields : userFields.slice(0, drawnRows));
	let bottomSysFields = $derived(schema.fields.filter((f) => f.system && isTimestamp(f)));
	let savedTsNames = $derived(new Set(bottomSysFields.map((f) => f.name)));
</script>

<!-- A field the server owns. It sits in the same columns as an editable row so
     the Req and Idx boxes below stay under their headings. -->
{#snippet lockedField(name: string, type: string, note: string)}
	<div class="flex items-center gap-3 rounded-lg border border-line/40 bg-surface p-3">
		<span class="w-3.5 shrink-0"></span>
		<span class="min-w-0 flex-1">
			<span class="text-sm font-medium text-brand">{name}</span>
			<span class="ms-2 text-xs text-faint">{note}</span>
		</span>
		<span class="shrink-0 @xl:w-36"><Badge>{type}</Badge></span>
		<span class="hidden w-10 shrink-0 @xl:block"></span>
		<span class="hidden w-10 shrink-0 @xl:block"></span>
		<span class="hidden w-10 shrink-0 @xl:block"></span>
		<span class="hidden w-14 shrink-0 @xl:block"></span>
		<span class="hidden w-12 shrink-0 @xl:block"></span>
		<span class="hidden w-16 shrink-0 @xl:block"></span>
		<span class="hidden w-8 shrink-0 @xl:block"></span>
		<span class="hidden w-8 shrink-0 @xl:block"></span>
	</div>
{/snippet}

<!-- A column the next save will create, drawn dashed because it does not exist yet. -->
{#snippet plannedField(name: string, type: string, note: string, role: string)}
	<div class="flex items-center gap-3 rounded-lg border border-dashed border-line/50 bg-surface/60 p-3">
		<span class="w-3.5 shrink-0"></span>
		<div class="min-w-0 flex-1">
			<span class="text-sm font-medium text-brand">{name}</span>
			<span class="ms-2 text-xs text-faint italic">{role}</span>
			<p class="mt-0.5 text-xs text-faint">{note}</p>
		</div>
		<span class="shrink-0 @xl:w-36"><Badge>{type}</Badge></span>
		<span class="hidden w-10 shrink-0 @xl:block"></span>
		<span class="hidden w-10 shrink-0 @xl:block"></span>
		<span class="hidden w-10 shrink-0 @xl:block"></span>
		<span class="hidden w-14 shrink-0 @xl:block"></span>
		<span class="hidden w-12 shrink-0 @xl:block"></span>
		<span class="hidden w-16 shrink-0 @xl:block"></span>
		<span class="hidden w-8 shrink-0 @xl:block"></span>
		<span class="hidden w-8 shrink-0 @xl:block"></span>
	</div>
{/snippet}

<!-- Positioned, so the absolutely placed sr-only labels inside it scroll here
     instead of stretching the shell's scroll range below the editor. -->
<div class="relative min-h-0 min-w-0 flex-1 overflow-auto p-6">
<!-- The editor sits beside the list in a wide column and in a panel as narrow
     as 420px on the canvas, so its rows split by its own width, not the
     window's. -->
<div class="@container flex flex-col gap-4">
	<!-- The live region is mounted whether or not there is a message in
	     it. Alert carries role="alert", but an element inserted into the
	     page at the moment of the failure is announced inconsistently.
	     A region already in the tree is a change a reader is watching. -->
	<div aria-live="assertive" aria-atomic="true">
		{#if saveError}
			<div data-testid="save-error">
				<Alert tone="danger">
					<p>{saveError}</p>
					{#if signInAt}
						<div class="mt-3">
							<Button href={signInAt} variant="secondary" size="sm" target="_blank" rel="noreferrer noopener" aria-label="Sign in again in a new tab">
								Sign in again <ExternalLink size={ICON.sm} aria-hidden="true" />
							</Button>
						</div>
					{/if}
					{#if onreload}
						<div class="mt-3">
							<Button variant="secondary" size="sm" loading={reloading} onclick={onreload}>
								<RefreshCw size={ICON.sm} aria-hidden="true" /> Reload
							</Button>
						</div>
					{/if}
				</Alert>
			</div>
		{/if}
	</div>


	<!-- Under the live region, so a failed save shows whichever tab is open. -->
	{#if tabbed}
		<Tabs items={tabItems} active={activeTab} onchange={chooseTab} />
	{/if}

	{#if activeTab === 'definition'}
	<!-- The kit's tabs carry no ids, so each panel names itself. -->
	<div class="flex min-w-0 flex-col gap-4" role={tabbed ? 'tabpanel' : undefined} aria-label={tabbed ? 'Definition' : undefined}>
	<fieldset class="flex min-w-0 flex-col gap-4">
	<legend class="sr-only">Definition of {schema.display_name || schema.name || 'the new content type'}</legend>
	<div class="grid min-w-0 gap-3 @xl:grid-cols-2">
		<Input
			id="schema-display-name"
			label="Display name"
			placeholder="Content type display name"
			readonly={!canWrite}
			bind:value={schema.display_name}
		/>
		{#if saved}
			<!-- A saved table moves only through Rename, which takes its rows
			     with it. Edited here, the new name would save a second, empty
			     table. -->
			<div class="flex items-end gap-2">
				<Input
					id="schema-name"
					label="Machine name"
					value={schema.name}
					readonly
					class="flex-1"
					mono
				/>
				{#if canWrite}
					<Button
						variant="secondary"
						onclick={onrename}
						disabled={dirty}
						hint={dirty ? 'Save or undo the changes first' : 'Rename the table and its API path'}
					>
						<Pencil size={ICON.sm} /> Rename
					</Button>
				{/if}
			</div>
		{:else}
			<Input
				id="schema-name"
				label="Machine name"
				placeholder="schema_name"
				readonly={!canWrite}
				hint="The table name and the API path. Letters, digits and underscores."
				bind:value={schema.name}
				error={schemaNameProblem}
			/>
			<!-- A saved table lists its routes on the API tab. A new one has no
			     tab yet, so the path it will answer on shows as it is typed. -->
			{#if schema.name}
				<p class="text-xs text-muted @xl:col-start-2">API path: <code class="font-mono text-fg">{contentApiPath(schema.name)}</code></p>
			{/if}
		{/if}
	</div>

	<!-- What the engine keeps beside the fields. Open for a new schema,
	     where it is chosen. Folded for a saved one, where the fields are
	     what is being edited and this would push them down the page. -->
	<Collapsible label="Table settings" bind:open={settingsOpen}>
		{#if settingsOpen || settingsBuilt}
		<div class="flex flex-col gap-4">
			<div class="flex flex-wrap items-center gap-x-6 gap-y-3">
				<Checkbox
					size="sm"
					label="created_at"
					checked={schema.with_created_at ?? false}
					readonly={!canWrite}
					onchange={(checked) => toggleSystemColumn('with_created_at', checked)}
				/>
				<Checkbox
					size="sm"
					label="updated_at"
					checked={schema.with_updated_at ?? false}
					readonly={!canWrite}
					onchange={(checked) => toggleSystemColumn('with_updated_at', checked)}
				/>
				<Checkbox
					size="sm"
					label="soft_delete"
					checked={schema.with_soft_delete ?? false}
					readonly={!canWrite}
					onchange={(checked) => toggleSystemColumn('with_soft_delete', checked)}
				/>
				<!-- Turned on for a saved type, the engine adds the status column
				     with a default of published, so the entries it holds stay served.
				     Turned off, it drops that column and serves every draft, so a
				     saved type that has it keeps it, as localization does below. -->
				{#if saved?.with_draft_publish}
					<Checkbox
						size="sm"
						label="Draft and publish"
						checked={true}
						readonly
						hint="Turning this off would serve every draft."
					/>
				{:else}
					<Checkbox
						size="sm"
						label="Draft and publish"
						checked={schema.with_draft_publish ?? false}
						readonly={!canWrite}
						onchange={(checked) => toggleSystemColumn('with_draft_publish', checked)}
						hint={saved
							? 'Entries can be saved as drafts. Only published entries are served. Entries already saved stay published.'
							: 'Entries can be saved as drafts. Only published entries are served.'}
					/>
				{/if}
				{#if saved && schema.with_localization}
					<!-- Translations live per entry and per locale in the
					     localization plugin, and the _locale column this flag adds is
					     read by nothing. A schema that carries it keeps its column and
					     shows the flag as it is. A new schema is never offered it. -->
					<Checkbox
						size="sm"
						label="localization"
						checked={true}
						readonly
						hint="Not used. Translations are stored per entry and locale."
					/>
				{/if}
				<span class="text-xs text-faint">System columns, set automatically.</span>
			</div>
			<div class="border-t border-line pt-4">
				<div class="mb-3">
					<SectionHeading level={3}>Transports</SectionHeading>
					<span class="mt-1 block text-xs text-faint">
						Choose where this content type is served. A new content type is read and write on all
						three until you narrow it here.
					</span>
				</div>
				<div class="flex flex-col gap-3">
					{#each TRANSPORTS as t (t.key)}
						<div class="min-w-0" data-testid="transport-{t.key}">
							<SegmentedControl
								id="transport-{t.key}"
								label={t.label}
								size="sm"
								class="max-w-full overflow-x-auto"
								options={TRANSPORT_MODE_OPTIONS}
								value={transportMode(schema, t.key)}
								readonly={!canWrite}
								onchange={(v) => setTransport(t.key, v)}
								hint={t.hint}
							/>
						</div>
					{/each}
				</div>
			</div>
			<div class="flex flex-col gap-3 border-t border-line pt-4">
				<SectionHeading level={3}>Ownership</SectionHeading>
				<!-- The engine refuses an owner beside public delivery, and an
				     organization without an owner, so neither can be set here. -->
				<Checkbox
					id="schema-with-owner"
					label="Record the owner of each entry"
					description="A person owns the entries they create. A permission rule can then limit people to their own entries.{saved && !saved.with_owner ? ' Entries saved before you turn this on have no owner, so such a rule does not cover them.' : ''}"
					hint={ownerHint}
					checked={schema.with_owner === true}
					disabled={ownerHint !== undefined && (canWrite || !schema.with_owner)}
					readonly={!canWrite}
					onchange={(checked) => (schema.with_owner = checked || undefined)}
				/>
				<Checkbox
					id="schema-with-organization"
					label="Record the organization of each entry"
					description="A permission rule can then open an organization's entries to its accounts. An entry belongs to the organization its owner was in when it was created.{saved && !saved.with_organization ? ' Entries saved before you turn this on belong to no organization.' : ''}"
					hint={schema.with_owner ? undefined : 'Record the owner of each entry first.'}
					checked={schema.with_organization === true}
					disabled={!schema.with_owner && !schema.with_organization}
					readonly={!canWrite}
					onchange={(checked) => (schema.with_organization = checked || undefined)}
				/>
			</div>
			<div class="flex flex-col gap-3 border-t border-line pt-4">
				<SectionHeading level={3}>Public delivery</SectionHeading>
				<Checkbox
					id="schema-public-delivery"
					label="Serve on public delivery"
					description="Anyone can read the published entries of this content type without a token, and a CDN can cache them. Fields you mark Private are left out."
					hint={schema.with_owner ? 'Not available here, because each entry of this content type belongs to its owner.' : undefined}
					checked={schema.public_delivery === true}
					disabled={schema.with_owner && !schema.public_delivery}
					readonly={!canWrite}
					onchange={(checked) => (schema.public_delivery = checked || undefined)}
				/>
				{#if schema.public_delivery && !schema.with_draft_publish}
					<Alert tone="warn">
						This content type has no draft and publish, so public delivery serves every entry.
					</Alert>
				{/if}
			</div>
		</div>
		{/if}
	</Collapsible>

	<!-- The warning and the field list share one block, so the warning never
	     adds a child to the fieldset. Chromium rebuilds a fieldset's layout
	     when a child box is added, and the rebuild leaves the rows of the size
	     container below without boxes: every row and the column headings draw
	     at 0x0 while their computed style still reads as shown. -->
	<div class="flex flex-col gap-4">
	{#if brokenRelations.length > 0}
		<div data-testid="relation-problems">
			<Alert tone="warn">
				<span class="flex items-start gap-2">
					<TriangleAlert size={ICON.sm} class="mt-0.5 shrink-0" />
					<span>
						{brokenRelations.length}
						{brokenRelations.length === 1 ? 'relation' : 'relations'} on this content type
						will not work as configured. An inverse relation depends on a field in
						the other content type, which this row cannot show.
						<span class="mt-1 block space-y-0.5">
							{#each brokenRelations as r (r.field.id ?? r.field.name)}
								<span class="block">
									<span class="font-mono">{r.field.name || 'unnamed field'}</span>:
									{r.plan.problem}
								</span>
							{/each}
						</span>
					</span>
				</span>
			</Alert>
		</div>
	{/if}

<div class="@container space-y-2">
	<!-- The Req and Idx boxes in the rows below are named by these two
	     headings, so each box repeats the heading and adds its field. -->
	<!-- The column labels line up with the row's fixed widths, which
	     only hold once this list is 36rem wide. The list shares the window
	     with the navigation and the schema list, so the breakpoint reads
	     its own width rather than the window's. Below it the row wraps and
	     each box carries its own short label instead. -->
	<!-- The transparent border stands in for the rows' own, so the columns
	     start at the same offset. -->
	<div class="hidden items-center gap-3 border border-transparent px-3 text-xs text-faint @xl:flex">
		<span class="w-3.5 shrink-0"></span>
		<span class="flex-1">Field</span>
		<span class="w-36 shrink-0">Type</span>
		<span class="w-10 shrink-0 text-center">Req</span>
		<span class="w-10 shrink-0 text-center">Idx</span>
		<span class="w-10 shrink-0 text-center" title="Translated per locale">i18n</span>
		<span class="w-14 shrink-0 text-center" title="Never served on public delivery">Private</span>
		<span class="w-12 shrink-0 text-center" title="Never read or filled by the assistant">No AI</span>
		<span class="w-16 shrink-0 text-center" title="Set when the entry is created and never changed after">Read-only</span>
		<span class="w-8 shrink-0"></span>
		<span class="w-8 shrink-0"></span>
	</div>

	{#if topSysFields.length > 0}
		{#each topSysFields as field (field.id ?? field.name)}
			{@render lockedField(field.name, field.field_type, systemNote(field))}
		{/each}
	{:else}
		{@render plannedField('id', 'uid', 'Generated UUID. Unique, indexed and not editable.', 'auto, system')}
	{/if}

	<!-- The drag zone gives the list and the rows their roles only when its
	     options change, which a row drawn later does not do for a reader, so the
	     markup carries them. Its Tab stops are for moving a row. -->
	<div
		role="list"
		use:dndzone={{
			items: userFields,
			flipDurationMs: FLIP_MS,
			dragDisabled: !canWrite || !allRowsDrawn,
			zoneTabIndex: canWrite ? 0 : -1,
			zoneItemTabIndex: canWrite ? 0 : -1,
		}}
		onconsider={handleDnd}
		onfinalize={handleDnd}
		class="space-y-2"
	>
		{#key rowsKey}
		{#each shownFields as field, i (field.id ?? i)}
		{@const rowId = field.id ?? String(i)}
		{@const plan = planRelation(schema, field, schemas)}
		{@const keys = keyOptions(schema, field)}
		{@const inert = inertFlags(field)}
		<div role="listitem" class="rounded-lg border border-line bg-surface-2" data-field-row transition:motion.fade animate:motion.reorder>
			<div class="flex items-center gap-3 p-3">
				<GripVertical size={ICON.sm} class="shrink-0 cursor-grab text-faint" />
				<div class="flex min-w-0 flex-1 flex-wrap items-center gap-3" use:keysStayInRow>
					<Input
						id={fieldNameTarget(rowId)}
						name="field-name-{rowId}"
						aria-label="Field name"
						autocomplete="off"
						placeholder="field_name"
						bind:value={field.name}
						readonly={!canWrite}
						onfocus={() => (renaming = startRename(schema, field))}
						onblur={() => {
							commitRename(schema, renaming);
							renaming = null;
						}}
						error={problemFor(rowId)}
						class="min-w-40 flex-1"
					/>

					<label for="field-type-{rowId}" class="sr-only">
						Type, {fieldLabel(field)}
					</label>
					<Select
						id="field-type-{rowId}"
						searchable
						options={FIELD_TYPE_OPTIONS}
						value={field.field_type}
						readonly={!canWrite}
						onvaluechange={(v) => setFieldType(field, v, rowId)}
						error={problemAt(`field-type-${rowId}`)}
						class="w-36 shrink-0"
					/>

					<div class="flex shrink-0 items-center gap-1.5 @xl:w-10 @xl:justify-center" title={inert.required ?? undefined}>
						<span class="text-xs text-faint @xl:hidden" aria-hidden="true">Req</span>
						<Checkbox
							size="sm"
							label="Required, {fieldLabel(field)}"
							labelHidden
							checked={field.required}
							disabled={inert.required !== null}
							readonly={!canWrite}
							onchange={(checked) => (field.required = checked)}
						/>
					</div>
					<div class="flex shrink-0 items-center gap-1.5 @xl:w-10 @xl:justify-center" title={inert.indexed ?? undefined}>
						<span class="text-xs text-faint @xl:hidden" aria-hidden="true">Idx</span>
						<Checkbox
							size="sm"
							label="Indexed, {fieldLabel(field)}"
							labelHidden
							checked={field.indexed}
							disabled={inert.indexed !== null}
							readonly={!canWrite}
							onchange={(checked) => (field.indexed = checked)}
						/>
					</div>
					<!-- Translatable. It generates no column, because a
					     translation is stored once per entry and locale, so
					     marking a field runs no migration. The box is
					     disabled rather than hidden where it cannot apply,
					     and says why: hiding it would leave somebody looking
					     for a control the engine does have. -->
					<div
						class="flex shrink-0 items-center gap-1.5 @xl:w-10 @xl:justify-center"
						title={localizableProblem(field) ?? 'Translated per locale.'}
					>
						<span class="text-xs text-faint @xl:hidden" aria-hidden="true">i18n</span>
						<Checkbox
							size="sm"
							label="Translated per locale, {fieldLabel(field)}"
							labelHidden
							checked={field.localized === true}
							disabled={localizableProblem(field) !== null}
							readonly={!canWrite}
							onchange={(checked) => (field.localized = checked)}
						/>
					</div>
					<!-- Left out of public delivery. Unchecked stores no mark, so
					     an undo back to the saved definition is not an edit. -->
					<div class="flex shrink-0 items-center gap-1.5 @xl:w-14 @xl:justify-center" title="Never served on public delivery">
						<span class="text-xs text-faint @xl:hidden" aria-hidden="true">Private</span>
						<Checkbox
							size="sm"
							label="Private, {fieldLabel(field)}"
							labelHidden
							checked={field.private === true}
							readonly={!canWrite}
							onchange={(checked) => (field.private = checked || undefined)}
						/>
					</div>
					<!-- Kept from the assistant. Unchecked stores no mark, as Private does. -->
					<div class="flex shrink-0 items-center gap-1.5 @xl:w-12 @xl:justify-center" title="Never read or filled by the assistant">
						<span class="text-xs text-faint @xl:hidden" aria-hidden="true">No AI</span>
						<Checkbox
							size="sm"
							label="No AI, {fieldLabel(field)}"
							labelHidden
							checked={field.no_ai === true}
							readonly={!canWrite}
							onchange={(checked) => (field.no_ai = checked || undefined)}
						/>
					</div>
					<!-- Set when the entry is created, and an update that changes it is
					     refused. A relation is written through its key column or its
					     link table, which that check does not read, so the box is off
					     there. Unchecked stores no mark, as Private does. -->
					<div
						class="flex shrink-0 items-center gap-1.5 @xl:w-16 @xl:justify-center"
						title={field.field_type === 'relation' ? 'A relation field cannot be read-only.' : 'Set when the entry is created and never changed after'}
					>
						<span class="text-xs text-faint @xl:hidden" aria-hidden="true">Read-only</span>
						<Checkbox
							id="read-only-{rowId}"
							size="sm"
							label={field.field_type === 'relation' && field.read_only !== true
								? `Read-only, ${fieldLabel(field)}. A relation field cannot be read-only.`
								: `Read-only, ${fieldLabel(field)}`}
							labelHidden
							checked={field.read_only === true}
							disabled={field.field_type === 'relation' && field.read_only !== true}
							readonly={!canWrite}
							onchange={(checked) => (field.read_only = checked || undefined)}
							error={problemAt(`read-only-${rowId}`)}
						/>
					</div>
					<button
						type="button"
						onclick={() => (helpOpen[rowId] = !helpOpen[rowId])}
						disabled={bandHeld(field, rowId)}
						aria-describedby={bandHeld(field, rowId) ? `band-held-${rowId}` : undefined}
						aria-expanded={bandOpen(field, rowId)}
						aria-controls="help-band-{rowId}"
						aria-label="{bandName(field)}, {fieldLabel(field)}"
						title={field.help_text || field.options ? `${bandName(field)} set` : bandName(field)}
						class="relative hit-area flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-surface-2 hover:text-fg {field.help_text || field.options ? 'text-brand' : 'text-faint'}"
					>
						<ChevronDown size={ICON.sm} class="transition-transform duration-base {bandOpen(field, rowId) ? 'rotate-180' : ''}" />
					</button>
					{#if bandHeld(field, rowId)}
						<span id="band-held-{rowId}" class="sr-only">Fix the options before you fold this band.</span>
					{/if}
					{#if canWrite}
					<button
						type="button"
						onclick={() => removeField(schema, rowId)}
						aria-label="Remove field {fieldLabel(field)}"
						class="relative hit-area flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-faint transition-colors hover:bg-surface-2 hover:text-danger"
					>
						<Trash2 size={ICON.sm} />
					</button>
					{:else}
					<!-- Holds the remove button's column, so the boxes stay under their headings. -->
					<span class="hidden w-8 shrink-0 @xl:block"></span>
					{/if}
				</div>
			</div>
			{#if FIELD_TYPE_DESCRIPTIONS[field.field_type]}
				<p class="-mt-2 px-3 pb-2 pl-9 text-xs text-muted">{FIELD_TYPE_DESCRIPTIONS[field.field_type]}</p>
			{/if}

			{#if bandOpen(field, rowId)}
				<!-- Its own band under the row, as the relation's is: on the row's
				     line a sentence-long input has no room to be read. A text
				     field's options sit here too, folded with it, because most text
				     fields take any text and a box under each would crowd the list. -->
				<div class="grid" transition:motion.collapse>
					<div class="min-h-0">
						<div id="help-band-{rowId}" class="border-t border-line/60 bg-surface/60 p-3" use:keysStayInRow>
							<Input
								id="help-text-{rowId}"
								name="help-text-{rowId}"
								label="Help text"
								hint="Shown under the field to editors and followed by the assistant, up to 500 characters."
								maxlength={HELP_TEXT_MAX}
								autocomplete="off"
								value={field.help_text ?? ''}
								readonly={!canWrite}
								oninput={(e: Event & { currentTarget: HTMLInputElement }) => (field.help_text = e.currentTarget.value || undefined)}
							/>
							{#if field.field_type === 'text'}
								<div class="mt-3">
									<Textarea
										id="options-{rowId}"
										label="Options"
										hint="The values this field accepts, one a line. Leave empty to accept any text."
										rows={3}
										value={optionsText(field)}
										readonly={!canWrite}
										oninput={(e: Event & { currentTarget: HTMLTextAreaElement }) => setOptions(field, e.currentTarget.value)}
										error={problemAt(`options-${rowId}`)}
									/>
								</div>
							{/if}
						</div>
					</div>
				</div>
			{/if}

			{#if defaultCleared[rowId]}
				<div class="px-3 pb-3">
					<Alert tone="info" autoDismiss ondismiss={() => delete defaultCleared[rowId]}>
						The default did not fit the new type, so it was removed.
					</Alert>
				</div>
			{/if}

			{#if localizedCleared[rowId] && localizableProblem(field) !== null}
				<p id="localized-note-{rowId}" class="px-3 pb-3 text-xs text-muted">
					No longer translated per locale. {localizedCleared[rowId]}
				</p>
			{/if}

			{#if field.field_type === 'relation'}
				<!-- Its own band under the row rather than three more boxes
				     inside it. On the same line as the name, the type and two
				     checkboxes, every relation control is too narrow to read
				     and nothing has room to say what the relation does. -->
				<div class="grid" transition:motion.collapse>
					<div class="min-h-0">
						<div
							class="space-y-3 border-t border-line/60 bg-surface/60 p-3"
							data-testid="relation-panel-{rowId}"
							use:keysStayInRow
						>
							<!-- The problem list moves focus to the kind's radio group by its
							     id, and the group names the problem as its description. -->
							<div class="min-w-0">
								<SegmentedControl
									id="relation-type-{rowId}"
									label="Relation"
									size="sm"
									class="max-w-full overflow-x-auto"
									options={RELATION_OPTIONS}
									value={field.relation_type ?? 'belongs_to'}
									readonly={!canWrite}
									onchange={(v) => {
										field.relation_type = v;
										dropInertFlags(field);
									}}
									error={problemAt(`relation-type-${rowId}`)}
								/>
							</div>
							<div class="grid gap-3 @xl:grid-cols-2">
								<Select
									id="relation-target-{rowId}"
									label="Target content type"
									error={problemAt(`relation-target-${rowId}`)}
									searchable
									placeholder="Choose a content type"
									options={targetOptions(schema, field)}
									value={field.relation_to ?? ''}
									readonly={!canWrite}
									onvaluechange={(v) => {
										field.relation_to = v;
									}}
								/>
								{#if keys}
									<Select
										id="relation-key-{rowId}"
										label="Key field"
										hint="The field on {targetLabel(field)} whose value links each entry back here."
										placeholder="Choose a field"
										options={keys}
										value={field.relation_fk_name ?? ''}
										readonly={!canWrite}
										onvaluechange={(v) => {
											field.relation_fk_name = v || undefined;
										}}
									/>
								{/if}
							</div>
							{#if field.read_only !== true}
								<p class="text-xs text-muted">A relation field cannot be read-only.</p>
							{/if}
							{#if unservedTarget(field)}
								<p class="text-xs text-muted">
									Public delivery does not serve this relation until {unservedTarget(field)} is public too.
								</p>
							{/if}

							{#if plan}
								<p class="text-sm text-fg">{plan.sentence}</p>

								<dl class="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-[auto_1fr]">
									<dt class="text-faint">Cardinality</dt>
									<dd class="text-muted">{plan.kind.cardinality}</dd>
									<dt class="text-faint">Stored as</dt>
									<dd class="font-mono text-muted">{plan.kind.type}</dd>
									<dt class="text-faint">Key stored in</dt>
									<dd class="text-muted">{plan.kind.storage}</dd>
									<dt class="text-faint">Read through</dt>
									<dd class="font-mono text-muted">{plan.reads}</dd>
									<dt class="text-faint">Req and Idx</dt>
									<dd class="text-muted">{plan.flags}</dd>
								</dl>

								{#if plan.creates.length > 0}
									<div>
										<p class="mb-1 text-xs text-faint">Saving creates</p>
										<ul class="space-y-0.5 text-xs text-muted">
											{#each plan.creates as line (line)}
												<li>{line}</li>
											{/each}
										</ul>
									</div>
								{:else}
									<p class="text-xs text-faint">
										Saving adds nothing to this table. This side of the relation comes
										from the other content type.
									</p>
								{/if}

								{#if plan.problem}
									<Alert tone="warn">
										{plan.problem}
									</Alert>
								{/if}
							{:else}
								<p class="text-xs text-faint">
									Choose a target content type to see which table stores this relation and
									what saving creates.
								</p>
							{/if}
						</div>
					</div>
				</div>
			{:else if field.field_type === 'decimal'}
				<!-- Precision and scale decide the column, so they sit in a band
				     under the row, as a relation's settings do. An absent value
				     is the engine's default, which is what each box shows. -->
				<div class="grid" transition:motion.collapse>
					<div class="min-h-0">
						<div
							class="grid gap-3 border-t border-line/60 bg-surface/60 p-3 @xl:grid-cols-2"
							data-testid="decimal-panel-{rowId}"
							use:keysStayInRow
						>
							<NumberInput
								id="decimal-precision-{rowId}"
								label="Precision"
								hint="The most digits a value can have, from {DECIMAL_PRECISION_MIN} to {DECIMAL_PRECISION_MAX}."
								min={DECIMAL_PRECISION_MIN}
								max={DECIMAL_PRECISION_MAX}
								disabled={!canWrite}
								bind:value={() => field.precision ?? DECIMAL_PRECISION_DEFAULT, (next: number) => setPrecision(field, next, `decimal-precision-${rowId}`)}
								error={problemAt(`decimal-precision-${rowId}`)}
							/>
							<NumberInput
								id="decimal-scale-{rowId}"
								label="Scale"
								hint="How many of those digits come after the decimal point, from 0 to {maxScale(field)}."
								min={0}
								max={maxScale(field)}
								disabled={!canWrite}
								bind:value={() => decimalScale(field), (next: number) => setScale(field, next, `decimal-scale-${rowId}`)}
								error={problemAt(`decimal-scale-${rowId}`)}
							/>
						</div>
					</div>
				</div>
			{:else if typeOf(field) === 'slug'}
				<!-- The source decides what a new entry's slug is built from, so it
				     sits in a band under the row, as a decimal's size does. -->
				<div class="grid" transition:motion.collapse>
					<div class="min-h-0">
						<div class="border-t border-line/60 bg-surface/60 p-3" data-testid="slug-panel-{rowId}" use:keysStayInRow>
							<Select
								id="slug-source-{rowId}"
								label="Built from"
								hint="A new entry saved without a slug gets one made from this field."
								searchable
								options={sourceOptions(field)}
								value={field.source ?? ''}
								readonly={!canWrite}
								onvaluechange={(v) => {
									if (v) field.source = v;
									else delete field.source;
								}}
								error={problemAt(`slug-source-${rowId}`)}
							/>
						</div>
					</div>
				</div>
			{:else if field.field_type === 'json'}
				<!-- The fields of the object the value holds. Without any, the
				     field takes any JSON, as it always has. -->
				<div class="grid" transition:motion.collapse>
					<div class="min-h-0">
						<div class="border-t border-line/60 bg-surface/60 p-3" data-testid="json-panel-{rowId}" use:keysStayInRow>
							<NestedFields parent={field} at={rowId} named={field.name || 'new field'} depth={1} {canWrite} {problemAt} />
						</div>
					</div>
				</div>
			{/if}
		</div>
	{/each}
	{/key}
	</div>

	{#if allRowsDrawn}
	{#each bottomSysFields as field (field.id ?? field.name)}
		{@render lockedField(field.name, 'datetime', 'system, set automatically')}
	{/each}
	{#if schema.with_created_at && !savedTsNames.has('created_at')}
		{@render plannedField('created_at', 'datetime', 'Set on insert. Not editable.', 'auto, system')}
	{/if}
	{#if schema.with_updated_at && !savedTsNames.has('updated_at')}
		{@render plannedField('updated_at', 'datetime', 'Set on every write. Not editable.', 'auto, system')}
	{/if}
	{#if schema.with_soft_delete}
		{@render plannedField('deleted_at', 'datetime', 'Set when a row is soft-deleted. NULL for active rows.', 'system, soft delete')}
	{/if}
	{#if schema.with_localization}
		{@render plannedField('_locale', 'text', 'Translations are stored per entry and locale. This column is not used.', 'system, not read')}
	{/if}
	{/if}
</div>
</div>

{#if allRowsDrawn}
{#if canWrite}
<div class="flex flex-wrap items-center gap-2">
	<Button variant="outline" size="sm" class="border-dashed" onclick={() => addField(schema)}>
		<Plus size={ICON.sm} /> Add field
	</Button>
	<Button variant="outline" size="sm" class="border-dashed" onclick={() => addRelation(schema)}>
		<Link2 size={ICON.sm} /> Add relation
	</Button>
	<span class="text-xs text-faint">
		A relation is a field typed <span class="font-mono">relation</span>.
	</span>
</div>
{/if}

<div class="flex flex-col gap-3 border-t border-line pt-4" data-testid="schema-indexes">
	<div>
		<SectionHeading level={3}>Indexes</SectionHeading>
		<span class="mt-1 block text-xs text-faint">
			Speed up queries that filter on two or more fields together. A unique index allows no two entries
			with the same values in all of them.
		</span>
	</div>
	<!-- An index is keyed in the order of its fields, so they are listed in
	     that order and moved as rows. A field joins at the end through the
	     picker under them. -->
	{#each schema.indexes ?? [] as ix, i}
		{@const addable = indexOptions(ix)}
		<div class="flex flex-col gap-3 rounded-lg border border-line bg-surface-2 p-3" data-testid="index-{i}">
			<div class="flex items-center gap-3">
				<span class="min-w-0 flex-1 text-sm font-medium text-fg">Index {i + 1}</span>
				<span class="text-xs text-faint" aria-hidden="true">Unique</span>
				<Checkbox
					size="sm"
					label="Unique, index {i + 1}"
					labelHidden
					checked={ix.unique === true}
					readonly={!canWrite}
					onchange={(checked) => (ix.unique = checked || undefined)}
				/>
				{#if canWrite}
					<button
						type="button"
						onclick={() => removeIndex(i)}
						aria-label="Remove index {i + 1}"
						class="relative hit-area flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-faint transition-colors hover:bg-surface-2 hover:text-danger"
					>
						<Trash2 size={ICON.sm} />
					</button>
				{/if}
			</div>
			{#if ix.fields.length > 0 && canWrite}
				<SortableList
					label="Fields of index {i + 1}"
					items={ix.fields.map((n) => ({ id: n, label: n }))}
					onmove={(m) => (ix.fields = m.items.map((x) => x.id))}
				>
					{#snippet row(item)}
						<span class="flex min-w-0 flex-1 items-center gap-2">
							<span class="min-w-0 flex-1 truncate font-mono text-sm text-fg" data-index-member>{item.label}</span>
							<button
								type="button"
								onclick={() => (ix.fields = ix.fields.filter((n) => n !== item.id))}
								aria-label="Remove {item.label} from index {i + 1}"
								class="relative hit-area flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-faint transition-colors hover:bg-surface-2 hover:text-danger"
							>
								<Trash2 size={ICON.sm} />
							</button>
						</span>
					{/snippet}
				</SortableList>
			{:else if ix.fields.length > 0}
				<ol aria-label="Fields of index {i + 1}" class="flex flex-col gap-2">
					{#each ix.fields as name (name)}
						<li class="truncate font-mono text-sm text-fg" data-index-member>{name}</li>
					{/each}
				</ol>
			{/if}
			{#if canWrite && (addable.length > 0 || problemAt(`index-fields-${i}`))}
				<!-- Drawn again after each pick, so the picker shows its
				     placeholder rather than the field it just added. -->
				{#key ix.fields.length}
					<label for="index-fields-{i}" class="sr-only">Add a field to index {i + 1}</label>
					<Select
						id="index-fields-{i}"
						searchable
						placeholder="Add a field"
						options={addable}
						value=""
						onvaluechange={(v) => {
							if (v) ix.fields = [...ix.fields, v];
						}}
						error={problemAt(`index-fields-${i}`)}
					/>
				{/key}
			{/if}
		</div>
	{/each}
	{#if canWrite}
		<Button variant="outline" size="sm" class="w-fit border-dashed" onclick={addIndex}>
			<Plus size={ICON.sm} /> Add index
		</Button>
	{/if}
</div>
{/if}

</fieldset>

<!-- The four relation kinds are four different database objects, and
     the picker shows them as four words. This is the page saying
     which is which, once, rather than each row saying it again. -->
{#if allRowsDrawn}
<Collapsible label={RELATIONS_GUIDE} icon={BookOpen} bind:open={relationsOpen}>
	{#if relationsOpen || relationsBuilt}
	<div class="space-y-4 text-sm text-muted">
		<p>
			Add one with <span class="font-medium text-fg">Add relation</span>, or
			set any field's type to <span class="font-mono">relation</span>. The row
			then shows a panel where you choose the kind and the target content type, and
			it shows which table stores the relation and what saving creates. The kinds:
		</p>

		<div class="overflow-x-auto" {...relationsScroll}>
			<table class="w-full min-w-[36rem] border-collapse text-left text-xs">
				<thead>
					<tr class="border-b border-line text-faint">
						<th scope="col" class="py-2 pe-4 font-medium">Kind</th>
						<th scope="col" class="py-2 pe-4 font-medium">Cardinality</th>
						<th scope="col" class="py-2 pe-4 font-medium">Key stored in</th>
						<th scope="col" class="py-2 font-medium">What saving creates</th>
					</tr>
				</thead>
				<tbody>
					{#each RELATION_KINDS as k (k.type)}
						<tr class="border-b border-line/50 align-top">
							<td class="py-2 pe-4">
								<span class="block text-fg">{k.label}</span>
								<span class="font-mono text-faint">{k.type}</span>
							</td>
							<td class="py-2 pe-4">{k.cardinality}</td>
							<td class="py-2 pe-4">{k.storage}</td>
							<td class="py-2">{k.blurb}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>

		<p>
			An inverse relation is read through the
			<span class="font-mono">belongs_to</span> field on the other content
			type that points back here, not through the field's own name. An
			<span class="font-mono">author</span> with a
			<span class="font-mono">has_many</span> field called
			<span class="font-mono">articles</span> resolves through a
			<span class="font-mono">writer</span> field on
			<span class="font-mono">article</span> that belongs to
			<span class="font-mono">author</span>, stored in
			<span class="font-mono">_article.writer_id</span>. The field can be
			called anything, and renaming it moves nothing in the database. If
			the other content type has two fields that point back here, choose
			which one this relation reads.
		</p>

		<p>
			A relation is not a column you fill in. Only
			<span class="font-mono">belongs_to</span> adds one here. The other
			three are stored elsewhere, so a content type whose relations all point
			outward has no relation columns of its own. That is expected.
		</p>

		<p>
			Required changes what a delete does. A required
			<span class="font-mono">belongs_to</span> deletes this row when the
			row it points at is deleted. An optional one keeps this row and clears
			the key.
		</p>
	</div>
	{/if}
</Collapsible>
{/if}

	</div>
	{:else if activeTab === 'api' && saved}
	<div class="flex min-w-0 flex-col gap-3 text-sm text-muted" role="tabpanel" aria-label="API">
		<p>
			Read and write this content type's entries through these routes. Reads need an API key in the X-API-Key
			header. Writes need a key with the editor, admin or super admin role. An editor key also needs an access rule on the
			<a href="/admin/settings/permissions" class="link-inline">Permissions</a> page. See the
			<a href="/admin/api-reference" class="link-inline">API reference</a>
			for every parameter.
		</p>
		<ul class="space-y-2">
			{#each collectionRoutes(schema.name) as route (route.method + route.path)}
				{@const preview = curlFor(route, { origin: page.url.origin })}
				<li class="rounded-lg border border-line bg-surface p-3">
					<div class="flex flex-wrap items-center gap-2">
						<Badge tone={methodTone(route.method)} class="font-mono">{route.method}</Badge>
						<code class="min-w-0 flex-1 truncate font-mono text-xs text-fg">{route.path}</code>
						<span class="text-xs text-faint">{route.summary}</span>
						<!-- The words say what is copied. Every row's button reads the same,
						     so the tooltip names the route and becomes its description. -->
						<CopyButton
							value={preview}
							text="curl"
							title="Copy a curl request for {route.method} {route.path}"
							size={ICON.xs}
							class="shrink-0"
						/>
					</div>
				</li>
			{/each}
		</ul>
	</div>
	{:else if activeTab === 'history' && saved && isSuperAdmin}
	<div class="min-w-0" role="tabpanel" aria-label="History">
		<SchemaHistory {ddl} />
	</div>
	{/if}
</div>
</div>
