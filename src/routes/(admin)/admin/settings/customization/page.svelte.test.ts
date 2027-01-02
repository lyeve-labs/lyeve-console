// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

const forms = vi.hoisted(() => ({ submits: new Map<HTMLFormElement, (input: unknown) => unknown>() }));
vi.mock('$app/forms', () => ({
	enhance: (node: HTMLFormElement, submit: (input: unknown) => unknown) => {
		forms.submits.set(node, submit);
		return { destroy: () => forms.submits.delete(node) };
	},
}));

import CustomizationPage from './+page.svelte';
import { headingsRepeatingTab, outlineSkips } from '#lib/test-outline.ts';

afterEach(cleanup);

const settings = {
	brand: { name: 'Acme', logo_url: '', favicon_url: '', accent: '', welcome: '' },
	menu: { hidden: [], pinned: [], links: [] },
	home_page: '',
};

function props(over: Record<string, unknown> = {}, form: unknown = null) {
	return {
		data: {
			gate: { state: 'ok' },
			entitled: true,
			settings,
			mediaChoices: [],
			user: { roles: ['admin'] },
			...over,
		},
		form,
	} as never;
}

describe('the brand form', () => {
	it("takes the accent through the kit's color field, which draws the color it holds", () => {
		render(CustomizationPage, { props: props({ settings: { ...settings, brand: { ...settings.brand, accent: '#0A7CFF' } } }) });
		const field = document.getElementById('brand-accent') as HTMLInputElement;
		expect(field.getAttribute('name')).toBe('accent');
		const swatch = field.parentElement?.querySelector('span[aria-hidden="true"]') as HTMLElement;
		expect(swatch.style.backgroundColor).not.toBe('');
	});

	it('shows Save pending while the brand write runs', async () => {
		render(CustomizationPage, { props: props() });
		const form = document.querySelector('form[action="?/brand"]') as HTMLFormElement;
		const save = form.querySelector('button[type="submit"]') as HTMLButtonElement;
		const after = (await forms.submits.get(form)?.({})) as (o: unknown) => Promise<void>;
		await Promise.resolve();
		expect(save.getAttribute('aria-busy')).toBe('true');
		await after({ result: { type: 'success' }, update: async () => {} });
		expect(save.getAttribute('aria-busy')).toBeNull();
	});

	it('stops waiting when applying the result throws', async () => {
		render(CustomizationPage, { props: props() });
		const form = document.querySelector('form[action="?/brand"]') as HTMLFormElement;
		const save = form.querySelector('button[type="submit"]') as HTMLButtonElement;
		const after = (await forms.submits.get(form)?.({})) as (o: unknown) => Promise<void>;
		await after({ result: { type: 'error' }, update: async () => { throw new Error('navigation failed'); } }).catch(() => {});
		await Promise.resolve();
		expect(save.getAttribute('aria-busy')).toBeNull();
	});
});

describe('customization when it could not be read', () => {
	it('says the engine did not answer rather than that customization is not enabled', () => {
		const { container } = render(CustomizationPage, {
			props: props({ gate: { state: 'unavailable' }, entitled: false }),
		});
		expect(container.textContent).toContain('so customization did not load');
		expect(screen.queryByTestId('not-enabled')).toBeNull();
	});
});

describe('the brand tab', () => {
	it('opens on the Brand tab of the customization strip', () => {
		render(CustomizationPage, { props: props() });
		expect(screen.getByRole('link', { name: 'Brand' }).getAttribute('aria-current')).toBe('page');
	});
});

/*
 * A logo or tab icon save reruns the load. Reseeding the brand form from it
 * wiped what the form held unsaved, so a new logo took the brand name being
 * typed with it.
 */
describe('unsaved customization edits', () => {
	it('survive a save of another form', async () => {
		const { rerender } = render(CustomizationPage, { props: props() });
		const brandName = document.querySelector('#brand-name') as HTMLInputElement;
		await fireEvent.input(brandName, { target: { value: 'Acme Labs' } });
		await rerender(props({ settings: { ...settings, brand: { ...settings.brand, logo_url: '/api/v1/media/m1/logo.png' } } }, { logoSaved: true }));
		expect((document.querySelector('#brand-name') as HTMLInputElement).value).toBe('Acme Labs');
	});

	// An image card takes its notice from the form result, so a refused save
	// reruns whatever the card derives from its props.
	it.each([
		['its save is refused', () => ({ form: { logoError: 'Use an https address.' } })],
		['another form is saved', () => props({ settings: structuredClone(settings) }, { brandSaved: true })],
	])('keep the typed logo address when %s', async (_, answer) => {
		const { rerender } = render(CustomizationPage, { props: props() });
		const address = document.querySelector('input[name="logo_url"]') as HTMLInputElement;
		await fireEvent.input(address, { target: { value: 'http://cdn.example.com/logo.png' } });
		await rerender(answer() as never);
		expect(address.value).toBe('http://cdn.example.com/logo.png');
	});

	it('follow the stored logo address once a save changes it', async () => {
		const { rerender } = render(CustomizationPage, { props: props() });
		const address = document.querySelector('input[name="logo_url"]') as HTMLInputElement;
		await fireEvent.input(address, { target: { value: 'https://cdn.example.com/draft.png' } });
		await rerender(props({ settings: { ...settings, brand: { ...settings.brand, logo_url: 'https://cdn.example.com/stored.png' } } }, { logoSaved: true }));
		expect(address.value).toBe('https://cdn.example.com/stored.png');
	});

	it('follow the brand once a brand save stores a new one', async () => {
		const { rerender } = render(CustomizationPage, { props: props() });
		await fireEvent.input(document.querySelector('#brand-name') as HTMLInputElement, { target: { value: 'Draft' } });
		await rerender(props({ settings: { ...settings, brand: { ...settings.brand, name: 'Stored' } } }, { brandSaved: true }));
		expect((document.querySelector('#brand-name') as HTMLInputElement).value).toBe('Stored');
	});
});

// A heading list that jumps from h1 to h3 reads to a screen reader as a
// missing section.
describe('heading outline', () => {
	it('steps its headings down one level at a time', () => {
		const { container } = render(CustomizationPage, { props: props() });
		expect(outlineSkips(container)).toEqual([]);
	});

	it('steps its headings down one level at a time while the feature is not enabled', () => {
		const { container } = render(CustomizationPage, { props: props({ gate: { state: 'locked', upgradeUrl: '' } }) });
		expect(container.querySelector('[data-testid="not-enabled"]')).toBeTruthy();
		expect(outlineSkips(container)).toEqual([]);
	});
});

describe('the Beta mark', () => {
	it('sits beside the title', () => {
		render(CustomizationPage, { props: props() });
		expect(screen.getByTestId('page-badge').textContent).toContain('Beta');
	});
});

// The tab strip names the open view, so no heading under it says it again.
describe('the open tab', () => {
	it('is named once, by the tab', () => {
		const { container } = render(CustomizationPage, { props: props() });
		expect(headingsRepeatingTab(container)).toEqual([]);
		expect(outlineSkips(container)).toEqual([]);
	});
});
