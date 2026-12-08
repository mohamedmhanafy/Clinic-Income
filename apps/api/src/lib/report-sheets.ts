import type { AnnualReportDto, DailyEntryViewDto, MonthlyReportDto } from '@clinic/shared';
import { moneyForExport, type ExportSheet } from './export-csv.js';

/**
 * Report -> export-sheet layouts.
 *
 * Pure functions with no framework or database dependency, shared by the Express/Postgres
 * API and the Cloudflare/D1 worker so both produce byte-identical CSV and XLSX files.
 */

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function monthName(month: number): string {
  return MONTH_NAMES[month - 1] ?? String(month);
}

export function dailySheet(view: DailyEntryViewDto, date: string): ExportSheet {
  return {
    title: `${view.activity.clinicName} ${date}`,
    columns: [
      { header: 'Service', key: 'service', width: 24 },
      { header: 'Count', key: 'count', width: 10 },
      { header: 'Fee applied', key: 'fee', width: 14, numeric: true },
      { header: 'Income', key: 'income', width: 16, numeric: true },
    ],
    rows: view.activity.lines.map((line) => ({
      service: line.serviceNameEn,
      count: line.quantity,
      fee: moneyForExport(line.unitFee),
      income: moneyForExport(line.lineTotal),
    })),
    totals: {
      service: 'Total',
      count: view.activity.lines.reduce((sum, line) => sum + line.quantity, 0),
      fee: '',
      income: moneyForExport(view.activity.totalDailyIncome),
    },
  };
}

export function dailyFilename(view: DailyEntryViewDto, date: string): string {
  return `daily-${view.activity.clinicName}-${date}`.replace(/\s+/g, '-');
}

export function monthlySheet(report: MonthlyReportDto): ExportSheet {
  const serviceColumns = report.byService.map((service) => ({
    header: service.serviceNameEn,
    key: `service_${service.serviceId}`,
    width: 16,
    numeric: true,
  }));

  return {
    title: `${report.clinicName} ${monthName(report.month)} ${report.year}`,
    columns: [
      { header: 'Date', key: 'date', width: 14 },
      ...serviceColumns,
      { header: 'Daily total', key: 'total', width: 16, numeric: true },
    ],
    rows: report.rows.map((row) => {
      const record: Record<string, string | number> = {
        date: row.date,
        total: moneyForExport(row.totalDailyIncome),
      };
      for (const service of report.byService) {
        const line = row.lines.find((item) => item.serviceId === service.serviceId);
        record[`service_${service.serviceId}`] = moneyForExport(line?.lineTotal ?? '0.00');
      }
      return record;
    }),
    totals: (() => {
      const record: Record<string, string | number> = {
        date: 'Total',
        total: moneyForExport(report.totals.totalIncome),
      };
      for (const service of report.byService) {
        record[`service_${service.serviceId}`] = moneyForExport(service.income);
      }
      return record;
    })(),
  };
}

export function monthlyFilename(report: MonthlyReportDto): string {
  return `monthly-${report.clinicName}-${report.year}-${String(report.month).padStart(2, '0')}`.replace(
    /\s+/g,
    '-',
  );
}

export function annualSheet(report: AnnualReportDto): ExportSheet {
  const serviceColumns = report.services.map((service) => ({
    header: service.serviceNameEn,
    key: `service_${service.serviceId}`,
    width: 16,
    numeric: true,
  }));

  return {
    title: `${report.clinicName} annual income ${report.year}`,
    columns: [
      { header: 'Month', key: 'month', width: 14 },
      ...serviceColumns,
      { header: 'Total', key: 'total', width: 18, numeric: true },
    ],
    rows: report.rows.map((row) => {
      const record: Record<string, string | number> = {
        month: monthName(row.month),
        total: moneyForExport(row.total),
      };
      for (const service of report.services) {
        record[`service_${service.serviceId}`] = moneyForExport(
          row.byService[String(service.serviceId)] ?? '0.00',
        );
      }
      return record;
    }),
    totals: (() => {
      const record: Record<string, string | number> = {
        month: 'Total',
        total: moneyForExport(report.totals.total),
      };
      for (const service of report.services) {
        record[`service_${service.serviceId}`] = moneyForExport(
          report.totals.byService[String(service.serviceId)] ?? '0.00',
        );
      }
      return record;
    })(),
  };
}

export function annualFilename(report: AnnualReportDto): string {
  return `annual-income-${report.year}`;
}
