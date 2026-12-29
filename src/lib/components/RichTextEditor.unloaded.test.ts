// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import RichTextEditor from './RichTextEditor.svelte';

vi.mock('@tiptap/core', () => {
	throw new TypeError('Failed to fetch dynamically imported module');
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe('RichTextEditor, when its code does not load', () => {
	it('says so with Reload, and leaves the value as it was', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const props = boundValue();
		const { findByText, getByRole, queryByLabelText } = render(RichTextEditor, { props });
		expect(await findByText('Could not load the text editor. Reload the page to try again. Saving leaves this text as it is.')).toBeTruthy();
		expect(getByRole('button', { name: 'Reload' })).toBeTruthy();
		expect(queryByLabelText('Bold')).toBeNull();
		expect(props.value).toBe('<p>Kept</p>');
	});

	it('promises nothing about text on an empty field', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const { findByText } = render(RichTextEditor, { props: { value: '' } });
		expect(await findByText('Could not load the text editor. Reload the page to try again.')).toBeTruthy();
	});
});

/** Props whose value a binding would write back to. */
function boundValue() {
	let value = '<p>Kept</p>';
	return {
		get value() {
			return value;
		},
		set value(next: string) {
			value = next;
		},
	};
}
