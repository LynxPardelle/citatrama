import { cp, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../web/dist/', import.meta.url));
const build = join(root, 'angular');
const output = join(root, 'lambda');
await readFile(join(build, 'server', 'server.mjs'));
await mkdir(output, { recursive: true });
// An incremental build must not ship assets or server chunks from an older revision.
const workspace = await realpath(fileURLToPath(new URL('../', import.meta.url)));
if (relative(workspace, await realpath(output)).replaceAll('\\', '/') !== 'web/dist/lambda') {
  throw new Error('The generated Lambda directory must be inside web/dist.');
}
await rm(output, { recursive: true });
await mkdir(output);
const entries = [];
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff' };
for (const file of await readdir(join(build, 'browser'), { recursive: true, withFileTypes: true })) {
  if (!file.isFile() || !Object.hasOwn(mime, extname(file.name))) continue;
  const path = join(file.parentPath, file.name).slice(join(build, 'browser').length).replaceAll('\\', '/');
  entries.push([path, { type: mime[extname(file.name)], cache: /-[A-Za-z0-9_-]{8}\./.test(file.name)
    ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate' }]);
  const target = join(output, 'browser', path);
  await mkdir(join(target, '..'), { recursive: true });
  await cp(join(file.parentPath, file.name), target);
}
await cp(join(build, 'server'), join(output, 'server'), { recursive: true, filter: path => !path.endsWith('.map') });
await writeFile(join(output, 'assets.mjs'), 'export const assets = new Map(' + JSON.stringify(entries.sort()) + ');\n');
await cp(new URL('../services/web/index.mjs', import.meta.url), join(output, 'index.mjs'));
console.log('Lambda SSR empaquetada en web/dist/lambda');
