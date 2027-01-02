<script lang="ts">
	import { Button, Input, Modal, toast } from '@lyeve-labs/ui-kit';
	import type { Schema } from '@lyeve-labs/client';
	import type { SubmitFunction } from '$app/forms';
	import { reloadIfServed } from '#lib/forms.svelte.ts';
	import { enhance } from '#lib/enhance.ts';
	import { SIGN_IN_AGAIN, signInPage } from '#lib/session.ts';
	import { unsavedEdits } from '#lib/unsaved.svelte.ts';

	const renameEdits = unsavedEdits();

	/**
	 * Renaming moves the table, so it is its own step with its own form, and
	 * only from a saved state: the rename runs before anything else would.
	 * The page opens it with show() and takes the stored schema back through
	 * onrenamed before the dialog closes.
	 */
	let {
		tenant,
		name,
		onrenamed,
	}: {
		/** The tenant the page was opened for, sent with the rename. */
		tenant: string;
		name: string | undefined;
		onrenamed: (from: string, stored: Schema) => void;
	} = $props();

	let open = $state(false);
	let renameTo = $state('');
	let renaming = $state(false);
	let renameError = $state('');

	export function show() {
		if (!name) return;
		renameTo = name;
		renameError = '';
		open = true;
	}

	const submitRename: SubmitFunction = () => {
		renaming = true;
		renameError = '';
		return async ({ result }) => {
			renaming = false;
			if (result.type === 'success' && result.data && 'saved' in result.data) {
				const from = String((result.data as { from?: string }).from ?? '');
				const stored = result.data.saved as Schema;
				onrenamed(from, stored);
				open = false;
				toast.success(`Renamed ${from} to ${stored.name}`);
				await reloadIfServed();
			} else if (result.type === 'failure') {
				renameError = String((result.data as { error?: string })?.error ?? 'Could not rename the content type. Try again.');
			} else if (signInPage(result)) {
				renameError = SIGN_IN_AGAIN;
			}
		};
	};
</script>

<!-- A one-field prompt: the new machine name. -->
<Modal dirty={renameEdits.dirty} bind:open title="Rename {name ?? 'content type'}">
	<form {@attach renameEdits.form} method="POST" action="?/rename" use:enhance={submitRename} id="schema-rename" class="flex flex-col gap-3">
		<input type="hidden" name="tenant" value={tenant} />
		<input type="hidden" name="from" value={name ?? ''} />
		<Input
			id="schema-rename-to"
			name="to"
			label="New machine name"
			bind:value={renameTo}
			hint="Renames the table and the API path. Every row moves with them."
			error={renameError || undefined}
			mono
		/>
	</form>
	{#snippet footer()}
		<Button variant="secondary" onclick={() => (open = false)}>Cancel</Button>
		<Button
			variant="primary"
			type="submit"
			form="schema-rename"
			loading={renaming}
			disabled={!renameTo.trim() || renameTo.trim() === name}
		>
			Rename
		</Button>
	{/snippet}
</Modal>
