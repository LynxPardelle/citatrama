const nonnegative = (n) => Number.isSafeInteger(n) && n >= 0;
const numericFields = [
  'maxRequests',
  'dailyInputTokens',
  'dailyOutputTokens',
  'dailyMicroUsd',
  'maxInputTokens',
  'maxOutputTokens',
  'inputMicroUsdPerMillion',
  'outputMicroUsdPerMillion',
];

export function validPolicy(policy, modelArn) {
  if (
    !policy ||
    typeof policy.version !== 'string' ||
    !policy.version ||
    !numericFields.every((k) => nonnegative(policy[k])) ||
    !['extractive', 'bedrock'].includes(policy.mode)
  )
    return false;
  return (
    policy.mode === 'extractive' ||
    Boolean(
      modelArn &&
      policy.modelArn === modelArn &&
      policy.maxInputTokens > 0 &&
      policy.maxInputTokens <= 65536 &&
      policy.maxOutputTokens > 0 &&
      policy.maxOutputTokens <= 8192 &&
      policy.inputMicroUsdPerMillion > 0 &&
      policy.outputMicroUsdPerMillion > 0,
    )
  );
}

export function metered(policy, input, output) {
  if (![input, output].every(nonnegative)) throw new Error('Invalid provider usage');
  const scaled =
    BigInt(input) * BigInt(policy.inputMicroUsdPerMillion) +
    BigInt(output) * BigInt(policy.outputMicroUsdPerMillion);
  const money = Number((scaled + 999999n) / 1000000n);
  if (!nonnegative(money)) throw new Error('Invalid charge');
  return { input, output, money };
}

export const requestKey = (tenantId, requestId) => ({
  pk: 'TENANT#' + tenantId + '#REQUEST#' + requestId,
  sk: 'META',
});
export const policyKey = (tenantId) => ({ pk: 'TENANT#' + tenantId, sk: 'POLICY' });
export const usageKey = (tenantId, day) => ({ pk: 'TENANT#' + tenantId, sk: 'USAGE#' + day });

export function reserveTransaction(table, ctx, reservation, policy, hold, evidence = []) {
  const fields = ['version', 'mode', ...numericFields];
  if (policy.mode === 'bedrock') fields.push('modelArn');
  const condition = {
    TableName: table,
    Key: policyKey(ctx.tenantId),
    ConditionExpression: fields.map((k) => '#' + k + ' = :' + k).join(' AND '),
    ExpressionAttributeNames: Object.fromEntries(fields.map((k) => ['#' + k, k])),
    ExpressionAttributeValues: Object.fromEntries(fields.map((k) => [':' + k, policy[k]])),
  };
  const counters = [
    ['requests', 1, policy.maxRequests],
    ['input', hold.input, policy.dailyInputTokens],
    ['output', hold.output, policy.dailyOutputTokens],
    ['money', hold.money, policy.dailyMicroUsd],
  ];
  if (counters.some(([, n, limit]) => n > limit)) return null;
  const daily = {
    TableName: table,
    Key: usageKey(ctx.tenantId, reservation.day),
    ConditionExpression: counters
      .map(([k]) => '(attribute_not_exists(#' + k + ') OR #' + k + ' <= :max' + k + ')')
      .join(' AND '),
    UpdateExpression: 'ADD ' + counters.map(([k]) => '#' + k + ' :' + k).join(', '),
    ExpressionAttributeNames: Object.fromEntries(counters.map(([k]) => ['#' + k, k])),
    ExpressionAttributeValues: Object.fromEntries(
      counters.flatMap(([k, n, limit]) => [
        [':' + k, n],
        [':max' + k, limit - n],
      ]),
    ),
  };
  const check = (Key, ConditionExpression, ExpressionAttributeValues, ExpressionAttributeNames) => ({
    ConditionCheck: {
      TableName: table,
      Key,
      ConditionExpression,
      ...(ExpressionAttributeValues && { ExpressionAttributeValues }),
      ...(ExpressionAttributeNames && { ExpressionAttributeNames }),
    },
  });
  const base = 'TENANT#' + ctx.tenantId + '#KB#' + ctx.knowledgeBaseId;
  const guard = [
    check({ pk: 'SUBJECT#' + ctx.subject, sk: 'PROFILE' }, 'tenantId = :t', { ':t': ctx.tenantId }),
    check(
      { pk: 'TENANT#' + ctx.tenantId + '#MEMBER#' + ctx.subject, sk: 'KB#' + ctx.knowledgeBaseId },
      '#s = :active AND #r IN (:admin,:reader)',
      { ':active': 'active', ':admin': 'admin', ':reader': 'reader' },
      { '#s': 'status', '#r': 'role' },
    ),
    ctx.revisionId
      ? check({ pk: base, sk: 'META' }, 'publishedRevisionId = :r AND publishedChecksum = :c', {
          ':r': ctx.revisionId,
          ':c': ctx.checksum,
        })
      : check({ pk: base, sk: 'META' }, 'attribute_not_exists(publishedRevisionId)'),
  ];
  const versions = new Map(evidence.map((c) => [c.sourceId, c.sourceRevisionId]));
  for (const [sourceId, version] of versions) {
    guard.push(
      check(
        { pk: base, sk: 'SOURCE#' + sourceId },
        '#s = :ready AND sourceRevisionId = :v',
        { ':ready': 'ready', ':v': version },
        { '#s': 'status' },
      ),
    );
  }
  return [
    { ConditionCheck: condition },
    {
      Put: {
        TableName: table,
        Item: { ...requestKey(ctx.tenantId, reservation.id), ...reservation, hold, state: 'reserved' },
        ConditionExpression: 'attribute_not_exists(pk)',
      },
    },
    { Update: daily },
    ...guard,
  ];
}

export function settleTransaction(table, tenantId, reservation, hold, actual, result) {
  if (['input', 'output', 'money'].some((k) => !nonnegative(actual[k]) || actual[k] > hold[k]))
    throw new Error('Uncertain provider usage');
  return [
    {
      Update: {
        TableName: table,
        Key: requestKey(tenantId, reservation.id),
        ConditionExpression: '#state = :reserved AND #hash = :hash',
        UpdateExpression: 'SET #state = :done, #result = :result, #actual = :actual',
        ExpressionAttributeNames: {
          '#state': 'state',
          '#result': 'result',
          '#actual': 'actual',
          '#hash': 'hash',
        },
        ExpressionAttributeValues: {
          ':reserved': 'reserved',
          ':hash': reservation.hash,
          ':done': 'done',
          ':result': result,
          ':actual': actual,
        },
      },
    },
    {
      Update: {
        TableName: table,
        Key: usageKey(tenantId, reservation.day),
        UpdateExpression: 'ADD #i :i, #o :o, #m :m',
        ExpressionAttributeNames: { '#i': 'input', '#o': 'output', '#m': 'money' },
        ExpressionAttributeValues: {
          ':i': actual.input - hold.input,
          ':o': actual.output - hold.output,
          ':m': actual.money - hold.money,
        },
      },
    },
  ];
}
