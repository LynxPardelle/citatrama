import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorker, extract } from './worker.mjs';
import { createHash } from 'node:crypto';

const bytes = Buffer.from('Manual sintético.\nConserve el filtro seco.');
const hash = createHash('sha256').update(bytes).digest('hex');
const key = 'sources/demo/manual/file/original';
const obj = (overrides = {}) =>
  JSON.stringify({
    source: 'aws.s3',
    'detail-type': 'Object Created',
    detail: {
      bucket: { name: 'test' },
      object: { key, 'version-id': 'v1', size: bytes.length, ...overrides },
    },
  });
test('extracción mantiene localizadores reproduci­bles y rechaza checksum o codificación erróneos', () => {
  const [c] = extract(bytes, { sizeBytes: bytes.length, sha256: hash });
  assert.equal(c.text, bytes.toString().slice(c.locator.start, c.locator.end));
  assert.throws(() => extract(bytes, { sizeBytes: bytes.length, sha256: '0'.repeat(64) }));
});
test('procesa sólo la versión autorizada una vez y devuelve fallos por mensaje', async () => {
  let state = 'awaiting',
    written = 0;
  const repo = {
    bucket: 'test',
    source: async (c) =>
      c.tenantId === 'demo'
        ? { key, status: state, sizeBytes: bytes.length, sha256: hash }
        : undefined,
    claim: async () => {
      state = 'processing';
      return true;
    },
    read: async (info) => {
      assert.equal(info.version, 'v1');
      return bytes;
    },
    save: async () => {
      written++;
      return { artifactKey: 'k', artifactSha256: hash };
    },
    finish: async () => {
      state = 'ready';
    },
  };
  const handle = createWorker(repo);
  const Records = [
    { messageId: 'first', body: obj() },
    { messageId: 'duplicate', body: obj() },
    { messageId: 'out', body: obj({ key: 'indexes/demo/manual/file' }) },
    { messageId: 'other', body: obj({ key: key.replace('demo', 'other') }) },
    { messageId: 'bad', body: 'broken-json' },
  ];
  assert.deepEqual(await handle({ Records }), { batchItemFailures: [{ itemIdentifier: 'bad' }] });
  assert.equal(written, 1);
});
