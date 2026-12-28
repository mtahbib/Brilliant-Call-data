import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Wallboard } from './wallboard';
import { BrilliantCdr } from './cdr';
import { DropAlerts, MissedCallAlerts } from './alerts';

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
 *   GET  /api/cdr/status                          → { configured, lastSync, lastError }      (signed in)
 *   GET  /api/cdr/rows?from=YYYY-MM-DD&to=…       → { rows, days, fetched, cached, warnings } (signed in, ≤ 31 days)
 *   GET  /api/cdr/recording?xdr=id[,id…]          → the call's audio (MP3), or 404 { error }   (signed in)
 *   GET  /api/alerts/status                       → { configured, lastRun, lastSent, lastError } (signed in)
 *   POST /api/alerts/test[?sample=1]              → sends a test message (or the latest real missed call, marked TEST) (signed in)
 *   GET  /api/alerts/chats                        → chats/channels the bot was added to (find TELEGRAM_CHAT_ID) (signed in)
 *   POST /api/alerts/invite                       → a new invite link to the alert channel   (signed in)
 *   GET  /api/alerts/run?key=ALERT_SECRET         → checks for new missed calls and alerts (for a pinger; or signed in)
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
  /** Brilliant CDR API (call records). BRILLIANT_API_URL, BRILLIANT_ACCESS_KEY, BRILLIANT_SECRET_KEY, BRILLIANT_API_TZ */
  cdr: { baseUrl: string; accessKey: string; secretKey: string; tz: string; cacheDir: string };
  /** Telegram missed-call alerts. TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, ALERT_SECRET (for /api/alerts/run) */
  alerts: { botToken: string; chatIds: string[]; stateFile: string; secret: string; /** doctors' line: wallboard campaigns to alert on (WALLBOARD_ALERT_CAMPAIGNS) */ dropCampaigns: string[] };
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
  const cdr = new BrilliantCdr(cfg.cdr);
  const alerts = new MissedCallAlerts(cfg.alerts, cdr);
  const drops = new DropAlerts({ campaigns: cfg.alerts.dropCampaigns, stateFile: cfg.alerts.stateFile.replace(/\.json$/, '') + '-doctors.json' }, wb, alerts);
  let alertRunning: Promise<unknown> | null = null;
  let dropRunning: Promise<unknown> | null = null;
  /** One check of each kind at a time (the local timer and a pinger may overlap). */
  const runHotline = () => (alertRunning ??= alerts.run().finally(() => (alertRunning = null)));
  const runDrops = () => (dropRunning ??= drops.run().finally(() => (dropRunning = null)));
  /** Both sources; one failing does not stop the other. */
  const runAlerts = async () => {
    const [hotline, doctors] = await Promise.allSettled([alerts.configured ? runHotline() : null, drops.configured ? runDrops() : null]);
    const pick = (r: PromiseSettledResult<unknown>) => (r.status === 'fulfilled' ? r.value : { error: (r.reason as Error).message });
    return { hotline: pick(hotline), doctors: pick(doctors) };
  };
  const anyAlerts = () => alerts.configured || drops.configured;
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
  const handle = async function handle(req: IncomingMessage, res: ServerResponse, path: string, query: URLSearchParams): Promise<boolean> {
    if (!['/api/auth/', '/api/wallboard/', '/api/doctors/', '/api/cdr/', '/api/alerts/'].some((p) => path.startsWith(p))) return false;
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

    /* ---------------- alert pinger: its own key instead of a session ---------------- */
    const pingKey = String(req.headers['x-alert-key'] ?? query.get('key') ?? '');
    if (path === '/api/alerts/run' && pingKey) {
      const good = cfg.alerts.secret && createHash('sha256').update(pingKey).digest().equals(createHash('sha256').update(cfg.alerts.secret).digest());
      if (!good) {
        await new Promise((r) => setTimeout(r, 600));
        return send(401, { error: 'Wrong key' });
      }
      if (!anyAlerts()) return send(503, { error: 'Telegram alerts are not set up.' });
      try {
        return send(200, await runAlerts());
      } catch (e) {
        return send(502, { error: (e as Error).message });
      }
    }

    /* ---------------- everything below needs a session ---------------- */
    if (misconfigured) return send(503, { error: 'APP_PASSWORD is not set on the server, so the data is locked.' });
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
    if (path === '/api/cdr/status') return send(200, { configured: cdr.configured, lastSync: cdr.lastSync, lastError: cdr.lastError });
    if (path === '/api/alerts/status')
      return send(200, {
        configured: anyAlerts(),
        chats: cfg.alerts.chatIds.length,
        pinger: !!cfg.alerts.secret,
        hotline: { configured: alerts.configured, lastRun: alerts.lastRun, lastSent: alerts.lastSent, lastError: alerts.lastError },
        doctors: { configured: drops.configured, campaigns: cfg.alerts.dropCampaigns, lastRun: drops.lastRun, lastSent: drops.lastSent, lastError: drops.lastError },
      });
    if (path.startsWith('/api/alerts/') && !cfg.alerts.botToken) return send(503, { error: 'Set TELEGRAM_BOT_TOKEN first.' });
    if (path === '/api/alerts/chats') {
      try {
        return send(200, { chats: await alerts.recentChats() });
      } catch (e) {
        return send(502, { error: (e as Error).message });
      }
    }
    if (path === '/api/alerts/test') {
      if (req.method !== 'POST') return send(405, { error: 'POST only' });
      if (!cfg.alerts.chatIds.length) return send(503, { error: 'Set TELEGRAM_CHAT_ID first.' });
      try {
        if (query.get('sample')) {
          const r = query.get('sample') === 'doctors' ? await drops.sample() : await alerts.sample();
          return r.found ? send(200, { ok: true }) : send(404, { error: 'No missed calls recently to use as a sample.' });
        }
        await alerts.send('✅ Brilliant Call Analyser: missed-call alerts are connected.');
        return send(200, { ok: true });
      } catch (e) {
        return send(502, { error: (e as Error).message });
      }
    }
    if (path === '/api/alerts/invite') {
      if (req.method !== 'POST') return send(405, { error: 'POST only' });
      if (!cfg.alerts.chatIds.length) return send(503, { error: 'Set TELEGRAM_CHAT_ID first.' });
      try {
        return send(200, { link: await alerts.inviteLink() });
      } catch (e) {
        return send(502, { error: (e as Error).message });
      }
    }
    if (path === '/api/alerts/run') {
      if (!anyAlerts()) return send(503, { error: 'Telegram alerts are not set up.' });
      try {
        return send(200, await runAlerts());
      } catch (e) {
        return send(502, { error: (e as Error).message });
      }
    }
    if (path === '/api/cdr/recording') {
      if (!cdr.configured) return send(503, { error: 'The call-record API is not set up.' });
      const ids = (query.get('xdr') ?? '').split(',').filter((x) => /^\d{1,20}$/.test(x)).slice(0, 4);
      if (!ids.length) return send(400, { error: 'xdr must be one or more numeric ids' });
      try {
        const r = await cdr.recording(ids);
        if ('missing' in r) return send(404, { error: r.missing });
        res.statusCode = 200;
        res.setHeader('Content-Type', r.type);
        res.setHeader('Content-Length', String(r.body.length));
        res.setHeader('Cache-Control', 'private, max-age=3600');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.end(r.body);
        return true;
      } catch (e) {
        return send(502, { error: (e as Error).message });
      }
    }
    if (path === '/api/cdr/rows') {
      if (!cdr.configured) return send(503, { error: 'The call-record API is not set up. Set BRILLIANT_API_URL, BRILLIANT_ACCESS_KEY and BRILLIANT_SECRET_KEY.' });
      const from = query.get('from') ?? '';
      const to = query.get('to') ?? '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return send(400, { error: 'from/to must be YYYY-MM-DD' });
      if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > 31) return send(400, { error: 'Ask for at most 31 days at a time' });
      try {
        return send(200, await cdr.range(from, to));
      } catch (e) {
        cdr.lastError = (e as Error).message;
        return send(502, { error: cdr.lastError });
      }
    }
    return send(404, { error: 'Not found' });
  };
  /** Local server only: check for missed calls every minute in the background. */
  const startAlertTimer = () => {
    if (!anyAlerts()) return null;
    // errors are kept in lastError and shown in the app
    const hot = () => alerts.configured && runHotline().catch(() => {});
    const doc = () => drops.configured && runDrops().catch(() => {});
    setTimeout(() => (hot(), doc()), 5_000);
    const t1 = setInterval(hot, 60_000); // Brilliant: records arrive late anyway
    const t2 = setInterval(doc, 30_000); // wallboard: near real time
    return { close: () => (clearInterval(t1), clearInterval(t2)) };
  };
  return Object.assign(handle, { startAlertTimer });
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 1_000_000) throw new Error('too large');
  }
  return JSON.parse(body || '{}');
}
