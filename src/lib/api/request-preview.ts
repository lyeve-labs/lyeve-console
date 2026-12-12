/**
 * One request a reader can paste, for every documented endpoint: the method,
 * the path with its parameters left as placeholders, the header the gate
 * asks for, and the example body where the engine documents one. It is a
 * preview, not a client: nothing here is sent anywhere.
 */
import type { EndpointDoc } from './reference';

export interface PreviewOptions {
	/** Where the engine answers, for the pasted line. */
	origin?: string;
}

const DEFAULT_ORIGIN = 'http://localhost:3002';

function shellQuote(s: string): string {
	return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** The path with `{name}` parameters shown as `<name>`, which nothing parses. */
export function placeholderPath(path: string): string {
	return path.replace(/\{([^}]+)\}/g, '<$1>');
}

/**
 * The content API reads an API key from X-API-Key only, and takes a bearer
 * token as a session JWT. The admin port refuses a key that holds an admin
 * role and takes an admin token or a JWT as its bearer credential instead.
 */
function takesApiKey(ep: EndpointDoc): boolean {
	return ep.auth === 'bearer' && ep.path.startsWith('/api/v1/');
}

export function curlFor(ep: EndpointDoc, opts: PreviewOptions = {}): string {
	const origin = (opts.origin ?? DEFAULT_ORIGIN).replace(/\/$/, '');
	const lines: string[] = [`curl -X ${ep.method} ${shellQuote(origin + placeholderPath(ep.path))}`];
	// Double quotes, so the shell expands the variable a reader exported.
	switch (ep.auth) {
		case 'bearer':
		case 'bearer-or-cookie':
			lines.push(takesApiKey(ep) ? `-H "X-API-Key: $LYEVE_API_KEY"` : `-H "Authorization: Bearer $LYEVE_TOKEN"`);
			break;
		case 'cookie':
			lines.push(`-b "__Host-sys_session=$SESSION"`);
			break;
		case 'none':
			break;
	}
	if (ep.requestBody?.example && (ep.method === 'POST' || ep.method === 'PUT')) {
		lines.push(`-H 'Content-Type: application/json'`);
		let body = ep.requestBody.example;
		try {
			body = JSON.stringify(JSON.parse(body));
		} catch {
			// Not JSON: the example goes as written.
		}
		lines.push(`-d ${shellQuote(body)}`);
	}
	return lines.join(' \\\n  ');
}

/** What the gate in front of this endpoint asks for, in one sentence. */
export function gateSentence(ep: EndpointDoc): string {
	const who = ep.roles?.length ? ` with the ${ep.roles.join(' or ')} role` : '';
	switch (ep.auth) {
		case 'none':
			return 'No credentials. Anyone who can reach the engine can call it.';
		case 'bearer':
			if (takesApiKey(ep)) return `An API key, or a bearer token from POST /api/v1/auth/token${who ? `,${who}` : ''}.`;
			return `A bearer token from POST /api/v1/auth/token${who}.`;
		case 'cookie':
			return `The admin session cookie${who}.`;
		case 'bearer-or-cookie':
			return `A bearer token or the admin session cookie${who}.`;
	}
}
