import { useMemo, useState, type ReactNode } from 'react';

export interface Column<T> {
  key: string;
  label: string;
  value: (row: T) => string | number;
  render?: (row: T) => ReactNode;
  num?: boolean;
}

/** Sortable, paginated table. */
export function DataTable<T>({ rows, columns, pageSize = 25, initialSort, empty = 'No rows for these filters' }: {
  rows: T[];
  columns: Column<T>[];
  pageSize?: number;
  initialSort?: { key: string; dir: 1 | -1 };
  empty?: string;
}) {
  const [sort, setSort] = useState(initialSort ?? null);
  const [page, setPage] = useState(0);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col) return rows;
    return [...rows].sort((a, b) => {
      const x = col.value(a), y = col.value(b);
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * sort.dir;
    });
  }, [rows, sort, columns]);
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const p = Math.min(page, pages - 1);
  const slice = sorted.slice(p * pageSize, (p + 1) * pageSize);

  return (
    <div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {columns.map((c) => (
                <th
                  key={c.key}
                  className={`sortable ${c.num ? 'num' : ''}`}
                  onClick={() => setSort((s) => (s?.key === c.key ? { key: c.key, dir: (s.dir * -1) as 1 | -1 } : { key: c.key, dir: c.num ? -1 : 1 }))}
                >
                  {c.label}
                  {sort?.key === c.key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {slice.map((r, i) => (
              <tr key={i}>
                {columns.map((c) => (
                  <td key={c.key} className={c.num ? 'num' : ''}>
                    {c.render ? c.render(r) : c.value(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <div className="empty">{empty}</div>}
      </div>
      {rows.length > pageSize && (
        <div className="pager no-print">
          <span>
            {p * pageSize + 1}–{Math.min(sorted.length, (p + 1) * pageSize)} of {sorted.length.toLocaleString()}
          </span>
          <span style={{ display: 'flex', gap: 6 }}>
            <button className="btn" disabled={p === 0} onClick={() => setPage(p - 1)}>Previous</button>
            <button className="btn" disabled={p >= pages - 1} onClick={() => setPage(p + 1)}>Next</button>
          </span>
        </div>
      )}
    </div>
  );
}
