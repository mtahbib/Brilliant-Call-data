import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApi } from './api';

/**
 * Vercel serverless entry. Every /api/* request is routed here (see scripts/vercel-output.mjs).
 * Set these in Vercel → Project → Settings → Environment Variables (never in git):
 *   WALLBOARD_URL, WALLBOARD_USER, WALLBOARD_PASS, APP_PASSWORD, AUTH_SECRET (optional)
 * Without APP_PASSWORD the function refuses to serve doctor data.
 */
const handle = createApi({
  wallboardUrl: process.env.WALLBOARD_URL || '',
  wallboardUser: process.env.WALLBOARD_USER || '',
  wallboardPass: process.env.WALLBOARD_PASS || '',
  cacheDir: '/tmp/wallboard-cache', // only writable place; kept while the function instance is warm
  profilesFile: null, // doctor details (bank info) are not stored in the cloud; each browser keeps its own copy
  password: process.env.APP_PASSWORD || '',
  secret: process.env.AUTH_SECRET || '',
  requirePassword: true,
});

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://vercel');
  // routes rewrite /api/<route> → /api/handler?__route=<route>; fall back to the path itself
  const route = url.searchParams.get('__route');
  const path = route !== null ? `/api/${route}` : url.pathname;
  url.searchParams.delete('__route');
  if (!(await handle(req, res, path, url.searchParams))) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Not found' }));
  }
}
