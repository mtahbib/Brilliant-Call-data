/**
 * Date presets are anchored to the LAST date in the data, not the wall clock,
 * so an old export still shows a meaningful "this month / last month".
 */
export interface Range {
  from: number;
  to: number; // exclusive
}

const day0 = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d;
};
const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};

export const PRESETS: { id: string; label: string }[] = [
  { id: 'today', label: 'Latest day' },
  { id: 'week', label: 'Week (Sat–Fri)' },
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: 'this-month', label: 'This month' },
  { id: 'last-month', label: 'Last month' },
  { id: 'this-quarter', label: 'This quarter' },
  { id: 'all', label: 'All data' },
  { id: 'custom', label: 'Custom' },
];

/* ---------------------------------------------------------------- weeks (Saturday → Friday) */

/** Saturday 00:00 on or before t. A report week runs Saturday 12:00 AM → Friday 11:59:59 PM. */
export function weekStart(t: number): number {
  const d = day0(t);
  return addDays(d, -((d.getDay() + 1) % 7)).getTime(); // getDay(): Sat = 6 → 0 days back
}
export const weekRange = (from: number): Range => ({ from, to: addDays(new Date(from), 7).getTime() });
/** n whole Sat–Fri weeks ending with the week that starts on lastWeekStart. */
export const weekBlock = (lastWeekStart: number, n: number): Range => ({
  from: addDays(new Date(lastWeekStart), -7 * (Math.max(1, n) - 1)).getTime(),
  to: addDays(new Date(lastWeekStart), 7).getTime(),
});
/** How many Sat–Fri weeks a week range spans (1, 2, 3…). */
export const weeksCount = (r: Range) => Math.max(1, Math.round((r.to - r.from) / (7 * 86400000)));
/** Start of the last week in a week range. */
export const lastWeekStart = (r: Range) => addDays(new Date(r.to), -7).getTime();

export interface Week extends Range {
  label: string; // "Sat 19 Dec – Fri 25 Dec 2026"
}
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const D = (t: number, year = false) => {
  const d = new Date(t);
  return `${WD[d.getDay()]} ${d.getDate()} ${MO[d.getMonth()]}${year ? ` ${d.getFullYear()}` : ''}`;
};
/** "Sat 28 Nov – Fri 11 Dec 2026" for any Sat–Fri range (one or more weeks). */
export function rangeLabel(r: Range): string {
  return `${D(r.from)} – ${D(r.to - 1, true)}`;
}
export function weekLabel(from: number): string {
  const to = weekRange(from).to - 1;
  return `${D(from)} – ${D(to, true)}`;
}
/** Every Sat–Fri week that has data, newest first. */
export function weeksIn(dataStart: number, dataEnd: number): Week[] {
  const out: Week[] = [];
  for (let w = weekStart(dataEnd); w >= weekStart(dataStart); w = addDays(new Date(w), -7).getTime()) out.push({ ...weekRange(w), label: weekLabel(w) });
  return out;
}
/**
 * Default week: the newest week in the data whose Friday has already ended on the calendar
 * (on Saturday 26 Dec that is Sat 19 – Fri 25 Dec), else the newest week in the data.
 */
export function defaultWeek(dataStart: number, dataEnd: number, now = Date.now()): number {
  const weeks = weeksIn(dataStart, dataEnd);
  return (weeks.find((w) => w.to <= now) ?? weeks[0]).from;
}

export function presetRange(id: string, dataStart: number, dataEnd: number): Range {
  const end = addDays(day0(dataEnd), 1);
  const e = new Date(dataEnd);
  switch (id) {
    case 'week':
      return weekRange(defaultWeek(dataStart, dataEnd));
    case 'today':
      return { from: day0(dataEnd).getTime(), to: end.getTime() };
    case '7d':
      return { from: addDays(end, -7).getTime(), to: end.getTime() };
    case '30d':
      return { from: addDays(end, -30).getTime(), to: end.getTime() };
    case 'this-month':
      return { from: new Date(e.getFullYear(), e.getMonth(), 1).getTime(), to: end.getTime() };
    case 'last-month':
      return { from: new Date(e.getFullYear(), e.getMonth() - 1, 1).getTime(), to: new Date(e.getFullYear(), e.getMonth(), 1).getTime() };
    case 'this-quarter': {
      const q = Math.floor(e.getMonth() / 3) * 3;
      return { from: new Date(e.getFullYear(), q, 1).getTime(), to: end.getTime() };
    }
    default:
      return { from: day0(dataStart).getTime(), to: end.getTime() };
  }
}

/**
 * The comparison period. Calendar presets compare like-for-like:
 * "this month" (1st → latest day) vs the same number of days of last month,
 * "last month" vs the month before. Everything else uses the equal-length window just before.
 */
export function previousRange(id: string, r: Range): Range {
  const f = new Date(r.from);
  if (id === 'week') {
    // the same number of Sat–Fri weeks right before (1 week vs the week before, 2 weeks vs the 2 before…)
    const days = Math.round((r.to - r.from) / 86400000);
    return { from: addDays(f, -days).getTime(), to: r.from };
  }
  if (id === 'this-month') {
    const days = Math.round((r.to - r.from) / 86400000);
    const from = new Date(f.getFullYear(), f.getMonth() - 1, 1);
    const monthEnd = new Date(f.getFullYear(), f.getMonth(), 1);
    return { from: from.getTime(), to: Math.min(addDays(from, days).getTime(), monthEnd.getTime()) };
  }
  if (id === 'last-month') {
    return { from: new Date(f.getFullYear(), f.getMonth() - 1, 1).getTime(), to: r.from };
  }
  if (id === 'this-quarter') {
    const days = Math.round((r.to - r.from) / 86400000);
    const from = new Date(f.getFullYear(), f.getMonth() - 3, 1);
    return { from: from.getTime(), to: Math.min(addDays(from, days).getTime(), r.from) };
  }
  const len = r.to - r.from;
  return { from: r.from - len, to: r.from };
}

export function comparisonLabel(id: string): string {
  switch (id) {
    case 'today':
      return 'vs previous day';
    case 'week':
      return 'vs the same number of weeks before (Sat–Fri)';
    case 'this-month':
      return 'vs same days last month';
    case 'last-month':
      return 'vs the month before';
    case 'this-quarter':
      return 'vs same days last quarter';
    case 'all':
      return '';
    default:
      return 'vs previous period';
  }
}
