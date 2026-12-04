import { randomBytes, createHash } from 'node:crypto';

export const site = 'https://citatrama-test.lynxpardelle.com';
const callback = site + '/callback';
export async function oauthToken(context, cfg, user, request = fetch) {
  const page = await context.newPage(),
    verifier = randomBytes(48).toString('base64url'),
    state = randomBytes(32).toString('base64url');
  const expected = new URL(cfg.loginOrigin);
  if (
    !/^citatrama-testing-[0-9]{12}\.auth\.us-east-1\.amazoncognito\.com$/.test(expected.hostname) ||
    cfg.loginOrigin !== 'https://' + expected.hostname
  )
    throw new Error('Dominio Cognito inesperado.');
  const auth = new URL('/oauth2/authorize', cfg.loginOrigin);
  auth.search = new URLSearchParams({
    response_type: 'code',
    client_id: cfg.clientId,
    scope: 'openid',
    redirect_uri: callback,
    state,
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  }).toString();
  try {
    await page.route('**/*', async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin === site && url.pathname === '/callback' && req.method() === 'GET')
        return route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<title>Ensayo</title>',
        });
      if ((req.method() !== 'GET' || req.isNavigationRequest()) && url.origin !== cfg.loginOrigin)
        return route.abort();
      return route.fallback();
    });
    await page.goto(auth.href, { waitUntil: 'domcontentloaded' });
    const username = page
      .locator('input[name="username"]:visible, input[type="email"]:visible')
      .first();
    await username.waitFor();
    const form = username.locator('xpath=ancestor::form[1]');
    if (
      new URL(page.url()).origin !== cfg.loginOrigin ||
      new URL((await form.getAttribute('action')) || page.url(), page.url()).origin !==
        cfg.loginOrigin
    )
      throw new Error('Formulario de acceso inesperado.');
    await username.fill(user.email);
    await form.locator('input[type=password]:visible').fill(user.password);
    const [redirect] = await Promise.all([
      page.waitForRequest((req) => {
        const url = new URL(req.url());
        return req.isNavigationRequest() && url.origin === site && url.pathname === '/callback';
      }),
      form
        .locator('button[type=submit]:visible, input[type=submit]:visible')
        .first()
        .click({ noWaitAfter: true }),
    ]);
    const result = new URL(redirect.url()).searchParams;
    if (result.get('state') !== state || !result.get('code') || result.has('error'))
      throw new Error('Callback inesperado.');
    const res = await request(cfg.loginOrigin + '/oauth2/token', {
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: cfg.clientId,
        redirect_uri: callback,
        code: result.get('code'),
        code_verifier: verifier,
      }),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw new Error('Canje rechazado.');
    const { access_token: token, token_type: type } = await res.json();
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    if (
      type?.toLowerCase() !== 'bearer' ||
      claims.token_use !== 'access' ||
      claims.sub !== user.sub ||
      claims.iss !== cfg.issuer ||
      claims.client_id !== cfg.clientId ||
      !claims.scope?.split(' ').includes('openid')
    )
      throw new Error('Token de otra identidad o cliente.');
    return token;
  } finally {
    await page.close();
  }
}
