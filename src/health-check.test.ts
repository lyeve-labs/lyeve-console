import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const dockerfile = readFileSync(resolve(process.cwd(), 'Dockerfile'), 'utf8');
const runtime = dockerfile.slice(dockerfile.lastIndexOf('\nFROM '));
const probe = /^HEALTHCHECK (?:.*\\\n)*.*?CMD (.+)$/m.exec(runtime)?.[1] ?? '';

/** What the image's probe passes to wget, run by a shell as Docker runs it. */
function wgetArgs(env: Record<string, string>): string {
	return execFileSync('/bin/sh', ['-c', `wget() { echo "$*"; }; ${probe}`], { env, encoding: 'utf8' }).trim();
}

/** The address the image's probe asks for. */
function probed(port: string, host?: string): string {
	return wgetArgs({ PORT: port, ...(host === undefined ? {} : { HOST: host }) }).split(' ').at(-1) ?? '';
}

describe('the image health check', () => {
	it('asks the port the console listens on', () => {
		const set = /^ENV PORT=(\d+)$/m.exec(runtime);
		expect(set, 'the runtime stage sets PORT').not.toBeNull();
		expect(probed(set![1])).toBe(`http://127.0.0.1:${set![1]}/readyz`);
		expect(probed('3000')).toBe('http://127.0.0.1:3000/readyz');
	});

	it.each([
		['console', 'console'],
		['172.19.0.11', '172.19.0.11'],
		['fd00::11', '[fd00::11]'],
		['', '127.0.0.1'],
		['0.0.0.0', '127.0.0.1'],
		['::', '127.0.0.1'],
	])('asks the address the console listens on when HOST is "%s"', (host, asked) => {
		expect(probed('3002', host)).toBe(`http://${asked}:3002/readyz`);
	});

	it('never goes through a proxy', () => {
		expect(wgetArgs({ PORT: '3002', http_proxy: 'http://proxy:3128' })).toMatch(/(^| )-Y off /);
	});
});
