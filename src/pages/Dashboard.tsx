import { useMemo } from 'react';
import type { Ctx } from '../lib/context';
import { agentTable, daily, heatmap, insights, kpis, monthly, operatorTable, UNATTRIBUTED } from '../lib/analytics';
import { fmtBDT, fmtDuration, fmtInt, fmtPct } from '../lib/format';
import { FilterBar } from '../components/FilterBar';
import { Card, Kpi } from '../components/Kpi';
import { DailyTrend, Heatmap, HBars, MonthlyStack, SegBar } from '../components/Charts';
import { PRESETS } from '../lib/periods';

export function Dashboard({ ctx }: { ctx: Ctx }) {
  const { filtered, previous, range, compareLabel, scoped, dataEnd, go } = ctx;
  const k = useMemo(() => kpis(filtered), [filtered]);
  const p = useMemo(() => (previous ? kpis(previous) : null), [previous]);
  const days = useMemo(() => daily(filtered, range.from, range.to), [filtered, range]);
  const hm = useMemo(() => heatmap(filtered.filter((c) => c.direction === 'inbound')), [filtered]);
  const agents = useMemo(() => agentTable(filtered), [filtered]);
  const ops = useMemo(() => operatorTable(filtered), [filtered]);
  const months = useMemo(() => monthly(scoped, dataEnd).slice(-6), [scoped, dataEnd]);
  const notes = useMemo(() => insights(k, p, hm, agents), [k, p, hm, agents]);
  const presetLabel = PRESETS.find((x) => x.id === ctx.filters.preset)?.label ?? '';
  const cmp = p ? compareLabel : undefined;
  // simple CDR exports (From/To/DateAndTime/CallDuration) carry no Amount column
  const hasCost = useMemo(() => scoped.some((c) => c.amount > 0), [scoped]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Call analytics dashboard</h1>
          <p>{presetLabel} · {fmtInt(k.total)} calls from {fmtInt(k.uniqueCustomers)} people</p>
        </div>
      </div>
      <FilterBar ctx={ctx} />

      {notes.length > 0 && (
        <div className="hero">
          <div>
            <h2>What stands out</h2>
            <ul>{notes.map((n) => <li key={n}>{n}</li>)}</ul>
          </div>
          <div className="hero-num">
            <b>{fmtPct(k.answerRate)}</b>
            <span>of inbound calls reached an agent</span>
          </div>
        </div>
      )}

      <div className="grid kpis" style={{ marginBottom: 14 }}>
        <Kpi label="Total inbound calls" value={fmtInt(k.inbound)} unique={k.uniqueCallers} uniqueLabel="unique callers" cur={k.inbound} prev={p?.inbound} compareLabel={cmp} accent="var(--s2)" />
        <Kpi label="Answered by agent" value={fmtInt(k.answered)} unique={k.uniqueAnswered} uniqueLabel="unique callers" cur={k.answered} prev={p?.answered} sub={`${fmtPct(k.answerRate)} answer rate`} />
        <Kpi label="Total missed calls" value={fmtInt(k.missed)} unique={k.uniqueMissedCallers} uniqueLabel="unique callers" cur={k.missed} prev={p?.missed} higherIsBetter={false} compareLabel={cmp} accent="var(--brand-red)" />
        <Kpi label="Unique callers to call back" value={fmtInt(k.pendingCallbacks)} cur={k.pendingCallbacks} prev={p?.pendingCallbacks} higherIsBetter={false} sub={`of ${fmtInt(k.uniqueMissedCallers)} unique missed callers`} accent="var(--brand-orange)" />
        <Kpi label="Total outbound calls" value={fmtInt(k.outbound)} unique={k.uniqueDialled} uniqueLabel="unique numbers" cur={k.outbound} prev={p?.outbound} sub={`${fmtInt(k.callbacks)} callbacks · ${fmtInt(k.newOut)} new`} />
        <Kpi label="Outbound connected" value={fmtInt(k.outConnected)} cur={k.outConnected} prev={p?.outConnected} sub={`${fmtPct(k.connectRate)} connect rate`} compareLabel={cmp} />
        <Kpi label="Total talk time" value={fmtDuration(k.talkSec)} cur={k.talkSec} prev={p?.talkSec} sub={`avg ${fmtDuration(k.avgTalkSec)} / call`} accent="var(--brand-yellow)" />
        {hasCost ? (
          <Kpi label="Call cost" value={fmtBDT(k.cost)} cur={k.cost} prev={p?.cost} higherIsBetter={false} compareLabel={cmp} accent="var(--brand-orange)" />
        ) : (
          <Kpi label="Call cost" value="–" sub="This export has no cost column" accent="var(--brand-orange)" />
        )}
      </div>

      <div className="grid cols-3-1" style={{ marginBottom: 14 }}>
        <Card title="Daily call volume" subtitle="Inbound vs outbound calls per day">
          <DailyTrend data={days} />
        </Card>
        <Card title="Inbound outcome" subtitle="What happened to callers">
          <SegBar
            parts={[
              { label: 'Answered', value: k.answered, color: 'var(--s1)' },
              { label: 'Missed calls, followed up', value: k.missed - filtered.filter((c) => c.direction === 'inbound' && !c.connected && c.callback?.state === 'pending').length, color: 'var(--s2)' },
              { label: 'Missed calls, no follow-up', value: filtered.filter((c) => c.direction === 'inbound' && !c.connected && c.callback?.state === 'pending').length, color: 'var(--s3)' },
            ]}
          />
          <div style={{ marginTop: 18 }}>
            <div className="card-head"><div><h3>Outbound breakdown</h3><p>Callbacks return a missed call; new outbound are calls we started</p></div></div>
            <SegBar
              parts={[
                { label: 'Missed-call callbacks', value: k.callbacks, color: 'var(--s2)' },
                { label: 'New outbound', value: k.newOut, color: 'var(--s1)' },
              ]}
            />
            <table style={{ marginTop: 10 }}>
              <thead><tr><th>Type</th><th className="num">Calls</th><th className="num">Connected</th><th className="num">Rate</th></tr></thead>
              <tbody>
                <tr><td>Callbacks</td><td className="num">{fmtInt(k.callbacks)}</td><td className="num">{fmtInt(k.callbacksConnected)}</td><td className="num">{fmtPct(k.callbacks ? k.callbacksConnected / k.callbacks : 0)}</td></tr>
                <tr><td>New outbound</td><td className="num">{fmtInt(k.newOut)}</td><td className="num">{fmtInt(k.newOutConnected)}</td><td className="num">{fmtPct(k.newOut ? k.newOutConnected / k.newOut : 0)}</td></tr>
                <tr><td><b>Total</b></td><td className="num"><b>{fmtInt(k.outbound)}</b></td><td className="num"><b>{fmtInt(k.outConnected)}</b></td><td className="num"><b>{fmtPct(k.connectRate)}</b></td></tr>
              </tbody>
            </table>
          </div>
          {k.pendingCallbacks > 0 && (
            <button className="btn primary" style={{ marginTop: 18, width: '100%', justifyContent: 'center' }} onClick={() => go('callbacks')}>
              {k.pendingCallbacks} unique callers still need a callback →
            </button>
          )}
        </Card>
      </div>

      <div className="grid cols-2" style={{ marginBottom: 14 }}>
        <Card title="Monthly trend" subtitle="Inbound calls per month, last 6 months · * partial month" actions={<button className="btn" onClick={() => go('trends')}>All trends</button>}>
          <MonthlyStack
            data={months}
            parts={[
              { key: 'answered', color: 'var(--s1)', label: 'Answered' },
              { key: 'missed', color: 'var(--s3)', label: 'Missed' },
            ]}
          />
        </Card>
        <Card title="When people call" subtitle="Inbound calls by weekday and hour">
          <Heatmap grid={hm} />
        </Card>
      </div>

      <div className="grid cols-2">
        <Card title="Agent leaderboard" subtitle="Connected calls (inbound answered + outbound connected)" actions={<button className="btn" onClick={() => go('agents')}>Details</button>}>
          <HBars rows={agents.filter((a) => a.agent !== UNATTRIBUTED).slice(0, 8).map((a) => ({ label: a.agent.split(' · ')[0], value: a.inboundAnswered + a.outConnected, hint: a.agent }))} />
        </Card>
        <Card title="Calls by mobile operator" subtitle="Inbound callers and outbound destinations">
          <HBars rows={ops.slice(0, 8).map((o) => ({ label: o.operator, value: o.calls }))} />
        </Card>
      </div>
    </>
  );
}
