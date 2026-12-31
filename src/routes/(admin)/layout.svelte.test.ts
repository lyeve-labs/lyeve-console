// @vitest-environment jsdom
import { render, cleanup, screen, fireEvent, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tick } from 'svelte';

/**
 * The pathname is what decides which row is current, so a case sets it.
 *
 * `navigating` is here because the shell reads it for the route progress bar.
 * A factory that returns one export makes every other one undefined, and the
 * layout then throws before any assertion runs.
 */
const state = vi.hoisted(() => ({
	page: { url: new URL('http://localhost/admin'), route: { id: null } },
	navigating: { to: null, from: null, type: null },
}));

vi.mock('$app/state', () => state);
const navigation = vi.hoisted(() => ({ after: [] as (() => void)[] }));
vi.mock('$app/navigation', () => ({
	onNavigate: () => {},
	afterNavigate: (fn: () => void) => navigation.after.push(fn),
}));
vi.mock('$app/paths', () => ({ asset: (path: string) => path }));
vi.mock('#lib/api/csrf.ts', () => ({ csrfHeaders: () => ({}) }));
// The build bundles no notes yet, so a case that needs an unseen release adds
// one before the shell mounts.
const notes = vi.hoisted(() => ({ releases: [] as import('#lib/whats-new/notes.ts').Release[] }));
vi.mock('#lib/whats-new/notes.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/whats-new/notes.ts')>()),
	RELEASES: notes.releases,
}));
// Additive, not a replacement. A factory returning one export makes every other
// kit import in the layout undefined, and the shell then fails to render before
// any assertion runs. Toaster alone is stubbed: it mounts a document-level
// portal and starts a timer per toast, neither of which any case here needs.
vi.mock('@lyeve-labs/ui-kit', async (importOriginal) => ({
	...(await importOriginal<typeof import('@lyeve-labs/ui-kit')>()),
	Toaster: (() => {}) as unknown,
}));

import AdminLayout from './+layout.svelte';
import { licensingOf, NO_LICENSING } from '#lib/api/license.ts';
import EmptyChildren from './layout-empty-children.test.svelte';
import UnderRoot from './layout-under-root.test.svelte';
import FormChild from './layout-form-child.test.svelte';
import FocusChild from './layout-focus-child.test.svelte';
import AssistantChild from './layout-assistant-child.test.svelte';

const EDITOR = ['editor'];
const ADMIN = ['admin'];
const SUPER = ['super_admin'];

const data = { user: { email: 'a@b.c', roles: SUPER } };

/** Drive matchMedia, which is what decides mobile from desktop. */
function setViewport(mobile: boolean) {
	const listeners = new Set<(e: MediaQueryListEvent) => void>();
	Object.defineProperty(window, 'matchMedia', {
		writable: true,
		value: () => ({
			matches: mobile,
			addEventListener: (_: string, fn: (e: MediaQueryListEvent) => void) => listeners.add(fn),
			removeEventListener: (_: string, fn: (e: MediaQueryListEvent) => void) => listeners.delete(fn),
		}),
	});
}

/** The viewport and the path have to be settled before the shell mounts. */
async function mount(roles: string[], path = '/admin', mobile = false) {
	setViewport(mobile);
	state.page.url = new URL(`http://localhost${path}`);
	render(AdminLayout, {
		props: { data: { user: { email: 'a@b.c', roles } }, children: EmptyChildren } as never,
	});
	await tick();
}

/** Every label the sidebar offers as a destination. */
function linkNames(): string[] {
	return [...document.querySelectorAll('nav a')].map((a) => a.textContent?.trim() ?? '');
}

function link(name: string): HTMLElement {
	return screen.getByRole('link', { name });
}

beforeEach(() => {
	vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ pending: 0 }) }));
});

afterEach(() => {
	cleanup();
	navigation.after.length = 0;
	vi.unstubAllGlobals();
	// The kit persists which sections a reader opened. Left behind, one case's
	// disclosure decides the next case's tree.
	localStorage.clear();
});

describe('admin shell navigation', () => {
	it('keeps the sidebar reachable and offers no hamburger on a desktop viewport', async () => {
		setViewport(false);
		render(AdminLayout, { props: { data, children: EmptyChildren } as never });
		await tick();

		const aside = document.querySelector('aside') as HTMLElement | null;
		expect(aside).not.toBeNull();
		// The property, not the attribute: inert is a reflected IDL attribute in
		// a browser, and jsdom sets the property without reflecting it.
		expect(aside!.inert, 'desktop sidebar must stay reachable').toBe(false);
		expect(screen.queryByRole('button', { name: /open navigation/i })).toBeNull();
	});

	it('hides the sidebar behind a hamburger on a narrow viewport, and opens it', async () => {
		setViewport(true);
		render(AdminLayout, { props: { data, children: EmptyChildren } as never });
		await tick();

		const aside = document.querySelector('aside') as HTMLElement;
		expect(aside.inert, 'a closed drawer is inert').toBe(true);
		expect(aside.getAttribute('aria-hidden')).toBe('true');

		const button = screen.getByRole('button', { name: /open navigation/i });
		await fireEvent.click(button);

		// Re-queried, not reused. The shell renders the closed sidebar and the
		// open drawer from separate branches, so opening it replaces the element:
		// a held reference reports the state of the one that just left the page.
		const open = document.querySelector('aside') as HTMLElement;
		expect(open.inert, 'an open drawer is reachable').toBe(false);
		expect(open.getAttribute('aria-hidden')).toBeNull();
		expect(document.querySelectorAll('aside'), 'still one aside').toHaveLength(1);
	});
});

describe('admin shell drawer after a navigation', () => {
	// On a phone a sidebar link opens its page under the drawer, which stayed
	// open over the new page until the scrim was tapped.
	it('closes the drawer once a navigation completes', async () => {
		setViewport(true);
		render(AdminLayout, { props: { data, children: EmptyChildren } as never });
		await tick();
		await fireEvent.click(screen.getByRole('button', { name: /open navigation/i }));
		expect((document.querySelector('aside') as HTMLElement).inert).toBe(false);

		for (const fn of navigation.after) fn();
		await tick();

		expect((document.querySelector('aside') as HTMLElement).inert, 'the drawer closed').toBe(true);
	});
});

describe('admin shell landmarks', () => {
	it('leaves one aside in the page, named, so the drawer has one landmark', async () => {
		await mount(SUPER);

		// The kit's SidebarNav renders a nav and no landmark of its own. A second
		// aside would give the drawer two landmarks, and the cases above locate
		// the drawer in strict mode.
		expect(document.querySelectorAll('aside')).toHaveLength(1);
		expect(document.querySelector('aside')?.getAttribute('aria-label')).toBe('Console sidebar');
	});

	it('opens the document with a skip link that reaches the main region', async () => {
		await mount(SUPER);

		const first = document.querySelector('a') as HTMLAnchorElement;
		expect(first.textContent?.trim()).toBe('Skip to content');
		expect(first.getAttribute('href')).toBe('#content');
		expect(document.querySelector('main')?.id).toBe('content');
	});
});

describe('admin shell role gate', () => {
	it('gives an editor the daily destinations the engine answers it and nothing privileged', async () => {
		await mount(EDITOR);

		const names = linkNames();
		expect(names).toContain('Schema builder');
		expect(names).toContain('Reviews');
		// Both open on admin routes, which the engine refuses an editor.
		expect(names).not.toContain('Content');
		expect(names).not.toContain('Media library');
		expect(names).not.toContain('Users');
		expect(names).not.toContain('Audit log');
		expect(names).not.toContain('Tenants');
	});

	it('gives an admin what already happened, but not who may act', async () => {
		await mount(ADMIN);

		const names = linkNames();
		expect(names).toContain('Audit log');
		expect(names).toContain('Plugins');
		expect(names).not.toContain('Users');
		expect(names).not.toContain('API Keys');
		expect(names).not.toContain('Configuration');
	});

	it('gives a super admin the sections the other two tiers do not see', async () => {
		await mount(SUPER);

		const names = linkNames();
		expect(names).toContain('Users');
		expect(names).toContain('Tenants');
		expect(names).toContain('Configuration');
		expect(names).toContain('Audit log');
	});
});

describe('admin shell active row', () => {
	it('marks the active leaf and its section, and not the section as the page', async () => {
		await mount(SUPER, '/admin/settings/permissions');

		const current = [...document.querySelectorAll('[aria-current="page"]')];
		expect(current, 'exactly one row is the page').toHaveLength(1);
		expect(current[0].textContent).toContain('Permissions');

		// The section says "you are somewhere in here" without claiming the page.
		expect(screen.getByRole('button', { name: 'Access' }).getAttribute('aria-current')).toBe('true');

		// A pathname.startsWith(href + '/') rule on every entry would light
		// Settings alongside its own sub-page.
		expect(link('Settings').getAttribute('aria-current')).toBeNull();
	});

	it('does not light a sibling whose href is a prefix of the active one', async () => {
		await mount(SUPER, '/admin/webhooks/incoming');

		expect(link('Incoming webhooks').getAttribute('aria-current')).toBe('page');
		expect(link('Webhooks').getAttribute('aria-current')).toBeNull();
	});

	it('lights Plugins from a plugin detail route', async () => {
		await mount(SUPER, '/admin/plugins/search');

		expect(link('Plugins').getAttribute('aria-current')).toBe('page');
	});

	it('keeps the dashboard off every page but its own', async () => {
		await mount(SUPER, '/admin/content');

		expect(link('Content').getAttribute('aria-current')).toBe('page');
		expect(link('Dashboard').getAttribute('aria-current')).toBeNull();
	});
});

describe('admin shell header', () => {
	it('names a page the sidebar does not list by its own title', async () => {
		await mount(SUPER, '/admin/settings/mfa');

		const crumb = screen.getByText('Settings /').parentElement;
		expect(crumb?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Settings / Two-factor authentication');
	});

	it('hides the trail above the current page on a phone', async () => {
		await mount(SUPER, '/admin/settings/mfa');

		expect(screen.getByText('Settings /').classList).toContain('max-sm:hidden');
	});
});

describe('admin shell mobile drawer', () => {
	it('puts Users on screen the moment the drawer opens', async () => {
		await mount(SUPER, '/admin', true);
		await fireEvent.click(screen.getByRole('button', { name: /open navigation/i }));

		const users = link('Users');
		expect(users.getAttribute('href')).toBe('/admin/users');

		// The kit renders a collapsed section and hides it with a display utility,
		// so the link is in the DOM either way. Users has to be visible with no
		// further interaction, which only holds while the section holding it
		// ships expanded.
		//
		// A section list is the one the disclosure names through aria-controls,
		// so it is the only list here carrying an id. Matching on that rather
		// than on a role keeps this about the shell's own contract.
		const group = users.closest('ul[id]');
		expect(group, 'Users sits inside a section').not.toBeNull();
		expect(group!.className).toContain('flex');
		expect(group!.className).not.toContain('hidden');
	});

	it('announces itself as a modal and closes on Escape', async () => {
		await mount(SUPER, '/admin', true);
		const aside = document.querySelector('aside') as HTMLElement;
		await fireEvent.click(screen.getByRole('button', { name: /open navigation/i }));

		expect(screen.getByRole('dialog', { name: 'Navigation' })).not.toBeNull();

		// A backdrop tap is the pointer's way out. A keyboard has none.
		await fireEvent.keyDown(window, { key: 'Escape' });
		expect(aside.inert, 'Escape closes the drawer').toBe(true);
	});
});

describe('admin shell stored sidebar choice', () => {
	const KEY = 'lyeve-admin-sidebar-collapsed';
	const cookieValue = () => document.cookie.split('; ').find((c) => c.startsWith(`${KEY}=`))?.split('=')[1];
	const toggle = () => screen.getByRole('button', { name: /(Collapse|Expand) navigation/ });

	const forget = () => {
		document.cookie = `${KEY}=; path=/; max-age=0`;
		localStorage.removeItem(KEY);
	};
	beforeEach(forget);
	afterEach(forget);

	it('draws the choice the server read, with no change after hydration', async () => {
		setViewport(false);
		render(AdminLayout, { props: { data: { ...data, sidebarCollapsed: true }, children: EmptyChildren } as never });
		await tick();
		expect(toggle().getAttribute('aria-label')).toBe('Expand navigation');
	});

	it('keeps a toggle in the cookie the server reads', async () => {
		setViewport(false);
		render(AdminLayout, { props: { data: { ...data, sidebarCollapsed: false }, children: EmptyChildren } as never });
		await tick();
		await fireEvent.click(toggle());
		await tick();
		expect(cookieValue()).toBe('1');
		await fireEvent.click(toggle());
		await tick();
		expect(cookieValue()).toBe('0');
	});

	it('carries a choice stored before the cookie over to it once', async () => {
		localStorage.setItem(KEY, '1');
		setViewport(false);
		render(AdminLayout, { props: { data: { ...data, sidebarCollapsed: null }, children: EmptyChildren } as never });
		await tick();
		expect(toggle().getAttribute('aria-label')).toBe('Expand navigation');
		expect(cookieValue()).toBe('1');
		expect(localStorage.getItem(KEY)).toBeNull();
	});
});

describe('admin shell focus mode', () => {
	// The kit keeps a put-away header mounted, its row inert and hidden, so the
	// row can close on its height. Svelte sets inert as a property, which jsdom
	// does not reflect to the attribute.
	const headerAway = () => (document.querySelector('header')?.parentElement?.parentElement as HTMLElement | null)?.inert === true;

	const sidebarAway = () => (document.querySelector('aside') as HTMLElement | null)?.inert === true;

	it('puts the sidebar and the header away when the page asks, and restores the sidebar choice after', async () => {
		setViewport(false);
		render(AdminLayout, { props: { data, children: FocusChild } as never });
		await tick();
		expect(headerAway()).toBe(false);
		expect(sidebarAway()).toBe(false);

		await fireEvent.click(screen.getByTestId('ask-focus'));
		expect(headerAway()).toBe(true);
		// The editor has the whole window: no rail is left beside it to open
		// over its toolbar and palette.
		expect(sidebarAway()).toBe(true);
		expect(screen.queryByTestId('app-rail')).toBeNull();
		// The reader's own preference was never touched.
		expect(document.cookie).not.toContain('lyeve-admin-sidebar-collapsed=1');

		await fireEvent.click(screen.getByTestId('ask-focus'));
		expect(headerAway()).toBe(false);
		expect(sidebarAway()).toBe(false);
	});

	// From md to lg the kit draws the sidebar as the rail by itself.
	const bandViewport = () =>
		Object.defineProperty(window, 'matchMedia', {
			writable: true,
			value: (query: string) => ({
				matches: query === '(min-width: 768px) and (max-width: 1023px)',
				addEventListener() {},
				removeEventListener() {},
			}),
		});

	it('puts the rail the kit draws from md to lg away too, and brings it back after', async () => {
		bandViewport();
		render(AdminLayout, { props: { data, children: FocusChild } as never });
		await tick();
		expect(screen.getByTestId('app-rail')).toBeTruthy();

		await fireEvent.click(screen.getByTestId('ask-focus'));
		expect(sidebarAway()).toBe(true);
		expect(screen.queryByTestId('app-rail')).toBeNull();

		await fireEvent.click(screen.getByTestId('ask-focus'));
		expect(sidebarAway()).toBe(false);
		expect(screen.getByTestId('app-rail')).toBeTruthy();
	});

	it('leaves a sidebar the reader had collapsed collapsed after focus mode, and stores nothing', async () => {
		document.cookie = 'lyeve-admin-sidebar-collapsed=; path=/; max-age=0';
		setViewport(false);
		render(AdminLayout, { props: { data: { ...data, sidebarCollapsed: true }, children: FocusChild } as never });
		await tick();
		const stored = document.cookie;

		await fireEvent.click(screen.getByTestId('ask-focus'));
		await fireEvent.click(screen.getByTestId('ask-focus'));
		expect(sidebarAway()).toBe(true);
		expect(screen.getByRole('button', { name: 'Expand navigation' })).toBeTruthy();
		expect(document.cookie).toBe(stored);
	});

	it('names the home link on the rail, where the wordmark is gone', async () => {
		bandViewport();
		render(AdminLayout, { props: { data, children: FocusChild } as never });
		await tick();
		const rail = screen.getByTestId('app-rail');
		expect(within(rail).getByRole('link', { name: 'LyEve home' }).getAttribute('href')).toBe('/');
	});

	it('keeps the header and its hamburger on a narrow viewport, since the drawer has no other way in', async () => {
		setViewport(true);
		render(AdminLayout, { props: { data, children: FocusChild } as never });
		await tick();
		await fireEvent.click(screen.getByTestId('ask-focus'));
		expect(headerAway()).toBe(false);
		expect(screen.getByRole('button', { name: /open navigation/i })).toBeTruthy();
	});
});

describe('admin shell assistant', () => {
	function mountAsking(running: string[], docked = false) {
		setViewport(false);
		// The shell docks the panel from lg: up, and below it the panel is a modal drawer.
		if (docked) {
			const narrow = window.matchMedia;
			window.matchMedia = ((query: string) => (query === '(min-width: 1024px)' ? { ...narrow(query), matches: true } : narrow(query))) as never;
		}
		state.page.url = new URL('http://localhost/admin/flows/f1');
		render(AdminLayout, {
			props: { data: { ...data, plugins: { state: 'named', running, withheld: [] } }, children: AssistantChild } as never,
		});
	}

	it('opens the panel with the question a page asks, in the message box and not sent', async () => {
		mountAsking(['ai', 'flow']);
		await tick();
		expect(screen.getByTestId('assistant-available').textContent).toBe('yes');
		expect(screen.queryByTestId('assistant-panel')).toBeNull();
		await fireEvent.click(screen.getByTestId('ask-assistant'));
		await tick();
		const message = within(screen.getByTestId('assistant-panel')).getByLabelText('Message') as HTMLTextAreaElement;
		expect(message.value).toBe('Explain the join node.');
		expect(screen.queryByText('Explain the join node.', { selector: '[data-turn="person"]' })).toBeNull();
	});

	it('puts focus in the message box when a page asks, docked beside the page and as a drawer', async () => {
		for (const docked of [true, false]) {
			mountAsking(['ai', 'flow'], docked);
			await tick();
			const asker = screen.getByTestId('ask-assistant');
			asker.focus();
			const focus = vi.spyOn(HTMLElement.prototype, 'focus');
			await fireEvent.click(asker);
			await tick();
			await tick();
			expect(document.activeElement).toBe(within(screen.getByTestId('assistant-panel')).getByLabelText('Message'));
			expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
			focus.mockRestore();
			cleanup();
		}
	});

	it('keeps what the reader had typed and adds the question after it', async () => {
		mountAsking(['ai', 'flow']);
		await tick();
		await fireEvent.click(screen.getByRole('button', { name: 'Assistant' }));
		await tick();
		const message = within(screen.getByTestId('assistant-panel')).getByLabelText('Message') as HTMLTextAreaElement;
		await fireEvent.input(message, { target: { value: 'Draft a welcome flow' } });
		await fireEvent.click(screen.getByTestId('ask-assistant'));
		await tick();
		expect(message.value).toBe('Draft a welcome flow\n\nExplain the join node.');
	});

	it('tells a page there is no panel while the AI plugin does not run', async () => {
		mountAsking(['flow']);
		await tick();
		expect(screen.getByTestId('assistant-available').textContent).toBe('no');
	});
});

describe('admin shell support link', () => {
	function linkNamed(name: string): HTMLAnchorElement | undefined {
		return [...document.querySelectorAll('a')].find((a) => a.textContent?.trim() === name);
	}

	async function mountWith(extra: Record<string, unknown>) {
		setViewport(false);
		state.page.url = new URL('http://localhost/admin');
		render(AdminLayout, {
			props: { data: { user: { email: 'a@b.c', roles: SUPER }, ...extra }, children: EmptyChildren } as never,
		});
		await tick();
	}

	it('offers the support link the license module serves, in its words, in a tab of its own', async () => {
		await mountWith({
			licensing: licensingOf({ links: [{ rel: 'support', label: 'Help', url: 'https://example.test/help' }], renew: false }),
		});
		const link = linkNamed('Help');
		expect(link?.getAttribute('href')).toBe('https://example.test/help');
		expect(link?.getAttribute('target')).toBe('_blank');
	});

	it('offers no support link when no license module serves one', async () => {
		await mountWith({
			entitlements: { plan: '', state: '', features: [], tenant_quota: 0, license_module: false },
			licensing: NO_LICENSING,
		});
		expect(linkNamed('Support')).toBeUndefined();
		cleanup();
		await mount(SUPER);
		expect(linkNamed('Support')).toBeUndefined();
	});
});

describe('admin shell account menu', () => {
	function accountMenu(): HTMLDetailsElement | undefined {
		return [...document.querySelectorAll('details')].find((d) =>
			d.querySelector('summary')?.textContent?.includes('a@b.c'),
		);
	}

	it('names the roles under the email as people read them, not as the engine stores them', async () => {
		await mount(SUPER);
		expect(accountMenu()?.textContent).toContain('super admin');
		expect(accountMenu()?.textContent).not.toContain('super_admin');
		cleanup();
		await mount(['admin', 'editor']);
		expect(accountMenu()?.textContent).toContain('admin, editor');
	});
});

describe('admin shell plugin gate', () => {
	const kernel = { state: 'named', running: [], withheld: [] };

	async function mountWith(path: string, extra: Record<string, unknown>, roles = SUPER) {
		setViewport(false);
		state.page.url = new URL(`http://localhost${path}`);
		render(AdminLayout, {
			props: { data: { user: { email: 'a@b.c', roles }, ...extra }, children: EmptyChildren } as never,
		});
		await tick();
	}

	it('shows why in place of a page whose plugin does not run', async () => {
		await mountWith('/admin/search', { plugins: kernel }, EDITOR);
		expect(screen.queryByTestId('page')).toBeNull();
		expect(screen.getByTestId('not-running').dataset.state).toBe('unexplained');
		expect(screen.getByRole('heading', { name: 'Search', level: 1 })).toBeTruthy();
	});

	describe('on a reload that finds the plugin stopped', () => {
		const serving = { state: 'named', running: ['flow', 'search'], withheld: [] };
		const props = (plugins: unknown) => ({ data: { user: { email: 'a@b.c', roles: SUPER }, plugins }, children: FormChild }) as never;
		const frames = async () => {
			for (let i = 0; i < 3; i++) await new Promise((done) => requestAnimationFrame(done));
		};

		async function reloadedAfter(typed: string) {
			setViewport(false);
			state.page.url = new URL('http://localhost/admin/flows');
			const view = render(AdminLayout, { props: props(serving) });
			await frames();
			await fireEvent.input(screen.getByLabelText('Name'), { target: { value: typed } });
			await view.rerender(props(kernel));
			return view;
		}

		it('keeps the page and the text typed in it, and says the page is gone', async () => {
			const view = await reloadedAfter('Orders');
			expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Orders');
			const banner = screen.getByText(/This page is no longer available/);
			expect(banner.textContent, 'a lost answer may have been a save').not.toMatch(/saved|still here/);
			await view.rerender(props({ ...kernel }));
			expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Orders');
		});

		it('shows why in place of a page with nothing typed', async () => {
			await reloadedAfter('');
			expect(screen.queryByTestId('page-form')).toBeNull();
			expect(screen.getByTestId('not-running').dataset.plugin).toBe('flow');
		});

		it('shows why on the next page, whatever the last one held', async () => {
			const view = await reloadedAfter('Orders');
			state.page.url = new URL('http://localhost/admin/search');
			await view.rerender(props({ ...kernel }));
			expect(screen.queryByTestId('page-form')).toBeNull();
			expect(screen.getByTestId('not-running').dataset.plugin).toBe('search');
		});
	});

	it('heads the reason one level under the page title', async () => {
		await mountWith('/admin/search', { plugins: kernel }, EDITOR);
		expect(screen.getByRole('heading', { name: 'Not running', level: 2 })).toBeTruthy();
	});

	// The tab names the plugin's page and the tenant, as any other page's does.
	it('titles the tab after the page whose plugin does not run', async () => {
		setViewport(false);
		state.page.url = new URL('http://localhost/admin/search');
		const brand = { name: 'Acme Studio', logo_url: '', accent: '', favicon_url: '' };
		(state.page as { data?: unknown }).data = { brand };
		try {
			render(UnderRoot, {
				props: { data: { user: { email: 'a@b.c', roles: EDITOR }, plugins: kernel, brand } } as never,
			});
			await tick();
			expect(screen.getByTestId('not-running')).toBeTruthy();
			expect(document.title).toBe('Search - Acme Studio');
		} finally {
			delete (state.page as { data?: unknown }).data;
		}
	});

	it('gives an operator the reason the status report carries', async () => {
		const pluginStatus = {
			compiled: ['search'],
			entitled: [],
			plugins: [{ name: 'search', compiled: true, entitled: false, requested: true, active: false, phase: 'registered' }],
		};
		await mountWith('/admin/search', { plugins: kernel, pluginStatus });
		expect(screen.getByTestId('not-running').dataset.state).toBe('not-enabled');
		expect(screen.getByTestId('not-enabled')).toBeTruthy();
	});

	it('gates a page below its entry and a page with no row of its own', async () => {
		await mountWith('/admin/flows/abc', { plugins: kernel });
		expect(screen.getByTestId('not-running').dataset.plugin).toBe('flow');
		cleanup();
		await mountWith('/admin/settings/mfa', { plugins: kernel });
		expect(screen.getByTestId('not-running').dataset.plugin).toBe('mfa');
	});

	it('says a page withheld from this tenant was withheld', async () => {
		await mountWith('/admin/media', { plugins: { state: 'named', running: [], withheld: ['media'] } }, EDITOR);
		expect(screen.getByTestId('not-running').dataset.state).toBe('withheld');
	});

	it('renders the page while its plugin runs, and every page the engine owns', async () => {
		await mountWith('/admin/search', { plugins: { state: 'named', running: ['search'], withheld: [] } });
		expect(screen.getByTestId('page')).toBeTruthy();
		cleanup();
		await mountWith('/admin/users', { plugins: kernel });
		expect(screen.getByTestId('page')).toBeTruthy();
		expect(screen.queryByTestId('not-running')).toBeNull();
	});

	it('renders the page when the list could not be read, and says why the menu is short', async () => {
		await mountWith('/admin/search', { plugins: { state: 'unread' } });
		expect(screen.getByTestId('page')).toBeTruthy();
		expect(document.body.textContent).toContain('Could not load the list of running plugins');
		expect(linkNames()).not.toContain('Search');
		expect(linkNames()).toContain('Users');
	});

	it('offers only the engine pages and no plugin row on an engine that runs no plugin', async () => {
		await mountWith('/admin', { plugins: kernel });
		const names = linkNames();
		for (const gone of ['Content', 'Schema builder', 'Flows', 'Media library', 'Search', 'Audit log', 'Permissions']) {
			expect(names, gone).not.toContain(gone);
		}
		for (const kept of ['Dashboard', 'Users', 'Plugins', 'Privacy requests', 'Settings']) {
			expect(names, kept).toContain(kept);
		}
		expect(document.querySelector('a[href="/admin/settings/mfa"]')).toBeNull();
		expect(document.querySelector('a[href="/admin/settings/devices"]')).toBeNull();
	});

	it('offers two-factor and trusted devices while their plugins run', async () => {
		await mountWith('/admin', { plugins: { state: 'named', running: ['mfa', 'device-fingerprint'], withheld: [] } });
		expect(document.querySelector('a[href="/admin/settings/mfa"]')).not.toBeNull();
		expect(document.querySelector('a[href="/admin/settings/devices"]')).not.toBeNull();
	});
});

describe('admin shell sign out', () => {
	it('posts a real form, so it still works on a page that never hydrated', async () => {
		await mount(SUPER);

		const form = document.querySelector('form[action="/logout"]') as HTMLFormElement | null;
		expect(form).not.toBeNull();
		expect(form!.method).toBe('post');

		const submit = form!.querySelector('button[type="submit"]');
		expect(submit, 'a submit button, not a scripted click').not.toBeNull();
		expect(submit!.textContent).toContain('Sign out');
	});
});

// SvelteKit takes each preload setting from the nearest element above a link.
// Without the sidebar's own, the first visit to a page waited for the page's
// code and then its data, while a later visit waited for the data alone. The
// page's links keep the hover preload the body sets.
describe('admin shell code preload', () => {
	it('gives every sidebar link the viewport code preload, and the page none', async () => {
		await mount(SUPER);

		const links = [...document.querySelectorAll('nav[aria-label="Console sections"] a')];
		expect(links.length).toBeGreaterThan(0);
		for (const a of links) {
			const setting = a.closest('[data-sveltekit-preload-code]')?.getAttribute('data-sveltekit-preload-code');
			expect(setting, a.textContent?.trim()).toBe('viewport');
		}
		expect(screen.getByTestId('page').closest('[data-sveltekit-preload-code]')).toBeNull();
	});
});

describe('admin shell release notes', () => {
	// The header's button and the account menu's row, one shown per width.
	const whatsNew = () => screen.queryAllByRole('button', { name: /^What's new/ });
	const menuRow = () => whatsNew().find((b) => b.closest('details'))!;

	afterEach(() => {
		notes.releases.length = 0;
	});

	it('offers What\'s new in the header and in the account menu on the stock brand', async () => {
		await mount(SUPER);
		const [header, row] = whatsNew();
		expect(header.closest('details')).toBeNull();
		expect(row.closest('details')).not.toBeNull();
	});

	it('opens the release notes from the account menu row', async () => {
		await mount(SUPER);
		await fireEvent.click(menuRow());
		expect(screen.getByRole('dialog', { name: "What's new" })).toBeTruthy();
	});

	it('marks an unseen release on the avatar and the menu row, and clears both once opened', async () => {
		notes.releases.push({ product: 'engine', version: '0.66.0', date: '2026-12-15', summary: 'Flows run on a schedule.', items: [] });
		await mount(SUPER);
		const account = document.querySelector('details')!.parentElement!;
		const avatarDot = () => account.querySelector(':scope > [aria-hidden="true"]');
		expect(avatarDot()).not.toBeNull();
		expect(whatsNew().map((b) => b.getAttribute('aria-label') ?? b.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
			"What's new, unread releases",
			"What's new, unread releases",
		]);
		await fireEvent.click(menuRow());
		await tick();
		expect(avatarDot()).toBeNull();
	});

	it('lays the avatar dot over the avatar, out of the header row', async () => {
		notes.releases.push({ product: 'engine', version: '0.66.0', date: '2026-12-15', summary: 'Flows run on a schedule.', items: [] });
		await mount(SUPER);
		const account = document.querySelector('details')!.parentElement!;
		const dot = account.querySelector<HTMLElement>(':scope > :not(details)')!;
		// One element positions the dot. With position: relative beside it, the
		// stylesheet's later rule wins, the dot takes room in the row and its
		// offset carries it past the header's right edge on a phone.
		const classes = dot.className.split(/\s+/);
		expect(classes).toContain('absolute');
		expect(classes).not.toContain('relative');
	});

	it('puts the theme toggle away below sm, where the account page offers the same choice', async () => {
		await mount(SUPER);
		const toggle = screen.getByRole('button', { name: /^Color scheme:/ });
		expect(toggle.closest('.sm\\:contents')?.className).toBe('hidden sm:contents');
		expect(screen.getByRole('link', { name: 'Account and appearance' }).getAttribute('href')).toBe('/admin/settings/account');
	});

	it('hides What\'s new on a console carrying a custom brand', async () => {
		setViewport(false);
		state.page.url = new URL('http://localhost/admin');
		const brand = { name: 'Acme Studio', logo_url: '', accent: '', favicon_url: '' };
		render(AdminLayout, {
			props: { data: { user: { email: 'a@b.c', roles: SUPER }, brand }, children: EmptyChildren } as never,
		});
		await tick();
		expect(screen.getByText('Acme Studio')).toBeTruthy();
		expect(whatsNew()).toHaveLength(0);
	});
});

describe('admin shell palette', () => {
	it('lists what the sidebar lists for the reader and the tenant menu', async () => {
		setViewport(false);
		state.page.url = new URL('http://localhost/admin');
		const customization = {
			entitled: true,
			settings: {
				brand: { name: '', logo_url: '', accent: '', welcome: '', favicon_url: '' },
				menu: { hidden: ['flows'], pinned: [], links: [{ label: 'Team wiki', url: 'https://wiki.example.test' }] },
				home_page: '',
			},
			pages: [],
		};
		render(AdminLayout, {
			props: { data: { user: { email: 'a@b.c', roles: ['viewer'] }, customization }, children: EmptyChildren } as never,
		});
		await tick();

		await fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
		await tick();
		const dialog = screen.getByRole('dialog', { name: 'Go to' });
		// A row is a real link, so its address names the page whatever its label and note read.
		const hrefs = within(dialog)
			.getAllByRole('option')
			.map((row) => (row.closest('a') ?? row.querySelector('a'))?.getAttribute('href'));

		expect(hrefs).toContain('/admin');
		expect(hrefs).toContain('https://wiki.example.test');
		for (const absent of ['/admin/settings/grpc', '/admin/content', '/admin/flows']) {
			expect(hrefs, `${absent} is listed`).not.toContain(absent);
		}
	});

	// The console has a Search page of its own, so a palette called Search
	// would list a row called Search inside a dialog called Search.
	it('names its header button for going to a page, not for search', async () => {
		await mount(SUPER);

		expect(screen.getByRole('button', { name: 'Go to' })).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Search' })).toBeNull();
	});

	it('says no page matches when a query finds nothing', async () => {
		await mount(SUPER);

		await fireEvent.click(screen.getByRole('button', { name: 'Go to' }));
		await tick();
		const dialog = screen.getByRole('dialog', { name: 'Go to' });
		await fireEvent.input(within(dialog).getByRole('combobox'), { target: { value: 'zzqxv' } });
		await tick();

		expect(within(dialog).getByText('No pages match.')).toBeTruthy();
	});
});
