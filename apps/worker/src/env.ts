import type { Db } from './db/client.js';

/** Bindings configured in wrangler.toml (and the Pages dashboard for production). */
export interface Env {
  DB: D1Database;
  /** ISO 4217 code used for display formatting. Defaults to EGP. */
  CURRENCY_CODE?: string;
  /**
   * Comma-separated origins allowed to call the API cross-origin. Normally unset: on Pages
   * the web app and the API share one origin, so no CORS is needed at all.
   */
  CORS_ORIGIN?: string;
}

export interface AppEnv {
  Bindings: Env;
  Variables: {
    db: Db;
    /**
     * Authentication seam, as on the Express API: null until real users exist. Every write
     * already records it, so adding auth means filling in one middleware.
     */
    userId: number | null;
  };
}
