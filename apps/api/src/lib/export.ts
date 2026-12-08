import ExcelJS from 'exceljs';

import type { ExportSheet } from './export-csv.js';

export { moneyForExport, toCsv } from './export-csv.js';
export type { ExportColumn, ExportSheet } from './export-csv.js';

export async function toXlsx(sheet: ExportSheet): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Clinic Income Portal';
  workbook.created = new Date();

  // Excel limits worksheet names to 31 characters and forbids several punctuation marks.
  const safeTitle = sheet.title.replace(/[\\/*?:[\]]/g, ' ').slice(0, 31) || 'Report';
  const worksheet = workbook.addWorksheet(safeTitle);

  worksheet.columns = sheet.columns.map((column) => ({
    header: column.header,
    key: column.key,
    width: column.width ?? Math.max(12, column.header.length + 2),
  }));

  worksheet.getRow(1).font = { bold: true };
  worksheet.getRow(1).alignment = { vertical: 'middle' };

  for (const row of sheet.rows) {
    worksheet.addRow(row);
  }

  if (sheet.totals) {
    const totalRow = worksheet.addRow(sheet.totals);
    totalRow.font = { bold: true };
    totalRow.border = { top: { style: 'thin' } };
  }

  for (const column of sheet.columns) {
    if (!column.numeric) continue;
    const worksheetColumn = worksheet.getColumn(column.key);
    worksheetColumn.numFmt = '#,##0.00';
    worksheetColumn.alignment = { horizontal: 'right' };
  }

  worksheet.views = [{ state: 'frozen', ySplit: 1 }];

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
