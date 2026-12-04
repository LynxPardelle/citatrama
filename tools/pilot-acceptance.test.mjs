import test from 'node:test';
import assert from 'node:assert/strict';
import { exercise } from './pilot-acceptance.mjs';
import { createSourceHandler } from '../services/sources/api.mjs';
import { createWorker } from '../services/ingestion/worker.mjs';
import { makeHandler } from '../services/questions/service.mjs';
import { readIndex } from '../services/retrieval/index.mjs';

// Los handlers son los de producción. Este transporte local sustituye API Gateway,
// S3, SQS, DynamoDB y los dos sujetos autenticados; no contacta servicios externos.
async function simulate(verifyQuota) {
  const baseA = 'pilot-qa-ambar',
    baseB = 'pilot-qa-jade',
    tokenA = 'test-ana',
    tokenB = 'test-bea';
  const table = new Map(),
    metas = new Map(),
    indexes = new Map(),
    ledger = new Map(),
    objects = new Map();
  const row = (ctx, id) => [ctx.tenantId, ctx.knowledgeBaseId, id].join('/');
  const profile = (sub) => ({ tenantId: sub === 'ana' ? 'ambar' : 'jade', usageRole: 'admin' });
  const member = (tenant, sub, base) =>
    profile(sub).tenantId === tenant && base === 'pilot-qa-' + tenant
      ? { role: 'admin', status: 'active' }
      : null;
  const meta = (ctx) => metas.get(row(ctx, 'meta')) ?? {};
  const source = (ctx, id) => table.get(row(ctx, id));
  const sourceApi = createSourceHandler({
    profile,
    member: (ctx) => member(ctx.tenantId, ctx.sub, ctx.knowledgeBaseId),
    meta,
    source,
    register: async (ctx, s) => {
      const k = row(ctx, s.sourceId);
      if (!table.has(k)) table.set(k, { ...s, status: 'awaiting', expiresAt: Date.now() + 300000 });
      return table.get(k);
    },
    sign: async (s) => ({
      url: 'https://fixture.s3.us-east-1.amazonaws.com',
      fields: { key: s.key },
    }),
    list: async (ctx) => ({
      sources: Array.from(table.entries())
        .filter(([k]) => k.startsWith(row(ctx, '')))
        .map(([, x]) => x),
      publishedRevisionId: meta(ctx).publishedRevisionId ?? null,
      nextCursor: null,
    }),
    chunks: async (_ctx, s) => JSON.parse(objects.get(s.artifactKey)),
    writeIndex: async (ctx, id, body) => indexes.set(row(ctx, id), body),
    commit: async (ctx, r) =>
      metas.set(row(ctx, 'meta'), {
        publishedRevisionId: r.revisionId,
        publishedChecksum: r.publishedChecksum,
      }),
    revoke: async (ctx, id) => {
      source(ctx, id).status = 'revoked';
      return { sourceId: id, status: 'revoked' };
    },
  });
  const worker = createWorker({
    bucket: 'fixture',
    source: (ctx) => source(ctx, ctx.sourceId),
    claim: (ctx) => {
      source(ctx, ctx.sourceId).sourceRevisionId = ctx.version;
      return true;
    },
    read: (ctx) => objects.get(ctx.key),
    save: (ctx, bytes) => {
      const artifactKey = row(ctx, 'chunks');
      objects.set(artifactKey, bytes);
      return { artifactKey };
    },
    finish: (ctx, data) => Object.assign(source(ctx, ctx.sourceId), data),
  });
  const queryApi = makeHandler({
    profile,
    member,
    meta,
    originalUrl: (ctx, cited) => {
      const s = source(ctx, cited.sourceId);
      return (
        'https://fixture.s3.us-east-1.amazonaws.com/' +
        s.key +
        '?versionId=' +
        cited.sourceRevisionId
      );
    },
    index: (ctx, checksum) =>
      readIndex(Buffer.from(indexes.get(row(ctx, ctx.revisionId))), { ...ctx, checksum }),
    sources: (ctx, ids) => new Map(ids.map((id) => [id, source(ctx, id)])),
    request: (_t, id) => ledger.get(id),
    policy: () => ({
      mode: 'extractive',
      version: '1',
      maxRequests: verifyQuota ? 1 : 30,
      dailyInputTokens: 0,
      dailyOutputTokens: 0,
      dailyMicroUsd: 0,
      maxInputTokens: 0,
      maxOutputTokens: 0,
      inputMicroUsdPerMillion: 0,
      outputMicroUsdPerMillion: 0,
    }),
    reserve: (_ctx, r, policy) => {
      if (ledger.size >= policy.maxRequests) return false;
      ledger.set(r.id, { ...r, state: 'reserved' });
      return true;
    },
    settle: (_t, r, _h, _a, result) => ledger.set(r.id, { ...r, state: 'done', result }),
    usage: () => ({ requests: ledger.size }),
  });
  async function request(input, options) {
    const url = new URL(input),
      headers = new Headers(options.headers);
    if (url.hostname === 'fixture.s3.us-east-1.amazonaws.com') {
      assert.equal(headers.has('authorization'), false);
      if (options.method === 'GET') {
        assert.equal(url.searchParams.get('versionId'), 'version-a');
        return new Response(objects.get(url.pathname.slice(1)), {
          headers: { 'x-amz-version-id': 'version-a' },
        });
      }
      const key = options.body.get('key'),
        bytes = Buffer.from(await options.body.get('file').arrayBuffer());
      objects.set(key, bytes);
      assert.deepEqual(
        await worker({
          Records: [
            {
              messageId: 'upload',
              body: JSON.stringify({
                source: 'aws.s3',
                'detail-type': 'Object Created',
                detail: {
                  bucket: { name: 'fixture' },
                  object: { key, size: bytes.length, 'version-id': 'version-a' },
                },
              }),
            },
          ],
        }),
        { batchItemFailures: [] },
      );
      return new Response(null, { status: 204 });
    }
    assert.equal(url.origin, 'https://citatrama-test.lynxpardelle.com');
    if (url.pathname === '/api/health') return Response.json({ status: 'ok', stage: 'testing' });
    const [, , , , baseId, operation, param] = url.pathname.split('/');
    const routeKey =
      options.method +
      ' ' +
      (url.pathname === '/api/v1/usage'
        ? url.pathname
        : '/api/v1/knowledge-bases/{baseId}/' +
          operation +
          (param ? (operation === 'citations' ? '/{citationId}' : '/{sourceId}') : ''));
    const auth = headers.get('authorization');
    assert.ok(auth === 'Bearer ' + tokenA || auth === 'Bearer ' + tokenB);
    const event = {
      routeKey,
      body: options.body,
      headers: Object.fromEntries(headers),
      pathParameters: { baseId, citationId: param, sourceId: param },
      requestContext: {
        authorizer: {
          jwt: {
            claims: { token_use: 'access', sub: auth === 'Bearer ' + tokenA ? 'ana' : 'bea' },
          },
        },
      },
    };
    const fn = operation === 'sources' || operation === 'revisions' ? sourceApi : queryApi;
    const reply = await fn(event);
    return new Response(reply.body, { status: reply.statusCode });
  }
  const result = await exercise({
    baseA,
    baseB,
    tokenA,
    tokenB,
    request,
    verifyQuota,
    sleep: () => Promise.resolve(),
  });
  assert.equal(result.sourceRetired, true);
  assert.equal(ledger.size, 1);
  return result;
}
test('dos organizaciones recorren carga, ingesta, publicación, consulta, cita y retiro', async () => {
  const result = await simulate(false);
  assert.equal(result.quota, undefined);
});
test('otra clave obtiene 429 mientras la original puede reintentar con un único consumo', async () => {
  const { quota } = await simulate(true);
  assert.deepEqual(quota, {
    limit: 1,
    before: 0,
    newKeyHttp: 429,
    replayHttp: 200,
    requestsAfterReplay: 1,
    inputTokens: 0,
    outputTokens: 0,
    microUsd: 0,
  });
});
