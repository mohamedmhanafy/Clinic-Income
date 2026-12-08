-- ---------------------------------------------------------------------------
-- SAMPLE DATA for a fresh D1 database (the D1 counterpart of apps/api/prisma/seed.ts).
-- Everything here is meant to be changed through the UI. Do NOT run this on a database
-- you have imported production data into.
--
--   npm run cf:db:seed:local
--   npx wrangler d1 execute clinic-income --remote --file apps/worker/seed.sql
--
-- Fees are integer piastres: 30000 = 300.00.
-- ---------------------------------------------------------------------------
INSERT OR IGNORE INTO clinics (name) VALUES ('Rodayna'), ('ElSafwa');

INSERT OR IGNORE INTO services (clinic_id, code, name_en, name_ar, sort_order)
SELECT c.id, s.code, s.name_en, s.name_ar, s.sort_order
  FROM clinics c
  CROSS JOIN (SELECT 'EXAMINATION' AS code, 'Examination' AS name_en, 'كشف' AS name_ar, 1 AS sort_order
              UNION ALL
              SELECT 'CONSULTATION', 'Consultation', 'استشارة', 2) s
 WHERE c.name IN ('Rodayna', 'ElSafwa');

INSERT INTO clinic_prices (clinic_id, service_id, fee, effective_from)
SELECT c.id, s.id,
       CASE c.name || ':' || s.code
         WHEN 'Rodayna:EXAMINATION'  THEN 30000
         WHEN 'Rodayna:CONSULTATION' THEN 20000
         WHEN 'ElSafwa:EXAMINATION'  THEN 35000
         WHEN 'ElSafwa:CONSULTATION' THEN 25000
       END,
       '2026-01-01'
  FROM clinics c
  JOIN services s ON s.clinic_id = c.id
 WHERE c.name IN ('Rodayna', 'ElSafwa')
   AND NOT EXISTS (SELECT 1 FROM clinic_prices p WHERE p.clinic_id = c.id AND p.service_id = s.id);
