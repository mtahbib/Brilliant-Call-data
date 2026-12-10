import { useRef, useState } from 'react';
import { parseFile } from '../lib/parse';
import { mergeRows, saveDataset } from '../lib/store';
import type { Dataset } from '../lib/types';

export function Upload({ dataset, onDataset, compact }: { dataset: Dataset | null; onDataset: (d: Dataset) => void; compact?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string }[]>([]);

  async function handle(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    const notes: typeof msg = [];
    let d = dataset;
    for (const file of Array.from(files)) {
      try {
        const { rows, skipped } = await parseFile(file);
        const before = d?.rows.length ?? 0;
        d = mergeRows(d, file.name, rows);
        const added = d.rows.length - before;
        notes.push({
          kind: 'ok',
          text: `${file.name}: ${rows.length.toLocaleString()} rows read, ${added.toLocaleString()} new${rows.length - added ? `, ${(rows.length - added).toLocaleString()} duplicates skipped` : ''}${skipped ? `, ${skipped} unreadable rows ignored` : ''}.`,
        });
      } catch (e) {
        notes.push({ kind: 'err', text: `${file.name}: ${(e as Error).message}` });
      }
    }
    if (d && d !== dataset) {
      await saveDataset(d);
      onDataset(d);
    }
    setMsg(notes);
    setBusy(false);
    if (input.current) input.current.value = '';
  }

  return (
    <div>
      <div
        className={`drop ${over ? 'over' : ''}`}
        style={compact ? { padding: '22px 18px' } : undefined}
        onClick={() => input.current?.click()}
        onDragOver={(e) => (e.preventDefault(), setOver(true))}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          handle(e.dataTransfer.files);
        }}
      >
        {!compact && <img src="/logo.jpg" alt="" />}
        <h2>{busy ? 'Reading your file…' : compact ? 'Add more call reports' : 'Drop your call report here'}</h2>
        <p>Excel (.xlsx, .xls) or CSV exported from the PBX · several files at once is fine · duplicates are skipped automatically</p>
        <input ref={input} type="file" accept=".xlsx,.xls,.csv,.txt" multiple hidden onChange={(e) => handle(e.target.files)} />
      </div>
      {msg.map((m, i) => (
        <div key={i} className={`notice ${m.kind}`}>{m.text}</div>
      ))}
    </div>
  );
}
