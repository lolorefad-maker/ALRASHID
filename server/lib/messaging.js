// Customer messages (WhatsApp / SMS): an outbox with one row per message, sent by the configured provider.
//   link            → no account needed: the message waits in the outbox and staff send it with one tap (opens WhatsApp prefilled)
//   whatsapp_cloud  → Meta WhatsApp Cloud API (official business number); optional approved templates per message kind
//   sms_http        → any SMS gateway with an HTTP API (GET with {to}/{text}/{sender} placeholders, or POST JSON)
import crypto from 'node:crypto';
import { all, one, insert, run, update, getSetting, nowLocal, today, addDays } from '../core/db.js';
import { normalizePhone } from './util.js';

export const KINDS = {
  car_ready: 'السيارة جاهزة', receipt: 'رابط الفاتورة', oil_reminder: 'تذكير تغيير الزيت', appointment: 'تأكيد الموعد',
  appointment_reminder: 'تذكير بالموعد', subscription: 'الاشتراك', reset_code: 'رمز استعادة كلمة المرور', manual: 'رسالة يدوية',
  tracking: 'رابط تتبع السيارة', inspection: 'تقرير الفحص', portal: 'صفحة العميل', campaign: 'حملة تسويقية',
};

/** Jordan mobile → international digits (9627XXXXXXXX); null when it is not a mobile number */
export function intlPhone(p, cc = getSetting('messaging')?.country_code || '962') {
  const s = normalizePhone(p);
  if (!s) return null;
  if (/^07[789]\d{7}$/.test(s)) return cc + s.slice(1);
  if (/^\+?\d{10,15}$/.test(s) && !s.startsWith('0')) return s.replace('+', '');
  return null;
}
export const waLink = (phone, text) => `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;

export function publicUrl(path = '') {
  const base = (getSetting('messaging')?.public_url || process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${process.env.PORT || 4100}`).replace(/\/+$/, '');
  return base + path;
}

/**
 * Queue a message. Customer opt-out and per-kind switches are respected (reset codes always go).
 * The same kind for the same record is sent once (dedupe) unless force is set.
 */
export function queueMessage({ branch_id, customer_id, phone, kind, body, ref_type, ref_id, created_by, force }) {
  const cfg = getSetting('messaging') || {};
  if (!cfg.enabled && kind !== 'reset_code') return { skipped: 'الرسائل متوقفة من الإعدادات' };
  if (kind !== 'manual' && kind !== 'reset_code' && cfg.auto?.[kind] === false && !force) return { skipped: 'هذا النوع من الرسائل متوقف' };
  if (customer_id && kind !== 'reset_code' && one('SELECT no_messages FROM customers WHERE id = ?', [customer_id])?.no_messages) return { skipped: 'العميل طلب عدم مراسلته' };
  const to = intlPhone(phone);
  if (!to) return { skipped: 'لا يوجد رقم موبايل صالح' };
  if (ref_type && !force && one(`SELECT id FROM messages WHERE kind = ? AND ref_type = ? AND ref_id = ? AND status != 'failed'`, [kind, ref_type, ref_id])) return { skipped: 'أُرسلت مسبقاً' };
  const id = insert('messages', { branch_id: branch_id ?? null, customer_id: customer_id ?? null, phone: to, kind, body: String(body).slice(0, 1000), ref_type: ref_type ?? null, ref_id: ref_id ?? null, created_by: created_by ?? null, provider: cfg.provider || 'link' });
  // deliver in the background — a slow gateway never blocks the cashier
  setImmediate(() => deliver(id).catch(() => {}));
  return { id };
}

async function sendWhatsApp(cfg, m) {
  const tpl = cfg.wa_templates?.[m.kind];
  const payload = tpl
    ? { messaging_product: 'whatsapp', to: m.phone, type: 'template', template: { name: tpl, language: { code: cfg.wa_lang || 'ar' }, components: [{ type: 'body', parameters: [{ type: 'text', text: m.body.replace(/\s*\n+\s*/g, ' — ').slice(0, 1000) }] }] } }
    : { messaging_product: 'whatsapp', to: m.phone, type: 'text', text: { body: m.body } };
  const r = await fetch(`https://graph.facebook.com/v21.0/${cfg.wa_phone_id}/messages`, {
    method: 'POST', headers: { Authorization: 'Bearer ' + cfg.wa_token, 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(20000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message || `HTTP ${r.status}`);
}
async function sendSms(cfg, m) {
  const fill = (s) => s.replace(/\{to\}/g, encodeURIComponent(m.phone)).replace(/\{text\}/g, encodeURIComponent(m.body)).replace(/\{sender\}/g, encodeURIComponent(cfg.sms_sender || ''));
  const headers = cfg.sms_token ? { Authorization: 'Bearer ' + cfg.sms_token } : {};
  const r = cfg.sms_url.includes('{text}')
    ? await fetch(fill(cfg.sms_url), { headers, signal: AbortSignal.timeout(20000) })
    : await fetch(cfg.sms_url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ to: m.phone, text: m.body, sender: cfg.sms_sender || '' }), signal: AbortSignal.timeout(20000) });
  const t = await r.text();
  if (!r.ok) throw new Error(`HTTP ${r.status} ${t.slice(0, 160)}`);
}

export async function deliver(id) {
  const m = one('SELECT * FROM messages WHERE id = ?', [id]);
  if (!m || !['queued', 'failed'].includes(m.status)) return m;
  const cfg = getSetting('messaging') || {};
  const provider = cfg.provider || 'link';
  if (provider === 'link' || (provider === 'whatsapp_cloud' && !(cfg.wa_phone_id && cfg.wa_token)) || (provider === 'sms_http' && !cfg.sms_url)) {
    update('messages', id, { status: 'manual', provider: 'link' }); // waits for staff to send from the outbox
    return one('SELECT * FROM messages WHERE id = ?', [id]);
  }
  try {
    if (provider === 'whatsapp_cloud') await sendWhatsApp(cfg, m); else await sendSms(cfg, m);
    update('messages', id, { status: 'sent', sent_at: nowLocal(), error: null, attempts: m.attempts + 1, provider });
  } catch (e) {
    update('messages', id, { status: 'failed', error: String(e.message).slice(0, 300), attempts: m.attempts + 1, provider });
  }
  return one('SELECT * FROM messages WHERE id = ?', [id]);
}

// ---- message texts ----
const branchName = (b) => one('SELECT name, phone FROM branches WHERE id = ?', [b]) || {};
export function invoiceToken(invoiceId) {
  const inv = one('SELECT public_token FROM invoices WHERE id = ?', [invoiceId]);
  if (inv?.public_token) return inv.public_token;
  const t = crypto.randomBytes(18).toString('base64url');
  run('UPDATE invoices SET public_token = ? WHERE id = ?', [t, invoiceId]);
  return t;
}

export function notifyCarReady(invoiceId, { user, force } = {}) {
  const inv = one(`SELECT i.*, c.phone, c.name cname, v.plate FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id LEFT JOIN vehicles v ON v.id = i.vehicle_id WHERE i.id = ?`, [invoiceId]);
  if (!inv) return { skipped: 'غير موجود' };
  const b = branchName(inv.branch_id);
  const body = `مرحباً ${inv.cname && inv.cname !== 'عميل نقدي' ? inv.cname : ''}، سيارتك ${inv.plate || ''} جاهزة للاستلام من ${b.name || 'مركز الراشد'}.${inv.total ? ` المبلغ: ${inv.total.toFixed(2)} د.أ.` : ''} شكراً لثقتك.`;
  return queueMessage({ branch_id: inv.branch_id, customer_id: inv.customer_id, phone: inv.phone, kind: 'car_ready', body, ref_type: 'invoice', ref_id: inv.id, created_by: user?.id, force });
}

export function notifyReceipt(invoiceId, { user, force } = {}) {
  const inv = one(`SELECT i.*, c.phone, v.plate FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id LEFT JOIN vehicles v ON v.id = i.vehicle_id WHERE i.id = ?`, [invoiceId]);
  if (!inv || inv.status !== 'issued' || !inv.customer_id) return { skipped: 'لا يوجد عميل' };
  const b = branchName(inv.branch_id);
  const body = `${b.name || 'مركز الراشد'}: فاتورتك ${inv.number} بقيمة ${inv.total.toFixed(2)} د.أ${inv.plate ? ` للسيارة ${inv.plate}` : ''}. التفاصيل: ${publicUrl('/r/' + invoiceToken(inv.id))}${(getSetting('feedback') || {}).enabled !== false ? `\nقيّم زيارتك بدقيقة: ${publicUrl('/t/' + invoiceToken(inv.id))}` : ''}`;
  return queueMessage({ branch_id: inv.branch_id, customer_id: inv.customer_id, phone: inv.phone, kind: 'receipt', body, ref_type: 'invoice', ref_id: inv.id, created_by: user?.id, force });
}

/** every service on the job card is finished and the car is still inside → tell the customer once */
export function maybeCarReady(invoiceId) {
  const inv = one(`SELECT i.id, i.status, i.visit_id, v.exited_at FROM invoices i LEFT JOIN visits v ON v.id = i.visit_id WHERE i.id = ?`, [invoiceId]);
  if (!inv?.visit_id || inv.exited_at || inv.status === 'void') return null;
  const s = one(`SELECT COUNT(*) n, SUM(finished_at IS NOT NULL) done FROM invoice_lines WHERE invoice_id = ? AND kind = 'service'`, [invoiceId]);
  if (!s.n || s.done < s.n) return null;
  return notifyCarReady(invoiceId);
}

/** daily: oil changes due within 3 days, once per vehicle per due date */
export function runOilReminders(day = today()) {
  const horizon = addDays(day, 3);
  const rows = all(
    `SELECT v.id vehicle_id, v.branch_id, v.plate, c.id customer_id, c.name, c.phone, json_extract(l.meta,'$.next_change_date') due
     FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id JOIN vehicles v ON v.id = i.vehicle_id JOIN customers c ON c.id = v.customer_id
     WHERE i.status='issued' AND l.dept='oil' AND json_extract(l.meta,'$.next_change_date') IS NOT NULL
       AND i.issued_at = (SELECT MAX(i2.issued_at) FROM invoices i2 JOIN invoice_lines l2 ON l2.invoice_id = i2.id WHERE i2.vehicle_id = v.id AND i2.status='issued' AND l2.dept='oil')
       AND json_extract(l.meta,'$.next_change_date') BETWEEN ? AND ?
     GROUP BY v.id`, [addDays(day, -30), horizon]);
  let n = 0;
  for (const r of rows) {
    const ref = Number(String(r.vehicle_id) + String(r.due).replace(/-/g, '').slice(2)); // one reminder per vehicle per due date
    const b = branchName(r.branch_id);
    const late = r.due < day;
    const body = `مرحباً ${r.name && r.name !== 'عميل نقدي' ? r.name : ''}، ${late ? 'فات' : 'اقترب'} موعد تغيير زيت سيارتك ${r.plate} (${r.due}). نتشرف بزيارتك في ${b.name || 'مركز الراشد'}${b.phone ? ` — ${b.phone}` : ''}.`;
    if (queueMessage({ branch_id: r.branch_id, customer_id: r.customer_id, phone: r.phone, kind: 'oil_reminder', body, ref_type: 'oil_due', ref_id: ref }).id) n++;
  }
  return n;
}

/** retry failed sends (max 3 attempts) */
export async function retryFailed() {
  for (const m of all(`SELECT id FROM messages WHERE status IN ('queued','failed') AND attempts < 3 AND created_at >= datetime('now','localtime','-1 day') ORDER BY id LIMIT 50`)) await deliver(m.id);
}
