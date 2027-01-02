<script lang="ts">
	import {
		Alert,
		Badge,
		Button,
		ButtonGroup,
		Dropdown,
		EmptyState,
		PageShell,
		SegmentedControl,
		confirm,
		toast,
		Toolbar,
	} from '@lyeve-labs/ui-kit';
	import type { ActionData, PageData } from './$types';
	import type { DryRunStatement } from './+page.server';
	import { enhance, mayHaveLanded } from '#lib/enhance.ts';
	import { invalidate, replaceState } from '$app/navigation';
	import { guardUnsaved } from '#lib/unsaved.svelte.ts';
	import { reloadIfServed } from '#lib/forms.svelte.ts';
	import { page } from '$app/state';
	import type { ActionResult, SubmitFunction } from '$app/forms';
	import { onMount, tick, untrack } from 'svelte';
	import type { Schema } from '@lyeve-labs/client';
	import Download from '@lucide/svelte/icons/download';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import Eye from '@lucide/svelte/icons/eye';
	import LayoutTemplate from '@lucide/svelte/icons/layout-template';
	import List from '@lucide/svelte/icons/list';
	import Network from '@lucide/svelte/icons/network';
	import Plus from '@lucide/svelte/icons/plus';
	import Redo2 from '@lucide/svelte/icons/redo-2';
	import Save from '@lucide/svelte/icons/save';
	import Table2 from '@lucide/svelte/icons/table-2';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import Undo2 from '@lucide/svelte/icons/undo-2';
	import Upload from '@lucide/svelte/icons/upload';
	import { tableName } from '#lib/relations.ts';
	import { MIGRATIONS_DEPENDENCY } from '#lib/api/migrate.ts';
	import {
		canonical,
		changesOf,
		createSchemaHistory,
		isRisky,
		problemsOf,
		refusalProblem,
		wireSchema,
		type Problem,
		type Refused,
		type Renaming,
		type SchemaHistory,
	} from '#lib/schema/editor.ts';
	import ResizableAside from '#lib/components/ResizableAside.svelte';
	import { SchemaCanvas, hasSchemaCanvas } from '#lib/canvas/schema.ts';
	import NotEnabled from '#lib/components/NotEnabled.svelte';
	import type { Positions } from '#lib/api/schema-canvas-layout.ts';
	import type { SchemaCanvasApi } from '#lib/canvas/contract.ts';
	import ProblemsMenu from '#lib/components/ProblemsMenu.svelte';
	import GateNotice from '#lib/components/GateNotice.svelte';
	import { ICON } from '#lib/icon.ts';
	import { saveDownload } from '#lib/download.ts';
	import DdlPreview from './parts/DdlPreview.svelte';
	import ImportDrawer from './parts/ImportDrawer.svelte';
	import PresetsDrawer from './parts/PresetsDrawer.svelte';
	import RenameModal from './parts/RenameModal.svelte';
	import SchemaEditor, { type EditorTab } from './parts/SchemaEditor.svelte';
	import SchemaRail from './parts/SchemaRail.svelte';
	import { DdlHistory } from './parts/ddl-history.svelte';
	import { addField, addRelation, firstFieldRows } from './parts/schema-fields';
	import { progressive } from '#lib/progressive.svelte.ts';
	import { formatCount } from '#lib/format.ts';
	import { UNCONFIRMED } from '#lib/outage.ts';
	import { OTHER_TENANT, SIGN_IN_AGAIN, otherTenant, signInHere, signInPage } from '#lib/session.ts';

	let { data: loaded, form }: { data: PageData; form: ActionData } = $props();
	// The tenant the page was opened for, which each form that writes sends. A
	// reload while an account of another tenant is signed in brings that
	// tenant's data, so the page keeps what it had.
	// svelte-ignore state_referenced_locally
	const tenant = loaded.tenant;
	// svelte-ignore state_referenced_locally
	let kept = loaded;
	const data = $derived.by(() => {
		if (loaded.tenant === tenant) kept = loaded;
		return kept;
	});
	// The schema plugin says whether this install draws the canvas and saves
	// a custom preset. Without either the list editor is the whole builder and
	// the built-in presets stay.
	const canvasLicensed = $derived(data.canvas?.licensed === true);
	const canSavePresets = $derived(data.canSavePresets === true);

	// The canvas reports every position after a gesture that moves a node,
	// and the layout is saved on the instance for every admin of the tenant.
	// A burst of moves sends the last one, and nothing reloads the page.
	let layoutForm = $state<HTMLFormElement>();
	let layoutJSON = $state('{}');
	let layoutTimer: ReturnType<typeof setTimeout> | undefined;
	function saveLayout(positions: Positions) {
		layoutJSON = JSON.stringify(positions);
		clearTimeout(layoutTimer);
		layoutTimer = setTimeout(() => layoutForm?.requestSubmit(), 400);
	}
	const layoutSubmit: SubmitFunction = () => {
		return async ({ result }) => {
			if (result.type === 'failure') toast.error(String((result.data as { layoutError?: string })?.layoutError ?? 'Could not save the layout. Try again.'));
			else if (signInPage(result)) toast.error(SIGN_IN_AGAIN);
		};
	};

	// Every schema write takes admin or super_admin. An editor reads the
	// definitions and is not handed controls that end in a 403.
	const canWrite = $derived(data.canWrite === true);

	function withIds(s: Schema): Schema {
		return {
			...s,
			fields: s.fields.map((f) => (f.id ? f : { ...f, id: crypto.randomUUID() })),
		};
	}

	/**
	 * The stored definition with each field's id taken from the one on screen
	 * under the same name. The engine stores no client id, and a row with a
	 * fresh id is a new row to the editor, which fades every field out and in
	 * again after each save. A field renamed in the editor already carries its
	 * new name on screen, so the name matches.
	 */
	function keepIds(raw: Schema, from: Schema | null | undefined): Schema {
		const ids = new Map((from?.fields ?? []).map((f) => [f.name, f.id]));
		return withIds({ ...raw, fields: raw.fields.map((f) => (f.id ? f : { ...f, id: ids.get(f.name) })) });
	}

	// svelte-ignore state_referenced_locally
	let schemas = $state<Schema[]>((data.schemas ?? []).map(withIds));
	// svelte-ignore state_referenced_locally
	let loadedSchemas = data.schemas;

	// The list is local state so a save or a delete edits it in place, and
	// the load reruns only after a preset action or a partial save, when the
	// engine holds schemas this page has not seen. That rerun is the one time
	// the server's list replaces the local one.
	$effect(() => {
		if (data.schemas === loadedSchemas) return;
		loadedSchemas = data.schemas;
		const shown = untrack(() => schemas);
		schemas = (data.schemas ?? []).map((s) => keepIds(s, shown.find((x) => x.name === s.name)));
	});

	/**
	 * Row counts arrive after the page paints. The load streams them, so a
	 * tenant with many schemas sees the list at once and the figures a moment
	 * later. A count that could not be read is left out rather than shown as 0.
	 */
	let rowCounts = $state<Record<string, number>>({});
	$effect(() => {
		const pending = data.rowCounts;
		let live = true;
		void Promise.resolve(pending).then((counts) => {
			if (live) rowCounts = counts ?? {};
		});
		return () => {
			live = false;
		};
	});

	// The presets are offered from the empty state and from the toolbar.
	let showPresets = $state(false);
	// Applying and deleting a preset share the one `form` result, so each
	// failure is read by the action that caused it and shown where that
	// action was asked for.
	const presetError = $derived(form && 'action' in form && form.action === 'preset' && form.error ? form : null);
	const presetDeleteError = $derived(form && 'action' in form && form.action === 'deletePreset' && form.error ? String(form.error) : '');
	const presetCreated = $derived(form && 'created' in form && Array.isArray(form.created) ? form.created : null);
	// A plugin that serves no presets route has none to offer. Any other
	// failure still opens the drawer, which says why it is empty.
	const hasPresets = $derived((data.presets?.length ?? 0) > 0 || (data.presetsGate != null && data.presetsGate.state !== 'absent'));

	/**
	 * The schema being edited, and the one the server holds for it.
	 *
	 * Dirty is the difference between the two rather than a flag set on the
	 * first keystroke, so an undo back to what was saved reads as saved. A new
	 * schema has no saved side and is dirty until it is.
	 */
	let selected = $state<Schema | null>(null);
	let saved = $state<(Schema & { version?: string }) | null>(null);
	const isNewSchema = $derived(selected !== null && saved === null);
	const dirty = $derived(selected !== null && (saved === null || canonical(selected) !== canonical(saved)));

	let view = $state<'list' | 'canvas'>('list');
	/** The editor's tab, held here so a switch between the list and the canvas keeps it. */
	let editorTab = $state<EditorTab>('definition');

	/**
	 * Below lg the list sits above the editor, so once a schema is open it
	 * folds to its header and the editor gets the screen. The header keeps a
	 * button that brings the list back, and opening a schema folds it again.
	 */
	let listShown = $state(false);
	const listFolded = $derived(selected !== null && !listShown);
	let saveError = $state('');
	/** The sign-in page, when the last write was refused because the session ended. */
	let signInAt = $state<string | null>(null);
	/** The last save was refused because the content type changed since it was opened. */
	let stale = $state(false);
	/** What earlier presses of Save did to the content type on screen: the fields renamed, and whether one got no answer. */
	let renamedBefore: string[] = [];
	let unansweredBefore = false;
	/**
	 * The control the engine's last save refusal names, beside the definition
	 * it refused. It shows on that control until the definition changes.
	 */
	let refusal = $state<{ problem: Problem; at: string } | null>(null);
	/** The field whose name is being typed, so its references read as naming it until the name is left. */
	let renaming = $state<Renaming | null>(null);

	/**
	 * The undo stack for the schema on screen. Rebuilt whenever another schema
	 * is opened, so an undo never reaches into the one before.
	 */
	let history: SchemaHistory | null = null;
	let historyState = $state({ canUndo: false, canRedo: false });
	let restoring = false;

	function resetHistory(s: Schema | null) {
		history = s ? createSchemaHistory(JSON.parse(JSON.stringify(s)) as Schema) : null;
		historyState = { canUndo: false, canRedo: false };
	}

	$effect(() => {
		if (!selected) return;
		const snap = JSON.parse(JSON.stringify(selected)) as Schema;
		untrack(() => {
			if (restoring || !history) return;
			history.push(snap);
			historyState = { canUndo: history.canUndo(), canRedo: history.canRedo() };
		});
	});

	function undo() {
		const prev = history?.undo();
		if (prev) restore(prev);
	}

	function redo() {
		const next = history?.redo();
		if (next) restore(next);
	}

	function restore(s: Schema) {
		restoring = true;
		selected = s;
		historyState = { canUndo: history?.canUndo() ?? false, canRedo: history?.canRedo() ?? false };
		queueMicrotask(() => (restoring = false));
	}

	/**
	 * Deep-clone a schema. JSON round-trip, not structuredClone: the schema on
	 * screen is a Svelte state proxy and structuredClone throws on one.
	 */
	function cloneSchema(s: Schema): Schema {
		return withIds(JSON.parse(JSON.stringify(s)));
	}

	/** Opens a schema, and a saved copy of it for dirty and for what a save changes. */
	function open(s: Schema | null, asSaved = true) {
		// Another type, or a new one once it is saved, opens on its definition.
		// The same type opened again after a save keeps the tab it was on.
		if (s?.name !== saved?.name) editorTab = 'definition';
		selected = s ? cloneSchema(s) : null;
		saved = s && asSaved ? JSON.parse(JSON.stringify(selected)) : null;
		clearNotice();
		renamedBefore = [];
		unansweredBefore = false;
		refusal = null;
		renaming = null;
		// Below lg the fold hides the list button just pressed, and focus would
		// drop to the page. It moves to the button that shows the list again.
		const fromRail = document.getElementById('schema-rail')?.contains(document.activeElement) ?? false;
		listShown = false;
		resetHistory(selected);
		if (s && fromRail && typeof window.matchMedia === 'function' && !window.matchMedia('(min-width: 64rem)').matches) {
			void tick().then(() => document.querySelector<HTMLElement>('[aria-controls="schema-rail"]')?.focus());
		}
	}

	/** Asks before throwing away edits. True when there is nothing to lose or the answer is yes. */
	async function mayDiscard(): Promise<boolean> {
		if (!dirty || !selected) return true;
		return confirm(
			`Discard the changes to ${selected.display_name || selected.name || 'the new content type'}?`,
			'They have not been saved. Save first to keep them.',
			{ confirmLabel: 'Discard' },
		);
	}

	/*
	 * A type picked from the list draws the field rows that fill the window
	 * in the click and the rest after the first paint, so the click shows
	 * the type without waiting on rows below the window. Once every row is
	 * drawn, a row added later draws at once, so Add field and what follows
	 * the rows never leave the page under the reader's focus. A save, a reload
	 * or a rename opens the type again with every row drawn, so nothing the
	 * reader scrolled to goes away.
	 */
	const userFieldCount = $derived(selected ? selected.fields.filter((f) => !f.system).length : 0);
	const fieldRows = progressive(() => userFieldCount, 8);
	$effect(() => {
		if (fieldRows.count !== Number.POSITIVE_INFINITY && fieldRows.count >= userFieldCount) fieldRows.all();
	});

	/** Counts the types the reader picks, from the list or the diagram, so the editor drops the rows of the one before at once. */
	let typesOpened = $state(0);

	async function selectSchema(s: Schema) {
		// Picking a schema opens its editor where the reader is: beside the rail
		// in the list, beside the diagram on the canvas.
		if (selected && saved?.name === s.name) return;
		if (!(await mayDiscard())) return;
		const wide = typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 64rem)').matches;
		fieldRows.restart(firstFieldRows(window.innerHeight, wide));
		typesOpened += 1;
		open(s);
	}

	/** What would make a save fail, checked as the operator types. */
	const problems = $derived(
		selected ? problemsOf(selected, schemas.filter((s) => s.name !== saved?.name), isNewSchema, renaming) : [],
	);
	const problemItems = $derived(problems.map((p, i) => ({ key: `${i}:${p.target}`, where: p.where, what: p.message, target: p.target })));
	/** The problems the editor marks: the builder's own, and the engine's refusal while it still applies. */
	const editorProblems = $derived(refusal && selected && canonical(selected) === refusal.at ? [...problems, refusal.problem] : problems);
	let showProblems = $state(false);
	let canvasPanelOpen = $state(true);
	let schemaCanvas = $state<SchemaCanvasApi>();

	/**
	 * Takes the reader to the control that fixes a problem. On the canvas the
	 * editor is the panel beside the diagram, which may be folded to its
	 * strip, so it is opened first and the schema's node brought into view.
	 * Every problem sits on the editor's Definition tab, so that tab is shown.
	 */
	async function focusProblem(target: string) {
		if (fieldRows.count < userFieldCount) {
			fieldRows.all();
			await tick();
		}
		if (editorTab !== 'definition') {
			editorTab = 'definition';
			await tick();
		}
		if (view === 'canvas') {
			canvasPanelOpen = true;
			if (saved?.name) schemaCanvas?.reveal(saved.name);
			await tick();
		}
		const found = document.getElementById(target);
		// A radio group takes focus on its chosen radio, the way Tab enters it.
		const el =
			found?.getAttribute('role') === 'radiogroup'
				? (found.querySelector<HTMLElement>('[aria-checked="true"]') ?? found.querySelector<HTMLElement>('[role="radio"]'))
				: found;
		el?.focus();
		el?.scrollIntoView?.({ block: 'center' });
	}

	/** What a save does to columns that already exist, and how many rows they hold. */
	const change = $derived(selected ? changesOf(saved, selected) : changesOf(null, { name: '', display_name: '', fields: [] }));
	// Undefined while the count is on its way or when it could not be read.
	// Either way it is unknown, and an unknown count is never shown as 0.
	const rowsAtRisk = $derived<number | undefined>(saved ? rowCounts[saved.name] : undefined);

	/**
	 * Why a row's localized mark was just cleared, by row id. It stays beside
	 * the row until the field can carry the mark again, so the change the
	 * operator did not ask for is never silent. Held here so a switch between
	 * the list and the canvas keeps it.
	 */
	let localizedCleared = $state<Record<string, string>>({});

	// The writes. Each is a hidden form the toolbar submits, so a save goes
	// through the server the way every other write in the admin does, and the
	// engine's refusals come back as sentences rather than response bodies.
	let saveForm = $state<HTMLFormElement>();
	let previewForm = $state<HTMLFormElement>();
	let deleteForm = $state<HTMLFormElement>();
	let saving = $state(false);
	let previewing = $state(false);
	let previewIntent = $state<'look' | 'save'>('look');

	const schemaJSON = $derived(selected ? JSON.stringify(wireSchema(selected)) : '');
	const renamesJSON = $derived(JSON.stringify(change.renames));

	/**
	 * The one way into a save. A save that renames, retypes or drops a column
	 * on a table that exists shows the DDL and the row count first. Any other
	 * save goes straight through.
	 */
	function requestSave() {
		if (!selected || !canWrite || saving) return;
		// A name still being typed is committed first, which moves the slugs
		// and indexes that name its field onto the new name.
		if (renaming && document.activeElement instanceof HTMLElement) document.activeElement.blur();
		if (problems.length > 0) {
			showProblems = true;
			focusProblem(problems[0].target);
			return;
		}
		if (!isNewSchema && isRisky(change)) {
			previewIntent = 'save';
			previewForm?.requestSubmit();
			return;
		}
		saveForm?.requestSubmit();
	}

	function requestPreview() {
		if (!selected?.name) return;
		previewIntent = 'look';
		previewForm?.requestSubmit();
	}

	/** Takes the last write's notice away, with the sign-in link and the Reload button it may hold. */
	function clearNotice() {
		saveError = '';
		signInAt = null;
		stale = false;
	}

	/** What is stored of the edit when a save stops before it writes, the presses before it included. */
	function storedSoFar(): string {
		const said = [
			renamedBefore.length ? `These fields were renamed: ${renamedBefore.join(', ')}.` : '',
			unansweredBefore ? 'An earlier save may have gone through.' : '',
		];
		return said.filter(Boolean).join(' ') || 'Nothing was saved.';
	}

	/**
	 * Says why a save stopped at the account that is signed in now, or returns
	 * false for any other answer. The page stays, and every edit with it.
	 */
	function accountStopped(result: ActionResult): boolean {
		// The engine can end the session between two writes of one save, and the
		// action then answers with a failure.
		const signIn = signInPage(result) ?? (result.type === 'failure' && result.status === 401 ? signInHere() : null);
		if (signIn) {
			saveError = `Your session ended. ${storedSoFar()} Sign in again in another tab, then save again here.`;
			signInAt = signIn;
			return true;
		}
		if (result.type === 'failure' && result.data?.error === OTHER_TENANT) {
			saveError = otherTenant(storedSoFar());
			return true;
		}
		if (result.type === 'error' && (result.status ?? result.error?.status) === 403) {
			saveError = `${result.error.message} ${storedSoFar()}`;
			return true;
		}
		return false;
	}

	/**
	 * Takes the renames the engine ran before a save failed into the saved
	 * side, or the next save would ask it to rename a column that has moved.
	 * The version it stored is the one the next save names.
	 */
	function keepRenames(failed: { renamed?: { from: string; to: string }[]; version?: string } | undefined) {
		if (!saved || !failed?.renamed?.length) return;
		for (const r of failed.renamed) {
			const f = saved.fields.find((x) => x.name === r.from);
			if (f) f.name = r.to;
			renamedBefore.push(`${r.from} to ${r.to}`);
		}
		if (failed.version) saved.version = failed.version;
	}

	const submitSave: SubmitFunction = () => {
		saving = true;
		clearNotice();
		refusal = null;
		return async ({ result }) => {
			saving = false;
			// The confirmation belongs to the save that asked for it, whatever the
			// answer. Left open it would read as a second, unrelated preview.
			closeDDLPreview();
			if (result.type === 'failure') keepRenames(result.data);
			if (mayHaveLanded(result)) unansweredBefore = true;
			if (accountStopped(result)) return;
			if (result.type === 'success' && result.data && 'saved' in result.data) {
				const stored = keepIds(result.data.saved as Schema, selected);
				const idx = schemas.findIndex((s) => s.name === stored.name);
				if (idx >= 0) schemas[idx] = stored;
				else schemas = [...schemas, stored];
				open(stored);
				toast.success(`Saved ${stored.display_name || stored.name}`);
				// A save that removes a field queues its drop, and the header counts the queue.
				void invalidate(MIGRATIONS_DEPENDENCY);
			} else if (result.type === 'failure') {
				const d = (result.data ?? {}) as { error?: string; stale?: boolean } & Refused;
				saveError = d.error ?? 'Could not save the content type. Try again.';
				stale = d.stale === true;
				// A refusal that names a field or an index lands on the control
				// that sets it, and the reader is taken there.
				const refused = selected && d.error ? refusalProblem(selected, d.error, d) : null;
				if (selected && refused) {
					refusal = { problem: refused, at: canonical(selected) };
					await tick();
					await focusProblem(refused.target);
				}
			} else if (result.type === 'error') {
				saveError = UNCONFIRMED;
			}
		};
	};

	/**
	 * Opens the content type again as the engine holds it now, after a save
	 * was refused because someone changed it since it was opened. The edits on
	 * screen are dropped, which is what the operator asked for.
	 */
	let reloading = $state(false);
	async function reloadSchema() {
		const name = saved?.name;
		if (!name || reloading) return;
		reloading = true;
		let served = false;
		try {
			served = await reloadIfServed();
		} finally {
			reloading = false;
		}
		if (loaded.tenant !== tenant) {
			saveError = OTHER_TENANT;
			return;
		}
		const fresh = !served || data.loadGate ? undefined : (data.schemas ?? []).find((s) => s.name === name);
		if (fresh) {
			open(fresh);
			return;
		}
		saveError = !served || data.loadGate ? 'Could not reload the schema. Try again.' : `The content type ${name} no longer exists.`;
	}

	// The preview result, for the read-only dialog and for the save that asked.
	let ddlPreview = $state<DryRunStatement[] | null>(null);
	let ddlPreviewError = $state('');
	let riskOpen = $state(false);

	const submitPreview: SubmitFunction = () => {
		previewing = true;
		if (previewIntent === 'save') clearNotice();
		return async ({ result }) => {
			previewing = false;
			// A save that asks first ends here, before its question.
			if (previewIntent === 'save' && accountStopped(result)) return;
			// An answer to a preview shows that somebody is signed in again.
			if (result.type === 'success' && signInAt) clearNotice();
			if (result.type === 'success' && result.data && 'statements' in result.data) {
				ddlPreview = result.data.statements as DryRunStatement[];
				ddlPreviewError = '';
			} else {
				ddlPreview = [];
				ddlPreviewError =
					result.type === 'failure' && result.data && 'error' in result.data
						? String(result.data.error)
						: signInPage(result)
							? SIGN_IN_AGAIN
							: 'Could not preview the DDL. Try again.';
			}
			if (previewIntent === 'save') riskOpen = true;
		};
	};

	function closeDDLPreview() {
		ddlPreview = null;
		ddlPreviewError = '';
		riskOpen = false;
	}

	/** Permanently deletes the schema definition and drops its table with every row. */
	async function deleteSchema() {
		if (!saved?.name) return;
		const name = saved.name;
		const rows = rowCounts[name];
		const ok = await confirm(
			`Delete content type ${name}?`,
			rows === undefined
				? 'This deletes the definition, its table and every row in it. Could not count the rows. This cannot be undone.'
				: rows > 0
					? `This deletes the definition, its table and all ${rows} ${rows === 1 ? 'row' : 'rows'} in it. This cannot be undone.`
					: 'This deletes the definition and its table. This cannot be undone.',
			{ confirmLabel: 'Delete' },
		);
		if (ok) deleteForm?.requestSubmit();
	}

	const submitDelete: SubmitFunction = () => {
		clearNotice();
		return async ({ result }) => {
			if (result.type === 'success' && result.data && 'deleted' in result.data) {
				const name = String(result.data.deleted);
				schemas = schemas.filter((s) => s.name !== name);
				open(null);
				toast.success(`Deleted ${name}`);
				// The last definition's delete clears its table's queued rows from the log.
				void invalidate(MIGRATIONS_DEPENDENCY);
			} else if (result.type === 'failure') {
				saveError = String((result.data as { error?: string })?.error ?? 'Could not delete the content type. Try again.');
			} else {
				signInAt = signInPage(result);
				if (signInAt) saveError = SIGN_IN_AGAIN;
			}
		};
	};

	// Renaming moves the table, so it has its own dialog and form. The page
	// takes the stored schema back and opens it under its new name.
	let renameModal = $state<ReturnType<typeof RenameModal>>();

	function renamed(from: string, raw: Schema) {
		const stored = keepIds(raw, selected);
		schemas = schemas.map((s) => (s.name === from ? stored : s));
		open(stored);
	}

	function blankSchema(): Schema {
		return {
			name: '', display_name: '', fields: [],
			with_created_at: false, with_updated_at: false,
			with_soft_delete: false, with_localization: false,
		};
	}

	function newSchema() {
		void (async () => {
			if (!(await mayDiscard())) return;
			open(blankSchema(), false);
			view = 'list';
		})();
	}

	// The dashboard's New content type links here with ?new=1, so the
	// editor opens on a blank type rather than on the list. The flag leaves
	// the address once the router can take it, or a reload would open a
	// blank editor again.
	// svelte-ignore state_referenced_locally
	if (page.url.searchParams.has('new') && data.canWrite) open(blankSchema(), false);
	onMount(() => {
		if (!page.url.searchParams.has('new')) return;
		const rest = new URL(page.url.href);
		rest.searchParams.delete('new');
		replaceState(`${rest.pathname}${rest.search}`, {});
	});

	const isSuperAdmin = $derived(data.isSuperAdmin === true);
	const ddl = new DdlHistory({
		table: () => saved?.name,
		isSuperAdmin: () => isSuperAdmin,
		rowCounts: () => rowCounts,
	});

	// An export saves without leaving the page, so no unsaved-changes prompt
	// runs, and a failure is drawn here rather than in the download list.
	let exportFailed = $state('');
	async function exportAs(href: string) {
		exportFailed = '';
		exportFailed = (await saveDownload(href, 'Could not export the content types. Try again.')) ?? '';
	}

	// Import has its own drawer and its own two-step form. The menu opens it.
	let importDrawer = $state<ReturnType<typeof ImportDrawer>>();

	const transferItems = $derived([
		{ label: 'Export as YAML', icon: Download, onclick: () => exportAs('/admin/schema/export') },
		{ label: 'Export as JSON', icon: Download, onclick: () => exportAs('/admin/schema/export?format=json') },
		// Import creates schemas, so it is not offered beside a list that could not be read.
		...(isSuperAdmin && !data.loadGate ? [{ label: 'Import', icon: Upload, onclick: () => importDrawer?.show() }] : []),
	]);

	/** Whether focus is in a control that owns its own undo. */
	function editingText(): boolean {
		const el = document.activeElement as HTMLElement | null;
		if (!el) return false;
		return el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA';
	}

	function onKey(e: KeyboardEvent) {
		if (!(e.ctrlKey || e.metaKey) || !selected) return;
		const key = e.key.toLowerCase();
		if (key === 's') {
			e.preventDefault();
			requestSave();
		} else if (!editingText() && key === 'z') {
			e.preventDefault();
			if (e.shiftKey) redo();
			else undo();
		} else if (!editingText() && key === 'y') {
			e.preventDefault();
			redo();
		}
	}

	// Leaving the page asks first while there are edits, the same question a
	// switch to another content type asks.
	guardUnsaved({ dirty: () => dirty, ask: mayDiscard });
</script>

<svelte:window onkeydown={onKey} />

<!-- The editor for one schema, beside the rail in the list and beside the
     diagram on the canvas, so both edit the same way. -->
{#snippet editorBody()}
	{#if selected}
		<SchemaEditor
			bind:schema={selected}
			bind:localizedCleared
			{saved}
			{schemas}
			{canWrite}
			{isNewSchema}
			{dirty}
			{saveError}
			{signInAt}
			onreload={stale ? reloadSchema : undefined}
			{reloading}
			problems={editorProblems}
			{isSuperAdmin}
			{ddl}
			bind:tab={editorTab}
			bind:renaming
			onrename={() => renameModal?.show()}
			drawnRows={fieldRows.count}
			rowsKey={typesOpened}
		/>
	{/if}
{/snippet}

<!-- The toolbar is the header, as it is in the flow editor: the shell's title
     row is not drawn, so the list and the fields start one row below the
     frame. The h1 stays, for assistive technology. -->
<PageShell title="Schema builder" fill titleHidden>
	<div class="flex min-h-0 flex-1 flex-col overflow-hidden">
		{#if selected}
			<form method="POST" action="?/save" use:enhance={submitSave} bind:this={saveForm} class="hidden">
				<input type="hidden" name="tenant" value={tenant} />
				<input type="hidden" name="schema" value={schemaJSON} />
				<input type="hidden" name="original" value={saved?.name ?? ''} />
				<input type="hidden" name="version" value={saved?.version ?? ''} />
				<input type="hidden" name="renames" value={renamesJSON} />
			</form>
			<form method="POST" action="?/preview" use:enhance={submitPreview} bind:this={previewForm} class="hidden">
				<input type="hidden" name="schema" value={schemaJSON} />
				<input type="hidden" name="intent" value={previewIntent} />
				<input type="hidden" name="renames" value={renamesJSON} />
			</form>
			<form method="POST" action="?/delete" use:enhance={submitDelete} bind:this={deleteForm} class="hidden">
				<input type="hidden" name="tenant" value={tenant} />
				<input type="hidden" name="name" value={saved?.name ?? ''} />
			</form>
			{#if isSuperAdmin}
				<form method="POST" action="?/history" use:enhance={ddl.submit} bind:this={ddl.form} class="hidden">
					<input type="hidden" name="name" value={saved?.name ?? ''} />
				</form>
				<form method="POST" action="?/applyPending" use:enhance={ddl.submitApply} bind:this={ddl.applyForm} class="hidden">
					<input type="hidden" name="tenant" value={tenant} />
					<input type="hidden" name="name" value={saved?.name ?? ''} />
				</form>
			{/if}
		{/if}

		<div class="shrink-0 border-b border-line px-3 py-2">
			<Toolbar label="Schema builder">
				<!-- The list editor is the whole builder. The switch is drawn only
				     when the build carries a diagram to switch to. -->
				{#if hasSchemaCanvas}
					<SegmentedControl
						label="View"
						labelHidden
						bind:value={view}
						options={[
							{ value: 'list', label: 'List', icon: List },
							{ value: 'canvas', label: 'Canvas', icon: Network },
						]}
					/>
				{/if}
				{#if canWrite}
					<!-- The one place a schema is started from. A list that could
					     not be read offers no create beside it. -->
					{#if !data.loadGate}
						<Button variant="secondary" size="sm" onclick={newSchema}>
							<Plus size={ICON.sm} /> New content type
						</Button>
					{/if}
					{#if hasPresets && !data.loadGate}
						<Button variant="ghost" size="sm" onclick={() => (showPresets = true)}>
							<LayoutTemplate size={ICON.sm} /> Presets
						</Button>
					{/if}
					<!-- Moving content types between instances. Export is a read an admin
					     may make. Import runs DDL, so the engine holds it to super_admin. -->
					<Dropdown items={transferItems}>
						{#snippet trigger({ open, toggle })}
							<Button variant="ghost" size="sm" aria-label="Import and export" aria-haspopup="menu" aria-expanded={open} onclick={toggle}>
								<Ellipsis size={ICON.sm} />
							</Button>
						{/snippet}
					</Dropdown>
				{/if}
				{#if selected}
					<span class="flex min-w-0 items-baseline gap-2" data-testid="schema-status">
						<span class="truncate text-sm font-medium text-fg">
							{selected.display_name || selected.name || 'New content type'}
						</span>
						{#if selected.name}
							<code class="truncate font-mono text-xs text-faint">{tableName(selected.name)}</code>
						{/if}
						{#if dirty}
							<Badge tone="warn" dot>{isNewSchema ? 'Not saved yet' : 'Unsaved changes'}</Badge>
						{:else}
							<Badge tone="success" dot>Saved</Badge>
						{/if}
					</span>
					<ProblemsMenu
						id="schema-problems"
						title="Fix these before saving"
						problems={problemItems}
						bind:open={showProblems}
						onjump={(p) => {
							const target = problemItems.find((x) => x.key === p.key)?.target;
							if (target) void focusProblem(target);
						}}
					/>
				{/if}
				{#snippet actions()}
					{#if selected && canWrite}
						<ButtonGroup>
							<Button variant="ghost" size="sm" disabled={!historyState.canUndo} onclick={undo} aria-label="Undo" hint="Undo (Ctrl+Z)">
								<Undo2 size={ICON.sm} />
							</Button>
							<Button variant="ghost" size="sm" disabled={!historyState.canRedo} onclick={redo} aria-label="Redo" hint="Redo (Ctrl+Shift+Z)">
								<Redo2 size={ICON.sm} />
							</Button>
						</ButtonGroup>
						<Button
							variant="secondary"
							size="sm"
							onclick={requestPreview}
							loading={previewing && previewIntent === 'look'}
							disabled={!selected.name}
							hint="The DDL a save would run"
						>
							<Eye size={ICON.sm} /> Preview DDL
						</Button>
						{#if saved}
							<Button variant="ghost" size="sm" class="text-danger" onclick={deleteSchema} aria-label="Delete content type {saved.name}" hint="Delete the content type and its table">
								<Trash2 size={ICON.sm} />
							</Button>
						{/if}
						<Button
							variant="primary"
							size="sm"
							onclick={requestSave}
							disabled={!dirty || problems.length > 0}
							loading={saving || (previewing && previewIntent === 'save')}
							hint={!dirty ? 'No unsaved changes' : problems.length > 0 ? 'Fix the problems first' : 'Save (Ctrl+S)'}
						>
							<Save size={ICON.sm} /> Save
						</Button>
					{/if}
				{/snippet}
			</Toolbar>
		</div>

		{#if data.loadGate}
			<div class="shrink-0 px-3 pt-3">
				<GateNotice
					level={2}
					gate={data.loadGate}
					title="Content types"
					absent="Content types are not included in this build."
				/>
			</div>
		{/if}
		{#if !canWrite && !data.loadGate}
			<div class="shrink-0 px-3 pt-3">
				<Alert tone="brand">Only an admin or a super admin can change content types.</Alert>
			</div>
		{/if}
		{#if exportFailed}
			<div class="shrink-0 px-3 pt-3">
				<Alert tone="danger" dismissible ondismiss={() => (exportFailed = '')}>{exportFailed}</Alert>
			</div>
		{/if}
		{#if presetCreated}
			<div class="shrink-0 px-3 pt-3">
				<Alert tone="success" title="Preset created" autoDismiss>
					{#snippet children()}
						{presetCreated.length === 1 ? 'Created one content type' : `Created ${formatCount(presetCreated.length)} content types`}: {presetCreated.join(', ')}. {presetCreated.length === 1 ? 'Select it' : 'Select one'} to see its fields.
					{/snippet}
				</Alert>
			</div>
		{/if}

		<!-- One column below lg: the list on top and the editor under it, each
		     scrolling on its own. The list keeps the whole height until a schema is
		     picked or the canvas is shown. An open schema folds it to its header,
		     and the canvas alone takes three fifths of it. Side by side, a 400px screen would give the editor 112px, and the
		     shell's own 224px sidebar arrives at md: and takes the room out of the
		     editor, so the pair docks only from lg:, where there is room for both. -->
		<div class="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
			<ResizableAside
				storageKey="lyeve-schema-list"
				label="Content types"
				side="start"
				width={288}
				min={200}
				max={480}
				breakpoint="lg"
				collapsible
				class={listFolded ? 'shrink-0' : selected || view === 'canvas' ? 'max-h-2/5 shrink-0' : 'flex-1'}
				testId="schema-list"
			>
				{#snippet meta()}
					<span class="flex items-center gap-2">
						<!-- A count the engine did not answer is not a zero. -->
						{#if !data.loadGate}
							<span class="text-xs tabular-nums text-faint">{schemas.length}</span>
						{/if}
						{#if selected}
							<Button
								variant="ghost"
								size="sm"
								class="lg:hidden"
								aria-expanded={!listFolded}
								aria-controls="schema-rail"
								onclick={() => (listShown = !listShown)}
							>
								{listFolded ? 'Show the list' : 'Hide the list'}
							</Button>
						{/if}
					</span>
				{/snippet}

				<!-- Folds below lg only, where the list stacks above the editor. It
				     takes its height at once, because rows that travel there move
				     the editor below on every frame, and the rows enter with
				     transform and opacity. A hidden list leaves the tab order with
				     it. The item may shrink, so a long name stays inside the list,
				     where it truncates. -->
				<div id="schema-rail" class={listFolded ? 'max-lg:hidden' : ''}>
					<div class="min-w-0 transition-[translate,opacity] duration-base ease-enter starting:-translate-y-1 starting:opacity-0">
						<SchemaRail {schemas} {rowCounts} current={saved?.name} onselect={selectSchema} />
					</div>
				</div>
			</ResizableAside>

			{#if view === 'canvas' && SchemaCanvas && data.canvasGate}
				<div class="flex min-h-0 min-w-0 flex-1 items-center justify-center p-6" data-testid="schema-canvas-unread">
					<GateNotice level={2} gate={data.canvasGate} title="Schema canvas" absent="The schema canvas is not included in this build. You can do everything in the list editor." />
				</div>
			{:else if view === 'canvas' && SchemaCanvas && !canvasLicensed}
				<div class="flex min-h-0 min-w-0 flex-1 items-center justify-center p-6" data-testid="schema-canvas-locked">
					<NotEnabled
						level={2}
						title="Schema canvas"
						description="See every content type and its relations as a diagram you edit in place, with a layout your team shares. Your license does not include it. You can do everything else in the list editor."
					/>
				</div>
			{:else if view === 'canvas' && SchemaCanvas}
				<!-- The diagram and, once a node is picked, its editor beside it: the
				     same editor the list view shows, so a schema is edited the same way
				     from either. Below lg: the panel stacks under the diagram. -->
				<div class="flex min-h-0 min-w-0 flex-1 flex-col lg:flex-row">
					<div class="relative min-h-0 min-w-0 flex-1">
						<SchemaCanvas
							bind:this={schemaCanvas}
							{schemas}
							{selected}
							onselect={selectSchema}
							{rowCounts}
							savedPositions={data.canvas?.positions}
							onpositions={canWrite ? saveLayout : undefined}
							onaddfield={canWrite
								? async (name: string) => {
										const s = schemas.find((x) => x.name === name);
										if (!s) return;
										await selectSchema(s);
										if (saved?.name === name && selected) {
											fieldRows.all();
											addField(selected);
											editorTab = 'definition';
										}
									}
								: undefined}
							onrelate={canWrite
								? async (from: string, to: string | null) => {
										const s = schemas.find((x) => x.name === from);
										if (!s) return;
										await selectSchema(s);
										if (saved?.name === from && selected) {
											fieldRows.all();
											addRelation(selected, to ?? undefined);
											editorTab = 'definition';
										}
									}
								: undefined}
						/>
					</div>
					{#if selected}
						<ResizableAside
							storageKey="lyeve-schema-canvas-panel"
							bind:open={canvasPanelOpen}
							label="Content type"
							side="end"
							width={600}
							min={420}
							max={880}
							breakpoint="lg"
							collapsible
							class="max-h-1/2 shrink-0 lg:max-h-none"
							testId="schema-canvas-panel"
						>
							{#snippet meta()}
								<span class="truncate font-mono text-xs text-faint">{selected?.name || 'new'}</span>
							{/snippet}
							<div class="flex min-h-0 flex-col">
								{@render editorBody()}
							</div>
						</ResizableAside>
					{/if}
				</div>
			{:else}
				<!-- On a phone the list stacks above this region, so with nothing
				     open it gives the list the whole height and draws no empty card
				     under it. Opening a content type folds the list instead. -->
				<div
					class="flex min-h-0 min-w-0 flex-1 flex-col {!selected && schemas.length > 0 ? 'max-lg:hidden' : ''}"
					data-testid="schema-editor"
				>
					{#if selected}
						{@render editorBody()}
					{:else if schemas.length === 0 && !data.loadGate}
						<!-- The offer the flow editor makes from its empty canvas: a way in
						     that is not a blank form. A preset is a set of content types
						     the engine ships. New schema in the toolbar stays the other door. -->
						<div class="flex h-full items-center justify-center">
							<EmptyState
								title="No content types yet"
								description={canWrite
									? hasPresets
										? 'Start one with New content type in the toolbar, or create a ready-made set from a preset.'
										: 'Start one with New content type in the toolbar.'
									: 'Ask an admin to create one.'}
							>
								{#snippet iconSnippet()}
									<Table2 size={ICON.lg} />
								{/snippet}
								{#snippet action()}
									{#if hasPresets && canWrite}
										<Button variant="secondary" onclick={() => (showPresets = true)}>
											<LayoutTemplate size={ICON.sm} />
											Use a preset
										</Button>
									{/if}
								{/snippet}
							</EmptyState>
						</div>
					{:else if schemas.length > 0}
						<div class="flex h-full items-center justify-center">
							<EmptyState
								title="No content type selected"
								description={canWrite ? 'Choose one from the list, or start one with New content type in the toolbar.' : 'Choose one from the list.'}
							>
								{#snippet iconSnippet()}
									<Table2 size={ICON.lg} />
								{/snippet}
							</EmptyState>
						</div>
					{/if}
				</div>
			{/if}
		</div>
	</div>
</PageShell>

<form method="POST" action="?/saveLayout" use:enhance={layoutSubmit} bind:this={layoutForm} class="hidden">
	<input type="hidden" name="tenant" value={tenant} />
	<input type="hidden" name="positions" value={layoutJSON} />
</form>

<PresetsDrawer
	{tenant}
	bind:open={showPresets}
	presets={data.presets}
	presetsGate={data.presetsGate}
	canWrite={data.canWrite}
	{canSavePresets}
	applyFailure={presetError}
	deleteFailure={presetDeleteError}
/>

<ImportDrawer bind:this={importDrawer} {tenant} />

<DdlPreview
	statements={ddlPreview}
	error={ddlPreviewError}
	risk={riskOpen}
	{change}
	{rowsAtRisk}
	table={saved?.name}
	{saving}
	onclose={closeDDLPreview}
	onsave={() => saveForm?.requestSubmit()}
/>

<RenameModal bind:this={renameModal} {tenant} name={saved?.name} onrenamed={renamed} />
