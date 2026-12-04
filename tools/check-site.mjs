import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [stage, site] = process.argv.slice(2);
const lanes = JSON.parse(await readFile(new URL('../infra/environments.json', import.meta.url)));
assert.ok(Object.hasOwn(lanes, stage), 'Ambiente desconocido');
const origin = 'https://' + lanes[stage].host;
assert.equal(site, origin, 'El stack debe entregar el dominio exacto del ambiente');

async function get(path, status = 200) {
  const response = await fetch(new URL(path, origin), { redirect: 'error', signal: AbortSignal.timeout(20_000) });
  assert.equal(response.status, status, path);
  return response;
}
const html = await (await get('/')).text();
assert.match(html, /CitaTrama/i);
assert.match(html, /\sngh=/, 'Se esperaba HTML con marcadores de hidratación de Angular SSR');
const asset = html.match(/<script\b[^>]*\bsrc="([^"]+\.js)"/)?.[1];
assert.ok(asset, 'Falta el bundle del navegador');
assert.equal(new URL(asset, origin).origin, origin);
assert.match((await get(asset)).headers.get('content-type'), /javascript/);
const health = await (await get('/api/health')).json();
assert.equal(health.stage, stage);
assert.equal(health.status, 'ok');
assert.equal(health.service, 'citatrama');
const config = await (await get('/api/config')).json();
assert.ok(config.clientId);
assert.equal(new URL(config.issuer).hostname, 'cognito-idp.us-east-1.amazonaws.com');
await get('/api/v1/knowledge-bases/synthetic/sources', 401);
console.log(stage + ': SSR, JavaScript, health, configuración pública e identidad verificados.');
