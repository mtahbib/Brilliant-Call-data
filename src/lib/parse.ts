import * as XLSX from 'xlsx';
import type { CdrRow, LegKind } from './types';

/**
 * Column aliases. Exports from different PBX versions name columns slightly
 * differently, so each field is matched by any of several header spellings.
 */
const COLUMNS: Record<keyof Omit<CdrRow, 'key' | 'kind' | 'simple' | 'xdr' | 'hasRecording'>, string[]> = {
  account: ['account', 'account id', 'billing account'],
  from: ['from', 'caller', 'calling number', 'cli', 'source'],
  to: ['to', 'callee', 'called number', 'destination number', 'dialed number'],
  country: ['country', 'destination country'],
  description: ['description', 'destination', 'call type', 'type'],
  huntGroup: ['last hunting group', 'hunting group', 'hunt group'],
  start: ['connect time', 'start time', 'start', 'call start', 'date and time', 'date time', 'call date', 'date', 'datetime'],
  end: ['disconnect time', 'end time', 'end', 'call end'],
  durationSec: ['charged time', 'duration', 'billsec', 'talk time', 'call duration'],
  amount: ['amount', 'cost', 'charge', 'price'],
};

const norm = (s: unknown) =>
  String(s ?? '')
    .replace(/([a-z])([A-Z])/g, '$1 $2') // "DateAndTime" -> "Date And Time", "CallDuration" -> "Call Duration"
    .toLowerCase()
    .replace(/,.*$/, '') // "Charged time, hour:min:sec" -> "charged time"
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function findHeader(rows: unknown[][]): { index: number; map: Partial<Record<string, number>> } | null {
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const cells = rows[i].map(norm);
    const map: Partial<Record<string, number>> = {};
    for (const [field, aliases] of Object.entries(COLUMNS)) {
      if (!aliases.length) continue;
      let idx = cells.findIndex((c) => aliases.includes(c));
      if (idx < 0) idx = cells.findIndex((c) => aliases.some((a) => a.length > 3 && c.startsWith(a)));
      if (idx >= 0) map[field] = idx;
    }
    if (map.start !== undefined && (map.from !== undefined || map.to !== undefined)) return { index: i, map };
  }
  return null;
}

/**
 * Day/month order of slash dates. Bangladesh exports are usually dd/mm/yyyy, but some PBX screens
 * export mm/dd/yyyy ("12/26/2026 12:17:32 PM"). Decided per file from values that only fit one order.
 */
export type DateOrder = 'dmy' | 'mdy';
export function detectDateOrder(values: unknown[]): DateOrder {
  let dmy = 0, mdy = 0;
  for (const v of values) {
    const m = typeof v === 'string' && v.trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.]\d{4}/);
    if (!m) continue;
    if (+m[1] > 12) dmy++;
    else if (+m[2] > 12) mdy++;
  }
  return mdy > dmy ? 'mdy' : 'dmy';
}

export function parseDate(v: unknown, order: DateOrder = 'dmy'): number {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number') {
    // Excel serial date
    const d = XLSX.SSF.parse_date_code(v);
    return d ? new Date(d.y, d.m - 1, d.d, d.H, d.M, Math.round(d.S)).getTime() : NaN;
  }
  const s = String(v ?? '').trim();
  if (!s) return NaN;
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})[ T]?(\d{1,2})?:?(\d{2})?:?(\d{2})?/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)).getTime();
  // dd/mm/yyyy (Bangladesh convention) or mm/dd/yyyy when the file uses that order
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})[ T]?(\d{1,2})?:?(\d{2})?:?(\d{2})?\s*(am|pm)?/i);
  if (m) {
    let h = +(m[4] ?? 0);
    if (m[7]?.toLowerCase() === 'pm' && h < 12) h += 12;
    if (m[7]?.toLowerCase() === 'am' && h === 12) h = 0;
    const [day, month] = order === 'mdy' ? [+m[2], +m[1]] : [+m[1], +m[2]];
    if (month < 1 || month > 12 || day < 1 || day > 31) return NaN;
    return new Date(+m[3], month - 1, day, h, +(m[5] ?? 0), +(m[6] ?? 0)).getTime();
  }
  const t = Date.parse(s);
  return Number.isNaN(t) ? NaN : t;
}

export function parseDuration(v: unknown): number {
  if (typeof v === 'number') return v < 1 ? Math.round(v * 86400) : Math.round(v);
  if (v instanceof Date) return v.getHours() * 3600 + v.getMinutes() * 60 + v.getSeconds();
  const s = String(v ?? '').trim();
  if (!s) return 0;
  if (s.includes(':')) return s.split(':').reduce((acc, p) => acc * 60 + (parseFloat(p) || 0), 0);
  // "129 sec", "2 min 5 sec", "1 hr 3 min"; text such as "Missed Call" -> 0
  const unit = [...s.matchAll(/(\d+(?:\.\d+)?)\s*(h|hr|hour|m|min|minute|s|sec|second)s?\b/gi)];
  if (unit.length) return Math.round(unit.reduce((n, [, v, u]) => n + +v * (/^h/i.test(u) ? 3600 : /^m/i.test(u) ? 60 : 1), 0));
  return Math.round(parseFloat(s) || 0);
}

const str = (v: unknown) => String(v ?? '').trim();
const isExtension = (s: string) => /^\s*\d{2,6}\s*\(.+\)\s*$/.test(s);

/**
 * Simple CDR exports (From, To, DateAndTime, CallDuration) have no call-type column. One row is
 * one call, so the direction comes from who called whom:
 *   extension -> number    : outbound by that agent
 *   number    -> extension : inbound answered by that agent
 *   number    -> number    : inbound to the hotline/line (missed when there is no talk time)
 *   extension -> extension : internal
 */
export function classifyByShape(from: string, to: string): LegKind {
  const f = isExtension(from), t = isExtension(to);
  if (f && t) return 'internal';
  if (f) return 'outbound';
  return 'inbound';
}

export function classify(description: string, country: string): LegKind {
  const d = description.toLowerCase();
  if (d.includes('incoming from anywhere')) return 'inbound';
  if (d.includes('ivr')) return 'ivr';
  if (d.includes('incoming from network')) return 'network';
  if (d.includes('centrex') || d.includes('within the same')) return 'internal';
  if (d.includes('incoming')) return 'network';
  // Everything else is a destination we dialled. Country is NOT required: ported numbers
  // ("ported in robi") and short codes come with an empty Country but are still outbound and charged.
  if (country || d) return 'outbound';
  return 'other';
}

export interface ParseResult {
  rows: CdrRow[];
  skipped: number;
  sheet: string;
  simple?: boolean; // one row per call, no call-type or cost columns
}

export async function parseFile(file: File): Promise<ParseResult> {
  const isText = /\.(csv|txt|tsv)$/i.test(file.name);
  const wb = isText
    ? XLSX.read(await file.text(), { type: 'string', raw: true })
    : XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
  return parseWorkbook(wb);
}

export function parseWorkbook(wb: XLSX.WorkBook): ParseResult {
  for (const sheetName of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheetName], { header: 1, raw: true, defval: '' });
    const header = findHeader(rows);
    if (!header) continue;
    const { map } = header;
    const simple = map.description === undefined && map.country === undefined; // no call-type column
    const order = detectDateOrder(rows.slice(header.index + 1, header.index + 2001).map((r) => (map.start !== undefined ? r[map.start] : '')));
    const get = (r: unknown[], f: string) => (map[f] !== undefined ? r[map[f]!] : '');
    const out: CdrRow[] = [];
    let skipped = 0;
    for (const r of rows.slice(header.index + 1)) {
      const start = parseDate(get(r, 'start'), order);
      if (Number.isNaN(start)) {
        if (r.some((c) => str(c))) skipped++;
        continue;
      }
      const durationSec = parseDuration(get(r, 'durationSec'));
      let end = parseDate(get(r, 'end'), order);
      if (Number.isNaN(end)) end = start + durationSec * 1000;
      const row: Omit<CdrRow, 'key' | 'kind' | 'simple'> = {
        account: str(get(r, 'account')),
        from: str(get(r, 'from')),
        to: str(get(r, 'to')),
        country: str(get(r, 'country')),
        description: str(get(r, 'description')),
        huntGroup: str(get(r, 'huntGroup')),
        start,
        end,
        durationSec,
        amount: parseFloat(str(get(r, 'amount')).replace(/[^0-9.-]/g, '')) || 0,
      };
      out.push({
        ...row,
        kind: simple ? classifyByShape(row.from, row.to) : classify(row.description, row.country),
        ...(simple ? { simple: true } : {}),
        key: [row.account, row.from, row.to, row.description, start, durationSec].join('|'),
      });
    }
    return { rows: out, skipped, sheet: sheetName, simple };
  }
  throw new Error(
    'Could not find a call-record header row. Expected columns like "From", "To", "Connect time", "Charged time".',
  );
}
