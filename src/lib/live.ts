import type { CdrRow, Dataset } from './types';
import { saveDataset } from './store';

/**
 * Live call records: the browser asks OUR server (/api/cdr/rows), which calls the Brilliant CDR API
 * with keys the browser never sees. Rows are kept in this browser like uploaded files.
 *
 * Each day the API has calls for is replaced as a whole by the API's rows, so a day never holds
 * both uploaded and API rows (no double counting). Days the API has nothing for keep uploaded data.
 */
export const DEFAULT_HISTORY_MONTHS = 3;
const CHUNK_DAYS = 7;
/** Bump when the server's row format or time handling changes: browsers holding older live rows reload them all once.
 *  2 = API times read as UTC (version 1 read them as Bangladesh time, 6 hours off). 3 = rows carry XDR ids (recordings). */
export const LIVE_FORMAT = 3;

export type CdrStatus = { configured: boolean; lastError?: string } | 'locked' | null;

export async function cdrStatus(): Promise<CdrStatus> {
  try {
    const r = await fetch('/api/cdr/status');
    if (r.status === 401) return 'locked';
    if (!r.ok || !r.headers.get('content-type')?.includes('json')) return null;
    return await r.json();
  } catch {
    return null;
  }
}

export class SessionExpired extends Error {}

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (s: string, n: number) => {
  const [y, m, d] = s.split('-').map(Number);
  return ymd(new Date(y, m - 1, d + n));
};
export const dayOf = (t: number) => ymd(new Date(t));

/** First day to load for "this month + (n-1) previous months". */
export function historyStart(months: number, today = ymd(new Date())): string {
  const [y, m] = today.split('-').map(Number);
  return ymd(new Date(y, m - 1 - (Math.max(1, months) - 1), 1));
}

/** The date ranges still missing: older history first-time, plus the last day again (it was partial) up to today. */
export function rangesToSync(ds: Dataset | null, months: number, today = ymd(new Date())): [string, string][] {
  const want = historyStart(months, today);
  const live = ds?.live;
  if (!live || live.format !== LIVE_FORMAT) return [[want, today]];
  const out: [string, string][] = [];
  if (want < live.syncedFrom) out.push([want, addDays(live.syncedFrom, -1)]);
  const recentFrom = addDays(live.syncedTo, -1) < want ? want : addDays(live.syncedTo, -1);
  out.push([recentFrom, today]);
  return out;
}

/** Split [from, to] into ≤7-day chunks, newest first (so the dashboard fills with recent days first). */
function chunks([from, to]: [string, string]): [string, string][] {
  const out: [string, string][] = [];
  for (let end = to; end >= from; end = addDays(end, -CHUNK_DAYS)) {
    const start = addDays(end, -(CHUNK_DAYS - 1));
    out.push([start < from ? from : start, end]);
  }
  return out;
}

export interface SyncProgress {
  done: number;
  total: number;
}

/**
 * Pull the missing days from the server and merge them in. Calls onUpdate after every chunk
 * (with the dataset so far) so the screen updates while a long first sync runs.
 */
export async function syncLive(
  current: Dataset | null,
  months: number,
  onUpdate: (d: Dataset, p: SyncProgress) => void,
): Promise<Dataset> {
  const today = ymd(new Date());
  const parts = rangesToSync(current, months, today).flatMap(chunks);
  let ds: Dataset = current ?? { rows: [], files: [], updatedAt: Date.now() };
  const warnings: string[] = [];
  let done = 0;
  for (const [from, to] of parts) {
    const r = await fetch(`/api/cdr/rows?from=${from}&to=${to}`);
    if (r.status === 401) throw new SessionExpired('Sign in again');
    const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    const rows = (j.rows as CdrRow[]).map((row) => ({ ...row }));
    // Replace only days the API has calls for: it keeps a limited history, and an empty answer for an
    // older day must not wipe calls that came from an uploaded export.
    const days = new Set<string>(rows.map((row) => dayOf(row.start)));
    const kept = ds.rows.filter((row) => !days.has(dayOf(row.start)));
    warnings.push(...(j.warnings ?? []));
    const prev = ds.live?.format === LIVE_FORMAT ? ds.live : undefined;
    ds = {
      ...ds,
      rows: [...kept, ...rows],
      updatedAt: Date.now(),
      live: {
        format: LIVE_FORMAT,
        historyMonths: months,
        syncedFrom: prev && prev.syncedFrom < from ? prev.syncedFrom : from,
        syncedTo: prev && prev.syncedTo > to ? prev.syncedTo : to,
        lastSync: Date.now(),
        warnings: [...new Set(warnings)].slice(0, 20),
      },
    };
    await saveDataset(ds);
    onUpdate(ds, { done: ++done, total: parts.length });
  }
  return ds;
}
