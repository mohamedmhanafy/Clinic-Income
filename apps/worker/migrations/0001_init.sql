-- ---------------------------------------------------------------------------
-- Clinic Income Portal - D1 (SQLite) schema.
--
-- This is the SQLite counterpart of the Postgres migrations in apps/api/prisma. It
-- keeps every financial guarantee those migrations make, expressed in SQLite terms:
--
--   * Money is INTEGER piastres (1 EGP = 100). SQLite has no exact decimal type, and
--     integer arithmetic is exact, so SUM() over line totals can never drift.
--   * Dates are TEXT 'YYYY-MM-DD' - no time, no timezone - which also compare correctly
--     as strings, so range predicates work without any date functions.
--   * Constraint names are kept identical to the Postgres ones, so the API maps a
--     violation to the same user-facing message on either stack.
--   * The Postgres exclusion constraint (no overlapping price periods) and the plpgsql
--     total-maintenance trigger become plain SQLite triggers.
-- ---------------------------------------------------------------------------

CREATE TABLE clinics (
  id         INTEGER PRIMARY KEY,
  name       TEXT    NOT NULL,
  status     TEXT    NOT NULL DEFAULT 'ACTIVE',
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CONSTRAINT clinics_status_valid CHECK (status IN ('ACTIVE', 'INACTIVE')),
  CONSTRAINT clinics_name_length  CHECK (length(name) BETWEEN 1 AND 120)
);
CREATE UNIQUE INDEX clinics_name_key ON clinics (name);

CREATE TABLE services (
  id         INTEGER PRIMARY KEY,
  clinic_id  INTEGER NOT NULL REFERENCES clinics (id) ON DELETE CASCADE,
  code       TEXT    NOT NULL,
  name_en    TEXT    NOT NULL,
  name_ar    TEXT    NOT NULL,
  status     TEXT    NOT NULL DEFAULT 'ACTIVE',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CONSTRAINT services_status_valid CHECK (status IN ('ACTIVE', 'INACTIVE'))
);
CREATE UNIQUE INDEX services_clinic_id_code_key ON services (clinic_id, code);

CREATE TABLE clinic_prices (
  id             INTEGER PRIMARY KEY,
  clinic_id      INTEGER NOT NULL REFERENCES clinics (id) ON DELETE CASCADE,
  service_id     INTEGER NOT NULL REFERENCES services (id) ON DELETE RESTRICT,
  -- Piastres.
  fee            INTEGER NOT NULL,
  effective_from TEXT    NOT NULL,
  effective_to   TEXT,
  created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CONSTRAINT clinic_prices_fee_non_negative CHECK (fee >= 0),
  CONSTRAINT clinic_prices_valid_period
    CHECK (effective_to IS NULL OR effective_to >= effective_from),
  CONSTRAINT clinic_prices_from_is_date
    CHECK (effective_from GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  CONSTRAINT clinic_prices_to_is_date
    CHECK (effective_to IS NULL OR effective_to GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]')
);
CREATE INDEX clinic_prices_clinic_id_service_id_effective_from_idx
  ON clinic_prices (clinic_id, service_id, effective_from);

CREATE TABLE daily_activities (
  id            INTEGER PRIMARY KEY,
  clinic_id     INTEGER NOT NULL REFERENCES clinics (id) ON DELETE CASCADE,
  activity_date TEXT    NOT NULL,
  -- Piastres. Maintained by the triggers below as the sum of the child lines.
  total_income  INTEGER NOT NULL DEFAULT 0,
  note          TEXT,
  created_by    INTEGER,
  updated_by    INTEGER,
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CONSTRAINT daily_activities_total_income_non_negative CHECK (total_income >= 0),
  CONSTRAINT daily_activities_date_is_date
    CHECK (activity_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  CONSTRAINT daily_activities_note_length CHECK (note IS NULL OR length(note) <= 500)
);
CREATE UNIQUE INDEX daily_activities_clinic_id_activity_date_key
  ON daily_activities (clinic_id, activity_date);
CREATE INDEX daily_activities_activity_date_idx ON daily_activities (activity_date);

CREATE TABLE daily_activity_lines (
  id          INTEGER PRIMARY KEY,
  activity_id INTEGER NOT NULL REFERENCES daily_activities (id) ON DELETE CASCADE,
  service_id  INTEGER NOT NULL REFERENCES services (id) ON DELETE RESTRICT,
  quantity    INTEGER NOT NULL,
  -- Piastres, frozen at save time.
  unit_fee    INTEGER NOT NULL,
  -- Piastres.
  line_total  INTEGER NOT NULL,
  CONSTRAINT daily_activity_lines_quantity_non_negative CHECK (quantity >= 0),
  CONSTRAINT daily_activity_lines_unit_fee_non_negative CHECK (unit_fee >= 0),
  CONSTRAINT daily_activity_lines_total_matches_formula CHECK (line_total = quantity * unit_fee)
);
CREATE UNIQUE INDEX daily_activity_lines_activity_id_service_id_key
  ON daily_activity_lines (activity_id, service_id);
CREATE INDEX daily_activity_lines_service_id_idx ON daily_activity_lines (service_id);

-- ---------------------------------------------------------------------------
-- Price periods for one (clinic, service) may never overlap.
--
-- Replaces the Postgres EXCLUDE USING gist constraint. A NULL effective_to is an
-- open-ended period, treated as running to 9999-12-31. Two closed ranges [a1,b1] and
-- [a2,b2] overlap exactly when a1 <= b2 AND a2 <= b1.
-- ---------------------------------------------------------------------------
CREATE TRIGGER clinic_prices_no_overlap_insert
BEFORE INSERT ON clinic_prices
WHEN EXISTS (
  SELECT 1 FROM clinic_prices p
   WHERE p.clinic_id = NEW.clinic_id
     AND p.service_id = NEW.service_id
     AND p.effective_from <= COALESCE(NEW.effective_to, '9999-12-31')
     AND NEW.effective_from <= COALESCE(p.effective_to, '9999-12-31')
)
BEGIN
  SELECT RAISE(ABORT, 'clinic_prices_no_overlapping_periods');
END;

CREATE TRIGGER clinic_prices_no_overlap_update
BEFORE UPDATE OF clinic_id, service_id, effective_from, effective_to ON clinic_prices
WHEN EXISTS (
  SELECT 1 FROM clinic_prices p
   WHERE p.id <> NEW.id
     AND p.clinic_id = NEW.clinic_id
     AND p.service_id = NEW.service_id
     AND p.effective_from <= COALESCE(NEW.effective_to, '9999-12-31')
     AND NEW.effective_from <= COALESCE(p.effective_to, '9999-12-31')
)
BEGIN
  SELECT RAISE(ABORT, 'clinic_prices_no_overlapping_periods');
END;

-- ---------------------------------------------------------------------------
-- A day's total always equals the sum of its lines.
-- ---------------------------------------------------------------------------
CREATE TRIGGER daily_activity_lines_total_after_insert
AFTER INSERT ON daily_activity_lines
BEGIN
  UPDATE daily_activities
     SET total_income = (SELECT COALESCE(SUM(line_total), 0)
                           FROM daily_activity_lines WHERE activity_id = NEW.activity_id)
   WHERE id = NEW.activity_id;
END;

CREATE TRIGGER daily_activity_lines_total_after_update
AFTER UPDATE ON daily_activity_lines
BEGIN
  UPDATE daily_activities
     SET total_income = (SELECT COALESCE(SUM(line_total), 0)
                           FROM daily_activity_lines WHERE activity_id = NEW.activity_id)
   WHERE id = NEW.activity_id;
  -- A line moved between days: the day it left must be refreshed as well.
  UPDATE daily_activities
     SET total_income = (SELECT COALESCE(SUM(line_total), 0)
                           FROM daily_activity_lines WHERE activity_id = OLD.activity_id)
   WHERE id = OLD.activity_id AND OLD.activity_id <> NEW.activity_id;
END;

CREATE TRIGGER daily_activity_lines_total_after_delete
AFTER DELETE ON daily_activity_lines
BEGIN
  UPDATE daily_activities
     SET total_income = (SELECT COALESCE(SUM(line_total), 0)
                           FROM daily_activity_lines WHERE activity_id = OLD.activity_id)
   WHERE id = OLD.activity_id;
END;
