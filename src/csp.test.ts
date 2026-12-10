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

	// Without the keyword SvelteKit puts a nonce on style-src, and a style
	// element that carries none is refused.
	it('refuses a style element that carries no nonce', () => {
		expect(directive('style-src')).not.toContain('unsafe-inline');
		expect(viteConfig).not.toMatch(/'style-src-elem'/);
	});
});
