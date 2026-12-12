// Backup encryption (no database access — usable by the restore script on any machine)
import crypto from 'node:crypto';

const MAGIC = Buffer.from('RSB1');

/** file layout: RSB1 | salt(16) | iv(12) | tag(16) | ciphertext */
export function encryptBuffer(buf, pass) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(String(pass), salt, 32, { N: 16384, r: 8, p: 1 });
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), enc]);
}
export function decryptBuffer(buf, pass) {
  if (!buf.subarray(0, 4).equals(MAGIC)) throw new Error('ليس ملف نسخة مشفرة من الراشد');
  const salt = buf.subarray(4, 20), iv = buf.subarray(20, 32), tag = buf.subarray(32, 48);
  const key = crypto.scryptSync(String(pass), salt, 32, { N: 16384, r: 8, p: 1 });
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  try { return Buffer.concat([d.update(buf.subarray(48)), d.final()]); } catch { throw new Error('كلمة سر التشفير غير صحيحة أو الملف تالف'); }
}

