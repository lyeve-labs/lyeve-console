import { describe, expect, it } from 'vitest';
import { curlFor, gateSentence, placeholderPath } from './request-preview';
import type { EndpointDoc } from './reference';

const base: EndpointDoc = { method: 'GET', path: '/api/v1/content/{schema}/{id}', summary: 'Get one', auth: 'bearer' };

describe('request preview', () => {
	it('shows path parameters as placeholders nothing parses', () => {
		expect(placeholderPath('/api/v1/content/{schema}/{id}')).toBe('/api/v1/content/<schema>/<id>');
	});

	// The content API reads an API key from X-API-Key only. A bearer token
	// there is a session JWT, which a key from the API keys page is not.
	it('sends an API key to a content route and a bearer token elsewhere', () => {
		expect(curlFor(base)).toContain(`-H "X-API-Key: $LYEVE_API_KEY"`);
		expect(curlFor(base)).not.toContain('Authorization');
		const admin: EndpointDoc = { ...base, path: '/api/admin/media', auth: 'bearer-or-cookie' };
		expect(curlFor(admin)).toContain(`-H "Authorization: Bearer $LYEVE_TOKEN"`);
		expect(curlFor({ ...admin, auth: 'cookie' })).toContain(`-b "__Host-sys_session=$SESSION"`);
		expect(curlFor({ ...base, auth: 'none' })).not.toContain('-H');
	});

	// Inside single quotes the shell passes $NAME through as text.
	it('leaves every shell variable where the shell expands it', () => {
		for (const auth of ['bearer', 'bearer-or-cookie', 'cookie'] as const) {
			for (const path of [base.path, '/api/admin/media']) {
				for (const line of curlFor({ ...base, path, auth }).split('\n')) {
					expect(line).not.toMatch(/'[^']*\$[A-Z_]+[^']*'/);
				}
			}
		}
	});

	it('sends the example body on a write and nothing on a read', () => {
		const post: EndpointDoc = {
			...base,
			method: 'POST',
			path: '/api/v1/content/{schema}',
			requestBody: { description: 'x', example: '{\n  "title": "Hello",\n  "it\'s": true\n}' },
		};
		const c = curlFor(post, { origin: 'https://cms.example.com/' });
		expect(c).toContain(`curl -X POST 'https://cms.example.com/api/v1/content/<schema>'`);
		expect(c).toContain(`-H 'Content-Type: application/json'`);
		expect(c).toContain(`-d '{"title":"Hello","it'\\''s":true}'`);
		expect(curlFor({ ...base, requestBody: post.requestBody })).not.toContain('-d ');
	});

	it('says who may call it', () => {
		expect(gateSentence({ ...base, auth: 'bearer', roles: ['editor'] })).toBe(
			'An API key, or a bearer token from POST /api/v1/auth/token, with the editor role.',
		);
		expect(gateSentence({ ...base, path: '/api/admin/x', auth: 'bearer' })).toBe('A bearer token from POST /api/v1/auth/token.');
		expect(gateSentence({ ...base, auth: 'none' })).toMatch(/^No credentials/);
	});
});
