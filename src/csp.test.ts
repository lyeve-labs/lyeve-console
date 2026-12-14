import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Read as text, as fonts.test.ts does: importing the config would put it under
// the type check, which types each directive as a list of CSP source keywords.
const viteConfig = readFileSync(resolve(process.cwd(), 'vite.config.ts'), 'utf8');

function directive(name: string): string {
	const found = viteConfig.match(new RegExp(`'${name}': \\[([^\\]]*)\\]`));
	if (!found) throw new Error(`vite.config.ts sets no ${name}`);
	return found[1];
}

describe('console style policy', () => {
	it('allows the style attributes pages render from the server', () => {
		expect(directive('style-src-attr')).toBe("'unsafe-inline'");
	});

	// The console inlines none of its CSS, so no style element is meant to
	// apply, and one injected into a page is refused.
	it('refuses every style element', () => {
		expect(directive('style-src')).not.toContain('unsafe-inline');
		expect(directive('style-src')).not.toMatch(/nonce-|sha\d+-/);
		expect(viteConfig).not.toMatch(/'style-src-elem'/);
	});

	// The email template preview is framed from the console's own route, so
	// its style element applies under that route's policy and not this one.
	it('lets the console frame its own preview route', () => {
		expect(directive('frame-src')).toMatch(/^'self'/);
	});
});
