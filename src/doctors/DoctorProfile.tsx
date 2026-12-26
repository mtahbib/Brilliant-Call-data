import { useMemo } from 'react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine } from 'recharts';
import type { DoctorsCtx } from './DoctorsRoot';
import { CyclePicker, DemoBanner, LiveStatus } from './DoctorsRoot';
import { byDoctor, daysInCycle, FLAG_LABEL, fmtH, type DoctorSummary } from './analytics';
import type { CycleExtras, DoctorDay, DoctorProfile } from './types';
import { Card, Kpi } from '../components/Kpi';
import { Legend } from '../components/Charts';
import { Icon } from '../components/Icons';
import { fmtTaka, fmtDay, fmtInt, fmtPct } from '../lib/format';
import { downloadXlsx } from '../lib/export';

const clock = (t: number | null) => (t ? new Date(t).toTimeString().slice(0, 5) : '–');

export function DoctorProfilePage({ ctx, id }: { ctx: DoctorsCtx; id: string }) {
  const { store, cycle } = ctx;
  const s = ctx.summaries.find((x) => x.id === id);
  const prev = ctx.prevSummaries.get(id);
  const profile = store.profiles[id] ?? {};
  const days = useMemo(
    () => (byDoctor(daysInCycle(store.days, cycle)).get(id) ?? []).sort((a, b) => a.day.localeCompare(b.day)),
    [store.days, cycle, id],
  );
  // team average for context (doctors with at least one day this cycle)
  const team = ctx.summaries;
  const avg = (f: (x: DoctorSummary) => number) => (team.length ? team.reduce((n, x) => n + f(x), 0) / team.length : 0);

  const setProfile = (patch: Partial<DoctorProfile>) =>
    ctx.update({ ...store, profiles: { ...store.profiles, [id]: { ...profile, ...patch } } });
  const setExtra = (patch: CycleExtras) => {
    if (!cycle) return;
    const ex = profile.extras ?? {};
    setProfile({ extras: { ...ex, [cycle.id]: { ...ex[cycle.id], ...patch } } });
  };

  if (!s) {
    return (
      <>
        <button className="btn ghost" onClick={() => ctx.go('doctors')}>← All doctors</button>
        <div className="empty">No hours for this doctor in {cycle?.label}. <CyclePicker ctx={ctx} /></div>
      </>
    );
  }

  const chart = days.map((d) => ({
    day: d.day,
    work: +(d.workSec / 3600).toFixed(2),
    pause: +(d.pauseSec / 3600).toFixed(2),
    calls: d.inAnswered + d.outDialed,
  }));
  const flagsByDay = new Map<string, typeof s.flags>();
  for (const f of s.flags) flagsByDay.set(f.day, [...(flagsByDay.get(f.day) ?? []), f]);
  const cmp = prev ? 'vs last cycle' : undefined;

  const exportStatement = () =>
    downloadXlsx(`Statement_${s.name.replace(/\W+/g, '_')}_${cycle?.id}${store.demo ? '_DEMO' : ''}.xlsx`, [
      {
        name: 'Statement',
        rows: [
          { Item: 'Doctor', Value: s.name },
          { Item: 'Pay cycle', Value: cycle?.label ?? '' },
          { Item: 'Days worked', Value: s.days },
          { Item: 'Working hours', Value: fmtH(s.workSec) },
          { Item: 'Break time', Value: fmtH(s.pauseSec) },
          { Item: 'Total working hours', Value: fmtH(s.loginSec) },
          { Item: 'Countable hours (exact)', Value: fmtH(s.countableSec) },
          { Item: 'Manual ± hours', Value: s.adjustHours },
          { Item: 'Paid hours', Value: s.payHours },
          { Item: 'Rate per hour', Value: s.rate },
          { Item: 'Honorarium', Value: s.basePay },
          { Item: 'Campaign/training hours', Value: s.campaignHours },
          { Item: 'Campaign honorarium', Value: s.campaignPay },
          { Item: 'Deduction', Value: s.deduction },
          { Item: 'Total payable', Value: s.payable },
          { Item: 'Payment method', Value: profile.paymentMethod ?? '' },
          { Item: 'Account details', Value: profile.accountDetails ?? '' },
        ],
      },
      { name: 'Daily hours', rows: days.map((d) => dayRow(d)) },
      { name: 'Alerts', rows: s.flags.map((f) => ({ Date: f.day, Alert: FLAG_LABEL[f.kind], Detail: f.text })) },
    ]);

  return (
    <>
      <div className="no-print" style={{ marginBottom: 8 }}>
        <button className="btn ghost" onClick={() => ctx.go('doctors')}>← All doctors</button>
      </div>
      <div className="doc-hero">
        <div className="avatar">{s.name.replace(/^Dr\.?\s*/, '').slice(0, 1)}</div>
        <div style={{ flex: 1 }}>
          <h1>{s.name}</h1>
          <p>
            {[profile.qualifications, profile.specialization, profile.bmdc && `BMDC ${profile.bmdc}`].filter(Boolean).join(' · ') || 'Add qualifications and BMDC number below'}
            <br />
            <span className="muted-light">Wallboard name: {s.wallboardName} · ৳{s.rate}/hour · {s.shiftHours}h shift</span>
          </p>
        </div>
        <div className="no-print" style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <CyclePicker ctx={ctx} />
          <LiveStatus ctx={ctx} light />
          <button className="btn" onClick={() => window.print()}><Icon.print /> Print</button>
          <button className="btn primary" onClick={exportStatement}><Icon.download /> Statement</button>
        </div>
      </div>
      <DemoBanner ctx={ctx} />

      <div className="grid kpis" style={{ margin: '14px 0' }}>
        <Kpi label="Total payable" value={fmtTaka(s.payable)} cur={s.payable} prev={prev?.payable} compareLabel={cmp} accent="var(--brand-yellow)" sub={prev ? undefined : `${fmtH(s.countableSec)} countable`} />
        <Kpi label="Hours logged in" value={fmtH(s.loginSec)} cur={s.loginSec} prev={prev?.loginSec} compareLabel={cmp} sub={`${s.days} days · avg ${fmtH(s.loginSec / Math.max(1, s.days))}/day`} accent="var(--s2)" />
        <Kpi label="Hours over shift" value={s.overloadSec ? fmtH(s.overloadSec) : 'None'} cur={s.overloadSec} prev={prev?.overloadSec} higherIsBetter={false} sub={`${s.flags.filter((f) => f.kind === 'overload' || f.kind === 'long-day').length} days over ${s.shiftHours}h`} accent="var(--brand-red)" />
        <Kpi label="Break share" value={fmtPct(s.loginSec ? s.pauseSec / s.loginSec : 0)} sub={`team avg ${fmtPct(avg((x) => (x.loginSec ? x.pauseSec / x.loginSec : 0)))}`} accent="var(--brand-orange)" />
        <Kpi label="Calls handled" value={fmtInt(s.calls)} cur={s.calls} prev={prev?.calls} compareLabel={cmp} sub={`${fmtInt(s.inAnswered)} answered · ${fmtInt(s.outDialed)} dialled`} />
        <Kpi label="Calls per hour" value={s.callsPerHour.toFixed(1)} cur={s.callsPerHour} prev={prev?.callsPerHour} sub={`team avg ${avg((x) => x.callsPerHour).toFixed(1)}`} />
        <Kpi label="Utilization" value={fmtPct(s.utilization)} cur={s.utilization} prev={prev?.utilization} points sub={`talk ÷ work time · team ${fmtPct(avg((x) => x.utilization))}`} />
        <Kpi label="Alerts" value={fmtInt(s.flags.length)} sub={`${s.flags.filter((f) => f.severity === 'high').length} high priority`} accent="var(--brand-orange)" />
      </div>

      <div className="grid cols-3-1" style={{ marginBottom: 14 }}>
        <Card title="Daily hours" subtitle={`Work + break per day · dashed line = ${s.shiftHours}h scheduled shift`}>
          <Legend items={[{ color: 'var(--s1)', label: 'Work' }, { color: 'var(--s5)', label: 'Break' }]} />
          <ResponsiveContainer width="100%" height={250}>
            <BarChart data={chart} margin={{ top: 12, right: 8, left: -18, bottom: 0 }} barCategoryGap="22%">
              <CartesianGrid vertical={false} stroke="var(--grid)" />
              <XAxis dataKey="day" tickFormatter={fmtDay} tick={{ fontSize: 11, fill: 'var(--text-2)' }} tickLine={false} axisLine={{ stroke: 'var(--axis)' }} minTickGap={16} />
              <YAxis tick={{ fontSize: 11, fill: 'var(--text-2)' }} tickLine={false} axisLine={false} unit="h" />
              <Tooltip content={<DayTip shift={s.shiftHours} />} cursor={{ fill: 'rgba(0,0,0,0.04)' }} />
              <ReferenceLine y={s.shiftHours} stroke="var(--text)" strokeDasharray="4 3" strokeWidth={1.5} />
              <Bar dataKey="work" stackId="a" fill="var(--s1)" maxBarSize={22} isAnimationActive={false} />
              <Bar dataKey="pause" stackId="a" fill="var(--s5)" radius={[4, 4, 0, 0]} maxBarSize={22} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Pay breakdown" subtitle={cycle?.label}>
          <table className="pay">
            <tbody>
              <tr><td>Working hours</td><td className="num">{fmtH(s.workSec)}</td></tr>
              <tr><td>+ Paid break</td><td className="num">{fmtH(s.paidBreakSec)}</td></tr>
              {store.settings.overloadPolicy === 'cap' && <tr><td className="muted">Capped at shift length</td><td className="num muted">yes</td></tr>}
              <tr className="sep"><td>= Countable hours</td><td className="num">{fmtH(s.countableSec)}</td></tr>
              {store.settings.roundCountable === 'hour' && <tr><td className="muted">Rounded to whole hours</td><td className="num muted">{s.payHours - s.adjustHours} h</td></tr>}
              <tr>
                <td>± Correction<small className="muted" style={{ display: 'block' }}>manual hours, this cycle</small></td>
                <td className="num no-print-inputs">
                  <input className="ctl mini" type="number" step={0.5} value={s.adjustHours} onChange={(e) => setExtra({ adjustHours: Number(e.target.value) })} /> h
                </td>
              </tr>
              <tr className="sep"><td>= Paid hours</td><td className="num"><b>{s.payHours} h</b></td></tr>
              <tr><td>× Rate</td><td className="num">৳{s.rate}</td></tr>
              <tr className="sep"><td>Honorarium</td><td className="num">{fmtTaka(s.basePay)}</td></tr>
              <tr>
                <td>+ Campaign / training</td>
                <td className="num no-print-inputs">
                  <input className="ctl mini" type="number" min={0} step={0.5} value={s.campaignHours} onChange={(e) => setExtra({ campaignHours: Number(e.target.value) })} /> h = {fmtTaka(s.campaignPay)}
                </td>
              </tr>
              <tr>
                <td>− Deduction</td>
                <td className="num no-print-inputs">
                  ৳ <input className="ctl mini" type="number" min={0} value={s.deduction} onChange={(e) => setExtra({ deduction: Number(e.target.value) })} />
                </td>
              </tr>
              <tr className="sep grand"><td>Total payable</td><td className="num">{fmtTaka(s.payable)}</td></tr>
            </tbody>
          </table>
        </Card>
      </div>

      <div className="grid cols-3-1" style={{ marginBottom: 14 }}>
        <Card title="Shift timeline" subtitle="When they were logged in each day (first login → last logout)">
          <Timeline days={days} flagsByDay={flagsByDay} />
        </Card>
        <Card title={`Alerts (${s.flags.length})`}>
          {s.flags.length ? (
            <div className="alerts scroll">
              {[...s.flags].sort((a, b) => b.day.localeCompare(a.day)).map((f, i) => (
                <div key={i} className="alert-row static">
                  <span className={`pill ${f.severity === 'high' ? 'no' : 'wait'}`}>{f.severity === 'high' ? '▲' : '●'} {FLAG_LABEL[f.kind]}</span>
                  <span><b>{fmtDay(f.day)}</b><br /><small className="muted">{f.text}</small></span>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty">No alerts this cycle ✓</div>
          )}
        </Card>
      </div>

      <div className="grid cols-3-1">
        <Card title="Day by day">
          <div className="table-wrap">
            <table>
              <thead><tr><th>Date</th><th>Login</th><th>Logout</th><th className="num">Total</th><th className="num">Work</th><th className="num">Break</th><th className="num">Answered</th><th className="num">Dialled</th><th className="num">Talk</th><th>Alerts</th></tr></thead>
              <tbody>
                {[...days].reverse().map((d) => (
                  <tr key={d.key}>
                    <td><b>{fmtDay(d.day)}</b>{d.rangeDays > 1 && <span className="tag-partial">{d.rangeDays} days</span>}</td>
                    <td>{clock(d.firstLogin)}</td>
                    <td>{d.lastLogout ? clock(d.lastLogout) : <span className="muted">still on</span>}</td>
                    <td className="num">{fmtH(d.loginSec)}</td>
                    <td className="num">{fmtH(d.workSec)}</td>
                    <td className="num">{fmtH(d.pauseSec)}</td>
                    <td className="num">{d.inAnswered}</td>
                    <td className="num">{d.outDialed}</td>
                    <td className="num">{fmtH(d.talkSec)}</td>
                    <td>{(flagsByDay.get(d.day) ?? []).map((f) => <span key={f.kind} className={`pill ${f.severity === 'high' ? 'no' : 'wait'}`} style={{ marginRight: 4 }}>{FLAG_LABEL[f.kind]}</span>)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card title="Doctor details" subtitle="Saved on this computer only (DOCTORS/profiles.json, never uploaded)" className="no-print">
          <div className="settings-grid one">
            {([
              ['displayName', 'Full name', s.wallboardName],
              ['bmdc', 'BMDC number', 'A-00000'],
              ['qualifications', 'Qualifications', 'MBBS'],
              ['specialization', 'Specialization', 'General Practitioner'],
              ['email', 'E-mail', 'name@example.com'],
            ] as const).map(([k, label, ph]) => (
              <label key={k} className="setting">
                <span>{label}</span>
                <input className="ctl" value={profile[k] ?? ''} placeholder={ph} onChange={(e) => setProfile({ [k]: e.target.value })} />
              </label>
            ))}
            <label className="setting">
              <span>Rate per hour (৳)<small>blank = default ৳{store.settings.defaultRate}</small></span>
              <input className="ctl" type="number" value={profile.rate ?? ''} placeholder={String(store.settings.defaultRate)} onChange={(e) => setProfile({ rate: e.target.value === '' ? undefined : Number(e.target.value) })} />
            </label>
            <label className="setting">
              <span>Scheduled shift (hours)<small>blank = default {store.settings.shiftHours}h</small></span>
              <input className="ctl" type="number" step={0.5} value={profile.shiftHours ?? ''} placeholder={String(store.settings.shiftHours)} onChange={(e) => setProfile({ shiftHours: e.target.value === '' ? undefined : Number(e.target.value) })} />
            </label>
            <label className="setting">
              <span>Payment method</span>
              <input className="ctl" list="pay-methods" value={profile.paymentMethod ?? ''} placeholder="Bank Account" onChange={(e) => setProfile({ paymentMethod: e.target.value })} />
              <datalist id="pay-methods"><option value="Bank Account" /><option value="bKash" /><option value="Nagad" /><option value="Cash" /></datalist>
            </label>
            <label className="setting">
              <span>Account details<small>bank, branch, account and routing number, or mobile wallet</small></span>
              <textarea className="ctl" rows={5} value={profile.accountDetails ?? ''} onChange={(e) => setProfile({ accountDetails: e.target.value })} />
            </label>
          </div>
        </Card>
      </div>
    </>
  );
}

function dayRow(d: DoctorDay) {
  return {
    Date: d.day,
    'Login time': clock(d.firstLogin),
    'Logout time': clock(d.lastLogout),
    'Total (h)': +(d.loginSec / 3600).toFixed(2),
    'Work (h)': +(d.workSec / 3600).toFixed(2),
    'Break (h)': +(d.pauseSec / 3600).toFixed(2),
    'Calls answered': d.inAnswered,
    'Calls dialled': d.outDialed,
    'Talk (min)': Math.round(d.talkSec / 60),
  };
}

function DayTip({ active, payload, label, shift }: { active?: boolean; payload?: { payload: { work: number; pause: number; calls: number } }[]; label?: string; shift: number }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  const total = p.work + p.pause;
  return (
    <div className="tt">
      <b>{fmtDay(String(label))}</b>
      <div><span><i style={{ background: 'var(--s1)' }} /> Work</span><span className="v">{fmtH(p.work * 3600)}</span></div>
      <div><span><i style={{ background: 'var(--s5)' }} /> Break</span><span className="v">{fmtH(p.pause * 3600)}</span></div>
      <div><span>Total</span><span className="v">{fmtH(total * 3600)}</span></div>
      <div><span>Calls</span><span className="v">{p.calls}</span></div>
      {total > shift && <div style={{ color: 'var(--bad-text)' }}><span>Over shift</span><span className="v">{fmtH((total - shift) * 3600)}</span></div>}
    </div>
  );
}

/** One row per day on a 24-hour axis; a session crossing midnight wraps to the next line. */
function Timeline({ days, flagsByDay }: { days: DoctorDay[]; flagsByDay: Map<string, unknown[]> }) {
  const rows = days.filter((d) => d.firstLogin && d.rangeDays === 1).slice(-21);
  if (!rows.length) return <div className="empty">Login times not available (export one day at a time)</div>;
  return (
    <div className="timeline">
      <div className="tl-axis">
        <span />
        <div>{[0, 6, 12, 18, 24].map((h) => <i key={h} style={{ left: `${(h / 24) * 100}%` }}>{h === 24 ? '' : `${String(h).padStart(2, '0')}:00`}</i>)}</div>
      </div>
      {rows.map((d) => {
        const start = new Date(d.firstLogin!);
        const startH = start.getHours() + start.getMinutes() / 60;
        const lenH = (d.lastLogout ? d.lastLogout - d.firstLogin! : d.loginSec * 1000) / 3600000;
        const first = Math.min(lenH, 24 - startH);
        const flagged = (flagsByDay.get(d.day) ?? []).length > 0;
        return (
          <div className="tl-row" key={d.key} title={`${fmtDay(d.day)}: ${clock(d.firstLogin)} – ${clock(d.lastLogout)} (${fmtH(d.loginSec)} logged in)`}>
            <span>{fmtDay(d.day)}</span>
            <div className="tl-track">
              <b className={flagged ? 'flagged' : ''} style={{ left: `${(startH / 24) * 100}%`, width: `${(first / 24) * 100}%` }} />
              {lenH > first && <b className={`wrap ${flagged ? 'flagged' : ''}`} style={{ left: 0, width: `${(Math.min(24, lenH - first) / 24) * 100}%` }} />}
            </div>
          </div>
        );
      })}
    </div>
  );
}
