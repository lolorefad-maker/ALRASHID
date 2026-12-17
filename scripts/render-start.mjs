// Start on Render's free plan: the disk is wiped whenever the service sleeps, so every start builds a fresh demo
// (dates up to today) and then runs the normal server. With a paid persistent disk set DEMO_MODE=0 and use `npm start`.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dbFile = process.env.DB_PATH || path.join(process.env.DATA_DIR || path.join(ROOT, 'data'), 'alrashed.db');
// demo layout marker: when the demo's shape changes (e.g. three branches → one), a demo database left on a persistent
// disk is set aside (renamed, never deleted) and rebuilt once. Only in DEMO_MODE — real data is never touched.
const LAYOUT = 'one-branch-awajan-v1';
const marker = dbFile + '.layout';
if (process.env.DEMO_MODE === '1' && fs.existsSync(dbFile) && (fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim() : '') !== LAYOUT) {
  const keep = dbFile + '.before-' + LAYOUT + '-' + new Date().toISOString().slice(0, 10);
  for (const ext of ['', '-wal', '-shm']) if (fs.existsSync(dbFile + ext)) fs.renameSync(dbFile + ext, keep + ext);
  console.log('[render] demo layout changed — previous demo database kept as', path.basename(keep));
}
if (process.env.DEMO_MODE === '1' && !fs.existsSync(dbFile)) {
  const t = Date.now();
  console.log('[render] building demo data…');
  execFileSync(process.execPath, [path.join(ROOT, 'server/seed.js'), '--demo'], { stdio: 'inherit', env: { ...process.env, NO_SCHEDULER: '1' } });
  console.log(`[render] demo ready in ${((Date.now() - t) / 1000).toFixed(1)}s`);
  fs.writeFileSync(marker, LAYOUT);
}
await import('../server/index.js');
