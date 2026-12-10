import { useMemo } from 'react';
import type { Ctx } from '../lib/context';
import { kpis, pendingCallbacks } from '../lib/analytics';
import type { Call } from '../lib/types';
import { fmtDateTime, fmtDuration, fmtInt, fmtPct } from '../lib/format';
import { FilterBar } from '../components/FilterBar';
import { Card, Kpi } from '../components/Kpi';
import { DataTable, type Column } from '../components/DataTable';
import { downloadXlsx } from '../lib/export';
import { Icon } from '../components/Icons';

export function Callbacks({ ctx }: { ctx: Ctx }) {
  const missed = useMemo(() => ctx.filtered.filter((c) => c.direction === 'inbound' && !c.connected), [ctx.filtered]);
  const pending = useMemo(() => pendingCallbacks(ctx.filtered), [ctx.filtered]);
  const k = useMemo(() => kpis(ctx.filtered), [ctx.filtered]);
  const calledBack = missed.filter((c) => c.callback?.state === 'called-back');
  const returned = missed.filter((c) => c.callback?.state === 'returned');
  const delays = calledBack.map((c) => c.callback!.delayMin!).sort((a, b) => a - b);
  const median = delays.length ? delays[Math.floor(delays.length / 2)] : 0;
  const followed = calledBack.length + returned.length;

  const cols: Column<Call & { attempts: number }>[] = [
    { key: 'num', label: 'Caller', value: (r) => r.customer, render: (r) => <b>{r.customer}</b> },
    { key: 'when', label: 'Last missed call', value: (r) => r.start, render: (r) => fmtDateTime(r.start) },
    { key: 'att', label: 'Missed attempts', value: (r) => r.attempts, num: true },
    { key: 'ivr', label: 'Time in IVR', value: (r) => r.durationSec, render: (r) => fmtDuration(r.durationSec), num: true },
    { key: 'op', label: 'Operator', value: (r) => r.operator },
    { key: 'line', label: 'Line', value: (r) => r.line },
  ];

  const exportList = () =>
    downloadXlsx(`callbacks-pending-${new Date().toISOString().slice(0, 10)}.xlsx`, [
      {
        name: 'Pending callbacks',
        rows: pending.map((r) => ({
          Caller: r.customer,
          'Last missed call': fmtDateTime(r.start),
          'Missed attempts': r.attempts,
          'Time in IVR (sec)': r.durationSec,
          Operator: r.operator,
          Line: r.line,
        })),
      },
    ]);

  const fmtDelay = (m: number) => (m < 60 ? `${m} min` : m < 1440 ? `${(m / 60).toFixed(1)} h` : `${(m / 1440).toFixed(1)} days`);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Missed calls & callbacks</h1>
          <p>Inbound calls no agent answered, and whether someone followed up afterwards.</p>
        </div>
      </div>
      <FilterBar ctx={ctx} />
      <div className="grid kpis kpis-5" style={{ marginBottom: 14 }}>
        <Kpi label="Total missed calls" value={fmtInt(missed.length)} accent="var(--brand-red)" sub="every unanswered inbound call" />
        <Kpi label="Unique missed callers" value={fmtInt(k.uniqueMissedCallers)} accent="var(--brand-red)" sub={missed.length ? `${(missed.length / Math.max(1, k.uniqueMissedCallers)).toFixed(1)} missed calls per caller` : undefined} />
        <Kpi label="Unique callers to call back" value={fmtInt(pending.length)} accent="var(--brand-orange)" sub="no callback and no later answered call" />
        <Kpi label="Followed up" value={fmtPct(missed.length ? followed / missed.length : 0)} sub={`${fmtInt(calledBack.length)} called back · ${fmtInt(returned.length)} called again`} />
        <Kpi label="Median callback time" value={delays.length ? fmtDelay(median) : '–'} accent="var(--brand-yellow)" />
      </div>
      <Card
        title={`Callback to-do list: ${fmtInt(pending.length)} unique callers`}
        subtitle="One row per caller. They will drop off this list when we call them or they get through."
        actions={<button className="btn primary" onClick={exportList}><Icon.download /> Export list</button>}
      >
        <DataTable rows={pending} columns={cols} initialSort={{ key: 'when', dir: -1 }} empty="Everyone has been followed up 🎉" />
      </Card>
    </>
  );
}
