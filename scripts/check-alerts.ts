// Tests Telegram missed-call alerts (server/alerts.ts) against a fake Brilliant API and a fake Telegram.
// Run: npm run check:alerts
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrilliantCdr, toApiTime } from '../server/cdr';
import { DropAlerts, MissedCallAlerts } from '../server/alerts';
import { Wallboard } from '../server/wallboard';

const ok: boolean[] = [];
const check = (n: string, c: boolean, d = '') => { ok.push(c); console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${d ? `  (${d})` : ''}`); };

const NOW = Date.now();
type R = Record<string, string>;
const recs: R[] = [];
let xdr = 1;
/** A hotline call `agoMin` minutes ago lasting `sec` seconds; answered → an agent leg with talk time. */
const call = (num: string, agoMin: number, sec: number, answered: boolean) => {
  const start = NOW - agoMin * 60_000, end = start + sec * 1000;
  const t = (x: number) => toApiTime(x, 0);
  const base = { CLI: num, call_id: `c${xdr}`, charged_amount: '0', destination: '', recording_url: '', disconnect_reason: 'Normal call clearing' };
  recs.push({ ...base, CLD: '09600000000', account_id: '09600000000', description: 'Incoming from Anywhere', connect_time: t(start), disconnect_time: t(end), charged_quantity: String(sec), XDR: String(xdr++) });
  recs.push({ ...base, CLD: answered ? '5002 (Test Agent)' : '8809600000810', account_id: '8809600000810', description: 'Calls within the same IP Centrex', connect_time: t(start + 3000), disconnect_time: t(answered ? end : start + 3000), charged_quantity: answered ? String(sec - 3) : '0', XDR: String(xdr++) });
};
call('+8801711000001', 120, 40, false); // missed 2 h ago (before the first start)
call('+8801711000002', 4, 30, false); // missed 4 min ago
call('+8801711000003', 3, 60, true); // answered
call('+8801711000004', 0.5, 10, false); // missed but just ended: wait until it settles

const sent: { chat: string; text: string }[] = [];
let wbCalls = 0;
const drops: { at: number; camp: string; num: string; st: string; wait: number; id: string }[] = [
  { at: NOW - 3 * 3600e3, camp: 'Neeramoy_CS', num: '01811000001', st: 'DROP', wait: 64, id: '1001.1' }, // before first start
  { at: NOW - 60e3, camp: 'Neeramoy_CS', num: '01811000002', st: 'DROP', wait: 30, id: '1002.1' },
  { at: NOW - 50e3, camp: 'OtherClient', num: '01811000003', st: 'DROP', wait: 10, id: '1003.1' }, // another campaign
];
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url!, 'http://x');
  const json = (b: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
  if (u.pathname.startsWith('/botTOKEN/sendMessage')) {
    let body = ''; for await (const ch of req) body += ch;
    const j = JSON.parse(body); sent.push({ chat: String(j.chat_id), text: j.text });
    return json({ ok: true, result: {} });
  }
  if (u.pathname.startsWith('/bot')) return json({ ok: false, description: 'Unauthorized' });
  if (u.pathname === '/wb/login_validetion.php') { res.setHeader('set-cookie', 'PHPSESSID=abc; path=/'); return res.end('LOGIN_OK'); }
  if (u.pathname === '/wb/reports/drop-real-result.php') {
    wbCalls++;
    if (!String(req.headers.cookie).includes('PHPSESSID=abc')) return res.end('<script>location="login.php"</script>');
    const p2 = (n: number) => String(n).padStart(2, '0');
    const t = (x: number) => { const d = new Date(x + 6 * 3600e3); return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`; };
    const tr = drops.map((d, i) => `<tr><td>${i + 1}</td><td>${t(d.at)}</td><td>${d.camp}</td><td>${d.num}</td><td>${d.st}</td><td>${d.wait}.00</td><td>ABANDON</td><td>VDCL</td><td>${d.id}</td><!--<td></td>--></tr>`).join('');
    return res.end(`<h3>Drop Report</h3><table><tr><th>No</th><th>Date</th><th>Campaign</th><th>Number</th><th>Status</th><th>Queue Wait</th><th>Term Reason</th><th>User</th><th>Unique ID</th><!--<th>Call Back</th>--></tr>${tr}</table>`);
  }
  if (u.pathname === '/api/v1/customer/cdr') {
    const from = u.searchParams.get('from_date')!, to = u.searchParams.get('to_date')!;
    const unsucc = u.searchParams.get('show_unsuccessful') === 'true';
    return json({ success: true, data: { cdrs: unsucc ? [] : recs.filter((r) => r.connect_time >= from && r.connect_time <= to) } });
  }
  res.statusCode = 404; json({});
});
await new Promise<void>((r) => server.listen(0, r));
const base = `http://127.0.0.1:${(server.address() as any).port}`;
const dir = mkdtempSync(join(tmpdir(), 'alerts-'));
const mk = () => {
  const cdr = new BrilliantCdr({ baseUrl: base, accessKey: 'k', secretKey: 's', tz: 'UTC', cacheDir: join(dir, 'cdr') });
  return new MissedCallAlerts({ botToken: 'TOKEN', chatIds: ['@test_channel'], stateFile: join(dir, 'state.json'), telegramBase: base }, cdr);
};

const a = mk();
const r1 = await a.run(NOW);
check('First start: only the recent settled missed call is alerted', r1.sent === 1 && sent.length === 1 && sent[0].text.includes('+8801711000002'), sent.map((s) => s.text.split('\n')[1]).join('; '));
check('Answered call is not alerted', !sent.some((s) => s.text.includes('+8801711000003')));
check('Call that just ended waits to settle', !sent.some((s) => s.text.includes('+8801711000004')));
check('Sent to the channel', sent.every((s) => s.chat === '@test_channel'));
check('Message format', /Missed call/.test(sent[0].text) && /Time: /.test(sent[0].text) && /Missed today: /.test(sent[0].text));

const r2 = await a.run(NOW + 2 * 60_000);
check('Two minutes later: the settled call is alerted, nothing repeats', r2.sent === 1 && sent.length === 2 && sent[1].text.includes('+8801711000004'));

call('+8801711000002', -1, 20, false); // same number calls again and is missed
const b = mk(); // restart: memory comes from the state file
const r3 = await b.run(NOW + 4 * 60_000);
check('After a restart: only the new missed call, no repeats', r3.sent === 1 && sent.length === 3 && sent[2].text.includes('+8801711000002'));
check('Repeat caller noted', /tried 2 times today/.test(sent[2].text), sent[2].text.split('\n').find((l) => l.includes('tried')) ?? '');

for (let i = 0; i < 7; i++) call(`+88019110000${i}${i}`, -3, 15, false);
const r4 = await b.run(NOW + 7 * 60_000);
check('Many at once → one summary message', r4.sent === 7 && sent.length === 4 && /7 missed calls/.test(sent[3].text));

const bad = new MissedCallAlerts({ botToken: 'WRONG', chatIds: ['@x'], stateFile: join(dir, 's2.json'), telegramBase: base }, new BrilliantCdr({ baseUrl: base, accessKey: 'k', secretKey: 's', tz: 'UTC', cacheDir: join(dir, 'cdr2') }));
let err = '';
await bad.send('x').catch((e) => (err = e.message));
check('Telegram error reported without the token', /Unauthorized/.test(err) && !err.includes('WRONG'), err);

// ---- doctors' line (wallboard drop report)
sent.length = 0;
const wb = new Wallboard({ base: `${base}/wb`, username: 'u', password: 'p', cacheDir: join(dir, 'wb') });
const tg = new MissedCallAlerts({ botToken: 'TOKEN', chatIds: ['@test_channel'], stateFile: join(dir, 'unused.json'), telegramBase: base }, new BrilliantCdr({ baseUrl: '', accessKey: '', secretKey: '', tz: 'UTC', cacheDir: join(dir, 'c3') }));
const mkD = () => new DropAlerts({ campaigns: ['Neeramoy_CS'], stateFile: join(dir, 'doctors.json') }, wb, tg);
const parsed = await wb.drops('2026-01-01', '2030-01-01');
check('Drop report parsed', parsed.length === 3 && parsed[0].waitSec === 64 && parsed[0].campaign === 'Neeramoy_CS' && Math.abs(parsed[0].time - drops[0].at) < 1000, `${parsed.length} rows`);
check('Works without the Brilliant API', tg.canSend && !tg.configured && mkD().configured);
const d1 = await mkD().run(NOW);
check("Doctors' line: recent drop alerted, old one and other campaign skipped", d1.sent === 1 && sent.length === 1 && sent[0].text.includes('01811000002') && /doctors' line/.test(sent[0].text), sent.map((x) => x.text.split('\n')[1]).join('; '));
check("Doctors' line: reason and wait shown", /hung up while waiting/.test(sent[0].text) && /Waited in queue: 30 s/.test(sent[0].text));
drops.push({ at: NOW + 20e3, camp: 'Neeramoy_CS', num: '01811000002', st: 'TIMEOT', wait: 120, id: '1004.1' });
const d2 = await mkD().run(NOW + 30e3);
check("Doctors' line: new drop alerted once after restart; repeat caller noted", d2.sent === 1 && sent.length === 2 && /queue timeout/.test(sent[1].text) && /tried 2 times today/.test(sent[1].text));
const d3 = await mkD().run(NOW + 60e3);
check("Doctors' line: nothing repeats", d3.sent === 0 && sent.length === 2);

server.closeAllConnections();
server.close();
rmSync(dir, { recursive: true, force: true });
console.log(ok.every(Boolean) ? '\nAll checks passed' : '\nSOME CHECKS FAILED');
process.exitCode = ok.every(Boolean) ? 0 : 1;
