import { useEffect, useMemo, useState } from 'react';
import type { Ctx } from '../lib/context';
import type { Call } from '../lib/types';
import { fmtClock, fmtDateTime } from '../lib/format';
import { FilterBar } from '../components/FilterBar';
import { Card } from '../components/Kpi';
import { DataTable, type Column } from '../components/DataTable';
import { Icon } from '../components/Icons';

/**
 * Call recordings from the Brilliant API, streamed through our server (/api/cdr/recording), so the
 * API keys never reach the browser. Only calls loaded live from the API have the record ids needed.
 */
export function Recordings({ ctx }: { ctx: Ctx }) {
  const [q, setQ] = useState('');
  const withIds = useMemo(() => ctx.filtered.filter((c) => c.connected && c.recXdrs?.length), [ctx.filtered]);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return withIds;
    const digits = s.replace(/\D/g, '');
    return withIds.filter((c) => c.agent.toLowerCase().includes(s) || (digits.length >= 3 && c.customer.replace(/\D/g, '').includes(digits)));
  }, [withIds, q]);
  const liveAny = useMemo(() => ctx.calls.some((c) => c.recXdrs?.length), [ctx.calls]);

  const cols: Column<Call>[] = [
    { key: 'start', label: 'Time', value: (r) => r.start, render: (r) => fmtDateTime(r.start) },
    { key: 'dir', label: 'Type', value: (r) => r.outType ?? r.direction, render: (r) => <span className={`pill ${r.direction === 'inbound' ? 'in' : 'out'}`}>{r.direction === 'inbound' ? '↙ Inbound' : r.outType === 'callback' ? '↺ Callback' : '↗ Outbound'}</span> },
    { key: 'cust', label: 'Customer', value: (r) => r.customer },
    { key: 'agent', label: 'Agent', value: (r) => r.agent || '–' },
    { key: 'talk', label: 'Talk', value: (r) => r.talkSec, render: (r) => fmtClock(r.talkSec), num: true },
    { key: 'rec', label: 'Recording', value: () => 0, render: (r) => <Player key={r.id} call={r} /> },
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Recordings</h1>
          <p>Answered and connected calls from the live Brilliant feed. Press play to fetch the recording.</p>
        </div>
      </div>
      <FilterBar ctx={ctx} />
      {!liveAny ? (
        <Card title="No live calls loaded">
          <p className="muted">Recordings come from the Brilliant API. Calls from uploaded files have no recording link. Once live call records load, answered calls show up here.</p>
        </Card>
      ) : (
        <Card
          title={`${rows.length.toLocaleString()} answered calls`}
          actions={<input className="ctl" style={{ width: 240 }} placeholder="Search number or agent…" value={q} onChange={(e) => setQ(e.target.value)} />}
        >
          <p className="muted" style={{ marginTop: 0 }}>
            If every call says “Not available”, call recording is not switched on (or not shared with this API key) at Brilliant.
          </p>
          <DataTable rows={rows} columns={cols} initialSort={{ key: 'start', dir: -1 }} />
        </Card>
      )}
    </>
  );
}

type PState = { s: 'idle' } | { s: 'loading' } | { s: 'ready'; url: string } | { s: 'none'; msg: string };

function Player({ call }: { call: Call }) {
  const [st, setSt] = useState<PState>({ s: 'idle' });
  useEffect(() => () => { if (st.s === 'ready') URL.revokeObjectURL(st.url); }, [st]);

  const load = async () => {
    setSt({ s: 'loading' });
    try {
      const r = await fetch(`/api/cdr/recording?xdr=${call.recXdrs!.join(',')}`);
      if (r.status === 401) return setSt({ s: 'none', msg: 'Sign in again' });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        return setSt({ s: 'none', msg: r.status === 404 ? 'Not available' : j.error || `Error ${r.status}` });
      }
      setSt({ s: 'ready', url: URL.createObjectURL(await r.blob()) });
    } catch {
      setSt({ s: 'none', msg: 'Network error' });
    }
  };

  if (st.s === 'ready') {
    const name = `call-${new Date(call.start).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.mp3`;
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <audio src={st.url} controls autoPlay style={{ height: 32, maxWidth: 260 }} />
        <a className="btn" href={st.url} download={name} title="Download"><Icon.download /></a>
      </div>
    );
  }
  if (st.s === 'none') return <span className="muted" title={st.msg}>{st.msg}</span>;
  return (
    <button className="btn" onClick={load} disabled={st.s === 'loading'}>
      <Icon.play /> {st.s === 'loading' ? 'Loading…' : 'Play'}
    </button>
  );
}
