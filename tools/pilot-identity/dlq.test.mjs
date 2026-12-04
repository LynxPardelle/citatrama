import test from 'node:test';
import assert from 'node:assert/strict';
import { counts, matchEvent, ownMove, readMoveCount } from './dlq.mjs';
const ctx = {
  account: '000000000000',
  bucket: 'pruebas',
  key: 'sources/org/base/uno/original',
  version: 'v1',
  srcArn: 'src',
  deadArn: 'dead',
};
test('COMPLETED anticipado no interrumpe el ensayo y un contador ausente no se presenta como evidencia', async () => {
  const done = (n) => ({ Status: 'COMPLETED', ApproximateNumberOfMessagesMoved: n });
  const later = [done(0), done(1)];
  assert.equal(
    await readMoveCount(
      done(undefined),
      async () => later.shift(),
      async () => {},
      2,
    ),
    1,
  );
  assert.equal(
    await readMoveCount(
      done(0),
      async () => done(undefined),
      async () => {},
      2,
    ),
    null,
  );
  await assert.rejects(
    readMoveCount(
      done(2),
      async () => done(2),
      async () => {},
    ),
    /Otro mensaje/,
  );
});
test('sólo el evento de la versión y cuenta del ensayo permite pasar al redrive', () => {
  const event = {
    source: 'aws.s3',
    region: 'us-east-1',
    account: ctx.account,
    'detail-type': 'Object Created',
    detail: { bucket: { name: ctx.bucket }, object: { key: ctx.key, 'version-id': 'v1' } },
  };
  assert.equal(matchEvent(JSON.stringify(event), ctx), true);
  for (const overrides of [
    { key: 'otro' },
    { version: 'v2' },
    { bucket: 'otro' },
    { account: '111111111111' },
  ])
    assert.equal(matchEvent(JSON.stringify(event), { ...ctx, ...overrides }), false);
  assert.equal(counts({})[0] !== 0, true);
});
test('la tarea completada pierde TaskHandle; se distingue a partir de los movimientos previos y los dos ARN', () => {
  const old = {
    StartedTimestamp: 1,
    SourceArn: 'dead',
    DestinationArn: 'src',
    Status: 'COMPLETED',
  };
  const complete = { ...old, StartedTimestamp: 2 };
  assert.equal(ownMove([old, complete], new Set([1]), 'handle', ctx), complete);
  assert.throws(() =>
    ownMove([{ ...complete, TaskHandle: 'foreign' }], new Set([1]), 'handle', ctx),
  );
  assert.throws(() =>
    ownMove([complete, { ...complete, StartedTimestamp: 3 }], new Set([1]), 'handle', ctx),
  );
});
