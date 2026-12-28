import { timedFetch } from './http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { BrilliantCdr } from './cdr';
import type { Wallboard, WallboardDrop } from './wallboard';
import { buildCalls } from '../src/lib/analytics';
import type { Call } from '../src/lib/types';

/**
 * Telegram alerts for missed calls.
 *
 * Every run loads today's (and yesterday's) call records from the Brilliant API, rebuilds the calls the
 * same way the dashboard does, and sends one Telegram message per new missed inbound call.
 *
 *   TELEGRAM_BOT_TOKEN  from @BotFather
 *   TELEGRAM_CHAT_ID    where alerts go: normally a channel (@name or -100… id) with the bot as an admin,
 *                       so people are added or removed in Telegram. A person or group also works; several: commas
 *
 * Runs every minute inside the local server. On Vercel (no background processes) an outside pinger calls
 * /api/alerts/run?key=ALERT_SECRET every minute instead.
 */
export interface AlertConfig {
  botToken: string;
  chatIds: string[];
  /** file that remembers which calls were already alerted */
  stateFile: string;
  /** tests only */
  telegramBase?: string;
}

/** Wait this long after a call ends, so all of its legs have reached the API. */
const SETTLE_MS = 90_000;
/** Look back this far for missed calls. Brilliant can publish call records hours late, so this is generous. */
const LOOKBACK_MS = 26 * 3600_000;
/** With no memory (first start, or a fresh cloud instance), only calls this recent are alerted, so nothing floods. */
const FRESH_START_MS = 5 * 60_000;
/** More than this many new missed calls in one run → one summary message instead of many. */
const MAX_SINGLE = 5;

type State = { sent: Record<string, number> }; // call id → when it ended

const bd = (t: number, withDate = false) => {
  const d = new Date(t + 6 * 3600_000); // Bangladesh time
  const p = (n: number) => String(n).padStart(2, '0');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  let h = d.getUTCHours();
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  const time = `${h}:${p(d.getUTCMinutes())} ${ap}`;
  return withDate ? `${d.getUTCDate()} ${months[d.getUTCMonth()]}, ${time}` : time;
};
const bdDay = (t: number) => new Date(t + 6 * 3600_000).toISOString().slice(0, 10);
const late = (ms: number) => {
  const m = Math.round(ms / 60_000);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};
/** The alert text for one missed call. */
function message(c: Call, now: number, triesToday: number, missedToday: number, test = false) {
  return [
    test ? '🧪 <b>TEST</b>: sample using the latest real missed call' : '',
    '🔴 <b>Missed call</b>',
    `From: <code>${esc(c.customer)}</code>`,
    `Time: ${bd(c.start, true)}`,
    now - c.end > 15 * 60_000 ? `⏱ Reported ${late(now - c.end)} late by Brilliant` : '',
    c.durationSec ? `Waited: ${c.durationSec} s before hanging up` : '',
    triesToday > 1 ? `This number tried ${triesToday} times today` : '',
    `Missed today: ${missedToday}`,
  ].filter(Boolean).join('\n');
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export class MissedCallAlerts {
  lastRun = 0;
  lastError = '';
  lastSent = 0;
  private state: State | null = null;

  constructor(private cfg: AlertConfig, private cdr: BrilliantCdr) {}

  get configured() {
    return this.canSend && this.cdr.configured;
  }

  /** Telegram is set up (bot + chat), whether or not the Brilliant API is. */
  get canSend() {
    return !!(this.cfg.botToken && this.cfg.chatIds.length);
  }

  private load(): { state: State; fresh: boolean } {
    if (this.state) return { state: this.state, fresh: false };
    if (existsSync(this.cfg.stateFile)) {
      try {
        this.state = JSON.parse(readFileSync(this.cfg.stateFile, 'utf8'));
        return { state: this.state!, fresh: false };
      } catch {
        /* unreadable: start fresh */
      }
    }
    this.state = { sent: {} };
    return { state: this.state, fresh: true };
  }

  private save() {
    mkdirSync(dirname(this.cfg.stateFile), { recursive: true });
    writeFileSync(this.cfg.stateFile, JSON.stringify(this.state));
  }

  /** Send a message to every configured chat. */
  async send(text: string) {
    for (const chat of this.cfg.chatIds) {
      const r = await timedFetch(`${this.cfg.telegramBase ?? 'https://api.telegram.org'}/bot${this.cfg.botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true }),
      });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; description?: string };
      // never include the token in errors
      if (!j.ok) throw new Error(`Telegram: ${j.description || `HTTP ${r.status}`} (chat ${chat})`);
    }
  }

  /** Chats that have messaged the bot recently: helps find TELEGRAM_CHAT_ID. */
  async recentChats(): Promise<{ id: number; name: string; type: string }[]> {
    const r = await timedFetch(`${this.cfg.telegramBase ?? 'https://api.telegram.org'}/bot${this.cfg.botToken}/getUpdates`);
    const j = (await r.json().catch(() => ({}))) as { ok?: boolean; description?: string; result?: { channel_post?: { chat: { id: number; type: string; title?: string } }; message?: { chat: { id: number; type: string; title?: string; first_name?: string; last_name?: string; username?: string } }; my_chat_member?: { chat: { id: number; type: string; title?: string } } }[] };
    if (!j.ok) throw new Error(`Telegram: ${j.description || `HTTP ${r.status}`}`);
    const out = new Map<number, { id: number; name: string; type: string }>();
    for (const u of j.result ?? []) {
      const c = (u.message?.chat ?? u.channel_post?.chat ?? u.my_chat_member?.chat) as { id: number; type: string; title?: string; first_name?: string; last_name?: string; username?: string } | undefined;
      if (c) out.set(c.id, { id: c.id, type: c.type, name: c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.username || '' });
    }
    return [...out.values()];
  }

  /** A new invite link to the first chat (the bot must be an admin with "Invite users"). */
  async inviteLink(): Promise<string> {
    const r = await timedFetch(`${this.cfg.telegramBase ?? 'https://api.telegram.org'}/bot${this.cfg.botToken}/createChatInviteLink`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: this.cfg.chatIds[0], name: 'Call alerts', creates_join_request: true }),
    });
    const j = (await r.json().catch(() => ({}))) as { ok?: boolean; description?: string; result?: { invite_link: string } };
    if (!j.ok || !j.result) throw new Error(`Telegram: ${j.description || `HTTP ${r.status}`}`);
    return j.result.invite_link;
  }

  /** Sends the most recent real missed call (last 7 days) as a TEST alert, without marking it as sent. */
  async sample(now = Date.now()): Promise<{ found: boolean }> {
    const { rows } = await this.cdr.range(bdDay(now - 6 * 86_400_000), bdDay(now));
    const calls = buildCalls(rows);
    const missed = calls.filter((c) => c.direction === 'inbound' && !c.connected).sort((a, b) => b.start - a.start);
    const c = missed[0];
    if (!c) return { found: false };
    const day = bdDay(c.start);
    const sameDay = missed.filter((m) => bdDay(m.start) === day);
    await this.send(message(c, now, sameDay.filter((m) => m.customerKey === c.customerKey).length, sameDay.length, true));
    return { found: true };
  }

  /** One check. Returns how many alerts went out. */
  async run(now = Date.now()): Promise<{ sent: number; missedToday: number }> {
    if (!this.configured) throw new Error('Telegram alerts are not set up (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID).');
    try {
      const today = bdDay(now);
      const yesterday = bdDay(now - 86_400_000);
      const { rows } = await this.cdr.range(yesterday, today);
      const calls = buildCalls(rows);
      const { state, fresh } = this.load();

      // forget calls older than the look-back window
      for (const [id, end] of Object.entries(state.sent)) if (end < now - LOOKBACK_MS - 86_400_000) delete state.sent[id];

      const missed = (c: Call) => c.direction === 'inbound' && !c.connected;
      const from = now - (fresh ? FRESH_START_MS : LOOKBACK_MS);
      const due = calls
        .filter((c) => missed(c) && c.end <= now - SETTLE_MS && c.end >= from - SETTLE_MS && !state.sent[c.id])
        .sort((a, b) => a.start - b.start);
      if (fresh) {
        // remember everything older, so a restart never re-sends it
        // (only calls that ended before the window: ones still settling are alerted on a later run)
        for (const c of calls) if (missed(c) && c.end < from - SETTLE_MS) state.sent[c.id] = c.end;
      }

      const missedToday = calls.filter((c) => missed(c) && bdDay(c.start) === today);
      const todayCount = (key: string) => missedToday.filter((c) => c.customerKey === key).length;

      if (due.length > MAX_SINGLE) {
        const lines = due.map((c) => `• ${bd(c.start)}  <code>${esc(c.customer)}</code>`);
        await this.send(`🔴 <b>${due.length} missed calls</b>\n${lines.join('\n')}\n\nMissed today: ${missedToday.length}`);
      } else {
        for (const c of due) {
          await this.send(message(c, now, todayCount(c.customerKey), missedToday.length));
          state.sent[c.id] = c.end;
          this.save();
        }
      }
      for (const c of due) state.sent[c.id] = c.end;
      this.save();
      this.lastRun = now;
      this.lastError = '';
      if (due.length) this.lastSent = now;
      return { sent: due.length, missedToday: missedToday.length };
    } catch (e) {
      this.lastError = (e as Error).message;
      throw e;
    }
  }
}

/* ------------------------------------------------------------------ doctors' line (iHelpBD wallboard) */

export interface DropAlertConfig {
  /** campaigns to alert on, e.g. ["Neeramoy_CS"]; empty = all */
  campaigns: string[];
  stateFile: string;
}

const REASON: Record<string, string> = {
  DROP: 'Caller hung up while waiting',
  TIMEOT: 'Nobody answered in time (queue timeout)',
  AFTHRS: 'Called outside working hours',
};

/**
 * Missed calls on the doctors' line, from the iHelpBD wallboard's Drop Report. VICIdial logs a drop
 * the moment it happens, so these alerts go out within about 30 seconds. Uses the same Telegram bot and chat.
 */
export class DropAlerts {
  lastRun = 0;
  lastError = '';
  lastSent = 0;
  private sent: Record<string, number> | null = null;

  constructor(private cfg: DropAlertConfig, private wb: Wallboard, private tg: MissedCallAlerts) {}

  get configured() {
    return this.wb.configured && this.tg.canSend;
  }

  private load(): boolean {
    if (this.sent) return false;
    try {
      if (existsSync(this.cfg.stateFile)) {
        this.sent = JSON.parse(readFileSync(this.cfg.stateFile, 'utf8')).sent ?? {};
        return false;
      }
    } catch {
      /* start fresh */
    }
    this.sent = {};
    return true;
  }

  private save() {
    mkdirSync(dirname(this.cfg.stateFile), { recursive: true });
    writeFileSync(this.cfg.stateFile, JSON.stringify({ sent: this.sent }));
  }

  private wanted(d: WallboardDrop) {
    return !this.cfg.campaigns.length || this.cfg.campaigns.some((c) => c.toLowerCase() === d.campaign.toLowerCase());
  }

  private message(d: WallboardDrop, today: WallboardDrop[], test = false) {
    const tries = today.filter((x) => x.number === d.number).length;
    return [
      test ? '🧪 <b>TEST</b>: sample using the latest real missed call' : '',
      "🔴 <b>Missed call: doctors' line</b>",
      `From: <code>${esc(d.number)}</code>`,
      `Time: ${bd(d.time, true)}`,
      d.waitSec ? `Waited in queue: ${d.waitSec} s` : '',
      REASON[d.status] ?? d.reason ?? d.status,
      tries > 1 ? `This number tried ${tries} times today` : '',
      `Missed today: ${today.length}`,
      this.cfg.campaigns.length === 1 ? '' : `Campaign: ${esc(d.campaign)}`,
    ].filter(Boolean).join('\n');
  }

  async run(now = Date.now()): Promise<{ sent: number; missedToday: number }> {
    try {
      const today = bdDay(now);
      const drops = (await this.wb.drops(bdDay(now - 86_400_000), today)).filter((d) => this.wanted(d));
      const fresh = this.load();
      const sent = this.sent!;
      for (const [id, t] of Object.entries(sent)) if (t < now - 3 * 86_400_000) delete sent[id];
      const from = now - (fresh ? FRESH_START_MS : LOOKBACK_MS);
      if (fresh) for (const d of drops) if (d.time < from) sent[d.id] = d.time;
      const due = drops.filter((d) => d.time >= from && !sent[d.id]).sort((a, b) => a.time - b.time);
      const todays = drops.filter((d) => bdDay(d.time) === today);
      if (due.length > MAX_SINGLE) {
        await this.tg.send(`🔴 <b>${due.length} missed calls: doctors' line</b>\n${due.map((d) => `• ${bd(d.time)}  <code>${esc(d.number)}</code>`).join('\n')}\n\nMissed today: ${todays.length}`);
      } else {
        for (const d of due) {
          await this.tg.send(this.message(d, todays.filter((x) => x.time <= d.time)));
          sent[d.id] = d.time;
          this.save();
        }
      }
      for (const d of due) sent[d.id] = d.time;
      this.save();
      this.lastRun = now;
      this.lastError = '';
      if (due.length) this.lastSent = now;
      return { sent: due.length, missedToday: todays.length };
    } catch (e) {
      this.lastError = (e as Error).message;
      throw e;
    }
  }

  /** The latest real drop (last 30 days) as a TEST alert; not marked as sent. */
  async sample(now = Date.now()): Promise<{ found: boolean }> {
    const drops = (await this.wb.drops(bdDay(now - 30 * 86_400_000), bdDay(now))).filter((d) => this.wanted(d)).sort((a, b) => b.time - a.time);
    const d = drops[0];
    if (!d) return { found: false };
    await this.tg.send(this.message(d, drops.filter((x) => bdDay(x.time) === bdDay(d.time) && x.time <= d.time), true));
    return { found: true };
  }
}
