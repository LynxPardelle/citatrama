import assert from 'node:assert/strict';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

const isolated = await mkdtemp(join(tmpdir(), 'citatrama-lambda-'));
try {
await cp(new URL('../web/dist/lambda/', import.meta.url), isolated, { recursive: true });
process.env.PUBLIC_ORIGIN = 'https://citatrama.lynxpardelle.com';
const { handler } = await import(pathToFileURL(join(isolated, 'index.mjs')).href);

function request(rawPath, method = 'GET') {
  return handler({ version: '2.0', rawPath, headers: { host: 'example.invalid' }, requestContext: { http: { method } } });
}

const home = await request('/');
assert.equal(home.statusCode, 200);
assert.match(home.body, /<h1[^>]*>[^<]+/);
assert.match(home.body, /CitaTrama/);
assert.match(home.body, /ngh=/);
assert.equal(home.headers['cache-control'], 'no-store');
const bundle = home.body.match(/src="([^"]+\.js)"/)?.[1];
assert.ok(bundle);
const path = '/' + bundle.replace(/^\//, '');
const asset = await request(path);
assert.equal(asset.statusCode, 200);
assert.equal(asset.headers['content-type'], 'text/javascript');
assert.ok(Buffer.from(asset.body, 'base64').length > 100);
assert.equal((await request(path, 'HEAD')).body, '');
assert.equal((await request('/callback')).statusCode, 200);
assert.equal((await request('/api/health')).statusCode, 404);
assert.equal((await request('/absent.js')).statusCode, 404);
assert.equal((await request('/', 'POST')).statusCode, 405);
console.log('SSR, hidratación, callback, recursos y separación de API verificados.');
} finally {
  if (dirname(isolated) === tmpdir()) await rm(isolated, { recursive: true });
}
