import { applyD1Migrations, env } from 'cloudflare:test';

// Idempotent: applyD1Migrations skips migrations already recorded as applied.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
