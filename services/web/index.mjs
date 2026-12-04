import { readFile } from 'node:fs/promises';
import { reqHandler } from './server/server.mjs';
import { assets } from './assets.mjs';

// Only the files explicitly included in the browser build are addressable.
const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' };

export async function handler(event) {
  const method = event.requestContext?.http?.method;
  if (!['GET', 'HEAD'].includes(method)) return { statusCode: 405, headers: { ...headers, allow: 'GET, HEAD' } };
  const pathname = event.rawPath;
  if (typeof pathname !== 'string' || !pathname.startsWith('/') || /[\\?#]/.test(pathname) ||
      pathname.includes('//') || pathname.includes('%') || pathname.split('/').some(part => part.startsWith('.'))) {
    return { statusCode: 400, headers };
  }
  const asset = assets.get(pathname);
  if (asset) {
    const bytes = method === 'HEAD' ? null : await readFile(new URL('./browser' + pathname, import.meta.url));
    return { statusCode: 200, headers: { ...headers, 'content-type': asset.type, 'cache-control': asset.cache },
      isBase64Encoded: true, body: bytes?.toString('base64') ?? '' };
  }
  if (pathname === '/api' || pathname.startsWith('/api/') || pathname.split('/').at(-1).includes('.')) {
    return { statusCode: 404, headers };
  }
  const origin = new URL(process.env.PUBLIC_ORIGIN);
  if (origin.protocol !== 'https:') throw new Error('PUBLIC_ORIGIN must use HTTPS.');
  // Authentication codes and request credentials never enter the renderer.
  const response = await reqHandler(new Request(new URL(pathname, origin)));
  return { statusCode: response.status, headers: { ...Object.fromEntries(response.headers), ...headers },
    body: method === 'HEAD' ? '' : await response.text() };
}
