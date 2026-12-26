import * as XLSX from 'xlsx';
import { parseDate, parseDuration } from '../lib/parse';
import type { DoctorDay } from './types';

/** "Dr. Example Doctor" -> "example doctor" */
export const doctorId = (name: string) =>
  name.toLowerCase().replace(/^\s*dr\.?\s*/, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

const dayKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Wallboard "Daily Report" column names (matched case-insensitively, ignoring punctuation)
const COLS: Record<string, string[]> = {
  date: ['date'],
  name: ['full name', 'doctor name', 'agent name', 'name'],
  login: ['login duration', 'live hours'],
  firstLogin: ['login time'],
  lastLogout: ['logout time'],
  pause: ['pause time'],
  work: ['work time'],
  talk: ['total talk time'],
  inAnswered: ['calls answered incoming', 'calls answered'],
  inTalk: ['ibd talk time'],
  outDialed: ['dialed call outgoing', 'calls initiated'],
  outAnswered: ['outgoing call answered'],
  outTalk: ['obd talk time'],
};
const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

export function parseDoctorWorkbook(wb: XLSX.WorkBook): DoctorDay[] {
  for (const sn of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sn], { header: 1, raw: true, defval: '' });
    for (let h = 0; h < Math.min(rows.length, 20); h++) {
      const cells = rows[h].map(norm);
      const map: Record<string, number> = {};
      for (const [f, aliases] of Object.entries(COLS)) {
        const i = cells.findIndex((c) => aliases.includes(c));
        if (i >= 0) map[f] = i;
      }
      if (map.name === undefined || map.login === undefined) continue;
      const get = (r: unknown[], f: string) => (map[f] !== undefined ? r[map[f]] : '');
      const num = (r: unknown[], f: string) => Number(String(get(r, f)).replace(/[^0-9.]/g, '')) || 0;
      const out: DoctorDay[] = [];
      for (const r of rows.slice(h + 1)) {
        const name = String(get(r, 'name')).trim();
        if (!name) continue;
        // "2026-12-26 00:00:01 -- 2026-12-26 23:59:59" (or a plain date)
        const [a, b] = String(get(r, 'date')).split('--').map((s) => s.trim());
        const firstLogin = parseDate(get(r, 'firstLogin'));
        const start = parseDate(a) || firstLogin;
        if (!start || Number.isNaN(start)) continue;
        const end = b ? parseDate(b) : start;
        const lastLogout = parseDate(get(r, 'lastLogout'));
        const id = doctorId(name);
        const day = dayKey(start);
        out.push({
          key: `${id}|${day}`,
          doctorId: id,
          name,
          day,
          rangeDays: Number.isNaN(end) ? 1 : Math.max(1, Math.round((end - start) / 86400000)),
          loginSec: parseDuration(get(r, 'login')),
          workSec: parseDuration(get(r, 'work')),
          pauseSec: parseDuration(get(r, 'pause')),
          talkSec: parseDuration(get(r, 'talk')),
          inAnswered: num(r, 'inAnswered'),
          inTalkSec: parseDuration(get(r, 'inTalk')),
          outDialed: num(r, 'outDialed'),
          outAnswered: num(r, 'outAnswered'),
          outTalkSec: parseDuration(get(r, 'outTalk')),
          firstLogin: Number.isNaN(firstLogin) ? null : firstLogin,
          lastLogout: Number.isNaN(lastLogout) ? null : lastLogout,
        });
      }
      return out;
    }
  }
  throw new Error('This does not look like a wallboard Daily Report: expected columns "Full Name", "Login Duration", "Work Time", "Pause Time".');
}
