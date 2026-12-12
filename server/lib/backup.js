// Automatic SQLite backups (VACUUM INTO) with retention
import fs from 'node:fs';
import path from 'node:path';
import { db, DATA_DIR, getSetting } from '../core/db.js';
import { pushOffsite } from './offsite.js';

export const BACKUP_DIR = process.env.BACKUP_DIR || path.join(DATA_DIR, 'backups');
fs.mkdirSync(BACKUP_DIR, { recursive: true });

export function createBackup(label = 'auto') {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const name = `alrashed-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${label}.db`;
  const file = path.join(BACKUP_DIR, name);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  prune();
  // every backup is also copied off the machine (encrypted) when a target is configured
  const offsite = pushOffsite(file).catch((e) => ({ ok: false, error: e.message }));
  return { name, size: fs.statSync(file).size, file, offsite };
}

export function listBackups() {
  return fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.db')).map((f) => {
    const st = fs.statSync(path.join(BACKUP_DIR, f));
    return { name: f, size: st.size, at: st.mtime.toISOString() };
  }).sort((a, b) => b.at.localeCompare(a.at));
}

function prune() {
  const retain = Math.max(3, Number(getSetting('backup')?.retain || 30));
  const autos = listBackups().filter((b) => b.name.includes('-auto'));
  for (const b of autos.slice(retain)) fs.unlinkSync(path.join(BACKUP_DIR, b.name));
}

export function backupPath(name) {
  if (!/^alrashed-[\w-]+\.db$/.test(name)) return null;
  const f = path.join(BACKUP_DIR, name);
  return fs.existsSync(f) ? f : null;
}

export function scheduleBackups() {
  const hours = Math.max(1, Number(getSetting('backup')?.interval_hours || 24));
  const last = listBackups().find((b) => b.name.includes('-auto'));
  const due = !last || Date.now() - new Date(last.at).getTime() > hours * 36e5;
  if (due) try { createBackup('auto'); } catch (e) { console.error('[backup]', e.message); }
  setInterval(() => { try { createBackup('auto'); } catch (e) { console.error('[backup]', e.message); } }, hours * 36e5).unref();
}

if (process.argv.includes('--now')) { const b = createBackup('manual'); b.offsite.then((o) => console.log('backup created:', b.name, 'offsite:', JSON.stringify(o))); }
