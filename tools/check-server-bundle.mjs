// The runtime image carries build/ and no node_modules, so every package the
// server imports has to be inside build/. adapter-node bundles devDependencies
// and leaves dependencies as bare imports for a node_modules it assumes will be
// installed, and Vite keeps plain JavaScript packages external unless told
// otherwise. A server module that imports one of those builds cleanly and then
// fails the first request that loads it, with ERR_MODULE_NOT_FOUND.
//
// This reads the server half of build/ for static imports of a bare package
// name. A Node builtin is fine. A dynamic import is not read, because the
// framework uses it for optional packages it catches the absence of.
//
// It also fails a server file that still carries a source file marker, the
// line an unminified bundle writes above each module it inlines. The server
// build bundles the editors under a commercial license, so an unminified build
// ships their source and its comments in a public image.
//
//   node tools/check-server-bundle.mjs [build-dir]

import { globSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BUILTINS = new Set(builtinModules);

// A statement starts a line or follows a semicolon, because a minified
// module writes its imports one after another with no space between.
const STATIC_IMPORT =
  /(?:^|;)\s*(?:import|export)\s*(?:[^'";]*?\s*from\s*)?['"]([^'"]+)['"]/gm;

const SOURCE_MARKER = /^\s*\/\/ src\//gm;

/** The package a specifier names, or null when it is relative or a builtin. */
export function externalPackage(specifier) {
  if (specifier.startsWith('.') || specifier.startsWith('/')) return null;
  if (specifier.startsWith('node:')) return null;
  if (specifier.startsWith('#')) return null;
  const parts = specifier.split('/');
  const name = specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  return BUILTINS.has(name) ? null : name;
}

/** Every package the source imports statically that it does not carry. */
export function externalImports(source) {
  const found = new Set();
  for (const match of source.matchAll(STATIC_IMPORT)) {
    const name = externalPackage(match[1]);
    if (name) found.add(name);
  }
  return [...found].sort();
}

/** How many source file markers the source carries. */
export function sourceMarkers(source) {
  return source.match(SOURCE_MARKER)?.length ?? 0;
}

/**
 * The server files under dir that import an external package, by file, and
 * the ones that carry source file markers, with their count.
 */
export function scan(dir) {
  const report = {};
  const markers = {};
  const files = globSync('**/*.js', { cwd: dir }).filter((f) => !f.startsWith('client/'));
  for (const file of files) {
    const source = readFileSync(join(dir, file), 'utf8');
    const hits = externalImports(source);
    if (hits.length) report[file] = hits;
    const count = sourceMarkers(source);
    if (count) markers[file] = count;
  }
  return { files: files.length, report, markers };
}

if (process.argv[1] && process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ?? 'build';
  const { files, report, markers } = scan(dir);
  const entries = Object.entries(report).sort();
  for (const [file, hits] of entries) console.error(`${file}: ${hits.join(', ')}`);
  if (files === 0) {
    console.error(`no server files under ${dir}`);
    process.exit(1);
  }
  if (entries.length) {
    console.error(
      `\n${entries.length} of ${files} server files import a package build/ does not carry.` +
        ' Bundle it through ssr.noExternal in vite.config.ts.',
    );
    process.exit(1);
  }
  const marked = Object.entries(markers).sort();
  if (marked.length) {
    const total = marked.reduce((sum, [, count]) => sum + count, 0);
    for (const [file, count] of marked) console.error(`${file}: ${count} source file markers`);
    console.error(
      `\n${marked.length} of ${files} server files carry ${total} source file markers.` +
        ' The server build is not minified. Set build.minify in vite.config.ts.',
    );
    process.exit(1);
  }
  console.log(`${files} server files, every import is inside ${dir}, no source file markers`);
}
