import { useMemo, useState } from 'react';
import type { Ctx } from '../lib/context';
import type { Call } from '../lib/types';
import {
  agentTable, daily, heatmap, kpis, monthly, operatorTable, pctChange, pendingCallbacks, topCustomers, UNATTRIBUTED, WEEKDAYS, fmtHour,
} from '../lib/analytics';
import { fmtBDT, fmtClock, fmtDate, fmtDateTime, fmtDay, fmtDuration, fmtInt, fmtMonth, fmtPct } from '../lib/format';
import { PRESETS, presetRange, rangeLabel, weeksCount } from '../lib/periods';
import { downloadXlsx, type Sheet } from '../lib/export';
import { FilterBar } from '../components/FilterBar';
import { Card } from '../components/Kpi';
import { Icon } from '../components/Icons';
import { MonthTable } from './Trends';
import { AllHandsCard } from './AllHands';
import { DEFAULT_FILTERS } from '../App';

const SECTIONS = [
  { id: 'summary', label: 'Summary KPIs', hint: 'Headline numbers with change vs previous period' },
  { id: 'monthly', label: 'Monthly trend', hint: 'Month-over-month table' },
  { id: 'daily', label: 'Daily breakdown', hint: 'Calls per day in the period' },
  { id: 'agents', label: 'Agent performance', hint: 'Calls, talk time, cost per agent' },
  { id: 'operators', label: 'Operator breakdown', hint: 'GP, Robi, Banglalink, Airtel…' },
  { id: 'hours', label: 'Busy hours', hint: 'Inbound volume by hour and weekday' },
  { id: 'callbacks', label: 'Pending callbacks', hint: 'Missed callers nobody followed up' },
  { id: 'customers', label: 'Top callers', hint: 'Most frequent numbers' },
  { id: 'log', label: 'Full call log', hint: 'Every call (Excel only)' },
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];

const TEMPLATES: { label: string; preset: string; sections: SectionId[] }[] = [
  { label: 'Overall report (all data)', preset: 'all', sections: ['summary', 'monthly', 'agents', 'operators', 'hours', 'customers'] },
  { label: 'This month', preset: 'this-month', sections: ['summary', 'daily', 'agents', 'operators', 'callbacks'] },
  { label: 'Last month', preset: 'last-month', sections: ['summary', 'daily', 'agents', 'operators'] },
  { label: 'Weekly report (Sat–Fri)', preset: 'week', sections: ['summary', 'daily', 'agents', 'callbacks'] },
  { label: 'Agent report', preset: 'this-month', sections: ['summary', 'agents'] },
];

export function callLogRows(calls: Call[]) {
  return calls.map((c) => ({
    Time: fmtDateTime(c.start),
    Direction: c.direction,
    'Call type': c.direction === 'inbound' ? 'Inbound' : c.outType === 'callback' ? 'Missed-call callback' : 'New outbound',
    Customer: c.customer,
    Agent: c.agent,
    Outcome: c.connected ? (c.direction === 'inbound' ? 'Answered' : 'Connected') : c.direction === 'inbound' ? 'Missed' : 'Not connected',
    'Follow-up': c.callback ? c.callback.state : '',
    'Talk time': fmtClock(c.connected ? c.talkSec : 0),
    'Talk (sec)': c.connected ? c.talkSec : 0,
    Operator: c.operator,
    Line: c.line,
    'Cost (BDT)': +c.amount.toFixed(4),
  }));
}

export function Reports({ ctx }: { ctx: Ctx }) {
  const [sel, setSel] = useState<Set<SectionId>>(new Set(['summary', 'monthly', 'agents', 'operators', 'callbacks']));
  const { filtered, previous, range } = ctx;
  const has = (id: SectionId) => sel.has(id);

  const data = useMemo(() => {
    const k = kpis(filtered);
    const p = previous ? kpis(previous) : null;
    const months = monthly(ctx.scoped.filter((c) => c.start >= range.from && c.start < range.to), ctx.dataEnd).map((m) => ({ ...m, perDay: m.total / Math.max(1, m.days) }));
    return {
      k, p, months,
      days: daily(filtered, range.from, range.to),
      agents: agentTable(filtered).filter((a) => a.agent !== UNATTRIBUTED),
      ops: operatorTable(filtered),
      hm: heatmap(filtered.filter((c) => c.direction === 'inbound')),
      pending: pendingCallbacks(filtered),
      top: topCustomers(filtered, 20),
    };
  }, [filtered, previous, range, ctx.scoped, ctx.dataEnd]);

  const periodLabel = `${fmtDate(range.from)} – ${fmtDate(range.to - 1)}`;
  const filterNote = [
    ctx.filters.direction !== 'all' && `${{ inbound: 'inbound', outbound: 'outbound', callback: 'missed-call callbacks', new: 'new outbound' }[ctx.filters.direction]} only`,
    ctx.filters.agent && `agent: ${ctx.filters.agent}`,
    ctx.filters.operator && `operator: ${ctx.filters.operator}`,
    ctx.filters.line && `line: ${ctx.filters.line}`,
    ctx.filters.status !== 'all' && ctx.filters.status,
  ].filter(Boolean).join(' · ');

  /** Single source for the summary: the on-screen table and the Excel sheet both read this list. */
  const summarySpec = (() => {
    const { k, p } = data;
    type Spec = { label: string; cur: number; prev?: number; fmt: (n: number) => string; good?: boolean; pts?: boolean; indent?: boolean };
    const n = fmtInt, pc = (x: number) => fmtPct(x, 1);
    const list: Spec[] = [
      { label: 'Total inbound calls', cur: k.inbound, prev: p?.inbound, fmt: n },
      { label: 'Unique callers', cur: k.uniqueCallers, prev: p?.uniqueCallers, fmt: n, indent: true },
      { label: 'Answered by agent', cur: k.answered, prev: p?.answered, fmt: n },
      { label: 'Unique callers answered', cur: k.uniqueAnswered, prev: p?.uniqueAnswered, fmt: n, indent: true },
      { label: 'Answer rate', cur: k.answerRate, prev: p?.answerRate, fmt: pc, pts: true },
      { label: 'Total missed calls', cur: k.missed, prev: p?.missed, fmt: n, good: false },
      { label: 'Unique missed callers', cur: k.uniqueMissedCallers, prev: p?.uniqueMissedCallers, fmt: n, good: false, indent: true },
      { label: 'Unique callers to call back', cur: k.pendingCallbacks, prev: p?.pendingCallbacks, fmt: n, good: false, indent: true },
      { label: 'Total outbound calls', cur: k.outbound, prev: p?.outbound, fmt: n },
      { label: 'Unique numbers dialled', cur: k.uniqueDialled, prev: p?.uniqueDialled, fmt: n, indent: true },
      { label: 'Missed-call callbacks', cur: k.callbacks, prev: p?.callbacks, fmt: n, indent: true },
      { label: 'Callbacks connected', cur: k.callbacksConnected, prev: p?.callbacksConnected, fmt: n, indent: true },
      { label: 'New outbound', cur: k.newOut, prev: p?.newOut, fmt: n, indent: true },
      { label: 'New outbound connected', cur: k.newOutConnected, prev: p?.newOutConnected, fmt: n, indent: true },
      { label: 'Outbound connected', cur: k.outConnected, prev: p?.outConnected, fmt: n },
      { label: 'Connect rate', cur: k.connectRate, prev: p?.connectRate, fmt: pc, pts: true },
      { label: 'Total talk time', cur: k.talkSec, prev: p?.talkSec, fmt: fmtDuration },
      { label: 'Avg talk per call', cur: k.avgTalkSec, prev: p?.avgTalkSec, fmt: fmtDuration },
      { label: 'Unique people (in + out)', cur: k.uniqueCustomers, prev: p?.uniqueCustomers, fmt: n },
      { label: 'Cost (BDT)', cur: k.cost, prev: p?.cost, fmt: fmtBDT, good: false },
    ];
    return list;
  })();
  const isWeek = ctx.filters.preset === 'week';
  const nWeeks = isWeek ? weeksCount(range) : 0;
  const curHead = !isWeek ? 'This period' : nWeeks === 1 ? 'This week' : `This ${nWeeks} weeks`;
  const prevHead = !isWeek ? 'Previous period' : nWeeks === 1 ? 'Previous week' : `Previous ${nWeeks} weeks`;
  /** Δ (difference), Δ % and trend arrow for one summary row. Rates change in points, so they have no Δ %. */
  const change = (r: (typeof summarySpec)[number]) => {
    if (r.prev === undefined) return null;
    const d = r.cur - r.prev;
    const sign = d > 0 ? '+' : d < 0 ? '−' : '';
    const delta = r.pts ? `${sign}${Math.abs(d * 100).toFixed(1)} pts` : d === 0 ? '0' : `${sign}${r.fmt(Math.abs(d))}`;
    const c = r.pts ? undefined : pctChange(r.cur, r.prev);
    const pct = r.pts ? '–' : c === null ? 'new' : `${c! > 0 ? '+' : c! < 0 ? '−' : ''}${Math.abs(c! * 100).toFixed(2)}%`;
    const dir = Math.abs(d) < 1e-9 ? 0 : d > 0 ? 1 : -1;
    const good = dir === 0 ? null : dir > 0 === (r.good ?? true);
    return { delta, pct, dir, good, arrow: dir > 0 ? '▲' : dir < 0 ? '▼' : '▬' };
  };
  const summaryRows = summarySpec.map((r) => {
    const ch = change(r);
    return {
      Metric: (r.indent ? '   ' : '') + r.label,
      [curHead]: r.fmt(r.cur),
      [prevHead]: r.prev === undefined ? '' : r.fmt(r.prev),
      'Δ': ch?.delta ?? '',
      'Δ %': ch?.pct ?? '',
      Trend: ch ? `${ch.arrow}${ch.good === null ? '' : ch.good ? ' better' : ' worse'}` : '',
    };
  });
  // a comparison is only fair when both weeks are fully inside the data
  const coverage = (from: number, to: number) => {
    const a = Math.max(from, ctx.dataStart), b = Math.min(to - 1, ctx.dataEnd);
    return a > from + 3600000 || b < to - 1 - 3600000 ? (a > b ? 'no data' : `data only ${fmtDateTime(a)} – ${fmtDateTime(b)}`) : '';
  };
  const curCover = isWeek ? coverage(range.from, range.to) : '';
  const prevCover = isWeek && ctx.prevRange ? coverage(ctx.prevRange.from, ctx.prevRange.to) : '';

  function exportExcel() {
    const sheets: Sheet[] = [];
    if (has('summary'))
      sheets.push({
        name: 'Summary',
        rows: [
          { Metric: 'Period', [curHead]: isWeek ? rangeLabel(range) : periodLabel, [prevHead]: ctx.prevRange ? (isWeek ? rangeLabel(ctx.prevRange) : `${fmtDate(ctx.prevRange.from)} – ${fmtDate(ctx.prevRange.to - 1)}`) : '', 'Δ': '', 'Δ %': '', Trend: filterNote },
          ...(curCover || prevCover ? [{ Metric: 'Data coverage', [curHead]: curCover || 'full week', [prevHead]: prevCover || 'full week', 'Δ': '', 'Δ %': '', Trend: '' }] : []),
          ...summaryRows,
        ],
      });
    if (has('monthly'))
      sheets.push({
        name: 'Monthly',
        rows: data.months.map((m, i) => {
          const pv = data.months[i - 1];
          return {
            Month: fmtMonth(m.month) + (m.partial ? ' (partial)' : ''), 'Days with data': m.days, 'Total inbound': m.inbound, 'Unique callers': m.uniqueCallers, Answered: m.answered, 'Unique answered': m.uniqueAnswered, 'Total missed': m.missed, 'Unique missed callers': m.uniqueMissedCallers, 'Unique to call back': m.pendingCallbacks,
            'Answer rate': +(m.answerRate * 100).toFixed(1), Outbound: m.outbound, 'Unique numbers dialled': m.uniqueDialled, 'Missed-call callbacks': m.callbacks, 'New outbound': m.newOut, Connected: m.outConnected, 'Talk (min)': Math.round(m.talkSec / 60),
            'Cost (BDT)': +m.cost.toFixed(2), 'Calls per day': +m.perDay.toFixed(1), 'Calls/day change %': pv ? +(((m.perDay - pv.perDay) / pv.perDay) * 100).toFixed(1) : '',
          };
        }),
      });
    if (has('daily')) sheets.push({ name: 'Daily', rows: data.days.map((d) => ({ Date: d.day, 'Total inbound': d.inbound, 'Unique callers': d.uniqueCallers, Answered: d.answered, 'Total missed': d.missed, 'Unique missed callers': d.uniqueMissedCallers, 'Unique to call back': d.pendingCallbacks, Outbound: d.outbound, 'Outbound connected': d.outConnected })) });
    if (has('agents'))
      sheets.push({
        name: 'Agents',
        rows: data.agents.map((a) => ({ Agent: a.agent, 'Inbound answered': a.inboundAnswered, 'Callbacks made': a.callbacks, 'New outbound': a.newOut, 'Outbound connected': a.outConnected, 'Total connected': a.inboundAnswered + a.outConnected, 'Talk time': fmtClock(a.talkSec), 'Talk (min)': Math.round(a.talkSec / 60), 'Avg talk (sec)': Math.round(a.avgTalkSec), 'People served': a.uniqueCustomers, 'Cost (BDT)': +a.cost.toFixed(2) })),
      });
    if (has('operators')) sheets.push({ name: 'Operators', rows: data.ops.map((o) => ({ Operator: o.operator, Calls: o.calls, Inbound: o.inbound, Outbound: o.outbound, Connected: o.connected, 'Talk (min)': Math.round(o.talkSec / 60), 'Cost (BDT)': +o.cost.toFixed(2) })) });
    if (has('hours')) sheets.push({ name: 'Busy hours', rows: data.hm.map((row, d) => Object.fromEntries([['Day', WEEKDAYS[d]], ...row.map((v, h) => [fmtHour(h), v])])) });
    if (has('callbacks')) sheets.push({ name: 'Pending callbacks', rows: data.pending.map((c) => ({ Caller: c.customer, 'Last missed call': fmtDateTime(c.start), 'Missed attempts': c.attempts, Operator: c.operator, Line: c.line })) });
    if (has('customers')) sheets.push({ name: 'Top callers', rows: data.top.map((t) => ({ Number: t.number, Calls: t.calls, Inbound: t.inbound, Outbound: t.outbound, Missed: t.missed, 'Talk (min)': Math.round(t.talkSec / 60), 'Last call': fmtDateTime(t.last) })) });
    if (has('log')) sheets.push({ name: 'Call log', rows: callLogRows(filtered) });
    if (!sheets.length) return;
    downloadXlsx(`Neeramoy-call-report_${fmtDate(range.from).replace(/ /g, '-')}_to_${fmtDate(range.to - 1).replace(/ /g, '-')}.xlsx`, sheets);
  }

  const applyTemplate = (t: (typeof TEMPLATES)[number]) => {
    const r = presetRange(t.preset, ctx.dataStart, ctx.dataEnd);
    ctx.setFilters({ ...DEFAULT_FILTERS, preset: t.preset, from: r.from, to: r.to });
    setSel(new Set(t.sections));
  };

  const toggle = (id: SectionId) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  
  return (
    <>
      <div className="page-head no-print">
        <div>
          <h1>Reports</h1>
          <p>Pick a ready-made report or build your own, then download Excel or print / save as PDF.</p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn" onClick={() => window.print()}><Icon.print /> Print / PDF</button>
          <button className="btn primary" onClick={exportExcel}><Icon.download /> Download Excel</button>
        </div>
      </div>

      <div className="no-print stack" style={{ marginBottom: 14 }}>
        <Card title="Quick reports">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {TEMPLATES.map((t) => <button key={t.label} className="btn" onClick={() => applyTemplate(t)}>{t.label}</button>)}
          </div>
        </Card>
        <Card title="Sections to include">
          <div className="check-list">
            {SECTIONS.map((s) => (
              <label key={s.id} className={`check ${sel.has(s.id) ? 'on' : ''}`}>
                <input type="checkbox" checked={sel.has(s.id)} onChange={() => toggle(s.id)} />
                <span>{s.label}<small>{s.hint}</small></span>
              </label>
            ))}
          </div>
        </Card>
      </div>
      <FilterBar ctx={ctx} />

      {/* ---------- printable preview ---------- */}
      <div className="stack">
        <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <img src="/logo.jpg" alt="" style={{ width: 52, height: 52 }} />
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 18, fontWeight: 700 }}>Neeramoy · Call Report</div>
            <div className="muted" style={{ fontSize: 13 }}>
              {isWeek ? <>{nWeeks === 1 ? 'Weekly' : `${nWeeks}-week`} report · {rangeLabel(range)}</> : <>{PRESETS.find((p) => p.id === ctx.filters.preset)?.label} · {periodLabel}</>}{filterNote ? ` · ${filterNote}` : ''}
            </div>
          </div>
          <div className="muted" style={{ fontSize: 12, textAlign: 'right' }}>Generated {fmtDateTime(Date.now())}<br />Brilliant Call Analyser</div>
        </div>

        {isWeek && (
          <AllHandsCard
            curHead={nWeeks === 1 ? 'This Week' : `This ${nWeeks} Weeks`}
            prevHead={nWeeks === 1 ? 'Previous Week' : `Previous ${nWeeks} Weeks`}
            weekLabel={rangeLabel(range)}
            prevLabel={ctx.prevRange ? rangeLabel(ctx.prevRange) : 'the weeks before'}
            rows={[
              { metric: 'Incoming Total Patient Call', cur: data.k.inbound, prev: data.p?.inbound },
              { metric: 'Outgoing Total Call', cur: data.k.outbound, prev: data.p?.outbound },
            ]}
          />
        )}

        {has('summary') && (
          <Card
            title={isWeek ? (nWeeks === 1 ? 'Weekly summary' : `${nWeeks}-week summary`) : 'Summary'}
            subtitle={
              ctx.prevRange && data.p
                ? isWeek
                  ? `${rangeLabel(range)} compared with ${rangeLabel(ctx.prevRange)} · weeks run Saturday 12:00 AM to Friday 11:59 PM`
                  : `Compared with ${fmtDate(ctx.prevRange.from)} – ${fmtDate(ctx.prevRange.to - 1)}`
                : isWeek ? `${rangeLabel(range)} · no data for the weeks before` : undefined
            }
          >
            {(curCover || prevCover) && (
              <div className="notice warn-banner" style={{ marginBottom: 10 }}>
                <b>Not a full week of data:</b> {curCover && <>this week has {curCover}. </>}{prevCover && <>Previous week has {prevCover}. </>}Upload an export that covers both full weeks for a fair comparison.
              </div>
            )}
            <div className="table-wrap">
              <table className="week-table">
                <thead><tr><th>Metric</th><th className="num">{curHead}</th><th className="num">{prevHead}</th><th className="num">Δ</th><th className="num">Δ %</th><th className="num">Trend</th></tr></thead>
                <tbody>
                  {summarySpec.map((r) => {
                    const ch = change(r);
                    const cls = ch?.good === null || !ch ? 'flat' : ch.good ? 'good' : 'bad';
                    return (
                      <tr key={r.label}>
                        <td style={r.indent ? { paddingLeft: 26, color: 'var(--text-2)' } : undefined}>{r.label}</td>
                        <td className="num"><b>{r.fmt(r.cur)}</b></td>
                        <td className="num muted">{r.prev === undefined ? '–' : r.fmt(r.prev)}</td>
                        <td className="num">{ch?.delta ?? '–'}</td>
                        <td className="num">{ch ? <span className={`delta ${cls}`}>{ch.pct}</span> : "–"}</td>
                        <td className="num">{ch ? <span className={`delta ${cls}`} title={ch.good === null ? 'No change' : ch.good ? 'Better than the previous period' : 'Worse than the previous period'}>{ch.arrow}</span> : '–'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {has('monthly') && (
          <Card title="Monthly trend" subtitle="Months inside the selected period">
            <MonthTable months={data.months} kind="inbound" />
            <div style={{ height: 14 }} />
            <MonthTable months={data.months} kind="outbound" />
          </Card>
        )}

        {has('daily') && (
          <Card title="Daily breakdown">
            <div className="table-wrap">
              <table>
                <thead><tr><th>Date</th><th className="num">Total inbound</th><th className="num">Unique callers</th><th className="num">Answered</th><th className="num">Total missed</th><th className="num">Unique missed</th><th className="num">To call back</th><th className="num">Outbound</th><th className="num">Connected</th></tr></thead>
                <tbody>
                  {data.days.map((d) => (
                    <tr key={d.day}><td>{fmtDay(d.day)}</td><td className="num">{d.inbound}</td><td className="num">{d.uniqueCallers}</td><td className="num">{d.answered}</td><td className="num">{d.missed}</td><td className="num">{d.uniqueMissedCallers}</td><td className="num">{d.pendingCallbacks}</td><td className="num">{d.outbound}</td><td className="num">{d.outConnected}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {has('agents') && (
          <Card title="Agent performance">
            <div className="table-wrap">
              <table>
                <thead><tr><th>Agent</th><th className="num">Inbound answered</th><th className="num">Callbacks</th><th className="num">New out</th><th className="num">Outbound connected</th><th className="num">Talk time</th><th className="num">Avg / call</th><th className="num">People</th><th className="num">Cost</th></tr></thead>
                <tbody>
                  {data.agents.map((a) => (
                    <tr key={a.agent}><td><b>{a.agent}</b></td><td className="num">{a.inboundAnswered}</td><td className="num">{a.callbacks}</td><td className="num">{a.newOut}</td><td className="num">{a.outConnected}</td><td className="num">{fmtDuration(a.talkSec)}</td><td className="num">{fmtDuration(a.avgTalkSec)}</td><td className="num">{a.uniqueCustomers}</td><td className="num">{fmtBDT(a.cost)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {has('operators') && (
          <Card title="Operator breakdown">
            <div className="table-wrap">
              <table>
                <thead><tr><th>Operator</th><th className="num">Calls</th><th className="num">Inbound</th><th className="num">Outbound</th><th className="num">Connected</th><th className="num">Talk time</th><th className="num">Cost</th></tr></thead>
                <tbody>
                  {data.ops.map((o) => (
                    <tr key={o.operator}><td><b>{o.operator}</b></td><td className="num">{o.calls}</td><td className="num">{o.inbound}</td><td className="num">{o.outbound}</td><td className="num">{o.connected}</td><td className="num">{fmtDuration(o.talkSec)}</td><td className="num">{fmtBDT(o.cost)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {has('hours') && (
          <Card title="Busy hours" subtitle="Inbound calls by hour of day (all weekdays)">
            <div className="table-wrap">
              <table>
                <thead><tr><th>Day</th>{Array.from({ length: 24 }, (_, h) => <th key={h} className="num">{h}</th>)}</tr></thead>
                <tbody>
                  {data.hm.map((row, d) => (
                    <tr key={d}><td>{WEEKDAYS[d]}</td>{row.map((v, h) => <td key={h} className="num" style={{ padding: '6px 4px', color: v ? undefined : 'var(--text-3)' }}>{v}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {has('callbacks') && (
          <Card title={`Pending callbacks (${data.pending.length})`}>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Caller</th><th>Last missed call</th><th className="num">Attempts</th><th>Operator</th></tr></thead>
                <tbody>
                  {data.pending.slice(0, 100).map((c) => (
                    <tr key={c.id}><td><b>{c.customer}</b></td><td>{fmtDateTime(c.start)}</td><td className="num">{c.attempts}</td><td>{c.operator}</td></tr>
                  ))}
                </tbody>
              </table>
              {data.pending.length > 100 && <p className="muted" style={{ fontSize: 12 }}>Showing 100 of {data.pending.length}; the Excel download has all of them.</p>}
            </div>
          </Card>
        )}

        {has('customers') && (
          <Card title="Top callers">
            <div className="table-wrap">
              <table>
                <thead><tr><th>Number</th><th className="num">Calls</th><th className="num">Inbound</th><th className="num">Outbound</th><th className="num">Missed</th><th className="num">Talk time</th><th>Last call</th></tr></thead>
                <tbody>
                  {data.top.map((t) => (
                    <tr key={t.key}><td><b>{t.number}</b></td><td className="num">{t.calls}</td><td className="num">{t.inbound}</td><td className="num">{t.outbound}</td><td className="num">{t.missed}</td><td className="num">{fmtDuration(t.talkSec)}</td><td>{fmtDateTime(t.last)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {has('log') && (
          <Card title="Full call log">
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>{fmtInt(filtered.length)} calls are included in the Excel download (too long to print).</p>
          </Card>
        )}
      </div>
    </>
  );
}
