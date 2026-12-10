import { useMemo, useState } from 'react';
import type { Ctx } from '../lib/context';
import type { Call } from '../lib/types';
import {
  agentTable, daily, heatmap, kpis, monthly, operatorTable, pctChange, pendingCallbacks, topCustomers, UNATTRIBUTED, WEEKDAYS, fmtHour,
} from '../lib/analytics';
import { fmtBDT, fmtClock, fmtDate, fmtDateTime, fmtDay, fmtDuration, fmtInt, fmtMonth, fmtPct } from '../lib/format';
import { PRESETS, presetRange } from '../lib/periods';
import { downloadXlsx, type Sheet } from '../lib/export';
import { FilterBar } from '../components/FilterBar';
import { Card, Delta } from '../components/Kpi';
import { Icon } from '../components/Icons';
import { MonthTable } from './Trends';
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
  { label: 'Weekly (last 7 days)', preset: '7d', sections: ['summary', 'daily', 'agents', 'callbacks'] },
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

  const summaryRows = (() => {
    const { k, p } = data;
    const row = (Metric: string, cur: number, prev: number | undefined, fmt: (n: number) => string, pts = false) => ({
      Metric,
      'This period': fmt(cur),
      'Previous period': prev === undefined ? '' : fmt(prev),
      Change: prev === undefined ? '' : pts ? `${((cur - prev) * 100).toFixed(1)} pts` : (() => { const c = pctChange(cur, prev); return c === null ? 'new' : `${(c * 100).toFixed(1)}%`; })(),
    });
    return [
      row('Inbound calls', k.inbound, p?.inbound, fmtInt),
      row('Answered by agent', k.answered, p?.answered, fmtInt),
      row('Missed inbound', k.missed, p?.missed, fmtInt),
      row('Answer rate', k.answerRate, p?.answerRate, (n) => fmtPct(n, 1), true),
      row('Callers awaiting callback', k.pendingCallbacks, p?.pendingCallbacks, fmtInt),
      row('Outbound calls', k.outbound, p?.outbound, fmtInt),
      row('Outbound connected', k.outConnected, p?.outConnected, fmtInt),
      row('· Missed-call callbacks', k.callbacks, p?.callbacks, fmtInt),
      row('· Callbacks connected', k.callbacksConnected, p?.callbacksConnected, fmtInt),
      row('· New outbound', k.newOut, p?.newOut, fmtInt),
      row('· New outbound connected', k.newOutConnected, p?.newOutConnected, fmtInt),
      row('Connect rate', k.connectRate, p?.connectRate, (n) => fmtPct(n, 1), true),
      row('Total talk time', k.talkSec, p?.talkSec, fmtDuration),
      row('Avg talk per call', k.avgTalkSec, p?.avgTalkSec, fmtDuration),
      row('Unique people', k.uniqueCustomers, p?.uniqueCustomers, fmtInt),
      row('Cost (BDT)', k.cost, p?.cost, (n) => n.toFixed(2)),
    ];
  })();

  function exportExcel() {
    const sheets: Sheet[] = [];
    if (has('summary')) sheets.push({ name: 'Summary', rows: [{ Metric: 'Period', 'This period': periodLabel, 'Previous period': ctx.prevRange ? `${fmtDate(ctx.prevRange.from)} – ${fmtDate(ctx.prevRange.to - 1)}` : '', Change: filterNote }, ...summaryRows] });
    if (has('monthly'))
      sheets.push({
        name: 'Monthly',
        rows: data.months.map((m, i) => {
          const pv = data.months[i - 1];
          return {
            Month: fmtMonth(m.month) + (m.partial ? ' (partial)' : ''), 'Days with data': m.days, Inbound: m.inbound, Answered: m.answered, Missed: m.missed,
            'Answer rate': +(m.answerRate * 100).toFixed(1), Outbound: m.outbound, 'Missed-call callbacks': m.callbacks, 'New outbound': m.newOut, Connected: m.outConnected, 'Talk (min)': Math.round(m.talkSec / 60),
            'Cost (BDT)': +m.cost.toFixed(2), 'Calls per day': +m.perDay.toFixed(1), 'Calls/day change %': pv ? +(((m.perDay - pv.perDay) / pv.perDay) * 100).toFixed(1) : '',
          };
        }),
      });
    if (has('daily')) sheets.push({ name: 'Daily', rows: data.days.map((d) => ({ Date: d.day, Inbound: d.inbound, Answered: d.answered, Missed: d.missed, Outbound: d.outbound, 'Outbound connected': d.outConnected })) });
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
  const { k } = data;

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
              {PRESETS.find((p) => p.id === ctx.filters.preset)?.label} · {periodLabel}{filterNote ? ` · ${filterNote}` : ''}
            </div>
          </div>
          <div className="muted" style={{ fontSize: 12, textAlign: 'right' }}>Generated {fmtDateTime(Date.now())}<br />Brilliant Call Analyser</div>
        </div>

        {has('summary') && (
          <Card title="Summary" subtitle={ctx.prevRange && data.p ? `Compared with ${fmtDate(ctx.prevRange.from)} – ${fmtDate(ctx.prevRange.to - 1)}` : undefined}>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Metric</th><th className="num">This period</th><th className="num">Previous</th><th className="num">Change</th></tr></thead>
                <tbody>
                  {summaryRows.map((r, i) => {
                    const pairs: [number, number | undefined, boolean, boolean][] = [
                      [k.inbound, data.p?.inbound, true, false], [k.answered, data.p?.answered, true, false], [k.missed, data.p?.missed, false, false],
                      [k.answerRate, data.p?.answerRate, true, true], [k.pendingCallbacks, data.p?.pendingCallbacks, false, false], [k.outbound, data.p?.outbound, true, false],
                      [k.outConnected, data.p?.outConnected, true, false],
                      [k.callbacks, data.p?.callbacks, true, false], [k.callbacksConnected, data.p?.callbacksConnected, true, false],
                      [k.newOut, data.p?.newOut, true, false], [k.newOutConnected, data.p?.newOutConnected, true, false],
                      [k.connectRate, data.p?.connectRate, true, true], [k.talkSec, data.p?.talkSec, true, false],
                      [k.avgTalkSec, data.p?.avgTalkSec, true, false], [k.uniqueCustomers, data.p?.uniqueCustomers, true, false], [k.cost, data.p?.cost, false, false],
                    ];
                    const [c, pv, good, pts] = pairs[i];
                    return (
                      <tr key={r.Metric}>
                        <td>{r.Metric}</td>
                        <td className="num"><b>{r.Metric.startsWith('Cost') ? fmtBDT(c) : r['This period']}</b></td>
                        <td className="num muted">{pv === undefined ? '–' : r.Metric.startsWith('Cost') ? fmtBDT(pv) : r['Previous period']}</td>
                        <td className="num">{pv === undefined ? '–' : <Delta cur={c} prev={pv} higherIsBetter={good} points={pts} />}</td>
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
            <MonthTable months={data.months} />
          </Card>
        )}

        {has('daily') && (
          <Card title="Daily breakdown">
            <div className="table-wrap">
              <table>
                <thead><tr><th>Date</th><th className="num">Inbound</th><th className="num">Answered</th><th className="num">Missed</th><th className="num">Outbound</th><th className="num">Connected</th></tr></thead>
                <tbody>
                  {data.days.map((d) => (
                    <tr key={d.day}><td>{fmtDay(d.day)}</td><td className="num">{d.inbound}</td><td className="num">{d.answered}</td><td className="num">{d.missed}</td><td className="num">{d.outbound}</td><td className="num">{d.outConnected}</td></tr>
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
