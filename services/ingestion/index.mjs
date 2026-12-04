import { createHash } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  UpdateCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { createWorker } from './worker.mjs';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const s3 = new S3Client({});
const TableName = process.env.TABLE_NAME,
  Bucket = process.env.BUCKET_NAME;
const key = (ctx, sk) => ({ pk: 'TENANT#' + ctx.tenantId + '#KB#' + ctx.knowledgeBaseId, sk });
const sourceKey = (c) => key(c, 'SOURCE#' + c.sourceId);
async function source(ctx) {
  return (await ddb.send(new GetCommand({ TableName, Key: sourceKey(ctx), ConsistentRead: true })))
    .Item;
}
async function claim(ctx) {
  const now = Date.now();
  try {
    await ddb.send(
      new UpdateCommand({
        TableName,
        Key: sourceKey(ctx),
        UpdateExpression:
          'SET #st = :working, sourceRevisionId = :version, leaseOwner = :owner, leaseUntil = :until',
        ConditionExpression:
          '#key = :key AND (#st = :awaiting OR (#st = :working AND sourceRevisionId = :version AND leaseUntil <= :now))',
        ExpressionAttributeNames: { '#st': 'status', '#key': 'key' },
        ExpressionAttributeValues: {
          ':key': ctx.key,
          ':working': 'processing',
          ':awaiting': 'awaiting',
          ':version': ctx.version,
          ':owner': ctx.owner,
          ':now': now,
          ':until': now + 60000,
        },
      }),
    );
    return true;
  } catch (error) {
    if (error.name === 'ConditionalCheckFailedException') return false;
    throw error;
  }
}
async function read(ctx, size) {
  const result = await s3.send(
    new GetObjectCommand({ Bucket, Key: ctx.key, VersionId: ctx.version }),
  );
  if (result.VersionId !== ctx.version || result.ContentLength !== size) {
    result.Body.destroy();
    throw Object.assign(new Error('invalid_source'), { invalidSource: true });
  }
  return result.Body.transformToByteArray();
}
async function save(ctx, body) {
  const sha256 = (value) => createHash('sha256').update(value).digest('hex');
  const artifactSha256 = sha256(body);
  const artifactKey = [
    'extracted',
    ctx.tenantId,
    ctx.knowledgeBaseId,
    ctx.sourceId,
    sha256(ctx.version),
    artifactSha256 + '.json',
  ].join('/');
  try {
    await s3.send(
      new PutObjectCommand({
        Bucket,
        Key: artifactKey,
        Body: body,
        IfNoneMatch: '*',
        ContentType: 'application/json',
      }),
    );
  } catch (error) {
    // A prior attempt may have persisted these identical bytes before its lease expired.
    if (error.$metadata?.httpStatusCode !== 412) throw error;
  }
  return { artifactKey, artifactSha256 };
}
async function finish(ctx, result) {
  const success = result.status === 'ready';
  const artifactUpdate = success ? ', artifactKey = :artifact, artifactSha256 = :hash' : '';
  await ddb.send(
    new TransactWriteCommand({
      TransactItems: [
        {
          Update: {
            TableName,
            Key: sourceKey(ctx),
            UpdateExpression:
              'SET #st = :status' + artifactUpdate + ' REMOVE leaseOwner, leaseUntil',
            ConditionExpression:
              '#st = :processing AND leaseOwner = :owner AND sourceRevisionId = :version AND leaseUntil > :now',
            ExpressionAttributeNames: { '#st': 'status' },
            ExpressionAttributeValues: {
              ':processing': 'processing',
              ':status': result.status,
              ':owner': ctx.owner,
              ':version': ctx.version,
              ':now': Date.now(),
              ...(success
                ? { ':artifact': result.artifactKey, ':hash': result.artifactSha256 }
                : {}),
            },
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
}
export const handler = createWorker({ bucket: Bucket, source, claim, read, save, finish });
