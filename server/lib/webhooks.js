// Outbound webhooks: other systems (accounting, CRM, a marketing tool, the café…) subscribe to events.
// Every delivery is signed: X-Rashed-Signature: sha256=HMAC(secret, `${timestamp}.${body}`), X-Rashed-Timestamp: unix seconds.
// Deliveries are logged and retried with back-off (1, 5, 30, 120 min) by the scheduler.
import crypto from 'node:crypto';
import { db, all, one, insert, run, nowLocal, parseJSON } from '../core/db.js';

db.exec(`
CREATE TABLE IF NOT EXISTS webhooks (
  id INTEGER PRIMARY KEY, branch_id INTEGER, name TEXT NOT NULL, url TEXT NOT NULL, secret TEXT NOT NULL, events TEXT NOT NULL DEFAULT '[]',
  active INTEGER DEFAULT 1, created_by INTEGER, created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id INTEGER PRIMARY KEY, webhook_id INTEGER NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE, event TEXT NOT NULL, payload TEXT NOT NULL,
  status TEXT DEFAULT 'pending', code INTEGER, error TEXT, attempts INTEGER DEFAULT 0, next_at TEXT, created_at TEXT DEFAULT (datetime('now','localtime')), done_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_wh_pending ON webhook_deliveries(status, next_at);
`);

export const EVENTS = {
  'work_order.opened': 'فتح أمر عمل', 'checkin.done': 'زبون سجّل نفسه على التابلت',
  'invoice.issued': 'إصدار فاتورة', 'invoice.voided': 'إلغاء فاتورة', 'visit.opened': 'دخول سيارة', 'appointment.created': 'حجز موعد جديد',
  'feedback.received': 'تقييم عميل', 'inspection.decided': 'قرار العميل على توصية فحص', 'ping': 'اختبار',
};
const BACKOFF = [1, 5, 30, 120];

/** where a webhook may point: https anywhere public; http only to localhost outside production */
export function checkUrl(u) {
  let x;
  try { x = new URL(u); } catch { return 'رابط غير صالح'; }
  const host = x.hostname.toLowerCase();
  const local = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  if (x.protocol === 'http:' && !(local && process.env.NODE_ENV !== 'production')) return 'استخدم رابط https';
  if (x.protocol !== 'https:' && x.protocol !== 'http:') return 'رابط غير صالح';
  // never let a webhook reach the internal network of the server it runs on
  if (!local && (/^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || host.endsWith('.internal') || host.endsWith('.local') || host === 'metadata.google.internal')) return 'لا يُسمح بعناوين الشبكة الداخلية';
  if (local && process.env.NODE_ENV === 'production') return 'لا يُسمح بعناوين الشبكة الداخلية';
  return null;
}

export function sign(secret, ts, body) { return 'sha256=' + crypto.createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex'); }

/** queue an event for every active subscriber (never throws — business actions must not fail because of a webhook) */
export function emit(event, data, branchId = null) {
  try {
    const hooks = all('SELECT * FROM webhooks WHERE active = 1 AND (branch_id IS NULL OR branch_id = ?)', [branchId]);
    for (const h of hooks) {
      const ev = parseJSON(h.events, []);
      if (event !== 'ping' && !ev.includes(event) && !ev.includes('*')) continue;
      const payload = JSON.stringify({ id: crypto.randomUUID(), event, at: new Date().toISOString(), branch_id: branchId, data });
      const id = insert('webhook_deliveries', { webhook_id: h.id, event, payload, next_at: nowLocal() });
      setImmediate(() => deliverWebhook(id).catch(() => {}));
    }
  } catch (e) { console.error('[webhooks]', e.message); }
}

export async function deliverWebhook(id) {
  const d = one('SELECT d.*, w.url, w.secret, w.active FROM webhook_deliveries d JOIN webhooks w ON w.id = d.webhook_id WHERE d.id = ?', [id]);
  if (!d || d.status === 'sent' || !d.active) return d;
  const ts = Math.floor(Date.now() / 1000);
  const attempts = d.attempts + 1;
  let code = null, error = null;
  const bad = checkUrl(d.url);
  if (bad) error = bad;
  else {
    try {
      const r = await fetch(d.url, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'AlRashed-OS-Webhooks/1.0', 'X-Rashed-Event': d.event, 'X-Rashed-Timestamp': String(ts), 'X-Rashed-Signature': sign(d.secret, ts, d.payload), 'X-Rashed-Delivery': String(d.id) },
        body: d.payload });
      code = r.status;
      if (!r.ok) error = `HTTP ${r.status}`;
    } catch (e) { error = e.name === 'TimeoutError' ? 'انتهت مهلة الاتصال' : e.message; }
  }
  if (!error) run(`UPDATE webhook_deliveries SET status='sent', code=?, error=NULL, attempts=?, done_at=? WHERE id=?`, [code, attempts, nowLocal(), id]);
  else if (attempts > BACKOFF.length) run(`UPDATE webhook_deliveries SET status='failed', code=?, error=?, attempts=?, done_at=? WHERE id=?`, [code, String(error).slice(0, 300), attempts, nowLocal(), id]);
  else run(`UPDATE webhook_deliveries SET status='retry', code=?, error=?, attempts=?, next_at=datetime('now','localtime', ?) WHERE id=?`, [code, String(error).slice(0, 300), attempts, `+${BACKOFF[attempts - 1]} minutes`, id]);
  return one('SELECT * FROM webhook_deliveries WHERE id = ?', [id]);
}

export async function retryWebhooks() {
  const due = all(`SELECT id FROM webhook_deliveries WHERE status = 'retry' AND next_at <= datetime('now','localtime') LIMIT 50`);
  for (const d of due) await deliverWebhook(d.id);
  run(`DELETE FROM webhook_deliveries WHERE created_at < datetime('now','localtime','-30 days')`);
  return { retried: due.length };
}
