import { describe, expect, it } from 'vitest';
import { templateNeeds } from './template-needs.ts';

describe('templateNeeds', () => {
	it('words each need in the console words, linking where it is set up', () => {
		expect(
			templateNeeds(['datasource:cloudflare', 'variable:site_url', 'secret:hubspot_token']),
		).toEqual([
			{ text: 'a datasource named cloudflare', href: '/admin/flows/datasources' },
			{ text: 'a variable named site_url', href: '/admin/flows/variables' },
			{ text: 'a secret variable named hubspot_token', href: '/admin/flows/variables' },
		]);
	});

	it('shows nothing for an empty list or an engine that sends no needs', () => {
		expect(templateNeeds([])).toEqual([]);
		expect(templateNeeds(undefined)).toEqual([]);
	});

	// The license badge on the card already says when a template is not
	// enabled, and the card names no paid capability.
	it('skips a capability, an unknown kind and an entry with no name', () => {
		expect(templateNeeds(['capability:example', 'capability:other', 'plugin:search', 'datasource:', 'variable:site_url'])).toEqual([
			{ text: 'a variable named site_url', href: '/admin/flows/variables' },
		]);
	});
});
