<script lang="ts">
	/**
	 * The wait for a passkey on another device, in place of the sign-in form.
	 * The page's load reads where the sign-in stands and opens the session, so
	 * this only asks for that read again until there is an answer.
	 */
	import { invalidate } from '$app/navigation';
	import { Alert, Button, Image } from '@lyeve-labs/ui-kit';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import { CROSS_DEVICE_DEPENDENCY, CROSS_DEVICE_FIELD, type CrossDeviceWait } from '#lib/cross-device.ts';
	import { expiresIn } from '#lib/device-login.ts';
	import { enhance } from '#lib/enhance.ts';
	import { submitter } from '#lib/forms.svelte.ts';
	import { ICON } from '#lib/icon.ts';

	let { wait, error = undefined }: { wait: CrossDeviceWait; error?: string } = $props();

	const POLL_MS = 2000;
	const QR_SIZE = 256;

	const restart = submitter();
	const stop = submitter();

	const pending = $derived(wait.state === 'pending');
	const expiry = $derived(wait.state === 'pending' ? expiresIn(wait.expiresAt) : '');

	// Each read waits for the one before it. The session is handed out once, so
	// a second read sent beside a slow one would find it gone and report the
	// code as expired.
	$effect(() => {
		if (!pending) return;
		let timer: ReturnType<typeof setTimeout>;
		let stopped = false;
		const next = () => {
			timer = setTimeout(async () => {
				await invalidate(CROSS_DEVICE_DEPENDENCY);
				if (!stopped) next();
			}, POLL_MS);
		};
		next();
		return () => {
			stopped = true;
			clearTimeout(timer);
		};
	});

	// The expiry and the attempt are in the address because a browser reuses an
	// image it drew under the same address, whatever its cache headers say.
	let attempt = $state(0);
	let qrFailed = $state(false);
	const qr = $derived(
		wait.state === 'pending'
			? `/login/cross-device/qr?${new URLSearchParams({ until: wait.expiresAt, attempt: String(attempt) })}`
			: ''
	);

	// Listened for here rather than in an onerror attribute: server rendering
	// writes that attribute inline, and the policy refuses inline handlers.
	function watchImage(node: HTMLElement) {
		const img = node.querySelector('img');
		if (!img) return;
		const failed = () => (qrFailed = true);
		if (img.complete && !img.naturalWidth) failed();
		img.addEventListener('error', failed);
		return () => img.removeEventListener('error', failed);
	}

	function reloadImage() {
		attempt += 1;
		qrFailed = false;
	}

	let checking = $state(false);
	async function checkAgain() {
		checking = true;
		try {
			await invalidate(CROSS_DEVICE_DEPENDENCY);
		} finally {
			checking = false;
		}
	}
</script>

<div class="space-y-5">
	{#if error}
		<Alert tone="danger">{error}</Alert>
	{/if}

	{#if wait.state === 'pending'}
		<!-- Read out when it takes the form's place, because the button that was pressed is gone. -->
		<Alert tone="brand" announce>
			Scan this code with the device that has your passkey, then approve the sign-in there. This page signs you in after
			that.
		</Alert>
		{#if qrFailed}
			<Alert tone="danger">Could not load the QR code.</Alert>
			<Button variant="secondary" full onclick={reloadImage}>Try again</Button>
		{:else}
			<!-- ui-consistency: allow raw-color - a camera needs a white margin around the code in every theme -->
			<div class="mx-auto w-fit rounded-lg border border-line bg-white p-3" {@attach watchImage}>
				<Image src={qr} alt="QR code that opens the approval page" width={QR_SIZE} height={QR_SIZE} loading="eager" />
			</div>
		{/if}
		{#if expiry && expiry !== 'expired'}
			<p class="text-center text-sm text-muted">The code expires {expiry}.</p>
		{/if}
	{:else if wait.state === 'failed'}
		<Alert tone="danger">{wait.error}</Alert>
		<Button variant="primary" full loading={checking} onclick={checkAgain}>Try again</Button>
	{:else}
		{#if wait.state === 'refused'}
			<Alert tone="danger">The account you approved with cannot sign in on this site.</Alert>
		{:else}
			<Alert tone="warn">This code has expired. Get a new one to sign in.</Alert>
		{/if}
		<form method="POST" use:enhance={restart.enhance}>
			<input type="hidden" name={CROSS_DEVICE_FIELD} value="start" />
			<Button type="submit" variant="primary" full loading={restart.pending}>Get a new code</Button>
		</form>
	{/if}

	<form method="POST" use:enhance={stop.enhance}>
		<input type="hidden" name={CROSS_DEVICE_FIELD} value="stop" />
		<Button type="submit" variant="ghost" size="sm" full loading={stop.pending}>
			<ArrowLeft size={ICON.sm} aria-hidden="true" />
			Back to sign in
		</Button>
	</form>
</div>
