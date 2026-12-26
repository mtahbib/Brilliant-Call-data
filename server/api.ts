import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Wallboard } from './wallboard';

/**
 * The Doctors API, shared by the local Vite server (server/plugin.ts) and the Vercel function
 * (scripts/vercel-output.mjs bundles server/vercel.ts):
 *
 *   GET  /api/auth/status                         → { required, ok, error? }
 *   POST /api/auth/login   { password }           → sets an HttpOnly session cookie (12 h)
 *   POST /api/auth/logout
 *   GET  /api/wallboard/status                    → { configured, lastSync, lastError }      (signed in)
 *   GET  /api/wallboard/days?from=YYYY-MM-DD&to=… → { days, fetched, cached }               (signed in)
 *   GET|PUT /api/doctors/profiles                 → doctor details, local file only           (signed in)
 *
 * The wallboard login (WALLBOARD_*) and APP_PASSWORD stay on the server and never reach the browser.
 */
export interface ApiConfig {
  wallboardUrl: string;
  wallboardUser: string;
  wallboardPass: string;
  cacheDir: string;
  /** Where doctor details are saved. null = no server storage (Vercel): the browser keeps them. */
  profilesFile: string | null;
  /** APP_PASSWORD. Empty = no lock (allowed only when requirePassword is false, i.e. on this computer). */
  password: string;
  /** AUTH_SECRET, optional: signs session cookies. Defaults to a key derived from the password. */
  secret: string;
  /** true on Vercel: doctor data is never served without a password. */
  requirePassword: boolean;
}

const COOKIE = 'bca_session';
const SESSION_HOURS = 12;

export function createApi(cfg: ApiConfig) {
  const wb = new Wallboard({
    base: cfg.wallboardUrl.replace(/\/+$/, ''),
    username: cfg.wallboardUser,
    password: cfg.wallboardPass,
    cacheDir: cfg.cacheDir,
  });
  // changing APP_PASSWORD signs everyone out
  const key = cfg.secret || createHash('sha256').update(`bca-session|${cfg.password}`).digest('hex');
  const sign = (exp: number) => createHmac('sha256', key).update(`bca|${exp}`).digest('base64url');
  const failures = new Map<string, { n: number; until: number }>(); // best-effort brute-force brake

  const validSession = (req: IncomingMessage) => {
    const m = (req.headers.cookie ?? '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
    if (!m) return false;
    const [expStr, sig] = decodeURIComponent(m[1]).split('.');
    const exp = Number(expStr);
    if (!exp || exp < Date.now() || !sig) return false;
    const good = Buffer.from(sign(exp));
    const got = Buffer.from(sig);
    return good.length === got.length && timingSafeEqual(good, got);
  };
  const samePassword = (given: string) => {
    const a = createHash('sha256').update(given).digest();
    const b = createHash('sha256').update(cfg.password).digest();
    return timingSafeEqual(a, b);
  };

  /** Handles /api/* requests. Returns false for paths it does not own. */
  return async function handle(req: IncomingMessage, res: ServerResponse, path: string, query: URLSearchParams): Promise<boolean> {
    if (!path.startsWith('/api/auth/') && !path.startsWith('/api/wallboard/') && !path.startsWith('/api/doctors/')) return false;
    const send = (code: number, body: unknown, headers: Record<string, string> = {}) => {
      res.statusCode = code;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
      res.end(JSON.stringify(body));
      return true;
    };
    const https = req.headers['x-forwarded-proto'] === 'https' || cfg.requirePassword;
    const cookie = (value: string, maxAge: number) =>
      `${COOKIE}=${encodeURIComponent(value)}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${https ? '; Secure' : ''}`;
    const misconfigured = cfg.requirePassword && !cfg.password;
    const locked = !!cfg.password;

    /* ---------------- auth ---------------- */
    if (path === '/api/auth/status') {
      return send(200, { required: locked || misconfigured, ok: !misconfigured && (!locked || validSession(req)), ...(misconfigured ? { error: 'APP_PASSWORD is not set on the server.' } : {}) });
    }
    if (path === '/api/auth/login') {
      if (req.method !== 'POST') return send(405, { error: 'POST only' });
      if (misconfigured) return send(503, { error: 'APP_PASSWORD is not set on the server.' });
      if (!locked) return send(200, { ok: true });
      const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
      const f = failures.get(ip);
      if (f && f.until > Date.now()) return send(429, { error: 'Too many attempts. Wait a minute and try again.' });
      let password = '';
      try {
        password = String((await readJson(req)).password ?? '');
      } catch {
        return send(400, { error: 'Bad request' });
      }
      if (!password || !samePassword(password)) {
        const n = (f?.n ?? 0) + 1;
        failures.set(ip, { n, until: n >= 5 ? Date.now() + 60_000 : 0 });
        await new Promise((r) => setTimeout(r, 600));
        return send(401, { error: 'Wrong password' });
      }
      failures.delete(ip);
      const exp = Date.now() + SESSION_HOURS * 3600_000;
      return send(200, { ok: true }, { 'Set-Cookie': cookie(`${exp}.${sign(exp)}`, SESSION_HOURS * 3600) });
    }
    if (path === '/api/auth/logout') {
      return send(200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
    }

    /* ---------------- everything below needs a session ---------------- */
    if (misconfigured) return send(503, { error: 'APP_PASSWORD is not set on the server, so doctor data is locked.' });
    if (locked && !validSession(req)) return send(401, { error: 'Sign in required' });

    if (path === '/api/doctors/profiles') {
      if (!cfg.profilesFile) return send(501, { error: 'No server storage here; details are kept in this browser.' });
      if (req.method === 'PUT') {
        try {
          const parsed = await readJson(req);
          if (typeof parsed !== 'object' || Array.isArray(parsed) || !parsed) throw new Error('expected an object');
          mkdirSync(dirname(cfg.profilesFile), { recursive: true });
          writeFileSync(cfg.profilesFile, JSON.stringify(parsed, null, 2));
          return send(200, { ok: true });
        } catch (e) {
          return send(400, { error: (e as Error).message });
        }
      }
      return send(200, existsSync(cfg.profilesFile) ? JSON.parse(readFileSync(cfg.profilesFile, 'utf8')) : {});
    }
    if (path === '/api/wallboard/status') return send(200, { configured: wb.configured, lastSync: wb.lastSync, lastError: wb.lastError });
    if (path === '/api/wallboard/days') {
      if (!wb.configured) return send(503, { error: 'Wallboard login is not set up. Set WALLBOARD_URL, WALLBOARD_USER and WALLBOARD_PASS.' });
      const from = query.get('from') ?? '';
      const to = query.get('to') ?? '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return send(400, { error: 'from/to must be YYYY-MM-DD' });
      try {
        return send(200, await wb.range(from, to));
      } catch (e) {
        wb.lastError = (e as Error).message;
        return send(502, { error: wb.lastError });
      }
    }
    return send(404, { error: 'Not found' });
  };
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 1_000_000) throw new Error('too large');
  }
  return JSON.parse(body || '{}');
}
