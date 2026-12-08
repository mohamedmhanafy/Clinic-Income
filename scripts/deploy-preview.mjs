/**
 * Deploy the current code to the test site, https://yasmeenclinic-preview.pages.dev,
 * wired to the separate clinic-income-preview database.
 *
 * `wrangler pages deploy` always reads ./wrangler.toml (the LIVE database), so this stages
 * the build in .wrangler/preview-deploy with wrangler.preview.toml as its config and the
 * API pre-compiled into _worker.js. Nothing from the live config is used.
 *
 *   npm run cf:deploy:preview
 */
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { execSync } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const stage = path.join(root, '.wrangler', 'preview-deploy');
const run = (command, cwd = root) => execSync(command, { cwd, stdio: 'inherit' });

rmSync(stage, { recursive: true, force: true });
mkdirSync(path.join(stage, 'dist'), { recursive: true });

run('npm run cf:build');
cpSync(path.join(root, 'apps', 'web', 'dist'), path.join(stage, 'dist'), { recursive: true });

// The Functions router, compiled to a single worker that serves /api and hands every other
// request to the static assets - the same behaviour as the functions/ directory.
run(
  `npx wrangler pages functions build --outdir "${path.join(stage, 'dist', '_worker.js')}" --compatibility-flags nodejs_compat`,
);

cpSync(path.join(root, 'wrangler.preview.toml'), path.join(stage, 'wrangler.toml'));
run('npx wrangler pages deploy --branch main --commit-dirty=true', stage);
