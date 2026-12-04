import { AngularAppEngine, createRequestHandler } from '@angular/ssr';
import { env } from 'node:process';

const configuredOrigin = env['PUBLIC_ORIGIN'];
const engine = new AngularAppEngine({
  allowedHosts: ['localhost', '127.0.0.1', ...(configuredOrigin ? [new URL(configuredOrigin).hostname] : [])],
});

export const reqHandler = createRequestHandler(async (request) =>
  await engine.handle(request) ?? new Response(null, { status: 404 })
);
