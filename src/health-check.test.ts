import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const dockerfile = readFileSync(resolve(process.cwd(), 'Dockerfile'), 'utf8');
const runtime = dockerfile.slice(dockerfile.lastIndexOf('\nFROM '));
const probe = /^HEALTHCHECK (?:.*\\\n)*.*?CMD (.+)$/m.exec(runtime)?.[1] ?? '';

/** The address the image's probe asks for, run by a shell as Docker runs it. */
function probed(port: string): string {
	const script = `wget() { for last; do :; done; echo "$last"; }; ${probe}`;
	return execFileSync('/bin/sh', ['-c', script], { env: { PORT: port }, encoding: 'utf8' }).trim();
}

describe('the image health check', () => {
	it('asks the port the console listens on', () => {
		const set = /^ENV PORT=(\d+)$/m.exec(runtime);
		expect(set, 'the runtime stage sets PORT').not.toBeNull();
		expect(probed(set![1])).toBe(`http://127.0.0.1:${set![1]}/readyz`);
		expect(probed('3000')).toBe('http://127.0.0.1:3000/readyz');
	});
});
