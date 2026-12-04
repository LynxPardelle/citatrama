import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { testingServices } from './aws.mjs';
import { site, oauthToken } from './oauth.mjs';
import { createFixtureUser } from './runner.mjs';

const run = promisify(execFile);
const stack = 'citatrama-testing',
  region = 'us-east-1';
const report = (phase, details = {}) =>
  console.log(JSON.stringify({ utc: new Date().toISOString(), phase, ...details }));
class DrillError extends Error {}
function verify(test, message) {
  if (!test) throw new DrillError(message);
}
async function aws(service, op, ...args) {
  try {
    const { stdout } = await run(
      process.platform === 'win32' ? 'aws.exe' : 'aws',
      [
        service,
        op,
        ...args,
        '--region',
        region,
        '--output',
        'json',
        '--no-cli-pager',
        '--no-cli-auto-prompt',
      ],
      {
        windowsHide: true,
        timeout: 35000,
        env: { ...process.env, AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: 'true' },
      },
    );
    return stdout.trim() ? JSON.parse(stdout) : {};
  } catch (error) {
    const code = /An error occurred \(([A-Za-z0-9]+)\)/.exec(error.stderr ?? '')?.[1] ?? 'AWS_CLI';
    throw new DrillError(service + ' ' + op + ' (' + code + ')');
  }
}
const physical = (stackId, id) =>
  aws(
    'cloudformation',
    'describe-stack-resource',
    '--stack-name',
    stackId,
    '--logical-resource-id',
    id,
    '--query',
    'StackResourceDetail.PhysicalResourceId',
  );
const attrs = (url) =>
  aws(
    'sqs',
    'get-queue-attributes',
    '--queue-url',
    url,
    '--attribute-names',
    'All',
    '--query',
    'Attributes',
  );
export const counts = (a) =>
  [
    a.ApproximateNumberOfMessages,
    a.ApproximateNumberOfMessagesNotVisible,
    a.ApproximateNumberOfMessagesDelayed,
  ].map((x) => (x === undefined ? NaN : Number(x)));
const zero = (a) => counts(a).every((n) => n === 0);
export function matchEvent(body, ctx) {
  const e = JSON.parse(body);
  return (
    e.source === 'aws.s3' &&
    e.region === region &&
    e.account === ctx.account &&
    e['detail-type'] === 'Object Created' &&
    e.detail?.bucket?.name === ctx.bucket &&
    e.detail?.object?.key === ctx.key &&
    e.detail?.object?.['version-id'] === ctx.version
  );
}
export function ownMove(tasks, previous, handle, ctx) {
  const match = tasks.filter(
    (t) =>
      !previous.has(t.StartedTimestamp) &&
      t.SourceArn === ctx.deadArn &&
      t.DestinationArn === ctx.srcArn,
  );
  verify(match.length <= 1, 'Más de una tarea de redrive nueva.');
  if (match[0]?.TaskHandle)
    verify(match[0].TaskHandle === handle, 'Otro movimiento usa las colas.');
  return match[0];
}
// COMPLETED puede aparecer antes del contador aproximado de SQS. Nunca inferir una cantidad de cero o null.
export async function readMoveCount(task, read, pause = sleep, retries = 6) {
  for (let i = 0; i <= retries; i++) {
    const n = task?.ApproximateNumberOfMessagesMoved;
    verify(n == null || n === 0 || n === 1, 'Otro mensaje se movió durante el ensayo.');
    if (n === 1) return 1;
    if (i < retries) {
      await pause(5000);
      task = await read();
    }
  }
  return null;
}
async function verifyArtifact(ctx, ready, content) {
  const hash = ready.artifactSha256?.S;
  const expectedPrefix = ctx.key.replace(/^sources\//, 'extracted/').replace(/original$/, '');
  const versionHash = createHash('sha256').update(ctx.version).digest('hex');
  const expectedKey = expectedPrefix + versionHash + '/' + hash + '.json';
  verify(ready.artifactKey?.S === expectedKey, 'Clave de artefacto de otra versión.');
  const dir = await mkdtemp(join(tmpdir(), 'citatrama-dlq-')),
    out = join(dir, 'fragmentos.json');
  try {
    await aws('s3api', 'get-object', '--bucket', ctx.bucket, '--key', expectedKey, out);
    const bytes = await readFile(out);
    verify(
      bytes.length < 8192 && createHash('sha256').update(bytes).digest('hex') === hash,
      'Contenido o checksum del artefacto inesperado.',
    );
    const chunks = JSON.parse(bytes.toString('utf8'));
    verify(
      chunks.length === 1 && chunks[0].text === content,
      'El artefacto no contiene la marca sintética exacta.',
    );
  } finally {
    await rm(out, { force: true });
    await rmdir(dir);
  }
}
async function deletedSince(ctx, start) {
  const points = await aws(
    'cloudwatch',
    'get-metric-statistics',
    '--namespace',
    'AWS/SQS',
    '--metric-name',
    'NumberOfMessagesDeleted',
    '--dimensions',
    'Name=QueueName,Value=' + ctx.srcArn.split(':').at(-1),
    '--start-time',
    start,
    '--end-time',
    new Date().toISOString(),
    '--period',
    '60',
    '--statistics',
    'Sum',
    '--query',
    'Datapoints[].Sum',
  );
  return points.reduce((a, b) => a + b, 0);
}
async function waitFor(ms, delay, f, phase) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const result = await f();
    if (result) return result;
    await sleep(delay);
  }
  throw new DrillError('Tiempo agotado en ' + phase);
}
async function inspect() {
  const s = await aws(
    'cloudformation',
    'describe-stacks',
    '--stack-name',
    stack,
    '--query',
    'Stacks[0]',
  );
  const account = /^arn:aws:cloudformation:us-east-1:(\d{12}):stack\/citatrama-testing\//.exec(
    s.StackId,
  )?.[1];
  verify(
    account &&
      ['CREATE_COMPLETE', 'UPDATE_COMPLETE', 'UPDATE_ROLLBACK_COMPLETE'].includes(s.StackStatus) &&
      s.Parameters.some((p) => p.ParameterKey === 'Stage' && p.ParameterValue === 'testing') &&
      s.Outputs.find((o) => o.OutputKey === 'SiteUrl')?.OutputValue.replace(/\/$/, '') === site,
    'Destino de testing inválido.',
  );
  const [child, table, bucket, pool] = await Promise.all(
    ['SourceService', 'KnowledgeTable', 'SourcesBucket', 'Identity'].map((k) =>
      physical(s.StackId, k),
    ),
  );
  const [q, dead, worker] = await Promise.all(
    ['IngestionQueue', 'DeadLetterQueue', 'IngestionFunction'].map((k) => physical(child, k)),
  );
  const [src, dlq] = await Promise.all([attrs(q), attrs(dead)]);
  verify(zero(src) && zero(dlq), 'Hay mensajes previos o contadores desconocidos.');
  const redrive = JSON.parse(src.RedrivePolicy);
  verify(
    src.VisibilityTimeout === '210' &&
      Number(redrive.maxReceiveCount) === 5 &&
      redrive.deadLetterTargetArn === dlq.QueueArn &&
      src.QueueArn.startsWith('arn:aws:sqs:' + region + ':' + account + ':') &&
      dlq.QueueArn.startsWith('arn:aws:sqs:' + region + ':' + account + ':'),
    'Topología SQS inesperada.',
  );
  const mappings = (arn) =>
    aws(
      'lambda',
      'list-event-source-mappings',
      '--event-source-arn',
      arn,
      '--query',
      'EventSourceMappings[].{arn:FunctionArn,state:State}',
    );
  const [main, deadConsumers, users, moves] = await Promise.all([
    mappings(src.QueueArn),
    mappings(dlq.QueueArn),
    aws(
      'cognito-idp',
      'list-users',
      '--user-pool-id',
      pool,
      '--limit',
      '1',
      '--attributes-to-get',
      'sub',
      '--no-paginate',
      '--query',
      'length(Users)',
    ),
    aws(
      'sqs',
      'list-message-move-tasks',
      '--source-arn',
      dlq.QueueArn,
      '--query',
      'Results[].Status',
    ),
  ]);
  verify(
    main.length === 1 &&
      main[0].arn === 'arn:aws:lambda:' + region + ':' + account + ':function:' + worker &&
      main[0].state === 'Enabled' &&
      !deadConsumers.length &&
      !users &&
      !(moves || []).some((x) => x === 'RUNNING' || x === 'CANCELLING'),
    'El ensayo exige testing exclusivo, pool vacío y consumidores esperados.',
  );
  return {
    stackId: s.StackId,
    account,
    table,
    bucket,
    q,
    dead,
    pool,
    srcArn: src.QueueArn,
    deadArn: dlq.QueueArn,
  };
}
const rowKey = (u, sk) => ({
  pk: { S: 'TENANT#' + u.tenantId + '#KB#' + u.baseId },
  sk: { S: sk },
});
const get = (ctx, key) =>
  aws(
    'dynamodb',
    'get-item',
    '--table-name',
    ctx.table,
    '--consistent-read',
    '--key',
    JSON.stringify(key),
    '--query',
    'Item',
  );
const update = (ctx, key, expression, condition, names, values) =>
  aws(
    'dynamodb',
    'update-item',
    '--table-name',
    ctx.table,
    '--key',
    JSON.stringify(key),
    '--update-expression',
    expression,
    '--condition-expression',
    condition,
    '--expression-attribute-names',
    JSON.stringify(names),
    '--expression-attribute-values',
    JSON.stringify(values),
  );
async function api(u, token, method, suffix = '', body) {
  const res = await fetch(site + '/api/v1/knowledge-bases/' + u.baseId + '/sources' + suffix, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
    headers: {
      Authorization: 'Bearer ' + token,
      ...(body && { 'Content-Type': 'application/json', 'Idempotency-Key': u.runId }),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  verify(res.ok, method + ' sources ' + res.status);
  return res.json();
}
async function drill() {
  const ctx = await inspect(),
    io = await testingServices();
  const runId = randomUUID(),
    u = createFixtureUser('dlq', runId),
    owner = 'qa-' + runId;
  const browser = await chromium.launch({ headless: true });
  const login = async () => {
    const c = await browser.newContext();
    try {
      return await oauthToken(c, io.cfg, u);
    } finally {
      await c.close();
    }
  };
  const content = 'Ensayo de reenvío CitaTrama ' + runId;
  const digest = createHash('sha256').update(content).digest('hex');
  let key,
    sourceId,
    mayHaveUser = false,
    mayHaveGrant = false,
    lease = false;
  const release = () =>
    update(
      ctx,
      key,
      'SET #s=:await REMOVE leaseOwner, leaseUntil',
      '#s=:busy AND leaseOwner=:owner AND attribute_not_exists(sourceRevisionId) AND sha256=:hash',
      { '#s': 'status' },
      {
        ':await': { S: 'awaiting' },
        ':busy': { S: 'processing' },
        ':owner': { S: owner },
        ':hash': { S: digest },
      },
    );
  report('preflight', { runId, stackId: ctx.stackId, tenantId: u.tenantId, baseId: u.baseId });
  try {
    mayHaveUser = true;
    try {
      u.sub = await io.create(u);
    } catch (e) {
      if (['UsernameExistsException', 'AliasExistsException'].includes(e.name)) mayHaveUser = false;
      throw e;
    }
    await io.password(u);
    mayHaveGrant = true;
    await io.grant(u);
    const token = await login(),
      name = 'ensayo-citatrama-dlq-' + runId + '.txt';
    const source = await api(u, token, 'POST', '', {
      name,
      contentType: 'text/plain',
      sizeBytes: Buffer.byteLength(content),
      sha256: digest,
    });
    verify(/^[a-f0-9]{64}$/.test(source.sourceId), 'Identificador de fuente inesperado.');
    sourceId = source.sourceId;
    key = rowKey(u, 'SOURCE#' + sourceId);
    ctx.key = ['sources', u.tenantId, u.baseId, sourceId, 'original'].join('/');
    const url = new URL(source.upload.url);
    verify(
      url.protocol === 'https:' &&
        (url.hostname === ctx.bucket + '.s3.us-east-1.amazonaws.com' ||
          url.hostname === ctx.bucket + '.s3.amazonaws.com') &&
        source.upload.fields.key === ctx.key,
      'Destino de carga ajeno.',
    );
    lease = true;
    await update(
      ctx,
      key,
      'SET #s=:busy, leaseOwner=:owner, leaseUntil=:until',
      '#s=:await AND sha256=:hash AND #k=:key AND attribute_not_exists(sourceRevisionId) AND attribute_not_exists(leaseOwner)',
      { '#s': 'status', '#k': 'key' },
      {
        ':busy': { S: 'processing' },
        ':await': { S: 'awaiting' },
        ':hash': { S: digest },
        ':key': { S: ctx.key },
        ':owner': { S: owner },
        ':until': { N: String(Date.now() + 1800000) },
      },
    );
    const form = new FormData();
    for (const [k, v] of Object.entries(source.upload.fields)) form.append(k, v);
    form.append('file', new Blob([content], { type: 'text/plain' }), name);
    const uploaded = await fetch(url, {
      method: 'POST',
      body: form,
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
    verify(uploaded.ok, 'Carga S3 rechazada ' + uploaded.status);
    ctx.version =
      uploaded.headers.get('x-amz-version-id') ||
      (await aws(
        's3api',
        'head-object',
        '--bucket',
        ctx.bucket,
        '--key',
        ctx.key,
        '--query',
        'VersionId',
      ));
    verify(typeof ctx.version === 'string' && ctx.version !== 'null', 'Falta versión de origen.');
    report('esperando-dlq', { runId, sourceId, versionId: ctx.version });
    await waitFor(
      27 * 60000,
      35000,
      async () => {
        const [src, dead] = await Promise.all([attrs(ctx.q), attrs(ctx.dead)]);
        const from = counts(src),
          to = counts(dead);
        verify(
          [...from, ...to].every(Number.isFinite) &&
            from.reduce((a, b) => a + b, 0) <= 1 &&
            to.reduce((a, b) => a + b, 0) <= 1,
          'No se puede aislar el mensaje.',
        );
        report('colas', { origen: from, dlq: to });
        return zero(src) && to[0] === 1 && to[1] === 0 && to[2] === 0;
      },
      'llegada a DLQ',
    );
    const msg = await aws(
      'sqs',
      'receive-message',
      '--queue-url',
      ctx.dead,
      '--max-number-of-messages',
      '1',
      '--wait-time-seconds',
      '10',
      '--visibility-timeout',
      '15',
      '--query',
      'Messages[0]',
    );
    verify(msg?.ReceiptHandle, 'No se encontró el mensaje esperado.');
    let owned;
    try {
      owned = matchEvent(msg.Body, ctx);
    } finally {
      await aws(
        'sqs',
        'change-message-visibility',
        '--queue-url',
        ctx.dead,
        '--receipt-handle',
        msg.ReceiptHandle,
        '--visibility-timeout',
        '0',
      );
    }
    verify(owned, 'El mensaje recibido no corresponde al ensayo.');
    const users = await aws(
      'cognito-idp',
      'list-users',
      '--user-pool-id',
      ctx.pool,
      '--attributes-to-get',
      'sub',
      '--limit',
      '2',
      '--no-paginate',
      '--query',
      'Users[].Attributes',
    );
    verify(
      users?.length === 1 && users[0]?.some((a) => a.Name === 'sub' && a.Value === u.sub),
      'Hay otra identidad en el pool; no se puede aislar el movimiento.',
    );
    await waitFor(
      90000,
      5000,
      async () => {
        const [a, b] = await Promise.all([attrs(ctx.q), attrs(ctx.dead)]);
        return zero(a) && counts(b).join(',') === '1,0,0';
      },
      'aislamiento antes de redrive',
    );
    const previous = new Set(
      await aws(
        'sqs',
        'list-message-move-tasks',
        '--source-arn',
        ctx.deadArn,
        '--max-results',
        '10',
        '--query',
        'Results[].StartedTimestamp',
      ),
    );
    await release();
    lease = false;
    const moveStart = new Date(Math.floor(Date.now() / 60000) * 60000).toISOString();
    const move = await aws(
      'sqs',
      'start-message-move-task',
      '--source-arn',
      ctx.deadArn,
      '--destination-arn',
      ctx.srcArn,
      '--max-number-of-messages-per-second',
      '1',
      '--query',
      'TaskHandle',
    );
    const readTask = async () =>
      ownMove(
        await aws(
          'sqs',
          'list-message-move-tasks',
          '--source-arn',
          ctx.deadArn,
          '--max-results',
          '10',
          '--query',
          'Results',
        ),
        previous,
        move,
        ctx,
      );
    const completed = await waitFor(
      180000,
      5000,
      async () => {
        const t = await readTask();
        verify(!t || !['FAILED', 'CANCELLED'].includes(t.Status), 'Fallo de redrive.');
        return t?.Status === 'COMPLETED' && t;
      },
      'redrive',
    );
    const ready = await waitFor(
      180000,
      3000,
      async () => {
        const s = await get(ctx, key);
        return s?.status?.S === 'ready' && s;
      },
      'ingesta',
    );
    verify(
      ready.sourceRevisionId?.S === ctx.version &&
        ready.artifactKey?.S &&
        /^[a-f0-9]{64}$/.test(ready.artifactSha256?.S),
      'Artefacto de versión inesperada.',
    );
    await verifyArtifact(ctx, ready, content);
    const moved = await readMoveCount(completed, readTask);
    if (moved === null) {
      await waitFor(
        5 * 60000,
        20000,
        async () => {
          const count = await deletedSince(ctx, moveStart);
          verify(count <= 1, 'Más de una entrega confirmada en la ventana del redrive.');
          return count === 1 && zero(await attrs(ctx.q)) && zero(await attrs(ctx.dead));
        },
        'confirmación de transporte por métricas',
      );
    }
    const epoch = (await get(ctx, rowKey(u, 'META')))?.sourceEpoch?.N;
    verify(/^\d+$/.test(epoch), 'Falta época de fuente.');
    report('redrive-completado', {
      messageId: msg.MessageId,
      moveStatus: completed.Status,
      moved,
      evidence: moved === 1 ? 'contador-SQS-y-artefacto' : 'métrica-borrado-del-worker-y-artefacto',
      sourceEpoch: epoch,
    });
    // Ventana UTC propia: NumberOfMessagesDeleted acredita el consumo de la segunda entrega por el worker.
    await sleep(61000 - (Date.now() % 60000));
    const start = new Date(Math.floor(Date.now() / 60000) * 60000).toISOString();
    await aws('sqs', 'send-message', '--queue-url', ctx.q, '--message-body', msg.Body);
    await waitFor(
      8 * 60000,
      30000,
      async () => {
        const n = await deletedSince(ctx, start);
        verify(n <= 1, 'Otro borrado SQS comparte la ventana.');
        return n === 1 && zero(await attrs(ctx.q)) && zero(await attrs(ctx.dead));
      },
      'consumo del duplicado',
    );
    const after = await get(ctx, key),
      meta = await get(ctx, rowKey(u, 'META'));
    verify(
      after.status.S === 'ready' &&
        after.sourceRevisionId.S === ctx.version &&
        after.artifactKey.S === ready.artifactKey.S &&
        after.artifactSha256.S === ready.artifactSha256.S &&
        meta.sourceEpoch.N === epoch,
      'El duplicado alteró el resultado.',
    );
    report('duplicado-verificado', {
      runId,
      sourceId,
      versionId: ctx.version,
      artifactSha256: after.artifactSha256.S,
      sourceEpoch: epoch,
    });
  } finally {
    const failures = [];
    const cleanup = async (label, f) => {
      try {
        await f();
      } catch {
        failures.push(label);
      }
    };
    if (lease) await cleanup('concesión', release);
    if (sourceId)
      await cleanup('fuente', async () => api(u, await login(), 'DELETE', '/' + sourceId));
    if (mayHaveGrant) await cleanup('registros', () => io.cleanRecords(u));
    if (mayHaveUser) await cleanup('identidad', () => io.cleanUser(u));
    await cleanup('navegador', () => browser.close());
    report('limpieza', { runId, fallos: failures });
    verify(
      !failures.length,
      'Revisar limpieza del ensayo ' + runId + ' (' + failures.join(', ') + ').',
    );
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length === 3 && process.argv[2] === '--run-exclusive-testing') await drill();
    else
      console.log(
        'Ensayo real acotado al stack citatrama-testing. Ejecute --run-exclusive-testing sólo tras verificar que está dedicado al ensayo. Ver docs/ENSAYO-TESTING.md.',
      );
  } catch (e) {
    console.error(
      e instanceof DrillError
        ? e.message
        : 'El ensayo no pudo completarse. Revise la fase y los ID de ensayo.',
    );
    process.exitCode = 1;
  }
}
