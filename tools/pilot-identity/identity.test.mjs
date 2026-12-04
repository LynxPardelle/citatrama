import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import { runPilot, recordsFor, createFixtureUser } from './runner.mjs';
import { oauthToken } from './oauth.mjs';

test('el modo de cuota limita sólo la organización efímera A', async () => {
  const limits=[];
  const result=await runPilot({
    create: async user=>user.baseId, password:async()=>{},
    grant: async user=>limits.push(recordsFor(user).find(r=>r.sk==='POLICY').maxRequests),
    cleanRecords:async()=>{},cleanUser:async()=>{},token:async user=>user.baseId,
    exercise:async options=>({verified:options.verifyQuota}),
  },{verifyQuota:true});
  assert.deepEqual(limits,[1,30]);
  assert.equal(result.verified,true);
});

test('un fallo después del alta de la segunda identidad limpia sólo perfiles sintéticos creados', async () => {
  const created = [],
    removed = [],
    members = [];
  await assert.rejects(
    runPilot({
      create: async (user) => {
        created.push(user);
        return 'sub-' + created.length;
      },
      password: async () => {},
      grant: async (user) => {
        members.push(user);
        if (members.length === 2) throw new Error('synthetic failure');
      },
      cleanRecords: async (user) => removed.push('db:' + user.email),
      cleanUser: async (user) => removed.push('pool:' + user.email),
      token: async () => assert.fail(),
      exercise: async () => assert.fail(),
    }),
  );
  assert.equal(created.length, 2);
  assert.notEqual(created[0].tenantId, created[1].tenantId);
  assert.ok(created.every((u) => u.email.endsWith('.invalid')));
  assert.equal(new Set(removed).size, 4);
  const rows = recordsFor(created[0]);
  assert.equal(rows.length, 3);
  assert.ok(rows.every((row) => row.pilotRun === created[0].runId));
  assert.equal(rows.find((row) => row.sk === 'POLICY').dailyMicroUsd, 0);
});
test('una colisión de usuario nunca admite cambiar su contraseña, perfil ni pertenencia', async () => {
  let touched = 0;
  await assert.rejects(
    runPilot({
      create: async () => {
        throw Object.assign(new Error(), { name: 'UsernameExistsException' });
      },
      password: async () => touched++,
      grant: async () => touched++,
      cleanRecords: async () => touched++,
      cleanUser: async () => touched++,
    }),
  );
  assert.equal(touched, 0);
});
test('PKCE completa formulario, verifica state y canjea el código en Chromium sin red externa', async () => {
  const browser = await chromium.launch(process.env.CITATRAMA_TEST_BROWSER === 'chrome' ? { channel: 'chrome' } : {});
  const ctx = await browser.newContext();
  const origin = 'https://citatrama-testing-123456789012.auth.us-east-1.amazoncognito.com';
  const cfg = { loginOrigin: origin, clientId: 'synthetic', issuer: 'https://issuer.invalid' };
  const user = { ...createFixtureUser('a'), sub: 'test-sub' };
  let auth,
    login = false,
    exchange = false;
  await ctx.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin && url.pathname === '/oauth2/authorize') {
      auth = url.searchParams;
      return route.fulfill({
        contentType: 'text/html',
        body: '<form action="/login" method="post"><input name="username"><input name="password" type="password"><button type="submit">Sign in</button></form>',
      });
    }
    if (url.origin === origin && url.pathname === '/login') {
      const data = new URLSearchParams(route.request().postData());
      assert.equal(data.get('username'), user.email);
      assert.equal(data.get('password'), user.password);
      login = true;
      const callback = auth.get('redirect_uri') + '?code=synthetic&state=' + auth.get('state');
      return route.fulfill({
        contentType: 'text/html',
        body: '<script>location.assign(' + JSON.stringify(callback) + ')</script>',
      });
    }
    if (url.origin === 'https://citatrama-test.lynxpardelle.com' && url.pathname === '/callback')
      return route.fulfill({ body: 'OK' });
    return route.abort();
  });
  const fakeToken =
    'test.' +
    Buffer.from(
      JSON.stringify({
        sub: user.sub,
        token_use: 'access',
        iss: cfg.issuer,
        client_id: cfg.clientId,
        scope: 'openid',
      }),
    ).toString('base64url') +
    '.test';
  try {
    const token = await oauthToken(ctx, cfg, user, async (url, opts) => {
      assert.equal(String(url), origin + '/oauth2/token');
      assert.ok(login);
      assert.equal(opts.body.get('code'), 'synthetic');
      assert.equal(auth.get('code_challenge_method'), 'S256');
      assert.equal(
        auth.get('code_challenge'),
        createHash('sha256').update(opts.body.get('code_verifier')).digest('base64url'),
      );
      exchange = true;
      return Response.json({ access_token: fakeToken, token_type: 'Bearer' });
    });
    assert.equal(token, fakeToken);
    assert.equal(exchange, true);
  } finally {
    await browser.close();
  }
});
