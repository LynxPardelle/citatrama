import { createHash } from 'node:crypto';

export function citationId(chunk) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        chunk.tenantId,
        chunk.knowledgeBaseId,
        chunk.revisionId,
        chunk.sourceId,
        chunk.sourceRevisionId,
        chunk.chunkId,
      ]),
    )
    .digest('base64url');
}

export function findCitation(id, chunks) {
  const chunk = chunks.find((item) => citationId(item) === id);
  if (!chunk) return null;
  const { sourceId, sourceRevisionId, chunkId, text, locator, revisionId } = chunk;
  return { sourceId, sourceRevisionId, chunkId, text, locator, revisionId };
}
