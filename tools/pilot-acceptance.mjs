import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const origin = 'https://citatrama-test.lynxpardelle.com';
const help = `Ensayo de dos organizaciones exclusivamente en ${origin}.
Usa Node 24. Configura PILOT_TOKEN_A y PILOT_TOKEN_B con access tokens de administradores
de organizaciones de prueba distintas, y PILOT_BASE_A y PILOT_BASE_B con identificadores
distintos que empiecen por pilot-qa-. Ambas bases deben ser dedicadas al ensayo, con
política extractiva y cupo disponible. No pases tokens como argumentos. La prueba crea
una fuente sintética, publica una revisión en A y retira la fuente al terminar. Se
conservan los registros, las revisiones y el consumo del ensayo. Ejecuta:
  node tools/pilot-acceptance.mjs`;
function requireCheck(valid, message) {
  if (!valid) throw new Error(message);
}

export async function exercise({
  tokenA,
  tokenB,
  baseA,
  baseB,
  request = fetch,
  sleep = pause,
  verifyQuota = false,
}) {
  requireCheck(tokenA && tokenB && tokenA !== tokenB, 'Faltan dos tokens distintos.');
  requireCheck(
    [baseA, baseB].every(
      (x) => typeof x === 'string' && /^pilot-qa-[a-zA-Z0-9_-]{1,72}$/.test(x),
    ) && baseA !== baseB,
    'Se requieren dos bases distintas y dedicadas con prefijo pilot-qa-.',
  );
  async function api(path, token, method = 'GET', body, key, expected = 200) {
    const headers = token ? { Authorization: 'Bearer ' + token } : {};
    if (body) headers['content-type'] = 'application/json';
    if (key) headers['Idempotency-Key'] = key;
    const reply = await request(origin + path, {
      method,
      body: body ? JSON.stringify(body) : undefined,
      headers,
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.timeout(35000),
    });
    requireCheck(
      reply.status === expected,
      method +
        ' ' +
        path.split('?')[0] +
        ' obtuvo ' +
        reply.status +
        ' (esperado ' +
        expected +
        ').',
    );
    return expected < 400 || expected === 429 ? reply.json() : null;
  }
  const health = await api('/api/health');
  requireCheck(
    health.status === 'ok' && health.stage === 'testing',
    'El host no acredita el ambiente testing.',
  );
  const route = (base, suffix) => '/api/v1/knowledge-bases/' + base + '/' + suffix;
  const list = route(baseA, 'sources');
  async function inventory() {
    const items = [];
    let revisionId = null,
      cursor;
    do {
      const page = await api(
        list + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''),
        tokenA,
      );
      items.push(...page.sources);
      revisionId = page.publishedRevisionId;
      cursor = page.nextCursor;
    } while (cursor);
    return { items, revisionId };
  }
  const initial = await inventory();
  requireCheck(
    initial.items.every((x) => x.status === 'revoked' && x.name.startsWith('ensayo-citatrama-')),
    'La base A contiene fuentes ajenas al historial de este ensayo.',
  );
  await api(route(baseB, 'sources'), tokenB);
  await api(list, tokenB, 'GET', null, null, 403);
  await api(route(baseB, 'sources'), tokenA, 'GET', null, null, 403);
  const runId = randomUUID(),
    text = 'El cartucho sintético de violeta requiere siete minutos de reposo.';
  const body = {
    name: 'ensayo-citatrama-' + runId + '.txt',
    sizeBytes: Buffer.byteLength(text),
    contentType: 'text/plain',
    sha256: createHash('sha256').update(text).digest('hex'),
  };
  const source = await api(list, tokenA, 'POST', body, runId, 201);
  requireCheck(/^[a-zA-Z0-9_-]{1,80}$/.test(source.sourceId), 'Identificador de fuente inválido.');
  const remove = () => api(list + '/' + source.sourceId, tokenA, 'DELETE');
  let retired = false;
  try {
    const again = await api(list, tokenA, 'POST', body, runId, 201);
    requireCheck(again.sourceId === source.sourceId, 'El reintento creó otra fuente.');
    const target = new URL(source.upload.url);
    requireCheck(
      target.protocol === 'https:' &&
        !target.username &&
        !target.password &&
        !target.port &&
        /(^|\.)s3([.-][a-z0-9-]+)?\.amazonaws\.com$/.test(target.hostname),
      'Destino de carga S3 inesperado.',
    );
    const form = new FormData();
    for (const [field, value] of Object.entries(source.upload.fields)) form.append(field, value);
    form.append('file', new Blob([text], { type: body.contentType }), body.name);
    const uploaded = await request(target, {
      method: 'POST',
      body: form,
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.timeout(30000),
    });
    requireCheck(uploaded.ok, 'S3 rechazó el formulario con HTTP ' + uploaded.status + '.');
    const deadline = Date.now() + 180000;
    for (;;) {
      const found = (await inventory()).items.find((x) => x.sourceId === source.sourceId);
      if (found?.status === 'ready') break;
      requireCheck(
        Date.now() < deadline && found?.status !== 'rejected',
        'La ingesta no llegó al estado ready.',
      );
      await sleep(2000);
    }
    const revision = { sourceIds: [source.sourceId], expectedRevisionId: initial.revisionId };
    const published = await api(route(baseA, 'revisions'), tokenA, 'POST', revision, null, 201);
    await api(route(baseA, 'revisions'), tokenA, 'POST', revision, null, 409);
    const question = {
      question: '¿Cuántos minutos de reposo requiere el cartucho sintético de violeta?',
    };
    const askId = randomUUID(),
      ask = () => api(route(baseA, 'questions'), tokenA, 'POST', question, askId);
    const usage = () => api('/api/v1/usage', tokenA);
    const before = await usage();
    if (verifyQuota)
      requireCheck(before.requests === 0, 'La organización del ensayo requiere un contador nuevo.');
    const answer = await ask();
    if (verifyQuota) {
      const next = await api(
        route(baseA, 'questions'),
        tokenA,
        'POST',
        question,
        randomUUID(),
        429,
      );
      requireCheck(
        next.error === 'quota_or_policy_changed',
        'La respuesta 429 no provino de la reserva de cuota.',
      );
    }
    const repeat = await ask(),
      after = await usage();
    requireCheck(
      answer.status === 'answered' &&
        answer.revisionId === published.revisionId &&
        JSON.stringify(answer) === JSON.stringify(repeat),
      'Fallo en respuesta con citas o reintento idempotente.',
    );
    requireCheck(
      before.day === after.day &&
        after.requests === before.requests + 1 &&
        ['inputTokens', 'outputTokens', 'microUsd'].every((k) => before[k] === after[k]),
      'Consumo inesperado en el ensayo extractivo.',
    );
    const citation = answer.claims?.[0]?.citations?.[0];
    requireCheck(
      citation?.sourceId === source.sourceId && /^[A-Za-z0-9_-]{43}$/.test(citation.citationId),
      'Fallo de procedencia.',
    );
    const citationPath = route(baseA, 'citations/' + citation.citationId);
    const fragment = await api(citationPath, tokenA);
    requireCheck(
      fragment.revisionId === published.revisionId &&
        fragment.text === text &&
        fragment.text.includes(citation.quote),
      'Fragmento incorrecto.',
    );
    const original = new URL(fragment.originalUrl);
    requireCheck(
      original.origin === target.origin &&
        original.searchParams.get('versionId') === fragment.sourceRevisionId &&
        fragment.expiresIn === 60,
      'Versión o destino del original incorrecto.',
    );
    const downloaded = await request(original, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
    requireCheck(
      downloaded.ok &&
        downloaded.headers.get('x-amz-version-id') === fragment.sourceRevisionId &&
        (await downloaded.text()) === text,
      'El original no coincide con la versión y el contenido de la cita.',
    );
    await api(citationPath, tokenB, 'GET', null, null, 403);
    await api(route(baseB, 'citations/' + citation.citationId), tokenB, 'GET', null, null, 404);
    await remove();
    retired = true;
    await api(citationPath, tokenA, 'GET', null, null, 404);
    requireCheck(
      (await ask()).status === 'abstained',
      'El reintento conservó una fuente retirada.',
    );
    requireCheck(
      (await usage()).requests === after.requests,
      'El retiro provocó un cargo adicional al reintentar.',
    );
    const result = { phase: 'testing', revisionId: published.revisionId, sourceRetired: true };
    if (verifyQuota)
      result.quota = {
        limit: 1,
        before: before.requests,
        newKeyHttp: 429,
        replayHttp: 200,
        requestsAfterReplay: after.requests,
        inputTokens: after.inputTokens,
        outputTokens: after.outputTokens,
        microUsd: after.microUsd,
      };
    return result;
  } finally {
    if (!retired) await remove();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--help')) console.log(help);
  else
    try {
      const result = await exercise({
        tokenA: process.env.PILOT_TOKEN_A,
        tokenB: process.env.PILOT_TOKEN_B,
        baseA: process.env.PILOT_BASE_A,
        baseB: process.env.PILOT_BASE_B,
      });
      console.log(JSON.stringify(result));
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
}
