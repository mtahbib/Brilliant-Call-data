// Doctors module self-test: parses a wallboard-style Daily Report and checks the pay maths
// against the manual honorarium sheet's rule: (working + break) hours × rate.
// Usage: npm run check:doctors [path-to-daily-report.xlsx]
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { parseDoctorWorkbook } from '../src/doctors/parse';
import { summarise, cycleOf, byDoctor } from '../src/doctors/analytics';
import { DEFAULT_SETTINGS } from '../src/doctors/types';
import { toDoctorDays } from '../server/wallboard';

let failed = 0;
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

// Same layout as the wallboard export (title row + header), fake doctor
const csv = `Daily Report
No,Date,Full Name,Login Duration,Login Time,Logout Time,Pause Time,Work Time,Total Talk Time,ACW,Calls Answered (Incoming),IBD Talk Time,IBD AVG Talk Time(IN),Dialed Call (Outgoing),Outgoing Call Answered,OBD Talk Time,OBD AVG Talk Time(OUT)
1,2026-12-24 00:00:01 -- 2026-12-24 23:59:59,Dr. Test One,09:30:00,2026-12-24 09:00:00,2026-12-24 18:30:00,01:30:00,08:00:00,02:00:00,00:00:00,20,01:40:00,00:05:00,5,3,00:20:00,00:06:40
2,2026-12-25 00:00:01 -- 2026-12-25 23:59:59,Dr. Test One,06:00:00,2026-12-25 01:00:00,2026-12-25 07:00:00,00:00:00,06:00:00,00:00:00,00:00:00,0,00:00:00,00:00:00,0,0,00:00:00,00:00:00
3,2026-12-26 00:00:01 -- 2026-12-26 23:59:59,Dr. Test One,04:00:00,2026-12-26 08:00:00,,02:00:00,02:00:00,00:10:00,00:00:00,2,00:10:00,00:05:00,0,0,00:00:00,00:00:00`;
const file = process.argv[2];
const wb = file ? XLSX.read(readFileSync(file), { type: 'buffer', cellDates: true }) : XLSX.read(csv, { type: 'string', raw: true });
const days = parseDoctorWorkbook(wb);
console.log(`Parsed ${days.length} doctor-days from ${file ?? 'built-in sample'}`);
if (!file) {
  check('3 rows parsed, title row skipped', days.length === 3);
  check('Login = work + pause', days.every((d) => d.loginSec === d.workSec + d.pauseSec));
  check('Missing logout = still logged in', days[2].lastLogout === null);
  check('Pay cycle: 25 Dec is in the Dec cycle, 26 Dec in Jan', cycleOf('2026-12-25', 25).id === '2026-12' && cycleOf('2026-12-26', 25).id === '2027-01');
  const dec = summarise('test one', days.filter((d) => d.day <= '2026-12-25'), undefined, DEFAULT_SETTINGS, '2026-12');
  check('Countable = work + break (break paid)', dec.countableSec === 15.5 * 3600, `${dec.countableSec / 3600}h`);
  check('Pay = whole countable hours × ৳150 (15.5h → 16h, like the payroll sheet)', dec.payHours === 16 && dec.payable === 2400, `${dec.payHours}h ৳${dec.payable}`);
  const decMin = summarise('test one', days.filter((d) => d.day <= '2026-12-25'), undefined, { ...DEFAULT_SETTINGS, roundCountable: 'minute' }, '2026-12');
  check('Pay to the minute when set: 15.5h × ৳150 = ৳2325', decMin.payable === 2325, `৳${decMin.payable}`);
  const adj = summarise('test one', days.filter((d) => d.day <= '2026-12-25'), { extras: { '2026-12': { adjustHours: 1, campaignHours: 4, deduction: 100 } } }, DEFAULT_SETTINGS, '2026-12');
  check('Correction + campaign − deduction: (16+1)×150 + 4×150 − 100 = ৳3050', adj.payable === 3050, `৳${adj.payable}`);
  check('Overload: 9.5h day is 1.5h over the 8h shift', dec.overloadSec === 1.5 * 3600);
  check('Short rest flagged (18:30 → 01:00 = 6.5h)', dec.flags.some((f) => f.kind === 'short-rest'));
  check('Idle flagged (6h work, 0 calls)', dec.flags.some((f) => f.kind === 'idle'));
  const capped = summarise('test one', days.filter((d) => d.day <= '2026-12-25'), undefined, { ...DEFAULT_SETTINGS, overloadPolicy: 'cap' }, '2026-12');
  check('Cap policy: countable capped at 8h/day', capped.countableSec === 14 * 3600, `${capped.countableSec / 3600}h`);
  const noBreak = summarise('test one', days.filter((d) => d.day <= '2026-12-25'), undefined, { ...DEFAULT_SETTINGS, breakPaid: false }, '2026-12');
  check('Break not paid: countable = work only', noBreak.countableSec === 14 * 3600);
  // the manual sheet's first row: 132h work + 35h break = 167h × 150 = 25,050
  const ref = summarise('ref', [{ ...days[0], loginSec: 167 * 3600, workSec: 132 * 3600, pauseSec: 35 * 3600, rangeDays: 30 }], undefined, DEFAULT_SETTINGS, null);
  check('Reference sheet row: 132h + 35h = 167h → ৳25,050', ref.payable === 25050, `৳${ref.payable}`);
  const withCampaign = summarise('ref', [{ ...days[0], loginSec: 100 * 3600, workSec: 81 * 3600, pauseSec: 19 * 3600, rangeDays: 30 }], { rate: 125, extras: { x: { campaignHours: 8 } } }, DEFAULT_SETTINGS, 'x');
  check('Reference row with ৳125 rate + 8 campaign h → ৳13,700', withCampaign.payable === 13700, `৳${withCampaign.payable}`);
  // live connector: the report endpoint may answer with HTML rows or DataTables JSON
  const html = `<tr><td>1</td><td>2026-12-24 00:00:01 -- 2026-12-24 23:59:59</td><td>Dr. Test Two</td><td>05:00:00</td><td>2026-12-24 08:00:00</td><td>2026-12-24 13:00:00</td><td>00:30:00</td><td>04:30:00</td><td>01:00:00</td><td>00:00:00</td><td>12</td><td>00:50:00</td><td>00:04:10</td><td>3</td><td>2</td><td>00:10:00</td><td>00:05:00</td></tr>`;
  const fromHtml = toDoctorDays(html, '2026-12-24');
  check('Live HTML rows (no header) parse', fromHtml.length === 1 && fromHtml[0].workSec === 4.5 * 3600 && fromHtml[0].inAnswered === 12, JSON.stringify(fromHtml[0]?.name));
  const json = JSON.stringify({ data: [['1', '', '<b>Dr. Test Three</b>', '02:00:00', '2026-12-24 20:00:00', '2026-12-24 22:00:00', '00:15:00', '01:45:00', '00:20:00', '00:00:00', '4', '00:15:00', '00:03:45', '1', '1', '00:05:00', '00:05:00']] });
  const fromJson = toDoctorDays(json, '2026-12-24');
  check('Live JSON rows parse, missing date filled with the requested day', fromJson.length === 1 && fromJson[0].day === '2026-12-24' && fromJson[0].name === 'Dr. Test Three');
} else {
  for (const [id, ds] of byDoctor(days)) {
    const s = summarise(id, ds, undefined, DEFAULT_SETTINGS, null);
    console.log(`${s.name.padEnd(28)} days ${String(s.days).padStart(3)}  login ${(s.loginSec / 3600).toFixed(1)}h  work ${(s.workSec / 3600).toFixed(1)}h  break ${(s.pauseSec / 3600).toFixed(1)}h  pay ৳${s.payable}  alerts ${s.flags.length}`);
  }
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
