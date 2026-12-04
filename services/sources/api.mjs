import { createHash } from 'node:crypto';
import { publish } from './publish.mjs';

export const id = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
export function fail(status, code) {
  throw Object.assign(new Error(code), { status, code });
}
export function fields(body, allowed) {
  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body) ||
    Object.keys(body).some((k) => !allowed.includes(k))
  )
    fail(400, 'invalid_fields');
}
function parse(event) {
  if (event.isBase64Encoded || typeof event.body !== 'string' || event.body.length > 24000)
    fail(400, 'invalid_body');
  try {
    return JSON.parse(event.body);
  } catch {
    fail(400, 'invalid_json');
  }
}

async function authorize(db, event) {
  const claims = event.requestContext?.authorizer?.jwt?.claims;
  if (claims?.token_use !== 'access' || !id(claims.sub)) fail(401, 'unauthenticated');
  const knowledgeBaseId = event.pathParameters?.baseId;
  if (!id(knowledgeBaseId)) fail(400, 'invalid_base');
  const { tenantId } = (await db.profile(claims.sub)) ?? {};
  if (!id(tenantId)) fail(403, 'forbidden');
  const ctx = { tenantId, knowledgeBaseId, sub: claims.sub };
  const member = await db.member(ctx);
  if (member?.status !== 'active' || member.role !== 'admin') fail(403, 'forbidden');
  return ctx;
}
async function create(db, ctx, event) {
  const body = parse(event);
  fields(body, ['name', 'contentType', 'sha256', 'sizeBytes']);
  const { name, contentType, sizeBytes, sha256 } = body;
  if (
    typeof name !== 'string' ||
    name.trim().length === 0 ||
    name.length > 160 ||
    /[\x00-\x1F\x7F]/.test(name) ||
    !['text/plain', 'text/markdown'].includes(contentType) ||
    !Number.isSafeInteger(sizeBytes) ||
    sizeBytes < 1 ||
    sizeBytes > 1048576 ||
    typeof sha256 !== 'string' ||
    !/^[0-9a-f]{64}$/.test(sha256)
  )
    fail(400, 'invalid_file');
  const requestId = event.headers?.['idempotency-key'];
  if (!id(requestId)) fail(400, 'invalid_idempotency_key');
  const sourceId = createHash('sha256')
    .update(JSON.stringify([ctx.tenantId, ctx.knowledgeBaseId, ctx.sub, requestId]))
    .digest('hex');
  const key = ['sources', ctx.tenantId, ctx.knowledgeBaseId, sourceId, 'original'].join('/');
  const source = await db.register(ctx, { sourceId, key, name, contentType, sizeBytes, sha256 });
  const expiresIn = Math.min(300, Math.floor((source.expiresAt - Date.now()) / 1000));
  if (source.status === 'awaiting' && expiresIn < 1) fail(410, 'upload_expired');
  const upload = source.status === 'awaiting' ? await db.sign(source, expiresIn) : null;
  return { sourceId, status: source.status, upload, expiresIn: upload ? expiresIn : 0 };
}
const path = '/api/v1/knowledge-bases/{baseId}';
export function createSourceHandler(db) {
  return async (event) => {
    const respond = (statusCode, value) => ({
      statusCode,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      body: JSON.stringify(value),
    });
    try {
      const ctx = await authorize(db, event);
      if (event.routeKey === 'POST ' + path + '/sources')
        return respond(201, await create(db, ctx, event));
      if (event.routeKey === 'POST ' + path + '/revisions')
        return respond(201, await publish(db, ctx, parse(event)));
      if (event.routeKey === 'DELETE ' + path + '/sources/{sourceId}') {
        const sourceId = event.pathParameters.sourceId;
        if (!id(sourceId)) fail(400, 'invalid_source');
        return respond(200, await db.revoke(ctx, sourceId));
      }
      if (event.routeKey === 'GET ' + path + '/sources') {
        const cursor = event.queryStringParameters?.cursor;
        if (cursor !== undefined && !id(cursor)) fail(400, 'invalid_cursor');
        return respond(200, await db.list(ctx, cursor));
      }
      return respond(404, { error: 'not_found' });
    } catch (error) {
      const expected = Number.isInteger(error.status) && error.status >= 400 && error.status <= 499;
      return respond(expected ? error.status : 503, {
        error: expected ? error.code : 'unavailable',
      });
    }
  };
}
