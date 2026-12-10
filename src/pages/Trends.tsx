import { useMemo } from 'react';
import type { Ctx } from '../lib/context';
import { monthly, type MonthRow } from '../lib/analytics';
import { fmtBDT, fmtDuration, fmtInt, fmtMonth, fmtPct } from '../lib/format';
import { FilterBar } from '../components/FilterBar';
import { Card, Delta, Kpi } from '../components/Kpi';
import { MonthlyBar, MonthlyStack } from '../components/Charts';

export function Trends({ ctx }: { ctx: Ctx }) {
  const months = useMemo(
    () =>
      monthly(ctx.scoped, ctx.dataEnd).map((m) => ({
        ...m,
        perDay: m.total / Math.max(1, m.days),
        talkMin: m.talkSec / 60,
      })),
    [ctx.scoped, ctx.dataEnd],
  );
  const cur = months[months.length - 1];
  const prev = months[months.length - 2];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Monthly trends</h1>
          <p>Month-over-month changes. Months with only a few days of data are marked as partial and compared on calls per day.</p>
        </div>
      </div>
      <FilterBar ctx={ctx} hideDate />

      {cur && (
        <div className="grid kpis" style={{ marginBottom: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
          <Kpi label={`Calls per day · ${fmtMonth(cur.month)}`} value={cur.perDay.toFixed(1)} cur={cur.perDay} prev={prev?.perDay} compareLabel={prev ? `vs ${fmtMonth(prev.month)}` : undefined} />
          <Kpi label="Inbound calls" value={fmtInt(cur.inbound)} unique={cur.uniqueCallers} uniqueLabel="unique" sub={cur.partial ? `${cur.days} days so far` : undefined} accent="var(--s2)" />
          <Kpi label="Missed calls" value={fmtInt(cur.missed)} unique={cur.uniqueMissedCallers} uniqueLabel="unique" sub={`${fmtInt(cur.pendingCallbacks)} to call back`} accent="var(--brand-red)" />
          <Kpi label="Answer rate" value={fmtPct(cur.answerRate)} cur={cur.answerRate} prev={prev?.answerRate} points compareLabel={prev ? `vs ${fmtMonth(prev.month)}` : undefined} />
          <Kpi label="Outbound connect rate" value={fmtPct(cur.connectRate)} cur={cur.connectRate} prev={prev?.connectRate} points compareLabel={prev ? `vs ${fmtMonth(prev.month)}` : undefined} />
          <Kpi label="Avg talk per call" value={fmtDuration(cur.avgTalkSec)} cur={cur.avgTalkSec} prev={prev?.avgTalkSec} compareLabel={prev ? `vs ${fmtMonth(prev.month)}` : undefined} accent="var(--brand-yellow)" />
        </div>
      )}

      <div className="stack">
        <Card title="Inbound by month" subtitle="Total calls and unique callers. Arrows compare with the month before (green = better, red = worse). 'To call back' = unique callers from that month still waiting.">
          <MonthTable months={months} kind="inbound" />
        </Card>
        <Card title="Outbound by month">
          <MonthTable months={months} kind="outbound" />
        </Card>
      </div>

      <div className="grid cols-2" style={{ margin: '14px 0' }}>
        <Card title="Inbound calls per month" subtitle="Answered + missed · * partial month">
          <MonthlyStack data={months} parts={[{ key: 'answered', color: 'var(--s1)', label: 'Answered' }, { key: 'missed', color: 'var(--s3)', label: 'Missed' }]} />
        </Card>
        <Card title="Outbound calls per month" subtitle="Missed-call callbacks + new outbound · * partial month">
          <MonthlyStack data={months} parts={[{ key: 'callbacks', color: 'var(--s2)', label: 'Missed-call callbacks' }, { key: 'newOut', color: 'var(--s1)', label: 'New outbound' }]} />
        </Card>
      </div>
      <div className="grid cols-2">
        <Card title="Call cost per month (BDT)">
          <MonthlyBar data={months} dataKey="cost" label="Cost" fmtValue={(v) => `৳${v.toFixed(0)}`} color="var(--s1)" />
        </Card>
        <Card title="Talk time per month (minutes)">
          <MonthlyBar data={months} dataKey="talkMin" label="Talk time" fmtValue={(v) => `${fmtInt(v)} min`} color="var(--s2)" />
        </Card>
      </div>
    </>
  );
}

type MonthWithRate = MonthRow & { perDay: number };

/**
 * Month-by-month table. `kind` picks the inbound view (totals + unique callers + callbacks needed)
 * or the outbound view. Volume arrows compare per day when either month is partial.
 */
export function MonthTable({ months, kind }: { months: MonthWithRate[]; kind: 'inbound' | 'outbound' }) {
  const head = (labels: string[]) => labels.map((l, i) => <th key={l} className={i ? 'num' : ''}>{l}</th>);
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {kind === 'inbound'
              ? head(['Month', 'Days', 'Total calls', 'Unique callers', 'Answered', 'Answer rate', 'Missed calls', 'Unique missed', 'To call back', 'Calls / day'])
              : head(['Month', 'Outbound', 'Unique numbers', 'Callbacks', 'New', 'Connected', 'Connect rate', 'Talk time', 'Cost'])}
          </tr>
        </thead>
        <tbody>
          {months.map((m, i) => {
            const pv = months[i - 1];
            const fair = m.partial || pv?.partial;
            // a count with its change vs the previous month
            const N = (cur: number, prev: number | undefined, good = true) => (
              <>
                {fmtInt(cur)}
                {pv && prev !== undefined && <> <Delta cur={fair ? cur / m.days : cur} prev={fair ? prev / pv.days : prev} higherIsBetter={good} /></>}
              </>
            );
            const R = (cur: number, prev: number | undefined) => <>{fmtPct(cur)}{pv && prev !== undefined && <> <Delta cur={cur} prev={prev} points /></>}</>;
            const month = (
              <td>
                <b>{fmtMonth(m.month)}</b>
                {m.partial && <span className="tag-partial" title="Not a full month of data: changes compared per day">partial</span>}
              </td>
            );
            return kind === 'inbound' ? (
              <tr key={m.month}>
                {month}
                <td className="num">{m.days}</td>
                <td className="num">{N(m.inbound, pv?.inbound)}</td>
                <td className="num">{N(m.uniqueCallers, pv?.uniqueCallers)}</td>
                <td className="num">{N(m.answered, pv?.answered)}</td>
                <td className="num">{R(m.answerRate, pv?.answerRate)}</td>
                <td className="num">{N(m.missed, pv?.missed, false)}</td>
                <td className="num">{N(m.uniqueMissedCallers, pv?.uniqueMissedCallers, false)}</td>
                <td className="num">{fmtInt(m.pendingCallbacks)}</td>
                <td className="num">{m.perDay.toFixed(1)}{pv && <> <Delta cur={m.perDay} prev={pv.perDay} /></>}</td>
              </tr>
            ) : (
              <tr key={m.month}>
                {month}
                <td className="num">{N(m.outbound, pv?.outbound)}</td>
                <td className="num">{N(m.uniqueDialled, pv?.uniqueDialled)}</td>
                <td className="num">{fmtInt(m.callbacks)}</td>
                <td className="num">{fmtInt(m.newOut)}</td>
                <td className="num">{N(m.outConnected, pv?.outConnected)}</td>
                <td className="num">{R(m.connectRate, pv?.connectRate)}</td>
                <td className="num">{fmtDuration(m.talkSec)}</td>
                <td className="num">{fmtBDT(m.cost)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
