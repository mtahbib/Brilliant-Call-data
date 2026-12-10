import { useMemo, useState } from 'react';
import type { Ctx } from '../lib/context';
import type { Call } from '../lib/types';
import { fmtBDT, fmtClock, fmtDateTime } from '../lib/format';
import { FilterBar } from '../components/FilterBar';
import { Card } from '../components/Kpi';
import { DataTable, type Column } from '../components/DataTable';
import { downloadXlsx } from '../lib/export';
import { callLogRows } from './Reports';
import { Icon } from '../components/Icons';

export function CallLog({ ctx }: { ctx: Ctx }) {
  const [q, setQ] = useState('');
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return ctx.filtered;
    const digits = s.replace(/\D/g, '');
    return ctx.filtered.filter(
      (c) => c.agent.toLowerCase().includes(s) || (digits.length >= 3 && c.customer.replace(/\D/g, '').includes(digits)) || c.operator.toLowerCase().includes(s),
    );
  }, [ctx.filtered, q]);

  const cols: Column<Call>[] = [
    { key: 'start', label: 'Time', value: (r) => r.start, render: (r) => fmtDateTime(r.start) },
    { key: 'dir', label: 'Type', value: (r) => r.outType ?? r.direction, render: (r) => <span className={`pill ${r.direction === 'inbound' ? 'in' : 'out'}`}>{r.direction === 'inbound' ? '↙ Inbound' : r.outType === 'callback' ? '↺ Callback' : '↗ New outbound'}</span> },
    { key: 'cust', label: 'Customer', value: (r) => r.customer },
    { key: 'agent', label: 'Agent', value: (r) => r.agent || '–' },
    {
      key: 'st', label: 'Outcome', value: (r) => (r.connected ? 1 : 0),
      render: (r) =>
        r.connected ? <span className="pill ok">✓ {r.direction === 'inbound' ? 'Answered' : 'Connected'}</span>
        : r.callback?.state === 'pending' ? <span className="pill no">✕ Missed · no callback</span>
        : r.callback ? <span className="pill wait">↺ Missed · followed up</span>
        : <span className="pill no">✕ Not connected</span>,
    },
    { key: 'talk', label: 'Talk', value: (r) => r.talkSec, render: (r) => fmtClock(r.connected ? r.talkSec : 0), num: true },
    { key: 'op', label: 'Operator', value: (r) => r.operator },
    { key: 'line', label: 'Line', value: (r) => r.line },
    { key: 'cost', label: 'Cost', value: (r) => r.amount, render: (r) => (r.amount ? fmtBDT(r.amount) : '–'), num: true },
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Call log</h1>
          <p>Every call, rebuilt from the raw PBX legs: one row per real conversation attempt.</p>
        </div>
      </div>
      <FilterBar ctx={ctx} />
      <Card
        title={`${rows.length.toLocaleString()} calls`}
        actions={
          <div style={{ display: 'flex', gap: 8 }}>
            <input className="ctl" style={{ width: 240 }} placeholder="Search number, agent, operator…" value={q} onChange={(e) => setQ(e.target.value)} />
            <button className="btn" onClick={() => downloadXlsx('call-log.xlsx', [{ name: 'Call log', rows: callLogRows(rows) }])}><Icon.download /> Excel</button>
          </div>
        }
      >
        <DataTable rows={rows} columns={cols} initialSort={{ key: 'start', dir: -1 }} />
      </Card>
    </>
  );
}
