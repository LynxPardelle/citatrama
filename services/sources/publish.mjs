import { randomUUID, createHash } from 'node:crypto';
import { fail, fields, id } from './api.mjs';

export async function publish(repo, ctx, body) {
  fields(body, ['sourceIds', 'expectedRevisionId']);
  const { sourceIds, expectedRevisionId } = body;
  if (
    !Array.isArray(sourceIds) ||
    sourceIds.length < 1 ||
    sourceIds.length > 200 ||
    !sourceIds.every(id) ||
    new Set(sourceIds).size !== sourceIds.length ||
    (expectedRevisionId !== null && !id(expectedRevisionId))
  )
    fail(400, 'invalid_revision');
  const meta = await repo.meta(ctx);
  if ((meta?.publishedRevisionId ?? null) !== expectedRevisionId) fail(409, 'revision_conflict');
  const revisionId = randomUUID(),
    chunks = [];
  const { tenantId, knowledgeBaseId } = ctx;
  let sizeBytes = 0;
  // Read in bounded batches so a maximum-size base stays within request and memory limits.
  for (let offset = 0; offset < sourceIds.length; offset += 8) {
    const sources = await Promise.all(
      sourceIds.slice(offset, offset + 8).map((s) => repo.source(ctx, s)),
    );
    for (const source of sources) {
      if (
        source?.status !== 'ready' ||
        !Number.isSafeInteger(source.sizeBytes) ||
        source.sizeBytes < 1
      )
        fail(409, 'source_not_ready');
      sizeBytes += source.sizeBytes;
    }
    if (sizeBytes > 10 * 1024 * 1024) fail(413, 'revision_too_large');
    const sets = await Promise.all(sources.map((s) => repo.chunks(ctx, s)));
    for (const [i, source] of sources.entries())
      for (const { chunkId, text, locator } of sets[i]) {
        chunks.push({
          tenantId,
          knowledgeBaseId,
          revisionId,
          sourceId: source.sourceId,
          sourceRevisionId: source.sourceRevisionId,
          chunkId,
          text,
          locator,
          status: 'published',
        });
      }
  }
  const index = JSON.stringify({ tenantId, knowledgeBaseId, revisionId, chunks });
  if (Buffer.byteLength(index) > 24 * 1024 * 1024) fail(413, 'revision_too_large');
  const publishedChecksum = createHash('sha256').update(index).digest('hex');
  await repo.writeIndex(ctx, revisionId, index);
  await repo.commit(ctx, {
    revisionId,
    expectedRevisionId,
    publishedChecksum,
    sourceEpoch: meta?.sourceEpoch ?? 0,
    sourceIds,
    sizeBytes,
  });
  return { revisionId };
}
