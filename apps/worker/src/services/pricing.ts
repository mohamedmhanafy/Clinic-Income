import type {
  EffectivePriceDto,
  PriceCreateInput,
  PriceDto,
  PriceScheduleChangeInput,
  PriceUpdateInput,
} from '@clinic/shared';
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, lte, or } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { clinicPrices, services, type ClinicPrice, type Service } from '../db/schema.js';
import { toMoney, toPiastres, type Piastres } from '../lib/money.js';
import { addDays, AppError } from '../lib/shared.js';

function toPriceDto(row: ClinicPrice, service: Service): PriceDto {
  return {
    id: row.id,
    clinicId: row.clinicId,
    serviceId: row.serviceId,
    serviceCode: service.code,
    serviceNameEn: service.nameEn,
    serviceNameAr: service.nameAr,
    fee: toMoney(row.fee),
    effectiveFrom: row.effectiveFrom,
    effectiveTo: row.effectiveTo,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Periods covering `date`. Dates are 'YYYY-MM-DD' text, so string comparison is date order. */
function coversDate(date: string) {
  return and(
    lte(clinicPrices.effectiveFrom, date),
    or(isNull(clinicPrices.effectiveTo), gte(clinicPrices.effectiveTo, date)),
  );
}

async function priceWithService(db: Db, priceId: number): Promise<PriceDto> {
  const [row] = await db
    .select({ price: clinicPrices, service: services })
    .from(clinicPrices)
    .innerJoin(services, eq(services.id, clinicPrices.serviceId))
    .where(eq(clinicPrices.id, priceId));
  if (!row) throw AppError.notFound('Price not found.');
  return toPriceDto(row.price, row.service);
}

export async function listPrices(db: Db, clinicId: number): Promise<PriceDto[]> {
  const rows = await db
    .select({ price: clinicPrices, service: services })
    .from(clinicPrices)
    .innerJoin(services, eq(services.id, clinicPrices.serviceId))
    .where(eq(clinicPrices.clinicId, clinicId))
    .orderBy(desc(clinicPrices.effectiveFrom), asc(clinicPrices.serviceId));
  return rows.map((row) => toPriceDto(row.price, row.service));
}

export async function createPrice(
  db: Db,
  clinicId: number,
  input: PriceCreateInput,
): Promise<PriceDto> {
  const [row] = await db
    .insert(clinicPrices)
    .values({
      clinicId,
      serviceId: input.serviceId,
      fee: toPiastres(input.fee),
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo ?? null,
    })
    .returning();
  return priceWithService(db, row!.id);
}

export async function updatePrice(
  db: Db,
  priceId: number,
  input: PriceUpdateInput,
): Promise<PriceDto> {
  const existing = await db.query.clinicPrices.findFirst({ where: eq(clinicPrices.id, priceId) });
  if (!existing) throw AppError.notFound('Price not found.');

  await db
    .update(clinicPrices)
    .set({
      ...(input.fee !== undefined ? { fee: toPiastres(input.fee) } : {}),
      ...(input.effectiveFrom !== undefined ? { effectiveFrom: input.effectiveFrom } : {}),
      ...(input.effectiveTo !== undefined ? { effectiveTo: input.effectiveTo ?? null } : {}),
    })
    .where(eq(clinicPrices.id, priceId));
  return priceWithService(db, priceId);
}

export async function deletePrice(db: Db, priceId: number): Promise<void> {
  const existing = await db.query.clinicPrices.findFirst({ where: eq(clinicPrices.id, priceId) });
  if (!existing) throw AppError.notFound('Price not found.');
  await db.delete(clinicPrices).where(eq(clinicPrices.id, priceId));
}

/**
 * The fee for each of `serviceIds` at one clinic on one date. A service with no covering
 * period is absent from the map; callers must treat that as an error rather than falling
 * back to zero or to today's price. The overlap trigger guarantees at most one match each.
 */
export async function resolveFees(
  db: Db,
  clinicId: number,
  serviceIds: number[],
  date: string,
): Promise<Map<number, Piastres>> {
  if (serviceIds.length === 0) return new Map();
  const rows = await db
    .select({ serviceId: clinicPrices.serviceId, fee: clinicPrices.fee })
    .from(clinicPrices)
    .where(
      and(
        eq(clinicPrices.clinicId, clinicId),
        inArray(clinicPrices.serviceId, serviceIds),
        coversDate(date),
      ),
    );
  return new Map(rows.map((row) => [row.serviceId, row.fee]));
}

/** Every active service with the fee applicable at this clinic on this date. */
export async function getEffectivePrices(
  db: Db,
  clinicId: number,
  date: string,
): Promise<EffectivePriceDto[]> {
  const [serviceRows, prices] = await Promise.all([
    db
      .select()
      .from(services)
      .where(and(eq(services.clinicId, clinicId), eq(services.status, 'ACTIVE')))
      .orderBy(asc(services.sortOrder), asc(services.id)),
    db
      .select()
      .from(clinicPrices)
      .where(and(eq(clinicPrices.clinicId, clinicId), coversDate(date))),
  ]);

  const byService = new Map(prices.map((price) => [price.serviceId, price]));

  return serviceRows.map((service) => {
    const price = byService.get(service.id);
    return {
      serviceId: service.id,
      serviceCode: service.code,
      serviceNameEn: service.nameEn,
      serviceNameAr: service.nameAr,
      sortOrder: service.sortOrder,
      fee: price ? toMoney(price.fee) : null,
      priceId: price?.id ?? null,
      effectiveFrom: price?.effectiveFrom ?? null,
      effectiveTo: price?.effectiveTo ?? null,
    };
  });
}

/**
 * Schedule a fee change from a date, keeping the price timeline contiguous and
 * non-overlapping:
 *
 *   before   300 |2026-01-01 ............. open-ended|
 *   after    300 |2026-01-01 .. 2026-12-31| 350 |2027-01-01 .. open-ended|
 *
 * The old row is not re-priced - it simply stops the day before - so every stored income
 * figure for the earlier period remains exactly as it was.
 *
 * D1 has no interactive transactions, so the reads happen first and the writes are sent
 * as one atomic batch. The batch runs its statements in order, so the running period is
 * closed before the new one is inserted and the overlap trigger sees a consistent state.
 * If another request changes the timeline in between, the trigger rejects the batch.
 */
export async function schedulePriceChange(
  db: Db,
  clinicId: number,
  input: PriceScheduleChangeInput,
): Promise<PriceDto> {
  const { serviceId, effectiveFrom } = input;
  const fee = toPiastres(input.fee);
  const sameService = and(eq(clinicPrices.clinicId, clinicId), eq(clinicPrices.serviceId, serviceId));

  // A period that already starts on exactly this date is a correction, not a new period.
  const sameStart = await db.query.clinicPrices.findFirst({
    where: and(sameService, eq(clinicPrices.effectiveFrom, effectiveFrom)),
  });
  if (sameStart) {
    await db.update(clinicPrices).set({ fee }).where(eq(clinicPrices.id, sameStart.id));
    return priceWithService(db, sameStart.id);
  }

  const [running, next] = await Promise.all([
    // The period running on the day the change takes effect.
    db.query.clinicPrices.findFirst({
      where: and(
        sameService,
        lt(clinicPrices.effectiveFrom, effectiveFrom),
        or(isNull(clinicPrices.effectiveTo), gte(clinicPrices.effectiveTo, effectiveFrom)),
      ),
    }),
    // A later period, if any: the new one stops the day before it begins.
    db.query.clinicPrices.findFirst({
      where: and(sameService, gt(clinicPrices.effectiveFrom, effectiveFrom)),
      orderBy: asc(clinicPrices.effectiveFrom),
    }),
  ]);

  const insert = db
    .insert(clinicPrices)
    .values({
      clinicId,
      serviceId,
      fee,
      effectiveFrom,
      effectiveTo: next ? addDays(next.effectiveFrom, -1) : null,
    })
    .returning({ id: clinicPrices.id });

  let createdId: number | undefined;
  if (running) {
    const [, inserted] = await db.batch([
      db
        .update(clinicPrices)
        .set({ effectiveTo: addDays(effectiveFrom, -1) })
        .where(eq(clinicPrices.id, running.id)),
      insert,
    ]);
    createdId = inserted[0]?.id;
  } else {
    const [inserted] = await insert;
    createdId = inserted?.id;
  }

  return priceWithService(db, createdId!);
}
