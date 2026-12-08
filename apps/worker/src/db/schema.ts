import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * Drizzle mapping of the D1 tables.
 *
 * The tables themselves - including CHECK constraints and triggers Drizzle cannot express -
 * are defined by the hand-written SQL in ../../migrations, which is the source of truth.
 * This file only has to describe column names and types for querying.
 *
 * Money columns hold integer piastres; date columns hold 'YYYY-MM-DD' text.
 */

const timestamps = {
  createdAt: text('created_at')
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
  updatedAt: text('updated_at')
    .notNull()
    .$defaultFn(() => new Date().toISOString())
    .$onUpdateFn(() => new Date().toISOString()),
};

export type Status = 'ACTIVE' | 'INACTIVE';

export const clinics = sqliteTable('clinics', {
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
  status: text('status').$type<Status>().notNull().default('ACTIVE'),
  ...timestamps,
});

export const services = sqliteTable('services', {
  id: integer('id').primaryKey(),
  clinicId: integer('clinic_id').notNull(),
  code: text('code').notNull(),
  nameEn: text('name_en').notNull(),
  nameAr: text('name_ar').notNull(),
  status: text('status').$type<Status>().notNull().default('ACTIVE'),
  sortOrder: integer('sort_order').notNull().default(0),
  ...timestamps,
});

export const clinicPrices = sqliteTable('clinic_prices', {
  id: integer('id').primaryKey(),
  clinicId: integer('clinic_id').notNull(),
  serviceId: integer('service_id').notNull(),
  fee: integer('fee').notNull(),
  effectiveFrom: text('effective_from').notNull(),
  effectiveTo: text('effective_to'),
  ...timestamps,
});

export const dailyActivities = sqliteTable('daily_activities', {
  id: integer('id').primaryKey(),
  clinicId: integer('clinic_id').notNull(),
  activityDate: text('activity_date').notNull(),
  totalIncome: integer('total_income').notNull().default(0),
  note: text('note'),
  createdBy: integer('created_by'),
  updatedBy: integer('updated_by'),
  ...timestamps,
});

export const dailyActivityLines = sqliteTable('daily_activity_lines', {
  id: integer('id').primaryKey(),
  activityId: integer('activity_id').notNull(),
  serviceId: integer('service_id').notNull(),
  quantity: integer('quantity').notNull(),
  unitFee: integer('unit_fee').notNull(),
  lineTotal: integer('line_total').notNull(),
});

export type Clinic = typeof clinics.$inferSelect;
export type Service = typeof services.$inferSelect;
export type ClinicPrice = typeof clinicPrices.$inferSelect;
export type DailyActivity = typeof dailyActivities.$inferSelect;
export type DailyActivityLine = typeof dailyActivityLines.$inferSelect;
