import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createWorker } from '../services/ingestion/worker.mjs';
import { recoverPublishedIndex } from './recovery-drill.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
test('tras cinco fallos el mismo mensaje sale de DLQ y una sola versión queda lista', async () => {
  const key = 'sources/ambar/pilot-qa-ambar/file/original',
    version = 'synthetic-version';
  const bytes = Buffer.from('Texto sintético de ensayo.');
  const source = { key, sizeBytes: bytes.length, sha256: sha(bytes), status: 'awaiting' };
  const msg = {
    messageId: 'synthetic',
    body: JSON.stringify({
      source: 'aws.s3',
      'detail-type': 'Object Created',
      detail: {
        bucket: { name: 'synthetic' },
        object: { key, size: bytes.length, 'version-id': version },
      },
    }),
  };
  let clock = 0,
    failures = 5,
    saves = 0,
    completions = 0;
  const handler = createWorker({
    bucket: 'synthetic',
    source: async () => source,
    claim: async (c) => {
      if (source.leaseUntil > clock) return false;
      Object.assign(source, {
        status: 'processing',
        sourceRevisionId: c.version,
        owner: c.owner,
        leaseUntil: clock + 60000,
      });
      return true;
    },
    read: async (c) => {
      assert.equal(c.version, version);
      if (failures-- > 0) throw new Error('synthetic transient I/O');
      return bytes;
    },
    save: async () => {
      saves++;
      return { artifactKey: 'synthetic-key', artifactSha256: sha(bytes) };
    },
    finish: async (c, result) => {
      assert.equal(c.owner, source.owner);
      assert.ok(source.leaseUntil > clock);
      completions++;
      Object.assign(source, result);
    },
  });
  const deadLetters = [];
  for (let attempt = 0; attempt < 5; attempt++) {
    const result = await handler({ Records: [msg] });
    assert.deepEqual(result.batchItemFailures, [{ itemIdentifier: msg.messageId }]);
    if (attempt === 4) deadLetters.push(msg.body);
    clock += 210000;
  }
  assert.equal(completions, 0);
  const redrive = { messageId: 'redriven', body: deadLetters.shift() };
  assert.deepEqual(await handler({ Records: [redrive, { ...redrive, messageId: 'duplicate' }] }), {
    batchItemFailures: [],
  });
  assert.equal(source.sourceRevisionId, version);
  assert.equal(source.status, 'ready');
  assert.equal(saves, 1);
  assert.equal(completions, 1);
});

test('recupera una versión retenida del índice tras corrupción y rechaza cambios de revisión', async () => {
  const ctx = { tenantId: 'ambar', knowledgeBaseId: 'pilot-qa-ambar', revisionId: 'revision' },
    artifact = Buffer.from(JSON.stringify({ ...ctx, chunks: [] })),
    checksum = sha(artifact);
  const read = async (v) => (v === 'damaged' ? Buffer.from('damaged') : artifact);
  const result = await recoverPublishedIndex({ ...ctx, checksum }, ['damaged', 'intact'], read);
  assert.equal(result.versionId, 'intact');
  assert.deepEqual(result.bytes, artifact);
  await assert.rejects(
    recoverPublishedIndex({ ...ctx, checksum, revisionId: 'other' }, ['intact'], read),
  );
  await assert.rejects(
    recoverPublishedIndex({ ...ctx, checksum: '0'.repeat(64) }, ['intact'], read),
  );
});
