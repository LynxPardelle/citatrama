import { createHash } from 'node:crypto';
import { validateGroundedAnswer } from '../domain/grounded-answer.mjs';
import { retrieve } from '../retrieval/index.mjs';
import { citationId, findCitation } from '../citations/index.mjs';
import { conversation, extract, parseModelOutput } from '../generation/index.mjs';
import { metered, validPolicy } from '../usage/index.mjs';

const safeId = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
const abstention = (reason) => ({
  status: 'abstained',
  reason,
  message: 'No encontré evidencia elegible para responder esta consulta.',
});
export class ApiError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}
const fail = (status, code) => {
  throw new ApiError(status, code);
};

async function authorize(io, subject, baseId) {
  if (!safeId(baseId)) fail(400, 'invalid_base');
  const profile = await io.profile(subject);
  if (!safeId(profile?.tenantId)) fail(403, 'forbidden');
  const member = await io.member(profile.tenantId, subject, baseId);
  if (member?.status !== 'active' || !['admin', 'reader'].includes(member.role)) fail(403, 'forbidden');
  return { tenantId: profile.tenantId, knowledgeBaseId: baseId, subject, role: member.role };
}

async function current(io, ctx, expectedChecksum) {
  const actor = await authorize(io, ctx.subject, ctx.knowledgeBaseId);
  if (actor.tenantId !== ctx.tenantId) fail(403, 'forbidden');
  const meta = await io.meta(ctx);
  return (
    (meta?.publishedRevisionId ?? null) === ctx.revisionId &&
    (meta?.publishedChecksum ?? null) === expectedChecksum
  );
}

async function eligible(io, ctx, chunks) {
  const ids = [...new Set(chunks.map((c) => c.sourceId))];
  const valid = await io.sources(ctx, ids);
  return chunks.filter((c) => {
    const source = valid.get(c.sourceId);
    return source?.status === 'ready' && source.sourceRevisionId === c.sourceRevisionId;
  });
}

async function exposed(io, ctx, checksum, chunks, result) {
  if (!(await current(io, ctx, checksum))) return publicAnswer(abstention('changed_revision'), ctx);
  if (result.status !== 'answered') return publicAnswer(result, ctx);
  const cited = new Set(result.claims.flatMap((c) => c.citations.map((s) => s.sourceId)));
  const live = await eligible(
    io,
    ctx,
    chunks.filter((c) => cited.has(c.sourceId)),
  );
  const checked = validateGroundedAnswer(ctx, live, result);
  return publicAnswer(checked, ctx);
}

function publicAnswer(result, ctx) {
  if (result.status !== 'answered')
    return { status: 'abstained', message: result.message, revisionId: ctx.revisionId };
  return {
    status: 'answered',
    revisionId: ctx.revisionId,
    claims: result.claims.map((c) => ({
      text: c.text,
      citations: c.citations.map((s) => ({ ...s, citationId: citationId({ ...ctx, ...s }) })),
    })),
  };
}

export function makeHandler(io) {
  return async (event) => {
    const response = (statusCode, body) => ({
      statusCode,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      body: JSON.stringify(body),
    });
    try {
      const claims = event.requestContext?.authorizer?.jwt?.claims;
      if (claims?.token_use !== 'access' || !safeId(claims.sub)) fail(401, 'unauthorized');
      if (event.routeKey === 'GET /api/v1/usage') {
        const profile = await io.profile(claims.sub);
        if (!safeId(profile?.tenantId) || profile.usageRole !== 'admin') fail(403, 'forbidden');
        const day = new Date().toISOString().slice(0, 10);
        const row = await io.usage(profile.tenantId, day);
        return response(200, {
          day,
          requests: row?.requests ?? 0,
          inputTokens: row?.input ?? 0,
          outputTokens: row?.output ?? 0,
          microUsd: row?.money ?? 0,
        });
      }
      const baseId = event.pathParameters?.baseId;
      const ctx = await authorize(io, claims.sub, baseId);
      const meta = await io.meta(ctx);
      ctx.revisionId = meta?.publishedRevisionId ?? null;
      const checksum = meta?.publishedChecksum ?? null;
      ctx.checksum = checksum;
      if (ctx.revisionId !== null && (!safeId(ctx.revisionId) || !/^[a-f0-9]{64}$/.test(checksum)))
        fail(503, 'invalid_revision');
      if (event.routeKey === 'GET /api/v1/knowledge-bases/{baseId}/citations/{citationId}') {
        const id = event.pathParameters.citationId;
        if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(id) || !ctx.revisionId)
          fail(404, 'not_found');
        const chunks = await io.index(ctx, checksum);
        const found = findCitation(id, chunks);
        if (!found || !(await current(io, ctx, checksum)) || !(await eligible(io, ctx, [found])).length)
          fail(404, 'not_found');
        return response(200, { ...found, originalUrl: await io.originalUrl(ctx, found), expiresIn: 60 });
      }
      if (event.routeKey !== 'POST /api/v1/knowledge-bases/{baseId}/questions') fail(404, 'not_found');
      const key = event.headers?.['idempotency-key'] ?? event.headers?.['Idempotency-Key'];
      if (!safeId(key) || !event.body || event.body.length > 20000) fail(400, 'invalid_request');
      let body;
      try {
        body = JSON.parse(
          event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body,
        );
      } catch {
        fail(400, 'invalid_json');
      }
      if (
        typeof body?.question !== 'string' ||
        !body.question.trim() ||
        body.question.length > 2000 ||
        Object.keys(body).some((k) => k !== 'question')
      )
        fail(400, 'invalid_question');
      const question = body.question.trim();
      const hash = createHash('sha256')
        .update(JSON.stringify([ctx.subject, ctx.tenantId, baseId, ctx.revisionId, question]))
        .digest('hex');
      const replay = async (entry) => {
        if (entry.hash !== hash) fail(409, 'idempotency_conflict');
        if (entry.state !== 'done') return response(202, { status: 'pending' });
        const chunks = entry.result.status === 'answered' ? await io.index(ctx, checksum) : [];
        return response(200, await exposed(io, ctx, checksum, chunks, entry.result));
      };
      const prior = await io.request(ctx.tenantId, key);
      if (prior) return await replay(prior);
      const policy = await io.policy(ctx.tenantId);
      if (!validPolicy(policy, io.modelArn)) fail(503, 'usage_policy_unavailable');
      const chunks = ctx.revisionId ? await io.index(ctx, checksum) : [];
      const hits = retrieve(question, await eligible(io, ctx, chunks));
      const useModel = policy.mode === 'bedrock' && hits.length > 0;
      const input = useModel ? conversation(question, hits) : null;
      const inputTokens = useModel ? await io.count(input) : 0;
      if (!Number.isSafeInteger(inputTokens) || inputTokens < 0 || (useModel && inputTokens === 0))
        fail(503, 'invalid_token_count');
      const generate = useModel && inputTokens <= policy.maxInputTokens;
      const hold = metered(policy, generate ? inputTokens : 0, generate ? policy.maxOutputTokens : 0);
      const reservation = {
        id: key,
        hash,
        day: new Date().toISOString().slice(0, 10),
        policyVersion: policy.version,
        mode: policy.mode,
        modelArn: generate ? io.modelArn : null,
        inputMicroUsdPerMillion: policy.inputMicroUsdPerMillion,
        outputMicroUsdPerMillion: policy.outputMicroUsdPerMillion,
      };
      if (!(await io.reserve(ctx, reservation, policy, hold, hits))) {
        const existing = await io.request(ctx.tenantId, key);
        if (existing) return await replay(existing);
        if (
          !(await current(io, ctx, checksum)) ||
          (await eligible(io, ctx, hits)).length !== hits.length
        )
          fail(409, 'evidence_changed');
        fail(429, 'quota_or_policy_changed');
      }
      let result = abstention('no_evidence');
      let actual = metered(policy, 0, 0);
      if (
        hits.length &&
        (await current(io, ctx, checksum)) &&
        (await eligible(io, ctx, hits)).length === hits.length
      ) {
        if (generate) {
          // Una sola invocación. Cualquier fallo posterior a la reserva conserva el máximo hasta conciliación.
          const reply = await io.generate(input, policy.maxOutputTokens);
          actual = metered(policy, reply.usage?.inputTokens, reply.usage?.outputTokens);
          result = validateGroundedAnswer(ctx, hits, parseModelOutput(reply));
        } else if (useModel) {
          result = abstention('input_token_limit');
        } else {
          result = validateGroundedAnswer(ctx, hits, extract(hits));
        }
      }
      await io.settle(ctx.tenantId, reservation, hold, actual, result);
      return response(200, await exposed(io, ctx, checksum, hits, result));
    } catch (error) {
      return response(error instanceof ApiError ? error.status : 503, {
        error: error instanceof ApiError ? error.message : 'service_unavailable',
      });
    }
  };
}
