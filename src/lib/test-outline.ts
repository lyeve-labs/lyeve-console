/**
 * The heading skips a page's outline holds, for page tests.
 *
 * A screen reader lists a page by its headings, and a jump down by more than
 * one level, such as h1 to h3, reads as a missing section. Going back up any
 * number of levels is fine. Headings inside a closed overlay, an inert subtree
 * or a hidden one are not read, so they are left out. The `hidden` class
 * counts as hidden, because jsdom applies no stylesheet: a heading shown only
 * from a breakpoint up would otherwise read as part of the narrow outline.
 */
export function outlineSkips(root: ParentNode = document.body): string[] {
	const skips: string[] = [];
	let previous = 0;
	for (const heading of root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')) {
		if (heading.closest('[inert], [hidden], [aria-hidden="true"], .hidden')) continue;
		const level = Number(heading.tagName.slice(1));
		if (level > previous + 1) {
			const name = heading.textContent?.trim().replace(/\s+/g, ' ') ?? '';
			skips.push(`h${previous} to h${level}: ${name}`);
		}
		previous = level;
	}
	return skips;
}

/**
 * The headings that only repeat the open tab's name, for page tests.
 *
 * A tab strip already names the open view, so a heading under it with the same
 * words reads the name twice within a few lines. The open tab is the selected
 * one in a tab list, or the current page in a strip of links. Its count badge
 * is not part of its name.
 */
export function headingsRepeatingTab(root: ParentNode = document.body): string[] {
	const tab = root.querySelector<HTMLElement>('[role="tab"][aria-selected="true"], [data-tab][aria-current="page"]');
	if (!tab) return [];
	const own = [...tab.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE);
	const name = own.map((n) => n.textContent ?? '').join('').trim().replace(/\s+/g, ' ').toLowerCase();
	return [...root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')]
		.filter((h) => !h.closest('[inert], [hidden], [aria-hidden="true"], dialog:not([open])'))
		.map((h) => h.textContent?.trim().replace(/\s+/g, ' ') ?? '')
		.filter((text) => text.toLowerCase() === name);
}
