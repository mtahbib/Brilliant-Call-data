import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dataset, Filters } from './lib/types';
import type { Ctx } from './lib/context';
import { loadDataset } from './lib/store';
import { applyFilters, buildCalls, pendingCallbacks } from './lib/analytics';
import { comparisonLabel, presetRange, previousRange } from './lib/periods';
import { Icon } from './components/Icons';
import { Upload } from './components/Upload';
import { Dashboard } from './pages/Dashboard';
import { Trends } from './pages/Trends';
import { Agents } from './pages/Agents';
import { Callbacks } from './pages/Callbacks';
import { CallLog } from './pages/CallLog';
import { Recordings } from './pages/Recordings';
import { Reports } from './pages/Reports';
import { DataPage } from './pages/DataPage';
import { DoctorsRoot } from './doctors/DoctorsRoot';
import { Locked, Login, useAuth } from './components/Auth';
import { cdrStatus, DEFAULT_HISTORY_MONTHS, SessionExpired, syncLive, type SyncProgress } from './lib/live';

export interface LiveState {
  configured: boolean | null; // null = not known yet
  syncing: boolean;
  progress: SyncProgress | null;
  error: string;
}

export const DEFAULT_FILTERS: Filters = {
  from: null,
  to: null,
  preset: 'this-month',
  direction: 'all',
  agent: '',
  operator: '',
  line: '',
  status: 'all',
};

const PAGES = [
  { id: 'dashboard', label: 'Dashboard', icon: Icon.dashboard },
  { id: 'trends', label: 'Monthly trends', icon: Icon.trend },
  { id: 'agents', label: 'Agents', icon: Icon.agents },
  { id: 'callbacks', label: 'Missed & callbacks', icon: Icon.callback },
  { id: 'log', label: 'Call log', icon: Icon.log },
  { id: 'recordings', label: 'Recordings', icon: Icon.recording },
  { id: 'reports', label: 'Reports', icon: Icon.report },
  { id: 'doctors', label: 'Doctors', icon: Icon.doctor },
  { id: 'data', label: 'Data files', icon: Icon.data },
] as const;

export default function App() {
  const [dataset, setDataset] = useState<Dataset | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(() => location.hash.slice(1) || 'dashboard');
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const { auth, check, lock, expired } = useAuth();
  const [live, setLive] = useState<LiveState>({ configured: null, syncing: false, progress: null, error: '' });
  const datasetRef = useRef<Dataset | null>(null);
  datasetRef.current = dataset;
  const syncingRef = useRef(false);

  /** Pull new call records from the Brilliant API (via our server). Safe to call repeatedly. */
  const sync = useCallback(async (months?: number) => {
    if (syncingRef.current) return;
    syncingRef.current = true;
    setLive((l) => ({ ...l, syncing: true, error: '', progress: null }));
    try {
      const m = months ?? datasetRef.current?.live?.historyMonths ?? DEFAULT_HISTORY_MONTHS;
      const base = datasetRef.current?.live && months && months !== datasetRef.current.live.historyMonths
        ? { ...datasetRef.current, live: { ...datasetRef.current.live, historyMonths: months } }
        : datasetRef.current;
      await syncLive(base, m, (d, progress) => {
        setDataset(d);
        setLive((l) => ({ ...l, progress }));
      });
      setLive((l) => ({ ...l, syncing: false, progress: null }));
    } catch (e) {
      if (e instanceof SessionExpired) expired();
      setLive((l) => ({ ...l, syncing: false, progress: null, error: (e as Error).message }));
    } finally {
      syncingRef.current = false;
    }
  }, [expired]);

  useEffect(() => {
    loadDataset().then((d) => {
      setDataset(d);
      setLoading(false);
    });
    const onHash = () => setPage(location.hash.slice(1) || 'dashboard');
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const go = (p: string) => {
    location.hash = p;
    setPage(p);
    window.scrollTo(0, 0);
  };

  // once signed in: is the call-record API set up? Then sync now and every 5 minutes.
  const authOk = auth.state === 'ok';
  useEffect(() => {
    if (!authOk || loading) return;
    let t: ReturnType<typeof setInterval> | undefined;
    cdrStatus().then((st) => {
      if (st === 'locked') return expired();
      const configured = !!st && st.configured;
      setLive((l) => ({ ...l, configured }));
      if (!configured) return;
      sync();
      t = setInterval(() => sync(), 5 * 60_000);
    });
    return () => clearInterval(t);
  }, [authOk, loading, sync, expired]);

  const calls = useMemo(() => (dataset ? buildCalls(dataset.rows) : []), [dataset]);

  const ctx: Ctx | null = useMemo(() => {
    if (!dataset || !calls.length) return null;
    const dataStart = calls.reduce((m, c) => Math.min(m, c.start), Infinity);
    const dataEnd = calls.reduce((m, c) => Math.max(m, c.start), 0);
    const range =
      (filters.preset === 'custom' || filters.preset === 'week') && filters.from !== null && filters.to !== null
        ? { from: filters.from, to: filters.to }
        : presetRange(filters.preset, dataStart, dataEnd);
    const scoped = applyFilters(calls, filters, { ignoreDate: true });
    const inRange = (from: number, to: number) => scoped.filter((c) => c.start >= from && c.start < to);
    const prevRange = filters.preset === 'all' ? null : previousRange(filters.preset, range);
    const previous = prevRange && prevRange.to > dataStart ? inRange(prevRange.from, prevRange.to) : null;
    const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort();
    return {
      dataset,
      calls,
      scoped,
      filtered: inRange(range.from, range.to),
      previous,
      range,
      prevRange,
      filters,
      setFilters,
      dataStart,
      dataEnd,
      compareLabel: comparisonLabel(filters.preset),
      options: {
        agents: uniq(calls.map((c) => c.agent)),
        operators: uniq(calls.map((c) => c.operator)),
        lines: uniq(calls.map((c) => c.line)),
      },
      onDataset: setDataset,
      go,
    };
  }, [dataset, calls, filters]);

  const pending = useMemo(() => pendingCallbacks(calls).length, [calls]);

  if (loading || auth.state === 'checking') return null;
  if (auth.state === 'broken') return <Locked message={auth.error} />;
  if (auth.state === 'login') return <Login error={auth.error} onDone={check} />;
  const authLock = auth.required ? lock : undefined;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <img src="/logo.jpg" alt="Neeramoy" />
          <div className="brand-name">
            Brilliant Call Analyser
            <span>by Neeramoy</span>
          </div>
        </div>
        {PAGES.filter((p) => p.id !== 'recordings' || live.configured).map((p) => (
          <button key={p.id} className={`nav-btn ${page === p.id || (p.id === 'doctors' && page.startsWith('doctor/')) ? 'active' : ''}`} onClick={() => go(p.id)} disabled={!ctx && p.id !== 'data' && p.id !== 'doctors'}>
            <p.icon />
            {p.label}
            {p.id === 'callbacks' && pending > 0 && <span className="nav-badge">{pending}</span>}
          </button>
        ))}
        <div className="sidebar-foot">
          <div className="pixels"><i /><i /><i /><i /><i /></div>
          {dataset && (
            <>
              {dataset.rows.length.toLocaleString()} records · {calls.length.toLocaleString()} calls
              <br />
            </>
          )}
          {live.configured ? (
            <span className={live.error ? 'txt-bad' : undefined} title={live.error || 'Refreshes every 5 minutes'}>
              {live.syncing
                ? `Loading call records${live.progress ? ` (${live.progress.done}/${live.progress.total})` : ''}…`
                : live.error
                  ? 'Live sync failed: see Data'
                  : dataset?.live
                    ? `Live from Brilliant · ${new Date(dataset.live.lastSync).toTimeString().slice(0, 5)}`
                    : 'Live from Brilliant'}
            </span>
          ) : (
            'Your data stays in this browser.'
          )}
          {authLock && (
            <>
              <br />
              <button className="link-btn" onClick={authLock}>Lock</button>
            </>
          )}
        </div>
      </aside>

      <main className="main">
        {page === 'doctors' || page.startsWith('doctor/') ? (
          <DoctorsRoot page={page} go={go} lock={authLock} onExpired={expired} />
        ) : !ctx ? (
          page === 'data' && dataset ? (
            <DataPage dataset={dataset} onDataset={setDataset} live={live} sync={sync} />
          ) : (
            <Welcome dataset={dataset} onDataset={setDataset} live={live} sync={sync} />
          )
        ) : page === 'trends' ? (
          <Trends ctx={ctx} />
        ) : page === 'agents' ? (
          <Agents ctx={ctx} />
        ) : page === 'callbacks' ? (
          <Callbacks ctx={ctx} />
        ) : page === 'log' ? (
          <CallLog ctx={ctx} />
        ) : page === 'recordings' ? (
          <Recordings ctx={ctx} />
        ) : page === 'reports' ? (
          <Reports ctx={ctx} />
        ) : page === 'data' ? (
          <DataPage dataset={dataset!} onDataset={setDataset} live={live} sync={sync} />
        ) : (
          <Dashboard ctx={ctx} />
        )}
      </main>
    </div>
  );
}

function Welcome({ dataset, onDataset, live, sync }: { dataset: Dataset | null; onDataset: (d: Dataset) => void; live: LiveState; sync: () => void }) {
  if (live.configured) {
    return (
      <div className="welcome">
        <div className="drop" style={{ cursor: 'default' }}>
          <img src="/logo.jpg" alt="" />
          <h2>{live.error ? 'Could not load call records' : 'Loading call records from Brilliant…'}</h2>
          {live.error ? (
            <>
              <p className="txt-bad">{live.error}</p>
              <button className="btn primary" onClick={() => sync()}>Try again</button>
            </>
          ) : (
            <p>
              The first load brings in this month and the {DEFAULT_HISTORY_MONTHS - 1} months before it, one week at a time
              {live.progress ? ` (${live.progress.done} of ${live.progress.total} done)` : ''}. After that, only new calls are fetched.
            </p>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="welcome">
      <Upload dataset={dataset} onDataset={onDataset} />
      <div className="features">
        <div><b>Instant dashboard</b>Inbound, outbound, answer rate, talk time and cost, filtered any way you like.</div>
        <div><b>This month vs last month</b>Every KPI shows whether it went up or down, with monthly trend charts.</div>
        <div><b>Reports on demand</b>Choose the sections and download Excel or print a PDF in one click.</div>
      </div>
    </div>
  );
}
