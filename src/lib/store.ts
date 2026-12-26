import { get, set, del } from 'idb-keyval';
import type { CdrRow, Dataset } from './types';
import { classify, classifyByShape } from './parse';

// Data lives only in this browser (IndexedDB) — nothing is uploaded to a server.
const KEY = 'bca-dataset-v1';

export async function loadDataset(): Promise<Dataset | null> {
  const d = (await get<Dataset>(KEY)) ?? null;
  // Re-classify on every load so rule fixes in classify() apply to data uploaded earlier.
  if (d) d.rows = d.rows.map((r) => ({ ...r, kind: r.simple ? classifyByShape(r.from, r.to) : classify(r.description, r.country) }));
  return d;
}

export async function saveDataset(d: Dataset) {
  await set(KEY, d);
}

export async function clearDataset() {
  await del(KEY);
}

/** Merge new rows into the dataset, skipping rows already present (same export uploaded twice, overlapping ranges). */
export function mergeRows(current: Dataset | null, fileName: string, rows: CdrRow[]): Dataset {
  const existing = current?.rows ?? [];
  const seen = new Set(existing.map((r) => r.key));
  const fresh = rows.filter((r) => !seen.has(r.key) && (seen.add(r.key), true));
  return {
    rows: [...existing, ...fresh],
    files: [...(current?.files ?? []), { name: fileName, rows: rows.length, added: fresh.length, addedAt: Date.now() }],
    updatedAt: Date.now(),
  };
}
