import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DoctorProfile, DoctorSettings, DoctorStore } from './types';
import { DEFAULT_SETTINGS } from './types';
import { loadDoctors, mergeLive, saveDoctors } from './store';
import { demoStore } from './demo';
import { byDoctor, cycleOf, previousCycle, cyclesIn, daysInCycle, FLAG_LABEL, fmtH, summarise, type Cycle, type DoctorSummary } from './analytics';
import { Card, Kpi } from '../components/Kpi';
import { Icon } from '../components/Icons';
import { fmtTaka, fmtInt } from '../lib/format';
import { downloadXlsx } from '../lib/export';
import { DoctorProfilePage } from './DoctorProfile';

export interface DoctorsCtx {
  store: DoctorStore;
  update: (s: DoctorStore) => void;
  cycles: Cycle[];
  cycle: Cycle | null;
  setCycleId: (id: string) => void;
  summaries: DoctorSummary[]; // current cycle
  prevSummaries: Map<string, DoctorSummary>; // previous cycle, for arrows
  go: (page: string) => void;
  live: LiveState;
  sync: () => void;
  /** set when the Doctors tab is password-protected: signs out */
  lock?: () => void;
}

export interface LiveState {
  configured: boolean | null; // null = not checked yet
  syncing: boolean;
  error: string;
}

const FULL_MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** 155.00.00 style (hours.minutes.seconds), like the payroll sheet */
const hms = (sec: number) => {
  const t = Math.round(sec);
  return `${Math.floor(t / 3600)}.${String(Math.floor((t % 3600) / 60)).padStart(2, '0')}.${String(t % 60).padStart(2, '0')}`;
};

const saveProfiles = (p: DoctorStore['profiles']) =>
  fetch('/api/doctors/profiles', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p) }).catch(() => {});

const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/* ------------------------------------------------------------------ password gate */

type Auth = { state: 'checking' } | { state: 'ok'; required: boolean } | { state: 'login'; error?: string } | { state: 'broken'; error: string };

/**
 * The Doctors tab shows hours and pay, so it can be locked with APP_PASSWORD (required on Vercel).
 * The check happens on the server: without the session cookie the API returns no doctor data.
 */
export function DoctorsRoot(props: { page: string; go: (p: string) => void }) {
  const [auth, setAuth] = useState<Auth>({ state: 'checking' });
  const check = useCallback(() => {
    fetch('/api/auth/status')
      .then(async (r) => {
        if (!r.ok || !r.headers.get('content-type')?.includes('json')) return setAuth({ state: 'ok', required: false }); // no API (static preview)
        const j = await r.json();
        if (j.error) setAuth({ state: 'broken', error: j.error });
        else setAuth(j.ok ? { state: 'ok', required: !!j.required } : { state: 'login' });
      })
      .catch(() => setAuth({ state: 'ok', required: false }));
  }, []);
  useEffect(check, [check]);
  const lock = useCallback(() => {
    fetch('/api/auth/logout', { method: 'POST' }).finally(() => setAuth({ state: 'login' }));
  }, []);
  const expired = useCallback(() => setAuth({ state: 'login', error: 'Your session ended. Sign in again.' }), []);

  if (auth.state === 'checking') return null;
  if (auth.state === 'broken') return <Locked message={auth.error} />;
  if (auth.state === 'login') return <Login error={auth.error} onDone={check} />;
  return <DoctorsApp {...props} lock={auth.required ? lock : undefined} onExpired={expired} />;
}

function Login({ error, onDone }: { error?: string; onDone: () => void }) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(error ?? '');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pw) return;
    setBusy(true);
    setMsg('');
    try {
      const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pw }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) return onDone();
      setMsg(j.error || 'Sign-in failed');
    } catch {
      setMsg('Could not reach the server');
    } finally {
      setBusy(false);
      setPw('');
    }
  };
  return (
    <div className="welcome">
      <form className="drop login-box" style={{ cursor: 'default' }} onSubmit={submit}>
        <img src="/logo.jpg" alt="" />
        <h2>Doctors · sign in</h2>
        <p>Doctor hours and honorarium are private. Enter the Doctors password to continue.</p>
        <input className="ctl" type="password" autoComplete="current-password" autoFocus placeholder="Password" value={pw} onChange={(e) => setPw(e.target.value)} aria-label="Password" />
        {msg && <p className="txt-bad" style={{ margin: '8px 0 0' }}>{msg}</p>}
        <button className="btn primary" type="submit" disabled={busy || !pw} style={{ marginTop: 12 }}>{busy ? 'Checking…' : 'Sign in'}</button>
        <p className="muted" style={{ fontSize: 12, marginTop: 12 }}>You stay signed in for 12 hours on this browser.</p>
      </form>
    </div>
  );
}

function Locked({ message }: { message: string }) {
  return (
    <div className="welcome">
      <div className="drop" style={{ cursor: 'default' }}>
        <img src="/logo.jpg" alt="" />
        <h2>Doctors tab is locked</h2>
        <p className="txt-bad">{message}</p>
        <p className="muted" style={{ fontSize: 13 }}>Add <code>APP_PASSWORD</code> to the server's environment variables, then redeploy.</p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ app */

function DoctorsApp({ page, go, lock, onExpired }: { page: string; go: (p: string) => void; lock?: () => void; onExpired: () => void }) {
  const [store, setStore] = useState<DoctorStore | null>(null);
  const [cycleId, setCycleId] = useState<string>('');
  const [live, setLive] = useState<LiveState>({ configured: null, syncing: false, error: '' });
  // Doctor details (BMDC, payment info…) live in DOCTORS/profiles.json on this computer when the local
  // server is running, so they survive clearing the browser. The browser copy is only a fallback.
  const fileProfiles = useRef<DoctorStore['profiles'] | null>(null);
  useEffect(() => {
    Promise.all([
      loadDoctors(),
      fetch('/api/doctors/profiles').then((r) => (r.ok && r.headers.get('content-type')?.includes('json') ? r.json() : null)).catch(() => null),
    ]).then(([s, file]) => {
      fileProfiles.current = file;
      if (file && !s.demo) {
        if (Object.keys(file).length) s = { ...s, profiles: file };
        else if (Object.keys(s.profiles).length) saveProfiles(s.profiles); // first run: move browser copy to the file
      }
      setStore(s);
    });
    fetch('/api/wallboard/status')
      .then((r) => (r.ok ? r.json() : { configured: false }))
      .then((j) => setLive((l) => ({ ...l, configured: !!j.configured })))
      .catch(() => setLive((l) => ({ ...l, configured: false })));
  }, []);

  const update = (s: DoctorStore) => {
    if (fileProfiles.current && !s.demo && s.profiles !== store?.profiles) {
      fileProfiles.current = s.profiles;
      saveProfiles(s.profiles);
    }
    setStore(s);
    saveDoctors(s);
  };

  /** Pull the current and previous pay cycle from the wallboard (past days are cached server-side). */
  const sync = useCallback(async () => {
    if (!store) return;
    setLive((l) => ({ ...l, syncing: true, error: '' }));
    try {
      const today = todayStr();
      const cur = cycleOf(today, store.settings.cycleEndDay);
      // current + previous cycle, plus the one before it so the previous cycle has something to compare with
      const from = previousCycle(previousCycle(cur, store.settings.cycleEndDay), store.settings.cycleEndDay).from;
      const res = await fetch(`/api/wallboard/days?from=${from}&to=${today}`);
      if (res.status === 401) return onExpired();
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
      setStore((s) => {
        let next = mergeLive(s ?? store, from, today, j.days);
        if ((s ?? store).demo && fileProfiles.current) next = { ...next, profiles: fileProfiles.current }; // leaving demo mode
        saveDoctors(next);
        return next;
      });
      setLive((l) => ({ ...l, syncing: false }));
    } catch (e) {
      setLive((l) => ({ ...l, syncing: false, error: (e as Error).message }));
    }
  }, [store, onExpired]);

  // first sync as soon as we know the connector is set up, then every 5 minutes while open
  const storeLoaded = !!store;
  useEffect(() => {
    if (!storeLoaded || !live.configured) return;
    sync();
    const t = setInterval(sync, 5 * 60_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeLoaded, live.configured]);

  const cycles = useMemo(() => (store ? cyclesIn(store.days, store.settings.cycleEndDay) : []), [store]);
  // Default: the newest cycle, unless it has only just started (< 5 days of data). Then show the one
  // that just closed, which is the one to pay.
  const defaultCycle = useMemo(() => {
    if (!store || cycles.length < 2) return cycles[0] ?? null;
    const c = cycles[0];
    const n = new Set(store.days.filter((d) => d.day >= c.from && d.day <= c.to).map((d) => d.day)).size;
    return n < 5 ? cycles[1] : c;
  }, [store, cycles]);
  const cycle = cycles.find((c) => c.id === cycleId) ?? defaultCycle;

  const { summaries, prevSummaries } = useMemo(() => {
    if (!store || !cycle) return { summaries: [], prevSummaries: new Map<string, DoctorSummary>() };
    const sum = (c: Cycle | null) =>
      [...byDoctor(daysInCycle(store.days, c)).entries()].map(([id, ds]) => summarise(id, ds, store.profiles[id], store.settings, c?.id ?? null));
    const i = cycles.indexOf(cycle);
    const prev = cycles[i + 1] ?? null;
    return {
      summaries: sum(cycle).sort((a, b) => b.payable - a.payable),
      prevSummaries: new Map(prev ? sum(prev).map((s) => [s.id, s]) : []),
    };
  }, [store, cycle, cycles]);

  if (!store) return null;
  const ctx: DoctorsCtx = { store, update, cycles, cycle, setCycleId, summaries, prevSummaries, go, live, sync, lock };

  if (!store.days.length) return <Empty ctx={ctx} />;

  if (page.startsWith('doctor/')) {
    const id = decodeURIComponent(page.slice(7));
    return <DoctorProfilePage ctx={ctx} id={id} />;
  }
  return <Overview ctx={ctx} />;
}

/* ------------------------------------------------------------------ shared bits */

export function DemoBanner({ ctx }: { ctx: DoctorsCtx }) {
  if (!ctx.store.demo) return null;
  return (
    <div className="notice warn-banner">
      <b>Demo data: simulated numbers, not real doctors.</b> It is replaced automatically on the first live sync from the wallboard.
    </div>
  );
}

export function CyclePicker({ ctx }: { ctx: DoctorsCtx }) {
  return (
    <div className="field">
      <label>Pay cycle</label>
      <select className="ctl" style={{ maxWidth: 240 }} value={ctx.cycle?.id ?? ''} onChange={(e) => ctx.setCycleId(e.target.value)}>
        {ctx.cycles.map((c) => (
          <option key={c.id} value={c.id}>{c.label}</option>
        ))}
      </select>
    </div>
  );
}

export function LiveStatus({ ctx, light }: { ctx: DoctorsCtx; light?: boolean }) {
  const { live, store } = ctx;
  if (live.configured === false) return <span className={`live-pill off ${light ? 'light' : ''}`}>● Wallboard not connected</span>;
  const t = store.lastSync ? new Date(store.lastSync).toTimeString().slice(0, 5) : null;
  return (
    <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
      <span className={`live-pill ${live.error ? 'err' : 'on'} ${light ? 'light' : ''}`} title={live.error || 'Updates every 5 minutes'}>
        ● {live.syncing ? 'Syncing…' : live.error ? 'Sync failed' : t ? `Live · updated ${t}` : 'Live'}
      </span>
      <button className="btn" onClick={ctx.sync} disabled={live.syncing}><Icon.reset /> Refresh</button>
      {ctx.lock && <button className="btn" onClick={ctx.lock} title="Sign out of the Doctors tab">Lock</button>}
    </span>
  );
}

/* ------------------------------------------------------------------ empty state */

function Empty({ ctx }: { ctx: DoctorsCtx }) {
  const { live } = ctx;
  return (
    <div className="welcome">
      <div className="drop" style={{ cursor: 'default' }}>
        <img src="/logo.jpg" alt="" />
        <h2>Doctor hours & honorarium</h2>
        {live.configured === null ? (
          <p>Checking the wallboard connection…</p>
        ) : live.configured ? (
          <p>{live.syncing ? 'Fetching doctor hours from the wallboard… the first sync loads three pay cycles and can take a minute.' : live.error ? <span className="txt-bad">Could not reach the wallboard: {live.error}</span> : 'Connected. Waiting for data…'}</p>
        ) : (
          <>
            <p>Doctor hours come <b>live from the iHelpBD wallboard</b>. To connect it, create a file named <code>.env</code> in the project folder (copy <code>.env.example</code>) with the wallboard login, then restart the app:</p>
            <pre className="code">WALLBOARD_USER=your-wallboard-username{'\n'}WALLBOARD_PASS=your-wallboard-password</pre>
            <p className="muted" style={{ fontSize: 12.5 }}>The login stays on this computer. The browser never sees it.</p>
          </>
        )}
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 16, flexWrap: 'wrap' }}>
          {live.configured && <button className="btn primary" onClick={ctx.sync} disabled={live.syncing}><Icon.reset /> {live.syncing ? 'Syncing…' : 'Sync now'}</button>}
          <button className="btn" onClick={() => ctx.update(demoStore())}>Explore with demo data</button>
        </div>
      </div>
      <div className="features">
        <div><b>Honorarium sheet</b>Countable hours × rate + campaign hours − deductions, per pay cycle (26th → 25th).</div>
        <div><b>Overload alerts</b>Over-shift days, very long days, short rest between shifts, long pauses, idle time.</div>
        <div><b>Doctor profiles</b>A page per doctor: daily hours, shift timeline, productivity and a printable statement.</div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ overview */

function Overview({ ctx }: { ctx: DoctorsCtx }) {
  const { summaries, prevSummaries, cycle, store } = ctx;
  const [showSettings, setShowSettings] = useState(false);
  const tot = (f: (s: DoctorSummary) => number, list = summaries) => list.reduce((n, s) => n + f(s), 0);
  const prev = [...prevSummaries.values()];
  const hasPrev = prev.length > 0;
  const flags = summaries.flatMap((s) => s.flags.map((f) => ({ ...f, doctor: s })));
  const high = flags.filter((f) => f.severity === 'high');
  const overloaded = summaries.filter((s) => s.overloadSec > 0);
  const maxLogin = Math.max(1, ...summaries.map((s) => s.loginSec));

  // Payroll list: everyone with hours or campaign time this cycle (drops empty logins such as admin accounts)
  const payees = summaries.filter((x) => x.workSec >= 60 || x.campaignHours);
  const till = cycle ? `till ${Number(cycle.to.slice(8))} ${FULL_MONTH[Number(cycle.to.slice(5, 7)) - 1]}` : '';
  const exportSheet = () =>
    downloadXlsx(`Honorarium_${cycle?.id ?? 'all'}${store.demo ? '_DEMO' : ''}.xlsx`, [
      {
        name: 'Honorarium',
        rows: [
          ...payees.map((x) => {
            const p = store.profiles[x.id] ?? {};
            return {
              'Doctor Name': x.name,
              'BMDC Number': p.bmdc ?? '',
              Qualifications: p.qualifications ?? '',
              Specialization: p.specialization ?? '',
              [`Working hours ${till}`]: hms(x.workSec),
              [`Break time ${till}`]: hms(x.paidBreakSec),
              [`Total working hours ${till}`]: hms(x.workSec + x.paidBreakSec),
              [`Total countable working hours ${till}`]: x.payHours,
              'Campaign/Training Hours': x.campaignHours,
              'Per Campaign/Training hour honorarium': store.settings.campaignRate,
              [`Total Campaign honorarium ${till}`]: x.campaignPay,
              'Per hour honorarium': x.rate,
              [`Total honorarium ${till}`]: x.basePay,
              'Total Deduction': x.deduction,
              [`Total Payable honorarium ${till}`]: x.payable,
              [`Total Payable ${till.replace('till ', '')}`]: x.payable,
              'In which method you want to receive the honorarium?': p.paymentMethod ?? '',
              'E-mail': p.email ?? '',
              'Your Account Details': p.accountDetails ?? '',
            };
          }),
          {
            'Doctor Name': 'TOTAL',
            [`Total countable working hours ${till}`]: tot((x) => x.payHours, payees),
            'Campaign/Training Hours': tot((x) => x.campaignHours, payees),
            [`Total Campaign honorarium ${till}`]: tot((x) => x.campaignPay, payees),
            [`Total honorarium ${till}`]: tot((x) => x.basePay, payees),
            'Total Deduction': tot((x) => x.deduction, payees),
            [`Total Payable honorarium ${till}`]: tot((x) => x.payable, payees),
            [`Total Payable ${till.replace('till ', '')}`]: tot((x) => x.payable, payees),
          },
        ],
      },
      {
        name: 'Hours check',
        rows: payees.map((x) => ({
          'Doctor Name': x.name,
          'Wallboard name': x.wallboardName,
          Days: x.days,
          'Work (exact)': fmtH(x.workSec),
          'Break (exact)': fmtH(x.pauseSec),
          'Paid break': fmtH(x.paidBreakSec),
          'Countable (exact)': fmtH(x.countableSec),
          'Rounded hours': x.payHours - x.adjustHours,
          'Manual ± hours': x.adjustHours,
          'Paid hours': x.payHours,
          'Hours over shift': fmtH(x.overloadSec),
        })),
      },
      { name: 'Alerts', rows: flags.map((f) => ({ Doctor: f.doctor.name, Date: f.day, Alert: FLAG_LABEL[f.kind], Detail: f.text, Severity: f.severity })) },
    ]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Doctors</h1>
          <p>Working hours, shift overload and honorarium for {cycle?.label ?? 'all data'}</p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <CyclePicker ctx={ctx} />
          <button className="btn" onClick={() => setShowSettings((v) => !v)}>Pay & alert rules</button>
          <button className="btn" onClick={exportSheet}><Icon.download /> Honorarium sheet</button>
          <LiveStatus ctx={ctx} />
        </div>
      </div>
      <DemoBanner ctx={ctx} />
      {showSettings && <SettingsCard ctx={ctx} />}

      <div className="grid kpis kpis-5" style={{ margin: '14px 0' }}>
        <Kpi label="Doctors on duty" value={fmtInt(summaries.length)} sub={`${fmtInt(tot((s) => s.days))} doctor-days`} />
        <Kpi label="Countable hours" value={fmtInt(tot((s) => s.countableSec) / 3600)} cur={tot((s) => s.countableSec)} prev={hasPrev ? tot((s) => s.countableSec, prev) : undefined} compareLabel="vs last cycle" accent="var(--s2)" />
        <Kpi label="Total honorarium" value={fmtTaka(tot((s) => s.payable))} cur={tot((s) => s.payable)} prev={hasPrev ? tot((s) => s.payable, prev) : undefined} higherIsBetter={false} compareLabel="vs last cycle" accent="var(--brand-yellow)" />
        <Kpi label="Hours over shift" value={fmtInt(tot((s) => s.overloadSec) / 3600)} unique={overloaded.length} uniqueLabel="doctors" cur={tot((s) => s.overloadSec)} prev={hasPrev ? tot((s) => s.overloadSec, prev) : undefined} higherIsBetter={false} accent="var(--brand-red)" />
        <Kpi label="High-priority alerts" value={fmtInt(high.length)} sub={`${fmtInt(flags.length)} alerts in total`} accent="var(--brand-orange)" />
      </div>

      <div className="grid cols-3-1" style={{ marginBottom: 14 }}>
        <Card title="Hours per doctor" subtitle="Work + break this cycle · the line marks scheduled hours (shift × days)">
          <div className="legend" style={{ marginBottom: 10 }}>
            <span><i style={{ background: 'var(--s1)' }} />Work</span>
            <span><i style={{ background: 'var(--s5)' }} />Break</span>
            <span><i style={{ background: 'var(--text)', width: 2 }} />Scheduled</span>
          </div>
          <div className="bars-h">
            {[...summaries].sort((a, b) => b.loginSec - a.loginSec).map((s) => {
              const sched = s.shiftHours * 3600 * s.days;
              const scale = Math.max(maxLogin, ...summaries.map((x) => x.shiftHours * 3600 * x.days));
              return (
                <div className="bar-row doc-row" key={s.id} onClick={() => ctx.go(`doctor/${encodeURIComponent(s.id)}`)} title="Open doctor page">
                  <span className="link-like">{s.name.replace(/^Dr\.?\s*/, '')}</span>
                  <div className="track stacked">
                    <div className="fill" style={{ width: `${(s.workSec / scale) * 100}%` }} />
                    <div className="fill" style={{ width: `${(s.pauseSec / scale) * 100}%`, background: 'var(--s5)' }} />
                    <i className="target" style={{ left: `${(sched / scale) * 100}%` }} />
                  </div>
                  <span className="v">{fmtInt(s.loginSec / 3600)}h</span>
                </div>
              );
            })}
          </div>
        </Card>
        <Card title="Needs attention" subtitle="Doctors with the most alerts this cycle">
          {flags.length ? (
            <div className="alerts">
              {summaries
                .filter((d) => d.flags.length)
                .sort((a, b) => b.flags.filter((f) => f.severity === 'high').length - a.flags.filter((f) => f.severity === 'high').length || b.flags.length - a.flags.length)
                .slice(0, 6)
                .map((d) => {
                  const counts = new Map<string, number>();
                  for (const f of d.flags) counts.set(FLAG_LABEL[f.kind], (counts.get(FLAG_LABEL[f.kind]) ?? 0) + 1);
                  const worst = [...d.flags].sort((a, b) => (a.severity === b.severity ? b.day.localeCompare(a.day) : a.severity === 'high' ? -1 : 1))[0];
                  const hasHigh = d.flags.some((f) => f.severity === 'high');
                  return (
                    <button key={d.id} className="alert-row" onClick={() => ctx.go(`doctor/${encodeURIComponent(d.id)}`)}>
                      <span className={`pill ${hasHigh ? 'no' : 'wait'}`}>{hasHigh ? '▲' : '●'} {d.flags.length}</span>
                      <span>
                        <b>{d.name.replace(/^Dr\.?\s*/, '')}</b>
                        <br />
                        <small>{[...counts.entries()].map(([k, n]) => `${n} × ${k.toLowerCase()}`).join(' · ')}</small>
                        <br />
                        <small className="muted">Latest serious: {worst.day.slice(5)}, {worst.text}</small>
                      </span>
                    </button>
                  );
                })}
            </div>
          ) : (
            <div className="empty">No alerts this cycle 🎉</div>
          )}
        </Card>
      </div>

      <Card title={`Honorarium sheet · ${cycle?.label ?? ''}`} subtitle="Same columns as the payroll sheet. Click a doctor to set campaign hours, deductions, ± corrections, rate and payment details. The Excel file also has e-mail and account details.">
        <div className="table-wrap">
          <table className="pay">
            <thead>
              <tr>
                <th>Doctor</th><th>Specialization</th>
                <th className="num">Working hours</th><th className="num">Break</th><th className="num">Total</th><th className="num">Countable</th>
                <th className="num">Campaign h</th><th className="num">Campaign ৳</th><th className="num">Per hour</th><th className="num">Honorarium</th>
                <th className="num">Deduction</th><th className="num">Total payable</th><th>Method</th><th>Alerts</th>
              </tr>
            </thead>
            <tbody>
              {payees.map((x) => {
                const p = store.profiles[x.id] ?? {};
                const missing = !p.bmdc || !p.accountDetails;
                return (
                  <tr key={x.id} className="clickable" onClick={() => ctx.go(`doctor/${encodeURIComponent(x.id)}`)}>
                    <td>
                      <b className="link-like">{x.name}</b>
                      <br />
                      <small className="muted">{[p.bmdc, p.qualifications].filter(Boolean).join(' · ') || <span className="txt-warn">Details missing</span>}</small>
                    </td>
                    <td>{p.specialization ?? '–'}</td>
                    <td className="num">{hms(x.workSec)}</td>
                    <td className="num">{hms(x.paidBreakSec)}</td>
                    <td className="num">{hms(x.workSec + x.paidBreakSec)}</td>
                    <td className="num" title={x.adjustHours ? `${x.payHours - x.adjustHours} h rounded ${x.adjustHours > 0 ? '+' : '−'} ${Math.abs(x.adjustHours)} h correction` : undefined}>
                      <b>{x.payHours}</b>{x.adjustHours ? <small className="muted"> ({x.adjustHours > 0 ? '+' : ''}{x.adjustHours})</small> : null}
                    </td>
                    <td className="num">{x.campaignHours || '–'}</td>
                    <td className="num">{x.campaignPay ? fmtTaka(x.campaignPay) : '–'}</td>
                    <td className="num">৳{x.rate}</td>
                    <td className="num">{fmtTaka(x.basePay)}</td>
                    <td className="num">{x.deduction ? fmtTaka(x.deduction) : '–'}</td>
                    <td className="num"><b>{fmtTaka(x.payable)}</b></td>
                    <td>{p.paymentMethod ?? (missing ? <span className="txt-warn">–</span> : '–')}</td>
                    <td>{x.flags.length ? <span className={`pill ${x.flags.some((f) => f.severity === 'high') ? 'no' : 'wait'}`}>{x.flags.length}</span> : <span className="pill ok">✓</span>}</td>
                  </tr>
                );
              })}
              <tr className="total-row">
                <td><b>Total</b></td><td />
                <td className="num">{hms(tot((x) => x.workSec, payees))}</td><td className="num">{hms(tot((x) => x.paidBreakSec, payees))}</td>
                <td className="num">{hms(tot((x) => x.workSec + x.paidBreakSec, payees))}</td><td className="num"><b>{fmtInt(tot((x) => x.payHours, payees))}</b></td>
                <td className="num">{tot((x) => x.campaignHours, payees) || '–'}</td><td className="num">{fmtTaka(tot((x) => x.campaignPay, payees))}</td><td />
                <td className="num">{fmtTaka(tot((x) => x.basePay, payees))}</td><td className="num">{fmtTaka(tot((x) => x.deduction, payees))}</td>
                <td className="num"><b>{fmtTaka(tot((x) => x.payable, payees))}</b></td><td /><td />
              </tr>
            </tbody>
          </table>
        </div>
        {summaries.some((s) => s.multiDayRows) && (
          <div className="notice info">Some rows cover several days at once. Hours and pay are correct, but daily alerts need one row per day.</div>
        )}
      </Card>
    </>
  );
}

/* ------------------------------------------------------------------ settings */

function SettingsCard({ ctx }: { ctx: DoctorsCtx }) {
  const s = ctx.store.settings;
  const set = (patch: Partial<DoctorSettings>) => ctx.update({ ...ctx.store, settings: { ...s, ...patch } });
  const num = (k: keyof DoctorSettings, label: string, hint: string, step = 1) => (
    <label className="setting">
      <span>{label}<small>{hint}</small></span>
      <input className="ctl" type="number" step={step} value={s[k] as number} onChange={(e) => set({ [k]: Number(e.target.value) } as Partial<DoctorSettings>)} />
    </label>
  );
  return (
    <Card title="Pay & alert rules" subtitle="Defaults for everyone. Rate and shift length can be overridden per doctor on their page." actions={<button className="btn ghost" onClick={() => ctx.update({ ...ctx.store, settings: DEFAULT_SETTINGS })}><Icon.reset /> Defaults</button>}>
      <div className="settings-grid">
        {num('defaultRate', 'Rate per hour (৳)', 'per countable hour')}
        {num('campaignRate', 'Campaign/training rate (৳)', 'per campaign hour')}
        {num('shiftHours', 'Scheduled shift (hours)', 'per day', 0.5)}
        {num('cycleEndDay', 'Pay cycle ends on day', 'e.g. 25 → 26th to 25th')}
        <label className="setting">
          <span>Break time<small>is pause time paid?</small></span>
          <select className="ctl" value={s.breakPaid ? 'yes' : 'no'} onChange={(e) => set({ breakPaid: e.target.value === 'yes' })}>
            <option value="yes">Paid</option>
            <option value="no">Not paid</option>
          </select>
        </label>
        {num('maxPaidBreakPct', 'Paid break cap (%)', 'of login time; 100 = no cap')}
        <label className="setting">
          <span>Hours over shift<small>how they are paid</small></span>
          <select className="ctl" value={s.overloadPolicy} onChange={(e) => set({ overloadPolicy: e.target.value as DoctorSettings['overloadPolicy'] })}>
            <option value="pay">Paid normally (flagged)</option>
            <option value="cap">Not paid (capped at shift)</option>
          </select>
        </label>
        <label className="setting">
          <span>Countable hours<small>how they are rounded for pay</small></span>
          <select className="ctl" value={s.roundCountable} onChange={(e) => set({ roundCountable: e.target.value as DoctorSettings['roundCountable'] })}>
            <option value="hour">Whole hours (payroll sheet)</option>
            <option value="minute">To the minute</option>
          </select>
        </label>
        <div className="setting">
          <span>Doctor details<small>BMDC, rates, payment and bank details: move them between computers</small></span>
          <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button className="btn" onClick={() => exportProfiles(ctx.store.profiles)}>Export</button>
            <label className="btn" style={{ cursor: 'pointer' }}>
              Import
              <input type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importProfiles(f, ctx); e.target.value = ''; }} />
            </label>
          </span>
        </div>
        {num('longDayHours', 'Long day alert (hours)', 'logged in longer than', 0.5)}
        {num('minRestHours', 'Minimum rest (hours)', 'between two shifts', 0.5)}
        {num('highPausePct', 'High pause alert (%)', 'of login time')}
        {num('idleHours', 'No-calls alert (hours)', 'available with no calls', 0.5)}
      </div>
    </Card>
  );
}

/** Doctor details as a JSON file (contains bank details: keep it private, never commit it). */
function exportProfiles(p: DoctorStore['profiles']) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: 'doctor-details.json' });
  a.click();
  URL.revokeObjectURL(url);
}

async function importProfiles(file: File, ctx: DoctorsCtx) {
  try {
    const p = JSON.parse(await file.text());
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('not a doctor details file');
    const n = Object.keys(p).length;
    if (!window.confirm(`Import details for ${n} doctor${n === 1 ? '' : 's'}? Details already here for the same doctors are replaced.`)) return;
    ctx.update({ ...ctx.store, profiles: { ...ctx.store.profiles, ...p } });
  } catch (e) {
    window.alert(`Could not import: ${(e as Error).message}`);
  }
}

export type { DoctorProfile };
