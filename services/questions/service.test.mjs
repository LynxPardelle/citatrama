import test from 'node:test';
import assert from 'node:assert/strict';
import { makeHandler } from './service.mjs';
import { citationId } from '../citations/index.mjs';
import { metered, reserveTransaction, settleTransaction, validPolicy } from '../usage/index.mjs';

const context = { tenantId: 'acme', knowledgeBaseId: 'notas', revisionId: 'r1' };
const chunk = {
  ...context,
  sourceId: 's1',
  sourceRevisionId: 'v1',
  chunkId: 'c1',
  status: 'published',
  text: 'La lámpara usa el fusible violeta.',
  locator: { start: 0, end: 33 },
};
const policy = {
  version: 'v1',
  mode: 'extractive',
  maxRequests: 1,
  maxInputTokens: 0,
  maxOutputTokens: 0,
  dailyInputTokens: 0,
  dailyOutputTokens: 0,
  dailyMicroUsd: 0,
  inputMicroUsdPerMillion: 0,
  outputMicroUsdPerMillion: 0,
};
const charge = {
  ...policy,
  mode: 'bedrock',
  modelArn: 'pinned-model',
  maxInputTokens: 100,
  maxOutputTokens: 50,
  dailyInputTokens: 100,
  dailyOutputTokens: 50,
  dailyMicroUsd: 500,
  inputMicroUsdPerMillion: 100000,
  outputMicroUsdPerMillion: 300000,
};
const event = {
  routeKey: 'POST /api/v1/knowledge-bases/{baseId}/questions',
  pathParameters: { baseId: 'notas' },
  requestContext: { authorizer: { jwt: { claims: { sub: 'alice', token_use: 'access' } } } },
  headers: { 'idempotency-key': 'xyz' },
  body: JSON.stringify({ question: '¿Qué fusible usa la lámpara?' }),
};
function fixture(options = {}) {
  const ledger = new Map();
  const io = {
    modelArn: 'pinned-model',
    profile: () => ({ tenantId: 'acme' }),
    member: (tenant, sub, base) =>
      tenant === 'acme' && sub === 'alice' && base === 'notas'
        ? { status: 'active', role: 'reader' }
        : null,
    meta: () => ({ publishedRevisionId: 'r1', publishedChecksum: 'a'.repeat(64) }),
    index: () => [chunk],
    originalUrl: (_ctx, source) => 'https://example.invalid/original/' + source.sourceRevisionId,
    sources: () => new Map([['s1', { status: 'ready', sourceRevisionId: 'v1' }]]),
    policy: () => policy,
    request: (_tenant, key) => ledger.get(key),
    reserve: (_ctx, r, p, h) => {
      if (ledger.has(r.id) || ledger.size >= p.maxRequests) return false;
      ledger.set(r.id, { ...r, state: 'reserved', hold: h });
      return true;
    },
    settle: (_tenant, r, _hold, actual, result) =>
      ledger.set(r.id, { ...r, state: 'done', actual, result }),
    count: () => 40,
    ...options,
  };
  return { io, ledger, handler: makeHandler(io) };
}

test('una única reserva para solicitudes concurrentes, replay y conflicto por contenido', async () => {
  const { handler, ledger } = fixture();
  const [first, second] = await Promise.all([
    handler(event),
    handler({ ...event, headers: { 'idempotency-key': 'other' } }),
  ]);
  assert.deepEqual([first.statusCode, second.statusCode].sort(), [200, 429]);
  assert.equal(ledger.size, 1);
  const key = [...ledger.keys()][0];
  const retry = { ...event, headers: { 'idempotency-key': key } };
  assert.equal(
    JSON.parse((await handler(retry)).body).claims[0].citations[0].citationId,
    citationId(chunk),
  );
  assert.equal((await handler({ ...retry, body: '{"question":"otra"}' })).statusCode, 409);
});

test('no confía en tenant del cliente ni permite membresía ajena', async () => {
  const { handler, ledger } = fixture();
  assert.equal(
    (await handler({ ...event, body: '{"question":"fusible","tenantId":"acme"}' })).statusCode,
    400,
  );
  assert.equal((await handler({ ...event, pathParameters: { baseId: 'otro' } })).statusCode, 403);
  assert.equal((await handler({ ...event, requestContext: {} })).statusCode, 401);
  assert.equal(ledger.size, 0);
});

test('fuente revocada deja de ser visible al reintentar o abrir una cita', async () => {
  const { handler, io } = fixture();
  assert.equal(JSON.parse((await handler(event)).body).status, 'answered');
  const open = {
    ...event,
    routeKey: 'GET /api/v1/knowledge-bases/{baseId}/citations/{citationId}',
    pathParameters: { baseId: 'notas', citationId: citationId(chunk) },
  };
  const opened = JSON.parse((await handler(open)).body);
  assert.equal(opened.text, chunk.text);
  assert.equal(opened.originalUrl, 'https://example.invalid/original/v1');
  io.sources = () => new Map();
  assert.equal(JSON.parse((await handler(event)).body).status, 'abstained');
  assert.equal((await handler(open)).statusCode, 404);
  io.member = () => null;
  assert.equal((await handler(event)).statusCode, 403);
});

test('timeout conserva la reserva máxima y no repite inferencia', async () => {
  let calls = 0;
  const { handler, ledger } = fixture({
    policy: () => charge,
    generate: () => {
      calls++;
      throw new Error('timeout');
    },
  });
  assert.equal((await handler(event)).statusCode, 503);
  assert.deepEqual(ledger.get('xyz').hold, { input: 40, output: 50, money: 19 });
  assert.equal((await handler(event)).statusCode, 202);
  assert.equal(calls, 1);
});

test('revocar una fuente durante generación oculta la respuesta y conserva consumo real', async () => {
  const { handler, io, ledger } = fixture({ policy: () => charge });
  io.generate = () => {
    io.sources = () => new Map();
    const { sourceId, sourceRevisionId, chunkId, text } = chunk;
    return {
      stopReason: 'end_turn',
      usage: { inputTokens: 40, outputTokens: 20 },
      output: {
        message: {
          content: [
            {
              text: JSON.stringify({
                claims: [{ text, citations: [{ sourceId, sourceRevisionId, chunkId, quote: text }] }],
              }),
            },
          ],
        },
      },
    };
  };
  assert.equal(JSON.parse((await handler(event)).body).status, 'abstained');
  assert.deepEqual(ledger.get('xyz').actual, { input: 40, output: 20, money: 10 });
});

test('falta de política, precio o modelo cierra el proveedor; una abstención consume cero tokens', async () => {
  for (const changed of [
    null,
    { ...charge, modelArn: 'otro' },
    { ...charge, inputMicroUsdPerMillion: 0 },
  ]) {
    const { handler, ledger } = fixture({ policy: () => changed });
    assert.equal((await handler(event)).statusCode, 503);
    assert.equal(ledger.size, 0);
  }
  const { handler, ledger } = fixture({ index: () => [], policy: () => charge });
  assert.equal(JSON.parse((await handler(event)).body).status, 'abstained');
  assert.deepEqual(ledger.get('xyz').actual, { input: 0, output: 0, money: 0 });
});

test('el presupuesto se expresa en enteros y los cuatro máximos condicionan una sola transacción', () => {
  const r = { day: '2026-12-03', id: 'xyz', hash: 'hash' };
  assert.equal(validPolicy(charge, 'pinned-model'), true);
  assert.deepEqual(metered(charge, 1, 1), { input: 1, output: 1, money: 1 });
  const hold = metered(charge, 100, 50);
  const [p, request, daily, profile, member, meta, source] = reserveTransaction(
    'T',
    { ...context, subject: 'alice', checksum: 'abc' },
    r,
    charge,
    hold,
    [chunk, chunk],
  );
  assert.match(p.ConditionCheck.ConditionExpression, /#outputMicroUsdPerMillion/);
  assert.equal(request.Put.ConditionExpression, 'attribute_not_exists(pk)');
  assert.equal(daily.Update.ExpressionAttributeValues[':maxrequests'], 0);
  assert.equal(daily.Update.ExpressionAttributeValues[':maxmoney'], 475);
  assert.equal(profile.ConditionCheck.Key.pk, 'SUBJECT#alice');
  assert.equal(member.ConditionCheck.Key.sk, 'KB#notas');
  assert.equal(meta.ConditionCheck.ExpressionAttributeValues[':c'], 'abc');
  assert.equal(source.ConditionCheck.ExpressionAttributeValues[':v'], 'v1');
  // Con 476 ya reservados, el límite pendiente de 475 impide la nueva reserva de 25.
  assert.match(daily.Update.ConditionExpression, /#money <= :maxmoney/);
  assert.equal(reserveTransaction('T', context, r, { ...charge, dailyMicroUsd: 24 }, hold), null);
  assert.throws(() => settleTransaction('T', 'acme', r, hold, { input: 101, output: 0, money: 0 }, {}));
});
