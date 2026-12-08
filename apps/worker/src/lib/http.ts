import type { Context } from 'hono';
import { ZodError, type ZodTypeAny, type z } from 'zod';
import type { AppEnv } from '../env.js';
import { AppError } from './shared.js';

/* -------------------------------------------------------------------------- */
/* Validation                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Parses a request part with the shared zod schema, producing the same 400 body the Express
 * API does, so the web app's error handling works unchanged against either backend.
 */
export function parse<T extends ZodTypeAny>(schema: T, value: unknown): z.infer<T> {
  try {
    return schema.parse(value);
  } catch (error) {
    if (error instanceof ZodError) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'The submitted data is not valid.',
        error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
      );
    }
    throw error;
  }
}

export function parseQuery<T extends ZodTypeAny>(c: Context<AppEnv>, schema: T): z.infer<T> {
  return parse(schema, c.req.query());
}

export function parseParams<T extends ZodTypeAny>(c: Context<AppEnv>, schema: T): z.infer<T> {
  return parse(schema, c.req.param());
}

export async function parseBody<T extends ZodTypeAny>(
  c: Context<AppEnv>,
  schema: T,
): Promise<z.infer<T>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new AppError(400, 'VALIDATION_ERROR', 'The request body is not valid JSON.');
  }
  return parse(schema, body);
}

/* -------------------------------------------------------------------------- */
/* Database errors                                                             */
/* -------------------------------------------------------------------------- */

interface MappedError {
  status: number;
  code: string;
  message: string;
}

/**
 * Constraint names match the Postgres migration, so a violation produces the same
 * user-facing sentence on either stack. SQLite reports CHECK failures and trigger RAISE()s
 * by name, and UNIQUE failures by "table.column" list, hence the two kinds of key.
 */
const CONSTRAINT_MESSAGES: Array<[needle: string, mapped: MappedError]> = [
  [
    'clinic_prices_no_overlapping_periods',
    {
      status: 409,
      code: 'PRICE_PERIOD_OVERLAP',
      message:
        'This price period overlaps an existing one for the same clinic and service. Close the earlier period first, or choose different dates.',
    },
  ],
  [
    'clinic_prices_valid_period',
    {
      status: 400,
      code: 'INVALID_PRICE_PERIOD',
      message: 'The end date of a price period must be on or after its start date.',
    },
  ],
  ['clinic_prices_fee_non_negative', { status: 400, code: 'NEGATIVE_FEE', message: 'A fee cannot be negative.' }],
  [
    'daily_activity_lines_quantity_non_negative',
    { status: 400, code: 'NEGATIVE_COUNT', message: 'A service count cannot be negative.' },
  ],
  ['daily_activity_lines_unit_fee_non_negative', { status: 400, code: 'NEGATIVE_FEE', message: 'A fee cannot be negative.' }],
  [
    'daily_activity_lines_total_matches_formula',
    {
      status: 500,
      code: 'INCOME_FORMULA_VIOLATION',
      message:
        'Refused to store an income figure that does not equal count x fee. The record was not saved.',
    },
  ],
  [
    'daily_activities.clinic_id, daily_activities.activity_date',
    {
      status: 409,
      code: 'DUPLICATE_DAY',
      message: 'A record already exists for this clinic on this date. Edit that record instead.',
    },
  ],
  ['clinics.name', { status: 409, code: 'DUPLICATE_CLINIC', message: 'A clinic with this name already exists.' }],
  [
    'services.clinic_id, services.code',
    { status: 409, code: 'DUPLICATE_SERVICE', message: 'A service with this code already exists.' },
  ],
];

/**
 * D1 errors arrive wrapped (Drizzle's "Failed query: <sql>" around D1_ERROR around the
 * SQLite message). Only the underlying messages are inspected: the wrapper quotes the SQL,
 * whose table and column names would otherwise produce false matches.
 */
function databaseMessages(error: unknown): string[] {
  const messages: string[] = [];
  let current: unknown = error;
  for (let depth = 0; current instanceof Error && depth < 5; depth += 1) {
    if (!current.message.startsWith('Failed query:')) messages.push(current.message);
    current = current.cause;
  }
  return messages;
}

export function mapDatabaseError(error: unknown, method: string): MappedError | null {
  const text = databaseMessages(error).join('\n');
  if (!text) return null;

  for (const [needle, mapped] of CONSTRAINT_MESSAGES) {
    if (text.includes(needle)) return mapped;
  }
  if (text.includes('UNIQUE constraint failed')) {
    return { status: 409, code: 'CONFLICT', message: 'That value is already in use.' };
  }
  if (text.includes('FOREIGN KEY constraint failed')) {
    // SQLite reports both cases identically; the request method tells them apart.
    return method === 'DELETE'
      ? {
          status: 409,
          code: 'CONSTRAINT_VIOLATION',
          message: 'This record cannot be deleted because other data depends on it.',
        }
      : {
          status: 400,
          code: 'INVALID_REFERENCE',
          message: 'The request refers to a clinic or service that does not exist.',
        };
  }
  return null;
}

export function errorResponse(c: Context<AppEnv>, error: unknown): Response {
  if (error instanceof AppError) {
    return c.json(
      { error: { code: error.code, message: error.message, details: error.details } },
      error.status as 400,
    );
  }

  const mapped = mapDatabaseError(error, c.req.method);
  if (mapped) {
    return c.json({ error: { code: mapped.code, message: mapped.message } }, mapped.status as 400);
  }

  console.error('[api] unhandled error:', error);
  return c.json(
    {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Something went wrong while processing the request.',
      },
    },
    500,
  );
}
