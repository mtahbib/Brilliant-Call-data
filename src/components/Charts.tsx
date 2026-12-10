import { useState } from 'react';
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, BarChart, Bar,
} from 'recharts';
import { fmtDay, fmtInt, fmtMonth } from '../lib/format';
import { WEEKDAYS, fmtHour } from '../lib/analytics';

export const SERIES = {
  inbound: { color: 'var(--s2)', label: 'Inbound' },
  answered: { color: 'var(--s1)', label: 'Answered' },
  missed: { color: 'var(--s3)', label: 'Missed' },
  outbound: { color: 'var(--s1)', label: 'Outbound' },
  outConnected: { color: 'var(--s1)', label: 'Connected' },
  outFailed: { color: 'var(--s-muted)', label: 'Not connected' },
};

/** "Dec 2026*" when the month has incomplete data */
const monthTick = (data: { month: string }[]) => (m: string) => fmtMonth(m) + ((data.find((d) => d.month === m) as { partial?: boolean } | undefined)?.partial ? '*' : '');

const axisProps = {
  tick: { fontSize: 11.5, fill: 'var(--text-2)' },
  tickLine: false,
  axisLine: { stroke: 'var(--axis)' },
} as const;

export function Legend({ items }: { items: { color: string; label: string }[] }) {
  return (
    <div className="legend">
      {items.map((i) => (
        <span key={i.label}>
          <i style={{ background: i.color }} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

type TTPayload = { color?: string; fill?: string; stroke?: string; name?: string; value?: number; dataKey?: string }[];
function TT({ active, payload, label, fmtLabel, fmtValue = fmtInt }: { active?: boolean; payload?: TTPayload; label?: string; fmtLabel: (l: string) => string; fmtValue?: (v: number) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="tt">
      <b>{fmtLabel(String(label))}</b>
      {payload.map((p) => (
        <div key={p.dataKey}>
          <span>
            <i style={{ background: p.stroke && p.stroke !== 'none' ? p.stroke : p.fill }} /> {p.name}
          </span>
          <span className="v">{fmtValue(p.value ?? 0)}</span>
        </div>
      ))}
    </div>
  );
}

/** Daily volume, inbound vs outbound (same unit, one axis). */
export function DailyTrend({ data }: { data: { day: string; inbound: number; outbound: number }[] }) {
  const many = data.length > 45;
  return (
    <>
      <Legend items={[{ color: SERIES.inbound.color, label: 'Inbound calls' }, { color: SERIES.outbound.color, label: 'Outbound calls' }]} />
      <ResponsiveContainer width="100%" height={250}>
        <LineChart data={data} margin={{ top: 12, right: 8, left: -18, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--grid)" />
          <XAxis dataKey="day" {...axisProps} tickFormatter={fmtDay} minTickGap={24} />
          <YAxis {...axisProps} axisLine={false} allowDecimals={false} />
          <Tooltip content={<TT fmtLabel={fmtDay} />} cursor={{ stroke: 'var(--axis)' }} />
          <Line type="monotone" dataKey="inbound" name="Inbound" stroke={SERIES.inbound.color} strokeWidth={2} dot={many ? false : { r: 2.5 }} activeDot={{ r: 5, strokeWidth: 2, stroke: '#fff' }} />
          <Line type="monotone" dataKey="outbound" name="Outbound" stroke={SERIES.outbound.color} strokeWidth={2} dot={many ? false : { r: 2.5 }} activeDot={{ r: 5, strokeWidth: 2, stroke: '#fff' }} />
        </LineChart>
      </ResponsiveContainer>
    </>
  );
}

/** Stacked monthly bars: two parts of one whole (e.g. answered + missed = inbound). */
export function MonthlyStack<T extends { month: string }>({
  data, parts, height = 230, fmtValue = fmtInt,
}: { data: T[]; parts: { key: keyof T & string; color: string; label: string }[]; height?: number; fmtValue?: (v: number) => string }) {
  return (
    <>
      <Legend items={parts} />
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={data} margin={{ top: 12, right: 8, left: -14, bottom: 0 }} barCategoryGap="28%">
          <CartesianGrid vertical={false} stroke="var(--grid)" />
          <XAxis dataKey="month" {...axisProps} tickFormatter={monthTick(data)} />
          <YAxis {...axisProps} axisLine={false} tickFormatter={(v) => fmtValue(v)} />
          <Tooltip content={<TT fmtLabel={fmtMonth} fmtValue={fmtValue} />} cursor={{ fill: 'rgba(0,0,0,0.04)' }} />
          {parts.map((p, i) => (
            <Bar
              key={p.key}
              dataKey={p.key as string}
              name={p.label}
              stackId="a"
              fill={p.color}
              stroke="var(--surface)"
              strokeWidth={i < parts.length - 1 ? 0 : 0}
              radius={i === parts.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]}
              maxBarSize={56}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </>
  );
}

/** Single-series monthly bar (one colour, no legend: title names it). */
export function MonthlyBar<T extends { month: string }>({ data, dataKey, label, fmtValue = fmtInt, color = 'var(--s1)' }: { data: T[]; dataKey: keyof T & string; label: string; fmtValue?: (v: number) => string; color?: string }) {
  return (
    <ResponsiveContainer width="100%" height={200}>
      <BarChart data={data} margin={{ top: 12, right: 8, left: -6, bottom: 0 }} barCategoryGap="32%">
        <CartesianGrid vertical={false} stroke="var(--grid)" />
        <XAxis dataKey="month" {...axisProps} tickFormatter={monthTick(data)} />
        <YAxis {...axisProps} axisLine={false} tickFormatter={(v) => fmtValue(v)} width={60} />
        <Tooltip content={<TT fmtLabel={fmtMonth} fmtValue={fmtValue} />} cursor={{ fill: 'rgba(0,0,0,0.04)' }} />
        <Bar dataKey={dataKey as string} name={label} fill={color} radius={[4, 4, 0, 0]} maxBarSize={48} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Weekday × hour heatmap, one-hue sequential scale. */
export function Heatmap({ grid }: { grid: number[][] }) {
  const max = Math.max(1, ...grid.flat());
  const [hover, setHover] = useState<{ d: number; h: number } | null>(null);
  return (
    <div>
      <div className="heat" onMouseLeave={() => setHover(null)}>
        <span />
        {Array.from({ length: 24 }, (_, h) => (
          <span key={h} className="hl">{h % 3 === 0 ? fmtHour(h).replace('am', 'a').replace('pm', 'p') : ''}</span>
        ))}
        {grid.map((row, d) => (
          <Row key={d} d={d} row={row} max={max} onHover={(h) => setHover({ d, h })} />
        ))}
      </div>
      <div className="heat-scale">
        <span>0</span>
        <span className="bar" />
        <span>{max} calls</span>
        <span style={{ marginLeft: 'auto' }}>
          {hover ? `${WEEKDAYS[hover.d]} ${fmtHour(hover.h)}–${fmtHour((hover.h + 1) % 24)}: ${grid[hover.d][hover.h]} calls` : 'Hover a cell for details'}
        </span>
      </div>
    </div>
  );
}
function Row({ d, row, max, onHover }: { d: number; row: number[]; max: number; onHover: (h: number) => void }) {
  return (
    <>
      <span style={{ alignSelf: 'center' }}>{WEEKDAYS[d]}</span>
      {row.map((v, h) => (
        <div
          key={h}
          className="cell"
          onMouseEnter={() => onHover(h)}
          title={`${WEEKDAYS[d]} ${fmtHour(h)}: ${v} calls`}
          style={{ background: v ? `color-mix(in srgb, var(--s1) ${12 + (v / max) * 88}%, #ffffff)` : '#f3f5f3' }}
        />
      ))}
    </>
  );
}

/** Ranked horizontal bars (operators, agents). */
export function HBars({ rows, fmtValue = fmtInt }: { rows: { label: string; value: number; hint?: string }[]; fmtValue?: (v: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <div className="empty">No data for these filters</div>;
  return (
    <div className="bars-h">
      {rows.map((r) => (
        <div className="bar-row" key={r.label} title={r.hint}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.label}</span>
          <div className="track"><div className="fill" style={{ width: `${(r.value / max) * 100}%` }} /></div>
          <span className="v">{fmtValue(r.value)}</span>
        </div>
      ))}
    </div>
  );
}

/** Part-to-whole as one segmented bar with labels underneath. */
export function SegBar({ parts }: { parts: { label: string; value: number; color: string }[] }) {
  const total = parts.reduce((s, p) => s + p.value, 0) || 1;
  return (
    <div>
      <div className="segbar">
        {parts.filter((p) => p.value).map((p) => (
          <div key={p.label} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} title={`${p.label}: ${p.value}`} />
        ))}
      </div>
      <div className="legend">
        {parts.map((p) => (
          <span key={p.label}>
            <i style={{ background: p.color }} />
            {p.label} <b style={{ color: 'var(--text)' }}>{fmtInt(p.value)}</b> ({Math.round((p.value / total) * 100)}%)
          </span>
        ))}
      </div>
    </div>
  );
}
