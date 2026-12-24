<script lang="ts">
	import {
		Alert,
		Badge,
		Button,
		Checkbox,
		Drawer,
		EmptyState,
		Input,
		ListToolbar,
		PageShell,
		Pagination,
		SearchInput,
		SegmentedControl,
		motion,
		toast,
	} from '@lyeve-labs/ui-kit';
	import { csrfHeaders } from '#lib/api/csrf.ts';
	import { SIGN_IN_AGAIN } from '#lib/session.ts';
	import { renewingOnce } from '#lib/renew.ts';
	import { DEFAULT_UPLOAD_LIMIT_BYTES, UPLOAD_ACCEPT, refusedUploadLimit, type MediaItem } from '#lib/api/media.ts';
	import { formatBytes } from '#lib/format.ts';
	import { pageHref, pageNumber } from '#lib/api/list.ts';
	import type { PageData, ActionData } from './$types';
	import { enhance } from '#lib/enhance.ts';
	import { goto } from '$app/navigation';
	import { onMount, tick } from 'svelte';
	import Image from '@lucide/svelte/icons/image';
	import Link from '@lucide/svelte/icons/link';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import LayoutGrid from '@lucide/svelte/icons/layout-grid';
	import List from '@lucide/svelte/icons/list';
	import Upload from '@lucide/svelte/icons/upload';
	import MediaGrid from '#lib/components/media/MediaGrid.svelte';
	import MediaTable from '#lib/components/media/MediaTable.svelte';
	import MediaPreviewDrawer from '#lib/components/media/MediaPreviewDrawer.svelte';
	import {
		readMediaView,
		writeMediaView,
		type MediaView,
	} from '#lib/components/media/view-preference.ts';
	import { ICON } from '#lib/icon.ts';
	import { formRefusal } from '#lib/api/refusal.ts';
	import FormErrors from '#lib/components/FormErrors.svelte';
	import GateNotice from '#lib/components/GateNotice.svelte';
	import { formatCount, plural } from '#lib/format.ts';
	import { tracked } from '#lib/forms.svelte.ts';
	import { liveFilter } from '#lib/live-filter.svelte.ts';
	import { unsavedEdits } from '#lib/unsaved.svelte.ts';

	const drawerEdits = unsavedEdits();

	let { data, form }: { data: PageData; form: ActionData } = $props();

	// The drawer's forms share one `form` result with the page's. Each failure
	// names the file it was asked for, and only that file's drawer shows it.
	// A refused transform carries a refusal as well as its sentence.
	const transformFailure = $derived.by(() => {
		const f = form as Record<string, unknown> | null;
		if (!f || !('transformError' in f) || f.transformId !== selected?.id) return null;
		return { error: String(f.transformError ?? ''), refused: formRefusal({ refused: f.transformRefused }) };
	});

	/*
	 * Derived from the load, not a local copy of it. A copy seeded once never
	 * reads the load again, and paging re-runs the load, so the grid would keep
	 * showing page one. A delete goes back through the action result, which is
	 * also what keeps the count under the pager honest.
	 */
	const items = $derived<MediaItem[]>(data.items.ok ? data.items.value : []);
	const total = $derived(data.total ?? items.length);
	/** One picked or dropped file and where its upload stands. */
	type QueuedFile = {
		key: number;
		file: File;
		state: 'waiting' | 'uploading' | 'done' | 'failed';
		reason: string;
		/** A failure the engine did not confirm, after which the file may be stored. */
		unconfirmed: boolean;
	};
	const UPLOAD_STATE = {
		waiting: { label: 'Waiting', tone: 'neutral' },
		uploading: { label: 'Uploading', tone: 'brand' },
		done: { label: 'Uploaded', tone: 'success' },
		failed: { label: 'Failed', tone: 'danger' },
	} as const;
	let uploads = $state<QueuedFile[]>([]);
	let uploadKey = 0;
	const uploading = $derived(uploads.some((u) => u.state === 'waiting' || u.state === 'uploading'));
	// Each file's outcome is read out as it lands. Always mounted, so a
	// message written into it is read.
	let uploadNote = $state('');
	// Import from URL: a file on another site copied into the library through
	// the engine, which refuses private addresses and checks it as an upload.
	let importOpen = $state(false);
	let importUrl = $state('');
	let importPublic = $state(false);
	const importSubmit = tracked(() => async ({ result, update }) => {
		await update({ reset: false });
		if (result.type === 'success') {
			importOpen = false;
			importUrl = '';
			importPublic = false;
			toast.success('File imported.');
		}
	});
	const importError = $derived(form && 'importError' in form ? String(form.importError ?? '') : '');
	let picker = $state<HTMLInputElement | undefined>(undefined);
	// Re-read when a navigation changes the URL, so the back button puts the
	// box where the list is.
	const live = liveFilter(() => data.q ?? '');

	const VIEWS = [
		{ value: 'grid', label: 'Grid', icon: LayoutGrid },
		{ value: 'list', label: 'List', icon: List },
	] satisfies { value: MediaView; label: string; icon: typeof List }[];

	// The server renders the grid, and the viewer's own choice is applied once
	// the page is in a browser that can remember one.
	let view = $state<MediaView>('grid');
	onMount(() => {
		view = readMediaView();
	});

	// The drawer follows an id, and the item is read from the loaded list, so
	// a save or a publish that reloads the list shows what the engine now holds
	// and a delete or reload that drops the row shuts the drawer.
	let selectedId = $state<string | null>(null);
	const selected = $derived(selectedId ? (items.find((it) => it.id === selectedId) ?? null) : null);

	// The drawer's opener was the deleted file's tile, so focus would fall to
	// the page body. It goes to the library's own control.
	async function deleted() {
		selectedId = null;
		await tick();
		document.querySelector<HTMLElement>('[data-media-upload]')?.focus();
	}

	/**
	 * Sends one file and returns why it was not stored, or null once it was.
	 *
	 * The upload goes from the browser to the engine's own route rather than
	 * through a form action. A file can be larger than the body limit the
	 * admin server accepts, and the engine applies the limit that is meant
	 * for uploads. The request reports no bytes sent, so a file shows that it
	 * is uploading and not how far along it is.
	 *
	 * Only a refusal the engine sent says the file was not stored. After a 5xx
	 * or a dropped connection the file may be in the library, so that failure
	 * is unconfirmed and offers no Retry, which could store it twice.
	 */
	async function uploadOne(file: File): Promise<{ reason: string; unconfirmed: boolean } | null> {
		const unconfirmed = { reason: `Could not confirm that ${file.name} uploaded. Check the library before you try again.`, unconfirmed: true };
		const refused = (reason: string) => ({ reason, unconfirmed: false });
		const body = new FormData();
		body.append('file', file);
		try {
			const res = await renewingOnce(() => fetch('/api/admin/media', { method: 'POST', headers: csrfHeaders(), body }));
			if (res.ok) return null;
			// A 401 after a renewal is a session that ended.
			if (res.status === 401) return refused(SIGN_IN_AGAIN);
			const j = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
			// Only the engine's refusals carry a code, and their sentence is
			// written for the operator. A file over a size limit gets a sentence of its own, with the
			// limit when the refusal states it. The plugin's refusal carries
			// no code, so its raw text would otherwise reach the page.
			const limit = refusedUploadLimit(res.status, j.error ?? '');
			if (res.status >= 500) return unconfirmed;
			if (res.status === 413 || limit !== null) {
				const ceiling = limit !== null ? `the ${formatBytes(limit)} limit` : 'the upload limit';
				return refused(`${file.name} is larger than ${ceiling} and was not uploaded.`);
			}
			return refused(j.code && j.error ? j.error : `${file.name} was refused and was not uploaded.`);
		} catch {
			return unconfirmed;
		}
	}

	/** Adds the files to the list, which drops the ones already uploaded, and starts sending. */
	function queue(files: FileList | null) {
		if (!files || files.length === 0) return;
		const added = Array.from(files, (file): QueuedFile => ({ key: uploadKey++, file, state: 'waiting', reason: '', unconfirmed: false }));
		uploads = [...uploads.filter((u) => u.state !== 'done'), ...added];
		void sendQueued();
	}

	// Files dragged over the library drop onto it, the grid and the empty
	// state alike. The header's Upload files is the keyboard path. A drag
	// fires enter and leave for each child it crosses, so the depth counts
	// them and the outline goes only when the drag leaves the library.
	let dragDepth = $state(0);
	const carriesFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;
	function dragEnter(e: DragEvent) {
		if (!carriesFiles(e)) return;
		e.preventDefault();
		dragDepth += 1;
	}
	function dragOver(e: DragEvent) {
		if (carriesFiles(e)) e.preventDefault();
	}
	function dragLeave() {
		dragDepth = Math.max(0, dragDepth - 1);
	}
	function drop(e: DragEvent) {
		e.preventDefault();
		dragDepth = 0;
		queue(e.dataTransfer?.files ?? null);
	}

	function handlePick(e: Event) {
		const input = e.target as HTMLInputElement;
		queue(input.files);
		// Clearing the value is what lets the same file be picked twice in a row.
		input.value = '';
	}

	// The Retry pressed leaves with the failure, so focus goes to the
	// library's own upload control.
	async function retry(upload: QueuedFile) {
		Object.assign(upload, { state: 'waiting', reason: '', unconfirmed: false });
		void sendQueued();
		await tick();
		document.querySelector<HTMLElement>('[data-media-upload]')?.focus();
	}

	let sending = false;

	/**
	 * Sends the waiting files one at a time, so the library lists them in the
	 * order they were picked. A failed file is marked and the next one goes.
	 * A session that ended fails the rest with it, since each would be
	 * refused the same way.
	 */
	async function sendQueued() {
		if (sending) return;
		sending = true;
		let stored = 0;
		for (let u = uploads.find((x) => x.state === 'waiting'); u; u = uploads.find((x) => x.state === 'waiting')) {
			u.state = 'uploading';
			const failure = await uploadOne(u.file);
			if (failure === null) {
				u.state = 'done';
				stored += 1;
				uploadNote = `${u.file.name} uploaded.`;
				continue;
			}
			Object.assign(u, { state: 'failed', ...failure });
			uploadNote = `${u.file.name} failed. ${failure.reason}`;
			if (failure.reason === SIGN_IN_AGAIN) {
				for (const rest of uploads) {
					if (rest.state === 'waiting') Object.assign(rest, { state: 'failed', ...failure });
				}
			}
		}
		sending = false;

		// The engine lists newest first, so the upload is the first tile of the
		// first unfiltered page. Going there rather than reloading in place is
		// what makes it visible from page three or from inside a search. Focus
		// stays on the control that sent the files. Each file's row and its
		// read-out already said how it went, so no toast says it again.
		if (stored > 0) await goto('/admin/media', { refreshAll: true, reset: false });
	}
</script>

<PageShell
	title="Media library"
	description={data.items.ok ? `${formatCount(total)} ${plural(total, 'file')}` : undefined}
	width="wide"
>
	{#snippet actions()}
		<!-- A library that could not be read offers nothing to add to it. -->
		{#if data.items.ok}
			<!-- The library's one upload control is a button in the title row, so
			     the picker stays hidden and the Button opens it. A Button inside a
			     <label> does not work: the label's activation behavior is skipped
			     for interactive descendants, so the picker would never open for a
			     mouse user.

			     Hidden from the eye is not hidden from a screen reader: sr-only keeps
			     the picker in the accessibility tree, where an input carrying no label
			     is announced as an unnamed file field. The name says what the picker
			     does rather than repeating the Button, because the two are reached
			     separately. -->
			<input
				bind:this={picker}
				type="file"
				multiple
				accept={UPLOAD_ACCEPT}
				aria-label="Choose files to upload"
				tabindex={-1}
				class="sr-only"
				onchange={handlePick}
			/>
			<Button variant="secondary" size="sm" onclick={() => (importOpen = true)}>
				<Link size={ICON.sm} /> Import from URL
			</Button>
			<Button variant="primary" size="sm" loading={uploading} onclick={() => picker?.click()} data-media-upload>
				<Upload size={ICON.sm} /> Upload files
			</Button>
		{/if}
	{/snippet}

	{#if data.items.ok}
		<p class="text-xs text-muted">By default a file can be up to {formatBytes(DEFAULT_UPLOAD_LIMIT_BYTES)}. SVG files are not accepted.</p>
	{/if}

	<div class="sr-only" aria-live="polite" aria-atomic="true" data-testid="upload-note">{uploadNote}</div>
	{#if uploads.length > 0}
		<ul class="flex flex-col divide-y divide-line rounded-lg border border-line" aria-label="Uploads">
			{#each uploads as upload (upload.key)}
				<li class="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2" transition:motion.fade animate:motion.reorder>
					<span class="min-w-0 flex-1 truncate text-sm text-fg">{upload.file.name}</span>
					<span class="text-xs text-faint">{formatBytes(upload.file.size)}</span>
					<Badge tone={UPLOAD_STATE[upload.state].tone}>{UPLOAD_STATE[upload.state].label}</Badge>
					{#if upload.state === 'failed' && !upload.unconfirmed}
						<Button variant="ghost" size="sm" onclick={() => retry(upload)} aria-label="Retry {upload.file.name}">
							<RotateCcw size={ICON.sm} /> Retry
						</Button>
					{/if}
					{#if upload.state === 'failed'}
						<p class="w-full text-sm text-danger">{upload.reason}</p>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}

	{#if form?.error}
		<Alert tone="danger">{form.error}</Alert>
	{/if}

	<form method="GET" data-testid="media-filters" {@attach live.form}>
		<ListToolbar label="Filter media">
			{#snippet search()}
				<div class="flex items-center gap-2">
					<label for="media-search" class="sr-only">Search files</label>
					<SearchInput
						id="media-search"
						name="q"
						bind:value={live.value}
						oninput={live.input}
						placeholder="File name"
						class="min-w-0 flex-1"
					/>
				</div>
			{/snippet}
			{#snippet filters()}
				<SegmentedControl
					label="View"
					labelHidden
					bind:value={view}
					options={VIEWS}
					onchange={writeMediaView}
				/>
			{/snippet}
		</ListToolbar>
	</form>

	{#if !data.items.ok}
		<GateNotice
			level={2}
			gate={data.items.gate}
			title="Media library"
			absent="The media library is not included in this build."
		/>
	{:else if items.length === 0 && data.q}
		<EmptyState level={2} title="No files match these filters" description="Clear the search to see the whole library.">
			{#snippet action()}<Button variant="secondary" href="/admin/media">Clear filters</Button>{/snippet}
		</EmptyState>
	{:else}
		<!-- The library is the drop target: the empty state, or the grid with
		     an outline over it while files are dragged in. -->
		<div
			class="relative"
			role="group"
			aria-label="Media files"
			data-testid="media-drop"
			ondragenter={dragEnter}
			ondragover={dragOver}
			ondragleave={dragLeave}
			ondrop={drop}
		>
			{#if items.length === 0}
				<EmptyState level={2} title="No files yet" description="Drop images, PDFs, video or audio here, or choose Upload files.">
					{#snippet iconSnippet()}
						<Image size={ICON.lg} />
					{/snippet}
				</EmptyState>
			{:else if view === 'list'}
				<MediaTable {items} onselect={(item) => (selectedId = item.id)} />
			{:else}
				<MediaGrid {items} onselect={(item) => (selectedId = item.id)} />
			{/if}
			{#if dragDepth > 0}
				<div
					class="pointer-events-none absolute inset-0 flex items-center justify-center rounded-card border-2 border-dashed border-brand bg-ink/80 text-sm font-medium text-fg"
					transition:motion.fade
				>
					Drop files to upload
				</div>
			{/if}
		</div>

		<!-- The total is stated only when the envelope carried one. Absent is not
		     zero here, so it is left out rather than sent as a number nobody
		     measured, and the count carries the range instead. -->
		{#if items.length > 0}
		<Pagination
			page={pageNumber(data.offset, data.limit)}
			perPage={data.limit}
			count={items.length}
			total={data.total ?? undefined}
			hasNext={data.hasMore}
			noun="files"
			href={pageHref('/admin/media', data.limit, data.q ? { q: data.q } : {})}
		/>
		{/if}
	{/if}
</PageShell>

<Drawer dirty={drawerEdits.dirty} bind:open={importOpen} title="Import from URL" description="Copy a file from an http or https address into the library. Private and internal addresses are not allowed.">
	<form {@attach drawerEdits.form}
		method="POST"
		action="?/importUrl"
		id="import-form"
		class="flex flex-col gap-4"
		use:enhance={importSubmit.enhance}
	>
		<FormErrors message={importError || undefined} />
		<Input id="import-url" name="url" label="Address" type="url" mono required placeholder="https://example.com/logo.png" bind:value={importUrl} />
		<Input id="import-alt" name="alt_text" label="Alt text" hint="What the image shows, for readers who cannot see it." />
		<Checkbox name="public" value="true" label="Publish it, so a site or a content field can use its address" bind:checked={importPublic} />
	</form>
	{#snippet footer()}
		<Button variant="secondary" onclick={() => (importOpen = false)}>Cancel</Button>
		<Button variant="primary" type="submit" form="import-form" disabled={!importUrl.trim()} loading={importSubmit.pending}>Import</Button>
	{/snippet}
</Drawer>

<MediaPreviewDrawer
	item={selected}
	aiEnabled={data.aiEnabled}
	suggestion={form && 'described' in form && form.described && form.described.id === selected?.id ? form.described.text : ''}
	deleteError={form && 'deleteError' in form && 'deleteId' in form && form.deleteId === selected?.id ? String(form.deleteError ?? '') : ''}
	detailsError={form && 'detailsError' in form && 'detailsId' in form && form.detailsId === selected?.id ? String(form.detailsError ?? '') : ''}
	focalError={form && 'focalError' in form && 'focalId' in form && form.focalId === selected?.id ? String(form.focalError ?? '') : ''}
	focalSaved={!!form && 'focalSaved' in form && form.focalSaved === selected?.id}
	transform={form && 'transform' in form && form.transform && form.transform.id === selected?.id ? form.transform : null}
	transformError={transformFailure?.error ?? ''}
	transformRefused={transformFailure?.refused ?? null}
	onclose={() => (selectedId = null)}
	ondeleted={deleted}
/>
