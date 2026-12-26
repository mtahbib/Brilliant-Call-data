import type { DoctorDay, DoctorProfile, DoctorSettings } from './types';

/* ------------------------------------------------------------------ pay cycles */

export interface Cycle {
  id: string; // "2026-12" = the cycle that ENDS in Dec 2026
  from: string; // YYYY-MM-DD inclusive
  to: string; // YYYY-MM-DD inclusive
  label: string; // "26 Nov – 25 Dec 2026"
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ymd = (y: number, m: number, d: number) => {
  const x = new Date(y, m, d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};

/** Pay cycle a day belongs to. With endDay 25: 26 Nov … 25 Dec = cycle "2026-12". */
export function cycleOf(day: string, endDay: number): Cycle {
  const [y, m, d] = day.split('-').map(Number);
  const endMonth = d > endDay ? m : m - 1; // 0-based month the cycle ends in
  const end = new Date(y, endMonth, endDay);
  const start = new Date(y, endMonth - 1, endDay + 1);
  return {
    id: `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}`,
    from: ymd(start.getFullYear(), start.getMonth(), start.getDate()),
    to: ymd(end.getFullYear(), end.getMonth(), end.getDate()),
    label: `${start.getDate()} ${MONTHS[start.getMonth()]} – ${end.getDate()} ${MONTHS[end.getMonth()]} ${end.getFullYear()}`,
  };
}

export function cyclesIn(days: DoctorDay[], endDay: number): Cycle[] {
  const m = new Map<string, Cycle>();
  for (const d of days) {
    const c = cycleOf(d.day, endDay);
    m.set(c.id, c);
  }
  return [...m.values()].sort((a, b) => b.id.localeCompare(a.id));
}

export function previousCycle(c: Cycle, endDay: number): Cycle {
  const [y, m, d] = c.from.split('-').map(Number);
  return cycleOf(ymd(y, m - 1, d - 1), endDay);
}

/* ------------------------------------------------------------------ flags */

export type FlagKind = 'overload' | 'long-day' | 'short-rest' | 'high-pause' | 'idle';
export interface Flag {
  kind: FlagKind;
  day: string;
  text: string;
  severity: 'high' | 'medium';
}

export const FLAG_LABEL: Record<FlagKind, string> = {
  overload: 'Over shift',
  'long-day': 'Long day',
  'short-rest': 'Short rest',
  'high-pause': 'High pause',
  idle: 'No calls',
};

const h = (sec: number) => sec / 3600;
export const fmtH = (sec: number) => {
  const m = Math.round(sec / 60);
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
};

export function dayFlags(days: DoctorDay[], shiftHours: number, s: DoctorSettings): Flag[] {
  const flags: Flag[] = [];
  const sorted = [...days].sort((a, b) => a.day.localeCompare(b.day));
  sorted.forEach((d, i) => {
    if (d.rangeDays > 1) return; // multi-day totals can't be judged per day
    const over = h(d.loginSec) - shiftHours;
    // a long day is also over shift: report it once, as the more serious "long day"
    if (h(d.loginSec) > s.longDayHours)
      flags.push({ kind: 'long-day', day: d.day, severity: 'high', text: `${fmtH(d.loginSec)} logged in: ${fmtH(Math.max(0, over) * 3600)} over the ${shiftHours}h shift (long-day limit ${s.longDayHours}h)` });
    else if (over > 0.25) flags.push({ kind: 'overload', day: d.day, severity: over >= 2 ? 'high' : 'medium', text: `${fmtH(d.loginSec)} logged in, ${fmtH(over * 3600)} over the ${shiftHours}h shift` });
    if (d.loginSec > 1800 && (d.pauseSec / d.loginSec) * 100 >= s.highPausePct)
      flags.push({ kind: 'high-pause', day: d.day, severity: 'medium', text: `${Math.round((d.pauseSec / d.loginSec) * 100)}% of login time on pause (${fmtH(d.pauseSec)})` });
    if (h(d.workSec) >= s.idleHours && d.inAnswered + d.outDialed === 0)
      flags.push({ kind: 'idle', day: d.day, severity: 'medium', text: `${fmtH(d.workSec)} available with no calls handled` });
    const prev = sorted[i - 1];
    if (prev?.lastLogout && d.firstLogin) {
      const gap = (d.firstLogin - prev.lastLogout) / 3600000;
      // gaps under 30 min are one shift running past midnight, not a rest
      if (gap > 0.5 && gap < s.minRestHours) flags.push({ kind: 'short-rest', day: d.day, severity: 'high', text: `only ${gap.toFixed(1)}h rest since the previous logout` });
    }
  });
  return flags;
}

/* ------------------------------------------------------------------ summary & pay */

export interface DoctorSummary {
  id: string;
  name: string; // display name
  wallboardName: string;
  days: number;
  loginSec: number;
  workSec: number;
  pauseSec: number;
  talkSec: number;
  calls: number; // answered incoming + dialled
  inAnswered: number;
  outDialed: number;
  overloadSec: number;
  utilization: number; // talk ÷ work
  callsPerHour: number; // calls ÷ work hours
  // pay
  rate: number;
  shiftHours: number;
  paidBreakSec: number;
  countableSec: number; // exact work + paid break
  adjustHours: number; // manual ± correction this cycle
  payHours: number; // countable hours actually paid (rounded + correction)
  basePay: number;
  campaignHours: number;
  campaignPay: number;
  deduction: number;
  payable: number;
  flags: Flag[];
  multiDayRows: number;
}

export function summarise(
  id: string,
  days: DoctorDay[],
  profile: DoctorProfile | undefined,
  s: DoctorSettings,
  cycleId: string | null,
): DoctorSummary {
  const rate = profile?.rate ?? s.defaultRate;
  const shiftHours = profile?.shiftHours ?? s.shiftHours;
  let loginSec = 0, workSec = 0, pauseSec = 0, talkSec = 0, inAnswered = 0, outDialed = 0, overloadSec = 0, paidBreakSec = 0, countableSec = 0;
  for (const d of days) {
    loginSec += d.loginSec;
    workSec += d.workSec;
    pauseSec += d.pauseSec;
    talkSec += d.talkSec;
    inAnswered += d.inAnswered;
    outDialed += d.outDialed;
    const shiftSec = shiftHours * 3600 * d.rangeDays;
    overloadSec += Math.max(0, d.loginSec - shiftSec);
    const brk = s.breakPaid ? Math.min(d.pauseSec, (d.loginSec * s.maxPaidBreakPct) / 100) : 0;
    paidBreakSec += brk;
    let countable = d.workSec + brk;
    if (s.overloadPolicy === 'cap') countable = Math.min(countable, shiftSec);
    countableSec += countable;
  }
  const extras = cycleId ? profile?.extras?.[cycleId] : undefined;
  const campaignHours = extras?.campaignHours ?? 0;
  const deduction = extras?.deduction ?? 0;
  const adjustHours = extras?.adjustHours ?? 0;
  // countable hours: rounded to whole hours like the payroll sheet (or to the minute), then the manual ± correction
  const roundedHours = s.roundCountable === 'minute' ? Math.round(countableSec / 60) / 60 : Math.round(countableSec / 3600);
  const payHours = Math.max(0, roundedHours + adjustHours);
  const basePay = Math.round(payHours * rate);
  const campaignPay = Math.round(campaignHours * s.campaignRate);
  const name = days[0]?.name ?? id;
  return {
    id,
    name: profile?.displayName || name,
    wallboardName: name,
    days: days.reduce((n, d) => n + d.rangeDays, 0),
    loginSec, workSec, pauseSec, talkSec, inAnswered, outDialed,
    calls: inAnswered + outDialed,
    overloadSec,
    utilization: workSec ? talkSec / workSec : 0,
    callsPerHour: workSec ? (inAnswered + outDialed) / h(workSec) : 0,
    rate, shiftHours, paidBreakSec, countableSec, adjustHours, payHours, basePay, campaignHours, campaignPay, deduction,
    payable: basePay + campaignPay - deduction,
    flags: dayFlags(days, shiftHours, s),
    multiDayRows: days.filter((d) => d.rangeDays > 1).length,
  };
}

export function daysInCycle(all: DoctorDay[], c: Cycle | null) {
  return c ? all.filter((d) => d.day >= c.from && d.day <= c.to) : all;
}

export function byDoctor(days: DoctorDay[]) {
  const m = new Map<string, DoctorDay[]>();
  for (const d of days) {
    if (!m.has(d.doctorId)) m.set(d.doctorId, []);
    m.get(d.doctorId)!.push(d);
  }
  return m;
}

export const pct = (a: number, b: number) => (b ? (a - b) / b : null);
