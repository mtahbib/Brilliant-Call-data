import type { Ctx } from '../lib/context';
import { PRESETS, presetRange, weekBlock, weeksCount, lastWeekStart, weeksIn } from '../lib/periods';
import { fmtDate, fromInputDate, toInputDate } from '../lib/format';
import { Icon } from './Icons';
import { DEFAULT_FILTERS } from '../App';

export function FilterBar({ ctx, hideDate }: { ctx: Ctx; hideDate?: boolean }) {
  const { filters: f, setFilters, options, range, dataStart, dataEnd } = ctx;
  const set = (patch: Partial<typeof f>) => setFilters({ ...f, ...patch });

  const pickPreset = (id: string) => {
    if (id === 'custom') return set({ preset: 'custom', from: range.from, to: range.to });
    const r = presetRange(id, dataStart, dataEnd);
    set({ preset: id, from: r.from, to: r.to });
  };

  return (
    <div className="filters">
      {!hideDate && (
        <>
          <div className="field">
            <label>Period</label>
            <select className="ctl" value={f.preset} onChange={(e) => pickPreset(e.target.value)}>
              {PRESETS.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          </div>
          {f.preset === 'week' && (
            <>
              <div className="field">
                <label>Weeks</label>
                <select className="ctl" value={weeksCount(range)} onChange={(e) => { const w = weekBlock(lastWeekStart(range), Number(e.target.value)); set({ from: w.from, to: w.to }); }}>
                  <option value={1}>1 week</option>
                  <option value={2}>2 weeks</option>
                  <option value={3}>3 weeks</option>
                </select>
              </div>
              <div className="field">
                <label>{weeksCount(range) > 1 ? 'Ending with week' : 'Week'} (Sat 12:00 AM – Fri 11:59 PM)</label>
                <select className="ctl" value={lastWeekStart(range)} onChange={(e) => { const w = weekBlock(Number(e.target.value), weeksCount(range)); set({ from: w.from, to: w.to }); }}>
                  {weeksIn(dataStart, dataEnd).map((w) => (
                    <option key={w.from} value={w.from}>{w.label}</option>
                  ))}
                </select>
              </div>
            </>
          )}
          {f.preset === 'custom' && (
            <>
              <div className="field">
                <label>From</label>
                <input type="date" className="ctl" value={toInputDate(range.from)} onChange={(e) => e.target.value && set({ from: fromInputDate(e.target.value) })} />
              </div>
              <div className="field">
                <label>To</label>
                <input type="date" className="ctl" value={toInputDate(range.to - 1)} onChange={(e) => e.target.value && set({ to: fromInputDate(e.target.value) + 86400000 })} />
              </div>
            </>
          )}
        </>
      )}
      <div className="field">
        <label>Direction</label>
        <div className="seg">
          {([
            ['all', 'All'],
            ['inbound', 'Inbound'],
            ['outbound', 'Outbound'],
            ['callback', 'Callbacks'],
            ['new', 'New outbound'],
          ] as const).map(([d, label]) => (
            <button
              key={d}
              className={f.direction === d ? 'on' : ''}
              onClick={() => set({ direction: d })}
              title={d === 'callback' ? 'Outbound calls returning a missed call' : d === 'new' ? 'Outbound calls we started (not a callback)' : undefined}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <label>Agent</label>
        <select className="ctl" value={f.agent} onChange={(e) => set({ agent: e.target.value })}>
          <option value="">All agents</option>
          {options.agents.map((a) => <option key={a}>{a}</option>)}
        </select>
      </div>
      <div className="field">
        <label>Operator</label>
        <select className="ctl" value={f.operator} onChange={(e) => set({ operator: e.target.value })}>
          <option value="">All operators</option>
          {options.operators.map((a) => <option key={a}>{a}</option>)}
        </select>
      </div>
      <div className="field">
        <label>Line / account</label>
        <select className="ctl" value={f.line} onChange={(e) => set({ line: e.target.value })}>
          <option value="">All lines</option>
          {options.lines.map((a) => <option key={a}>{a}</option>)}
        </select>
      </div>
      <div className="field">
        <label>Outcome</label>
        <select className="ctl" value={f.status} onChange={(e) => set({ status: e.target.value as typeof f.status })}>
          <option value="all">All outcomes</option>
          <option value="connected">Answered / connected</option>
          <option value="not-connected">Missed / not connected</option>
        </select>
      </div>
      <button className="btn ghost" style={{ alignSelf: 'flex-end' }} onClick={() => setFilters({ ...DEFAULT_FILTERS })} title="Reset filters">
        <Icon.reset /> Reset
      </button>
      {!hideDate && (
        <span className="range-note">
          {fmtDate(range.from)} – {fmtDate(range.to - 1)}
        </span>
      )}
    </div>
  );
}
