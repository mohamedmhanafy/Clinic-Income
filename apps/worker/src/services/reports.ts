import type {
  AnnualReportDto,
  DashboardSummaryDto,
  DailyLineDto,
  MonthlyReportDto,
  MonthlyReportRowDto,
} from '@clinic/shared';
import { and, asc, between, eq, gt } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { dailyActivities, dailyActivityLines, services } from '../db/schema.js';
import { toMoney, type Piastres } from '../lib/money.js';
import { monthRange, yearRange } from '../lib/shared.js';
import { findClinic } from './clinics.js';
import { sortLines, toLineDto } from './daily.js';

/**
 * Reporting.
 *
 * Every aggregate is computed by the database with SUM/GROUP BY over stored rows, never by
 * re-pricing. Money columns are integer piastres, so SQLite's SUM is exact. Dates are
 * 'YYYY-MM-DD' text, so BETWEEN on them is a correct date-range test.
 */

const EXAMINATION_CODE = 'EXAMINATION';
const CONSULTATION_CODE = 'CONSULTATION';

interface ServiceTotalRow {
  service_id: number;
  code: string;
  name_en: string;
  name_ar: string;
  sort_order: number;
  status: string;
  quantity: number;
  income: Piastres;
}

/** Per-service totals for one clinic over an inclusive date range. */
function serviceTotals(db: Db, clinicId: number, from: string, to: string) {
  // Every service is listed even when it has no activity in the period, so a report never
  // silently omits a service that simply had a quiet month.
  return db.all<ServiceTotalRow>(sql`
    SELECT s.id                            AS service_id,
           s.code                          AS code,
           s.name_en                       AS name_en,
           s.name_ar                       AS name_ar,
           s.sort_order                    AS sort_order,
           s.status                        AS status,
           COALESCE(SUM(pl.quantity), 0)   AS quantity,
           COALESCE(SUM(pl.line_total), 0) AS income
      FROM services s
      LEFT JOIN (
             SELECT l.service_id, l.quantity, l.line_total
               FROM daily_activity_lines l
               JOIN daily_activities a ON a.id = l.activity_id
              WHERE a.clinic_id = ${clinicId}
                AND a.activity_date BETWEEN ${from} AND ${to}
           ) pl ON pl.service_id = s.id
     WHERE s.clinic_id = ${clinicId}
     GROUP BY s.id, s.code, s.name_en, s.name_ar, s.sort_order, s.status
     ORDER BY s.sort_order, s.id
  `);
}

/**
 * Working days: dates on which the clinic actually recorded activity. A day saved with all
 * counts at zero (clinic closed) is stored but does not count as a working day.
 */
async function countWorkingDays(db: Db, clinicId: number, from: string, to: string) {
  const rows = await db.all<{ working_days: number }>(sql`
    SELECT COUNT(*) AS working_days
      FROM (
        SELECT a.id
          FROM daily_activities a
          JOIN daily_activity_lines l ON l.activity_id = a.id
         WHERE a.clinic_id = ${clinicId}
           AND a.activity_date BETWEEN ${from} AND ${to}
         GROUP BY a.id
        HAVING SUM(l.quantity) > 0
      ) active_days
  `);
  return rows[0]?.working_days ?? 0;
}

async function totalIncome(db: Db, clinicId: number, from: string, to: string): Promise<Piastres> {
  const rows = await db.all<{ total: Piastres }>(sql`
    SELECT COALESCE(SUM(a.total_income), 0) AS total
      FROM daily_activities a
     WHERE a.clinic_id = ${clinicId}
       AND a.activity_date BETWEEN ${from} AND ${to}
  `);
  return rows[0]?.total ?? 0;
}

function pickByCode(rows: ServiceTotalRow[], code: string) {
  return rows.find((row) => row.code === code);
}

function byServiceDto(row: ServiceTotalRow) {
  return {
    serviceId: row.service_id,
    serviceCode: row.code,
    serviceNameEn: row.name_en,
    serviceNameAr: row.name_ar,
    quantity: row.quantity,
    income: toMoney(row.income),
  };
}

export async function getDashboardSummary(
  db: Db,
  clinicId: number,
  year: number,
  month: number,
): Promise<DashboardSummaryDto> {
  const clinic = await findClinic(db, clinicId);
  const { from, to } = monthRange(year, month);

  const [totals, workingDays, total] = await Promise.all([
    serviceTotals(db, clinicId, from, to),
    countWorkingDays(db, clinicId, from, to),
    totalIncome(db, clinicId, from, to),
  ]);

  const examination = pickByCode(totals, EXAMINATION_CODE);
  const consultation = pickByCode(totals, CONSULTATION_CODE);

  return {
    clinicId,
    clinicName: clinic.name,
    year,
    month,
    totalIncome: toMoney(total),
    examinationIncome: toMoney(examination?.income ?? 0),
    consultationIncome: toMoney(consultation?.income ?? 0),
    examinationCount: examination?.quantity ?? 0,
    consultationCount: consultation?.quantity ?? 0,
    workingDays,
    byService: totals.filter((row) => row.status === 'ACTIVE').map(byServiceDto),
  };
}

export async function getMonthlyReport(
  db: Db,
  clinicId: number,
  year: number,
  month: number,
): Promise<MonthlyReportDto> {
  const clinic = await findClinic(db, clinicId);
  const { from, to } = monthRange(year, month);

  // Zero-income days carry no useful information and are excluded, as on the Postgres API.
  const inMonth = and(
    eq(dailyActivities.clinicId, clinicId),
    between(dailyActivities.activityDate, from, to),
    gt(dailyActivities.totalIncome, 0),
  );

  const [activities, lineRows, totals, workingDays, total] = await Promise.all([
    db.select().from(dailyActivities).where(inMonth).orderBy(asc(dailyActivities.activityDate)),
    // One query for every line in the month, rather than one per day.
    db
      .select({ line: dailyActivityLines, service: services })
      .from(dailyActivityLines)
      .innerJoin(dailyActivities, eq(dailyActivities.id, dailyActivityLines.activityId))
      .innerJoin(services, eq(services.id, dailyActivityLines.serviceId))
      .where(inMonth),
    serviceTotals(db, clinicId, from, to),
    countWorkingDays(db, clinicId, from, to),
    totalIncome(db, clinicId, from, to),
  ]);

  const linesByActivity = new Map<number, DailyLineDto[]>();
  for (const { line, service } of lineRows) {
    const list = linesByActivity.get(line.activityId) ?? [];
    list.push(toLineDto(line, service));
    linesByActivity.set(line.activityId, list);
  }

  const rows: MonthlyReportRowDto[] = activities.map((activity) => {
    const lines = sortLines(linesByActivity.get(activity.id) ?? []);
    const examination = lines.find((line) => line.serviceCode === EXAMINATION_CODE);
    const consultation = lines.find((line) => line.serviceCode === CONSULTATION_CODE);
    const date = activity.activityDate;
    return {
      date,
      dayOfMonth: Number(date.slice(8, 10)),
      examinationCount: examination?.quantity ?? 0,
      examinationIncome: examination?.lineTotal ?? '0.00',
      consultationCount: consultation?.quantity ?? 0,
      consultationIncome: consultation?.lineTotal ?? '0.00',
      totalDailyIncome: toMoney(activity.totalIncome),
      lines,
    };
  });

  const examinationTotal = pickByCode(totals, EXAMINATION_CODE);
  const consultationTotal = pickByCode(totals, CONSULTATION_CODE);

  return {
    clinicId,
    clinicName: clinic.name,
    year,
    month,
    rows,
    totals: {
      examinationCount: examinationTotal?.quantity ?? 0,
      examinationIncome: toMoney(examinationTotal?.income ?? 0),
      consultationCount: consultationTotal?.quantity ?? 0,
      consultationIncome: toMoney(consultationTotal?.income ?? 0),
      totalIncome: toMoney(total),
      workingDays,
    },
    byService: totals.map(byServiceDto),
  };
}

interface AnnualRawRow {
  service_id: number;
  month: number;
  income: Piastres;
}

export async function getAnnualReport(
  db: Db,
  clinicId: number,
  year: number,
): Promise<AnnualReportDto> {
  const clinic = await findClinic(db, clinicId);
  const { from, to } = yearRange(year);

  const [serviceRows, raw] = await Promise.all([
    db
      .select()
      .from(services)
      .where(eq(services.clinicId, clinicId))
      .orderBy(asc(services.sortOrder), asc(services.id)),
    db.all<AnnualRawRow>(sql`
      SELECT l.service_id                                   AS service_id,
             CAST(substr(a.activity_date, 6, 2) AS INTEGER) AS month,
             COALESCE(SUM(l.line_total), 0)                 AS income
        FROM daily_activities a
        JOIN daily_activity_lines l ON l.activity_id = a.id
       WHERE a.clinic_id = ${clinicId}
         AND a.activity_date BETWEEN ${from} AND ${to}
       GROUP BY l.service_id, month
       ORDER BY month
    `),
  ]);

  const lookup = new Map<string, Piastres>();
  for (const row of raw) lookup.set(`${row.month}:${row.service_id}`, row.income);

  const serviceTotalsMap = new Map<number, Piastres>();
  const rows = Array.from({ length: 12 }, (_, index) => {
    const month = index + 1;
    const byService: Record<string, string> = {};
    let monthTotal = 0;
    for (const service of serviceRows) {
      const income = lookup.get(`${month}:${service.id}`) ?? 0;
      byService[String(service.id)] = toMoney(income);
      monthTotal += income;
      serviceTotalsMap.set(service.id, (serviceTotalsMap.get(service.id) ?? 0) + income);
    }
    return { month, byService, total: toMoney(monthTotal) };
  });

  const totalsByService: Record<string, string> = {};
  let grandTotal = 0;
  for (const service of serviceRows) {
    const value = serviceTotalsMap.get(service.id) ?? 0;
    totalsByService[String(service.id)] = toMoney(value);
    grandTotal += value;
  }

  return {
    clinicId,
    clinicName: clinic.name,
    year,
    services: serviceRows.map((service) => ({
      serviceId: service.id,
      serviceCode: service.code,
      serviceNameEn: service.nameEn,
      serviceNameAr: service.nameAr,
    })),
    rows,
    totals: { byService: totalsByService, total: toMoney(grandTotal) },
  };
}
