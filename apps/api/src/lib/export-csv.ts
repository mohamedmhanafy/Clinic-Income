/**
 * Tabular export: the neutral sheet shape and the CSV renderer.
 *
 * Kept free of any dependency so it runs unchanged on Node and on Cloudflare Workers.
 * XLSX rendering lives in export.ts. PDF is produced from the browser's print view rather
 * than server-side, which keeps Arabic text shaping in the hands of the browser.
 */
export interface ExportColumn {
  header: string;
  key: string;
  width?: number;
  /** Right-aligned and formatted with thousands separators in Excel. */
  numeric?: boolean;
}

export interface ExportSheet {
  title: string;
  columns: ExportColumn[];
  rows: Array<Record<string, string | number>>;
  /** Rendered bold at the bottom of the sheet. */
  totals?: Record<string, string | number>;
}

function escapeCsvCell(value: string | number | undefined): string {
  const text = value === undefined || value === null ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * A UTF-8 BOM is prepended so that Excel on Windows opens Arabic service names correctly
 * instead of showing mojibake - without it, Excel guesses the local ANSI codepage.
 */
export function toCsv(sheet: ExportSheet): string {
  const lines: string[] = [];
  lines.push(sheet.columns.map((column) => escapeCsvCell(column.header)).join(','));
  for (const row of sheet.rows) {
    lines.push(sheet.columns.map((column) => escapeCsvCell(row[column.key])).join(','));
  }
  if (sheet.totals) {
    lines.push(sheet.columns.map((column) => escapeCsvCell(sheet.totals?.[column.key])).join(','));
  }
  return `﻿${lines.join('\r\n')}\r\n`;
}

/**
 * Money arrives from the API as an exact decimal string. Excel needs a real number to
 * format and total, so it is converted only here, at the very edge, where the value is
 * about to be displayed and never read back for further arithmetic.
 */
export function moneyForExport(value: string): number {
  return Number(value);
}
