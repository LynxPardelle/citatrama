import { afterEach, describe, expect, it, vi } from 'vitest';
import { Auth } from './auth';

const config = { clientId: 'test-client', issuer: 'https://issuer.example',
  authorizationEndpoint: 'https://login.example/authorize', tokenEndpoint: 'https://login.example/token',
  logoutEndpoint: 'https://login.example/logout' };

function callback(state: string) {
  sessionStorage.setItem('citatrama.oauth.transaction', JSON.stringify({
    state: 'original', verifier: 'test-verifier', created: Date.now(),
  }));
  vi.stubGlobal('location', { origin: 'https://app.example', href: 'https://app.example/callback?code=test-code&state=' + state });
  vi.stubGlobal('history', { replaceState: vi.fn() });
}

afterEach(() => { sessionStorage.clear(); vi.unstubAllGlobals(); });

describe('sesión de CitaTrama', () => {
  it('rechaza una transacción de otra pestaña antes de intercambiar el código', async () => {
    callback('mismatch');
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    await expect(new Auth().finish()).rejects.toThrow('inicio de sesión');
    expect(request).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('citatrama.oauth.transaction')).toBeNull();
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/callback');
  });

  it('canjea el código con PKCE y usa solamente el access token al consultar la API', async () => {
    callback('original');
    const request = vi.fn().mockResolvedValueOnce(Response.json(config))
      .mockResolvedValueOnce(Response.json({ access_token: 'example-access', id_token: 'example-id', token_type: 'Bearer', expires_in: 3600 }))
      .mockResolvedValueOnce(Response.json({ sources: [] }));
    vi.stubGlobal('fetch', request);
    const auth = new Auth();
    await auth.finish();
    expect(request.mock.calls[1][1].body.get('code_verifier')).toBe('test-verifier');
    expect(sessionStorage.length).toBe(0);
    expect(auth.signedIn()).toBe(true);
    await expect(auth.request('https://outside.example')).rejects.toThrow('Ruta');
    await auth.request('/api/v1/knowledge-bases/sample/sources');
    expect(request.mock.calls[2][1].headers.get('authorization')).toBe('Bearer example-access');
    request.mockResolvedValueOnce(new Response(null, { status: 401 }));
    await expect(auth.request('/api/v1/knowledge-bases/sample/sources')).rejects.toThrow('sesión');
    expect(auth.signedIn()).toBe(false);
  });
});
