import { useMemo } from 'react';
import type { Ctx } from '../lib/context';
import { agentTable, kpis, UNATTRIBUTED, type AgentRow } from '../lib/analytics';
import { fmtBDT, fmtDuration, fmtInt } from '../lib/format';
import { FilterBar } from '../components/FilterBar';
import { Card, Delta } from '../components/Kpi';
import { HBars } from '../components/Charts';
import { DataTable, type Column } from '../components/DataTable';

export function Agents({ ctx }: { ctx: Ctx }) {
  const rows = useMemo(() => agentTable(ctx.filtered), [ctx.filtered]);
  const prevRows = useMemo(() => new Map((ctx.previous ? agentTable(ctx.previous) : []).map((r) => [r.agent, r])), [ctx.previous]);
  const unattributed = rows.find((r) => r.agent === UNATTRIBUTED);
  const people = rows.filter((r) => r.agent !== UNATTRIBUTED);
  const k = kpis(ctx.filtered);

  const cols: Column<AgentRow>[] = [
    { key: 'agent', label: 'Agent', value: (r) => r.agent, render: (r) => <b>{r.agent}</b> },
    { key: 'in', label: 'Inbound answered', value: (r) => r.inboundAnswered, num: true },
    { key: 'cb', label: 'Callbacks made', value: (r) => r.callbacks, num: true },
    { key: 'new', label: 'New outbound', value: (r) => r.newOut, num: true },
    { key: 'out', label: 'Outbound connected', value: (r) => r.outConnected, num: true },
    {
      key: 'total', label: 'Total connected', num: true, value: (r) => r.inboundAnswered + r.outConnected,
      render: (r) => {
        const pv = prevRows.get(r.agent);
        return <>{fmtInt(r.inboundAnswered + r.outConnected)} {pv && <Delta cur={r.inboundAnswered + r.outConnected} prev={pv.inboundAnswered + pv.outConnected} />}</>;
      },
    },
    { key: 'talk', label: 'Talk time', value: (r) => r.talkSec, render: (r) => fmtDuration(r.talkSec), num: true },
    { key: 'avg', label: 'Avg per call', value: (r) => r.avgTalkSec, render: (r) => fmtDuration(r.avgTalkSec), num: true },
    { key: 'cust', label: 'People served', value: (r) => r.uniqueCustomers, num: true },
    { key: 'cost', label: 'Cost', value: (r) => r.cost, render: (r) => fmtBDT(r.cost), num: true },
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Agent performance</h1>
          <p>Who handled the calls, how long they talked, and what it cost. Arrows show the change {ctx.compareLabel || 'vs the previous period'}.</p>
        </div>
      </div>
      <FilterBar ctx={ctx} />
      <div className="grid cols-2" style={{ marginBottom: 14 }}>
        <Card title="Connected calls per agent">
          <HBars rows={people.map((a) => ({ label: a.agent.split(' · ')[0], value: a.inboundAnswered + a.outConnected, hint: a.agent }))} />
        </Card>
        <Card title="Talk time per agent">
          <HBars rows={[...people].sort((a, b) => b.talkSec - a.talkSec).map((a) => ({ label: a.agent.split(' · ')[0], value: a.talkSec, hint: a.agent }))} fmtValue={fmtDuration} />
        </Card>
      </div>
      <Card title="Agent table" subtitle="Click a column to sort">
        <DataTable rows={people} columns={cols} initialSort={{ key: 'total', dir: -1 }} />
        {unattributed && (
          <div className="notice info">
            {fmtInt(unattributed.outbound)} outbound attempts ({Math.round((unattributed.outbound / Math.max(1, k.outbound)) * 100)}% of outbound) were logged under the line number, not an
            extension, and none of them connected. The PBX logs unanswered dials this way, so they can't be credited to one agent.
            {people.some((p) => p.agent.startsWith('Ring group')) && ' "Ring group (unidentified)" means the ring group answered but the export does not say which extension picked up.'}
          </div>
        )}
      </Card>
    </>
  );
}
