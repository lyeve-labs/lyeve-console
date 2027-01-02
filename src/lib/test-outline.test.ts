// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { headingsRepeatingTab, outlineSkips } from './test-outline';

function outline(html: string): string[] {
	const root = document.createElement('div');
	root.innerHTML = html;
	return outlineSkips(root);
}

describe('outlineSkips', () => {
	it('reports a step down of more than one level, and allows any step up', () => {
		expect(outline('<h1>Page</h1><h3>Section</h3>')).toEqual(['h1 to h3: Section']);
		expect(outline('<h1>Page</h1><h2>A</h2><h3>B</h3><h2>C</h2>')).toEqual([]);
	});

	it('leaves out a heading the reader cannot reach', () => {
		expect(outline('<h1>Page</h1><div inert><h3>Closed</h3></div><h2>Open</h2>')).toEqual([]);
		expect(outline('<h1>Page</h1><div aria-hidden="true"><h3>Decor</h3></div>')).toEqual([]);
	});

	it('leaves out a heading hidden by the hidden class until a wider screen', () => {
		expect(outline('<h1>Page</h1><h3 class="hidden sm:block">Wide only</h3><h2>Body</h2>')).toEqual([]);
	});
});

describe('headingsRepeatingTab', () => {
	function repeats(html: string): string[] {
		const root = document.createElement('div');
		root.innerHTML = html;
		return headingsRepeatingTab(root);
	}

	it('names a heading that says what the selected tab says, count left out', () => {
		const strip =
			'<div role="tablist"><button role="tab" aria-selected="false">Rules</button><button role="tab" aria-selected="true">Stored <span>3</span></button></div>';
		expect(repeats(`${strip}<h2>Stored</h2>`)).toEqual(['Stored']);
		expect(repeats(`${strip}<h2>Rules</h2><h2>Stored entries</h2>`)).toEqual([]);
	});

	it('reads the current page in a strip of links', () => {
		expect(repeats('<nav><a data-tab="menu" aria-current="page">Menu</a></nav><h2>Menu</h2>')).toEqual(['Menu']);
	});

	it('finds nothing on a page without tabs', () => {
		expect(repeats('<h1>Page</h1><h2>Page</h2>')).toEqual([]);
	});
});
