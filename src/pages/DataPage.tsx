import type { Dataset } from '../lib/types';
import { clearDataset } from '../lib/store';
import { Upload } from '../components/Upload';
import { Card } from '../components/Kpi';
import { fmtDate, fmtDateTime } from '../lib/format';

export function DataPage({ dataset, onDataset }: { dataset: Dataset; onDataset: (d: Dataset | null) => void }) {
  const times = dataset.rows.map((r) => r.start);
  let min = Infinity, max = -Infinity;
  for (const t of times) {
    if (t < min) min = t;
    if (t > max) max = t;
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Data files</h1>
          <p>
            {dataset.rows.length.toLocaleString()} records
            {times.length ? ` covering ${fmtDate(min)} – ${fmtDate(max)}` : ''}. Upload each new export as it comes; overlapping records are merged, not double-counted.
          </p>
        </div>
        <button
          className="btn danger"
          onClick={async () => {
            if (!confirm('Remove all uploaded data from this browser?')) return;
            await clearDataset();
            onDataset(null);
          }}
        >
          Clear all data
        </button>
      </div>
      <div className="stack">
        <Upload dataset={dataset} onDataset={onDataset} compact />
        <Card title="Upload history">
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>File</th><th>Uploaded</th><th className="num">Rows in file</th><th className="num">New records added</th></tr>
              </thead>
              <tbody>
                {[...dataset.files].reverse().map((f, i) => (
                  <tr key={i}>
                    <td><b>{f.name}</b></td>
                    <td>{fmtDateTime(f.addedAt)}</td>
                    <td className="num">{f.rows.toLocaleString()}</td>
                    <td className="num">{f.added.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card title="How the file is read">
          <ul className="muted" style={{ margin: 0, paddingLeft: 18, fontSize: 13.5, lineHeight: 1.8 }}>
            <li>The header row is found automatically (title rows like “Voice Calls” are skipped). Columns are matched by name: From, To, Connect time, Charged time, Amount, Description…</li>
            <li>One customer call creates several PBX legs (hotline, IVR, ring group, extension). They are merged into a single call; the agent who picked up is taken from the ring leg.</li>
            <li>Outbound = rows with a destination country. Unanswered dials are logged under the line number, so they show as “Unattributed attempts”.</li>
            <li>Mobile operator for inbound callers comes from the number prefix (017/013 GP, 019/014 Banglalink, 018 Robi, 016 Airtel, 015 Teletalk).</li>
            <li>“This month / last month” are anchored to the latest date in your data, so an older export still compares correctly.</li>
          </ul>
        </Card>
      </div>
    </>
  );
}
