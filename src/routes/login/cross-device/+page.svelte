<script lang="ts">
	import { tick } from 'svelte';
	import type { SubmitFunction } from '$app/forms';
	import { Alert, Button, DescriptionList } from '@lyeve-labs/ui-kit';
	import KeyRound from '@lucide/svelte/icons/key-round';
	import AuthShell from '#lib/components/AuthShell.svelte';
	import PageTitle from '#lib/components/PageTitle.svelte';
	import { enhance } from '#lib/enhance.ts';
	import { tracked } from '#lib/forms.svelte.ts';
	import { relativeTime } from '#lib/format.ts';
	import { ICON } from '#lib/icon.ts';
	import { approvalFailure, provePasskey } from '#lib/passkey-proof.ts';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const view = $derived(data.view);
	const outcome = $derived(form && 'outcome' in form ? form.outcome : undefined);
	const login = $derived(form && 'login' in form ? form.login : undefined);

	const request = $derived(view.state === 'ready' ? view.details : null);
	const query = $derived(view.state === 'ready' ? `&session=${view.session}` : '');
	const items = $derived(
		request
			? [
					{ term: 'Site', value: request.started_on || 'Unknown site' },
					{ term: 'Network', value: request.network || 'Unknown network' },
					{ term: 'Started', value: relativeTime(request.started_at) },
				]
			: []
	);

	let assertion = $state('');
	let asking = $state(false);
	let passkeyError = $state('');
	let finishForm: HTMLFormElement | undefined = $state();

	const error = $derived(passkeyError || (form && 'error' in form ? form.error : ''));

	/** Asks for the passkey and posts what it signed. */
	async function askPasskey() {
		if (!login) return;
		asking = true;
		try {
			assertion = await provePasskey(login.options);
			await tick();
			finishForm?.requestSubmit();
		} catch (e) {
			passkeyError = approvalFailure(e);
		} finally {
			asking = false;
		}
	}

	// A dismissed prompt leaves its challenge unused, so the next click signs
	// that one. The engine allows a code only a few challenges at once.
	const askFirst: SubmitFunction = async ({ cancel }) => {
		passkeyError = '';
		if (login) {
			cancel();
			await askPasskey();
			return;
		}
		return async ({ update }) => {
			await update({ refreshAll: false });
			await askPasskey();
		};
	};
	const begin = tracked(askFirst);
	const finish = tracked(() => async ({ update }) => update({ refreshAll: false }));
</script>

<PageTitle title="Approve a sign-in" />

<AuthShell title="Approve a sign-in">
	{#if outcome === 'approved'}
		<Alert tone="success" announce>You are signed in on the other device. You can close this page.</Alert>
	{:else if outcome === 'refused'}
		<Alert tone="danger">
			This passkey cannot sign in to {request?.started_on || 'that site'}. To use another passkey, start again on the
			other device.
		</Alert>
	{:else if outcome === 'expired' || view.state === 'expired'}
		<Alert tone="warn">This sign-in code has expired or was already used. Start again on the other device.</Alert>
	{:else if view.state === 'failed'}
		<div class="space-y-5">
			<Alert tone="danger">{view.error}</Alert>
			<Button variant="secondary" full href="/login/cross-device?session={view.session}">Try again</Button>
		</div>
	{:else}
		<div class="space-y-5">
			<DescriptionList {items} layout="inline" />
			{#if error}
				<Alert tone="danger">{error}</Alert>
			{/if}
			<p class="text-sm text-fg">
				Approve only if you started this sign-in yourself{request?.started_on ? ` on ${request.started_on}` : ''}.
			</p>
			<!-- A post replaces the page's address, so each action carries the code's id. -->
			<form method="POST" action="?/begin{query}" use:enhance={begin.enhance}>
				<Button type="submit" variant="primary" full loading={begin.pending || asking || finish.pending}>
					<KeyRound size={ICON.sm} aria-hidden="true" />
					Approve with a passkey
				</Button>
			</form>
		</div>
		<form method="POST" action="?/finish{query}" use:enhance={finish.enhance} bind:this={finishForm} hidden>
			<input type="hidden" name="login" value={login?.session_id ?? ''} />
			<input type="hidden" name="assertion" value={assertion} />
		</form>
	{/if}
</AuthShell>
