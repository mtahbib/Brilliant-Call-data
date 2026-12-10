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
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: 'this-month', label: 'This month' },
  { id: 'last-month', label: 'Last month' },
  { id: 'this-quarter', label: 'This quarter' },
  { id: 'all', label: 'All data' },
  { id: 'custom', label: 'Custom' },
];

export function presetRange(id: string, dataStart: number, dataEnd: number): Range {
  const end = addDays(day0(dataEnd), 1);
  const e = new Date(dataEnd);
  switch (id) {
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
