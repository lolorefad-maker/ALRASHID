// 2) Digital vehicle inspection (DVI): a checklist with traffic-light status, notes and photos on every job card.
// 3) Online approval: items marked "watch/urgent" can carry a recommended service + price; the customer approves or declines
//    from the tracking page and approved work is added to the job card automatically (priced from the service list).
import { db, all, one, insert, update, run, tx, nowLocal, round3, getSetting } from '../core/db.js';
import { bad, notFound, num, str } from '../core/http.js';
import { perm, audit, ownRow, canDept } from '../core/auth.js';
import { queueMessage } from '../lib/messaging.js';
import { buildLine, recalc } from './invoices.js';
import { trackUrl, invByToken } from './growth.js';
import { emit } from '../lib/webhooks.js';

db.exec(`
CREATE TABLE IF NOT EXISTS inspections (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL, invoice_id INTEGER NOT NULL UNIQUE, status TEXT DEFAULT 'draft', odometer REAL, notes TEXT,
  created_by INTEGER, created_at TEXT DEFAULT (datetime('now','localtime')), sent_at TEXT
);
CREATE TABLE IF NOT EXISTS inspection_items (
  id INTEGER PRIMARY KEY, inspection_id INTEGER NOT NULL REFERENCES inspections(id) ON DELETE CASCADE, dept TEXT, area TEXT NOT NULL,
  status TEXT DEFAULT 'unchecked', note TEXT, photo TEXT, service_id INTEGER, price REAL, decision TEXT, decided_at TEXT, line_id INTEGER, sort INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_inspi ON inspection_items(inspection_id);
`);

export const CHECKLIST = [
  ['tires', 'الإطارات الأمامية (عمق النقشة والضغط)'], ['tires', 'الإطارات الخلفية (عمق النقشة والضغط)'], ['tires', 'الإطار الاحتياطي'],
  ['oil', 'مستوى ولون زيت المحرك'], ['oil', 'سائل التبريد (الرديتر)'], ['oil', 'زيت الفرامل'], ['oil', 'زيت الجير / الباور'],
  ['oil', 'فلتر الهواء'], ['oil', 'تسريبات أسفل المحرك'],
  ['electric', 'البطارية (الفولت وأقطاب التوصيل)'], ['electric', 'الأضواء الأمامية والخلفية والإشارات'], ['electric', 'لمبات التحذير على الطبلون'],
  ['accessories', 'مساحات الزجاج وسائلها'], ['wash', 'حالة الطلاء والخدوش'], ['wash', 'الزجاج الأمامي (شعر / كسر)'],
];
const ST = ['unchecked', 'ok', 'watch', 'urgent'];
const MAX_PHOTO = 450_000; // a resized JPEG data URL from the phone camera

function load(invoiceId) {
  const i = one('SELECT * FROM inspections WHERE invoice_id = ?', [invoiceId]);
  if (!i) return null;
  const items = all(`SELECT it.*, s.name service_name FROM inspection_items it LEFT JOIN services s ON s.id = it.service_id WHERE it.inspection_id = ? ORDER BY it.sort, it.id`, [i.id]);
  const sum = (f) => items.filter(f).length;
  return { ...i, items, summary: { ok: sum((x) => x.status === 'ok'), watch: sum((x) => x.status === 'watch'), urgent: sum((x) => x.status === 'urgent'), unchecked: sum((x) => x.status === 'unchecked'),
    recommended: round3(items.filter((x) => x.price > 0 && x.status !== 'ok').reduce((a, x) => a + x.price, 0)), approved: round3(items.filter((x) => x.decision === 'approved').reduce((a, x) => a + (x.price || 0), 0)) } };
}
/** what the customer sees (no internal ids beyond the item id they decide on) */
export function publicInspection(invoiceId) {
  const i = load(invoiceId);
  if (!i || i.status === 'draft') return null;
  return { sent_at: i.sent_at, notes: i.notes, summary: i.summary,
    items: i.items.filter((x) => x.status !== 'unchecked').map((x) => ({ id: x.id, area: x.area, dept: x.dept, status: x.status, note: x.note, photo: x.photo, service: x.service_name, price: x.price, decision: x.decision })) };
}

/** the customer's decision from the tracking page */
export function decide(inv, itemId, decision) {
  if (!['approved', 'declined'].includes(decision)) throw bad('قرار غير معروف');
  const insp = one(`SELECT * FROM inspections WHERE invoice_id = ? AND status != 'draft'`, [inv.id]);
  if (!insp) throw notFound();
  const it = one('SELECT * FROM inspection_items WHERE id = ? AND inspection_id = ?', [itemId, insp.id]);
  if (!it || !(it.price > 0) || it.status === 'ok') throw bad('هذا البند لا يحتاج موافقة');
  if (it.decision) throw bad('تم تسجيل قرارك على هذا البند مسبقاً — تواصل مع الفرع للتغيير');
  if (inv.status !== 'draft') throw bad('صدرت الفاتورة — تواصل مع الفرع لإضافة الخدمة');
  const out = tx(() => {
    let lineId = null;
    if (decision === 'approved') {
      const line = it.service_id
        ? buildLine({ kind: 'service', service_id: it.service_id, unit_price: it.price, meta: { from_inspection: it.id } }, it.dept || 'oil', 'dvi' + it.id, inv.branch_id)
        : buildLine({ kind: 'labor', description: it.area, unit_price: it.price, meta: { from_inspection: it.id } }, it.dept || 'oil', 'dvi' + it.id, inv.branch_id);
      if (!one('SELECT code FROM departments WHERE code = ?', [line.dept])) line.dept = 'oil';
      lineId = insert('invoice_lines', { invoice_id: inv.id, ...line });
      recalc(inv.id);
    }
    update('inspection_items', it.id, { decision, decided_at: nowLocal(), line_id: lineId });
    insert('audit_log', { user_id: null, user_name: 'العميل (رابط التتبع)', action: 'update', entity: 'inspection_item', entity_id: String(it.id), summary: `العميل ${decision === 'approved' ? 'وافق على' : 'رفض'}: ${it.area}${it.price ? ` (${it.price} د.أ)` : ''} — أمر العمل #${inv.id}`, branch_id: inv.branch_id });
    return { decision, line_id: lineId };
  });
  emit('inspection.decided', { invoice_id: inv.id, item: it.area, price: it.price, decision }, inv.branch_id);
  return out;
}

export default (r) => {
  r.get('/api/public/track/:token/inspection', (ctx) => publicInspection(invByToken(ctx.params.token).id) || (() => { throw notFound(); })());
  r.post('/api/public/track/:token/decide', (ctx) => decide(invByToken(ctx.params.token), Number(ctx.body?.item_id), ctx.body?.decision));
  r.get('/api/invoices/:id/inspection', perm('invoices.create', 'invoices.view_all'), (ctx) => {
    ownRow('invoices', ctx.params.id, ctx);
    return { inspection: load(Number(ctx.params.id)), checklist: CHECKLIST.map(([dept, area]) => ({ dept, area })) };
  });
  r.post('/api/invoices/:id/inspection', perm('invoices.create'), (ctx) => {
    const inv = ownRow('invoices', ctx.params.id, ctx);
    if (inv.status === 'void') throw bad('الفاتورة ملغاة');
    if (one('SELECT id FROM inspections WHERE invoice_id = ?', [inv.id])) return { inspection: load(inv.id) };
    tx(() => {
      const iid = insert('inspections', { branch_id: inv.branch_id, invoice_id: inv.id, created_by: ctx.user.id, odometer: ctx.body.odometer ? num(ctx.body.odometer) : null });
      CHECKLIST.forEach(([dept, area], k) => insert('inspection_items', { inspection_id: iid, dept, area, sort: k }));
    });
    audit(ctx, 'create', 'inspection', inv.id, { summary: `بدء فحص رقمي لأمر العمل #${inv.id}` });
    return { inspection: load(inv.id) };
  });
  r.post('/api/invoices/:id/inspection/items', perm('invoices.create'), (ctx) => {
    const inv = ownRow('invoices', ctx.params.id, ctx);
    const insp = one('SELECT * FROM inspections WHERE invoice_id = ?', [inv.id]);
    if (!insp) throw notFound('ابدأ الفحص أولاً');
    const area = str(ctx.body.area, 120);
    if (!area) throw bad('اكتب اسم البند');
    insert('inspection_items', { inspection_id: insp.id, dept: ctx.body.dept || null, area, sort: 999 });
    return { inspection: load(inv.id) };
  });
  r.put('/api/inspection-items/:id', perm('invoices.create'), (ctx) => {
    const it = one('SELECT it.*, i.invoice_id FROM inspection_items it JOIN inspections i ON i.id = it.inspection_id WHERE it.id = ?', [ctx.params.id]);
    if (!it) throw notFound();
    const inv = ownRow('invoices', it.invoice_id, ctx);
    if (it.dept && !canDept(ctx.user, it.dept)) throw bad('هذا البند لقسم آخر');
    if (it.decision) throw bad('العميل قرر على هذا البند — لا يمكن تعديله');
    const b = ctx.body || {};
    const patch = {};
    if (b.status !== undefined) { if (!ST.includes(b.status)) throw bad('حالة غير معروفة'); patch.status = b.status; }
    if (b.note !== undefined) patch.note = str(b.note, 400);
    if (b.photo !== undefined) {
      if (b.photo && (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(b.photo) || b.photo.length > MAX_PHOTO)) throw bad('الصورة غير صالحة أو كبيرة جداً');
      patch.photo = b.photo || null;
    }
    if (b.service_id !== undefined) {
      if (b.service_id) {
        const s = one('SELECT id, price, dept FROM services WHERE id = ? AND branch_id = ?', [b.service_id, inv.branch_id]);
        if (!s) throw bad('الخدمة غير موجودة');
        patch.service_id = s.id; patch.dept = s.dept;
        if (b.price === undefined) patch.price = s.price;
      } else patch.service_id = null;
    }
    if (b.price !== undefined) patch.price = b.price === '' || b.price == null ? null : round3(Math.max(0, num(b.price)));
    update('inspection_items', it.id, patch);
    return { inspection: load(inv.id) };
  });
  r.post('/api/invoices/:id/inspection/send', perm('invoices.create'), (ctx) => {
    const inv = ownRow('invoices', ctx.params.id, ctx);
    const insp = load(inv.id);
    if (!insp) throw notFound('ابدأ الفحص أولاً');
    if (insp.summary.unchecked === insp.items.length) throw bad('افحص بنداً واحداً على الأقل');
    update('inspections', insp.id, { status: 'sent', sent_at: nowLocal(), notes: ctx.body.notes !== undefined ? str(ctx.body.notes, 600) : insp.notes });
    const c = one('SELECT c.id, c.phone FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id WHERE i.id = ?', [inv.id]);
    const b = one('SELECT name FROM branches WHERE id = ?', [inv.branch_id]);
    const s = insp.summary;
    const body = `${b?.name || 'الراشد'}: تقرير فحص سيارتك جاهز — ${s.ok} سليم${s.watch ? `، ${s.watch} يحتاج متابعة` : ''}${s.urgent ? `، ${s.urgent} عاجل` : ''}. شاهد الصور ووافق على الإصلاح من هنا: ${trackUrl(inv.id)}`;
    const msg = c?.phone ? queueMessage({ branch_id: inv.branch_id, customer_id: c.id, phone: c.phone, kind: 'inspection', ref_type: 'invoice', ref_id: inv.id, created_by: ctx.user.id, force: true, body }) : { skipped: 'لا يوجد رقم للعميل' };
    audit(ctx, 'update', 'inspection', inv.id, { summary: `إرسال تقرير الفحص لأمر العمل #${inv.id}` });
    return { inspection: load(inv.id), url: trackUrl(inv.id), message: msg };
  });
};
