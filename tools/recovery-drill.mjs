import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readIndex, maxIndexBytes } from '../services/retrieval/index.mjs';

export async function recoverPublishedIndex(ctx, versionIds, readVersion) {
  for (const versionId of versionIds) {
    const bytes = await readVersion(versionId);
    try {
      readIndex(bytes, ctx);
    } catch {
      continue;
    }
    return { versionId, bytes };
  }
  throw new Error('Ninguna versión coincide con el ámbito, revisión y checksum del manifiesto.');
}
const stack = 'citatrama-testing';
const run = promisify(execFile);
async function aws(service, action, ...args) {
  try {
    const { stdout } = await run(
      'aws',
      [service, action, ...args, '--region', 'us-east-1', '--output', 'json', '--no-cli-pager'],
      { windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024 },
    );
    return JSON.parse(stdout);
  } catch {
    throw new Error('No se pudo completar la lectura ' + service + '/' + action + ' en testing.');
  }
}
function check(valid, message) {
  if (!valid) throw new Error(message);
}
async function verifyDeployment({ tenantId, knowledgeBaseId, revisionId }) {
  check(
    /^[a-zA-Z0-9_-]{1,80}$/.test(tenantId ?? '') &&
      /^pilot-qa-[a-zA-Z0-9_-]{1,72}$/.test(knowledgeBaseId ?? '') &&
      /^[0-9a-f-]{36}$/.test(revisionId ?? ''),
    'Define PILOT_TENANT_A, PILOT_BASE_A y PILOT_REVISION_ID del ensayo sintético.',
  );
  const {
    Stacks: [description],
  } = await aws('cloudformation', 'describe-stacks', '--stack-name', stack);
  check(
    description.StackName === stack &&
      description.Parameters?.some(
        (p) => p.ParameterKey === 'Stage' && p.ParameterValue === 'testing',
      ),
    'El stack no acredita testing.',
  );
  const physical = async (logical) =>
    (
      await aws(
        'cloudformation',
        'describe-stack-resource',
        '--stack-name',
        stack,
        '--logical-resource-id',
        logical,
      )
    ).StackResourceDetail.PhysicalResourceId;
  const [table, bucket] = await Promise.all([
    physical('KnowledgeTable'),
    physical('SourcesBucket'),
  ]);
  const get = async (sk) => {
    const key = { pk: { S: 'TENANT#' + tenantId + '#KB#' + knowledgeBaseId }, sk: { S: sk } };
    return (
      await aws(
        'dynamodb',
        'get-item',
        '--consistent-read',
        '--table-name',
        table,
        '--key',
        JSON.stringify(key),
      )
    ).Item;
  };
  const [meta, record] = await Promise.all([get('META'), get('REVISION#' + revisionId)]);
  const checksum = record?.publishedChecksum?.S;
  check(
    meta?.publishedRevisionId?.S === revisionId &&
      meta?.publishedChecksum?.S === checksum &&
      /^[a-f0-9]{64}$/.test(checksum ?? ''),
    'La revisión registrada no corresponde al puntero publicado.',
  );
  const ids = record.sourceIds?.L;
  check(
    ids?.length === 1 && /^[a-zA-Z0-9_-]{1,80}$/.test(ids[0].S),
    'Se requiere la revisión del ensayo de una sola fuente.',
  );
  const source = await get('SOURCE#' + ids[0].S);
  const hash = createHash('sha256')
    .update('El cartucho sintético de violeta requiere siete minutos de reposo.')
    .digest('hex');
  check(
    source?.sha256?.S === hash && source?.name?.S?.startsWith('ensayo-citatrama-'),
    'La fuente no corresponde al ensayo sintético.',
  );
  const key = ['indexes', tenantId, knowledgeBaseId, revisionId, 'index.json'].join('/');
  const listed = await aws(
    's3api',
    'list-object-versions',
    '--bucket',
    bucket,
    '--prefix',
    key,
    '--max-items',
    '100',
  );
  const candidates = (listed.Versions ?? []).filter(
    (v) => v.Key === key && v.VersionId && v.VersionId !== 'null' && v.Size <= maxIndexBytes,
  );
  const dir = await mkdtemp(join(tmpdir(), 'citatrama-testing-recovery-'));
  const out = join(dir, 'index.json');
  try {
    const ctx = { tenantId, knowledgeBaseId, revisionId, checksum };
    const { versionId, bytes } = await recoverPublishedIndex(
      ctx,
      candidates.map((v) => v.VersionId),
      async (id) => {
        const object = await aws(
          's3api',
          'get-object',
          '--bucket',
          bucket,
          '--key',
          key,
          '--version-id',
          id,
          out,
        );
        check(
          object.VersionId === id && object.ContentLength <= maxIndexBytes,
          'S3 no devolvió la versión solicitada.',
        );
        return readFile(out);
      },
    );
    const chunks = readIndex(bytes, ctx);
    check(
      chunks.length === 1 &&
        chunks[0].sourceId === ids[0].S &&
        chunks[0].sourceRevisionId === source.sourceRevisionId.S &&
        createHash('sha256').update(chunks[0].text).digest('hex') === hash,
      'El índice recuperado no corresponde al documento de ensayo.',
    );
    return { stack, revisionId, versionId, checksum, sourceCount: 1 };
  } finally {
    await rm(out, { force: true });
    await rmdir(dir);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--help'))
    console.log(
      'Ensayo de recuperación de solo lectura en citatrama-testing. AWS CLI, PILOT_TENANT_A, PILOT_BASE_A y PILOT_REVISION_ID. Ver docs/ENSAYO-TESTING.md.',
    );
  else
    try {
      console.log(
        JSON.stringify(
          await verifyDeployment({
            tenantId: process.env.PILOT_TENANT_A,
            knowledgeBaseId: process.env.PILOT_BASE_A,
            revisionId: process.env.PILOT_REVISION_ID,
          }),
        ),
      );
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
}
