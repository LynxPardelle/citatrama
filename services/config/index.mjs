// These OAuth endpoints identify the public browser client. PKCE keeps it secretless.
export async function handler() {
  const { COGNITO_ISSUER: issuer, COGNITO_CLIENT_ID: clientId, COGNITO_ORIGIN: origin } = process.env;
  const headers = { 'content-type': 'application/json', 'cache-control': 'no-store' };
  if (!issuer || !clientId || !origin) {
    return { statusCode: 503, headers, body: JSON.stringify({ error: 'identity_unavailable' }) };
  }
  return {
    statusCode: 200, headers,
    body: JSON.stringify({
      issuer, clientId,
      authorizationEndpoint: origin + '/oauth2/authorize',
      tokenEndpoint: origin + '/oauth2/token',
      logoutEndpoint: origin + '/logout',
    }),
  };
}
