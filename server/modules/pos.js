// Point of sale (cashier): cafeteria + counter sales of any product, by barcode or manual pick.
// A POS sale is a normal invoice of the branch (no car / visit) — same stock, numbering, cash drawer, ledger and JoFotara.
import { all, one, insert, run, tx, round3, today, parseJSON } from '../core/db.js';
import { bad, notFound, num, str } from '../core/http.js';
import { perm, can, canDept, deptLimited, userDepts, audit, ownRow } from '../core/auth.js';
import { buildLine, recalc, issueInvoice } from './invoices.js';
import { DEPTS } from '../lib/analytics.js';
import { latinDigits, withImageUrl, internalCode, itemCode } from '../lib/util.js';

const cleanCode = (c) => latinDigits(String(c || '')).replace(/\s+/g, '').trim();

export function findByBarcode(code, branch) {
  const c = cleanCode(code);
  if (!c) return null;
  const id = /^29\d{11}$/.test(c) ? Number(c.slice(2, 12)) : 0;
  // American boxes: the same code is 12 digits on one reader and 13 (leading zero) on another
  const twin = /^0\d{12}$/.test(c) ? c.slice(1) : /^\d{12}$/.test(c) ? '0' + c : c;
  return one('SELECT * FROM items WHERE branch_id = ? AND active = 1 AND (barcode IN (?, ?) OR lower(sku) = lower(?)) ORDER BY barcode = ? DESC, barcode = ? DESC LIMIT 1', [branch, c, twin, c, c, twin])
    || (id && internalCode(id) === c ? one('SELECT * FROM items WHERE id = ? AND branch_id = ? AND active = 1', [id, branch]) : null); // our own sticker
}

/** one counter sale = a normal invoice issued at once (also used by offline sync) */
export function posSale(b, ctx) {
  {
    const lines = Array.isArray(b.lines) ? b.lines.filter((l) => num(l.qty) > 0).slice(0, 300) : [];
    if (!lines.length) throw bad('السلة فارغة');
    if (lines.some((l) => num(l.discount) > 0 || (l.unit_price != null && l.unit_price !== '')) && !can(ctx.user, 'invoices.discount')) {
      // a cashier may only sell at list price
      for (const l of lines) { delete l.discount; delete l.unit_price; }
    }
    if (num(b.discount) > 0 && !can(ctx.user, 'invoices.discount')) throw bad('منح الخصم يحتاج صلاحية');
    if (b.customer_id) ownRow('customers', b.customer_id, ctx);
    const id = tx(() => {
      const invId = insert('invoices', { branch_id: ctx.branch, customer_id: b.customer_id || null, status: 'draft', created_by: ctx.user.id, notes: str(b.note, 300) || 'بيع مباشر — نقطة البيع' });
      for (const l of lines) {
        const src = l.service_id ? one('SELECT dept FROM services WHERE id = ? AND branch_id = ?', [l.service_id, ctx.branch]) : one('SELECT dept FROM items WHERE id = ? AND branch_id = ?', [l.item_id, ctx.branch]);
        if (!src) throw bad('صنف غير موجود في هذا الفرع');
        if (!canDept(ctx.user, src.dept)) throw bad('لا تملك صلاحية على هذا القسم');
        const line = buildLine({ kind: l.service_id ? 'service' : 'item', service_id: l.service_id, item_id: l.item_id, qty: num(l.qty), unit_price: l.unit_price, discount: l.discount }, src.dept, 'pos', ctx.branch);
        insert('invoice_lines', { invoice_id: invId, ...line });
      }
      recalc(invId);
      return invId;
    });
    try {
      return issueInvoice(id, { payment_method: b.payment_method || 'cash', discount: b.discount, paid_now: b.paid_now, paid_method: b.paid_method }, ctx);
    } catch (e) {
      // keep the books clean: a sale that could not be issued (e.g. out of stock) leaves no orphan draft
      run(`DELETE FROM invoices WHERE id = ? AND status = 'draft'`, [id]);
      throw e;
    }
  }
}

export default (r) => {
  // everything the cashier can sell in this branch: products with a price + services of counter departments (cafeteria drinks made to order…)
  r.get('/api/pos/catalog', perm('invoices.issue', 'invoices.create'), (ctx) => {
    const depts = DEPTS(ctx.branch).map((d) => d.code).filter((d) => canDept(ctx.user, d));
    const inList = depts.map((d) => `'${d}'`).join(',') || "''";
    const items = all(`SELECT id, sku, barcode, name, dept, category, unit, price, qty, attrs, image FROM items WHERE branch_id = ? AND active = 1 AND (price > 0 OR (category != 'consumable' AND supplier_id IS NOT NULL AND qty > 0 AND name NOT LIKE '%ليس للبيع%')) AND dept IN (${inList}) ORDER BY dept, category, name` /* products still waiting for a selling price are shown too, marked */, [ctx.branch])
      .map((i) => withImageUrl({ ...i, code: itemCode(i), attrs: parseJSON(i.attrs, {}), type: 'item' }, 'item'));
    const services = all(`SELECT id, dept, name, price, size_class, est_minutes, image FROM services WHERE branch_id = ? AND active = 1 AND price > 0 AND dept IN (${inList}) ORDER BY dept, name`, [ctx.branch]).map((s) => withImageUrl({ ...s, type: 'service' }, 'service'));
    return { depts, items, services };
  });

  r.get('/api/barcode/:code', perm('invoices.issue', 'invoices.create', 'inventory.view'), (ctx) => {
    const it = findByBarcode(ctx.params.code, ctx.branch);
    if (!it) throw notFound('لا يوجد صنف بهذا الباركود في هذا الفرع');
    return { ...it, code: itemCode(it), attrs: parseJSON(it.attrs, {}), cost: can(ctx.user, 'costs.view') ? it.cost : undefined };
  });

  r.post('/api/pos/sale', perm('invoices.issue'), (ctx) => posSale(ctx.body, ctx));

  r.get('/api/pos/today', perm('invoices.issue'), (ctx) => {
    const date = ctx.query.date || today();
    const sales = all(
      `SELECT i.id, i.number, i.total, i.payment_method, i.issued_at, i.status, u.name cashier FROM invoices i LEFT JOIN users u ON u.id = i.issued_by
       WHERE i.branch_id = ? AND i.visit_id IS NULL AND date(i.issued_at) = ? AND i.status IN ('issued','void') ORDER BY i.issued_at DESC LIMIT 300`, [ctx.branch, date]);
    const top = all(
      `SELECT l.description name, SUM(l.qty) qty, SUM(l.line_total) total FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
       WHERE i.branch_id = ? AND i.status = 'issued' AND date(i.issued_at) = ? AND l.dept = 'cafe' GROUP BY l.description ORDER BY total DESC LIMIT 8`, [ctx.branch, date]);
    if (deptLimited(ctx.user)) {
      const mine = new Set(all(`SELECT l.invoice_id FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE i.branch_id = ? AND i.visit_id IS NULL AND date(i.issued_at) = ? GROUP BY l.invoice_id
        HAVING SUM(CASE WHEN l.dept IN (SELECT value FROM json_each(?)) THEN 0 ELSE 1 END) = 0`, [ctx.branch, date, JSON.stringify(userDepts(ctx.user))]).map((x) => x.invoice_id));
      for (let k = sales.length - 1; k >= 0; k--) if (!mine.has(sales[k].id)) sales.splice(k, 1);
      top.length = 0;
    }
    const ok = sales.filter((s) => s.status === 'issued');
    return {
      date, count: ok.length, total: round3(ok.reduce((a, s) => a + s.total, 0)),
      byMethod: ['cash', 'card', 'cliq', 'credit'].map((m) => ({ method: m, total: round3(ok.filter((s) => s.payment_method === m).reduce((a, s) => a + s.total, 0)) })),
      sales, topCafe: top,
    };
  });

  // stock receiving by scanner: [{barcode|item_id, qty, unit_cost?}] → one received purchase (moving average cost, ledger entry)
  r.post('/api/pos/receive', perm('purchases.manage', 'inventory.manage'), (ctx) => {
    const lines = Array.isArray(ctx.body.lines) ? ctx.body.lines : [];
    if (!lines.length) throw bad('لا توجد أصناف');
    const id = tx(() => {
      const pid = insert('purchases', { branch_id: ctx.branch, supplier_id: ctx.body.supplier_id || null, status: 'draft', source: 'manual', note: str(ctx.body.note, 300) || 'استلام بضاعة بالباركود', created_by: ctx.user.id });
      for (const l of lines) {
        const it = l.item_id ? one('SELECT * FROM items WHERE id = ? AND branch_id = ?', [l.item_id, ctx.branch]) : findByBarcode(l.barcode, ctx.branch);
        if (!it || !(num(l.qty) > 0)) continue;
        insert('purchase_lines', { purchase_id: pid, item_id: it.id, qty: num(l.qty), unit_cost: l.unit_cost != null && l.unit_cost !== '' ? round3(num(l.unit_cost)) : it.cost });
      }
      run('UPDATE purchases SET total = (SELECT ROUND(SUM(qty*unit_cost),3) FROM purchase_lines WHERE purchase_id = ?) WHERE id = ?', [pid, pid]);
      return pid;
    });
    audit(ctx, 'create', 'purchase', id, { summary: `استلام بضاعة بالباركود — طلب #${id} (${lines.length} صنف)` });
    return { id };
  });
};
