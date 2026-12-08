import type { ServiceCreateInput, ServiceDto, ServiceUpdateInput } from '@clinic/shared';
import { and, asc, count, eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { clinicPrices, dailyActivityLines, services, type Service } from '../db/schema.js';
import { AppError } from '../lib/shared.js';

/**
 * Service types (Examination, Consultation, and anything added later). These are data, not
 * code: adding Follow-up or Procedure is a row here plus a price per clinic.
 */

function toServiceDto(service: Service): ServiceDto {
  return {
    id: service.id,
    clinicId: service.clinicId,
    code: service.code,
    nameEn: service.nameEn,
    nameAr: service.nameAr,
    status: service.status,
    sortOrder: service.sortOrder,
    createdAt: service.createdAt,
    updatedAt: service.updatedAt,
  };
}

async function findService(db: Db, id: number): Promise<Service> {
  const service = await db.query.services.findFirst({ where: eq(services.id, id) });
  if (!service) throw AppError.notFound('Service not found.');
  return service;
}

export async function listServices(
  db: Db,
  clinicId: number,
  includeInactive = false,
): Promise<ServiceDto[]> {
  const rows = await db
    .select()
    .from(services)
    .where(
      and(eq(services.clinicId, clinicId), includeInactive ? undefined : eq(services.status, 'ACTIVE')),
    )
    .orderBy(asc(services.sortOrder), asc(services.id));
  return rows.map(toServiceDto);
}

export async function createService(db: Db, input: ServiceCreateInput): Promise<ServiceDto> {
  const clash = await db.query.services.findFirst({
    where: and(eq(services.clinicId, input.clinicId), eq(services.code, input.code)),
  });
  if (clash) {
    throw AppError.conflict(`A service with code "${input.code}" already exists for this clinic.`);
  }

  const [service] = await db
    .insert(services)
    .values({
      clinicId: input.clinicId,
      code: input.code,
      nameEn: input.nameEn,
      nameAr: input.nameAr,
      status: input.status,
      sortOrder: input.sortOrder,
    })
    .returning();
  return toServiceDto(service!);
}

export async function updateService(
  db: Db,
  id: number,
  input: ServiceUpdateInput,
): Promise<ServiceDto> {
  await findService(db, id);
  const [service] = await db
    .update(services)
    .set({
      ...(input.nameEn !== undefined ? { nameEn: input.nameEn } : {}),
      ...(input.nameAr !== undefined ? { nameAr: input.nameAr } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
    })
    .where(eq(services.id, id))
    .returning();
  return toServiceDto(service!);
}

export async function deleteService(db: Db, id: number): Promise<void> {
  const existing = await findService(db, id);

  const [usage] = await db
    .select({ lines: count() })
    .from(dailyActivityLines)
    .where(eq(dailyActivityLines.serviceId, id));
  if ((usage?.lines ?? 0) > 0) {
    throw AppError.conflict(
      `"${existing.nameEn}" cannot be deleted because it has recorded income entries. ` +
        'Set it to Inactive to hide it from the entry form instead.',
    );
  }

  try {
    // One atomic batch: the price rows and the service go together or not at all.
    await db.batch([
      db.delete(clinicPrices).where(eq(clinicPrices.serviceId, id)),
      db.delete(services).where(eq(services.id, id)),
    ]);
  } catch (error) {
    console.error('[deleteService] batch failed:', error);
    throw AppError.conflict(
      `"${existing.nameEn}" cannot be deleted. It may still have dependent records.`,
    );
  }
}
