// Customer messages: outbox, manual sends, "car ready" / receipt buttons, public receipt link
import { all, one, update, nowLocal, today, getSetting } from '../core/db.js';
import { bad, notFound, str, num } from '../core/http.js';
import { perm, audit, ownRow } from '../core/auth.js';
import { queueMessage, deliver, notifyCarReady, notifyReceipt, waLink, KINDS, intlPhone } from '../lib/messaging.js';

const view = (m) => ({ ...m, body: m.kind === 'reset_code' ? 'رمز استعادة كلمة المرور (مخفي)' : m.body, link: m.status === 'manual' && m.kind !== 'reset_code' ? waLink(m.phone, m.body) : null });

export default (r) => {
  r.get('/api/messages', perm('customers.manage'), (ctx) => {
    const date = ctx.query.date || today();
    const where = ['(m.branch_id = ? OR m.branch_id IS NULL)', 'date(m.created_at) = ?'];
    const p = [ctx.branch, date];
    if (ctx.query.status) { where.push('m.status = ?'); p.push(ctx.query.status); }
    const rows = all(`SELECT m.*, c.name customer_name FROM messages m LEFT JOIN customers c ON c.id = m.customer_id WHERE ${where.join(' AND ')} ORDER BY m.id DESC LIMIT 500`, p).map(view);
    const pending = one(`SELECT COUNT(*) n FROM messages WHERE (branch_id = ? OR branch_id IS NULL) AND status IN ('manual','failed') AND kind != 'reset_code' AND created_at >= datetime('now','localtime','-3 days')`, [ctx.branch]).n;
    return { rows, pending, kinds: KINDS, provider: getSetting('messaging')?.provider || 'link' };
  });

  // a message written by staff to one customer
  r.post('/api/messages', perm('customers.manage'), (ctx) => {
    const c = ctx.body.customer_id ? ownRow('customers', ctx.body.customer_id, ctx) : null;
    const body = str(ctx.body.body, 1000);
    if (!body) throw bad('اكتب نص الرسالة');
    const phone = c?.phone || ctx.body.phone;
    if (!intlPhone(phone)) throw bad('لا يوجد رقم موبايل صالح');
    const res = queueMessage({ branch_id: ctx.branch, customer_id: c?.id, phone, kind: 'manual', body, created_by: ctx.user.id, force: true });
    if (res.skipped) throw bad(res.skipped);
    audit(ctx, 'create', 'message', res.id, { summary: `رسالة إلى ${c?.name || phone}` });
    return res;
  });

  // staff tapped "send via WhatsApp" (link mode) → mark it as sent
  r.post('/api/messages/:id/sent', perm('customers.manage'), (ctx) => {
    const m = one('SELECT * FROM messages WHERE id = ? AND (branch_id = ? OR branch_id IS NULL)', [ctx.params.id, ctx.branch]);
    if (!m || m.kind === 'reset_code') throw notFound();
    update('messages', m.id, { status: 'sent', sent_at: nowLocal(), error: null });
    return { ok: true };
  });
  r.post('/api/messages/:id/retry', perm('customers.manage'), async (ctx) => {
    const m = one('SELECT * FROM messages WHERE id = ? AND (branch_id = ? OR branch_id IS NULL)', [ctx.params.id, ctx.branch]);
    if (!m || m.kind === 'reset_code') throw notFound();
    if (m.status !== 'failed') throw bad('الرسالة ليست فاشلة');
    return view(await deliver(m.id));
  });

  r.post('/api/invoices/:id/notify-ready', perm('invoices.create', 'visits.manage'), (ctx) => {
    ownRow('invoices', ctx.params.id, ctx);
    const res = notifyCarReady(Number(ctx.params.id), { user: ctx.user, force: true });
    if (res.skipped) throw bad(res.skipped);
    return res;
  });
  r.post('/api/invoices/:id/send-receipt', perm('invoices.issue', 'invoices.view_all'), (ctx) => {
    ownRow('invoices', ctx.params.id, ctx);
    const res = notifyReceipt(Number(ctx.params.id), { user: ctx.user, force: true });
    if (res.skipped) throw bad(res.skipped);
    return res;
  });

  // public receipt for the customer's phone — unguessable token, minimal data, no costs, no internal notes
  r.get('/api/public/receipt/:token', (ctx) => {
    const t = String(ctx.params.token || '');
    if (t.length < 20) throw notFound();
    const inv = one(`SELECT i.id, i.number, i.status, i.issued_at, i.subtotal, i.discount, i.points_discount, i.tax, i.total, i.paid, i.payment_method, i.einv_qr, i.branch_id,
                            v.plate, c.name customer_name FROM invoices i LEFT JOIN vehicles v ON v.id = i.vehicle_id LEFT JOIN customers c ON c.id = i.customer_id
                     WHERE i.public_token = ? AND i.status IN ('issued','void')`, [t]);
    if (!inv) throw notFound('الفاتورة غير موجودة');
    const b = one('SELECT name, phone, address, tax_number FROM branches WHERE id = ?', [inv.branch_id]);
    const lines = all('SELECT description, qty, unit_price, discount, line_total FROM invoice_lines WHERE invoice_id = ? ORDER BY id', [inv.id]);
    delete inv.id; delete inv.branch_id;
    return { ...inv, branch: b, lines, footer: getSetting('invoice')?.footer || '' };
  });
};
