<script lang="ts">
	import PageTitle from '#lib/components/PageTitle.svelte';
	import { submitter } from '#lib/forms.svelte.ts';
	import { enhance } from '#lib/enhance.ts';
	import { Alert, Button, Divider, Input, PasswordInput } from '@lyeve-labs/ui-kit';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import AuthShell from '#lib/components/AuthShell.svelte';
	import CaptchaWidget from '#lib/components/CaptchaWidget.svelte';
	import type { CaptchaChallenge } from '#lib/captcha.ts';
	import type { ActionData, PageData } from './$types';
	import { ICON } from '#lib/icon.ts';
	import OrganizationField from '#lib/components/OrganizationField.svelte';
	import CrossDeviceSignIn from '#lib/components/CrossDeviceSignIn.svelte';
	import { CROSS_DEVICE_FIELD } from '#lib/cross-device.ts';
	import { withOrganization } from '#lib/organization.ts';
	import { SESSION_ENDED } from '#lib/session.ts';
	import { signInRefusal } from '#lib/sign-in-refusal.ts';

	let { form, data }: { form: ActionData; data: PageData } = $props();

	const signIn = submitter();
	const verify = submitter();
	const otherDevice = submitter();

	// Set by the widget once the visitor passes the check. Sign in waits for it,
	// because the engine refuses a challenged attempt that carries no token.
	let captchaToken = $state('');
	const challenge = $derived<CaptchaChallenge | null>(
		form && 'captcha' in form && form.captcha ? (form.captcha as CaptchaChallenge) : null
	);
	const email = $derived(form && 'email' in form && typeof form.email === 'string' ? form.email : '');
	// Too many attempts: the action passes the minutes to wait, or null for a
	// lock whose length the refusal did not state.
	const refusal = $derived(
		form && 'retryAfterMinutes' in form ? signInRefusal(form.retryAfterMinutes ?? null, data.passwordReset) : ''
	);
	const typedOrganization = $derived(form && 'tenant' in form && typeof form.tenant === 'string' ? form.tenant : null);

	// An OAuth provider is a lowercase key such as google or azure_ad. A
	// provider whose owner spells it another way is named as its owner does.
	// Any other name is capitalized word by word, and the sentence around it
	// stays in sentence case.
	const PROVIDER_NAMES: Record<string, string> = {
		github: 'GitHub',
		gitlab: 'GitLab',
		azure_ad: 'Azure AD',
		auth0: 'Auth0',
		oidc: 'OpenID Connect',
	};
	const providerName = (key: string) =>
		PROVIDER_NAMES[key] ??
		key
			.split('_')
			.map((word) => word.charAt(0).toUpperCase() + word.slice(1))
			.join(' ');
</script>

<PageTitle title="Sign in" />

<AuthShell
	title={form?.mfa_required
		? 'Two-factor verification'
		: data.crossDevice
			? 'Sign in with another device'
			: 'Sign in to your account'}
>
	{#if form?.mfa_required}
		<form method="POST" use:enhance={verify.enhance} class="space-y-5">
			{#if form?.error}
				<Alert tone="danger">{form.error}</Alert>
			{/if}

			<input type="hidden" name="challenge_token" value={form.challenge_token} />

			<Input
				id="code"
				name="code"
				label="Authenticator code"
				hint="Enter the 6-digit code from your authenticator app or a backup code."
				placeholder="000000"
				maxlength={16}
				autocomplete="one-time-code"
				required
				autofocus
			/>

			<Button type="submit" variant="primary" full loading={verify.pending}>Verify</Button>

			<Button href="/login" variant="ghost" size="sm" full>
				<ArrowLeft size={ICON.sm} aria-hidden="true" />
				Back to sign in
			</Button>
		</form>
	{:else if data.crossDevice}
		<CrossDeviceSignIn wait={data.crossDevice} error={refusal || form?.error} />
	{:else}
		<form method="POST" use:enhance={signIn.enhance} class="space-y-5">
			{#if refusal}
				<Alert tone="danger">{refusal}</Alert>
			{:else if form?.error}
				<Alert tone="danger">{form.error}</Alert>
			{:else if data.ended}
				<Alert tone="warn">{SESSION_ENDED}</Alert>
			{/if}

			<Input
				id="email"
				name="email"
				type="email"
				label="Email"
				placeholder="you@example.com"
				autocomplete="email"
				value={email}
				required
			/>

			<PasswordInput
				id="password"
				name="password"
				label="Password"
				autocomplete="current-password"
				required
			/>

			{#if data.organization}
				<OrganizationField carried={data.carried} typed={typedOrganization} />
			{/if}

			{#if data.passwordReset}
				<div class="flex justify-end">
					<a href={withOrganization('/forgot-password', data.carried)} class="relative hit-area text-sm text-brand transition-colors hover:underline">Forgot password?</a>
				</div>
			{/if}

			{#if challenge}
				<!-- A provider token is single use, so every answer from the engine
				     mounts a fresh widget rather than keeping a spent one. -->
				{#key form}
					<CaptchaWidget {challenge} bind:token={captchaToken} />
				{/key}
			{/if}

			<Button
				type="submit"
				variant="primary"
				full
				loading={signIn.pending}
				disabled={!!challenge && !captchaToken}
			>
				Sign in
			</Button>
		</form>

		{#if data.magicLink}
			<Button href={withOrganization('/login/magic-link', data.carried)} variant="ghost" size="sm" full class="mt-3">Email me a sign-in link</Button>
		{/if}

		{#if data.crossDeviceOffered}
			<form method="POST" use:enhance={otherDevice.enhance} class="mt-3">
				<input type="hidden" name={CROSS_DEVICE_FIELD} value="start" />
				<Button type="submit" variant="secondary" full loading={otherDevice.pending}>
					Sign in with a passkey on another device
				</Button>
			</form>
		{/if}

		{#if data.oauthProviders.length > 0 || data.samlProviders.length > 0}
			<Divider class="my-5">or continue with</Divider>

			<div class="space-y-2">
				{#each data.oauthProviders as provider}
					<Button
						href="/api/admin/auth/oauth/{encodeURIComponent(provider)}"
						variant="secondary"
						full
					>
						Sign in with {providerName(provider)}
					</Button>
				{/each}
				<!-- A SAML provider is named by whoever configured it, so the label
				     is printed as given rather than title-cased, and the name is
				     encoded: these hold spaces where an OAuth key does not. -->
				{#each data.samlProviders as provider}
					<Button
						href="/api/admin/auth/saml/{encodeURIComponent(provider)}"
						variant="secondary"
						full
					>
						Sign in with {provider}
					</Button>
				{/each}
			</div>
		{/if}
	{/if}
</AuthShell>
