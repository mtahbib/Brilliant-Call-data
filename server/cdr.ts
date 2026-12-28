import { timedFetch } from './http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CdrRow } from '../src/lib/types';
import { classify } from '../src/lib/parse';

/**
 * Brilliant IPTSP CDR API (PortaOne API layer), docs: <BRILLIANT_API_URL>/docs
 *
 *   GET /api/v1/customer/cdr?from_date=YYYY-MM-DD HH:MM:SS&to_date=…&limit=1..500&show_unsuccessful=bool
 *   headers X-Access-Key, X-Secret-Key
 *   → { success, message, data: { cdrs: CDRRecord[], total } }
 *
 * The API has no paging: one request returns at most 500 records. We fetch one day at a time and
 * split any window that comes back full (500) into halves until every piece is below the limit.
 * Successful and unsuccessful calls are fetched separately and merged (deduplicated by XDR id).
 */
export interface CdrApiConfig {
  baseUrl: string; // e.g. https://crmiptsp.brilliant.com.bd
  accessKey: string;
  secretKey: string;
  /** Time zone of from_date/to_date and of the times the API returns: "UTC" (default, verified against an export) or e.g. "+06:00". */
  tz: string;
  cacheDir: string;
}

/** One record as documented (CDRRecord). Every field may be null. */
export interface ApiCdr {
  CLD: string | null;
  CLI: string | null;
  connect_time: string | null;
  call_id: string | null;
  account_id: string | null;
  charged_quantity: string | null;
  charged_amount: string | null;
  disconnect_time: string | null;
  disconnect_reason: string | null;
  description: string | null;
  destination: string | null;
  XDR: string | null;
  recording_url?: string | null;
}

const LIMIT = 500;
/** Days are Bangladesh calendar days (UTC+6, no daylight saving), whatever zone the API speaks, so a
 *  "day" here is the same day the dashboard groups by. */
const DAY_OFFSET_MIN = 360;
/** Prefix of cached day files. Bump when the row format changes so old cache files are ignored. */
const CACHE_VER = 'v3';
const MIN_WINDOW_SEC = 60;

/** "+06:00" / "UTC" / "+0600" → minutes east of UTC */
export function tzOffsetMinutes(tz: string): number {
  if (!tz || /^utc$|^z$/i.test(tz.trim())) return 0;
  const m = tz.trim().match(/^([+-])(\d{1,2}):?(\d{2})?$/);
  if (!m) throw new Error(`BRILLIANT_API_TZ must look like +06:00 or UTC (got "${tz}")`);
  return (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +(m[3] ?? 0));
}

/** epoch ms → "YYYY-MM-DD HH:MM:SS" in the API's time zone */
export function toApiTime(t: number, offsetMin: number): string {
  const d = new Date(t + offsetMin * 60_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

/** API time → epoch ms. Times with an explicit zone (Z, +06:00) are honoured; bare times use the API zone. */
export function fromApiTime(s: string | null | undefined, offsetMin: number): number {
  if (!s) return NaN;
  const v = s.trim();
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(v)) return Date.parse(v.replace(' ', 'T'));
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!m) return Date.parse(v);
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) - offsetMin * 60_000;
}

/** Start of a calendar day (YYYY-MM-DD) in the given zone, as epoch ms */
const dayStart = (day: string, offsetMin: number) => fromApiTime(`${day} 00:00:00`, offsetMin);

/** Map an API record to the row format the analytics use (same as an uploaded CDR export row). */
export function toCdrRow(r: ApiCdr, offsetMin: number): CdrRow | null {
  const start = Number.isNaN(fromApiTime(r.connect_time, offsetMin)) ? fromApiTime(r.disconnect_time, offsetMin) : fromApiTime(r.connect_time, offsetMin);
  if (Number.isNaN(start)) return null;
  const durationSec = Math.round(parseFloat(r.charged_quantity ?? '') || 0);
  let end = fromApiTime(r.disconnect_time, offsetMin);
  if (Number.isNaN(end) || end < start) end = start + durationSec * 1000;
  const description = (r.description ?? '').trim();
  // "destination" is usually a number prefix (e.g. 880131). Only a name (e.g. "Bangladesh") is a country.
  const dest = (r.destination ?? '').trim();
  const country = /[a-z]/i.test(dest) ? dest : '';
  const row = {
    account: (r.account_id ?? '').trim(),
    from: (r.CLI ?? '').trim(),
    to: (r.CLD ?? '').trim(),
    country,
    description,
    huntGroup: '',
    start,
    end,
    durationSec,
    amount: parseFloat(r.charged_amount ?? '') || 0,
  };
  return {
    ...row,
    kind: classify(row.description, row.country),
    // XDR id: used to ask for the call's recording (/api/v1/xdr/{id}/recording)
    ...(r.XDR ? { xdr: String(r.XDR) } : {}),
    ...(r.recording_url ? { hasRecording: true } : {}),
    // same key format as uploaded exports, so the two never double count
    key: [row.account, row.from, row.to, row.description, start, durationSec].join('|'),
  };
}

export class BrilliantCdr {
  readonly offset: number;
  lastSync = 0;
  lastError = '';
  constructor(private cfg: CdrApiConfig) {
    this.offset = tzOffsetMinutes(cfg.tz || 'UTC');
    if (this.configured) mkdirSync(cfg.cacheDir, { recursive: true });
  }

  get configured() {
    return !!(this.cfg.baseUrl && this.cfg.accessKey && this.cfg.secretKey);
  }

  /** One API call. Throws with the API's own message on errors (never includes the keys). */
  private async call(fromTs: number, toTs: number, unsuccessful: boolean): Promise<ApiCdr[]> {
    const q = new URLSearchParams({
      from_date: toApiTime(fromTs, this.offset),
      to_date: toApiTime(toTs, this.offset),
      limit: String(LIMIT),
      show_unsuccessful: String(unsuccessful),
    });
    const url = `${this.cfg.baseUrl.replace(/\/+$/, '')}/api/v1/customer/cdr?${q}`;
    let res: Response | undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      res = await timedFetch(url, { headers: { 'X-Access-Key': this.cfg.accessKey, 'X-Secret-Key': this.cfg.secretKey, Accept: 'application/json' } });
      if (res.status < 500 && res.status !== 429) break;
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
    const text = await res!.text();
    let j: { success?: boolean; message?: string; detail?: unknown; data?: { cdrs?: ApiCdr[] } | null } = {};
    try {
      j = JSON.parse(text);
    } catch {
      throw new Error(`CDR API returned HTTP ${res!.status} (not JSON)`);
    }
    if (!res!.ok || j.success === false) {
      const detail = typeof j.detail === 'string' ? j.detail : j.message || (j.detail ? JSON.stringify(j.detail).slice(0, 200) : '');
      throw new Error(`CDR API ${res!.status}: ${detail || 'request failed'}`);
    }
    return j.data?.cdrs ?? [];
  }

  /**
   * A call's recording. Tries each XDR id in turn (the answering leg first) and returns the first audio found,
   * or null when Brilliant has none. Errors carry the API's message, never the keys.
   */
  async recording(xdrs: string[]): Promise<{ type: string; body: Buffer } | { missing: string }> {
    let last = 'No recording for this call';
    for (const id of xdrs) {
      const res = await timedFetch(`${this.cfg.baseUrl.replace(/\/+$/, '')}/api/v1/xdr/${encodeURIComponent(id)}/recording`, {
        headers: { 'X-Access-Key': this.cfg.accessKey, 'X-Secret-Key': this.cfg.secretKey },
      });
      const type = res.headers.get('content-type') ?? '';
      if (res.ok && !/json|text|html/i.test(type)) return { type: type || 'audio/mpeg', body: Buffer.from(await res.arrayBuffer()) };
      const j = (await res.json().catch(() => ({}))) as { detail?: unknown; message?: string };
      if (res.status >= 500) throw new Error(`Recording API ${res.status}: ${typeof j.detail === 'string' ? j.detail : j.message || 'failed'}`);
      last = typeof j.detail === 'string' ? j.detail : j.message || last;
    }
    return { missing: last };
  }

  /** All records in [fromTs, toTs], splitting the window while a page comes back full. */
  private async window(fromTs: number, toTs: number, unsuccessful: boolean, warnings: string[]): Promise<ApiCdr[]> {
    const recs = await this.call(fromTs, toTs, unsuccessful);
    if (recs.length < LIMIT) return recs;
    if ((toTs - fromTs) / 1000 <= MIN_WINDOW_SEC) {
      warnings.push(`More than ${LIMIT} records between ${toApiTime(fromTs, this.offset)} and ${toApiTime(toTs, this.offset)}; some may be missing.`);
      return recs;
    }
    const mid = fromTs + Math.floor((toTs - fromTs) / 2000) * 1000; // whole seconds
    const [a, b] = [await this.window(fromTs, mid, unsuccessful, warnings), await this.window(mid + 1000, toTs, unsuccessful, warnings)];
    return [...a, ...b];
  }

  /** One calendar day (YYYY-MM-DD, Bangladesh time). Past days are cached after the first fetch. */
  async day(day: string, today: string, warnings: string[]): Promise<CdrRow[]> {
    const file = join(this.cfg.cacheDir, `${CACHE_VER}-${day}.json`);
    if (day < today && existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
    const from = dayStart(day, DAY_OFFSET_MIN);
    const to = from + 86_400_000 - 1000; // 23:59:59
    const w: string[] = [];
    const [ok, failed] = await Promise.all([this.window(from, to, false, w), this.window(from, to, true, w)]);
    // the two lists can overlap: keep one record per XDR (or per call fields when XDR is missing)
    const seen = new Set<string>();
    const rows: CdrRow[] = [];
    for (const r of [...ok, ...failed]) {
      const id = r.XDR ?? `${r.call_id}|${r.CLI}|${r.CLD}|${r.connect_time}|${r.charged_quantity}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const row = toCdrRow(r, this.offset);
      if (row) rows.push(row);
    }
    warnings.push(...w);
    if (day < today && !w.length) writeFileSync(file, JSON.stringify(rows));
    return rows;
  }

  /** Days from → to (YYYY-MM-DD, inclusive, not past today), 3 days at a time. */
  async range(from: string, to: string): Promise<{ rows: CdrRow[]; days: string[]; fetched: number; cached: number; warnings: string[] }> {
    const today = toApiTime(Date.now(), DAY_OFFSET_MIN).slice(0, 10);
    const days: string[] = [];
    for (let d = from; d <= to && d <= today; d = nextDay(d)) days.push(d);
    const out: CdrRow[][] = new Array(days.length);
    const warnings: string[] = [];
    let fetched = 0, cached = 0, next = 0;
    const worker = async () => {
      while (next < days.length) {
        const i = next++;
        if (days[i] < today && existsSync(join(this.cfg.cacheDir, `${CACHE_VER}-${days[i]}.json`))) cached++;
        else fetched++;
        out[i] = await this.day(days[i], today, warnings);
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, days.length) }, worker));
    this.lastSync = Date.now();
    this.lastError = '';
    return { rows: out.flat(), days, fetched, cached, warnings };
  }
}

function nextDay(s: string) {
  const [y, m, d] = s.split('-').map(Number);
  const x = new Date(Date.UTC(y, m - 1, d + 1));
  return x.toISOString().slice(0, 10);
}
