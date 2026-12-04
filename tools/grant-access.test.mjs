import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGrant, desiredRecords, grant } from './grant-access.mjs';

const sub = '11111111-2222-4333-a444-555555555555';
const args = [
  '--stage',
  'testing',
  '--account',
  '000000000000',
  '--subject',
  sub,
  '--tenant',
  'sintetica',
  '--base',
  'manual',
  '--role',
  'admin',
];
const input = parseGrant(args);
const record = Object.fromEntries;
const attr = (v) => (typeof v === 'number' ? { N: String(v) } : { S: v });
function fixture() {
  const keys = new Map(),
    commits = [];
  const io = {
    account: async () => input.account,
    stack: async () => ({
      StackName: input.stack,
      StackId: 'arn:aws:cloudformation:us-east-1:' + input.account + ':stack/' + input.stack + '/test',
      StackStatus: 'CREATE_COMPLETE',
      Parameters: [{ ParameterKey: 'Stage', ParameterValue: 'testing' }],
      Outputs: [
        { OutputKey: 'TableName', OutputValue: 'table' },
        { OutputKey: 'UserPoolId', OutputValue: 'pool' },
      ],
    }),
    resource: async (_, id) => (id === 'Identity' ? 'pool' : 'table'),
    user: async () => ({ sub, enabled: true, status: 'CONFIRMED' }),
    read: async (_, items) => items.map((k) => ({ Item: keys.get(k.pk.S + '|' + k.sk.S) })),
    commit: async (actions) => {
      commits.push(actions);
      for (const { Put: p } of actions) {
        if (p) keys.set(p.Item.pk.S + '|' + p.Item.sk.S, p.Item);
      }
    },
  };
  const put = (item) =>
    keys.set(item.pk + '|' + item.sk, record(Object.entries(item).map(([k, v]) => [k, attr(v)])));
  return { io, keys, commits, put };
}
test('la vista previa es de lectura y aplicar dos veces conserva la única transacción', async () => {
  const { io, keys, commits } = fixture();
  assert.equal((await grant(input, io)).resultado, 'vista previa');
  assert.equal(keys.size, 0);
  const result = await grant({ ...input, apply: true }, io);
  assert.equal(result.resultado, 'aplicado');
  assert.equal(keys.size, 3);
  assert.equal(
    commits[0].every((x) => x.Put.ConditionExpression === 'attribute_not_exists(pk)'),
    true,
  );
  assert.equal(keys.get('SUBJECT#' + sub + '|PROFILE').usageRole, undefined);
  assert.deepEqual(keys.get('TENANT#sintetica|POLICY').dailyMicroUsd, { N: '0' });
  assert.equal((await grant({ ...input, apply: true }, io)).resultado, 'ya configurado');
  assert.equal(commits.length, 1);
});
test('un perfil previo compatible se protege con una condición y conserva privilegios adicionales', async () => {
  const { io, commits, put, keys } = fixture();
  put({
    pk: 'SUBJECT#' + sub,
    sk: 'PROFILE',
    tenantId: 'sintetica',
    usageRole: 'admin',
    custom: 'preservar',
  });
  await grant({ ...input, apply: true }, io);
  const action = commits[0][0];
  assert.equal(action.Put, undefined);
  assert.deepEqual(action.ConditionCheck.ExpressionAttributeNames, { '#f0': 'tenantId' });
  assert.deepEqual(keys.get('SUBJECT#' + sub + '|PROFILE').custom, { S: 'preservar' });
});
test('se rechazan membresías revocadas, cambios de rol u organización y política diferente', async () => {
  const defs = desiredRecords(input);
  for (const [i, changes] of [
    [0, { tenantId: 'otra' }],
    [1, { status: 'revoked' }],
    [1, { role: 'reader' }],
    [2, { mode: 'bedrock' }],
    [2, { maxRequests: 99 }],
    [0, { pilotRun: 'temporal' }],
  ]) {
    const { io, commits, put } = fixture();
    put({ ...defs[i].key, ...defs[i].fields, ...changes });
    await assert.rejects(grant({ ...input, apply: true }, io), /Conflicto/);
    assert.equal(commits.length, 0);
  }
});
test('el alta sólo concede administración de consumo si se solicita explícitamente', async () => {
  const { io, commits, keys } = fixture();
  await grant(parseGrant([...args, '--usage-admin', '--apply']), io);
  assert.deepEqual(keys.get('SUBJECT#' + sub + '|PROFILE').usageRole, { S: 'admin' });
  assert.equal(commits.length, 1);
  const next = fixture();
  next.put({ pk: 'SUBJECT#' + sub, sk: 'PROFILE', tenantId: 'sintetica' });
  await assert.rejects(grant({ ...input, usageAdmin: true, apply: true }, next.io), /Conflicto/);
  assert.equal(next.commits.length, 0);
});
test('destino, identidad y errores de concurrencia impiden anunciar un alta', async () => {
  for (const [method, value] of [
    ['account', '111111111111'],
    ['resource', 'otro'],
    ['user', { sub, enabled: false, status: 'CONFIRMED' }],
    ['user', { sub: 'otro', enabled: true, status: 'CONFIRMED' }],
  ]) {
    const { io, commits } = fixture();
    io[method] = async () => value;
    await assert.rejects(grant({ ...input, apply: true }, io));
    assert.equal(commits.length, 0);
  }
  const { io } = fixture();
  io.commit = async () => {
    throw new Error('TransactionCanceledException');
  };
  await assert.rejects(grant({ ...input, apply: true }, io), /TransactionCanceled/);
});
test('el contrato excluye sujetos por correo, roles desconocidos y cuotas sin límite', () => {
  for (const extras of [
    ['--subject', 'demo@example.invalid'],
    ['--role', 'owner'],
    ['--tenant', 'otro#tenant'],
    ['--daily-requests', '101'],
    ['--daily-ingestion-bytes', '0'],
    ['--stage', 'main'],
  ]) {
    assert.throws(() => parseGrant([...args, ...extras]));
  }
});
