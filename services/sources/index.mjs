import { createHash } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { createSourceHandler, fail } from './api.mjs';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const s3 = new S3Client({});
const TableName = process.env.TABLE_NAME,
  Bucket = process.env.BUCKET_NAME;
const pk = (ctx) => 'TENANT#' + ctx.tenantId + '#KB#' + ctx.knowledgeBaseId;
const key = (ctx, sk) => ({ pk: pk(ctx), sk });
const profileKey = (sub) => ({ pk: 'SUBJECT#' + sub, sk: 'PROFILE' });
const memberKey = (ctx) => ({
  pk: 'TENANT#' + ctx.tenantId + '#MEMBER#' + ctx.sub,
  sk: 'KB#' + ctx.knowledgeBaseId,
});
const tenantKey = (ctx, sk) => ({ pk: 'TENANT#' + ctx.tenantId, sk });
async function read(Key) {
  return (await ddb.send(new GetCommand({ TableName, Key, ConsistentRead: true }))).Item;
}
function check(Key, ConditionExpression, ExpressionAttributeValues, ExpressionAttributeNames) {
  return {
    ConditionCheck: {
      TableName,
      Key,
      ConditionExpression,
      ExpressionAttributeValues,
      ExpressionAttributeNames,
    },
  };
}
function accessChecks(ctx) {
  return [
    check(profileKey(ctx.sub), 'tenantId = :tenant', { ':tenant': ctx.tenantId }),
    check(
      memberKey(ctx),
      '#role = :admin AND #st = :active',
      { ':admin': 'admin', ':active': 'active' },
      { '#role': 'role', '#st': 'status' },
    ),
  ];
}
async function register(ctx, source) {
  const sourceKey = key(ctx, 'SOURCE#' + source.sourceId);
  const existing = async () => {
    const item = await read(sourceKey);
    if (item && ['name', 'sizeBytes', 'contentType', 'sha256'].some((f) => item[f] !== source[f]))
      fail(409, 'idempotency_conflict');
    return item;
  };
  const prior = await existing();
  if (prior) return prior;
  const policyKey = tenantKey(ctx, 'POLICY');
  const policy = await read(policyKey);
  const limit = policy?.dailyIngestionBytes;
  if (!Number.isSafeInteger(limit) || limit < source.sizeBytes) fail(429, 'ingestion_limit');
  const now = Date.now(),
    day = new Date(now).toISOString().slice(0, 10);
  const item = { ...sourceKey, ...source, status: 'awaiting', expiresAt: now + 300000 };
  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          ...accessChecks(ctx),
          check(policyKey, 'dailyIngestionBytes = :limit', { ':limit': limit }),
          {
            Update: {
              TableName,
              Key: tenantKey(ctx, 'USAGE#' + day),
              UpdateExpression: 'ADD ingestionBytes :size',
              ConditionExpression:
                'attribute_not_exists(ingestionBytes) OR ingestionBytes <= :remaining',
              ExpressionAttributeValues: {
                ':size': source.sizeBytes,
                ':remaining': limit - source.sizeBytes,
              },
            },
          },
          { Put: { TableName, Item: item, ConditionExpression: 'attribute_not_exists(pk)' } },
        ],
      }),
    );
  } catch (error) {
    if (error.name !== 'TransactionCanceledException') throw error;
    const reasons = error.CancellationReasons ?? [];
    if (reasons.slice(0, 2).some((r) => r.Code === 'ConditionalCheckFailed'))
      fail(403, 'forbidden');
    const retry = await existing();
    if (retry) return retry;
    if (
      reasons[2]?.Code === 'ConditionalCheckFailed' ||
      reasons[3]?.Code === 'ConditionalCheckFailed'
    )
      fail(429, 'ingestion_limit');
    throw error;
  }
  return item;
}
export async function signedUpload(client, bucket, source, expiresIn) {
  const fields = {
    'Content-Type': source.contentType,
    'x-amz-checksum-algorithm': 'SHA256',
    'x-amz-checksum-sha256': Buffer.from(source.sha256, 'hex').toString('base64'),
  };
  // The SDK includes every Fields entry and the fixed object key as equality conditions.
  return createPresignedPost(client, {
    Bucket: bucket,
    Key: source.key,
    Expires: expiresIn,
    Fields: fields,
    Conditions: [['content-length-range', source.sizeBytes, source.sizeBytes]],
  });
}
const meta = (ctx) => read(key(ctx, 'META'));
async function list(ctx, cursor) {
  const [config, page] = await Promise.all([
    meta(ctx),
    ddb.send(
      new QueryCommand({
        TableName,
        KeyConditionExpression: 'pk = :pk AND begins_with(sk,:prefix)',
        ExpressionAttributeValues: { ':pk': pk(ctx), ':prefix': 'SOURCE#' },
        Limit: 50,
        ConsistentRead: true,
        ExclusiveStartKey: cursor ? key(ctx, 'SOURCE#' + cursor) : undefined,
      }),
    ),
  ]);
  const sources = page.Items.map(({ sourceId, name, status, sizeBytes }) => ({
    sourceId,
    name,
    status,
    sizeBytes,
  }));
  return {
    sources,
    nextCursor: page.LastEvaluatedKey?.sk.slice(7) ?? null,
    publishedRevisionId: config?.publishedRevisionId ?? null,
  };
}
async function revoke(ctx, sourceId) {
  const Key = key(ctx, 'SOURCE#' + sourceId);
  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          ...accessChecks(ctx),
          {
            Update: {
              TableName,
              Key,
              UpdateExpression: 'SET #st = :revoked REMOVE leaseOwner, leaseUntil',
              ConditionExpression: 'attribute_exists(pk) AND #st <> :revoked',
              ExpressionAttributeNames: { '#st': 'status' },
              ExpressionAttributeValues: { ':revoked': 'revoked' },
            },
          },
          {
            Update: {
              TableName,
              Key: key(ctx, 'META'),
              UpdateExpression: 'ADD sourceEpoch :one',
              ExpressionAttributeValues: { ':one': 1 },
            },
          },
        ],
      }),
    );
  } catch (error) {
    if (error.name !== 'TransactionCanceledException') throw error;
    if (error.CancellationReasons?.slice(0, 2).some((r) => r.Code === 'ConditionalCheckFailed'))
      fail(403, 'forbidden');
    const current = await read(Key);
    if (!current) fail(404, 'not_found');
    if (current.status !== 'revoked') throw error;
  }
  return { sourceId, status: 'revoked' };
}
async function chunks(ctx, source) {
  const prefix = ['extracted', ctx.tenantId, ctx.knowledgeBaseId, source.sourceId, ''].join('/');
  if (typeof source.artifactKey !== 'string' || !source.artifactKey.startsWith(prefix))
    throw new Error('inconsistent_artifact');
  const result = await s3.send(new GetObjectCommand({ Bucket, Key: source.artifactKey }));
  if (!Number.isSafeInteger(result.ContentLength) || result.ContentLength > 8 * 1024 * 1024) {
    result.Body.destroy();
    throw new Error('invalid_artifact');
  }
  const bytes = await result.Body.transformToByteArray();
  if (createHash('sha256').update(bytes).digest('hex') !== source.artifactSha256)
    throw new Error('invalid_artifact');
  return JSON.parse(Buffer.from(bytes).toString('utf8'));
}
async function writeIndex(ctx, revisionId, body) {
  await s3.send(
    new PutObjectCommand({
      Bucket,
      Key: ['indexes', ctx.tenantId, ctx.knowledgeBaseId, revisionId, 'index.json'].join('/'),
      Body: body,
      ContentType: 'application/json',
      IfNoneMatch: '*',
    }),
  );
}
async function commit(ctx, rev) {
  const { expectedRevisionId, sourceEpoch, revisionId, publishedChecksum } = rev;
  const comparePrevious = expectedRevisionId
    ? 'publishedRevisionId = :previous'
    : 'attribute_not_exists(publishedRevisionId)';
  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          ...accessChecks(ctx),
          {
            Put: {
              TableName,
              Item: {
                ...key(ctx, 'REVISION#' + revisionId),
                revisionId,
                publishedChecksum,
                sourceIds: rev.sourceIds,
                sizeBytes: rev.sizeBytes,
              },
              ConditionExpression: 'attribute_not_exists(pk)',
            },
          },
          {
            Update: {
              TableName,
              Key: key(ctx, 'META'),
              UpdateExpression: 'SET publishedRevisionId = :next, publishedChecksum = :checksum',
              ConditionExpression: '(' + comparePrevious + ') AND sourceEpoch = :epoch',
              ExpressionAttributeValues: {
                ':next': revisionId,
                ':checksum': publishedChecksum,
                ':epoch': sourceEpoch,
                ...(expectedRevisionId ? { ':previous': expectedRevisionId } : {}),
              },
            },
          },
        ],
      }),
    );
  } catch (error) {
    if (error.name !== 'TransactionCanceledException') throw error;
    if (error.CancellationReasons?.slice(0, 2).some((r) => r.Code === 'ConditionalCheckFailed'))
      fail(403, 'forbidden');
    fail(409, 'revision_conflict');
  }
}
export const handler = createSourceHandler({
  profile: (sub) => read(profileKey(sub)),
  member: (ctx) => read(memberKey(ctx)),
  register,
  sign: (source, seconds) => signedUpload(s3, Bucket, source, seconds),
  list,
  meta,
  revoke,
  source: (ctx, id) => read(key(ctx, 'SOURCE#' + id)),
  chunks,
  writeIndex,
  commit,
});
