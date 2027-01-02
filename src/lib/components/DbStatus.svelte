<script lang="ts">
	/**
	 * Whether the database matches the schemas, and the control that makes it
	 * match.
	 *
	 * The foot of the sidebar is the furthest point on screen from anything that
	 * would make a reader look for it: a schema saved on the far right would
	 * leave a pending migration announced in the bottom left corner, below the
	 * fold on a short window, in a band the eye reads as chrome. It is a property of the instance, not of the navigation, so it
	 * belongs in the header beside the other instance-wide controls, and it has
	 * to survive the sidebar being put away.
	 *
	 * It reads nothing and writes nothing. The count and the queued statements
	 * arrive as props from the shell's own load, and applying is a form posted to
	 * the dashboard's action.
	 *
	 * The chip only opens the confirmation. The queue holds every tenant's
	 * pending drops on the tables they share, and a dropped column takes its
	 * data with it, so nothing runs until the reader has seen each statement.
	 * The form carries the descriptions it listed, and the action refuses the
	 * apply when the queue no longer matches them, so a drop queued after the
	 * list was read never runs unseen.
	 *
	 * A failed apply keeps the confirmation open and gives its reason there. The
	 * header has one row, and a sentence in it runs over the button that opens
	 * the navigation.
	 *
	 * The engine takes a statement the database refused off the queue, so the
	 * chip names those too. With only the queue to go by it would turn green
	 * over a column that is still in the table.
	 */
	import { tick } from 'svelte';
	import { Badge, Button, Modal, Tooltip } from '@lyeve-labs/ui-kit';
	import FormErrors from '#lib/components/FormErrors.svelte';
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import CircleHelp from '@lucide/svelte/icons/circle-help';
	import CircleX from '@lucide/svelte/icons/circle-x';
	import DatabaseCheck from '@lucide/svelte/icons/database-check';
	import { ICON } from '#lib/icon.ts';
	import { enhance } from '#lib/enhance.ts';
	import { SIGN_IN_AGAIN, signInPage } from '#lib/session.ts';
	import { invalidate, refreshAll } from '$app/navigation';
	import type { SubmitFunction } from '$app/forms';
	import { reloadIfServed } from '#lib/forms.svelte.ts';
	import { MIGRATIONS_DEPENDENCY, type FailedStatement, type PendingStatement } from '#lib/api/migrate.ts';
	import { overlayClosed } from '#lib/overlay.ts';
	import { formatCount, plural } from '#lib/format.ts';

	interface Props {
		/** Migrations waiting to be applied, or null when the engine did not answer. */
		pending: number | null;
		/** The statements waiting, as the engine listed them. */
		items?: PendingStatement[];
		/** The statements that failed and left the queue. */
		failed?: FailedStatement[];
		/** Where the reader is, so a submission without JavaScript comes back here. */
		redirectTo: string;
	}

	let { pending, items = [], failed = [], redirectTo }: Props = $props();

	let confirming = $state(false);
	let syncing = $state(false);
	let error = $state('');
	let applied = $state('');
	// The button of a failed statement whose answer is awaited, and what came of it.
	let settling = $state('');
	let settled = $state('');

	// The engine queues only what removes data: a column, a key or a table
	// dropped, or a column cleared for one tenant. Each is marked by its own
	// description, so a statement the engine queues later for another reason
	// is not called destructive by default.
	const destroys = (item: PendingStatement) => /^(drop|clear) /i.test(item.description);

	/*
	 * Moves focus to the button that closes the dialog, because the list may be
	 * a new one and a second Enter on the apply button would run it unread. What
	 * is said comes after it, because a focus move cuts an announcement off and
	 * a screen reader announces only what arrives in a region already drawn. It
	 * waits two frames: Firefox reports a frame's changes after the frame's
	 * callbacks, so one frame later the sentence still reached Orca ahead of the
	 * focus move and was dropped.
	 */
	async function focusClose() {
		await tick();
		document.getElementById('db-status-close')?.focus();
		await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)));
	}

	// Gives the reason in the dialog, opened again for a reader who closed it
	// while the answer was on its way.
	async function explain(reason: string) {
		confirming = true;
		await focusClose();
		error = reason;
		syncing = false;
		settling = '';
	}

	const applying: SubmitFunction = ({ cancel }) => {
		if (settling) return cancel();
		syncing = true;
		error = '';
		applied = '';
		settled = '';
		return async ({ result }) => {
			if (signInPage(result)) {
				await explain(SIGN_IN_AGAIN);
				return;
			}
			if (result.type === 'failure') {
				// The queue is read again whatever failed. Another save may have
				// changed it, and an apply that stopped partway leaves it shorter.
				await reloadIfServed(() => invalidate(MIGRATIONS_DEPENDENCY));
				const message = result.data?.error;
				await explain(typeof message === 'string' && message ? message : 'Could not finish applying the migrations. A statement that failed is no longer in the queue. Look for it in the History tab of its content type.');
				return;
			}
			if (result.type === 'error') {
				// The apply may have run before the answer was lost.
				await explain('Could not confirm whether the migrations ran. Check your connection, then reload the page to see what is still queued.');
				return;
			}
			syncing = false;
			confirming = false;
			/*
			 * The action answers success with a redirect. Following it would
			 * reload the document for a number the shell can refresh on its own,
			 * so the shell's data is invalidated instead and the reader keeps
			 * their place.
			 */
			await refreshAll();
			// Said once the dialog has left, so the focus moving back to the
			// header does not cut the announcement off.
			await overlayClosed();
			applied = 'Migrations applied.';
		};
	};

	const settle =
		(key: string, done: string): SubmitFunction =>
		({ cancel }) => {
			if (syncing || settling) return cancel();
			settling = key;
			error = '';
			applied = '';
			settled = '';
			return async ({ result }) => {
				if (signInPage(result)) {
					await explain(SIGN_IN_AGAIN);
					return;
				}
				if (result.type === 'error') {
					await explain('Could not confirm whether your change was saved. Check your connection, then reload the page to see the list again.');
					return;
				}
				await reloadIfServed(() => invalidate(MIGRATIONS_DEPENDENCY));
				if (result.type === 'failure') {
					const message = result.data?.error;
					await explain(typeof message === 'string' && message ? message : 'Could not change the migration. Try again.');
					return;
				}
				// The row that held focus is gone.
				if (confirming) await focusClose();
				settling = '';
				if (confirming) {
					settled = done;
					return;
				}
				// The reader closed the dialog, and its region left with it.
				await overlayClosed();
				applied = done;
			};
		};

	// Below xl the header has no room for the word beside its other actions, so
	// it leaves the screen and stays with a screen reader. Each state keeps an
	// icon of its own shape, so the status never says which state it is in by
	// color alone.
	const words = 'sr-only xl:not-sr-only';
	// Below sm the count stands alone beside its icon. The word with it is wide
	// enough to push the row over the button that opens the navigation.
	const word = 'sr-only sm:not-sr-only';
</script>

{#if !pending && failed.length === 0}
	{@const sentence = pending === 0 ? 'No migrations waiting.' : 'Could not check for migrations.'}
	<!-- Nothing to do, so the state is an icon the size of its neighbors and
	     not a control. The sentence is its name and its tooltip, and it takes a
	     tab stop only so a keyboard reader can open the tooltip too. A button
	     would open a dialog with nothing in it to do. Not "checking" when the
	     shell got no answer: reading that as zero would claim a database nobody
	     heard from is in step with the schemas. -->
	<Tooltip text={sentence} describe={false}>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<span
			role="img"
			aria-label={sentence}
			tabindex="0"
			data-testid="db-status"
			class="inline-flex items-center justify-center rounded-lg border border-transparent p-1.75 coarse:min-h-control coarse:min-w-control"
		>
			{#if pending === 0}
				<DatabaseCheck size={ICON.md} class="text-success" aria-hidden="true" />
			{:else}
				<CircleHelp size={ICON.md} class="text-muted" aria-hidden="true" />
			{/if}
		</span>
	</Tooltip>
{:else}
	<!-- Pending work, so the control that clears it is the thing on screen
	     rather than a label pointing at one somewhere else. It opens the list
	     of what would run, and the apply is posted from there. -->
	<Button
		variant="outline"
		size="sm"
		type="button"
		data-testid="db-status"
		class="max-sm:px-2"
		loading={syncing}
		title={[
			failed.length ? `${formatCount(failed.length)} ${plural(failed.length, 'migration')} failed` : '',
			pending ? `${pending} ${plural(pending, 'migration')} waiting to be applied` : '',
		]
			.filter(Boolean)
			.join(', ')}
		onclick={() => {
			error = '';
			settled = '';
			confirming = true;
		}}
	>
		{#if failed.length}
			<CircleX size={ICON.sm} class="shrink-0 text-danger" aria-hidden="true" />
			<span class="text-danger">{@render count(failed.length)} <span class={word}>failed</span></span>
			<span class="text-danger {words}">{plural(failed.length, 'migration')}{pending ? `, ${pending} pending` : ''}</span>
		{:else}
			<CircleAlert size={ICON.sm} class="shrink-0 text-warn" aria-hidden="true" />
			<span class="text-warn">{@render count(pending ?? 0)} <span class={word}>pending</span></span>
			<span class="text-warn {words}">{plural(pending ?? 0, 'migration')}</span>
		{/if}
	</Button>
{/if}
<!-- Three characters are as many as the header of a 320 pixel phone has room for. -->
{#snippet count(n: number)}{#if n > 99}<span class="sm:hidden" aria-hidden="true">99+</span><span class={word}>{formatCount(n)}</span>{:else}{n}{/if}{/snippet}
{#snippet statement(item: PendingStatement)}
	<span class="min-w-0">
		<span class="block font-mono break-all text-fg">{item.description}</span>
		<span class="block text-xs text-faint">{item.schema_name}</span>
	</span>
{/snippet}
{#snippet decision(item: FailedStatement, action: string, label: string, key: string, done: string)}
	<form method="POST" action="/admin?/{action}" use:enhance={settle(key, done)}>
		<input type="hidden" name="schema_name" value={item.schema_name} />
		<input type="hidden" name="version" value={item.version} />
		<Button variant="secondary" size="sm" type="submit" loading={settling === key} aria-label="{label}: {item.description}">{label}</Button>
	</form>
{/snippet}
<!-- Outside the states above, because a failed apply can leave the queue empty
     or unread, and the dialog holding the reason has to outlast that. -->
<Modal
	bind:open={confirming}
	size="lg"
	title={pending ? `Apply ${pending} pending ${plural(pending, 'migration')}` : failed.length ? 'Failed migrations' : 'Pending migrations'}
	description={pending ? 'Every statement queued for every tenant runs now. A dropped column cannot be brought back.' : undefined}
>
	<div class="flex flex-col gap-4">
		<FormErrors message={error || undefined} />
		<div class="sr-only" aria-live="polite" aria-atomic="true" data-testid="db-status-settled">{settled}</div>
		{#if pending || failed.length === 0}
			<ul class="flex flex-col gap-2 text-sm" data-testid="db-status-queue">
				{#each items as item, i (i)}
					<li class="flex items-start justify-between gap-3">
						{@render statement(item)}
						{#if destroys(item)}
							<Badge tone="danger" size="sm">Destroys data</Badge>
						{/if}
					</li>
				{:else}
					<li class="text-muted">{pending === null ? 'Could not check for migrations.' : 'No statements to run.'}</li>
				{/each}
			</ul>
		{/if}
		{#if failed.length}
			<section class="flex flex-col gap-2 text-sm" aria-label="Failed migrations" data-testid="db-status-failed">
				{#if pending}
					<h3 class="font-medium text-fg">Failed migrations</h3>
				{/if}
				<p class="text-muted">
					Check the engine log for the cause. Try again puts a migration back in the queue. Dismiss takes it off this list and leaves the database as it is.
				</p>
				<ul class="flex flex-col gap-3">
					{#each failed as item (`${item.schema_name}:${item.version}`)}
						{@const key = `${item.schema_name}:${item.version}`}
						<li class="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
							{@render statement(item)}
							<span class="flex shrink-0 gap-2">
								{@render decision(item, 'retryMigration', 'Try again', `retry ${key}`, 'Migration put back in the queue.')}
								{@render decision(item, 'dismissMigration', 'Dismiss', `dismiss ${key}`, 'Migration dismissed.')}
							</span>
						</li>
					{/each}
				</ul>
			</section>
		{/if}
	</div>
	<form id="db-status-apply" method="POST" action="/admin?/applyMigrations" use:enhance={applying}>
		<input type="hidden" name="redirectTo" value={redirectTo} />
		<input type="hidden" name="expected" value={JSON.stringify(items.map((item) => item.description))} />
	</form>
	{#snippet footer()}
		<Button id="db-status-close" data-testid="db-status-close" variant="secondary" onclick={() => (confirming = false)}>{pending ? 'Cancel' : 'Close'}</Button>
		{#if pending}
			<Button variant="danger" type="submit" form="db-status-apply" loading={syncing}>
				Apply {pending} {plural(pending, 'migration')}
			</Button>
		{/if}
	{/snippet}
</Modal>
<!-- A success closes the dialog and the icon shows it, so it is spoken only.
     The region is on the page and empty until then, because a screen reader
     announces a region only when text arrives in one already there. A div
     because in Firefox Orca drops a quick insertion into a paragraph, and no
     status role because Orca reads a status bar as chrome and says nothing. -->
<div class="sr-only" aria-live="polite" aria-atomic="true" data-testid="db-status-live">{applied}</div>
