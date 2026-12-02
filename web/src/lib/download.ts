import type { ExportRow } from './export';
import { EXPORT_COLUMNS, toCsv, toSheetValues } from './export';

/** Hand a blob to the browser as a file download. */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Build the .xlsx workbook of a plan (the library is loaded on demand). */
export async function buildXlsx(rows: ExportRow[], sheetName: string): Promise<Blob> {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const [header, ...body] = toSheetValues(rows);
  const data = [
    header.map((value) => ({ value: String(value), type: String, fontWeight: 'bold' as const })),
    ...body.map((row) =>
      row.map((value) => (typeof value === 'number' ? { value, type: Number } : value === '' ? null : { value, type: String })),
    ),
  ];
  return writeXlsxFile(data, {
    sheet: sheetName.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Plan',
    columns: EXPORT_COLUMNS.map((c) => ({ width: c.width })),
    stickyRowsCount: 1,
  }).toBlob();
}

/** CSV with a BOM so Excel opens it as UTF-8. */
export function buildCsv(rows: ExportRow[]): Blob {
  return new Blob(['﻿', toCsv(rows)], { type: 'text/csv;charset=utf-8' });
}

export function buildJson(data: unknown): Blob {
  return new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
}
