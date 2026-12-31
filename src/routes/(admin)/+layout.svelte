<script lang="ts">
	import { navigating, page } from '$app/state';
	import { afterNavigate } from '$app/navigation';
	import {
		AccountMenu,
		AccountMenuItem,
		AppShell,
		Banner,
		Button,
		DialogContainer,
		Indicator,
		Logo,
		PageShell,
		RouteProgress,
		SidebarNav,
		ThemeToggle,
		activeAssistForm,
	} from '@lyeve-labs/ui-kit';
	import BookOpen from '@lucide/svelte/icons/book-open';
	import LifeBuoy from '@lucide/svelte/icons/life-buoy';
	import LogOut from '@lucide/svelte/icons/log-out';
	import Megaphone from '@lucide/svelte/icons/megaphone';
	import MonitorSmartphone from '@lucide/svelte/icons/monitor-smartphone';
	import Settings from '@lucide/svelte/icons/settings';
	import ShieldCheck from '@lucide/svelte/icons/shield-check';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import AssistantPanel from '#lib/components/assistant/AssistantPanel.svelte';
	import { AssistantSession, pageContext } from '#lib/assistant/session.svelte.ts';
	import { provideAssistantScreen } from '#lib/assistant/screen.svelte.ts';
	import { ICON } from '#lib/icon.ts';
	import { reloadIfRestored } from '#lib/back-cache.ts';
	import ConfirmFallback from '#lib/components/ConfirmFallback.svelte';
	import WhatsNew from '#lib/components/whats-new/WhatsNew.svelte';
	import { RELEASES } from '#lib/whats-new/notes.ts';
	import { WhatsNewReader } from '#lib/whats-new/reader.svelte.ts';
	import DbStatus from '#lib/components/DbStatus.svelte';
	import NotRunning from '#lib/components/NotRunning.svelte';
	import { appName, brandOf } from '#lib/brand.ts';
	import { adminNav, adminSection, customizeNav, navCommands, pageLabel, pagePlugin } from '#lib/nav.ts';
	import { accentStyle } from '#lib/api/customization.ts';
	import { provideShell } from '#lib/shell.svelte.ts';
	import { provideInstance } from '#lib/instance.svelte.ts';
	import { holdsEdits } from '#lib/unsaved.svelte.ts';
	import { hasLicenseModule } from '#lib/entitlements.ts';
	import { PLUGIN } from '#lib/plugin-names.ts';
	import { notRunning, runs, whyNotRunning, UNNAMED } from '#lib/plugins.ts';
	import { rolesLabel } from '#lib/device-login.ts';
	import { couldNotLoad } from '#lib/outage.ts';
	import type { LayoutData } from './$types';
	import { tick, untrack, type Snippet } from 'svelte';
	import { OLD_SIDEBAR_KEY, storeSidebarChoice } from '#lib/sidebar-choice.ts';

	let { data, children }: { data: LayoutData; children: Snippet } = $props();

	// Which plugins run for this tenant. A load that sent no set, which only a
	// test does, reads as an engine that does not name them.
	const plugins = $derived(data.plugins ?? UNNAMED);
	const operator = $derived(data.user.roles.includes('admin') || data.user.roles.includes('super_admin'));

	// The tree is data in #lib/nav.ts, so the grouping and the role gate can be
	// asserted without rendering the shell.
	// The running plugins decide which entries exist at all: a plugin that does
	// not run for this tenant has no menu row rather than a row that leads to a
	// page with nothing behind it.
	const custom = $derived(data.customization?.entitled ? data.customization : null);
	const navItems = $derived(
		customizeNav(
			adminNav(data.user.roles, {
				plugins,
				customizable: data.customization?.entitled,
				licenseModule: hasLicenseModule(data.entitlements),
			}),
			custom ? { ...custom.settings.menu, pages: custom.pages } : null,
			data.user.roles,
		),
	);
	// The palette lists exactly what the sidebar lists, because it reads the
	// same tree.
	const commands = $derived(navCommands(navItems));
	// One brand for the frame, the titles and the icon. A load that sent
	// none, which only a test does, reads the customization itself.
	const brand = $derived(data.brand ?? brandOf(custom?.settings.brand));
	const brandName = $derived(brand.name);
	const brandLogo = $derived(brand.logo_url);
	// The tenant's accent repaints the brand ramp for everything inside the
	// shell, one ramp per theme so the color stays readable on both.
	const tenantAccent = $derived(brand.accent ? accentStyle(brand.accent) : '');

	// One gate for every plugin's page, reached by its URL while its plugin
	// does not run. The page's own reads would answer 404 or 403, and a page
	// that treats a refused read as an empty one would show an empty library
	// with an upload button that fails, so the shell says why in its place.
	const gated = $derived.by(() => {
		const plugin = pagePlugin(page.url.pathname);
		if (plugin === undefined || !notRunning(plugins, plugin)) return undefined;
		return {
			plugin,
			title: pageLabel(page.url.pathname) ?? plugin,
			reason: whyNotRunning(plugin, plugins, data.pluginStatus),
		};
	});
	// A page reads its data again after a write that failed, and the plugin can
	// have stopped since. The page then stays while something on it holds
	// edits, because the notice in its place would take an open drawer and the
	// text typed in it. The next page, and a reload with nothing to lose, get
	// the notice.
	let drawn = '';
	const keptPage = $derived(!!gated && untrack(() => drawn === page.url.pathname && holdsEdits()));
	$effect(() => {
		drawn = gated && !keptPage ? '' : page.url.pathname;
	});
	const section = $derived(adminSection(page.url.pathname, navItems, appName(brand)));

	// The two personal pages each belong to a plugin, so each row shows only
	// while its plugin runs rather than leading to a page with nothing behind it.
	const twoFactor = $derived(runs(plugins, PLUGIN.mfa));
	const remembersDevices = $derived(runs(plugins, PLUGIN.deviceFingerprint));

	// A console carrying a client's own brand stays theirs, so it shows no
	// LyEve release notes and no link to lyeve.com.
	const whatsNew = new WhatsNewReader(RELEASES);

	// Where a header form sends the reader back to. The query is part of it: a
	// list returned to without its filters and its offset is not the screen the
	// reader left.
	const here = $derived(page.url.pathname + page.url.search);

	// The assistant answers every signed-in role, each within its own
	// permissions, while the AI plugin runs. It works on the form the page has
	// open, or the flow the flow editor has open, and the conversation stays
	// while the reader moves between pages.
	const hasAssistant = $derived(runs(plugins, PLUGIN.ai));
	let assistantOpen = $state(false);
	let assistantView = $state<ReturnType<typeof AssistantPanel>>();
	const assistantScreen = provideAssistantScreen(
		() => hasAssistant,
		// The question goes after anything the reader had typed, never over it,
		// and focus goes with it to the message box, where it is sent. Below
		// lg: the drawer has put focus on its first control by then.
		(question) => {
			const typed = assistant.composer.trim();
			assistant.composer = typed ? `${typed}\n\n${question}` : question;
			assistantOpen = true;
			void tick().then(() => assistantView?.focusMessage());
		},
		() => assistantOpen,
	);
	const assistant = new AssistantSession({ form: activeAssistForm, flow: () => assistantScreen.flow });
	const assistantPage = () => pageContext(page);

	let navOpen = $state(false);
	// On a phone the drawer is a modal over the page. A link in it opens its
	// page underneath, so the drawer closes once that navigation completes.
	afterNavigate(() => {
		navOpen = false;
	});

	// What the page under the shell asks of it. The flow editor's focus mode
	// puts the sidebar and the header away while it is open, and a page has
	// no other line to the layout: it cannot see AppShell and the layout's
	// load knows nothing of a toggle the page keeps in the browser.
	const shell = provideShell();

	// What the instance serves and where the license module sends an operator,
	// for any component under the shell that has to say so. The support link
	// is the module's, so a build without one offers none.
	const instance = provideInstance(() => ({ entitlements: data.entitlements, plugins, licensing: data.licensing, roles: data.user.roles }));
	const support = $derived(instance.supportLink());

	// The sidebar is 240px the schema canvas and the content tables would
	// rather have. Remembered per browser in a cookie the layout's load reads,
	// so the server draws the reader's choice and nothing moves at hydration.
	let sidebarCollapsed = $state(untrack(() => data.sidebarCollapsed) ?? false);
	let carried = false;

	/**
	 * Takes a choice stored before the cookie, once, so nobody loses it. The
	 * sidebar can move on that one load.
	 */
	function takeOldChoice(): boolean {
		try {
			const old = localStorage.getItem(OLD_SIDEBAR_KEY);
			localStorage.removeItem(OLD_SIDEBAR_KEY);
			return old === '1';
		} catch {
			// A browser refusing storage has no old choice to carry.
			return false;
		}
	}

	$effect(() => {
		// Read first and unconditionally, so the effect depends on the choice
		// and runs again at every toggle.
		const collapsed = sidebarCollapsed;
		if (!carried) {
			carried = true;
			if (untrack(() => data.sidebarCollapsed) !== null) return;
			if (takeOldChoice()) {
				sidebarCollapsed = true;
				return;
			}
		}
		storeSidebarChoice(collapsed);
	});

	// A separate origin from the instance being administered, like the
	// support link.
	const DOCS_URL = 'https://lyeve.com/docs/';
</script>

<!-- Focus mode puts the sidebar and the header away, so the flow editor has the
     whole window. A rail kept beside it opened over the editor's toolbar and
     palette whenever the pointer rested at the window's edge. The way out stays
     on screen: the editor's back link and its focus toggle, and Go to answers
     Ctrl+K with the header away. Focus mode never writes the reader's own
     collapse choice, so leaving it brings back whatever the reader had. -->
<svelte:window onpageshow={reloadIfRestored} />
<RouteProgress active={!!navigating.to} />

{#snippet assistantPanel()}
	<AssistantPanel
		bind:this={assistantView}
		session={assistant}
		administrator={operator}
		page={assistantPage}
		onclose={() => (assistantOpen = false)}
	/>
{/snippet}

<div class="contents" class:tenant-accent={!!tenantAccent} style={tenantAccent || undefined}>
<AppShell
	{section}
	bind:navOpen
	collapsible
	bind:collapsed={() => sidebarCollapsed || shell.focus, (value) => (sidebarCollapsed = value)}
	headerHidden={shell.focus}
	sidebarLabel="Console sidebar"
	panel={hasAssistant ? assistantPanel : undefined}
	bind:panelOpen={assistantOpen}
	panelLabel="Assistant"
	panelStorageKey="lyeve-console-assistant"
	{commands}
	paletteLabel="Go to"
	paletteNoun={{ one: 'page', other: 'pages' }}
>
	{#snippet brand({ rail })}
		<!-- On the rail the shell centers the mark in the brand row, so the link
		     takes no padding there. The wide row's 8px would push it off center. -->
		<!-- The mark alone is aria-hidden, so on the rail the link would have no
		     name. One fixed name, rather than one per state, keeps it from changing
		     under a reader as the rail opens on focus. -->
		<a
			href="/"
			aria-label="{brandName || 'LyEve'} home"
			class="relative hit-area inline-flex items-center gap-2 rounded-lg py-1 {rail ? '' : 'px-2'}"
		>
			{#if brandLogo}
				<!-- The tenant's own mark. A fixed box keeps a tall or wide logo from
				     pushing the rail's row. Alt is empty because the link is named. -->
				<img src={brandLogo} alt="" class="size-7 shrink-0 rounded object-contain" />
				{#if !rail && brandName}
					<span class="truncate text-sm font-semibold text-fg">{brandName}</span>
				{/if}
			{:else if brandName && !rail}
				<Logo wordmark={false} />
				<span class="truncate text-sm font-semibold text-fg">{brandName}</span>
			{:else}
				<Logo wordmark={!rail} />
			{/if}
		</a>
	{/snippet}

	{#snippet nav({ rail })}
		<!-- The code behind each sidebar link downloads once the link is on
		     screen after a navigation, so the first visit to a page waits only
		     for its data, as every later visit does. Links inside a page keep the
		     hover preload, because a page with many links would queue their
		     downloads ahead of the next click. The wrapper draws no box of its
		     own. -->
		<div class="contents" data-sveltekit-preload-code="viewport">
			<!-- min-h-0 so the nav's own overflow-y-auto has something to scroll
			     against: without it the sections past the fold are unreachable. -->
			<SidebarNav
				items={navItems}
				activePath={page.url.pathname}
				label="Console sections"
				storageKey="lyeve-admin-nav"
				collapsed={rail}
				class="min-h-0 w-full flex-1 px-inline"
			/>
		</div>
	{/snippet}

	{#snippet headerActions()}
		{#if hasAssistant}
			<Button
				variant={assistantOpen ? 'secondary' : 'ghost'}
				size="sm"
				aria-label="Assistant"
				aria-expanded={assistantOpen}
				onclick={() => (assistantOpen = !assistantOpen)}
			>
				<Sparkles size={ICON.sm} aria-hidden="true" />
				<!-- Below xl the header has room for the icon alone, and the
				     button's hint names it. -->
				<span class="hidden xl:inline">Assistant</span>
			</Button>
		{/if}
		<!-- Absent for a session that cannot apply a migration: the engine refuses
		     the write to anyone but an admin, so the control is not offered. -->
		{#if data.migrations}
			<DbStatus pending={data.migrations.pending} items={data.migrations.items} failed={data.migrations.failed} redirectTo={here} />
		{/if}
		<!-- Below sm the page title needs the room. The release notes move into
		     the account menu, and the theme toggle is put away because the
		     menu's Account and appearance page offers the same three choices. -->
		{#if !brandName}
			<WhatsNew reader={whatsNew} />
		{/if}
		<span class="hidden sm:contents"><ThemeToggle /></span>
		<span class="relative flex">
			<AccountMenu name={data.user.email} secondary={rolesLabel(data.user.roles)}>
				<AccountMenuItem href="/admin/settings/account" icon={Settings}>
					Account and appearance
				</AccountMenuItem>
				<!-- The two surfaces that are the signed-in person's own rather than
				     the instance's. Neither has a sidebar row, because the sidebar
				     groups by role and these belong to everybody. Listed here, neither
				     needs its URL typed to be reached. -->
				{#if twoFactor}
					<AccountMenuItem href="/admin/settings/mfa" icon={ShieldCheck}>
						Two-factor authentication
					</AccountMenuItem>
				{/if}
				{#if remembersDevices}
					<AccountMenuItem href="/admin/settings/devices" icon={MonitorSmartphone}>
						Trusted devices
					</AccountMenuItem>
				{/if}
				<!-- The header's What's new button is put away below sm. A form
				     submit closes the menu like any other row, and a dialog submit
				     outside a dialog goes nowhere, so nothing posts. -->
				{#if !brandName}
					<form
						method="dialog"
						class="sm:hidden"
						onsubmit={(event) => {
							event.preventDefault();
							whatsNew.show();
						}}
					>
						<AccountMenuItem type="submit" icon={Megaphone}>
							What's new{#if whatsNew.unseen}<span class="sr-only">, unread releases</span>
								<Indicator tone="brand" size="xs" class="ms-1 align-middle" />
							{/if}
						</AccountMenuItem>
					</form>
				{/if}
				<!-- Another origin, so it opens in its own tab and cannot reach back
				     through window.opener into the admin session. -->
				<AccountMenuItem href={DOCS_URL} icon={BookOpen} target="_blank" rel="noreferrer noopener">
					Documentation
				</AccountMenuItem>
				{#if support}
					<AccountMenuItem href={support.href} icon={LifeBuoy} target="_blank" rel="noreferrer noopener">
						{support.label ?? 'Support'}
					</AccountMenuItem>
				{/if}
				{#snippet footer()}
					<!-- A real post, so signing out survives a page that never hydrated. -->
					<form method="POST" action="/logout">
						<AccountMenuItem type="submit" icon={LogOut}>Sign out</AccountMenuItem>
					</form>
				{/snippet}
			</AccountMenu>
			<!-- Over the avatar's corner on a phone, where the header has no What's
			     new button to carry the dot. The wrapper places it: the Indicator
			     is relative itself, which beat absolute and left the dot in the
			     row, pushed past the header's right edge. -->
			{#if !brandName && whatsNew.unseen}
				<span class="pointer-events-none absolute top-1.5 left-8 flex sm:hidden" aria-hidden="true">
					<Indicator tone="brand" size="xs" />
				</span>
			{/if}
		</span>
	{/snippet}

	{#if plugins.state === 'unread'}
		<!-- A failed read is not an empty install. The engine's own pages stay,
		     and this says why the plugin pages are missing. -->
		<Banner tone="warn">
			{couldNotLoad('the list of running plugins')} The sidebar shows only the built-in pages. Reload the page to try again.
		</Banner>
	{/if}
	{#if gated && !keptPage}
		<PageShell title={gated.title} width="wide">
			<NotRunning level={2} title={gated.title} plugin={gated.plugin} reason={gated.reason} {operator} />
		</PageShell>
	{:else}
		<ConfirmFallback />
		{#if gated}
			<Banner tone="warn">
				This page is no longer available. The text you typed is still here, but it has not been saved. Copy what you
				need before you leave.
			</Banner>
		{/if}
		{@render children()}
	{/if}
</AppShell>
</div>

<!-- The kit's confirm() and every dialog it stacks render through this. Without
     it the calls resolve to nothing and the reader sees no dialog at all. -->
<DialogContainer />
