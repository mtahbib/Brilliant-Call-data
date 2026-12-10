import type { ReactNode } from 'react';
import { Icon } from './Icons';
import { pctChange } from '../lib/analytics';

interface Props {
  label: string;
  value: ReactNode;
  cur?: number;
  prev?: number | null;
  /** true when a rise is good news (calls answered), false when it is bad (missed calls) */
  higherIsBetter?: boolean;
  /** show the change as percentage points instead of % (for rates) */
  points?: boolean;
  sub?: ReactNode;
  accent?: string;
  compareLabel?: string;
  /** second headline figure shown beside the total, e.g. unique callers */
  unique?: number;
  uniqueLabel?: string;
}

export function Delta({ cur, prev, higherIsBetter = true, points }: { cur: number; prev: number; higherIsBetter?: boolean; points?: boolean }) {
  const ch = points ? cur - prev : pctChange(cur, prev);
  if (ch === null) return <span className="delta flat">new</span>;
  const rounded = Math.round(ch * 100);
  if (rounded === 0) return <span className="delta flat">±0{points ? ' pts' : '%'}</span>;
  const good = rounded > 0 === higherIsBetter;
  return (
    <span className={`delta ${good ? 'good' : 'bad'}`} title={good ? 'Better than the comparison period' : 'Worse than the comparison period'}>
      {rounded > 0 ? <Icon.up /> : <Icon.down />}
      {Math.abs(rounded)}
      {points ? ' pts' : '%'}
    </span>
  );
}

export function Kpi({ label, value, cur, prev, higherIsBetter = true, points, sub, accent, compareLabel, unique, uniqueLabel = 'unique' }: Props) {
  return (
    <div className="card kpi" style={accent ? ({ ['--accent' as string]: accent } as React.CSSProperties) : undefined}>
      <div className="label">{label}</div>
      <div className="value">
        {value}
        {unique !== undefined && (
          <span className="uniq">
            <b>{unique.toLocaleString('en-US')}</b>
            {uniqueLabel}
          </span>
        )}
      </div>
      <div className="sub">
        {cur !== undefined && prev !== undefined && prev !== null && (
          <>
            <Delta cur={cur} prev={prev} higherIsBetter={higherIsBetter} points={points} />
            {compareLabel && <span>{compareLabel}</span>}
          </>
        )}
        {sub && <span>{sub}</span>}
      </div>
    </div>
  );
}

export function Card({ title, subtitle, actions, children, className = '' }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <div className="card-head">
          <div>
            {title && <h3>{title}</h3>}
            {subtitle && <p>{subtitle}</p>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}
