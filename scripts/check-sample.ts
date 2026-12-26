// Reconciliation check: every number the app shows must trace back to the raw file.
// Usage: npm run check [path-to-file.csv|xlsx]
// Prints the headline numbers, then PASS/FAIL for each consistency rule. Exits 1 on any FAIL.
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { parseWorkbook, parseDate, parseDuration, classifyByShape, detectDateOrder } from '../src/lib/parse';
import { weekStart, weekRange, previousRange, weekBlock, weeksCount } from '../src/lib/periods';
import {
  buildCalls, kpis, monthly, daily, agentTable, operatorTable, pendingCallbacks, heatmap,
} from '../src/lib/analytics';

const file = process.argv[2] ?? 'sample-data/CDR_Report_20261210105418.csv';
const wb = /\.(csv|txt)$/i.test(file)
  ? XLSX.read(readFileSync(file, 'utf8'), { type: 'string', raw: true })
  : XLSX.read(readFileSync(file), { type: 'buffer', cellDates: true });
const { rows, skipped } = parseWorkbook(wb);
const calls = buildCalls(rows);
const k = kpis(calls);
const end = calls.reduce((m, c) => Math.max(m, c.start), 0);
const start = calls.reduce((m, c) => Math.min(m, c.start), Infinity);

const round = (n: number) => Math.round(n * 100000) / 100000;
const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);
const byKind = (kind: string) => rows.filter((r) => r.kind === kind);

console.log(`\nFile: ${file}`);
console.log(`Rows read: ${rows.length}  (unreadable: ${skipped})`);
console.table(Object.fromEntries(['inbound', 'ivr', 'network', 'internal', 'outbound', 'other'].map((kd) => [kd, byKind(kd).length])));
console.log('Calls:', calls.length);
console.log({ ...k, answerRate: +k.answerRate.toFixed(4), connectRate: +k.connectRate.toFixed(4), cost: round(k.cost), avgTalkSec: +k.avgTalkSec.toFixed(1) });

const months = monthly(calls, end);
console.table(months.map((m) => ({
  month: m.month, days: m.days, partial: m.partial, inbound: m.inbound, answered: m.answered, missed: m.missed,
  answerRate: +(m.answerRate * 100).toFixed(1), outbound: m.outbound, callbacks: m.callbacks, newOut: m.newOut,
  outConnected: m.outConnected, talkMin: Math.round(m.talkSec / 60), cost: +m.cost.toFixed(2),
})));
const agents = agentTable(calls);
console.table(agents.map((a) => ({ agent: a.agent, inAns: a.inboundAnswered, out: a.outbound, cb: a.callbacks, new: a.newOut, outConn: a.outConnected, talkMin: Math.round(a.talkSec / 60), cost: +a.cost.toFixed(2) })));
const ops = operatorTable(calls);
console.table(ops.map((o) => ({ operator: o.operator, calls: o.calls, inbound: o.inbound, outbound: o.outbound, connected: o.connected, cost: +o.cost.toFixed(2) })));

/* ------------------------------------------------------------ checks */
let failed = 0;
const t2 = (x: string) => new Date(x).getTime();
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
console.log('\nReconciliation');
const rawCost = round(sum(rows, (r) => r.amount));
check('Every row is classified (no "other")', byKind('other').length === 0, `${byKind('other').length} unclassified`);
check('Cost = sum of "Amount, BDT" in the file', round(k.cost) === rawCost, `app ${round(k.cost)} vs file ${rawCost}`);
check('Only call rows carry a charge (IVR/ring legs are ৳0)', sum([...byKind('ivr'), ...byKind('network'), ...byKind('internal')], (r) => r.amount) === 0);
check('Inbound calls = "Incoming from Anywhere" rows', k.inbound === byKind('inbound').length, `${k.inbound}`);
check('Outbound calls = outbound rows', k.outbound === byKind('outbound').length, `${k.outbound}`);
check('Answered + missed = inbound', k.answered + k.missed === k.inbound);
check('Callbacks + new outbound = outbound', k.callbacks + k.newOut === k.outbound);
check('Outbound connected = outbound rows with charged time > 0', k.outConnected === byKind('outbound').filter((r) => r.durationSec > 0).length);
check('Monthly totals add up to the overall total', sum(months, (m) => m.total) === k.total && round(sum(months, (m) => m.cost)) === round(k.cost));
check('Daily totals add up', sum(daily(calls, start, end + 86400000), (d) => d.inbound + d.outbound) === k.total);
check('Agent table: inbound answered adds up', sum(agents, (a) => a.inboundAnswered) === k.answered);
check('Agent table: outbound adds up', sum(agents, (a) => a.outbound) === k.outbound);
check('Agent table: cost adds up', round(sum(agents, (a) => a.cost)) === round(k.cost));
check('Operator table: calls add up', sum(ops, (o) => o.calls) === k.total);
check('Heatmap total = inbound calls', heatmap(calls.filter((c) => c.direction === 'inbound')).flat().reduce((a, b) => a + b, 0) === k.inbound);
check('Pending-callback list = "callers awaiting callback" KPI', pendingCallbacks(calls).length === k.pendingCallbacks, `${k.pendingCallbacks}`);
{
  // every missed call marked "called back" must have an outbound call labelled "callback" to the same number
  const cbOut = calls.filter((c) => c.direction === 'outbound' && c.outType === 'callback');
  const orphan = calls.filter((c) => c.callback?.state === 'called-back' && !cbOut.some((o) => o.customerKey === c.customerKey && o.start > c.start));
  check('Missed-call status and outbound callback labels agree', orphan.length === 0, `${orphan.length} mismatches`);
}
check('Unique callers ≤ inbound calls; unique missed ≤ missed calls', k.uniqueCallers <= k.inbound && k.uniqueMissedCallers <= k.missed);
check('Need-callback callers ≤ unique missed callers', k.pendingCallbacks <= k.uniqueMissedCallers);
check('Unique callers = distinct numbers on inbound calls', k.uniqueCallers === new Set(calls.filter((c) => c.direction === 'inbound').map((c) => c.customerKey)).size);
// Weekly report: Saturday 12:00 AM → Friday 11:59:59 PM, compared with the Sat–Fri week before
{
  const t = (x: string) => new Date(x).getTime();
  check('Week: Sat 00:00 and Fri 23:59:59 fall in the same Sat–Fri week', weekStart(t('2026-12-19T00:00:00')) === t('2026-12-19T00:00:00') && weekStart(t('2026-12-25T23:59:59')) === t('2026-12-19T00:00:00'));
  check('Week: Sat 26 Dec 00:00:01 starts a new week', weekStart(t('2026-12-26T00:00:01')) === t('2026-12-26T00:00:00'));
  const w = weekRange(t('2026-12-19T00:00:00')), pw = previousRange('week', w);
  check('Week is 7 days; previous week = Sat 12 → Fri 18 Dec', w.to - w.from === 7 * 86400000 && pw.from === t('2026-12-12T00:00:00') && pw.to === w.from);
  const two = weekBlock(t('2026-12-05T00:00:00'), 2), ptwo = previousRange('week', two);
  check('2 weeks ending Fri 11 Dec = Sat 28 Nov 00:00 → Fri 11 Dec 23:59:59; compared with Sat 14 → Fri 27 Nov',
    two.from === t('2026-11-28T00:00:00') && two.to === t('2026-12-12T00:00:00') && weeksCount(two) === 2 && ptwo.from === t('2026-11-14T00:00:00') && ptwo.to === two.from);
  const three = weekBlock(t('2026-12-05T00:00:00'), 3), pthree = previousRange('week', three);
  check('3 weeks ending Fri 11 Dec = Sat 21 Nov → Fri 11 Dec; compared with Sat 31 Oct → Fri 20 Nov; both start on Saturday',
    three.from === t('2026-11-21T00:00:00') && weeksCount(three) === 3 && pthree.from === t('2026-10-31T00:00:00') && pthree.to === three.from && new Date(three.from).getDay() === 6 && new Date(pthree.from).getDay() === 6);
}
// Simple CDR exports (From, To, DateAndTime, CallDuration)
check('mm/dd/yyyy detected and parsed (12/26/2026 12:17:32 PM)', detectDateOrder(['12/26/2026 12:17:32 PM', '12/05/2026 1:00:00 AM']) === 'mdy' && parseDate('12/26/2026 12:17:32 PM', 'mdy') === t2('2026-12-26T12:17:32'));
check('dd/mm/yyyy stays the default', detectDateOrder(['26/12/2026 10:00']) === 'dmy');
check('"129 sec" = 129 s, "2 min 5 sec" = 125 s, "Missed Call" = 0', parseDuration('129 sec') === 129 && parseDuration('2 min 5 sec') === 125 && parseDuration('Missed Call') === 0);
check('Direction from From/To: ext→number outbound, number→ext / number→number inbound', classifyByShape('5002 (Agent)', '01800000000') === 'outbound' && classifyByShape('+8801800000000', '5002 (Agent)') === 'inbound' && classifyByShape('+8801800000000', '8809600000000') === 'inbound');
const rates = new Set(byKind('outbound').filter((r) => r.amount > 0 && r.durationSec > 0).map((r) => (r.amount / r.durationSec * 60).toFixed(3)));
console.log(`INFO  Per-minute rates seen in the file: ${[...rates].map((x) => `৳${x}`).join(', ')}`);
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
