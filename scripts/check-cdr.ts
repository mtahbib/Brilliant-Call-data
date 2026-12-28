// Tests the Brilliant CDR connector (server/cdr.ts) against a fake API built from the documented response shape.
// Run: npm run check:cdr
import http from 'node:http';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrilliantCdr, toApiTime, fromApiTime, tzOffsetMinutes } from '../server/cdr';
import { buildCalls, kpis } from '../src/lib/analytics';

const ok: boolean[] = [];
const check = (n: string, c: boolean, d = '') => { ok.push(c); console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${d ? `  (${d})` : ''}`); };
const OFF = 360; // +06:00
const p2 = (n: number) => String(n).padStart(2, '0');
const local = (y: number, mo: number, d: number, h: number, mi: number, s: number) => `${y}-${p2(mo)}-${p2(d)} ${p2(h)}:${p2(mi)}:${p2(s)}`;

// ---- fake data: 25 Dec quiet (40 inbound legs + 10 outbound), 26 Dec busy (1300 legs), 6 failed outbound on each day
type R = Record<string, string | null>;
const recs: (R & { _ok: boolean })[] = [];
let xdr = 1;
const add = (day: number, h: number, mi: number, s: number, rec: Partial<R>, success = true) => recs.push({ CLD: null, CLI: null, call_id: `c${xdr}`, account_id: '8809600000000', charged_quantity: '0', charged_amount: '0', disconnect_reason: null, description: null, destination: null, recording_url: null, ...rec, connect_time: local(2026, 12, day, h, mi, s), disconnect_time: local(2026, 12, day, h, mi + 1, s), XDR: String(xdr++), _ok: success } as any);
for (let i = 0; i < 40; i++) add(25, 9 + (i % 10), i % 50, 0, { CLI: `+8801700000${p2(i)}`, CLD: '8809600000000', description: 'Incoming from Anywhere', charged_quantity: '60', charged_amount: '0' });
for (let i = 0; i < 10; i++) add(25, 11, i, 0, { CLI: '5002 (Test Agent)', CLD: `0170000${p2(i)}00`, description: 'GP 0170 Prefix', destination: '880170', charged_quantity: '30', charged_amount: '0.2' });
for (let i = 0; i < 1300; i++) add(26, Math.floor(i / 60) % 24, i % 60, (i * 7) % 60, { CLI: `+88018${String(i).padStart(8, '0')}`, CLD: '8809600000000', description: 'Incoming from Anywhere', charged_quantity: '20' });
for (const d of [25, 26]) for (let i = 0; i < 6; i++) add(d, 15, i, 0, { CLI: '5002 (Test Agent)', CLD: `0190000${p2(i)}00`, description: 'Robi 019', charged_quantity: '0' }, false);
// one record that is in BOTH lists (API returning successful ones with show_unsuccessful=true too)
const dup = recs[0];

const KEY = 'test-access', SECRET = 'test-secret';
let calls = 0;
const froms: string[] = [];
const server = http.createServer((req, res) => {
  const u = new URL(req.url!, 'http://x');
  const send = (c: number, b: unknown) => { res.statusCode = c; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
  const rec = u.pathname.match(/^\/api\/v1\/xdr\/(\d+)\/recording$/);
  if (rec) {
    if (req.headers['x-access-key'] !== KEY) return send(401, { detail: 'Missing access_key or secret_key in headers' });
    if (rec[1] !== '2') return send(404, { detail: 'XDR not found' });
    res.setHeader('content-type', 'audio/mpeg');
    return res.end(Buffer.from('ID3fake-mp3'));
  }
  if (u.pathname !== '/api/v1/customer/cdr') return send(404, { detail: 'Not Found' });
  if (req.headers['x-access-key'] !== KEY || req.headers['x-secret-key'] !== SECRET) return send(401, { detail: 'Missing access_key or secret_key in headers' });
  calls++;
  froms.push(u.searchParams.get('from_date')!);
  const from = u.searchParams.get('from_date')!, to = u.searchParams.get('to_date')!;
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(to)) return send(422, { detail: [{ msg: 'bad date' }] });
  const limit = Math.min(500, Number(u.searchParams.get('limit') ?? 100));
  const unsucc = u.searchParams.get('show_unsuccessful') === 'true';
  let list = recs.filter((r) => r.connect_time! >= from && r.connect_time! <= to && (unsucc ? !r._ok : r._ok));
  if (unsucc && dup.connect_time! >= from && dup.connect_time! <= to) list = [dup, ...list];
  const page = list.slice(0, limit).map(({ _ok, ...r }) => r);
  send(200, { success: true, message: 'ok', data: { cdrs: page, total: page.length } });
});
await new Promise<void>((r) => server.listen(0, r));
const base = `http://127.0.0.1:${(server.address() as any).port}`;
const cache = mkdtempSync(join(tmpdir(), 'cdrtest-'));

check('Time zone +06:00 parsed', tzOffsetMinutes('+06:00') === 360 && tzOffsetMinutes('UTC') === 0);
const t = fromApiTime('2026-12-26 00:00:00', OFF);
check('API time 26 Dec 00:00 (+06) = 25 Dec 18:00 UTC, and back', new Date(t).toISOString() === '2026-12-25T18:00:00.000Z' && toApiTime(t, OFF) === '2026-12-26 00:00:00');

const bad = new BrilliantCdr({ baseUrl: base, accessKey: 'nope', secretKey: 'nope', tz: '+06:00', cacheDir: cache });
let msg = '';
try { await bad.range('2026-12-25', '2026-12-25'); } catch (e) { msg = (e as Error).message; }
check('Wrong keys → clear error with the API message, keys not echoed', /401/.test(msg) && /Missing access_key/.test(msg) && !msg.includes('nope'), msg);

const api = new BrilliantCdr({ baseUrl: base, accessKey: KEY, secretKey: SECRET, tz: '+06:00', cacheDir: cache });
calls = 0;
const r1 = await api.range('2026-12-25', '2026-12-26');
const d25 = r1.rows.filter((r) => toApiTime(r.start, OFF).startsWith('2026-12-25')).length;
const d26 = r1.rows.filter((r) => toApiTime(r.start, OFF).startsWith('2026-12-26')).length;
check('Quiet day: all 56 records (40 in + 10 out + 6 failed), duplicate XDR dropped', d25 === 56, `${d25}`);
check('Busy day: all 1,306 records despite the 500 limit (window split)', d26 === 1306, `${d26}, ${calls} API calls`);
check('No warnings', r1.warnings.length === 0, r1.warnings.join('; '));
check('Rows classified: inbound + outbound', r1.rows.filter((r) => r.kind === 'inbound').length === 1340 && r1.rows.filter((r) => r.kind === 'outbound').length === 22);
check('Numeric destination not used as country (no fake "International")', r1.rows.every((r) => r.country === ''));
check('Times kept in Bangladesh time', toApiTime(r1.rows.find((r) => r.from === '+880170000000')!.start, OFF) === '2026-12-25 09:00:00');
const k = kpis(buildCalls(r1.rows));
check('Analytics run on API rows', k.inbound === 1340 && k.outbound === 22, `inbound ${k.inbound}, outbound ${k.outbound}, cost ৳${k.cost.toFixed(2)}`);
check('Past days cached; today never cached', readdirSync(cache).includes('v3-2026-12-25.json') && readdirSync(cache).includes('v3-2026-12-26.json') === (toApiTime(Date.now(), OFF).slice(0, 10) > '2026-12-26'));
calls = 0;
const r2 = await api.range('2026-12-25', '2026-12-25');
check('Second load of a past day uses the cache (0 API calls)', calls === 0 && r2.cached === 1, `${calls} calls`);

// The real API speaks UTC: requests are in UTC but days stay Bangladesh calendar days (00:00 BDT = 18:00 UTC the day before)
froms.length = 0;
const utc = new BrilliantCdr({ baseUrl: base, accessKey: KEY, secretKey: SECRET, tz: 'UTC', cacheDir: mkdtempSync(join(tmpdir(), 'cdrtest-utc-')) });
const r3 = await utc.range('2026-12-25', '2026-12-25');
check('UTC API: a Bangladesh day is requested as 18:00 UTC → 17:59:59 UTC', froms.every((f) => f === '2026-12-24 18:00:00'), froms[0]);
check('UTC API: times converted (09:00 UTC → 15:00 Bangladesh)', r3.rows.some((r) => toApiTime(r.start, OFF) === '2026-12-25 15:00:00'));

// Agent learned from a named leg is used for that extension's unnamed legs
const leg = (o: Partial<import('../src/lib/types').CdrRow>) => ({ account: '', from: '+8801711111111', to: '', country: '', description: '', huntGroup: '', start: 0, end: 0, durationSec: 0, amount: 0, kind: 'network', key: Math.random().toString(), ...o }) as import('../src/lib/types').CdrRow;
const t0 = Date.UTC(2026, 11, 25, 6);
const learned = buildCalls([
  leg({ account: 'ext-A', to: '5004 (Test Two)', start: t0 - 86400e3, end: t0 - 86400e3 }),
  leg({ kind: 'inbound', description: 'Incoming from Anywhere', start: t0, end: t0 + 90e3, durationSec: 90 }),
  leg({ account: 'ext-A', to: '8809600000123', start: t0 + 5e3, end: t0 + 90e3, durationSec: 85 }),
]).find((c) => c.direction === 'inbound');
check('Unnamed ring leg attributed via its account', learned?.agent === 'Test Two · 5004' && learned.connected, learned?.agent);

// Recordings: the first id has none, the second has audio; ids with none at all report "missing"
const got = await api.recording(['1', '2']);
check('Recording: falls through to the leg that has audio', 'body' in got && got.type === 'audio/mpeg' && got.body.toString() === 'ID3fake-mp3');
const none = await api.recording(['1', '3']);
check('Recording: none → reported as missing (not an error)', 'missing' in none && none.missing === 'XDR not found');
check('API rows carry XDR ids for recordings', r1.rows.every((r) => !!r.xdr));
const withIds = buildCalls(r1.rows).filter((c) => c.recXdrs?.length).length;
check('Calls carry recording ids', withIds === buildCalls(r1.rows).length, `${withIds} calls`);

server.close();
rmSync(cache, { recursive: true, force: true });
console.log(ok.every(Boolean) ? '\nAll checks passed' : '\nSOME CHECKS FAILED');
process.exit(ok.every(Boolean) ? 0 : 1);
