import { timedFetch } from './http';
/**
 * Live connector for the iHelpBD wallboard (VICIdial). Runs inside the Vite dev/preview server,
 * never in the browser, so the login stays on this machine and the browser only sees doctor rows.
 *
 * Flow: login_validetion.php (returns "LOGIN_OK" + session cookie)
 *       → reports/daily-report-result_new.php for ONE day at a time (a date range returns one total per doctor)
 *       → HTML table / JSON rows → the same parser the app uses for Daily Report exports.
 *
 * Finished days are cached on disk (DOCTORS/.wallboard-cache, gitignored); today is always fetched fresh.
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import * as XLSX from 'xlsx';
import { parseDoctorWorkbook } from '../src/doctors/parse';
import type { DoctorDay } from '../src/doctors/types';

export interface WallboardConfig {
  base: string; // WALLBOARD_URL, e.g. https://host/wallboard-name
  username: string;
  password: string;
  cacheDir: string;
}

// The Daily Report's columns, in page order (used when the response has no header row)
const HEADER = [
  'No', 'Date', 'Full Name', 'Login Duration', 'Login Time', 'Logout Time', 'Pause Time', 'Work Time', 'Total Talk Time', 'ACW',
  'Calls Answered (Incoming)', 'IBD Talk Time', 'IBD AVG Talk Time(IN)', 'Dialed Call (Outgoing)', 'Outgoing Call Answered', 'OBD Talk Time', 'OBD AVG Talk Time(OUT)',
];

/** One dropped call from the wallboard's Drop Report. */
export interface WallboardDrop {
  id: string; // VICIdial unique id
  time: number; // epoch ms
  campaign: string; // e.g. Neeramoy_CS
  number: string; // caller
  status: string; // DROP (hung up waiting), TIMEOT (queue timeout), AFTHRS (after hours)
  waitSec: number; // time in the queue
  reason: string; // ABANDON / QUEUETIMEOUT / AFTERHOURS
}

export class Wallboard {
  private cookie = '';
  private loggedInAt = 0;
  lastError = '';
  lastSync = 0;

  constructor(private cfg: WallboardConfig) {
    mkdirSync(cfg.cacheDir, { recursive: true });
  }

  get configured() {
    return !!(this.cfg.base && this.cfg.username && this.cfg.password);
  }

  private async login() {
    const url = `${this.cfg.base}/login_validetion.php?username=${encodeURIComponent(this.cfg.username)}&password=${encodeURIComponent(this.cfg.password)}`;
    const res = await timedFetch(url, { redirect: 'manual' });
    const text = (await res.text()).trim();
    const cookies = res.headers.getSetCookie?.() ?? [];
    if (text !== 'LOGIN_OK') throw new Error(`Wallboard login failed: ${text.slice(0, 120) || res.status}`);
    this.cookie = cookies.map((c) => c.split(';')[0]).join('; ');
    this.loggedInAt = Date.now();
  }

  private async ensureLogin() {
    // PHP sessions usually expire after ~24 min idle; re-login every 15 min to be safe
    if (!this.cookie || Date.now() - this.loggedInAt > 15 * 60_000) await this.login();
  }

  /** Raw report for one day. Tries POST (how the page's jQuery call usually sends it), then GET. */
  private async fetchReport(day: string): Promise<string> {
    const [y, m, d] = day.split('-');
    const params = new URLSearchParams({ date_start: `${m}/${d}/${y}`, date_end: `${m}/${d}/${y}`, agent_name: 'All' });
    const url = `${this.cfg.base}/reports/daily-report-result_new.php`;
    const headers = { Cookie: this.cookie, 'X-Requested-With': 'XMLHttpRequest' };
    let res = await timedFetch(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' }, body: params });
    let body = await res.text();
    if (!looksLikeReport(body)) {
      res = await timedFetch(`${url}?${params}`, { headers });
      body = await res.text();
    }
    if (/login|relogin|idialer\.php/i.test(body) && !looksLikeReport(body)) {
      this.cookie = ''; // session expired
      throw new Error('Wallboard session expired');
    }
    return body;
  }

  async day(day: string, today: string): Promise<DoctorDay[]> {
    const cacheFile = join(this.cfg.cacheDir, `${day}.json`);
    if (day < today && existsSync(cacheFile)) return JSON.parse(readFileSync(cacheFile, 'utf8'));
    await this.ensureLogin();
    let body: string;
    try {
      body = await this.fetchReport(day);
    } catch (e) {
      if ((e as Error).message.includes('expired')) {
        await this.login();
        body = await this.fetchReport(day);
      } else throw e;
    }
    const rows = toDoctorDays(body, day);
    if (day < today) writeFileSync(cacheFile, JSON.stringify(rows));
    return rows;
  }

  /**
   * Dropped (missed) inbound calls from the wallboard's Drop Report (reports/drop-real-result.php), from → to
   * (YYYY-MM-DD, inclusive). VICIdial logs a drop the moment the caller hangs up, so this is near real time.
   * Never cached. Times are as the wallboard shows them (Bangladesh time).
   */
  async drops(from: string, to: string): Promise<WallboardDrop[]> {
    const get = async () => {
      await this.ensureLogin();
      const res = await timedFetch(`${this.cfg.base}/reports/drop-real-result.php`, {
        method: 'POST',
        headers: { Cookie: this.cookie, 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ date_start: from, date_end: to }),
      });
      const body = (await res.text()).replace(/<!--[\s\S]*?-->/g, '');
      if (!/Drop Report/i.test(body)) {
        this.cookie = ''; // most likely the session expired
        throw new Error(`Wallboard drop report: unexpected answer (HTTP ${res.status})`);
      }
      return body;
    };
    let body: string;
    try {
      body = await get();
    } catch {
      body = await get(); // once more with a fresh login
    }
    const cells = (tr: string) => [...tr.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => c[1].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim());
    const rows = [...body.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => cells(m[1]));
    const head = rows.find((r) => r.includes('Campaign') && r.includes('Number'));
    if (!head) return [];
    const col = (name: string) => head.findIndex((h) => h.toLowerCase() === name.toLowerCase());
    const [iDate, iCamp, iNum, iStatus, iWait, iReason, iId] = ['Date', 'Campaign', 'Number', 'Status', 'Queue Wait', 'Term Reason', 'Unique ID'].map(col);
    const out: WallboardDrop[] = [];
    for (const r of rows) {
      if (r === head || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(r[iDate] ?? '')) continue;
      const time = Date.parse(r[iDate].replace(' ', 'T') + '+06:00');
      out.push({
        id: r[iId] || `${r[iDate]}|${r[iNum]}`,
        time,
        campaign: r[iCamp] ?? '',
        number: r[iNum] ?? '',
        status: r[iStatus] ?? '',
        waitSec: Math.round(parseFloat(r[iWait] ?? '') || 0),
        reason: r[iReason] ?? '',
      });
    }
    return out;
  }

  /** All days from → to (inclusive, YYYY-MM-DD). Past days come from cache after the first fetch. 4 days at a time. */
  async range(from: string, to: string): Promise<{ days: DoctorDay[]; fetched: number; cached: number }> {
    const today = ymd(new Date());
    const list: string[] = [];
    for (let d = from; d <= to && d <= today; d = addDay(d)) list.push(d);
    await this.ensureLogin(); // one login before the parallel fetches
    const results: DoctorDay[][] = new Array(list.length);
    let fetched = 0, cached = 0, next = 0;
    const worker = async () => {
      while (next < list.length) {
        const i = next++;
        const d = list[i];
        if (d < today && existsSync(join(this.cfg.cacheDir, `${d}.json`))) cached++;
        else fetched++;
        results[i] = await this.day(d, today);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, list.length) }, worker));
    this.lastSync = Date.now();
    this.lastError = '';
    return { days: results.flat(), fetched, cached };
  }
}

function looksLikeReport(body: string) {
  return /<tr|<td|"data"\s*:|^\s*\[/i.test(body) && !/<form[^>]+login/i.test(body);
}

/** Turn the report response (HTML rows or DataTables JSON) into DoctorDay rows. */
export function toDoctorDays(body: string, day: string): DoctorDay[] {
  let aoa: unknown[][] = [];
  const t = body.replace(/<!--[\s\S]*?-->/g, "").trim();
  if (t.startsWith('{') || t.startsWith('[')) {
    const j = JSON.parse(t);
    const data: unknown[] = Array.isArray(j) ? j : j.data ?? j.aaData ?? [];
    aoa = data.map((r) => (Array.isArray(r) ? r : Object.values(r as object)).map(stripTags));
  } else {
    aoa = [...t.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)]
      .map((m) => [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => stripTags(c[1])))
      .filter((r) => r.length > 3);
  }
  if (!aoa.length) return [];
  const hasHeader = aoa[0].some((c) => /full name|login duration/i.test(String(c)));
  const rows = hasHeader ? aoa : [HEADER, ...aoa];
  // rows without a date range column get the requested day
  const dateCol = rows[0].findIndex((c) => /^date$/i.test(String(c).trim()));
  if (dateCol >= 0) for (const r of rows.slice(1)) if (!String(r[dateCol] ?? '').trim()) r[dateCol] = `${day} 00:00:01 -- ${day} 23:59:59`;
  const ws = XLSX.utils.aoa_to_sheet(rows);
  return parseDoctorWorkbook({ SheetNames: ['r'], Sheets: { r: ws } });
}

const stripTags = (s: unknown) => String(s ?? '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDay = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return ymd(new Date(y, m - 1, d + 1));
};
