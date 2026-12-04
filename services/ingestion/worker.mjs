import { createHash, randomUUID } from 'node:crypto';
const invalid = () => Object.assign(new Error('invalid_source'), { invalidSource: true });
export function extract(bytes, { sizeBytes, sha256 }) {
  if (
    bytes.length !== sizeBytes ||
    bytes.length > 1048576 ||
    createHash('sha256').update(bytes).digest('hex') !== sha256
  )
    throw invalid();
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw invalid();
  }
  if (!text.trim() || /[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(text)) throw invalid();
  const chunks = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + 4000, text.length);
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    const part = text.slice(start, end);
    if (part.trim()) chunks.push({ chunkId: 'c' + start, text: part, locator: { start, end } });
    start = end;
  }
  return chunks;
}
async function processMessage(repo, message) {
  const event = JSON.parse(message.body);
  if (
    event.source !== 'aws.s3' ||
    event['detail-type'] !== 'Object Created' ||
    event.detail?.bucket?.name !== repo.bucket
  )
    return;
  const object = event.detail?.object;
  const match =
    /^sources\/([A-Za-z0-9_-]{1,80})\/([A-Za-z0-9_-]{1,80})\/([A-Za-z0-9_-]{1,80})\/original$/.exec(
      object?.key,
    );
  const version = object?.['version-id'];
  if (
    !match ||
    typeof version !== 'string' ||
    !version ||
    version === 'null' ||
    version.length > 1024
  )
    return;
  const [, tenantId, knowledgeBaseId, sourceId] = match;
  const info = {
    tenantId,
    knowledgeBaseId,
    sourceId,
    key: object.key,
    version,
    owner: randomUUID(),
  };
  const row = await repo.source(info);
  if (
    !row ||
    row.key !== info.key ||
    row.sizeBytes !== object.size ||
    row.sizeBytes > 1048576 ||
    !['awaiting', 'processing'].includes(row.status)
  )
    return;
  if (row.sourceRevisionId && row.sourceRevisionId !== version) return;
  if (!(await repo.claim(info))) throw new Error('lease_busy');
  let result;
  try {
    const chunks = extract(await repo.read(info, row.sizeBytes), row);
    result = { status: 'ready', ...(await repo.save(info, JSON.stringify(chunks))) };
  } catch (error) {
    if (!error.invalidSource) throw error;
    result = { status: 'rejected' };
  }
  await repo.finish(info, result);
}
export function createWorker(repo) {
  return async (event) => {
    const batchItemFailures = [];
    for (const record of event.Records) {
      try {
        await processMessage(repo, record);
      } catch {
        batchItemFailures.push({ itemIdentifier: record.messageId });
      }
    }
    return { batchItemFailures };
  };
}
