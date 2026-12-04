import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSourceHandler } from './api.mjs';
import { publish } from './publish.mjs';

const event = {
  routeKey: 'POST /api/v1/knowledge-bases/{baseId}/sources',
  requestContext: { authorizer: { jwt: { claims: { sub: 'ana', token_use: 'access' } } } },
  pathParameters: { baseId: 'manual' },
  headers: { 'idempotency-key': 'retry-0001' },
  body: JSON.stringify({
    name: 'manual.md',
    contentType: 'text/markdown',
    sizeBytes: 4,
    sha256: 'a'.repeat(64),
  }),
};
const context = { sub: 'ana', tenantId: 'demo', knowledgeBaseId: 'manual' };
const db = {
  profile: async () => ({ tenantId: 'demo' }),
  member: async () => ({ status: 'active', role: 'admin' }),
  register: async (ctx, s) => ({ ...s, status: 'awaiting', expiresAt: Date.now() + 300000 }),
  sign: async (s) => ({ url: 'https://example.invalid', fields: { key: s.key } }),
};

test('deriva la clave y la identidad en servidor y conserva la reserva en un reintento', async () => {
  const handle = createSourceHandler(db);
  const first = await handle(event),
    again = await handle(event);
  assert.equal(first.statusCode, 201);
  const { sourceId, upload } = JSON.parse(first.body);
  assert.equal(upload.fields.key, 'sources/demo/manual/' + sourceId + '/original');
  assert.equal(sourceId, JSON.parse(again.body).sourceId);
});
test('rechaza identidad en el cuerpo, ausencia de JWT y lectores', async () => {
  const forged = {
    ...event,
    body: JSON.stringify({ ...JSON.parse(event.body), tenantId: 'ajena' }),
  };
  assert.equal((await createSourceHandler(db)(forged)).statusCode, 400);
  assert.equal((await createSourceHandler(db)({ ...event, requestContext: {} })).statusCode, 401);
  assert.equal(
    (
      await createSourceHandler({
        ...db,
        member: async () => ({ role: 'reader', status: 'active' }),
      })(event)
    ).statusCode,
    403,
  );
});
test('retira únicamente la fuente solicitada de la base verificada', async () => {
  let revoked;
  const repo = {
    ...db,
    revoke: async (ctx, sourceId) => {
      revoked = { ctx, sourceId };
      return { sourceId, status: 'revoked' };
    },
  };
  const request = {
    ...event,
    routeKey: 'DELETE /api/v1/knowledge-bases/{baseId}/sources/{sourceId}',
    pathParameters: { baseId: 'manual', sourceId: 'retirar' },
  };
  assert.equal((await createSourceHandler(repo)(request)).statusCode, 200);
  assert.deepEqual(revoked, { ctx: context, sourceId: 'retirar' });
  assert.equal(
    (
      await createSourceHandler(repo)({
        ...request,
        pathParameters: { ...request.pathParameters, sourceId: '../otra' },
      })
    ).statusCode,
    400,
  );
});
test('publicación concurrente entrega una única transición y conserva la versión documental', async () => {
  let pointer = null,
    index;
  const repo = {
    meta: async () => ({ publishedRevisionId: pointer, sourceEpoch: 1 }),
    source: async () => ({
      sourceId: 'file',
      status: 'ready',
      sizeBytes: 4,
      sourceRevisionId: 'v1',
    }),
    chunks: async () => [{ chunkId: 'p1', text: 'hola', locator: { start: 0, end: 4 } }],
    writeIndex: async (ctx, id, body) => {
      index = JSON.parse(body);
    },
    commit: async (ctx, rev) => {
      if (pointer !== rev.expectedRevisionId) throw Object.assign(new Error(), { status: 409 });
      pointer = rev.revisionId;
    },
  };
  const results = await Promise.allSettled(
    Array.from({ length: 2 }, () =>
      publish(repo, context, { sourceIds: ['file'], expectedRevisionId: null }),
    ),
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(index.chunks[0].sourceRevisionId, 'v1');
  assert.equal(index.chunks[0].tenantId, 'demo');
  await assert.rejects(
    publish(repo, context, { sourceIds: ['file', 'file'], expectedRevisionId: pointer }),
    { status: 400 },
  );
});
