// Decrypt an off-site backup (.db.enc) back into a normal SQLite file.
// Usage: node scripts/restore-backup.mjs <file.db.enc> <output.db>      (asks for nothing: pass the key in BACKUP_KEY)
//   PowerShell:  $env:BACKUP_KEY='...'; node scripts/restore-backup.mjs alrashed-2026...-auto.db.enc restored.db
// Then stop the server, replace data/alrashed.db with restored.db and start it again.
import fs from 'node:fs';
import { decryptBuffer } from '../server/lib/backup-crypto.js';

const [src, out] = process.argv.slice(2);
if (!src || !out || !process.env.BACKUP_KEY) {
  console.error('usage: BACKUP_KEY=<encryption key> node scripts/restore-backup.mjs <file.db.enc> <output.db>');
  process.exit(1);
}
const db = decryptBuffer(fs.readFileSync(src), process.env.BACKUP_KEY);
if (db.subarray(0, 15).toString() !== 'SQLite format 3') { console.error('decrypted data is not a SQLite database'); process.exit(1); }
fs.writeFileSync(out, db);
console.log(`restored ${out} (${(db.length / 1024 / 1024).toFixed(2)} MB)`);
