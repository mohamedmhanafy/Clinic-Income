import type { ClinicCreateInput, ClinicDto, ClinicUpdateInput } from '@clinic/shared';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import {
  clinicPrices,
  clinics,
  dailyActivities,
  dailyActivityLines,
  services,
  type Clinic,
} from '../db/schema.js';
import { AppError } from '../lib/shared.js';

function toClinicDto(clinic: Clinic): ClinicDto {
  return {
    id: clinic.id,
    name: clinic.name,
    status: clinic.status,
    createdAt: clinic.createdAt,
    updatedAt: clinic.updatedAt,
  };
}

export async function findClinic(db: Db, id: number): Promise<Clinic> {
  const clinic = await db.query.clinics.findFirst({ where: eq(clinics.id, id) });
  if (!clinic) throw AppError.notFound('Clinic not found.');
  return clinic;
}

export async function listClinics(db: Db, includeInactive = false): Promise<ClinicDto[]> {
  const rows = await db
    .select()
    .from(clinics)
    .where(includeInactive ? undefined : eq(clinics.status, 'ACTIVE'))
    .orderBy(asc(clinics.name));
  return rows.map(toClinicDto);
}

export async function getClinic(db: Db, id: number): Promise<ClinicDto> {
  return toClinicDto(await findClinic(db, id));
}

/**
 * The unique index enforces exact-name uniqueness. This adds a case-insensitive check so
 * "Rodayna" and "rodayna" cannot both exist. (SQLite's lower() folds ASCII only, which
 * covers the case that matters: Arabic script has no letter case.)
 */
async function assertNameAvailable(db: Db, name: string, excludeId?: number): Promise<void> {
  const clash = await db.query.clinics.findFirst({
    where: and(
      sql`lower(${clinics.name}) = lower(${name})`,
      excludeId ? ne(clinics.id, excludeId) : undefined,
    ),
  });
  if (clash) throw AppError.conflict(`A clinic named "${clash.name}" already exists.`);
}

export async function createClinic(db: Db, input: ClinicCreateInput): Promise<ClinicDto> {
  await assertNameAvailable(db, input.name);
  const [clinic] = await db
    .insert(clinics)
    .values({ name: input.name, status: input.status })
    .returning();
  return toClinicDto(clinic!);
}

export async function updateClinic(
  db: Db,
  id: number,
  input: ClinicUpdateInput,
): Promise<ClinicDto> {
  await findClinic(db, id);
  if (input.name !== undefined) await assertNameAvailable(db, input.name, id);

  const [clinic] = await db
    .update(clinics)
    .set({
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
    })
    .where(eq(clinics.id, id))
    .returning();
  return toClinicDto(clinic!);
}

/**
 * Deletes a clinic and everything recorded against it, as the Postgres cascade does.
 *
 * The children are removed explicitly, leaf first, in one atomic batch: relying on SQLite's
 * cascade order alongside the RESTRICT keys on services would make the outcome depend on
 * the order SQLite happens to visit the tables in.
 */
export async function deleteClinic(db: Db, id: number): Promise<void> {
  await findClinic(db, id);
  const activityIds = db
    .select({ id: dailyActivities.id })
    .from(dailyActivities)
    .where(eq(dailyActivities.clinicId, id));

  await db.batch([
    db.delete(dailyActivityLines).where(sql`${dailyActivityLines.activityId} IN ${activityIds}`),
    db.delete(dailyActivities).where(eq(dailyActivities.clinicId, id)),
    db.delete(clinicPrices).where(eq(clinicPrices.clinicId, id)),
    db.delete(services).where(eq(services.clinicId, id)),
    db.delete(clinics).where(eq(clinics.id, id)),
  ]);
}
