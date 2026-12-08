import { Router, type Response } from 'express';
import type { ExportFormat } from '@clinic/shared';
import { annualQuerySchema, dailyReportQuerySchema, dashboardQuerySchema, monthQuerySchema } from '@clinic/shared';
import { getQuery, validateQuery } from '../middleware/validate.js';
import { getAnnualReport, getDashboardSummary, getMonthlyReport } from '../services/reports.js';
import { getDailyEntryView } from '../services/daily.js';
import { toCsv, toXlsx, type ExportSheet } from '../lib/export.js';
import {
  annualFilename,
  annualSheet,
  dailyFilename,
  dailySheet,
  monthlyFilename,
  monthlySheet,
} from '../lib/report-sheets.js';

export const reportsRouter = Router();

async function sendExport(
  res: Response,
  format: ExportFormat,
  sheet: ExportSheet,
  filenameBase: string,
): Promise<boolean> {
  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filenameBase}.csv"`);
    res.send(toCsv(sheet));
    return true;
  }
  if (format === 'xlsx') {
    const buffer = await toXlsx(sheet);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filenameBase}.xlsx"`);
    res.send(buffer);
    return true;
  }
  return false;
}

/* -------------------------------------------------------------------------- */
/* Dashboard                                                                   */
/* -------------------------------------------------------------------------- */

reportsRouter.get('/dashboard', validateQuery(dashboardQuerySchema), async (_req, res) => {
  const { clinicId, year, month } = getQuery<{ clinicId: number; year: number; month: number }>(res);
  res.json(await getDashboardSummary(clinicId, year, month));
});

/* -------------------------------------------------------------------------- */
/* Daily report                                                                */
/* -------------------------------------------------------------------------- */

reportsRouter.get('/daily', validateQuery(dailyReportQuerySchema), async (_req, res) => {
  const { clinicId, date, format } = getQuery<{
    clinicId: number;
    date: string;
    format: ExportFormat;
  }>(res);
  const view = await getDailyEntryView(clinicId, date);
  if (await sendExport(res, format, dailySheet(view, date), dailyFilename(view, date))) return;
  res.json(view);
});

/* -------------------------------------------------------------------------- */
/* Monthly report                                                              */
/* -------------------------------------------------------------------------- */

reportsRouter.get('/monthly', validateQuery(monthQuerySchema), async (_req, res) => {
  const { clinicId, year, month, format } = getQuery<{
    clinicId: number;
    year: number;
    month: number;
    format: ExportFormat;
  }>(res);
  const report = await getMonthlyReport(clinicId, year, month);
  if (await sendExport(res, format, monthlySheet(report), monthlyFilename(report))) return;
  res.json(report);
});

/* -------------------------------------------------------------------------- */
/* Annual report                                                               */
/* -------------------------------------------------------------------------- */

reportsRouter.get('/annual', validateQuery(annualQuerySchema), async (_req, res) => {
  const { clinicId, year, format } = getQuery<{
    clinicId: number;
    year: number;
    format: ExportFormat;
  }>(res);
  const report = await getAnnualReport(clinicId, year);
  if (await sendExport(res, format, annualSheet(report), annualFilename(report))) return;
  res.json(report);
});
