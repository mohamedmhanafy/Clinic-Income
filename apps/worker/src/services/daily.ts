import type {
  DailyActivityDto,
  DailyEntryViewDto,
  DailyLineDto,
  DailyUpsertInput,
} from '@clinic/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import {
  dailyActivities,
  dailyActivityLines,
  services,
  type DailyActivity,
  type DailyActivityLine,
  type Service,
} from '../db/schema.js';
import { lineTotal, toMoney, type Piastres } from '../lib/money.js';
import { AppError } from '../lib/shared.js';
import { findClinic } from './clinics.js';
import { getEffectivePrices, resolveFees } from './pricing.js';

/**
 * Service codes used only to build the flat examination/consultation convenience fields on
 * the response. Nothing in the write path depends on them.
 */
const EXAMINATION_CODE = 'EXAMINATION';
const CONSULTATION_CODE = 'CONSULTATION';

export function toLineDto(line: DailyActivityLine, service: Service): DailyLineDto {
  return {
    serviceId: line.serviceId,
    serviceCode: service.code,
    serviceNameEn: service.nameEn,
    serviceNameAr: service.nameAr,
    sortOrder: service.sortOrder,
    quantity: line.quantity,
    unitFee: toMoney(line.unitFee),
    lineTotal: toMoney(line.lineTotal),
  };
}

export function sortLines(lines: DailyLineDto[]): DailyLineDto[] {
  return [...lines].sort((a, b) => a.sortOrder - b.sortOrder || a.serviceId - b.serviceId);
}

export function projectFlatFields(lines: DailyLineDto[]) {
  const examination = lines.find((line) => line.serviceCode === EXAMINATION_CODE);
  const consultation = lines.find((line) => line.serviceCode === CONSULTATION_CODE);
  return {
    examinationCount: examination?.quantity ?? 0,
    examinationFeeApplied: examination?.unitFee ?? null,
    examinationIncome: examination?.lineTotal ?? '0.00',
    consultationCount: consultation?.quantity ?? 0,
    consultationFeeApplied: consultation?.unitFee ?? null,
    consultationIncome: consultation?.lineTotal ?? '0.00',
  };
}

function toDailyDto(
  activity: DailyActivity,
  clinicName: string,
  lines: DailyLineDto[],
): DailyActivityDto {
  const sorted = sortLines(lines);
  return {
    id: activity.id,
    clinicId: activity.clinicId,
    clinicName,
    date: activity.activityDate,
    note: activity.note,
    lines: sorted,
    totalDailyIncome: toMoney(activity.totalIncome),
    exists: true,
    ...projectFlatFields(sorted),
    createdAt: activity.createdAt,
    updatedAt: activity.updatedAt,
  };
}

function blankDailyDto(clinicId: number, clinicName: string, date: string): DailyActivityDto {
  return {
    id: null,
    clinicId,
    clinicName,
    date,
    note: null,
    lines: [],
    totalDailyIncome: '0.00',
    exists: false,
    ...projectFlatFields([]),
    createdAt: null,
    updatedAt: null,
  };
}

/** Lines of one activity with their service rows. */
async function linesFor(db: Db, activityId: number): Promise<DailyLineDto[]> {
  const rows = await db
    .select({ line: dailyActivityLines, service: services })
    .from(dailyActivityLines)
    .innerJoin(services, eq(services.id, dailyActivityLines.serviceId))
    .where(eq(dailyActivityLines.activityId, activityId));
  return rows.map((row) => toLineDto(row.line, row.service));
}

function findActivity(db: Db, clinicId: number, date: string) {
  return db.query.dailyActivities.findFirst({
    where: and(eq(dailyActivities.clinicId, clinicId), eq(dailyActivities.activityDate, date)),
  });
}

export async function getDailyEntryView(
  db: Db,
  clinicId: number,
  date: string,
): Promise<DailyEntryViewDto> {
  const clinic = await findClinic(db, clinicId);

  const [activity, effectivePrices] = await Promise.all([
    findActivity(db, clinicId, date),
    getEffectivePrices(db, clinicId, date),
  ]);

  return {
    activity: activity
      ? toDailyDto(activity, clinic.name, await linesFor(db, activity.id))
      : blankDailyDto(clinicId, clinic.name, date),
    effectivePrices,
  };
}

/**
 * Create or update the record for one clinic-day.
 *
 * Fee selection is identical to the Postgres API:
 *   - a line that already exists keeps the fee frozen onto it when first saved;
 *   - a new line reads the price schedule effective ON THE ACTIVITY DATE, never today;
 *   - reapplyPriceSchedule re-reads the schedule for that same date (the repair path).
 *
 * D1 has no interactive transactions, so all reads and fee resolution happen first and
 * every write is then sent as ONE atomic batch: the header upsert, removal of dropped
 * lines, and the line upserts either all apply or none do. The header is keyed on
 * (clinic, date) with ON CONFLICT, and lines find their header by that same key, so the
 * batch needs no id from an earlier statement and two concurrent saves of the same day
 * converge instead of colliding.
 */
export async function upsertDaily(
  db: Db,
  input: DailyUpsertInput,
  userId: number | null,
): Promise<DailyEntryViewDto> {
  const { clinicId, date, lines, note, reapplyPriceSchedule } = input;

  const clinic = await findClinic(db, clinicId);
  const existing = await findActivity(db, clinicId, date);
  const existingLines = existing
    ? await db.select().from(dailyActivityLines).where(eq(dailyActivityLines.activityId, existing.id))
    : [];

  if (!existing && clinic.status === 'INACTIVE') {
    throw AppError.badRequest(
      `${clinic.name} is inactive, so new income records cannot be added to it. Reactivate the clinic first.`,
    );
  }

  const requestedIds = lines.map((line) => line.serviceId);
  const serviceRows = await db.select().from(services).where(inArray(services.id, requestedIds));
  if (serviceRows.length !== requestedIds.length) {
    const known = new Set(serviceRows.map((service) => service.id));
    const missing = requestedIds.filter((id) => !known.has(id));
    throw AppError.badRequest(`Unknown service id(s): ${missing.join(', ')}.`);
  }

  const serviceById = new Map(serviceRows.map((service) => [service.id, service]));
  const priorByService = new Map(existingLines.map((line) => [line.serviceId, line]));

  const needScheduleFee = lines
    .filter((line) => reapplyPriceSchedule || !priorByService.has(line.serviceId))
    .map((line) => line.serviceId);
  const scheduleFees = await resolveFees(db, clinicId, needScheduleFee, date);

  const resolved = lines.map((line) => {
    const prior = priorByService.get(line.serviceId);
    const fee: Piastres | undefined =
      prior !== undefined && !reapplyPriceSchedule ? prior.unitFee : scheduleFees.get(line.serviceId);

    if (fee === undefined) {
      const service = serviceById.get(line.serviceId);
      throw AppError.unprocessable(
        `No fee is configured for ${service?.nameEn ?? 'this service'} at ${clinic.name} on ${date}. Add a price covering this date under Settings then Pricing, and save again.`,
      );
    }
    return {
      serviceId: line.serviceId,
      quantity: line.quantity,
      unitFee: fee,
      lineTotal: lineTotal(line.quantity, fee),
    };
  });

  const headerId = sql`(SELECT ${dailyActivities.id} FROM ${dailyActivities}
                         WHERE ${dailyActivities.clinicId} = ${clinicId}
                           AND ${dailyActivities.activityDate} = ${date})`;

  // Services omitted from the payload are removed from the day.
  const submitted = new Set(resolved.map((line) => line.serviceId));
  const removableIds = existingLines
    .filter((line) => !submitted.has(line.serviceId))
    .map((line) => line.id);

  const now = new Date().toISOString();
  await db.batch([
    db
      .insert(dailyActivities)
      .values({ clinicId, activityDate: date, note: note ?? null, createdBy: userId, updatedBy: userId })
      .onConflictDoUpdate({
        target: [dailyActivities.clinicId, dailyActivities.activityDate],
        set: { note: note ?? null, updatedBy: userId, updatedAt: now },
      }),
    ...(removableIds.length > 0
      ? [db.delete(dailyActivityLines).where(inArray(dailyActivityLines.id, removableIds))]
      : []),
    ...resolved.map((line) =>
      db
        .insert(dailyActivityLines)
        .values({
          activityId: headerId,
          serviceId: line.serviceId,
          quantity: line.quantity,
          unitFee: line.unitFee,
          lineTotal: line.lineTotal,
        })
        .onConflictDoUpdate({
          target: [dailyActivityLines.activityId, dailyActivityLines.serviceId],
          set: { quantity: line.quantity, unitFee: line.unitFee, lineTotal: line.lineTotal },
        }),
    ),
    // The header total is maintained by triggers over these lines, so it is never written
    // here and cannot disagree with the sum of what was just stored.
  ] as unknown as Parameters<Db['batch']>[0]);

  return getDailyEntryView(db, clinicId, date);
}

export async function deleteDaily(db: Db, id: number): Promise<void> {
  const existing = await db.query.dailyActivities.findFirst({ where: eq(dailyActivities.id, id) });
  if (!existing) throw AppError.notFound('Daily record not found.');
  await db.delete(dailyActivities).where(eq(dailyActivities.id, id));
}
