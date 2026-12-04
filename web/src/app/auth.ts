import { Injectable, signal } from '@angular/core';

interface AuthConfig {
  issuer: string;
  clientId: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  logoutEndpoint: string;
}

const transactionKey = 'citatrama.oauth.transaction';
function base64url(input: Uint8Array) {
  return btoa(String.fromCharCode(...input)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

@Injectable({ providedIn: 'root' })
export class Auth {
  readonly signedIn = signal(false);
  readonly notice = signal('');
  private token = '';
  private expiresAt = 0;

  private async configuration(): Promise<AuthConfig> {
    const response = await fetch('/api/config', { cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) throw new Error('El acceso a este ambiente aún no está disponible.');
    const cfg: AuthConfig = await response.json();
    if (!cfg.clientId || !cfg.issuer || !cfg.authorizationEndpoint || !cfg.tokenEndpoint || !cfg.logoutEndpoint)
      throw new Error('La configuración de acceso está incompleta.');
    const endpointOrigin = new URL(cfg.authorizationEndpoint).origin;
    if (![cfg.authorizationEndpoint, cfg.tokenEndpoint, cfg.logoutEndpoint].every(raw =>
      raw.startsWith('https://') && new URL(raw).origin === endpointOrigin)) {
      throw new Error('La configuración de acceso es inválida.');
    }
    return cfg;
  }

  async login() {
    const cfg = await this.configuration();
    const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const verifier = base64url(crypto.getRandomValues(new Uint8Array(48)));
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    sessionStorage.setItem(transactionKey, JSON.stringify({ state, verifier, created: Date.now() }));
    const url = new URL(cfg.authorizationEndpoint);
    url.search = new URLSearchParams({ client_id: cfg.clientId, response_type: 'code', scope: 'openid',
      redirect_uri: location.origin + '/callback', state, code_challenge: base64url(new Uint8Array(digest)),
      code_challenge_method: 'S256' }).toString();
    location.assign(url.href);
  }

  async finish() {
    const params = new URL(location.href).searchParams;
    history.replaceState(null, '', '/callback');
    const record = sessionStorage.getItem(transactionKey);
    sessionStorage.removeItem(transactionKey);
    const pending = record ? JSON.parse(record) : null;
    if (!pending || !params.get('code') || params.get('state') !== pending.state ||
        Date.now() - pending.created > 600_000) {
      throw new Error('El inicio de sesión caducó o fue cancelado. Inténtalo de nuevo.');
    }
    const cfg = await this.configuration();
    const response = await fetch(cfg.tokenEndpoint, { method: 'POST', credentials: 'omit', cache: 'no-store',
      redirect: 'error', body: new URLSearchParams({ grant_type: 'authorization_code', client_id: cfg.clientId,
        code: params.get('code')!, redirect_uri: location.origin + '/callback', code_verifier: pending.verifier }) });
    if (!response.ok) throw new Error('No se pudo completar el inicio de sesión.');
    const data = await response.json();
    if (data.token_type?.toLowerCase() !== 'bearer' || typeof data.access_token !== 'string' ||
        !(Number(data.expires_in) > 0)) throw new Error('La sesión recibida es inválida.');
    this.token = data.access_token;
    this.expiresAt = Date.now() + Number(data.expires_in) * 1000;
    this.notice.set('');
    this.signedIn.set(true);
  }

  clear() { this.token = ''; this.expiresAt = 0; this.signedIn.set(false); }

  async logout() {
    this.clear();
    this.notice.set('');
    const cfg = await this.configuration();
    const url = new URL(cfg.logoutEndpoint);
    url.search = new URLSearchParams({ client_id: cfg.clientId, logout_uri: location.origin + '/' }).toString();
    location.assign(url.href);
  }

  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    if (!path.startsWith('/api/v1/')) throw new Error('Ruta de servicio inválida.');
    if (!this.token || this.expiresAt <= Date.now()) {
      this.clear();
      this.notice.set('Tu sesión caducó. Vuelve a entrar.');
      throw new Error(this.notice());
    }
    const headers = new Headers(init.headers);
    headers.set('Authorization', 'Bearer ' + this.token);
    const response = await fetch(path, { ...init, headers, redirect: 'error', credentials: 'omit', cache: 'no-store' });
    if (response.status === 401) {
      this.clear(); this.notice.set('Tu sesión caducó. Vuelve a entrar.');
      throw new Error(this.notice());
    }
    if (response.status === 403) throw new Error('Tu cuenta no tiene permiso para esta operación.');
    if (response.status === 409) throw new Error('La revisión o la solicitud cambió. Actualiza el estado para continuar.');
    if (response.status === 429) throw new Error('Se alcanzó el límite de uso de esta base.');
    if (!response.ok) throw new Error('El servicio no pudo completar la operación (HTTP ' + response.status + ').');
    return response.json();
  }
}
