// Start on Render's free plan: the disk is wiped whenever the service sleeps, so every start builds a fresh demo
// (dates up to today) and then runs the normal server. With a paid persistent disk set DEMO_MODE=0 and use `npm start`.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dbFile = process.env.DB_PATH || path.join(process.env.DATA_DIR || path.join(ROOT, 'data'), 'alrashed.db');
if (process.env.DEMO_MODE === '1' && !fs.existsSync(dbFile)) {
  const t = Date.now();
  console.log('[render] building demo data…');
  execFileSync(process.execPath, [path.join(ROOT, 'server/seed.js'), '--demo'], { stdio: 'inherit', env: { ...process.env, NO_SCHEDULER: '1' } });
  console.log(`[render] demo ready in ${((Date.now() - t) / 1000).toFixed(1)}s`);
}
await import('../server/index.js');
