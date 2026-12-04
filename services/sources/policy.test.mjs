import test from 'node:test';
import assert from 'node:assert/strict';
import { S3Client } from '@aws-sdk/client-s3';
import { signedUpload } from './index.mjs';

test('S3 POST firma igualdad de clave, checksum, tipo y tamaño exactos por cinco minutos', async () => {
  const client = new S3Client({
    region: 'us-east-1',
    credentials: { accessKeyId: 'synthetic', secretAccessKey: 'synthetic-only' },
  });
  const source = {
    key: 'sources/example/kb/file/original',
    sizeBytes: 15,
    contentType: 'text/plain',
    sha256: 'a'.repeat(64),
  };
  const started = Date.now();
  const { fields } = await signedUpload(client, 'synthetic-private-bucket', source, 300);
  const policy = JSON.parse(Buffer.from(fields.Policy, 'base64').toString());
  for (const [field, value] of Object.entries({
    key: source.key,
    'Content-Type': source.contentType,
    'x-amz-checksum-algorithm': 'SHA256',
    'x-amz-checksum-sha256': Buffer.from(source.sha256, 'hex').toString('base64'),
  })) {
    assert.equal(fields[field], value);
    assert.ok(policy.conditions.some((condition) => condition[field] === value));
  }
  assert.ok(
    policy.conditions.some(
      (condition) => JSON.stringify(condition) === '["content-length-range",15,15]',
    ),
  );
  assert.ok(
    Date.parse(policy.expiration) > started + 290000 &&
      Date.parse(policy.expiration) <= Date.now() + 300000,
  );
});
