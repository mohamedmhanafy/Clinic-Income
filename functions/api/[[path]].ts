import { handle } from 'hono/cloudflare-pages';
import { createApp } from '../../apps/worker/src/app.js';

/**
 * Cloudflare Pages Function serving every /api/* request.
 *
 * Static assets (the built web app in apps/web/dist) are served by Pages itself; anything
 * under /api reaches this catch-all route and is handled by the Hono app.
 */
export const onRequest = handle(createApp());
