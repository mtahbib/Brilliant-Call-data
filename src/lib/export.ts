import * as XLSX from 'xlsx';

export type Sheet = { name: string; rows: Record<string, unknown>[] };

/** Write one or more tables to a multi-sheet .xlsx and trigger the download. */
export function downloadXlsx(fileName: string, sheets: Sheet[]) {
  const wb = XLSX.utils.book_new();
  for (const s of sheets) {
    const ws = XLSX.utils.json_to_sheet(s.rows.length ? s.rows : [{ Note: 'No data for the selected filters' }]);
    const keys = Object.keys(s.rows[0] ?? { Note: '' });
    ws['!cols'] = keys.map((k) => ({
      wch: Math.min(40, Math.max(k.length, ...s.rows.slice(0, 200).map((r) => String(r[k] ?? '').length)) + 2),
    }));
    XLSX.utils.book_append_sheet(wb, ws, s.name.slice(0, 31));
  }
  XLSX.writeFile(wb, fileName);
}
