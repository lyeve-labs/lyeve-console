// @vitest-environment jsdom
import { render, cleanup, fireEvent, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SubmitFunction } from '$app/forms';

vi.mock('$app/env', () => ({ browser: true }));

/*
 * The submit function is what the delete goes through. enhance awaits it
 * before it sends anything, so capturing it here drives the round trip
 * without the DOM's submit plumbing.
 */
const forms = vi.hoisted(() => ({ submits: new Map<string, SubmitFunction>() }));
vi.mock('$app/forms', () => ({
	enhance: (el: HTMLFormElement, fn?: SubmitFunction) => {
		if (fn) forms.submits.set(el.getAttribute('action') ?? '', fn);
		return { destroy() {} };
	},
}));
const nav = vi.hoisted(() => ({ goto: vi.fn(async () => {}), refreshAll: vi.fn(async () => {}) }));
vi.mock('$app/navigation', () => nav);
const state = vi.hoisted(() => ({ page: { url: new URL('http://localhost/admin/media') } }));
vi.mock('$app/state', () => state);

const kit = vi.hoisted(() => ({ confirm: vi.fn(async () => false), success: vi.fn() }));
vi.mock('@lyeve-labs/ui-kit', async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return {
		...actual,
		confirm: kit.confirm,
		toast: { ...(actual.toast as object), success: kit.success },
	};
});

import MediaPage from './+page.svelte';
import type { PageData } from './$types';
import type { MediaItem } from '#lib/api/media.ts';
import type { Gate } from '#lib/api/gate.ts';
import { MEDIA_VIEW_KEY } from '#lib/components/media/view-preference.ts';
import { IMAGE, ONE_OF_EACH, PDF } from '#lib/components/media/test-support/fixtures.ts';

afterEach(cleanup);
beforeEach(() => {
	vi.clearAllMocks();
	forms.submits.clear();
	kit.confirm.mockResolvedValue(false);
	localStorage.clear();
});

function setup(items: MediaItem[] = ONE_OF_EACH, extra: Partial<PageData> = {}) {
	return render(MediaPage, {
		props: {
			data: {
				items: { ok: true, value: items },
				limit: 60,
				offset: 0,
				total: items.length,
				hasMore: false,
				q: '',
				...extra,
			} as unknown as PageData,
			form: null,
		},
	});
}

function failed(gate: Gate) {
	return render(MediaPage, {
		props: {
			data: { items: { ok: false, gate }, limit: 60, offset: 0, total: null, hasMore: false, q: '' } as unknown as PageData,
			form: null,
		},
	});
}

/** The upload list's row for one file. */
const row = (name: string) =>
	[...screen.getByRole('list', { name: 'Uploads' }).querySelectorAll('li')].find((li) => li.textContent?.includes(name)) as HTMLElement;

const viewSwitch = () => screen.getByRole('radiogroup', { name: 'View' });
const segment = (name: string) => screen.getByRole('radio', { name });

describe('media library views', () => {
	it('opens on the grid when the viewer has chosen nothing', () => {
		setup();
		expect(screen.getByTestId('media-grid')).toBeTruthy();
		expect(screen.queryByTestId('media-list')).toBeNull();
		expect(segment('Grid').getAttribute('aria-checked')).toBe('true');
	});

	it('switches to the list and remembers it for this viewer', async () => {
		setup();
		await fireEvent.click(segment('List'));
		expect(screen.getByTestId('media-list')).toBeTruthy();
		expect(screen.queryByTestId('media-grid')).toBeNull();
		expect(localStorage.getItem(MEDIA_VIEW_KEY)).toBe('list');
	});

	it('opens on the view the viewer chose last time', async () => {
		localStorage.setItem(MEDIA_VIEW_KEY, 'list');
		setup();
		await waitFor(() => expect(screen.getByTestId('media-list')).toBeTruthy());
		expect(segment('List').getAttribute('aria-checked')).toBe('true');
	});

	it('puts the search at the start of the toolbar and the view switch at its end', () => {
		setup();
		const toolbar = screen.getByRole('toolbar', { name: 'Filter media' });
		const search = screen.getByLabelText('Search files');
		expect(toolbar.contains(search)).toBe(true);
		expect(toolbar.contains(viewSwitch())).toBe(true);
		expect(search.compareDocumentPosition(viewSwitch()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect((search.closest('form') as HTMLFormElement).getAttribute('method')).toBe('GET');
		expect(search.getAttribute('name')).toBe('q');
	});

	it('says when nothing matched, and leaves clearing the search to the field', () => {
		setup([], { q: 'nothing' });
		expect(screen.queryByRole('link', { name: 'Clear' })).toBeNull();
		expect(screen.getByRole('button', { name: 'Clear search' })).toBeTruthy();
		expect(screen.getByText('No files match these filters')).toBeTruthy();
		expect(screen.getByRole('link', { name: 'Clear filters' }).getAttribute('href')).toBe('/admin/media');
	});

	it('searches as you type, with no Search button', () => {
		setup([], { q: '' });
		const form = screen.getByLabelText('Search files').closest('form') as HTMLFormElement;
		expect(form.querySelector('button[type="submit"]')).toBeNull();
		expect(form.getAttribute('data-sveltekit-reset')).toBe('false');
	});
});

describe('media library preview', () => {
	it('opens the drawer for the tile that was pressed', async () => {
		setup();
		expect(screen.queryByRole('dialog')).toBeNull();
		const tile = screen
			.getAllByRole('button')
			.find((el) => (el.textContent ?? '').includes('invoice.pdf')) as HTMLElement;
		await fireEvent.click(tile);
		const dialog = screen.getByRole('dialog');
		expect(dialog.textContent).toContain('invoice.pdf');
		expect(dialog.querySelector('[data-testid="media-preview"]')?.getAttribute('data-kind')).toBe('pdf');
	});

	it('opens the drawer from a list row too', async () => {
		localStorage.setItem(MEDIA_VIEW_KEY, 'list');
		setup();
		await waitFor(() => expect(screen.getByTestId('media-list')).toBeTruthy());
		await fireEvent.click(screen.getByRole('button', { name: 'photo.png' }));
		expect(screen.getByRole('dialog').querySelector('img')?.getAttribute('src')).toBe(
			'/api/admin/media/m-image/download'
		);
	});

	it('deletes through the form action once confirmed, then shuts the drawer', async () => {
		kit.confirm.mockResolvedValue(true);
		const { container, rerender } = setup();
		const tile = screen
			.getAllByRole('button')
			.find((el) => (el.textContent ?? '').includes('clip.webm')) as HTMLElement;
		await fireEvent.click(tile);

		const form = document.querySelector('form[action="?/delete"]') as HTMLFormElement;
		expect(form.contains(screen.getByRole('button', { name: 'Delete' }))).toBe(true);
		expect((form.querySelector('[name="id"]') as HTMLInputElement).value).toBe('m-video');

		// The round trip: the action answers, the page reloads without the row.
		const submit = forms.submits.get('?/delete') as SubmitFunction;
		const after = await submit({ formData: new FormData(), cancel: vi.fn() } as never);
		const update = vi.fn(async () => {});
		await (after as (a: unknown) => Promise<void>)({ result: { type: 'success' }, update });
		expect(update).toHaveBeenCalled();
		expect(kit.success).toHaveBeenCalledWith('clip.webm deleted.');
		// The tile that opened the drawer is gone, so focus goes to a control
		// that is still there rather than falling to the page body.
		expect(document.activeElement?.hasAttribute('data-media-upload')).toBe(true);

		await rerender({
			data: { items: { ok: true, value: [IMAGE, PDF] }, limit: 60, offset: 0, total: 2, hasMore: false, q: '' } as unknown as PageData,
			form: null,
		});
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('leaves the file alone when the operator cancels', async () => {
		setup();
		const tile = screen
			.getAllByRole('button')
			.find((el) => (el.textContent ?? '').includes('clip.webm')) as HTMLElement;
		await fireEvent.click(tile);

		const cancel = vi.fn();
		const after = await (forms.submits.get('?/delete') as SubmitFunction)({ formData: new FormData(), cancel } as never);
		expect(kit.confirm).toHaveBeenCalled();
		expect(cancel).toHaveBeenCalled();
		expect(after).toBeUndefined();
		expect(screen.getByRole('dialog')).toBeTruthy();
	});
});

describe('media library upload', () => {
	it('posts each file to the media endpoint and goes to the first page', async () => {
		const fetch = vi.fn(async () => new Response('{}', { status: 201 }));
		vi.stubGlobal('fetch', fetch);
		setup();

		const picker = screen.getByLabelText('Choose files to upload') as HTMLInputElement;
		const file = new File(['x'], 'new.png', { type: 'image/png' });
		Object.defineProperty(picker, 'files', { value: [file], configurable: true });
		await fireEvent.change(picker);

		await waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/admin/media', { refreshAll: true, reset: false }));
		expect(fetch).toHaveBeenCalledTimes(1);
		expect((fetch.mock.calls[0] as unknown[])[0]).toBe('/api/admin/media');
		expect(screen.getByTestId('upload-note').textContent).toBe('new.png uploaded.');
		vi.unstubAllGlobals();
	});

	// The row's state and the read-out say it, so a toast would say it twice.
	it('reads one upload out once', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 201 })));
		setup();
		const note = screen.getByTestId('upload-note');
		const said: string[] = [];
		new MutationObserver(() => note.textContent && said.push(note.textContent)).observe(note, { childList: true, characterData: true, subtree: true });
		const picker = screen.getByLabelText('Choose files to upload') as HTMLInputElement;
		Object.defineProperty(picker, 'files', { value: [new File(['x'], 'once.png', { type: 'image/png' })], configurable: true });
		await fireEvent.change(picker);

		await waitFor(() => expect(nav.goto).toHaveBeenCalled());
		expect(said).toEqual(['once.png uploaded.']);
		expect(kit.success).not.toHaveBeenCalled();
		vi.unstubAllGlobals();
	});
});

describe('an upload whose session ended', () => {
	function pick() {
		const picker = screen.getByLabelText('Choose files to upload') as HTMLInputElement;
		Object.defineProperty(picker, 'files', { value: [new File(['x'], 'new.png', { type: 'image/png' })], configurable: true });
		return fireEvent.change(picker);
	}

	// The console renews the engine's short token only on a request its own
	// server handles, so an upload sent straight to the engine can carry one
	// that lapsed on a live session. Rerunning the loads renews it.
	it('renews the session and sends the file again', async () => {
		const answers = [new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 }), new Response('{}', { status: 201 })];
		const fetch = vi.fn(async () => answers.shift() as Response);
		vi.stubGlobal('fetch', fetch);
		setup();
		await pick();
		await waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/admin/media', { refreshAll: true, reset: false }));
		expect(fetch).toHaveBeenCalledTimes(2);
		expect(nav.refreshAll).toHaveBeenCalledTimes(1);
		expect(nav.goto).toHaveBeenCalledTimes(1);
		expect(nav.goto).toHaveBeenCalledWith('/admin/media', { refreshAll: true, reset: false });
		vi.unstubAllGlobals();
	});

	it('says to sign in again when the renewed upload is refused too', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 })));
		setup();
		await pick();
		await waitFor(() => expect(document.body.textContent).toContain('Your session ended. Sign in again in another tab, then try again here.'));
		expect(nav.goto).not.toHaveBeenCalled();
		expect(document.body.textContent).not.toContain('unauthorized');
		vi.unstubAllGlobals();
	});
});

describe('a refused or failed upload', () => {
	function pick(...names: string[]) {
		const picker = screen.getByLabelText('Choose files to upload') as HTMLInputElement;
		const files = (names.length > 0 ? names : ['new.png']).map((n) => new File(['x'], n, { type: 'image/png' }));
		Object.defineProperty(picker, 'files', { value: files, configurable: true });
		return fireEvent.change(picker);
	}
	const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

	it('relays the reason the engine gave for refusing the file', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => answer(415, { error: 'The file type image/x-icon is not allowed.', code: 'unsupported_media_type' })));
		setup();
		await pick();
		await waitFor(() => expect(document.body.textContent).toContain('The file type image/x-icon is not allowed.'));
		vi.unstubAllGlobals();
	});

	// Only the engine's refusals carry a code. A 4xx body without one, such
	// as a proxy's, is not the engine's sentence.
	it('says it in its own words when a refusal carries no code', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => answer(400, { error: 'invalid multipart form' })));
		setup();
		await pick();
		await waitFor(() => expect(document.body.textContent).toContain('new.png was refused and was not uploaded.'));
		expect(document.body.textContent).not.toContain('invalid multipart');
		vi.unstubAllGlobals();
	});

	it('says a file was too large, with the limit when the refusal states it', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => answer(413, { error: 'Request body exceeds the 10485760 byte limit.' })));
		setup();
		await pick();
		await waitFor(() => expect(document.body.textContent).toContain('new.png is larger than the 10.0 MB limit and was not uploaded.'));
		vi.unstubAllGlobals();
	});

	it('says a file was too large in its own words when a proxy refused it', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => answer(413, { error: 'client intended to send too large body' })));
		setup();
		await pick();
		await waitFor(() => expect(document.body.textContent).toContain('new.png is larger than the upload limit and was not uploaded.'));
		expect(document.body.textContent).not.toContain('client intended');
		vi.unstubAllGlobals();
	});

	it('reads the media limit out of its refusal rather than showing its raw text', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => answer(422, { error: 'file too large: 209715200 bytes (max 104857600)' })));
		setup();
		await pick();
		await waitFor(() => expect(document.body.textContent).toContain('new.png is larger than the 100.0 MB limit and was not uploaded.'));
		expect(document.body.textContent).not.toContain('bytes (max');
		vi.unstubAllGlobals();
	});

	// A 5xx body can carry driver or proxy text, and a proxy's 502 or 504 can
	// arrive after the engine stored the file, so the page names the file and
	// claims nothing it does not know.
	it('keeps the body of a 5xx answer off the page and claims only what it knows', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => answer(503, { error: 'dial tcp 10.0.0.4:5432: connect: connection refused' })));
		setup();
		await pick();
		await waitFor(() => expect(document.body.textContent).toContain('Could not confirm that new.png uploaded. Check the library before you try again.'));
		expect(document.body.textContent).not.toContain('dial tcp');
		expect(document.body.textContent).not.toContain('Nothing was uploaded');
		vi.unstubAllGlobals();
	});

	it('counts the files stored before a later one failed', async () => {
		const answers = [answer(201, {}), answer(502, { error: 'Bad Gateway' })];
		vi.stubGlobal('fetch', vi.fn(async () => answers.shift() as Response));
		setup();
		await pick('first.png', 'second.png');
		await waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/admin/media', { refreshAll: true, reset: false }));
		expect(row('first.png').textContent).toContain('Uploaded');
		expect(row('second.png').textContent).toContain('Could not confirm that second.png uploaded.');
		expect(document.body.textContent).not.toContain('Nothing was uploaded');
		vi.unstubAllGlobals();
	});

	it('sends the files after a failed one', async () => {
		const answers = [answer(415, { error: 'The file type image/x-icon is not allowed.', code: 'unsupported_media_type' }), answer(201, {})];
		const fetch = vi.fn(async () => answers.shift() as Response);
		vi.stubGlobal('fetch', fetch);
		setup();
		await pick('first.png', 'second.png');
		await waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/admin/media', { refreshAll: true, reset: false }));
		expect(fetch).toHaveBeenCalledTimes(2);
		expect(row('first.png').textContent).toContain('Failed');
		expect(row('first.png').textContent).toContain('The file type image/x-icon is not allowed.');
		expect(row('second.png').textContent).toContain('Uploaded');
		vi.unstubAllGlobals();
	});

	it('shows each file waiting, then uploading, one at a time', async () => {
		let release: (r: Response) => void = () => {};
		const fetch = vi.fn(() => new Promise<Response>((r) => (release = r)));
		vi.stubGlobal('fetch', fetch);
		setup();
		await pick('first.png', 'second.png');
		await waitFor(() => expect(row('first.png').textContent).toContain('Uploading'));
		expect(row('second.png').textContent).toContain('Waiting');
		expect(fetch).toHaveBeenCalledTimes(1);

		release(answer(201, {}));
		await waitFor(() => expect(row('second.png').textContent).toContain('Uploading'));
		expect(row('first.png').textContent).toContain('Uploaded');
		release(answer(201, {}));
		await waitFor(() => expect(row('second.png').textContent).toContain('Uploaded'));
		vi.unstubAllGlobals();
	});

	// A refusal the engine sent stored nothing, so sending the file again
	// cannot make a second copy.
	it('sends a refused file again from its Retry', async () => {
		const answers = [answer(429, { error: 'Too many uploads. Try again in a minute.', code: 'rate_limited' }), answer(201, {})];
		const fetch = vi.fn(async () => answers.shift() as Response);
		vi.stubGlobal('fetch', fetch);
		setup();
		await pick('flaky.png');
		await waitFor(() => expect(row('flaky.png').textContent).toContain('Failed'));
		expect(nav.goto).not.toHaveBeenCalled();

		await fireEvent.click(screen.getByRole('button', { name: 'Retry flaky.png' }));

		await waitFor(() => expect(row('flaky.png').textContent).toContain('Uploaded'));
		expect(fetch).toHaveBeenCalledTimes(2);
		expect(screen.queryByRole('button', { name: 'Retry flaky.png' })).toBeNull();
		expect(document.activeElement?.hasAttribute('data-media-upload')).toBe(true);
		expect(nav.goto).toHaveBeenCalledTimes(1);
		vi.unstubAllGlobals();
	});

	// A 5xx or a dropped connection can follow a stored file, so a second
	// send could make a duplicate. The row says to check the library instead.
	it('offers no Retry for a file whose upload is unconfirmed', async () => {
		const answers: (() => Promise<Response>)[] = [async () => answer(502, {}), async () => Promise.reject(new TypeError('Failed to fetch'))];
		vi.stubGlobal('fetch', vi.fn(() => (answers.shift() as () => Promise<Response>)()));
		setup();
		await pick('gateway.png', 'offline.png');
		await waitFor(() => expect(row('offline.png').textContent).toContain('Failed'));
		expect(row('gateway.png').textContent).toContain('Could not confirm that gateway.png uploaded. Check the library before you try again.');
		expect(row('offline.png').textContent).toContain('Could not confirm that offline.png uploaded. Check the library before you try again.');
		expect(screen.queryByRole('button', { name: /^Retry/ })).toBeNull();
		vi.unstubAllGlobals();
	});

	it('reads out each file as it lands', async () => {
		const answers = [answer(201, {}), answer(413, {})];
		vi.stubGlobal('fetch', vi.fn(async () => answers.shift() as Response));
		setup();
		await pick('first.png');
		await waitFor(() => expect(screen.getByTestId('upload-note').textContent).toBe('first.png uploaded.'));
		await pick('big.png');
		await waitFor(() =>
			expect(screen.getByTestId('upload-note').textContent).toBe(
				'big.png failed. big.png is larger than the upload limit and was not uploaded.',
			),
		);
		vi.unstubAllGlobals();
	});

	it('fails the files after one whose session ended, so each can be sent again', async () => {
		const fetch = vi.fn(async () => answer(401, { error: 'unauthorized' }));
		vi.stubGlobal('fetch', fetch);
		setup();
		await pick('first.png', 'second.png');
		await waitFor(() => expect(row('second.png').textContent).toContain('Failed'));
		// The one file and its renewal, and nothing for the file behind it.
		expect(fetch).toHaveBeenCalledTimes(2);
		expect(row('second.png').textContent).toContain('Your session ended.');
		vi.unstubAllGlobals();
	});
});

/**
 * jsdom has neither DataTransfer nor a way to set a file input's files, and
 * the kit's field puts a dropped file on its input through both. This stands
 * in for the browser: the field's own drop handling is tested in a browser in
 * the kit.
 */
function droppable(field: HTMLInputElement): void {
	vi.stubGlobal(
		'DataTransfer',
		class {
			files: File[] = [];
			items = { add: (file: File) => this.files.push(file) };
		},
	);
	Object.defineProperty(field, 'files', { value: null, writable: true, configurable: true });
}

describe('the drop target', () => {
	it('uploads the files dropped on it', async () => {
		const fetch = vi.fn(async () => new Response('{}', { status: 201 }));
		vi.stubGlobal('fetch', fetch);
		setup();
		droppable(screen.getByLabelText('Upload files') as HTMLInputElement);
		const target = screen.getByText(/or drop them here/).closest('label') as HTMLElement;
		await fireEvent.drop(target, { dataTransfer: { files: [new File(['x'], 'dropped.png', { type: 'image/png' })] } });

		await waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/admin/media', { refreshAll: true, reset: false }));
		expect(row('dropped.png').textContent).toContain('Uploaded');
		vi.unstubAllGlobals();
	});

	it('takes the files chosen through its own field, the keyboard path', async () => {
		const fetch = vi.fn(async () => new Response('{}', { status: 201 }));
		vi.stubGlobal('fetch', fetch);
		setup();
		const field = screen.getByLabelText('Upload files') as HTMLInputElement;
		Object.defineProperty(field, 'files', { value: [new File(['x'], 'typed.png', { type: 'image/png' })], configurable: true });
		await fireEvent.change(field);

		await waitFor(() => expect(row('typed.png').textContent).toContain('Uploaded'));
		vi.unstubAllGlobals();
	});

	// A field that keeps its value fires no change for the same file again, and
	// the upload list already names each file, so the field shows no choice.
	it('clears its field, so the same file can be chosen again', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 201 })));
		const reset = vi.spyOn(HTMLFormElement.prototype, 'reset');
		setup();
		const field = screen.getByLabelText('Upload files') as HTMLInputElement;
		Object.defineProperty(field, 'files', { value: [new File(['x'], 'again.png', { type: 'image/png' })], configurable: true });
		await fireEvent.change(field);

		expect(reset.mock.contexts).toContain(field.form);
		expect(screen.queryByRole('button', { name: 'Remove again.png' })).toBeNull();
		reset.mockRestore();
		vi.unstubAllGlobals();
	});
});

describe('media library controls carry a name', () => {
	it('states the default size limit and keeps SVG files out of the picker', () => {
		setup();

		expect(document.body.textContent).toContain('By default a file can be up to 10.0 MB. SVG files are not accepted.');
		const accept = (screen.getByLabelText('Choose files to upload') as HTMLInputElement).accept.split(',');
		expect(accept).not.toContain('image/*');
		expect(accept).toContain('image/png');
		expect(accept.some((type) => type.includes('svg'))).toBe(false);
	});

	it('names the file picker the upload button opens', () => {
		// sr-only hides the picker from the eye and not from a screen reader, so
		// without a label it is reached as a file field with no name at all.
		setup();

		const picker = screen.getByLabelText('Choose files to upload') as HTMLInputElement;
		expect(picker.type).toBe('file');
	});

	it('names the picker on an empty library too', () => {
		setup([]);

		expect(screen.getByLabelText('Choose files to upload')).toBeTruthy();
	});

	it('leaves no control on the page without a name', () => {
		const { container } = setup();

		const unnamed = [...container.querySelectorAll('button, input, a[href]')].filter((el) => {
			// A hidden input is a value, not a control anyone reaches.
			if (el.getAttribute('type') === 'hidden') return false;
			if (el.getAttribute('aria-label') || el.getAttribute('title')) return false;
			if (el.getAttribute('aria-hidden') === 'true') return false;
			const labeled = el.id && container.querySelector(`label[for="${el.id}"]`);
			return !labeled && (el.textContent ?? '').trim() === '';
		});

		expect(unnamed.map((el) => el.outerHTML)).toEqual([]);
	});
});

describe('media library read failures', () => {
	it('says the library could not be read rather than that nothing was uploaded', () => {
		failed({ state: 'unavailable' });
		expect(screen.queryByText('No files yet')).toBeNull();
		expect(screen.getByText(/did not load/)).toBeTruthy();
		expect(screen.getByRole('link', { name: /Try again/ })).toBeTruthy();
	});

	it('offers no upload or import over a library it could not read', () => {
		failed({ state: 'error', message: 'The media library could not be read.' });
		expect(screen.queryByRole('button', { name: /Upload files/ })).toBeNull();
		expect(screen.queryByRole('button', { name: /Import from URL/ })).toBeNull();
		expect(screen.queryByText(/files?$/, { selector: 'p' })).toBeNull();
	});

	it('tells a role the engine refused that it cannot open the library', () => {
		failed({ state: 'forbidden' });
		expect(screen.getByText(/Your role cannot open media library/)).toBeTruthy();
		expect(screen.queryByText('No files yet')).toBeNull();
	});
});

describe('media library failures stay with their file and form', () => {
	function withForm(form: Record<string, unknown>) {
		return render(MediaPage, {
			props: {
				data: { items: { ok: true, value: ONE_OF_EACH }, limit: 60, offset: 0, total: ONE_OF_EACH.length, hasMore: false, q: '' } as unknown as PageData,
				form: form as never,
			},
		});
	}
	const open = async (name: string) => {
		const tile = screen.getAllByRole('button').find((el) => (el.textContent ?? '').includes(name)) as HTMLElement;
		await fireEvent.click(tile);
	};

	it('shows a failed save only in the drawer of the file it was for', async () => {
		withForm({ detailsError: 'Could not save the details. Try again.', detailsId: 'm-video' });
		await open(IMAGE.filename);
		expect(screen.queryByText('Could not save the details. Try again.')).toBeNull();
	});

	it('shows a failed save in its own file drawer', async () => {
		withForm({ detailsError: 'Could not save the details. Try again.', detailsId: IMAGE.id });
		await open(IMAGE.filename);
		expect(screen.getByText('Could not save the details. Try again.')).toBeTruthy();
	});

	it('shows a write that named no file at the top of the page', () => {
		withForm({ error: 'This form is missing its file. Reload the page and try again.' });
		expect(screen.getByText('This form is missing its file. Reload the page and try again.')).toBeTruthy();
	});

	it('shows a failed delete in the drawer the delete was asked from', async () => {
		withForm({ deleteError: 'media is referenced by a content entry', deleteId: IMAGE.id });
		await open(IMAGE.filename);
		expect(screen.getByRole('dialog').textContent).toContain('media is referenced by a content entry');
	});

	it('keeps a failed delete out of another file drawer', async () => {
		withForm({ deleteError: 'media is referenced by a content entry', deleteId: 'm-video' });
		await open(IMAGE.filename);
		expect(screen.queryByText('media is referenced by a content entry')).toBeNull();
	});

	it('leaves the import drawer clean after a failed delete', async () => {
		withForm({ error: 'Failed to delete media' });
		await fireEvent.click(screen.getByRole('button', { name: /Import from URL/ }));
		const importForm = document.querySelector('form#import-form') as HTMLFormElement;
		expect(importForm.textContent).not.toContain('Failed to delete media');
	});

	it('states the address rule in the words the imports page uses', async () => {
		withForm({});
		await fireEvent.click(screen.getByRole('button', { name: /Import from URL/ }));
		const drawer = document.querySelector('[role="dialog"]') as HTMLElement;
		expect(drawer.textContent).toContain('Private and internal addresses are not allowed.');
	});
});

