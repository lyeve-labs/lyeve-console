<script lang="ts">
	import { tick } from 'svelte';
	import { enhance } from '#lib/enhance.ts';
	import { navigating } from '$app/state';
	import {
		Alert,
		Banner,
		Button,
		Card,
		CheckboxGroup,
		CopyField,
		MultiSelect,
		NumberInput,
		PageShell,
		SectionHeading,
		SegmentedControl,
		Select,
		Skeleton,
		Toggle,
		confirm,
	} from '@lyeve-labs/ui-kit';
	import BuilderConnectionTabs from '#lib/components/BuilderConnectionTabs.svelte';
	import GateNotice from '#lib/components/GateNotice.svelte';
	import NotEnabled from '#lib/components/NotEnabled.svelte';
	import { confirmed, tracked } from '#lib/forms.svelte.ts';
	import { FORM_KEY_SAID, SAID, SERVER_KEY_SAID, type Settings } from '#lib/api/connected-editors.ts';
	import { formatDate } from '#lib/format.ts';
	import { refreshAll } from '$app/navigation';
	import { FORMS_TYPE_TAKEN, FORM_SUBMISSIONS, SUBMISSIONS_PUBLIC, flowNotes, flowOptions } from '#lib/api/form-destinations.ts';
	import type { ActionData, PageData } from './$types';
	import StepUpField from '#lib/components/admin-tokens/StepUpField.svelte';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const PATH = '/admin/settings/connected-editors/builder';

	/** Every key the setting action answers with, each optional. */
	interface Answer {
		saved?: { field: string; settings: Settings };
		settingError?: { field: string; message: string };
		presetApplied?: { created: boolean; settings: Settings };
		presetMissing?: boolean;
		presetError?: string;
		presetCreated?: boolean;
		formKeyRevoked?: { site: string; status: 'revoked' | 'none' };
		formKeyError?: string;
		serverKeyCreated?: { site: string; name: string; raw_key: string; replaced?: boolean };
		serverKeyError?: string;
		/** The person's confirmation was missing or refused. */
		serverKeyStepUp?: string;
		needsMfa?: boolean;
	}

	const answer = $derived((form ?? {}) as Answer);

	/** The browser's own word on whether it is online. Every save waits while it is not. */
	let online = $state(true);
	$effect(() => {
		online = navigator.onLine;
		const up = () => (online = true);
		const down = () => (online = false);
		window.addEventListener('online', up);
		window.addEventListener('offline', down);
		return () => {
			window.removeEventListener('online', up);
			window.removeEventListener('offline', down);
		};
	});

	const loading = $derived(navigating.to?.url.pathname === PATH);

	const settings = $derived(data.settings?.ok ? data.settings.value : null);
	const settingError = $derived(answer.settingError ?? null);
	const savedField = $derived(answer.saved?.field ?? '');

	let allowedOn = $derived(settings?.allowed ?? false);
	let lifetimeSetting = $derived(String(settings?.lifetime_days ?? 90));
	let writes = $derived(settings?.writes_per_minute ?? 120);
	const pageKbDrawn = $derived(Math.round((settings?.page_bytes ?? 0) / 1024));
	let pageKb = $derived(pageKbDrawn);
	// A schema allowed earlier and deleted since is not offered, so the next save drops it.
	let shown = $derived((settings?.show_schemas ?? []).filter((s) => data.schemas.includes(s)));

	let allowedForm = $state<HTMLFormElement | null>(null);
	const saveAllowed = tracked(() => {});
	// Without a reset the fields stay on the saved values. A reset would put each one back
	// to the value it was first drawn with, and the page draws nothing again when the
	// stored settings match its own state.
	const saveLimits = tracked(() => async ({ update }) => update({ reset: false }));

	// The switch applies at once, so it sits in a card of its own. Everything
	// else in the settings saves together under one Save.
	async function allowedChanged(on: boolean) {
		if (!on && settings?.allowed) {
			const ok = await confirm('Turn off the builder?', 'Connected browsers stop saving immediately.', {
				confirmLabel: 'Turn off',
			});
			if (!ok) {
				allowedOn = true;
				return;
			}
		}
		await tick();
		allowedForm?.requestSubmit();
	}

	function errorOn(field: string): string | undefined {
		return settingError?.field === field ? settingError.message : undefined;
	}

	const schemaOptions = $derived(data.schemas.map((s) => ({ value: s, label: s })));

	// Where forms may send.
	const formSchemaOptions = $derived(data.formSchemas.map((s) => ({ value: s.name, label: s.label })));
	// A type allowed earlier and deleted or opened to delivery since is not offered, so the next save drops it.
	let formSchemas = $derived((settings?.form_schemas ?? []).filter((n) => data.formSchemas.some((s) => s.name === n)));
	const goneFormSchemas = $derived(
		data.schemasGate
			? []
			: (settings?.form_schemas ?? []).filter((n) => !data.formSchemas.some((s) => s.name === n)).map((n) => data.schemaLabels[n] ?? n),
	);
	const flowTargets = $derived(data.flows?.ok ? data.flows.value : null);
	const formFlowOptions = $derived(flowTargets ? flowOptions(flowTargets, settings?.form_flows ?? []) : []);
	let formFlows = $derived([...(settings?.form_flows ?? [])]);
	// Warnings sit only beside the flows the reader has ticked, the same way at every list length.
	const notes = $derived(flowTargets ? flowNotes(flowTargets, formFlows) : []);
	// Offered while forms cannot send to the preset's submissions type yet.
	const presetWanted = $derived(!!settings && !data.schemasGate && !(settings.form_schemas ?? []).includes(FORM_SUBMISSIONS));
	const presetOffered = $derived(!!data.formsPreset?.ok && data.formsPreset.value && !answer.presetMissing);
	// The forms card says the content types failed in its own words, not the pages card's.
	const formsSchemasGate = $derived(
		data.schemasGate?.state === 'error'
			? { state: 'error' as const, message: 'Could not load content types. Forms keep sending to the content types saved before.' }
			: data.schemasGate,
	);
	// A site chosen earlier and deleted since is not offered, so the next save drops it.
	const siteOptions = $derived(data.sites?.ok ? data.sites.value.map((s) => ({ value: s.id, label: s.name })) : []);
	let staticSites = $derived((settings?.form_static_sites ?? []).filter((id) => siteOptions.some((o) => o.value === id)));
	const saveForms = tracked(() => {});

	// The previous form signing key of one site, revoked after the reader confirms.
	const sitesGate = $derived(
		data.sites && !data.sites.ok && data.sites.gate.state === 'error'
			? { state: 'error' as const, message: 'Could not load sites.' }
			: data.sites && !data.sites.ok
				? data.sites.gate
				: null,
	);
	let keySite = $state<string | null>(null);
	const siteName = (id: string | null | undefined) => siteOptions.find((o) => o.value === id)?.label ?? 'the site';
	const revokeFormKey = tracked((input) => {
		// With no site chosen the action answers what to do, so nothing is asked.
		const site = String(input.formData.get('site') ?? '');
		if (!site) return;
		return confirmed(`Revoke the previous form signing key of ${siteName(site)}?`, FORM_KEY_SAID.detail, {
			confirmLabel: FORM_KEY_SAID.label,
		})(input);
	});
	// A site's server key, created and bound after the reader confirms.
	const serverKeys = $derived(data.serverKeys?.ok ? data.serverKeys.value : []);
	const serverKeyOf = (site: string) => serverKeys.find((k) => k.site === site);
	let serverKeySite = $state<string | null>(null);
	// A server key outlives the session, so the person confirms it is them.
	const mfa = $derived(data.mfaEnrolled || !!answer.needsMfa);
	let serverKeySecret = $state('');
	const createServerKey = tracked((input) => {
		const site = String(input.formData.get('site') ?? '');
		if (!site) return;
		const detail = serverKeyOf(site) ? SERVER_KEY_SAID.replaces : SERVER_KEY_SAID.first;
		return confirmed(`Create a new server key for ${siteName(site)}?`, detail, {
			confirmLabel: SERVER_KEY_SAID.label,
		})(input);
	});
	// When the preset created its types but the save after it failed, the page reloads its data so it offers to allow them.
	const applyPreset = tracked(() => async ({ result, update }) => {
		await update();
		if (result.type === 'failure' && result.data?.presetCreated) await refreshAll();
	});
</script>

{#snippet schemaBuilderLinked(text: string)}
	{@const [before, after] = text.split('schema builder')}
	{before}<a class="text-brand underline" href="/admin/schema">schema builder</a>{after}
{/snippet}

<PageShell
	title="Builder connections"
	documentTitle="Builder settings - Builder connections"
	description="Choose whether this tenant can connect the builder, for how long, and what it may read and write."
	width="wide"
	back={{ href: '/admin/settings', label: 'Settings' }}
>
	{#if !online}
		<Banner tone="warn">You're offline. Changes on this page wait until you reconnect.</Banner>
	{/if}

	<BuilderConnectionTabs active="builder" owner />

	{#if data.gate.state === 'withheld'}
		<NotEnabled level={2} title="Builder connections" description={SAID.withheld} cause="tenant" />
	{:else if data.gate.state !== 'ok'}
		<GateNotice level={2} gate={data.gate} title="Builder connections" absent="Builder connections are not included in this build." />
	{:else if data.settings && !data.settings.ok}
		<GateNotice level={2} gate={data.settings.gate} title="Builder settings" absent="Builder settings need a newer version of the builder plugin." />
	{:else if loading}
		<Card>
			<div class="flex flex-col gap-3" data-testid="settings-loading">
				{#each [1, 2, 3, 4] as row (row)}
					<Skeleton height="2rem" />
				{/each}
			</div>
		</Card>
	{:else if settings}
		<Card>
			<form bind:this={allowedForm} method="POST" action="?/setting" use:enhance={saveAllowed.enhance} class="flex flex-col gap-4">
				<input type="hidden" name="field" value="allowed" />
				<input type="hidden" name="allowed" value={allowedOn ? 'on' : 'off'} />
				{#if !settings.allowed}
					<Alert tone="warn">The builder is off. Connected browsers cannot save.</Alert>
				{/if}
				{#if savedField === 'allowed'}
					<Alert tone="success" autoDismiss>Setting saved.</Alert>
				{/if}
				<Toggle
					label="Enabled"
					hint="Lets connected browsers save pages. Changes apply immediately."
					bind:checked={allowedOn}
					disabled={saveAllowed.pending || !online}
					onchange={allowedChanged}
				/>
				{#if errorOn('allowed')}
					<Alert tone="danger">{errorOn('allowed')}</Alert>
				{/if}
			</form>
		</Card>

		<Card>
			<form method="POST" action="?/setting" use:enhance={saveLimits.enhance} class="flex flex-col items-start gap-6">
				<input type="hidden" name="field" value="limits" />
				{#if savedField === 'limits'}
					<Alert tone="success" autoDismiss>Settings saved.</Alert>
				{/if}
				{#if answer.saved?.settings.note}
					<Alert tone="brand">{answer.saved.settings.note}</Alert>
				{/if}

				<SegmentedControl
					label="Valid for"
					name="lifetime_days"
					bind:value={lifetimeSetting}
					options={[
						{ value: '30', label: '30 days' },
						{ value: '90', label: '90 days' },
						{ value: '180', label: '180 days' },
					]}
					hint="Applies to connections approved from now on."
					error={errorOn('lifetime_days')}
				/>

				{#if data.schemasGate}
					<GateNotice gate={data.schemasGate} title="Content types" absent="Content types are not included in this build." />
				{:else if data.schemas.length === 0}
					<p class="text-sm text-muted">Create a content type to show its entries on pages.</p>
				{:else}
					<!-- Only a form that offered the schemas saves them, so a schema list that failed to load clears nothing. -->
					<input type="hidden" name="schemas_offered" value="1" />
					{#if data.schemas.length <= 12}
						<CheckboxGroup
							label="Open to the builder"
							name="show_schemas"
							bind:value={shown}
							options={schemaOptions}
							orientation="horizontal"
							hint="Pages can show entries from the content types you choose."
							error={errorOn('show_schemas')}
						/>
					{:else}
						<MultiSelect
							id="show-schemas"
							label="Open to the builder"
							bind:value={shown}
							options={schemaOptions}
							searchable
							hint="Pages can show entries from the content types you choose."
							error={errorOn('show_schemas')}
						/>
						{#each shown as name (name)}
							<input type="hidden" name="show_schemas" value={name} />
						{/each}
					{/if}
				{/if}

				<NumberInput
					id="writes-per-minute"
					name="writes_per_minute"
					label="Writes a minute for each connection"
					bind:value={writes}
					min={1}
					max={settings.max_writes_per_minute}
					hint="When a connection reaches this limit, the builder waits and saves again."
					error={errorOn('writes_per_minute')}
				/>

				{#if settings.page_bytes !== undefined}
					<input type="hidden" name="page_kb_drawn" value={pageKbDrawn} />
					<NumberInput
						id="page-size"
						name="page_kb"
						label="Largest page in KB"
						bind:value={pageKb}
						min={Math.ceil((settings.min_page_bytes ?? 1024) / 1024)}
						max={Math.floor((settings.max_page_bytes ?? settings.page_bytes) / 1024)}
						hint="Applies to each page and shared section. On pages over 1,000 KB, adding or moving a block can take a second or two to show in the preview."
						error={errorOn('page_bytes')}
					/>
				{/if}

				{#if settingError && !['allowed', 'lifetime_days', 'show_schemas', 'writes_per_minute', 'page_bytes', 'forms', 'form_schemas', 'form_flows', 'form_static_sites'].includes(settingError.field)}
					<Alert tone="danger">{settingError.message}</Alert>
				{/if}

				<Button variant="primary" type="submit" loading={saveLimits.pending} disabled={!online}>Save</Button>
			</form>
		</Card>
		<Card>
			<div id="forms" class="flex flex-col items-start gap-6">
				<SectionHeading level={3}>Where forms can send</SectionHeading>
				{#if answer.presetApplied}
					<Alert tone="success" autoDismiss>
						{answer.presetApplied.created
							? 'The Forms and Form submissions content types were created. Forms can send to Form submissions now.'
							: 'Forms can send to Form submissions now.'}
					</Alert>
				{/if}
				{#if answer.presetError}
					<Alert tone="danger">{answer.presetError}</Alert>
				{/if}
				{#if presetWanted}
					{#if data.submissions === 'public'}
						<Alert tone="warn">{@render schemaBuilderLinked(SUBMISSIONS_PUBLIC)}</Alert>
					{:else if data.submissions === 'private' || (presetOffered && !data.formsTypeTaken)}
						<div class="flex flex-col items-start gap-3" data-testid="forms-preset">
							<p class="text-sm text-muted">
								{#if data.submissions === 'private'}
									Let forms save posts into the Form submissions content type you already have.
								{:else}
									Add the Forms and Form submissions content types, and let forms save posts into Form submissions. You manage what arrives on the Content screens.
								{/if}
							</p>
							<form method="POST" action="?/formsPreset" use:enhance={applyPreset.enhance}>
								<Button variant="secondary" type="submit" loading={applyPreset.pending} disabled={!online}>Set up form submissions</Button>
							</form>
						</div>
					{:else if data.formsTypeTaken}
						<p class="text-sm text-muted" data-testid="forms-type-taken">{@render schemaBuilderLinked(FORMS_TYPE_TAKEN)}</p>
					{:else if data.formsPreset && !data.formsPreset.ok}
						<GateNotice gate={data.formsPreset.gate} title="Content type presets" absent="Content type presets need a newer version of the schema plugin." />
					{:else}
						<p class="text-sm text-muted" data-testid="forms-preset-link">
							Create a content type for form posts in the <a class="text-brand underline" href="/admin/schema">schema builder</a>, then choose
							it here.
						</p>
					{/if}
				{/if}

				<form method="POST" action="?/setting" use:enhance={saveForms.enhance} class="flex w-full flex-col items-start gap-6">
					<input type="hidden" name="field" value="forms" />
					{#if savedField === 'forms'}
						<Alert tone="success" autoDismiss>Settings saved.</Alert>
					{/if}

					{#if formsSchemasGate}
						<GateNotice gate={formsSchemasGate} title="Content types" absent="Content types are not included in this build." />
					{:else}
						<input type="hidden" name="form_schemas_offered" value="1" />
						{#if formSchemaOptions.length === 0}
							<p class="text-sm text-muted">No content types forms can send to yet.</p>
						{:else if formSchemaOptions.length <= 12}
							<CheckboxGroup
								label="Content types"
								name="form_schemas"
								bind:value={formSchemas}
								options={formSchemaOptions}
								orientation="horizontal"
								hint="Forms can save posts into the content types you choose. Content types anyone can read through the delivery API are not listed."
								error={errorOn('form_schemas')}
							/>
						{:else}
							<MultiSelect
								id="form-schemas"
								label="Content types"
								bind:value={formSchemas}
								options={formSchemaOptions}
								searchable
								hint="Forms can save posts into the content types you choose. Content types anyone can read through the delivery API are not listed."
								error={errorOn('form_schemas')}
							/>
							{#each formSchemas as name (name)}
								<input type="hidden" name="form_schemas" value={name} />
							{/each}
						{/if}
						{#if goneFormSchemas.length > 0}
							<Alert tone="warn">
								Forms cannot send to {goneFormSchemas.join(', ')} any more. Save to clear {goneFormSchemas.length === 1 ? 'it' : 'them'}.
							</Alert>
						{/if}
					{/if}

					{#if data.flows === null}
						<p class="text-sm text-muted">The flow plugin is not running on this engine, so forms cannot start flows.</p>
					{:else if !data.flows.ok}
						<GateNotice gate={data.flows.gate} title="Flows" absent="Flows are not included in this build." />
					{:else if !data.flows.value.eventKnown}
						<!-- No flow list is offered, so the save leaves the allowed flows as they are. -->
						<p class="text-sm text-muted">Choosing flows needs a newer version of the flow plugin.</p>
					{:else}
						<input type="hidden" name="form_flows_offered" value="1" />
						{#if formFlowOptions.length === 0}
							<p class="text-sm text-muted">
								No flow starts from a builder form yet. <a class="text-brand underline" href="/admin/flows">Create a flow</a> whose trigger is
								the builder form event.
							</p>
						{:else if formFlowOptions.length <= 12}
							<CheckboxGroup
								label="Flows"
								name="form_flows"
								bind:value={formFlows}
								options={formFlowOptions}
								hint="Forms can start the flows you choose. Only flows that start from a builder form are listed."
								error={errorOn('form_flows')}
							/>
						{:else}
							<MultiSelect
								id="form-flows"
								label="Flows"
								bind:value={formFlows}
								options={formFlowOptions}
								searchable
								hint="Forms can start the flows you choose. Only flows that start from a builder form are listed."
								error={errorOn('form_flows')}
							/>
							{#each formFlows as slug (slug)}
								<input type="hidden" name="form_flows" value={slug} />
							{/each}
						{/if}
						{#if notes.length > 0}
							<ul class="flex w-full min-w-0 flex-col gap-1 text-sm text-warn" data-testid="flow-notes">
								{#each notes as n (n.slug)}
									<li class="min-w-0">
										{#if n.label === n.slug}<span class="font-mono break-all">{n.slug}</span>{:else}<span class="break-words">{n.label}</span>{/if}: {n.note}
									</li>
								{/each}
							</ul>
						{/if}
					{/if}

					{#if data.sites && !data.sites.ok}
						<GateNotice gate={data.sites.gate} title="Sites" absent="Sites are not included in this build." />
					{:else if data.sites}
						<input type="hidden" name="form_static_sites_offered" value="1" />
						{#if siteOptions.length === 0}
							<p class="text-sm text-muted">No sites yet. Create a site in the builder to choose it here.</p>
						{:else}
							<MultiSelect
								id="form-static-sites"
								label="Static sites"
								bind:value={staticSites}
								options={siteOptions}
								searchable
								hint="Forms on the sites you choose post without a signature, for sites published as static files with no server."
								error={errorOn('form_static_sites')}
							/>
							{#each staticSites as id (id)}
								<input type="hidden" name="form_static_sites" value={id} />
							{/each}
						{/if}
					{/if}

					{#if settingError?.field === 'forms'}
						<Alert tone="danger">{settingError.message}</Alert>
					{/if}

					<Button variant="primary" type="submit" loading={saveForms.pending} disabled={!online}>Save</Button>
				</form>
			</div>
		</Card>
		{#if data.sites}
			<Card>
				<form
					id="form-key"
					method="POST"
					action="?/revokeFormKey"
					use:enhance={revokeFormKey.enhance}
					class="flex flex-col items-start gap-6"
				>
					<SectionHeading level={3}>Previous form signing key</SectionHeading>
					<p class="text-sm text-muted">
						After a production build replaces a site's form signing key, forms on pages opened before it keep working for an hour. If
						the previous key leaked, revoke it now.
					</p>
					{#if answer.formKeyRevoked?.status === 'none'}
						<Alert tone="neutral" autoDismiss>
							{siteName(answer.formKeyRevoked.site)} has no previous form signing key to revoke. A previous key lasts an hour after a production
							build replaces it.
						</Alert>
					{:else if answer.formKeyRevoked}
						<Alert tone="success" autoDismiss>Previous form signing key of {siteName(answer.formKeyRevoked.site)} revoked.</Alert>
					{/if}
					{#if sitesGate}
						<GateNotice gate={sitesGate} title="Sites" absent="Sites are not included in this build." />
					{:else if siteOptions.length === 0}
						<p class="text-sm text-muted">No sites yet. Create a site in the builder to choose it here.</p>
					{:else}
						<Select
							id="form-key-site"
							name="site"
							label="Site"
							placeholder="Choose a site"
							bind:value={keySite}
							options={siteOptions}
							searchable={siteOptions.length > 10}
							class="w-full max-w-sm"
							error={answer.formKeyError === FORM_KEY_SAID.chooseSite ? answer.formKeyError : undefined}
						/>
						{#if answer.formKeyError && answer.formKeyError !== FORM_KEY_SAID.chooseSite}
							<Alert tone="danger">{answer.formKeyError}</Alert>
						{/if}
						<Button variant="danger" type="submit" loading={revokeFormKey.pending} disabled={!online}>{FORM_KEY_SAID.label}</Button>
					{/if}
				</form>
			</Card>
			<Card>
				<form
					id="server-key"
					method="POST"
					action="?/createServerKey"
					use:enhance={createServerKey.enhance}
					class="flex flex-col items-start gap-6"
				>
					<SectionHeading level={3}>Server keys</SectionHeading>
					<p class="text-sm text-muted">
						A site's server uses its server key to show visitors what they typed after a form post is refused. Only the key of the site that
						received the post can read it, so each site needs its own.
					</p>
					{#if answer.serverKeyCreated}
						<Alert tone="success" announce>
							Server key of {siteName(answer.serverKeyCreated.site)} created.{answer.serverKeyCreated.replaced ? ` ${SERVER_KEY_SAID.replaced}` : ''}
						</Alert>
						<CopyField
							id="server-key-value"
							label="Server key"
							value={answer.serverKeyCreated.raw_key}
							mono
							wrap
							copyLabel="Copy key"
							hint="Set it as LYEVE_API_KEY on the site's server now, because it is not shown again."
							class="w-full max-w-xl"
						/>
					{/if}
					{#if sitesGate}
						<GateNotice gate={sitesGate} title="Sites" absent="Sites are not included in this build." />
					{:else if data.serverKeys && !data.serverKeys.ok}
						<GateNotice gate={data.serverKeys.gate} title="Server keys" absent={SERVER_KEY_SAID.tooOld} />
					{:else if siteOptions.length === 0}
						<p class="text-sm text-muted">No sites yet. Create a site in the builder to choose it here.</p>
					{:else}
						<ul class="flex w-full max-w-xl flex-col gap-2 text-sm">
							{#each siteOptions as site (site.value)}
								{@const key = serverKeyOf(site.value)}
								<li class="flex flex-col gap-1">
									<div class="flex justify-between gap-4">
										<span class="text-fg">{site.label}</span>
										<span class="text-muted">{key ? `Created ${formatDate(key.bound_at)}` : 'No server key'}</span>
									</div>
									{#if key?.lacksSignIn}
										<p class="text-warn">{SERVER_KEY_SAID.lacksSignIn}</p>
									{/if}
								</li>
							{/each}
						</ul>
						<Select
							id="server-key-site"
							name="site"
							label="Site"
							placeholder="Choose a site"
							bind:value={serverKeySite}
							options={siteOptions}
							searchable={siteOptions.length > 10}
							class="w-full max-w-sm"
							error={answer.serverKeyError === SERVER_KEY_SAID.chooseSite ? answer.serverKeyError : undefined}
						/>
						<div class="w-full max-w-sm">
							<StepUpField id="server-key-step" {mfa} bind:value={serverKeySecret} error={answer.serverKeyStepUp} />
						</div>
						{#if answer.serverKeyError && answer.serverKeyError !== SERVER_KEY_SAID.chooseSite}
							<Alert tone="danger">{answer.serverKeyError}</Alert>
						{/if}
						<Button variant="primary" type="submit" loading={createServerKey.pending} disabled={!online || !serverKeySecret}>{SERVER_KEY_SAID.label}</Button>
					{/if}
				</form>
			</Card>
		{/if}
	{/if}
</PageShell>
