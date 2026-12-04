import { execFile } from 'node:child_process';
import { parseArgs, promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import environments from '../infra/environments.json' with { type: 'json' };

const run = promisify(execFile);
const help = `Alta de una membresía CitaTrama para un sujeto Cognito existente.
node tools/grant-access.mjs --stage testing --account 000000000000 --subject <UUID> --tenant <id> --base <id> --role admin|reader [--daily-requests 100] [--daily-ingestion-bytes 10485760] [--usage-admin] [--apply]
El modo predeterminado comprueba identidad, destino y registros sin escribir. --usage-admin concede lectura de consumo de la organización al crear un perfil. Los ejemplos de cuenta y sujeto son sintéticos.`;
const region = 'us-east-1';
const safeId = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
class AccessError extends Error {}
const reject = (text) => {
  throw new AccessError(text);
};
function bounded(value, max) {
  if (!/^[1-9]\d*$/.test(value) || Number(value) > max) reject('Límite diario inválido.');
  return Number(value);
}
export function parseGrant(args) {
  const { values } = parseArgs({
    args,
    allowPositionals: false,
    options: {
      stage: { type: 'string' },
      account: { type: 'string' },
      subject: { type: 'string' },
      tenant: { type: 'string' },
      base: { type: 'string' },
      role: { type: 'string' },
      'daily-requests': { type: 'string', default: '100' },
      'daily-ingestion-bytes': { type: 'string', default: '10485760' },
      'usage-admin': { type: 'boolean' },
      apply: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) return { help: true };
  if (
    !Object.hasOwn(environments, values.stage) ||
    !/^\d{12}$/.test(values.account) ||
    !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(values.subject) ||
    !safeId(values.tenant) ||
    !safeId(values.base) ||
    !['admin', 'reader'].includes(values.role)
  )
    reject('Cuenta, ambiente, sujeto, organización, base o rol inválidos. Consulte --help.');
  return {
    stage: values.stage,
    stack: environments[values.stage].stackName,
    account: values.account,
    sub: values.subject.toLowerCase(),
    tenant: values.tenant,
    base: values.base,
    role: values.role,
    usageAdmin: !!values['usage-admin'],
    apply: !!values.apply,
    requests: bounded(values['daily-requests'], 100),
    bytes: bounded(values['daily-ingestion-bytes'], 10485760),
  };
}

export function desiredRecords(input) {
  return [
    {
      kind: 'perfil',
      key: { pk: 'SUBJECT#' + input.sub, sk: 'PROFILE' },
      fields: { tenantId: input.tenant, ...(input.usageAdmin && { usageRole: 'admin' }) },
    },
    {
      kind: 'membresía',
      key: { pk: 'TENANT#' + input.tenant + '#MEMBER#' + input.sub, sk: 'KB#' + input.base },
      fields: { role: input.role, status: 'active' },
    },
    {
      kind: 'política',
      key: { pk: 'TENANT#' + input.tenant, sk: 'POLICY' },
      fields: {
        version: 'beta-extractiva-1',
        mode: 'extractive',
        maxRequests: input.requests,
        dailyIngestionBytes: input.bytes,
        dailyInputTokens: 0,
        dailyOutputTokens: 0,
        dailyMicroUsd: 0,
        maxInputTokens: 0,
        maxOutputTokens: 0,
        inputMicroUsdPerMillion: 0,
        outputMicroUsdPerMillion: 0,
      },
    },
  ];
}
// Los valores de los registros administrados son cadenas o enteros. Mantener todos los atributos ajenos intactos.
const valueOf = (v) => (typeof v === 'number' ? { N: String(v) } : { S: v });
const encode = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, valueOf(v)]));
export function grantPlan(table, definitions, records) {
  if (!Array.isArray(records) || records.length !== definitions.length)
    reject('Lectura incompleta de registros.');
  const actions = [],
    changes = [];
  for (const [i, { kind, key, fields }] of definitions.entries()) {
    const record = records[i]?.Item;
    if (!record) {
      changes.push({ registro: kind, accion: 'crear' });
      actions.push({
        Put: {
          TableName: table,
          Item: encode({ ...key, ...fields }),
          ConditionExpression: 'attribute_not_exists(pk)',
        },
      });
      continue;
    }
    // Un ensayo temporal puede retirar sus filas al terminar.
    if (record.pilotRun) reject('Conflicto con un registro temporal del ensayo.');
    const wanted = { ...fields };
    if (kind === 'política' && record.version?.S) wanted.version = record.version.S;
    if (
      !Object.entries(wanted).every(([k, v]) =>
        typeof v === 'number' ? record[k]?.N === String(v) : record[k]?.S === v,
      )
    )
      reject(
        'Conflicto de ' +
          kind +
          '. El alta requiere un registro compatible. No se escribió ninguna fila.',
      );
    const entries = Object.entries(wanted);
    changes.push({ registro: kind, accion: 'conservar' });
    actions.push({
      ConditionCheck: {
        TableName: table,
        Key: encode(key),
        ConditionExpression:
          'attribute_not_exists(pilotRun) AND ' +
          entries.map((_, i) => '#f' + i + ' = :v' + i).join(' AND '),
        ExpressionAttributeNames: Object.fromEntries(entries.map(([k], i) => ['#f' + i, k])),
        ExpressionAttributeValues: Object.fromEntries(entries.map(([, v], i) => [':v' + i, valueOf(v)])),
      },
    });
  }
  return { changes, actions };
}

export async function grant(input, io) {
  const account = await io.account();
  if (account !== input.account) reject('La cuenta AWS activa difiere de --account.');
  const stack = await io.stack(input.stack);
  if (
    stack?.StackName !== input.stack ||
    !stack.StackId?.startsWith(
      'arn:aws:cloudformation:' + region + ':' + account + ':stack/' + input.stack + '/',
    ) ||
    !['CREATE_COMPLETE', 'UPDATE_COMPLETE', 'UPDATE_ROLLBACK_COMPLETE'].includes(stack.StackStatus) ||
    !stack.Parameters?.some((x) => x.ParameterKey === 'Stage' && x.ParameterValue === input.stage)
  )
    reject('La cuenta, el ambiente o el estado del stack no coinciden.');
  const [pool, table] = await Promise.all(
    ['Identity', 'KnowledgeTable'].map((k) => io.resource(input.stack, k)),
  );
  const output = (k) => stack.Outputs?.find((x) => x.OutputKey === k)?.OutputValue;
  if (!pool || !table || pool !== output('UserPoolId') || table !== output('TableName'))
    reject('Los recursos físicos y las salidas del stack no coinciden.');
  const user = await io.user(pool, input.sub);
  if (
    !user?.enabled ||
    !['CONFIRMED', 'FORCE_CHANGE_PASSWORD'].includes(user.status) ||
    user.sub !== input.sub
  )
    reject('El pool no contiene ese sujeto habilitado.');
  const defs = desiredRecords(input);
  const rows = await io.read(
    table,
    defs.map((d) => encode(d.key)),
  );
  const { changes, actions } = grantPlan(table, defs, rows);
  const pending = changes.some((c) => c.accion === 'crear');
  if (input.apply && pending) await io.commit(actions);
  return {
    ambiente: input.stage,
    stack: input.stack,
    organización: input.tenant,
    base: input.base,
    rol: input.role,
    solicitudesDiarias: input.requests,
    bytesDiarios: input.bytes,
    lecturaConsumoSolicitada: input.usageAdmin,
    resultado: !pending ? 'ya configurado' : input.apply ? 'aplicado' : 'vista previa',
    registros: changes,
  };
}

async function aws(args) {
  try {
    const { stdout } = await run(
      process.platform === 'win32' ? 'aws.exe' : 'aws',
      [...args, '--region', region, '--output', 'json', '--no-cli-pager', '--no-cli-auto-prompt'],
      {
        windowsHide: true,
        maxBuffer: 256 * 1024,
        timeout: 45000,
        env: { ...process.env, AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: 'true' },
      },
    );
    return stdout.trim() ? JSON.parse(stdout) : {};
  } catch (error) {
    // AWS CLI puede incluir atributos de usuario en los diagnósticos. Mostrar sólo código de servicio.
    const code = /An error occurred \(([A-Za-z0-9]+)\)/.exec(error.stderr ?? '')?.[1] ?? 'AWS_CLI';
    reject(
      args[0] +
        ' ' +
        args[1] +
        ' falló (' +
        code +
        '). Revise permisos, identidad y destino y repita la vista previa.',
    );
  }
}
const io = {
  account: () => aws(['sts', 'get-caller-identity', '--query', 'Account']),
  stack: (name) =>
    aws(['cloudformation', 'describe-stacks', '--stack-name', name, '--query', 'Stacks[0]']),
  resource: (stack, id) =>
    aws([
      'cloudformation',
      'describe-stack-resource',
      '--stack-name',
      stack,
      '--logical-resource-id',
      id,
      '--query',
      'StackResourceDetail.PhysicalResourceId',
    ]),
  user: (pool, sub) =>
    aws([
      'cognito-idp',
      'admin-get-user',
      '--user-pool-id',
      pool,
      '--username',
      sub,
      '--query',
      "{sub: UserAttributes[?Name=='sub'].Value | [0], enabled: Enabled, status: UserStatus}",
    ]),
  read: (table, keys) =>
    aws([
      'dynamodb',
      'transact-get-items',
      '--transact-items',
      JSON.stringify(keys.map((Key) => ({ Get: { TableName: table, Key } }))),
      '--query',
      'Responses',
    ]),
  commit: (actions) =>
    aws(['dynamodb', 'transact-write-items', '--transact-items', JSON.stringify(actions)]),
};
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const input = parseGrant(process.argv.slice(2));
    console.log(input.help ? help : JSON.stringify(await grant(input, io), null, 2));
  } catch (error) {
    console.error(
      error instanceof AccessError
        ? error.message
        : 'Argumentos o respuesta inesperados. Consulte --help.',
    );
    process.exitCode = 1;
  }
}
