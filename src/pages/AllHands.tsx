import { useState } from 'react';
import { pctChange } from '../lib/analytics';
import { Card } from '../components/Kpi';
import { Icon } from '../components/Icons';

/**
 * The two-line weekly table used on the All-Hands slide:
 *   Metric | This Week | Previous Week | Δ | Δ % | Trend
 * Styled like PowerPoint's blue table so it can be pasted (editable) or downloaded as a .pptx slide.
 */
export interface AllHandsRow {
  metric: string;
  cur: number;
  prev: number | undefined;
}

const HEAD = '4472C4'; // PowerPoint accent blue
const BAND = ['CFD5EA', 'E9EBF5'];

function cells(r: AllHandsRow) {
  if (r.prev === undefined) return { delta: '–', pct: '–', trend: '–' };
  const d = r.cur - r.prev;
  const c = pctChange(r.cur, r.prev);
  return {
    delta: d > 0 ? `+${d.toLocaleString('en-US')}` : d < 0 ? `-${Math.abs(d).toLocaleString('en-US')}` : '0',
    pct: c === null ? 'new' : `${c > 0 ? '+' : c < 0 ? '-' : ''}${Math.abs(c * 100).toFixed(2)}%`,
    trend: d > 0 ? '▲' : d < 0 ? '▼' : '▬',
  };
}

export function AllHandsCard({ rows, weekLabel, prevLabel }: { rows: AllHandsRow[]; weekLabel: string; prevLabel: string }) {
  const [copied, setCopied] = useState('');
  const title = `Weekly Call Summary · ${weekLabel}`;

  const html = () => {
    const th = `style="background:#${HEAD};color:#fff;font-weight:bold;padding:10px 16px;border:1px solid #fff;text-align:center;font-family:Calibri,Arial;font-size:16pt"`;
    const td = (i: number, extra = '') => `style="background:#${BAND[i % 2]};padding:10px 16px;border:1px solid #fff;text-align:center;font-family:Calibri,Arial;font-size:14pt;${extra}"`;
    return `<table style="border-collapse:collapse"><tr>${['Metric', 'This Week', 'Previous Week', 'Δ', 'Δ %', 'Trend'].map((h) => `<th ${th}>${h}</th>`).join('')}</tr>${rows
      .map((r, i) => {
        const c = cells(r);
        return `<tr><td ${td(i)}>${r.metric}</td><td ${td(i)}>${r.cur.toLocaleString('en-US')}</td><td ${td(i)}>${r.prev?.toLocaleString('en-US') ?? '–'}</td><td ${td(i)}>${c.delta}</td><td ${td(i, 'font-weight:bold')}>${c.pct}</td><td ${td(i)}>${c.trend}</td></tr>`;
      })
      .join('')}</table>`;
  };
  const text = () =>
    [['Metric', 'This Week', 'Previous Week', 'Δ', 'Δ %', 'Trend'], ...rows.map((r) => { const c = cells(r); return [r.metric, String(r.cur), String(r.prev ?? '–'), c.delta, c.pct, c.trend]; })]
      .map((l) => l.join('\t'))
      .join('\n');

  async function copy() {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html()], { type: 'text/html' }), 'text/plain': new Blob([text()], { type: 'text/plain' }) })]);
      setCopied('Copied. Paste into PowerPoint (Ctrl+V) for an editable table.');
    } catch {
      await navigator.clipboard.writeText(text());
      setCopied('Copied as text.');
    }
    setTimeout(() => setCopied(''), 4000);
  }

  async function downloadPptx() {
    const { default: PptxGenJS } = await import('pptxgenjs');
    const pptx = new PptxGenJS();
    pptx.layout = 'LAYOUT_WIDE'; // 13.33 × 7.5 in
    const s = pptx.addSlide();
    s.addText(title, { x: 0.6, y: 0.4, w: 12.1, h: 0.7, fontFace: 'Calibri', fontSize: 28, bold: true, color: '1F2937' });
    s.addText(`Compared with ${prevLabel} · weeks run Saturday 12:00 AM to Friday 11:59 PM`, { x: 0.6, y: 1.05, w: 12.1, h: 0.4, fontFace: 'Calibri', fontSize: 14, color: '6B7280' });
    const head = ['Metric', 'This Week', 'Previous Week', 'Δ', 'Δ %', 'Trend'].map((t) => ({
      text: t,
      options: { bold: true, color: 'FFFFFF', fill: { color: HEAD }, align: 'center' as const, valign: 'middle' as const, fontSize: 18 },
    }));
    const body = rows.map((r, i) => {
      const c = cells(r);
      const o = { fill: { color: BAND[i % 2] }, align: 'center' as const, valign: 'middle' as const, fontSize: 16, color: '000000' };
      return [
        { text: r.metric, options: o },
        { text: r.cur.toLocaleString('en-US'), options: o },
        { text: r.prev?.toLocaleString('en-US') ?? '–', options: o },
        { text: c.delta, options: o },
        { text: c.pct, options: { ...o, bold: true } },
        { text: c.trend, options: o },
      ];
    });
    s.addTable([head, ...body], {
      x: 0.6, y: 1.8, w: 12.1, colW: [3.3, 1.8, 2.2, 1.4, 1.9, 1.5], rowH: 0.75, fontFace: 'Calibri',
      border: { type: 'solid', pt: 1.5, color: 'FFFFFF' },
    });
    await pptx.writeFile({ fileName: `All-Hands_weekly-calls_${weekLabel.replace(/[^\w]+/g, '-')}.pptx` });
  }

  return (
    <Card
      title="All-Hands slide"
      subtitle={`${weekLabel} vs ${prevLabel}`}
      actions={
        <span className="no-print" style={{ display: 'inline-flex', gap: 8 }}>
          <button className="btn" onClick={copy}>Copy for PowerPoint</button>
          <button className="btn primary" onClick={downloadPptx}><Icon.download /> Download slide (.pptx)</button>
        </span>
      }
    >
      <div className="table-wrap">
        <table className="allhands">
          <thead>
            <tr><th>Metric</th><th>This Week</th><th>Previous Week</th><th>Δ</th><th>Δ %</th><th>Trend</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const c = cells(r);
              return (
                <tr key={r.metric}>
                  <td>{r.metric}</td><td>{r.cur.toLocaleString('en-US')}</td><td>{r.prev?.toLocaleString('en-US') ?? '–'}</td>
                  <td>{c.delta}</td><td>{r.prev === undefined ? c.pct : <b className="pct">{c.pct}</b>}</td><td>{c.trend}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {copied && <p className="muted" style={{ fontSize: 12.5, margin: '8px 0 0' }}>{copied}</p>}
    </Card>
  );
}
