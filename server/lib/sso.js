// Single sign-on between the linked systems: one login screen — the credentials decide which system you land in.
// A login that fails locally is tried on the peer system (server to server); on success the peer returns a one-time
// code (60 s) and the browser is sent to the peer, which exchanges it for its own session cookie.
import crypto from 'node:crypto';
import { one, run } from '../core/db.js';

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
export function issueCode(userId) {
  const code = crypto.randomBytes(24).toString('base64url');
  run(`DELETE FROM sso_codes WHERE expires_at < datetime('now','localtime')`);
  run(`INSERT INTO sso_codes(code_hash, user_id, expires_at) VALUES(?, ?, datetime('now','localtime','+60 seconds'))`, [sha(code), userId]);
  return code;
}
export function redeemCode(code) {
  const row = one(`SELECT * FROM sso_codes WHERE code_hash = ? AND expires_at > datetime('now','localtime')`, [sha(code)]);
  if (!row) return null;
  run('DELETE FROM sso_codes WHERE code_hash = ?', [sha(code)]);
  return row.user_id;
}
/** ask the peer system whether these credentials belong to it → its redirect URL, or null */
export async function tryPeer(peerUrl, username, password) {
  if (!peerUrl) return null;
  try {
    const base = peerUrl.replace(/\/+$/, '');
    const res = await fetch(base + '/api/auth/sso-code', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }), signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const j = await res.json();
    return j.code ? { redirect: `${base}/api/auth/sso?code=${encodeURIComponent(j.code)}`, system: j.system } : null;
  } catch { return null; }
}
