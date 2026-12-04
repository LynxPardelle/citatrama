import { createHash } from 'node:crypto';

const maxTextBytes = 10 * 1024 * 1024;
export const maxIndexBytes = 24 * 1024 * 1024;
const ignored = new Set(
  'a al como con cual cuales cuanto de del el en es esta este hay la las lo los me mi o para por puedo que se si sin su un una y'.split(
    ' ',
  ),
);

function terms(text) {
  const words =
    text
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(words.filter((word) => !ignored.has(word)));
}

export function readIndex(bytes, expected) {
  if (
    bytes.length > maxIndexBytes ||
    createHash('sha256').update(bytes).digest('hex') !== expected.checksum
  )
    throw new Error('Invalid index checksum or size');
  const index = JSON.parse(bytes.toString('utf8'));
  if (
    !['tenantId', 'knowledgeBaseId', 'revisionId'].every((key) => index[key] === expected[key]) ||
    !Array.isArray(index.chunks) ||
    index.chunks.length > 24000
  )
    throw new Error('Invalid index scope');
  const sources = new Map();
  const ids = new Set();
  let textBytes = 0;
  for (const c of index.chunks) {
    if (
      !c ||
      !['tenantId', 'knowledgeBaseId', 'revisionId'].every((key) => c[key] === expected[key]) ||
      c.status !== 'published' ||
      typeof c.text !== 'string' ||
      !c.text.length ||
      c.text.length > 8000 ||
      !['sourceId', 'sourceRevisionId', 'chunkId'].every(
        (key) => typeof c[key] === 'string' && c[key].length > 0 && c[key].length <= 1024,
      ) ||
      !Number.isSafeInteger(c.locator?.start) ||
      !Number.isSafeInteger(c.locator.end) ||
      c.locator.start < 0 ||
      c.locator.end < c.locator.start
    )
      throw new Error('Invalid chunk');
    const key = JSON.stringify([c.sourceId, c.sourceRevisionId, c.chunkId]);
    if (ids.has(key) || (sources.has(c.sourceId) && sources.get(c.sourceId) !== c.sourceRevisionId))
      throw new Error('Ambiguous index');
    ids.add(key);
    sources.set(c.sourceId, c.sourceRevisionId);
    textBytes += Buffer.byteLength(c.text);
    if (textBytes > maxTextBytes || sources.size > 200) throw new Error('Index exceeds corpus limits');
  }
  return index.chunks;
}

// El umbral exige coincidencia de al menos la mitad de los términos distintos.
export function retrieve(question, chunks) {
  const requested = terms(question);
  if (!requested.size) return [];
  return chunks
    .map((chunk, order) => {
      const words = terms(chunk.text);
      let hits = 0;
      for (const term of requested) if (words.has(term)) hits++;
      return { chunk, order, hits, density: hits / Math.max(words.size, 1) };
    })
    .filter((match) => match.hits >= Math.ceil(requested.size / 2))
    .sort((a, b) => b.hits - a.hits || b.density - a.density || a.order - b.order)
    .slice(0, 8)
    .map((match) => match.chunk);
}
