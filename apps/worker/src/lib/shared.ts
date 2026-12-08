/**
 * Pure, dependency-free modules shared verbatim with the Express/Postgres API.
 *
 * Importing them (rather than copying) keeps date handling, error shapes and export
 * layouts identical on both deployment targets.
 */
export { addDays, daysInMonth, monthRange, yearRange, type IsoDate } from '../../../api/src/lib/date.js';
export { AppError } from '../../../api/src/lib/errors.js';
export { toCsv, moneyForExport, type ExportSheet } from '../../../api/src/lib/export-csv.js';
export * from '../../../api/src/lib/report-sheets.js';
