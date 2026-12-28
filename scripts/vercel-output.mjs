/**
 * Vercel build step (Build Output API v3). Runs after `vite build` when VERCEL is set (or with --force):
 *   .vercel/output/static/                  ← dist/ (the app)
 *   .vercel/output/functions/api/handler.func ← server/vercel.ts bundled into one file (Doctors API)
 *   .vercel/output/config.json              ← /api/* → the function, everything else → static files
 * Secrets are NOT bundled: the function reads them from Vercel's environment variables at runtime.
 */
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';

if (!process.env.VERCEL && !process.argv.includes('--force')) {
  console.log('vercel-output: skipped (not on Vercel)');
  process.exit(0);
}
if (!existsSync('dist/index.html')) throw new Error('Run vite build first');

const out = '.vercel/output';
// Use the Node.js version Vercel builds with (Project → Settings → Node.js Version), so the
// function runtime never points at a version Vercel has retired.
const nodeMajor = process.versions.node.split('.')[0];
rmSync(out, { recursive: true, force: true });
cpSync('dist', `${out}/static`, { recursive: true });

const fn = `${out}/functions/api/handler.func`;
mkdirSync(fn, { recursive: true });
await build({
  entryPoints: ['server/vercel.ts'],
  outfile: `${fn}/index.mjs`,
  bundle: true,
  platform: 'node',
  target: `node${nodeMajor}`,
  format: 'esm',
  // CommonJS dependencies (xlsx) call require() for Node built-ins
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'warning',
});
writeFileSync(`${fn}/.vc-config.json`, JSON.stringify({ runtime: `nodejs${nodeMajor}.x`, handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, maxDuration: 60, regions: [process.env.VERCEL_FUNCTION_REGION || 'bom1'] }, null, 2));
writeFileSync(`${fn}/package.json`, JSON.stringify({ type: 'module' }));

writeFileSync(
  `${out}/config.json`,
  JSON.stringify(
    {
      version: 3,
      routes: [
        { src: '^/api/(.*)$', dest: '/api/handler?__route=$1' },
        { handle: 'filesystem' },
      ],
    },
    null,
    2,
  ),
);
console.log('vercel-output: static + api/handler function written to .vercel/output');
