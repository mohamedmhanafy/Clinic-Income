import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import {
  annualQuerySchema,
  clinicCreateSchema,
  clinicUpdateSchema,
  dailyQuerySchema,
  dailyReportQuerySchema,
  dailyUpsertSchema,
  dashboardQuerySchema,
  effectivePriceQuerySchema,
  idSchema,
  monthQuerySchema,
  priceCreateSchema,
  priceScheduleChangeSchema,
  priceUpdateSchema,
  serviceCreateSchema,
  serviceUpdateSchema,
  type ExportFormat,
} from '@clinic/shared';
import type { AppEnv } from './env.js';
import { createDb } from './db/client.js';
import { errorResponse, parseBody, parseParams, parseQuery } from './lib/http.js';
import {
  annualFilename,
  annualSheet,
  dailyFilename,
  dailySheet,
  monthlyFilename,
  monthlySheet,
  toCsv,
  type ExportSheet,
} from './lib/shared.js';
import { createClinic, deleteClinic, getClinic, listClinics, updateClinic } from './services/clinics.js';
import { createService, deleteService, listServices, updateService } from './services/service-types.js';
import {
  createPrice,
  deletePrice,
  getEffectivePrices,
  listPrices,
  schedulePriceChange,
  updatePrice,
} from './services/pricing.js';
import { deleteDaily, getDailyEntryView, upsertDaily } from './services/daily.js';
import { getAnnualReport, getDashboardSummary, getMonthlyReport } from './services/reports.js';

/**
 * The Cloudflare counterpart of apps/api/src/app.ts: the same routes, the same request
 * validation (shared zod schemas) and the same response shapes, on Hono + D1.
 */

const idParams = z.object({ id: idSchema });
const includeInactive = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');
const clinicListQuery = z.object({ includeInactive });
const serviceListQuery = z.object({ clinicId: idSchema, includeInactive });

async function sendExport(
  c: Context<AppEnv>,
  format: ExportFormat,
  sheet: ExportSheet,
  filenameBase: string,
): Promise<Response | null> {
  if (format === 'csv') {
    return c.body(toCsv(sheet), 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filenameBase}.csv"`,
    });
  }
  if (format === 'xlsx') {
    // Loaded on demand: exceljs is large, and only this path needs it.
    const { toXlsx } = await import('../../api/src/lib/export.js');
    const buffer = await toXlsx(sheet);
    return c.body(new Uint8Array(buffer), 200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filenameBase}.xlsx"`,
    });
  }
  return null;
}

export function createApp() {
  const app = new Hono<AppEnv>().basePath('/api');

  app.use('*', async (c, next) => {
    const origins = c.env.CORS_ORIGIN?.split(',').map((origin) => origin.trim()).filter(Boolean);
    if (origins && origins.length > 0) {
      return cors({ origin: origins, credentials: true })(c, next);
    }
    return next();
  });

  // Request context. userId is the authentication seam: null until real users exist.
  app.use('*', async (c, next) => {
    c.set('db', createDb(c.env.DB));
    c.set('userId', null);
    await next();
  });

  app.onError((error, c) => errorResponse(c, error));
  app.notFound((c) => c.json({ error: { code: 'NOT_FOUND', message: 'Endpoint not found.' } }, 404));

  app.get('/health', (c) => c.json({ status: 'ok', currency: c.env.CURRENCY_CODE ?? 'EGP' }));

  app.get('/dashboard/summary', async (c) => {
    const { clinicId, year, month } = parseQuery(c, dashboardQuerySchema);
    return c.json(await getDashboardSummary(c.var.db, clinicId, year, month));
  });

  /* Clinics ---------------------------------------------------------------- */

  app.get('/clinics', async (c) => {
    const query = parseQuery(c, clinicListQuery);
    return c.json(await listClinics(c.var.db, query.includeInactive));
  });
  app.post('/clinics', async (c) => {
    return c.json(await createClinic(c.var.db, await parseBody(c, clinicCreateSchema)), 201);
  });
  app.get('/clinics/:id', async (c) => {
    return c.json(await getClinic(c.var.db, parseParams(c, idParams).id));
  });
  app.patch('/clinics/:id', async (c) => {
    const { id } = parseParams(c, idParams);
    return c.json(await updateClinic(c.var.db, id, await parseBody(c, clinicUpdateSchema)));
  });
  app.delete('/clinics/:id', async (c) => {
    await deleteClinic(c.var.db, parseParams(c, idParams).id);
    return c.body(null, 204);
  });

  /* Pricing, nested under its clinic ---------------------------------------- */

  app.get('/clinics/:id/prices', async (c) => {
    const { id } = parseParams(c, idParams);
    await getClinic(c.var.db, id);
    return c.json(await listPrices(c.var.db, id));
  });
  app.post('/clinics/:id/prices', async (c) => {
    const { id } = parseParams(c, idParams);
    const body = await parseBody(c, priceCreateSchema);
    await getClinic(c.var.db, id);
    return c.json(await createPrice(c.var.db, id, body), 201);
  });
  app.post('/clinics/:id/prices/schedule-change', async (c) => {
    const { id } = parseParams(c, idParams);
    const body = await parseBody(c, priceScheduleChangeSchema);
    await getClinic(c.var.db, id);
    return c.json(await schedulePriceChange(c.var.db, id, body), 201);
  });

  app.get('/prices/effective', async (c) => {
    const { clinicId, date } = parseQuery(c, effectivePriceQuerySchema);
    return c.json(await getEffectivePrices(c.var.db, clinicId, date));
  });
  app.patch('/prices/:id', async (c) => {
    const { id } = parseParams(c, idParams);
    return c.json(await updatePrice(c.var.db, id, await parseBody(c, priceUpdateSchema)));
  });
  app.delete('/prices/:id', async (c) => {
    await deletePrice(c.var.db, parseParams(c, idParams).id);
    return c.body(null, 204);
  });

  /* Services ----------------------------------------------------------------- */

  app.get('/services', async (c) => {
    const { clinicId, includeInactive: all } = parseQuery(c, serviceListQuery);
    return c.json(await listServices(c.var.db, clinicId, all));
  });
  app.post('/services', async (c) => {
    return c.json(await createService(c.var.db, await parseBody(c, serviceCreateSchema)), 201);
  });
  app.patch('/services/:id', async (c) => {
    const { id } = parseParams(c, idParams);
    return c.json(await updateService(c.var.db, id, await parseBody(c, serviceUpdateSchema)));
  });
  app.delete('/services/:id', async (c) => {
    await deleteService(c.var.db, parseParams(c, idParams).id);
    return c.body(null, 204);
  });

  /* Daily -------------------------------------------------------------------- */

  app.get('/daily', async (c) => {
    const { clinicId, date } = parseQuery(c, dailyQuerySchema);
    return c.json(await getDailyEntryView(c.var.db, clinicId, date));
  });
  // PUT, not POST: the record is identified by (clinic, date), so this is an idempotent upsert.
  app.put('/daily', async (c) => {
    const body = await parseBody(c, dailyUpsertSchema);
    return c.json(await upsertDaily(c.var.db, body, c.var.userId));
  });
  app.delete('/daily/:id', async (c) => {
    await deleteDaily(c.var.db, parseParams(c, idParams).id);
    return c.body(null, 204);
  });

  /* Reports ------------------------------------------------------------------ */

  app.get('/reports/dashboard', async (c) => {
    const { clinicId, year, month } = parseQuery(c, dashboardQuerySchema);
    return c.json(await getDashboardSummary(c.var.db, clinicId, year, month));
  });
  app.get('/reports/daily', async (c) => {
    const { clinicId, date, format } = parseQuery(c, dailyReportQuerySchema);
    const view = await getDailyEntryView(c.var.db, clinicId, date);
    return (
      (await sendExport(c, format, dailySheet(view, date), dailyFilename(view, date))) ?? c.json(view)
    );
  });
  app.get('/reports/monthly', async (c) => {
    const { clinicId, year, month, format } = parseQuery(c, monthQuerySchema);
    const report = await getMonthlyReport(c.var.db, clinicId, year, month);
    return (
      (await sendExport(c, format, monthlySheet(report), monthlyFilename(report))) ?? c.json(report)
    );
  });
  app.get('/reports/annual', async (c) => {
    const { clinicId, year, format } = parseQuery(c, annualQuerySchema);
    const report = await getAnnualReport(c.var.db, clinicId, year);
    return (
      (await sendExport(c, format, annualSheet(report), annualFilename(report))) ?? c.json(report)
    );
  });

  return app;
}
