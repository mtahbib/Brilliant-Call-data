import { AlertsCard } from '../components/AlertsCard';
import type { Dataset } from '../lib/types';
import { clearDataset } from '../lib/store';
import { Upload } from '../components/Upload';
import { Card } from '../components/Kpi';
import { fmtDate, fmtDateTime } from '../lib/format';
import type { LiveState } from '../App';
import { DEFAULT_HISTORY_MONTHS } from '../lib/live';

export function DataPage({ dataset, onDataset, live, sync }: { dataset: Dataset; onDataset: (d: Dataset | null) => void; live: LiveState; sync: (months?: number) => void }) {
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
        {live.configured && <LiveCard dataset={dataset} live={live} sync={sync} />}
        {live.configured && <AlertsCard />}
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

function LiveCard({ dataset, live, sync }: { dataset: Dataset; live: LiveState; sync: (months?: number) => void }) {
  const l = dataset.live;
  const months = l?.historyMonths ?? DEFAULT_HISTORY_MONTHS;
  return (
    <Card
      title="Live call records (Brilliant CDR API)"
      subtitle="Fetched by the server with the API keys in its settings; refreshes every 5 minutes while the app is open."
      actions={<button className="btn primary" onClick={() => sync()} disabled={live.syncing}>{live.syncing ? 'Syncing…' : 'Sync now'}</button>}
    >
      <div className="settings-grid">
        <div className="setting">
          <span>Status<small>{l ? `last update ${fmtDateTime(l.lastSync)}` : 'not loaded yet'}</small></span>
          <b className={live.error ? 'txt-bad' : undefined}>
            {live.syncing ? `Loading${live.progress ? ` ${live.progress.done}/${live.progress.total} weeks` : ''}…` : live.error ? `Failed: ${live.error}` : l ? 'Up to date' : 'Waiting'}
          </b>
        </div>
        <div className="setting">
          <span>Loaded<small>days that come from the API</small></span>
          <b>{l ? `${fmtDate(new Date(l.syncedFrom).getTime())} – ${fmtDate(new Date(l.syncedTo).getTime())}` : '–'}</b>
        </div>
        <label className="setting">
          <span>History<small>how many months to keep</small></span>
          <select className="ctl" value={months} disabled={live.syncing} onChange={(e) => sync(Number(e.target.value))}>
            <option value={1}>This month</option>
            <option value={3}>3 months</option>
            <option value={6}>6 months</option>
            <option value={12}>12 months</option>
          </select>
        </label>
      </div>
      {!!l?.warnings?.length && (
        <div className="notice warn-banner" style={{ marginTop: 10 }}>
          <b>Some periods may be incomplete:</b> {l.warnings.slice(0, 3).join(' ')}
        </div>
      )}
      <p className="muted" style={{ fontSize: 12.5, margin: '10px 0 0' }}>
        Days loaded from the API replace any uploaded file for the same day, so nothing is counted twice. Uploads still work for days the API doesn't cover.
      </p>
    </Card>
  );
}
