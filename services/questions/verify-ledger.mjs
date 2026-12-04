// Ensayo opcional contra DynamoDB Local: crea y retira únicamente una tabla sintética de este proceso.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  DynamoDBClient,
  CreateTableCommand,
  DeleteTableCommand,
  waitUntilTableExists,
} from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  PutCommand,
  GetCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  reserveTransaction,
  settleTransaction,
  usageKey,
  policyKey,
  requestKey,
} from '../usage/index.mjs';

const endpoint = process.argv[2];
if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/?$/.test(endpoint))
  throw new Error('Indica el endpoint HTTP de DynamoDB Local en 127.0.0.1.');
const client = new DynamoDBClient({
  endpoint,
  region: 'us-east-1',
  credentials: { accessKeyId: 'localtest', secretAccessKey: 'synthetic' },
});
const doc = DynamoDBDocumentClient.from(client);
const table = 'citatrama-test-' + randomUUID();
await client.send(
  new CreateTableCommand({
    TableName: table,
    KeySchema: [
      { AttributeName: 'pk', KeyType: 'HASH' },
      { AttributeName: 'sk', KeyType: 'RANGE' },
    ],
    AttributeDefinitions: [
      { AttributeName: 'pk', AttributeType: 'S' },
      { AttributeName: 'sk', AttributeType: 'S' },
    ],
    BillingMode: 'PAY_PER_REQUEST',
  }),
);
try {
  await waitUntilTableExists(
    { client, maxWaitTime: 60, minDelay: 1, maxDelay: 2 },
    { TableName: table },
  );
  const ctx = {
    tenantId: 'demo',
    subject: 'alice',
    knowledgeBaseId: 'sintetica',
    revisionId: 'r1',
    checksum: 'verified',
  };
  const policy = {
    version: '1',
    mode: 'bedrock',
    modelArn: 'synthetic',
    maxRequests: 10,
    dailyInputTokens: 100,
    dailyOutputTokens: 100,
    dailyMicroUsd: 50,
    maxInputTokens: 20,
    maxOutputTokens: 20,
    inputMicroUsdPerMillion: 1000000,
    outputMicroUsdPerMillion: 1000000,
  };
  const pk = 'TENANT#demo#KB#sintetica';
  const membership = {
    pk: 'TENANT#demo#MEMBER#alice',
    sk: 'KB#sintetica',
    status: 'active',
    role: 'reader',
  };
  const day = '2026-12-03';
  const daily = usageKey('demo', day);
  const put = (Item) => doc.send(new PutCommand({ TableName: table, Item }));
  const get = async (Key) =>
    (await doc.send(new GetCommand({ TableName: table, Key, ConsistentRead: true }))).Item;
  for (const item of [
    { pk: 'SUBJECT#alice', sk: 'PROFILE', tenantId: 'demo' },
    membership,
    { pk, sk: 'META', publishedRevisionId: 'r1', publishedChecksum: 'verified' },
    { pk, sk: 'SOURCE#s1', status: 'ready', sourceRevisionId: 'v1' },
    { ...policyKey('demo'), ...policy },
    { ...daily, requests: 3, input: 20, output: 10, money: 30 },
  ])
    await put(item);
  const hold = { input: 10, output: 10, money: 20 };
  const sources = [{ sourceId: 's1', sourceRevisionId: 'v1' }];
  const transact = (TransactItems) => doc.send(new TransactWriteCommand({ TransactItems }));
  const reserve = (r) => transact(reserveTransaction(table, ctx, r, policy, hold, sources));
  const runs = ['first', 'second'].map((id) => ({ day, id, hash: id }));
  const attempts = await Promise.allSettled(runs.map(reserve));
  assert.deepEqual(attempts.map((a) => a.status).sort(), ['fulfilled', 'rejected']);
  const won = runs[attempts.findIndex((a) => a.status === 'fulfilled')];
  const winner = await get(requestKey('demo', won.id));
  assert.equal(winner.state, 'reserved');
  assert.equal((await get(daily)).money, 50);
  await assert.rejects(reserve(won), { name: 'TransactionCanceledException' });
  assert.equal((await get(daily)).requests, 4);
  const settle = () =>
    transact(
      settleTransaction(
        table,
        'demo',
        won,
        hold,
        { input: 10, output: 1, money: 11 },
        { status: 'abstained' },
      ),
    );
  await settle();
  await assert.rejects(settle(), { name: 'TransactionCanceledException' });
  assert.equal((await get(daily)).money, 41);
  assert.equal((await get(requestKey('demo', won.id))).state, 'done');
  // Libera saldo en este escenario sintético para aislar la denegación por membresía.
  await put({ ...daily, requests: 0, input: 0, output: 0, money: 0 });
  await put({ ...membership, status: 'revoked' });
  await assert.rejects(reserve({ day, id: 'after-revocation', hash: 'new' }), {
    name: 'TransactionCanceledException',
  });
  assert.equal(await get(requestKey('demo', 'after-revocation')), undefined);
  assert.equal((await get(daily)).money, 0);
  console.log(
    'DynamoDB Local: reserva concurrente, techo monetario, replay, conciliación única y revocación verificados.',
  );
} finally {
  await client.send(new DeleteTableCommand({ TableName: table }));
  client.destroy();
}
