import type { Call, CdrRow, Filters } from './types';

/* ------------------------------------------------------------------ helpers */

/** Outbound attempts the PBX logs under the line number instead of an extension (in practice: unanswered dials). */
export const UNATTRIBUTED = 'Unattributed attempts';

export const phoneKey = (s: string) => {
  const d = s.replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : d;
};

const AGENT_RE = /^\s*(\d{2,6})\s*\((.+)\)\s*$/;
/** "5006 (Sumaiya)" -> "Sumaiya · 5006" ; anything else -> "" */
export function agentLabel(s: string): string {
  const m = s.match(AGENT_RE);
  return m ? `${m[2].trim()} · ${m[1]}` : '';
}

/** Bangladesh mobile operator from the number prefix (used for inbound callers). */
export function operatorFromNumber(num: string): string {
  const k = phoneKey(num);
  if (k.length !== 10 || !k.startsWith('1')) return k.startsWith('9') ? 'IPTSP' : 'Other';
  switch (k[1]) {
    case '3':
    case '7':
      return 'Grameenphone';
    case '4':
    case '9':
      return 'Banglalink';
    case '8':
      return 'Robi';
    case '6':
      return 'Airtel';
    case '5':
      return 'Teletalk';
    default:
      return 'Other';
  }
}

/** Normalise the PBX's destination description ("GP 0131 New Prefix", "ported in robi") to an operator. */
export function operatorFromDescription(desc: string, country: string, num: string): string {
  const d = desc.toLowerCase();
  if (country && !/bangladesh/i.test(country)) return 'International';
  if (/\bgp\b|grameen/.test(d)) return 'Grameenphone';
  if (/banglalink/.test(d)) return 'Banglalink';
  if (/robi/.test(d)) return 'Robi';
  if (/airtel/.test(d)) return 'Airtel';
  if (/teletalk/.test(d)) return 'Teletalk';
  if (/btcl/.test(d)) return 'BTCL';
  if (/iptsp/.test(d)) return 'IPTSP';
  if (/short ?code/.test(d)) return 'Short code';
  const guess = operatorFromNumber(num);
  return guess === 'Other' && desc ? 'Other' : guess;
}

/* ------------------------------------------------------- call reconstruction */

/**
 * A single customer call to the hotline produces several CDR legs:
 *   "Incoming from Anywhere" (the call itself) + "IVR Applications" +
 *   ring-group / extension legs ("Incoming from Network", "Calls within the same IP Centrex").
 * We keep one Call per "Incoming from Anywhere" leg and look at the ring legs from the
 * same caller during that window to find which agent (if any) picked up.
 */
export function buildCalls(rows: CdrRow[]): Call[] {
  const calls: Call[] = [];
  const sorted = [...rows].sort((a, b) => a.start - b.start);

  // The PBX names the extension ("5002 (Farid)") on some ring legs and only gives its account number on others.
  // Learn account → agent from the named legs so the unnamed legs of the same extension are attributed too.
  const accountAgent = new Map<string, string>();
  for (const r of sorted) {
    if ((r.kind === 'network' || r.kind === 'internal') && r.account && agentLabel(r.to)) accountAgent.set(r.account, agentLabel(r.to));
  }
  const legAgent = (l: CdrRow) => agentLabel(l.to) || accountAgent.get(l.account) || '';

  // index of agent-answered legs by caller
  const answeredLegs = new Map<string, CdrRow[]>();
  for (const r of sorted) {
    if ((r.kind === 'network' || r.kind === 'internal') && r.durationSec > 0 && (legAgent(r) || r.huntGroup || /^x\d+/i.test(r.to))) {
      const k = phoneKey(r.from);
      if (!answeredLegs.has(k)) answeredLegs.set(k, []);
      answeredLegs.get(k)!.push(r);
    }
  }

  let inboundRows = sorted.filter((r) => r.kind === 'inbound');
  // Fallback for exports without hotline legs: treat network legs (deduped per caller/minute) as calls.
  if (!inboundRows.length) {
    const seen = new Set<string>();
    inboundRows = sorted.filter((r) => {
      if (r.kind !== 'network') return false;
      const k = phoneKey(r.from) + '|' + Math.floor(r.start / 60000);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  for (const r of inboundRows) {
    const key = phoneKey(r.from);
    let agent = agentLabel(r.to);
    let talkSec = agent ? r.durationSec : 0;
    let answerLeg: CdrRow | undefined;
    if (!agent) {
      const legs = answeredLegs.get(key) ?? [];
      const inWindow = legs.filter((l) => l.start >= r.start - 2000 && l.start <= r.end + 2000);
      const best = inWindow.find((l) => legAgent(l)) ?? inWindow[0];
      if (best) {
        answerLeg = best;
        agent = legAgent(best) || 'Ring group (unidentified)';
        talkSec = best.durationSec;
      }
    }
    calls.push({
      id: r.key,
      direction: 'inbound',
      start: r.start,
      end: r.end,
      customer: r.from,
      customerKey: key,
      line: r.account,
      agent,
      operator: operatorFromNumber(r.from),
      country: r.country,
      durationSec: r.durationSec,
      talkSec,
      amount: r.amount,
      connected: !!agent && talkSec > 0,
      ...recIds(answerLeg, r),
    });
  }

  for (const r of sorted) {
    if (r.kind !== 'outbound') continue;
    calls.push({
      id: r.key,
      direction: 'outbound',
      start: r.start,
      end: r.end,
      customer: r.to,
      customerKey: phoneKey(r.to),
      line: r.account,
      agent: agentLabel(r.from) || UNATTRIBUTED,
      operator: operatorFromDescription(r.description, r.country, r.to),
      country: r.country,
      durationSec: r.durationSec,
      talkSec: r.durationSec,
      amount: r.amount,
      connected: r.durationSec > 0,
      ...recIds(r),
    });
  }

  calls.sort((a, b) => b.start - a.start);
  linkCallbacks(calls);
  return calls;
}

/** Record ids to try for a call's recording (live API data only), most likely first. */
function recIds(...legs: (CdrRow | undefined)[]): { recXdrs?: string[] } {
  const ids = [...new Set(legs.map((l) => l?.xdr).filter((x): x is string => !!x))];
  return ids.length ? { recXdrs: ids } : {};
}

/** A missed call older than this is no longer "waiting": calling that number later counts as new outbound. */
export const CALLBACK_WINDOW_DAYS = 7;

/**
 * One chronological pass per customer number links missed calls and outbound calls,
 * so both sides always agree:
 *
 *   Missed inbound call -> opens a "waiting" item for that customer.
 *   Outbound call       -> if something is waiting and the MOST RECENT missed call is ≤ CALLBACK_WINDOW_DAYS old:
 *                            outType = 'callback', every waiting missed call is marked 'called-back'
 *                            (an attempt counts even if nobody picks up; the call stays waiting until it connects).
 *                          otherwise: outType = 'new' and anything older than the window stops waiting.
 *   Answered inbound    -> waiting missed calls with no callback yet are marked 'returned'; nothing waits any more.
 *   Never followed up   -> 'pending' (shown on the callback to-do list).
 */
function linkCallbacks(calls: Call[]) {
  const windowMs = CALLBACK_WINDOW_DAYS * 86400000;
  for (const cs of groupBy(calls, (c) => c.customerKey).values()) {
    cs.sort((a, b) => a.start - b.start);
    let waiting: Call[] = [];
    for (const c of cs) {
      if (c.direction === 'inbound') {
        if (!c.connected) {
          c.callback = { state: 'pending' };
          waiting.push(c);
        } else {
          for (const m of waiting) if (m.callback!.state === 'pending') m.callback = { state: 'returned', delayMin: Math.round((c.start - m.start) / 60000) };
          waiting = [];
        }
        continue;
      }
      const latestMiss = waiting[waiting.length - 1];
      if (latestMiss && c.start - latestMiss.start <= windowMs) {
        c.outType = 'callback';
        for (const m of waiting) if (m.callback!.state === 'pending') m.callback = { state: 'called-back', delayMin: Math.round((c.start - m.start) / 60000) };
        if (c.connected) waiting = [];
      } else {
        c.outType = 'new';
        waiting = [];
      }
    }
  }
}

/* ----------------------------------------------------------------- filters */

export function applyFilters(calls: Call[], f: Filters, opts: { ignoreDate?: boolean } = {}): Call[] {
  return calls.filter((c) => {
    if (!opts.ignoreDate) {
      if (f.from !== null && c.start < f.from) return false;
      if (f.to !== null && c.start >= f.to) return false;
    }
    if (f.direction === 'inbound' || f.direction === 'outbound') {
      if (c.direction !== f.direction) return false;
    } else if (f.direction !== 'all' && c.outType !== f.direction) return false;
    if (f.agent && c.agent !== f.agent) return false;
    if (f.operator && c.operator !== f.operator) return false;
    if (f.line && c.line !== f.line) return false;
    if (f.status === 'connected' && !c.connected) return false;
    if (f.status === 'not-connected' && c.connected) return false;
    return true;
  });
}

/* --------------------------------------------------------------------- KPIs */

export interface Kpis {
  total: number;
  inbound: number;
  answered: number;
  missed: number;
  answerRate: number;
  /** distinct numbers that called in */
  uniqueCallers: number;
  /** distinct numbers that reached an agent */
  uniqueAnswered: number;
  /** distinct numbers with at least one missed call */
  uniqueMissedCallers: number;
  /** distinct numbers with a missed call nobody has followed up yet (subset of uniqueMissedCallers) */
  pendingCallbacks: number;
  outbound: number;
  /** distinct numbers dialled */
  uniqueDialled: number;
  outConnected: number;
  connectRate: number;
  callbacks: number;
  callbacksConnected: number;
  newOut: number;
  newOutConnected: number;
  talkSec: number;
  avgTalkSec: number;
  cost: number;
  uniqueCustomers: number;
}

export function kpis(calls: Call[]): Kpis {
  let inbound = 0, answered = 0, outbound = 0, outConnected = 0, callbacks = 0, callbacksConnected = 0, talkSec = 0, cost = 0, connectedCount = 0;
  const customers = new Set<string>();
  const pendingSet = new Set<string>();
  const inSet = new Set<string>(), ansSet = new Set<string>(), missSet = new Set<string>(), outSet = new Set<string>();
  for (const c of calls) {
    customers.add(c.customerKey);
    cost += c.amount;
    if (c.connected) {
      talkSec += c.talkSec;
      connectedCount++;
    }
    if (c.direction === 'inbound') {
      inbound++;
      inSet.add(c.customerKey);
      if (c.connected) {
        answered++;
        ansSet.add(c.customerKey);
      } else {
        missSet.add(c.customerKey);
        if (c.callback?.state === 'pending') pendingSet.add(c.customerKey);
      }
    } else {
      outbound++;
      outSet.add(c.customerKey);
      if (c.connected) outConnected++;
      if (c.outType === 'callback') {
        callbacks++;
        if (c.connected) callbacksConnected++;
      }
    }
  }
  return {
    total: calls.length,
    inbound,
    answered,
    missed: inbound - answered,
    answerRate: inbound ? answered / inbound : 0,
    uniqueCallers: inSet.size,
    uniqueAnswered: ansSet.size,
    uniqueMissedCallers: missSet.size,
    pendingCallbacks: pendingSet.size,
    uniqueDialled: outSet.size,
    outbound,
    outConnected,
    connectRate: outbound ? outConnected / outbound : 0,
    callbacks,
    callbacksConnected,
    newOut: outbound - callbacks,
    newOutConnected: outConnected - callbacksConnected,
    talkSec,
    avgTalkSec: connectedCount ? talkSec / connectedCount : 0,
    cost,
    uniqueCustomers: customers.size,
  };
}

/** % change; null when there is no baseline. */
export const pctChange = (cur: number, prev: number): number | null => (prev ? (cur - prev) / prev : cur ? null : 0);

/* ------------------------------------------------------------------ groups */

export const monthKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
export const dayKey = (t: number) => {
  const d = new Date(t);
  return `${monthKey(t)}-${String(d.getDate()).padStart(2, '0')}`;
};

export function groupBy<T>(items: T[], key: (t: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    if (!m.has(k)) m.set(k, []);
    m.get(k)!.push(it);
  }
  return m;
}

export interface MonthRow extends Kpis {
  month: string;
  days: number; // days with data, to show partial months honestly
  partial: boolean;
}

export function monthly(calls: Call[], dataEnd: number): MonthRow[] {
  const g = groupBy(calls, (c) => monthKey(c.start));
  return [...g.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, cs]) => {
      const days = new Set(cs.map((c) => dayKey(c.start))).size;
      const [y, m] = month.split('-').map(Number);
      const daysInMonth = new Date(y, m, 0).getDate();
      const first = cs.reduce((m, c) => Math.min(m, c.start), Infinity);
      const partial = monthKey(dataEnd) === month || new Date(first).getDate() > 3 || days < daysInMonth * 0.6;
      return { month, days, partial, ...kpis(cs) };
    });
}

export function daily(calls: Call[], from: number, to: number) {
  const g = groupBy(calls, (c) => dayKey(c.start));
  const out: { day: string; inbound: number; uniqueCallers: number; answered: number; missed: number; uniqueMissedCallers: number; pendingCallbacks: number; outbound: number; outConnected: number }[] = [];
  const d = new Date(from);
  d.setHours(0, 0, 0, 0);
  while (d.getTime() < to) {
    const k = dayKey(d.getTime());
    const cs = g.get(k) ?? [];
    const k2 = kpis(cs);
    out.push({ day: k, inbound: k2.inbound, uniqueCallers: k2.uniqueCallers, answered: k2.answered, missed: k2.missed, uniqueMissedCallers: k2.uniqueMissedCallers, pendingCallbacks: k2.pendingCallbacks, outbound: k2.outbound, outConnected: k2.outConnected });
    d.setDate(d.getDate() + 1);
  }
  return out;
}

/** weekday (0=Sat … 6=Fri, Bangladesh week) × hour matrix of call counts */
export function heatmap(calls: Call[]) {
  const grid = Array.from({ length: 7 }, () => new Array(24).fill(0));
  for (const c of calls) {
    const d = new Date(c.start);
    grid[(d.getDay() + 1) % 7][d.getHours()]++;
  }
  return grid;
}

export interface AgentRow {
  agent: string;
  inboundAnswered: number;
  outbound: number;
  outConnected: number;
  connectRate: number;
  callbacks: number;
  newOut: number;
  talkSec: number;
  avgTalkSec: number;
  cost: number;
  uniqueCustomers: number;
}

export function agentTable(calls: Call[]): AgentRow[] {
  const g = groupBy(calls.filter((c) => c.agent), (c) => c.agent);
  return [...g.entries()]
    .map(([agent, cs]) => {
      const inboundAnswered = cs.filter((c) => c.direction === 'inbound' && c.connected).length;
      const out = cs.filter((c) => c.direction === 'outbound');
      const outConnected = out.filter((c) => c.connected).length;
      const conn = cs.filter((c) => c.connected);
      const talkSec = conn.reduce((s, c) => s + c.talkSec, 0);
      return {
        agent,
        inboundAnswered,
        outbound: out.length,
        outConnected,
        connectRate: out.length ? outConnected / out.length : 0,
        callbacks: out.filter((c) => c.outType === 'callback').length,
        newOut: out.filter((c) => c.outType !== 'callback').length,
        talkSec,
        avgTalkSec: conn.length ? talkSec / conn.length : 0,
        cost: cs.reduce((s, c) => s + c.amount, 0),
        uniqueCustomers: new Set(cs.map((c) => c.customerKey)).size,
      };
    })
    .sort((a, b) => b.inboundAnswered + b.outConnected - (a.inboundAnswered + a.outConnected));
}

export function operatorTable(calls: Call[]) {
  const g = groupBy(calls, (c) => c.operator);
  return [...g.entries()]
    .map(([operator, cs]) => ({
      operator,
      calls: cs.length,
      inbound: cs.filter((c) => c.direction === 'inbound').length,
      outbound: cs.filter((c) => c.direction === 'outbound').length,
      connected: cs.filter((c) => c.connected).length,
      talkSec: cs.filter((c) => c.connected).reduce((s, c) => s + c.talkSec, 0),
      cost: cs.reduce((s, c) => s + c.amount, 0),
    }))
    .sort((a, b) => b.calls - a.calls);
}

export function topCustomers(calls: Call[], limit = 10) {
  const g = groupBy(calls, (c) => c.customerKey);
  return [...g.entries()]
    .map(([key, cs]) => ({
      key,
      number: cs[0].customer,
      calls: cs.length,
      inbound: cs.filter((c) => c.direction === 'inbound').length,
      outbound: cs.filter((c) => c.direction === 'outbound').length,
      missed: cs.filter((c) => c.direction === 'inbound' && !c.connected).length,
      talkSec: cs.filter((c) => c.connected).reduce((s, c) => s + c.talkSec, 0),
      last: cs.reduce((m, c) => Math.max(m, c.start), 0),
    }))
    .sort((a, b) => b.calls - a.calls)
    .slice(0, limit);
}

export function pendingCallbacks(calls: Call[]) {
  // one row per customer: their most recent unanswered call that nobody followed up
  const g = groupBy(
    calls.filter((c) => c.direction === 'inbound' && !c.connected && c.callback?.state === 'pending'),
    (c) => c.customerKey,
  );
  return [...g.values()]
    .map((cs) => ({ ...cs[0], attempts: cs.length }))
    .sort((a, b) => b.start - a.start);
}

/* -------------------------------------------------------------- insights */

/** Plain-language observations for the dashboard header. */
export function insights(cur: Kpis, prev: Kpis | null, hm: number[][], agents: AgentRow[]): string[] {
  const out: string[] = [];
  const pct = (v: number) => `${Math.abs(Math.round(v * 100))}%`;
  if (prev && prev.inbound) {
    const ch = pctChange(cur.inbound, prev.inbound)!;
    out.push(`Inbound calls ${ch >= 0 ? 'rose' : 'fell'} ${pct(ch)} vs the previous period (${prev.inbound} → ${cur.inbound}).`);
  }
  if (prev && prev.inbound && cur.inbound) {
    const d = cur.answerRate - prev.answerRate;
    if (Math.abs(d) >= 0.01)
      out.push(`Answer rate ${d > 0 ? 'improved' : 'dropped'} by ${Math.abs(Math.round(d * 100))} pts to ${Math.round(cur.answerRate * 100)}%.`);
  }
  if (cur.pendingCallbacks) out.push(`${cur.pendingCallbacks} unique callers with a missed call have had no callback yet (${cur.missed} missed calls from ${cur.uniqueMissedCallers} unique callers in total).`);
  let best = { v: 0, d: 0, h: 0 };
  hm.forEach((row, d) => row.forEach((v, h) => v > best.v && (best = { v, d, h })));
  if (best.v) out.push(`Busiest slot: ${WEEKDAYS[best.d]} around ${fmtHour(best.h)} (${best.v} calls).`);
  const top = agents.find((a) => a.agent !== UNATTRIBUTED && !a.agent.startsWith('Ring'));
  if (top) out.push(`Top agent: ${top.agent.split(' · ')[0]} with ${top.inboundAnswered + top.outConnected} connected calls.`);
  return out;
}

export const WEEKDAYS = ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
export const fmtHour = (h: number) => `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`;
