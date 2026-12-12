// JoFotara routes: preview XML, submit, credit notes, status list
import { all, one, run, getSetting, nowLocal, parseJSON } from '../core/db.js';
import { bad, notFound, send } from '../core/http.js';
import { perm, audit, ownRow } from '../core/auth.js';
import { branchEinvoice } from '../bootstrap.js';
import { dateRange } from '../lib/util.js';
import { buildInvoiceXML, nextICV, submitToJoFotara } from '../lib/jofotara.js';
import { getInvoice } from './invoices.js';

async function submit(invoiceId, ctx) {
  const inv = getInvoice(invoiceId);
  if (inv.status !== 'issued') throw bad('يمكن إرسال الفواتير الصادرة فقط');
  if (inv.einv_status === 'submitted') throw bad('الفاتورة مرسلة مسبقاً');
  const icv = inv.einv_icv || nextICV(inv.branch_id);
  const { xml, uuid } = buildInvoiceXML(inv, { icv, uuid: inv.einv_uuid || undefined });
  run('UPDATE invoices SET einv_icv = ?, einv_uuid = ? WHERE id = ?', [icv, uuid, inv.id]);
  let result;
  try { result = await submitToJoFotara(xml, inv.branch_id); }
  catch (e) {
    run(`UPDATE invoices SET einv_status='error', einv_response=? WHERE id=?`, [JSON.stringify({ error: e.message }), inv.id]);
    throw Object.assign(new Error(e.message || 'فشل الاتصال بجوفوترة'), { status: e.status || 502 });
  }
  const b = result.body || {};
  const ok = result.ok && (b.EINV_STATUS === 'SUBMITTED' || b.EINV_STATUS === 'ALREADY_SUBMITTED' || !!b.EINV_QR);
  run(`UPDATE invoices SET einv_status=?, einv_qr=?, einv_response=?, einv_submitted_at=? WHERE id=?`, [
    ok ? 'submitted' : 'rejected', b.EINV_QR || null, JSON.stringify(b).slice(0, 20000), nowLocal(), inv.id,
  ]);
  if (ctx) audit(ctx, 'einvoice', 'invoice', inv.id, { summary: `إرسال الفاتورة ${inv.number} لجوفوترة: ${ok ? 'مقبولة' : 'مرفوضة'}` });
  return { ok, status: result.status, response: b };
}

export async function autoSubmit(invoiceId) {
  const cfg = branchEinvoice(one('SELECT branch_id FROM invoices WHERE id = ?', [invoiceId])?.branch_id);
  if (!cfg.enabled || cfg.mode !== 'auto' || !cfg.client_id) return;
  try { await submit(invoiceId, { user: null, ip: 'auto' }); } catch (e) { console.warn('[jofotara] auto submit failed', invoiceId, e.message); }
}

export default (r) => {
  r.get('/api/einvoice/list', perm('einvoice.manage'), (ctx) => {
    const { fromTs, toTs } = dateRange(ctx.query, 30);
    return all(
      `SELECT i.id, i.number, i.status, i.total, i.tax, i.payment_method, i.issued_at, i.einv_status, i.einv_submitted_at, i.einv_icv, c.name customer_name
       FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id WHERE i.branch_id = ? AND i.status IN ('issued','void') AND i.issued_at BETWEEN ? AND ?
       ORDER BY i.issued_at DESC`, [ctx.branch, fromTs, toTs]
    );
  });

  r.get('/api/einvoice/:id/xml', perm('einvoice.manage'), (ctx) => {
    ownRow('invoices', ctx.params.id, ctx);
    const inv = getInvoice(Number(ctx.params.id));
    if (inv.status === 'draft') throw bad('الفاتورة مسودة');
    const { xml } = buildInvoiceXML(inv, { icv: inv.einv_icv || 0, uuid: inv.einv_uuid || undefined });
    send(ctx.res, 200, xml, { 'Content-Type': 'application/xml; charset=utf-8', 'Content-Disposition': `inline; filename="${inv.number}.xml"` });
  });

  r.post('/api/einvoice/:id/submit', perm('einvoice.manage'), async (ctx) => {
    ownRow('invoices', ctx.params.id, ctx);
    if (!branchEinvoice(ctx.branch).enabled) throw bad('الفوترة الإلكترونية غير مفعلة من الإعدادات');
    return submit(Number(ctx.params.id), ctx);
  });

  r.post('/api/einvoice/:id/credit-note', perm('einvoice.manage'), async (ctx) => {
    ownRow('invoices', ctx.params.id, ctx);
    const inv = getInvoice(Number(ctx.params.id));
    if (inv.status !== 'void') throw bad('إشعار الدائن يصدر للفواتير الملغاة فقط');
    if (inv.einv_status !== 'submitted') throw bad('الفاتورة الأصلية لم تُرسل لجوفوترة، لا حاجة لإشعار دائن');
    const { xml } = buildInvoiceXML(inv, {
      icv: nextICV(inv.branch_id), credit: { reason: inv.void_reason || 'إلغاء', original: { number: inv.number, uuid: inv.einv_uuid, total: inv.total } },
    });
    const result = await submitToJoFotara(xml, inv.branch_id);
    const ok = result.ok && (result.body?.EINV_STATUS === 'SUBMITTED' || !!result.body?.EINV_QR);
    run(`UPDATE invoices SET einv_status=?, einv_response=? WHERE id=?`, [ok ? 'credited' : 'credit_rejected', JSON.stringify(result.body).slice(0, 20000), inv.id]);
    audit(ctx, 'einvoice', 'invoice', inv.id, { summary: `إشعار دائن لجوفوترة للفاتورة ${inv.number}: ${ok ? 'مقبول' : 'مرفوض'}` });
    return { ok, response: result.body };
  });

  r.get('/api/einvoice/:id/response', perm('einvoice.manage'), (ctx) => {
    ownRow('invoices', ctx.params.id, ctx);
    const i = one('SELECT einv_status, einv_response, einv_qr FROM invoices WHERE id = ?', [ctx.params.id]);
    if (!i) throw notFound();
    return { ...i, einv_response: parseJSON(i.einv_response, null) };
  });
};
