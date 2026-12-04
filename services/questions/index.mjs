import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  BatchGetCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  BedrockRuntimeClient,
  CountTokensCommand,
  ConverseCommand,
} from '@aws-sdk/client-bedrock-runtime';
import { maxIndexBytes, readIndex } from '../retrieval/index.mjs';
import {
  policyKey,
  requestKey,
  usageKey,
  reserveTransaction,
  settleTransaction,
} from '../usage/index.mjs';
import { makeHandler } from './service.mjs';

const table = process.env.TABLE_NAME;
const bucket = process.env.BUCKET_NAME;
const modelArn = process.env.MODEL_ARN;
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const s3 = new S3Client({});
const ai = new BedrockRuntimeClient({ maxAttempts: 1 });
const basePk = (ctx) => 'TENANT#' + ctx.tenantId + '#KB#' + ctx.knowledgeBaseId;

async function get(Key) {
  const response = await db.send(new GetCommand({ TableName: table, Key, ConsistentRead: true }));
  return response.Item;
}

async function sources(ctx, ids) {
  const result = new Map();
  for (let i = 0; i < ids.length; i += 80) {
    const keys = ids.slice(i, i + 80).map((id) => ({ pk: basePk(ctx), sk: 'SOURCE#' + id }));
    const batch = await db.send(
      new BatchGetCommand({ RequestItems: { [table]: { Keys: keys, ConsistentRead: true } } }),
    );
    if (batch.UnprocessedKeys?.[table]?.Keys?.length) throw new Error('Incomplete source read');
    for (const source of batch.Responses?.[table] ?? []) result.set(source.sk.slice(7), source);
  }
  return result;
}

async function index(ctx, checksum) {
  const key = ['indexes', ctx.tenantId, ctx.knowledgeBaseId, ctx.revisionId, 'index.json'].join('/');
  const obj = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (typeof obj.ContentLength !== 'number' || obj.ContentLength > maxIndexBytes) {
    obj.Body?.destroy();
    throw new Error('Index too large');
  }
  const buffers = [];
  let length = 0;
  for await (const block of obj.Body) {
    length += block.length;
    if (length > maxIndexBytes) throw new Error('Index too large');
    buffers.push(block);
  }
  return readIndex(Buffer.concat(buffers), { ...ctx, checksum });
}

async function reserve(ctx, reservation, policy, hold, evidence) {
  const operations = reserveTransaction(table, ctx, reservation, policy, hold, evidence);
  if (!operations) return false;
  try {
    await db.send(new TransactWriteCommand({ TransactItems: operations }));
    return true;
  } catch (err) {
    if (
      err.name === 'TransactionCanceledException' &&
      err.CancellationReasons?.some((r) => r.Code === 'ConditionalCheckFailed')
    )
      return false;
    throw err;
  }
}

export const handler = makeHandler({
  modelArn,
  profile: (sub) => get({ pk: 'SUBJECT#' + sub, sk: 'PROFILE' }),
  member: (tenant, sub, base) => get({ pk: 'TENANT#' + tenant + '#MEMBER#' + sub, sk: 'KB#' + base }),
  meta: (ctx) => get({ pk: basePk(ctx), sk: 'META' }),
  index,
  sources,
  reserve,
  originalUrl: (ctx, source) =>
    getSignedUrl(
      s3,
      new GetObjectCommand({
        Bucket: bucket,
        Key: ['sources', ctx.tenantId, ctx.knowledgeBaseId, source.sourceId, 'original'].join('/'),
        VersionId: source.sourceRevisionId,
        ResponseContentDisposition: 'attachment',
        ResponseContentType: 'text/plain; charset=utf-8',
      }),
      { expiresIn: 60 },
    ),
  request: (tenant, key) => get(requestKey(tenant, key)),
  policy: (tenant) => get(policyKey(tenant)),
  usage: (tenant, day) => get(usageKey(tenant, day)),
  count: async (input) =>
    (await ai.send(new CountTokensCommand({ modelId: modelArn, input: { converse: input } })))
      .inputTokens,
  generate: (input, maxTokens) =>
    ai.send(
      new ConverseCommand({
        modelId: modelArn,
        ...input,
        inferenceConfig: { maxTokens, temperature: 0 },
      }),
    ),
  settle: (tenant, reservation, hold, actual, result) =>
    db.send(
      new TransactWriteCommand({
        TransactItems: settleTransaction(table, tenant, reservation, hold, actual, result),
      }),
    ),
});
