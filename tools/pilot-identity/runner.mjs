import { randomUUID, randomBytes } from 'node:crypto';

export function createFixtureUser(side, runId = randomUUID()) {
  const label = runId + '-' + side;
  return {
    runId,
    email: 'pilot-' + label + '@citatrama.invalid',
    tenantId: 'qa-' + label,
    baseId: 'pilot-qa-' + label,
    password: randomBytes(30).toString('base64url') + 'aA9!',
  };
}
export function recordsFor(user) {
  const owner = { pilotRun: user.runId };
  return [
    {
      ...owner,
      pk: 'SUBJECT#' + user.sub,
      sk: 'PROFILE',
      tenantId: user.tenantId,
      usageRole: 'admin',
    },
    {
      ...owner,
      pk: 'TENANT#' + user.tenantId + '#MEMBER#' + user.sub,
      sk: 'KB#' + user.baseId,
      status: 'active',
      role: 'admin',
    },
    {
      ...owner,
      pk: 'TENANT#' + user.tenantId,
      sk: 'POLICY',
      version: 'qa-1',
      mode: 'extractive',
      dailyIngestionBytes: 65536,
      maxRequests: user.verifyQuota ? 1 : 30,
      dailyInputTokens: 0,
      dailyOutputTokens: 0,
      dailyMicroUsd: 0,
      maxInputTokens: 0,
      maxOutputTokens: 0,
      inputMicroUsdPerMillion: 0,
      outputMicroUsdPerMillion: 0,
    },
  ];
}
export async function runPilot(io, { verifyQuota = false } = {}) {
  const runId = randomUUID(),
    users = [];
  let step = 'alta';
  try {
    for (const side of ['a', 'b']) {
      const u = createFixtureUser(side, runId);
      u.verifyQuota = verifyQuota && side === 'a';
      // In case of a lost CreateUser response, cleanup checks the random run marker in Cognito.
      users.push(u);
      try {
        u.sub = await io.create(u);
      } catch (err) {
        if (['UsernameExistsException', 'AliasExistsException'].includes(err.name)) users.pop();
        throw err;
      }
      await io.password(u);
      u.mayHaveRecords = true;
      await io.grant(u);
    }
    step = 'OAuth PKCE';
    const [a, b] = users;
    const tokenA = await io.token(a),
      tokenB = await io.token(b);
    step = 'recorrido funcional';
    const result = await io.exercise({
      baseA: a.baseId,
      baseB: b.baseId,
      tokenA,
      tokenB,
      verifyQuota,
    });
    return { ...result, runId, tenantId: a.tenantId, knowledgeBaseId: a.baseId };
  } catch (error) {
    throw new Error('Falló ' + step + ' en ensayo ' + runId + ' (' + safeName(error) + ').');
  } finally {
    const failed = [];
    for (const u of users.reverse()) {
      if (u.mayHaveRecords) {
        try {
          await io.cleanRecords(u);
        } catch (error) {
          failed.push('tabla/' + safeName(error));
        }
      }
      try {
        await io.cleanUser(u);
      } catch (error) {
        failed.push('identidad/' + safeName(error));
      }
    }
    if (failed.length)
      throw new Error('Limpieza incompleta del ensayo ' + runId + ' (' + failed.join(', ') + ').');
  }
}
const safeName = (error) => (/^[A-Za-z]{1,64}$/.test(error?.name ?? '') ? error.name : 'Error');
