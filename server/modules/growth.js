// Customer experience & growth:
//   1) live car tracking page (/t/<token>) — status of every department on the job card
//   4) post-visit survey (stars + comment) with internal loyalty points and a low-score recovery queue.
//      The Google review link is shown to EVERY respondent, never tied to points or to the score (Google policy:
//      no incentives and no "review gating" for public reviews).
//   5) promo codes  6) referral programme  7) targeted campaigns  8) customer self-service portal (/me/<token>)
//   9) live wait time per department (also published to the website through /api/public/site)
import crypto from 'node:crypto';
import { db, all, one, insert, update, run, tx, nowLocal, today, addDays, getSetting, setSetting, round3 } from '../core/db.js';
import { bad, notFound, num, str, HttpError } from '../core/http.js';
import { perm, audit, ownRow, can } from '../core/auth.js';
import { normalizePhone } from '../lib/util.js';
import { queueMessage, invoiceToken, publicUrl, intlPhone } from '../lib/messaging.js';
import { recalc } from './invoices.js';
import { pointsBalance } from './loyalty.js';
import { emit } from '../lib/webhooks.js';

db.exec(`
CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL, invoice_id INTEGER NOT NULL UNIQUE, customer_id INTEGER, score INTEGER NOT NULL,
  comment TEXT, tags TEXT, points INTEGER DEFAULT 0, resolved_at TEXT, resolved_by INTEGER, resolution TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_fb_branch ON feedback(branch_id, created_at);
CREATE TABLE IF NOT EXISTS promo_codes (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL, code TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'percent', value REAL NOT NULL,
  min_total REAL DEFAULT 0, max_discount REAL, max_uses INTEGER, used INTEGER DEFAULT 0, starts_on TEXT, ends_on TEXT, active INTEGER DEFAULT 1,
  note TEXT, created_by INTEGER, created_at TEXT DEFAULT (datetime('now','localtime')), UNIQUE(branch_id, code)
);
CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL, name TEXT NOT NULL, segment TEXT NOT NULL, params TEXT, body TEXT NOT NULL,
  audience INTEGER DEFAULT 0, queued INTEGER DEFAULT 0, skipped INTEGER DEFAULT 0, created_by INTEGER, created_at TEXT DEFAULT (datetime('now','localtime'))
);
`);
for (const [t, c, def] of [['invoices', 'promo_code', 'TEXT'], ['customers', 'ref_code', 'TEXT'], ['customers', 'referred_by', 'INTEGER'], ['customers', 'portal_token', 'TEXT']])
  if (!db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`);

const FB = () => ({ enabled: true, points: 20, delay_min: 0, google_url: '', low_score: 3, ...(getSetting('feedback') || {}) });
const REF = () => ({ enabled: true, referrer_points: 50, friend_points: 25, ...(getSetting('referral') || {}) });
const LOY = () => getSetting('loyalty') || {};

// ---------------- tracking ----------------
const STEP = (l) => (l.finished_at ? 'done' : l.started_at ? 'working' : 'waiting');
export function trackView(inv) {
  const b = one('SELECT name, phone, address FROM branches WHERE id = ?', [inv.branch_id]);
  const v = inv.vehicle_id ? one('SELECT plate, make, model, color FROM vehicles WHERE id = ?', [inv.vehicle_id]) : null;
  const visit = inv.visit_id ? one('SELECT entered_at, exited_at, status FROM visits WHERE id = ?', [inv.visit_id]) : null;
  const lines = all(`SELECT l.id, l.dept, l.kind, l.description, l.started_at, l.finished_at, d.name dept_name, d.color FROM invoice_lines l
                     LEFT JOIN departments d ON d.code = l.dept WHERE l.invoice_id = ? ORDER BY l.id`, [inv.id]);
  const svc = lines.filter((l) => l.kind === 'service');
  const depts = [...new Set(lines.map((l) => l.dept))].map((code) => {
    const ls = svc.filter((l) => l.dept === code);
    const st = !ls.length ? 'done' : ls.every((l) => STEP(l) === 'done') ? 'done' : ls.some((l) => STEP(l) !== 'waiting') ? 'working' : 'waiting';
    const any = lines.find((l) => l.dept === code);
    return { code, name: any.dept_name || code, color: any.color, status: st, services: ls.map((l) => l.description) };
  });
  const ready = svc.length > 0 && svc.every((l) => l.finished_at);
  const stage = inv.status === 'void' ? 'void' : visit?.exited_at || inv.status === 'issued' ? (visit?.exited_at ? 'left' : 'paid') : ready ? 'ready' : svc.some((l) => l.started_at) ? 'working' : 'received';
  const fb = one('SELECT score, comment, points, created_at FROM feedback WHERE invoice_id = ?', [inv.id]);
  const insp = one('SELECT id FROM inspections WHERE invoice_id = ? AND status != \'draft\'', [inv.id]);
  const cfg = FB();
  return {
    branch: b, plate: v?.plate, car: v ? [v.make, v.model, v.color].filter(Boolean).join(' ') : null,
    entered_at: visit?.entered_at || inv.created_at, stage, number: inv.number, status: inv.status, total: inv.status === 'issued' ? inv.total : null,
    receipt: inv.status === 'issued' ? '/r/' + inv.public_token : null,
    depts, inspection: !!insp,
    feedback: inv.status === 'issued' && cfg.enabled ? { done: !!fb, ...(fb || {}), points_offer: inv.customer_id ? num(cfg.points) : 0, google_url: cfg.google_url || null } : null,
  };
}
export function invByToken(token) {
  if (!/^[\w-]{20,}$/.test(String(token || ''))) throw notFound('الرابط غير صالح');
  const inv = one('SELECT * FROM invoices WHERE public_token = ?', [token]);
  if (!inv) throw notFound('الرابط غير صالح أو انتهى');
  return inv;
}
export const trackUrl = (invoiceId) => publicUrl('/t/' + invoiceToken(invoiceId));

// ---------------- feedback ----------------
export function submitFeedback(inv, { score, comment, tags }) {
  const cfg = FB();
  if (!cfg.enabled) throw bad('التقييم متوقف');
  if (inv.status !== 'issued') throw bad('التقييم متاح بعد استلام السيارة والفاتورة');
  const s = Math.round(num(score));
  if (s < 1 || s > 5) throw bad('اختر من 1 إلى 5 نجوم');
  if (one('SELECT id FROM feedback WHERE invoice_id = ?', [inv.id])) throw bad('تم استلام تقييمك لهذه الزيارة، شكراً لك');
  const created = nowLocal();
  if (created.slice(0, 10) > addDays(String(inv.issued_at).slice(0, 10), 30)) throw bad('انتهت مدة التقييم لهذه الزيارة');
  const points = inv.customer_id && LOY().enabled ? Math.max(0, Math.round(num(cfg.points))) : 0;
  const id = tx(() => {
    const fid = insert('feedback', { branch_id: inv.branch_id, invoice_id: inv.id, customer_id: inv.customer_id, score: s, comment: str(comment, 1000),
      tags: JSON.stringify(Array.isArray(tags) ? tags.slice(0, 8).map((t) => String(t).slice(0, 30)) : []), points });
    if (points) insert('loyalty_moves', { branch_id: inv.branch_id, customer_id: inv.customer_id, points, kind: 'feedback', invoice_id: inv.id, note: 'تقييم الزيارة (استبيان الراشد)' });
    return fid;
  });
  emit('feedback.received', { id, invoice_id: inv.id, number: inv.number, score: s, comment: str(comment, 1000) }, inv.branch_id);
  return { id, points, google_url: cfg.google_url || null };
}

// ---------------- promo codes ----------------
const normCode = (c) => String(c || '').trim().toUpperCase().replace(/[^A-Z0-9؀-ۿ_-]/g, '').slice(0, 24);
export function promoDiscount(p, subtotal) {
  let d = p.kind === 'fixed' ? num(p.value) : (subtotal * num(p.value)) / 100;
  if (p.max_discount) d = Math.min(d, num(p.max_discount));
  return round3(Math.max(0, Math.min(d, subtotal)));
}
function checkPromo(p, subtotal) {
  if (!p || !p.active) throw bad('كود الخصم غير صحيح أو متوقف');
  const d = today();
  if (p.starts_on && d < p.starts_on) throw bad('كود الخصم لم يبدأ بعد');
  if (p.ends_on && d > p.ends_on) throw bad('انتهت صلاحية كود الخصم');
  if (p.max_uses && p.used >= p.max_uses) throw bad('استُنفد عدد مرات استخدام الكود');
  if (subtotal + 1e-9 < num(p.min_total)) throw bad(`الكود يحتاج فاتورة بقيمة ${num(p.min_total)} د.أ على الأقل`);
}
/** inside issueInvoice's transaction */
export function promoOnIssue(invId) {
  const inv = one('SELECT * FROM invoices WHERE id = ?', [invId]);
  if (!inv.promo_code) return;
  const p = one('SELECT * FROM promo_codes WHERE branch_id = ? AND code = ?', [inv.branch_id, inv.promo_code]);
  checkPromo(p, inv.subtotal);
  if (run('UPDATE promo_codes SET used = used + 1 WHERE id = ? AND (max_uses IS NULL OR used < max_uses)', [p.id]).changes !== 1) throw bad('استُنفد عدد مرات استخدام الكود');
}
export function promoOnVoid(invId) {
  const inv = one('SELECT branch_id, promo_code FROM invoices WHERE id = ?', [invId]);
  if (inv?.promo_code) run('UPDATE promo_codes SET used = MAX(0, used - 1) WHERE branch_id = ? AND code = ?', [inv.branch_id, inv.promo_code]);
}

// ---------------- referrals ----------------
export function refCode(customerId) {
  const c = one('SELECT id, ref_code FROM customers WHERE id = ?', [customerId]);
  if (!c) return null;
  if (c.ref_code) return c.ref_code;
  let code;
  do code = 'R' + crypto.randomInt(10000, 99999) + String.fromCharCode(65 + crypto.randomInt(0, 26)); while (one('SELECT 1 x FROM customers WHERE ref_code = ?', [code]));
  run('UPDATE customers SET ref_code = ? WHERE id = ?', [code, c.id]);
  return code;
}
/** inside issueInvoice's transaction: the friend's first paid visit rewards both sides once */
export function referralOnIssue(invId, userId) {
  const cfg = REF();
  if (!cfg.enabled || !LOY().enabled) return;
  const inv = one('SELECT id, branch_id, customer_id FROM invoices WHERE id = ?', [invId]);
  if (!inv.customer_id) return;
  const c = one('SELECT id, name, referred_by FROM customers WHERE id = ?', [inv.customer_id]);
  if (!c?.referred_by || c.referred_by === c.id) return;
  if (one(`SELECT 1 x FROM loyalty_moves WHERE kind = 'referral_friend' AND customer_id = ?`, [c.id])) return;
  if (one(`SELECT COUNT(*) n FROM invoices WHERE customer_id = ? AND status = 'issued' AND id != ?`, [c.id, invId]).n > 0) return; // only a first visit counts
  const fp = Math.round(num(cfg.friend_points)), rp = Math.round(num(cfg.referrer_points));
  if (fp > 0) insert('loyalty_moves', { branch_id: inv.branch_id, customer_id: c.id, points: fp, kind: 'referral_friend', invoice_id: invId, created_by: userId, note: 'هدية أول زيارة بدعوة صديق' });
  if (rp > 0) insert('loyalty_moves', { branch_id: inv.branch_id, customer_id: c.referred_by, points: rp, kind: 'referral', invoice_id: invId, created_by: userId, note: `دعوة صديق: ${c.name}` });
}

// ---------------- portal ----------------
export function portalToken(customerId) {
  const c = one('SELECT portal_token FROM customers WHERE id = ?', [customerId]);
  if (c?.portal_token) return c.portal_token;
  const t = crypto.randomBytes(18).toString('base64url');
  run('UPDATE customers SET portal_token = ? WHERE id = ?', [t, customerId]);
  return t;
}

// ---------------- wait times ----------------
/** minutes a car arriving now would wait before work starts, per department (queue of unstarted services ÷ parallel bays) */
export function waitTimes(branchId) {
  const cap = (getSetting('booking') || {}).capacity || {};
  // started jobs only count what is left of their estimate; waiting jobs count in full; cars that already left are ignored
  const rows = all(`SELECT l.dept, COUNT(*) n, SUM(l.started_at IS NOT NULL) working,
                      SUM(CASE WHEN l.started_at IS NULL THEN COALESCE(s.est_minutes, 20)
                               ELSE MAX(0, COALESCE(s.est_minutes, 20) - (julianday('now','localtime') - julianday(l.started_at)) * 1440) END) mins
                    FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id LEFT JOIN services s ON s.id = l.service_id LEFT JOIN visits v ON v.id = i.visit_id
                    WHERE i.branch_id = ? AND i.status = 'draft' AND l.kind = 'service' AND l.finished_at IS NULL AND date(i.created_at) = ? AND v.exited_at IS NULL
                    GROUP BY l.dept`, [branchId, today()]);
  const depts = all('SELECT code, name FROM departments WHERE active = 1 ORDER BY sort');
  return depts.map((d) => {
    const r = rows.find((x) => x.dept === d.code) || { n: 0, mins: 0, working: 0 };
    const bays = Math.max(1, num(cap[d.code], 1));
    const wait = Math.min(180, Math.round((r.mins || 0) / bays));
    return { dept: d.code, name: d.name, queue: r.n, working: r.working || 0, minutes: wait, level: wait <= 10 ? 'low' : wait <= 30 ? 'mid' : 'high' };
  });
}

// ---------------- campaigns ----------------
const SEGMENTS = {
  lapsed: 'عملاء انقطعوا عن الزيارة', vip: 'أعلى العملاء إنفاقاً', points: 'عملاء لديهم نقاط غير مستخدمة', new: 'عملاء جدد (زيارة واحدة)', all: 'كل العملاء الموافقين على الرسائل',
};
function segmentRows(branch, segment, p = {}) {
  const base = `FROM customers c LEFT JOIN invoices i ON i.customer_id = c.id AND i.status = 'issued'
                WHERE c.branch_id = ? AND COALESCE(c.no_messages,0) = 0 AND c.phone IS NOT NULL AND c.phone != '' GROUP BY c.id`;
  const sel = `SELECT c.id, c.name, c.phone, COUNT(i.id) visits, COALESCE(SUM(i.total),0) spent, MAX(i.issued_at) last_visit `;
  let rows = all(sel + base, [branch]);
  const d = Math.max(7, num(p.days, 60));
  if (segment === 'lapsed') rows = rows.filter((r) => r.last_visit && r.last_visit.slice(0, 10) < addDays(today(), -d));
  else if (segment === 'vip') rows = rows.sort((a, b) => b.spent - a.spent).slice(0, Math.max(5, Math.min(500, num(p.top, 50)))).filter((r) => r.spent > 0);
  else if (segment === 'points') { const min = Math.max(1, num(p.min_points, 100)); rows = rows.map((r) => ({ ...r, points: pointsBalance(r.id) })).filter((r) => r.points >= min); }
  else if (segment === 'new') rows = rows.filter((r) => r.visits === 1 && r.last_visit?.slice(0, 10) >= addDays(today(), -d));
  else if (segment !== 'all') throw bad('شريحة غير معروفة');
  return rows.filter((r) => intlPhone(r.phone));
}
const fill = (body, r, b) => body.replace(/\{name\}/g, r.name && r.name !== 'عميل نقدي' ? r.name : '').replace(/\{points\}/g, String(r.points ?? pointsBalance(r.id))).replace(/\{branch\}/g, b?.name || '').replace(/\s{2,}/g, ' ').trim();

export default (r) => {
  // ---------- public (no login) ----------
  r.get('/api/public/track/:token', (ctx) => trackView(invByToken(ctx.params.token)));
  r.post('/api/public/track/:token/feedback', (ctx) => {
    const inv = invByToken(ctx.params.token);
    return submitFeedback(inv, ctx.body || {});
  });
  r.get('/api/public/portal/:token', (ctx) => {
    if (!/^[\w-]{20,}$/.test(String(ctx.params.token || ''))) throw notFound('الرابط غير صالح');
    const c = one('SELECT id, branch_id, name, phone, created_at FROM customers WHERE portal_token = ?', [ctx.params.token]);
    if (!c) throw notFound('الرابط غير صالح أو انتهى');
    const l = LOY(), rc = REF();
    const pts = pointsBalance(c.id);
    const invoices = all(`SELECT i.id, i.number, i.issued_at, i.total, i.status, i.public_token, v.plate FROM invoices i LEFT JOIN vehicles v ON v.id = i.vehicle_id
                          WHERE i.customer_id = ? AND i.status IN ('issued','void') ORDER BY i.issued_at DESC LIMIT 30`, [c.id]);
    const vehicles = all('SELECT id, plate, make, model, color, odometer FROM vehicles WHERE customer_id = ?', [c.id]).map((v) => {
      const oil = one(`SELECT json_extract(l.meta,'$.next_change_date') date, json_extract(l.meta,'$.next_change_km') km FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
                       WHERE i.vehicle_id = ? AND i.status = 'issued' AND l.dept = 'oil' AND json_extract(l.meta,'$.next_change_date') IS NOT NULL ORDER BY i.issued_at DESC LIMIT 1`, [v.id]);
      const warranty = all(`SELECT l.description, json_extract(l.meta,'$.warranty_until') until FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
                            WHERE i.vehicle_id = ? AND i.status = 'issued' AND json_extract(l.meta,'$.warranty_until') >= ?`, [v.id, today()]);
      return { plate: v.plate, car: [v.make, v.model, v.color].filter(Boolean).join(' '), odometer: v.odometer, next_oil: oil, warranty };
    });
    const subs = all(`SELECT s.plate, s.end_date, s.washes_total, s.washes_used, p.name FROM subscriptions s JOIN sub_plans p ON p.id = s.plan_id
                      WHERE s.customer_id = ? AND s.status = 'active' AND s.end_date >= ?`, [c.id, today()]);
    const appts = all(`SELECT a.start_at, a.dept, a.status, a.token, d.name dept_name FROM appointments a LEFT JOIN departments d ON d.code = a.dept
                       WHERE a.customer_id = ? AND a.start_at >= ? AND a.status IN ('booked','confirmed') ORDER BY a.start_at LIMIT 5`, [c.id, nowLocal()]);
    const b = one('SELECT code, name, phone FROM branches WHERE id = ?', [c.branch_id]);
    return {
      name: c.name, since: c.created_at, branch: b,
      points: l.enabled ? { balance: pts, value: round3(pts * num(l.point_value, 0.01)), min_redeem: l.min_redeem || 100 } : null,
      referral: rc.enabled && l.enabled ? { code: refCode(c.id), referrer_points: rc.referrer_points, friend_points: rc.friend_points } : null,
      vehicles, subscriptions: subs, appointments: appts,
      invoices: invoices.map(({ public_token, id, ...i }) => ({ ...i, link: public_token ? '/r/' + public_token : null })),
    };
  });
  r.get('/api/public/wait/:branch', (ctx) => {
    const b = one('SELECT id, code, name FROM branches WHERE (code = ? OR id = ?) AND active = 1', [String(ctx.params.branch).toUpperCase(), num(ctx.params.branch)]);
    if (!b) throw notFound('الفرع غير موجود');
    return { branch: b.code, at: nowLocal(), depts: waitTimes(b.id) };
  });

  // ---------- staff ----------
  r.get('/api/invoices/:id/track-link', perm('invoices.create', 'visits.manage'), (ctx) => {
    ownRow('invoices', ctx.params.id, ctx);
    return { url: trackUrl(Number(ctx.params.id)) };
  });
  r.post('/api/invoices/:id/track-send', perm('invoices.create', 'visits.manage'), (ctx) => {
    ownRow('invoices', ctx.params.id, ctx);
    const inv = one('SELECT i.*, c.phone, v.plate FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id LEFT JOIN vehicles v ON v.id = i.vehicle_id WHERE i.id = ?', [ctx.params.id]);
    const b = one('SELECT name FROM branches WHERE id = ?', [inv.branch_id]);
    const res = queueMessage({ branch_id: inv.branch_id, customer_id: inv.customer_id, phone: inv.phone || ctx.body.phone, kind: 'tracking', ref_type: 'invoice', ref_id: inv.id, created_by: ctx.user.id, force: true,
      body: `${b?.name || 'الراشد'}: استلمنا سيارتك ${inv.plate || ''}. تابع حالتها مباشرة من هنا: ${trackUrl(inv.id)}` });
    if (res.skipped) throw bad(res.skipped);
    return res;
  });

  // promo code on a draft job card — a preset code does not need the discount permission
  r.post('/api/invoices/:id/promo', perm('invoices.create', 'invoices.issue'), (ctx) => {
    const inv = ownRow('invoices', ctx.params.id, ctx);
    if (inv.status !== 'draft') throw bad('الكود يُطبّق قبل إصدار الفاتورة');
    const code = normCode(ctx.body.code);
    if (!code) {
      if (inv.promo_code) { run('UPDATE invoices SET promo_code = NULL, discount = 0 WHERE id = ?', [inv.id]); recalc(inv.id); audit(ctx, 'update', 'invoice', inv.id, { summary: `إزالة كود الخصم ${inv.promo_code}` }); }
      return { ok: true, removed: true };
    }
    const p = one('SELECT * FROM promo_codes WHERE branch_id = ? AND code = ?', [inv.branch_id, code]);
    recalc(inv.id);
    const sub = one('SELECT subtotal FROM invoices WHERE id = ?', [inv.id]).subtotal;
    checkPromo(p, sub);
    const d = promoDiscount(p, sub);
    run('UPDATE invoices SET promo_code = ?, discount = ? WHERE id = ?', [code, d, inv.id]);
    recalc(inv.id);
    audit(ctx, 'update', 'invoice', inv.id, { summary: `كود خصم ${code} على أمر العمل #${inv.id} (−${d} د.أ)` });
    return { ok: true, code, discount: d };
  });
  r.get('/api/promos', perm('customers.manage', 'invoices.issue'), (ctx) => all('SELECT * FROM promo_codes WHERE branch_id = ? ORDER BY active DESC, id DESC', [ctx.branch]));
  r.post('/api/promos', perm('settings.manage', 'invoices.discount'), (ctx) => {
    const b = ctx.body || {};
    const code = normCode(b.code) || 'RS' + crypto.randomInt(1000, 9999);
    const kind = b.kind === 'fixed' ? 'fixed' : 'percent';
    const value = num(b.value);
    if (!(value > 0) || (kind === 'percent' && value > 100)) throw bad('قيمة الخصم غير صحيحة');
    if (one('SELECT 1 x FROM promo_codes WHERE branch_id = ? AND code = ?', [ctx.branch, code])) throw bad('الكود موجود مسبقاً');
    const id = insert('promo_codes', { branch_id: ctx.branch, code, kind, value, min_total: num(b.min_total), max_discount: b.max_discount ? num(b.max_discount) : null,
      max_uses: b.max_uses ? Math.round(num(b.max_uses)) : null, starts_on: b.starts_on || null, ends_on: b.ends_on || null, note: str(b.note, 200), created_by: ctx.user.id });
    audit(ctx, 'create', 'promo_code', id, { summary: `كود خصم ${code} (${value}${kind === 'percent' ? '%' : ' د.أ'})` });
    return one('SELECT * FROM promo_codes WHERE id = ?', [id]);
  });
  r.put('/api/promos/:id', perm('settings.manage', 'invoices.discount'), (ctx) => {
    const p = one('SELECT * FROM promo_codes WHERE id = ? AND branch_id = ?', [ctx.params.id, ctx.branch]);
    if (!p) throw notFound();
    const b = ctx.body || {};
    update('promo_codes', p.id, { active: b.active != null ? (b.active ? 1 : 0) : undefined, ends_on: b.ends_on !== undefined ? b.ends_on || null : undefined,
      max_uses: b.max_uses !== undefined ? (b.max_uses ? Math.round(num(b.max_uses)) : null) : undefined, note: b.note !== undefined ? str(b.note, 200) : undefined });
    audit(ctx, 'update', 'promo_code', p.id, { summary: `تعديل كود ${p.code}` });
    return one('SELECT * FROM promo_codes WHERE id = ?', [p.id]);
  });

  // feedback dashboard
  r.get('/api/feedback', perm('customers.manage', 'reports.view'), (ctx) => {
    const from = ctx.query.from || addDays(today(), -30), to = ctx.query.to || today();
    const rows = all(`SELECT f.*, c.name customer_name, c.phone, i.number, v.plate FROM feedback f JOIN invoices i ON i.id = f.invoice_id
                      LEFT JOIN customers c ON c.id = f.customer_id LEFT JOIN vehicles v ON v.id = i.vehicle_id
                      WHERE f.branch_id = ? AND date(f.created_at) BETWEEN ? AND ? ORDER BY f.id DESC LIMIT 500`, [ctx.branch, from, to]);
    const issued = one(`SELECT COUNT(*) n FROM invoices WHERE branch_id = ? AND status = 'issued' AND customer_id IS NOT NULL AND date(issued_at) BETWEEN ? AND ?`, [ctx.branch, from, to]).n;
    const n = rows.length, dist = [1, 2, 3, 4, 5].map((s) => rows.filter((x) => x.score === s).length);
    const low = FB().low_score;
    const byDept = all(`SELECT l.dept, AVG(f.score) avg, COUNT(DISTINCT f.id) n FROM feedback f JOIN invoice_lines l ON l.invoice_id = f.invoice_id
                        WHERE f.branch_id = ? AND date(f.created_at) BETWEEN ? AND ? GROUP BY l.dept`, [ctx.branch, from, to]).map((d) => ({ ...d, avg: round3(d.avg) }));
    return {
      from, to, rows, settings: FB(), by_dept: byDept,
      stats: { count: n, avg: n ? round3(rows.reduce((a, x) => a + x.score, 0) / n) : null, dist, response_rate: issued ? round3((n / issued) * 100) : null,
        csat: n ? round3((rows.filter((x) => x.score >= 4).length / n) * 100) : null,
        nps: n ? Math.round(((dist[4] - dist[0] - dist[1] - dist[2]) / n) * 100) : null, open_issues: rows.filter((x) => x.score <= low && !x.resolved_at).length },
    };
  });
  r.post('/api/feedback/:id/resolve', perm('customers.manage'), (ctx) => {
    const f = one('SELECT * FROM feedback WHERE id = ? AND branch_id = ?', [ctx.params.id, ctx.branch]);
    if (!f) throw notFound();
    const note = str(ctx.body.resolution, 500);
    if (!note) throw bad('اكتب ما تم مع العميل');
    update('feedback', f.id, { resolved_at: nowLocal(), resolved_by: ctx.user.id, resolution: note });
    audit(ctx, 'update', 'feedback', f.id, { summary: `معالجة تقييم ${f.score}★: ${note}` });
    return { ok: true };
  });
  r.put('/api/growth/settings', perm('settings.manage'), (ctx) => {
    const b = ctx.body || {};
    if (b.feedback) {
      const g = String(b.feedback.google_url || '').trim();
      if (g && !/^https:\/\/(g\.page|maps\.app\.goo\.gl|search\.google\.com|www\.google\.com|maps\.google\.com|goo\.gl)\//.test(g)) throw bad('رابط تقييم قوقل يجب أن يكون رابطاً من Google');
      setSetting('feedback', { ...FB(), enabled: !!b.feedback.enabled, points: Math.max(0, Math.min(500, Math.round(num(b.feedback.points)))), google_url: g, low_score: Math.max(1, Math.min(4, Math.round(num(b.feedback.low_score, 3)))) });
    }
    if (b.referral) setSetting('referral', { ...REF(), enabled: !!b.referral.enabled, referrer_points: Math.max(0, Math.round(num(b.referral.referrer_points))), friend_points: Math.max(0, Math.round(num(b.referral.friend_points))) });
    audit(ctx, 'update', 'settings', null, { summary: 'إعدادات التقييمات والإحالات' });
    return { feedback: FB(), referral: REF() };
  });

  // referrals
  r.get('/api/referrals', perm('customers.manage'), (ctx) => {
    const top = all(`SELECT c.id, c.name, c.phone, c.ref_code, COUNT(f.id) friends,
                       (SELECT COALESCE(SUM(points),0) FROM loyalty_moves m WHERE m.customer_id = c.id AND m.kind = 'referral') earned
                     FROM customers c JOIN customers f ON f.referred_by = c.id WHERE c.branch_id = ? GROUP BY c.id ORDER BY friends DESC LIMIT 100`, [ctx.branch]);
    const converted = one(`SELECT COUNT(*) n FROM loyalty_moves WHERE branch_id = ? AND kind = 'referral_friend'`, [ctx.branch]).n;
    const invited = one('SELECT COUNT(*) n FROM customers WHERE branch_id = ? AND referred_by IS NOT NULL', [ctx.branch]).n;
    return { settings: REF(), top, invited, converted };
  });
  r.get('/api/customers/:id/growth', perm('customers.manage'), (ctx) => {
    const c = ownRow('customers', ctx.params.id, ctx);
    const by = c.referred_by ? one('SELECT id, name FROM customers WHERE id = ?', [c.referred_by]) : null;
    return { ref_code: refCode(c.id), referred_by: by, portal: publicUrl('/me/' + portalToken(c.id)),
      feedback: all('SELECT f.score, f.comment, f.created_at, i.number FROM feedback f JOIN invoices i ON i.id = f.invoice_id WHERE f.customer_id = ? ORDER BY f.id DESC LIMIT 10', [c.id]) };
  });
  r.post('/api/customers/:id/referral', perm('customers.manage'), (ctx) => {
    const c = ownRow('customers', ctx.params.id, ctx);
    if (c.referred_by) throw bad('العميل مسجل بدعوة سابقة');
    const code = normCode(ctx.body.code);
    const ref = one('SELECT id, name FROM customers WHERE ref_code = ?', [code]);
    if (!ref) throw bad('كود الدعوة غير صحيح');
    if (ref.id === c.id) throw bad('لا يمكن للعميل دعوة نفسه');
    if (one(`SELECT COUNT(*) n FROM invoices WHERE customer_id = ? AND status = 'issued'`, [c.id]).n > 0) throw bad('الدعوة للعملاء الجدد فقط (قبل أول فاتورة)');
    run('UPDATE customers SET referred_by = ? WHERE id = ?', [ref.id, c.id]);
    audit(ctx, 'update', 'customer', c.id, { summary: `${c.name} مدعو من ${ref.name} (${code})` });
    return { ok: true, referred_by: ref };
  });
  r.post('/api/customers/:id/portal-send', perm('customers.manage'), (ctx) => {
    const c = ownRow('customers', ctx.params.id, ctx);
    const b = one('SELECT name FROM branches WHERE id = ?', [c.branch_id]);
    const res = queueMessage({ branch_id: c.branch_id, customer_id: c.id, phone: c.phone, kind: 'portal', ref_type: 'customer', ref_id: c.id, created_by: ctx.user.id, force: true,
      body: `${b?.name || 'الراشد'}: صفحتك الخاصة — نقاطك، فواتيرك، موعد غيار الزيت القادم وكود دعوة أصدقائك: ${publicUrl('/me/' + portalToken(c.id))}` });
    if (res.skipped) throw bad(res.skipped);
    return res;
  });

  // campaigns
  r.get('/api/campaigns', perm('customers.manage'), (ctx) => ({ segments: SEGMENTS, rows: all('SELECT * FROM campaigns WHERE branch_id = ? ORDER BY id DESC LIMIT 100', [ctx.branch]) }));
  r.post('/api/campaigns/preview', perm('customers.manage'), (ctx) => {
    const rows = segmentRows(ctx.branch, ctx.body.segment, ctx.body.params || {});
    const b = one('SELECT name FROM branches WHERE id = ?', [ctx.branch]);
    return { audience: rows.length, sample: rows.slice(0, 5).map((r) => ({ name: r.name, text: fill(String(ctx.body.body || ''), r, b) })) };
  });
  r.post('/api/campaigns', perm('customers.manage'), (ctx) => {
    const { name, segment, params = {} } = ctx.body;
    const body = str(ctx.body.body, 700);
    if (!str(name, 80) || !body) throw bad('اكتب اسم الحملة ونص الرسالة');
    if (!SEGMENTS[segment]) throw bad('شريحة غير معروفة');
    const rows = segmentRows(ctx.branch, segment, params).slice(0, 1000);
    const b = one('SELECT name FROM branches WHERE id = ?', [ctx.branch]);
    const cid = insert('campaigns', { branch_id: ctx.branch, name: str(name, 80), segment, params: JSON.stringify(params), body, audience: rows.length, created_by: ctx.user.id });
    let queued = 0, skipped = 0;
    for (const r of rows) {
      const res = queueMessage({ branch_id: ctx.branch, customer_id: r.id, phone: r.phone, kind: 'campaign', ref_type: 'campaign:' + cid, ref_id: r.id, created_by: ctx.user.id, body: fill(body, r, b) });
      if (res.id) queued++; else skipped++;
    }
    update('campaigns', cid, { queued, skipped });
    audit(ctx, 'create', 'campaign', cid, { summary: `حملة "${name}" — ${queued} رسالة (${SEGMENTS[segment]})` });
    return one('SELECT * FROM campaigns WHERE id = ?', [cid]);
  });

  r.get('/api/wait-times', perm('visits.manage', 'dashboard.view'), (ctx) => waitTimes(ctx.branch));
};
