import * as XLSX from 'xlsx';
import type { CdrRow, LegKind } from './types';

/**
 * Column aliases. Exports from different PBX versions name columns slightly
 * differently, so each field is matched by any of several header spellings.
 */
const COLUMNS: Record<keyof Omit<CdrRow, 'key' | 'kind'>, string[]> = {
  account: ['account', 'account id', 'billing account'],
  from: ['from', 'caller', 'calling number', 'cli', 'source'],
  to: ['to', 'callee', 'called number', 'destination number', 'dialed number'],
  country: ['country', 'destination country'],
  description: ['description', 'destination', 'call type', 'type'],
  huntGroup: ['last hunting group', 'hunting group', 'hunt group'],
  start: ['connect time', 'start time', 'start', 'call start', 'date', 'datetime'],
  end: ['disconnect time', 'end time', 'end', 'call end'],
  durationSec: ['charged time', 'duration', 'billsec', 'talk time', 'call duration'],
  amount: ['amount', 'cost', 'charge', 'price'],
};

const norm = (s: unknown) =>
  String(s ?? '')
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

function parseDate(v: unknown): number {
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
  // dd/mm/yyyy (Bangladesh convention)
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})[ T]?(\d{1,2})?:?(\d{2})?:?(\d{2})?\s*(am|pm)?/i);
  if (m) {
    let h = +(m[4] ?? 0);
    if (m[7]?.toLowerCase() === 'pm' && h < 12) h += 12;
    if (m[7]?.toLowerCase() === 'am' && h === 12) h = 0;
    return new Date(+m[3], +m[2] - 1, +m[1], h, +(m[5] ?? 0), +(m[6] ?? 0)).getTime();
  }
  const t = Date.parse(s);
  return Number.isNaN(t) ? NaN : t;
}

function parseDuration(v: unknown): number {
  if (typeof v === 'number') return v < 1 ? Math.round(v * 86400) : Math.round(v);
  if (v instanceof Date) return v.getHours() * 3600 + v.getMinutes() * 60 + v.getSeconds();
  const s = String(v ?? '').trim();
  if (!s) return 0;
  if (s.includes(':')) return s.split(':').reduce((acc, p) => acc * 60 + (parseFloat(p) || 0), 0);
  return Math.round(parseFloat(s) || 0);
}

const str = (v: unknown) => String(v ?? '').trim();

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
    const get = (r: unknown[], f: string) => (map[f] !== undefined ? r[map[f]!] : '');
    const out: CdrRow[] = [];
    let skipped = 0;
    for (const r of rows.slice(header.index + 1)) {
      const start = parseDate(get(r, 'start'));
      if (Number.isNaN(start)) {
        if (r.some((c) => str(c))) skipped++;
        continue;
      }
      const durationSec = parseDuration(get(r, 'durationSec'));
      let end = parseDate(get(r, 'end'));
      if (Number.isNaN(end)) end = start + durationSec * 1000;
      const row: Omit<CdrRow, 'key' | 'kind'> = {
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
        kind: classify(row.description, row.country),
        key: [row.account, row.from, row.to, row.description, start, durationSec].join('|'),
      });
    }
    return { rows: out, skipped, sheet: sheetName };
  }
  throw new Error(
    'Could not find a call-record header row. Expected columns like "From", "To", "Connect time", "Charged time".',
  );
}
