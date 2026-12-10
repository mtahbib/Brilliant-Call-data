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
          <Kpi label="Inbound calls" value={fmtInt(cur.inbound)} sub={cur.partial ? `${cur.days} days so far` : undefined} accent="var(--s2)" />
          <Kpi label="Answer rate" value={fmtPct(cur.answerRate)} cur={cur.answerRate} prev={prev?.answerRate} points compareLabel={prev ? `vs ${fmtMonth(prev.month)}` : undefined} />
          <Kpi label="Outbound connect rate" value={fmtPct(cur.connectRate)} cur={cur.connectRate} prev={prev?.connectRate} points compareLabel={prev ? `vs ${fmtMonth(prev.month)}` : undefined} />
          <Kpi label="Avg talk per call" value={fmtDuration(cur.avgTalkSec)} cur={cur.avgTalkSec} prev={prev?.avgTalkSec} compareLabel={prev ? `vs ${fmtMonth(prev.month)}` : undefined} accent="var(--brand-yellow)" />
        </div>
      )}

      <Card title="Month by month" subtitle="Arrows compare each month with the one before (green = better, red = worse)" className="" >
        <MonthTable months={months} />
      </Card>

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

export function MonthTable({ months }: { months: (MonthRow & { perDay: number })[] }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Month</th>
            <th className="num">Days</th>
            <th className="num">Inbound</th>
            <th className="num">Answered</th>
            <th className="num">Answer rate</th>
            <th className="num">Missed</th>
            <th className="num">Outbound</th>
            <th className="num">Callbacks</th>
            <th className="num">New out</th>
            <th className="num">Connected</th>
            <th className="num">Talk time</th>
            <th className="num">Cost</th>
            <th className="num">Calls / day</th>
          </tr>
        </thead>
        <tbody>
          {months.map((m, i) => {
            const pv = months[i - 1];
            // partial months: compare volumes per day, otherwise raw totals
            const fair = (a: number, b: number) => (m.partial || pv?.partial ? [a / m.days, b / pv!.days] : [a, b]);
            const D = ({ a, b, good = true }: { a: number; b?: number; good?: boolean }) => {
              if (!pv || b === undefined) return null;
              const [x, y] = fair(a, b);
              return <> <Delta cur={x} prev={y} higherIsBetter={good} /></>;
            };
            return (
              <tr key={m.month}>
                <td>
                  <b>{fmtMonth(m.month)}</b>
                  {m.partial && <span className="tag-partial" title="Not a full month of data: changes compared per day">partial</span>}
                </td>
                <td className="num">{m.days}</td>
                <td className="num">{fmtInt(m.inbound)}<D a={m.inbound} b={pv?.inbound} /></td>
                <td className="num">{fmtInt(m.answered)}<D a={m.answered} b={pv?.answered} /></td>
                <td className="num">{fmtPct(m.answerRate)}{pv && <> <Delta cur={m.answerRate} prev={pv.answerRate} points /></>}</td>
                <td className="num">{fmtInt(m.missed)}<D a={m.missed} b={pv?.missed} good={false} /></td>
                <td className="num">{fmtInt(m.outbound)}<D a={m.outbound} b={pv?.outbound} /></td>
                <td className="num">{fmtInt(m.callbacks)}</td>
                <td className="num">{fmtInt(m.newOut)}</td>
                <td className="num">{fmtInt(m.outConnected)}<D a={m.outConnected} b={pv?.outConnected} /></td>
                <td className="num">{fmtDuration(m.talkSec)}</td>
                <td className="num">{fmtBDT(m.cost)}</td>
                <td className="num">{m.perDay.toFixed(1)}{pv && <> <Delta cur={m.perDay} prev={(pv as typeof m).perDay} /></>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
