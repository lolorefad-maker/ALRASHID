import { woNumber } from '../lib/workorders.js';
import { vehicleSuggestion } from '../lib/vehicle-id.js';
import { staysForVisit } from '../lib/stations.js';
import { loyaltyOnIssue, loyaltyOnVoid, releaseLine, releaseInvoice, activeSubscription, pointsBalance } from './loyalty.js';
import { notifyReceipt, maybeCarReady } from '../lib/messaging.js';
import { promoOnIssue, promoOnVoid, referralOnIssue } from './growth.js';
import { emit } from '../lib/webhooks.js';
// Invoices / job cards: department lines, timing, issuing (stock-linked), payments, voiding (audited)
import crypto from 'node:crypto';
import { all, one, insert, update, run, tx, nowLocal, round3, parseJSON, getSetting, addDays, today } from '../core/db.js';
import { bad, notFound, forbidden, num, str, required } from '../core/http.js';
import { perm, can, canDept, deptLimited, audit, userDepts, ownRow } from '../core/auth.js';
import { minutesBetween, dateRange } from '../lib/util.js';
import { nextInvoiceNumber } from '../bootstrap.js';
import { moveStock } from './inventory.js';
import { postPending, invoiceSplit } from '../lib/ledger.js';

const PAY = ['cash', 'card', 'cliq', 'credit'];

export function getInvoice(id, user) {
  const inv = one(
    `SELECT i.*, c.name customer_name, c.phone customer_phone, c.tax_number customer_tax, c.national_id customer_nid, c.type customer_type,
            v.plate, v.make, v.model, v.color, v.size_class, v.odometer vehicle_odometer,
            vi.entered_at, vi.exited_at, vi.odometer visit_odometer, vi.source visit_source,
            u.name created_by_name, u2.name issued_by_name, u3.name voided_by_name
     FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id LEFT JOIN vehicles v ON v.id = i.vehicle_id
     LEFT JOIN visits vi ON vi.id = i.visit_id LEFT JOIN users u ON u.id = i.created_by
     LEFT JOIN users u2 ON u2.id = i.issued_by LEFT JOIN users u3 ON u3.id = i.voided_by WHERE i.id = ?`,
    [id]
  );
  if (!inv) throw notFound('الفاتورة غير موجودة');
  inv.lines = all(
    `SELECT l.*, e.name worker_name, it.unit item_unit, it.qty item_stock FROM invoice_lines l
     LEFT JOIN employees e ON e.id = l.worker_id LEFT JOIN items it ON it.id = l.item_id WHERE l.invoice_id = ? ORDER BY l.id`,
    [id]
  ).map((l) => ({ ...l, meta: parseJSON(l.meta, {}) }));
  const cons = inv.lines.length
    ? all(`SELECT lc.*, it.name, it.unit FROM line_consumables lc JOIN items it ON it.id = lc.item_id WHERE lc.line_id IN (${inv.lines.map((l) => l.id).join(',')})`)
    : [];
  for (const l of inv.lines) l.consumables = cons.filter((c) => c.line_id === l.id);
  inv.payments = all('SELECT p.*, u.name user_name FROM payments p LEFT JOIN users u ON u.id = p.user_id WHERE p.invoice_id = ? ORDER BY p.id', [id]);
  inv.returns = all('SELECT r.*, u.name user_name, l.description FROM invoice_returns r LEFT JOIN users u ON u.id = r.user_id LEFT JOIN invoice_lines l ON l.id = r.line_id WHERE r.invoice_id = ? ORDER BY r.id', [id]);
  for (const l of inv.lines) l.returned = round3(inv.returns.filter((r) => r.line_id === l.id).reduce((a, r) => a + r.qty, 0));
  inv.amendments = all('SELECT a.id, a.reason, a.total_before, a.total_after, a.lines, a.created_at, u.name user_name FROM invoice_amendments a LEFT JOIN users u ON u.id = a.user_id WHERE a.invoice_id = ? ORDER BY a.id', [id]).map((x) => ({ ...x, lines: parseJSON(x.lines, []) }));
  inv.balance = round3(inv.total - inv.paid);
  const wo = inv.visit_id ? one('SELECT id, confirmed FROM work_orders WHERE visit_id = ?', [inv.visit_id]) : null;
  Object.assign(inv, { work_order: woNumber(wo?.id), work_order_confirmed: wo ? !!wo.confirmed : null, checkin: inv.visit_id && !(user && deptLimited(user)) ? one('SELECT status, phone, name FROM checkins WHERE visit_id = ?', [inv.visit_id]) || null : null });
  if (inv.replaces_id) inv.replaces = one('SELECT id, number, total FROM invoices WHERE id = ?', [inv.replaces_id]);
  inv.replaced_by = one('SELECT id, number, status FROM invoices WHERE replaces_id = ?', [id]) || null;
  inv.stays = inv.visit_id ? staysForVisit(inv.visit_id) : [];
  inv.subscription = inv.status === 'draft' && inv.plate ? activeSubscription(inv.branch_id, inv.plate, 'wash') : null;
  inv.sub_lines = all('SELECT line_id FROM sub_uses WHERE invoice_id = ?', [id]).map((x) => x.line_id);
  if (inv.customer_id) inv.points_balance = pointsBalance(inv.customer_id);
  if (user && deptLimited(user)) {
    // department view: its own lines only, no customer contact, no payments or other departments' amounts
    inv.lines = inv.lines.filter((l) => canDept(user, l.dept));
    inv.stays = inv.stays.filter((st) => canDept(user, st.dept));
    const sum = (k) => round3(inv.lines.reduce((a, l) => a + (l[k] || 0), 0));
    Object.assign(inv, { dept_view: true, subtotal: sum('line_total'), total: sum('line_total'), cost_total: sum('cost_total'), discount: 0, points_discount: 0, points_used: 0, tax: 0, paid: 0, balance: 0, payments: [],
      customer_phone: null, customer_nid: null, customer_tax: null, public_token: null });
    delete inv.points_balance;
    if (!canDept(user, 'wash')) inv.subscription = null;
  }
  if (user && !can(user, 'costs.view')) {
    delete inv.cost_total;
    for (const l of inv.lines) { delete l.unit_cost; delete l.cost_total; l.consumables.forEach((c) => delete c.unit_cost); }
  }
  return inv;
}

/** Recompute totals of an invoice (draft or issued) */
export function recalc(invoiceId) {
  const inv = one('SELECT * FROM invoices WHERE id = ?', [invoiceId]);
  const lines = all('SELECT * FROM invoice_lines WHERE invoice_id = ?', [invoiceId]);
  let subtotal = 0, cost = 0;
  for (const l of lines) {
    const lt = round3(l.qty * l.unit_price - (l.discount || 0));
    const cons = one('SELECT COALESCE(SUM(qty*unit_cost),0) c FROM line_consumables WHERE line_id = ?', [l.id]).c;
    const ct = round3(l.qty * (l.unit_cost || 0) + cons);
    if (lt !== l.line_total || ct !== l.cost_total) run('UPDATE invoice_lines SET line_total=?, cost_total=? WHERE id=?', [lt, ct, l.id]);
    subtotal += lt; cost += ct;
  }
  const { rate, prices_include_tax } = getSetting('tax');
  const discount = round3(Math.min(inv.discount || 0, subtotal));
  const net = subtotal - discount - Math.min(inv.points_discount || 0, subtotal - discount); // loyalty points are a discount too
  let total, tax;
  if (prices_include_tax) { total = net; tax = net - net / (1 + rate / 100); }
  else { tax = net * (rate / 100); total = net + tax; }
  run('UPDATE invoices SET subtotal=?, discount=?, tax=?, total=?, cost_total=? WHERE id=?', [round3(subtotal), discount, round3(tax), round3(total), round3(cost), invoiceId]);
}

function assertDraft(inv) {
  if (!inv) throw notFound('الفاتورة غير موجودة');
  if (inv.status !== 'draft') throw bad('لا يمكن تعديل فاتورة صادرة. يجب إلغاؤها وإصدار فاتورة جديدة (يُسجَّل في سجل التدقيق)');
}

export function buildLine(entry, dept, groupId, branchId) {
  const oil = getSetting('oil');
  const base = {
    group_id: groupId, dept, kind: entry.kind, qty: Math.max(0, num(entry.qty, 1)) || 1,
    worker_id: entry.worker_id ? Number(entry.worker_id) : null, discount: round3(num(entry.discount)),
    duration_min: entry.duration_min != null && entry.duration_min !== '' ? num(entry.duration_min) : null,
    started_at: entry.started_at || null, finished_at: entry.finished_at || null,
  };
  const meta = { ...(entry.meta || {}) };
  if (entry.kind === 'service') {
    const s = one('SELECT * FROM services WHERE id = ? AND branch_id = ?', [entry.service_id, branchId]);
    if (!s) throw bad('الخدمة غير موجودة');
    Object.assign(base, {
      service_id: s.id, description: str(entry.description, 200) || s.name,
      unit_price: entry.unit_price != null && entry.unit_price !== '' ? round3(num(entry.unit_price)) : s.price,
      unit_cost: s.labor_cost || 0,
    });
    if (s.size_class) meta.size_class = meta.size_class || s.size_class;
  } else if (entry.kind === 'item') {
    const it = one('SELECT * FROM items WHERE id = ? AND branch_id = ?', [entry.item_id, branchId]);
    if (!it) throw bad('الصنف غير موجود');
    if (!(it.price > 0) && it.category !== 'consumable' && (entry.unit_price == null || entry.unit_price === '')) throw bad(`«${it.name}» بدون سعر بيع — حدد سعره من المخزون ← الأسعار، أو اكتب السعر على البند`);
    Object.assign(base, {
      item_id: it.id, description: str(entry.description, 200) || it.name,
      unit_price: entry.unit_price != null && entry.unit_price !== '' ? round3(num(entry.unit_price)) : it.price, unit_cost: it.cost,
    });
    const attrs = parseJSON(it.attrs, {});
    if (attrs.size && !meta.tire_size) meta.tire_size = attrs.size;
    if (it.warranty_months > 0) {
      meta.warranty_months = it.warranty_months;
      meta.warranty_until = addDays(today(), Math.round(it.warranty_months * 30.4));
    }
    if (it.category === 'oil') {
      meta.oil_type = meta.oil_type || it.name;
      const km = num(attrs.interval_km, oil.interval_km);
      const days = num(attrs.interval_days, oil.interval_days);
      if (meta.odometer) meta.next_change_km = num(meta.odometer) + km;
      meta.next_change_date = meta.next_change_date || addDays(today(), days);
      meta.interval_km = km;
    }
  } else if (entry.kind === 'labor') {
    Object.assign(base, {
      description: str(entry.description, 200) || 'أجرة عمل', unit_price: round3(num(entry.unit_price)), unit_cost: round3(num(entry.unit_cost)),
    });
  } else throw bad('نوع بند غير معروف');
  if (base.started_at && base.finished_at && base.duration_min == null) base.duration_min = round3(minutesBetween(base.started_at, base.finished_at));
  base.meta = JSON.stringify(meta);
  return base;
}

/** Issue a draft: stock deduction (items + consumables), numbering, payment, audit, e-invoice. Shared by job cards and the POS. */
export function issueInvoice(id, b, ctx) {
  if (ctx?.user && deptLimited(ctx.user) && one('SELECT 1 x FROM invoice_lines WHERE invoice_id = ? AND dept NOT IN (SELECT value FROM json_each(?)) LIMIT 1', [id, JSON.stringify(userDepts(ctx.user))]))
    throw forbidden('أمر العمل فيه خدمات أقسام أخرى — الإصدار والدفع من الكاشير');
    const result = tx(() => {
    const inv = ownRow('invoices', id, ctx, 'الفاتورة غير موجودة');
    assertDraft(inv);
    const method = b.payment_method || inv.payment_method || 'cash';
    if (!PAY.includes(method)) throw bad('طريقة دفع غير معروفة');
    if (b.discount != null) {
      if (num(b.discount) > 0 && !can(ctx.user, 'invoices.discount')) throw forbidden('منح الخصم يحتاج صلاحية');
      run('UPDATE invoices SET discount = ? WHERE id = ?', [round3(num(b.discount)), id]);
    }
    const lines = all('SELECT * FROM invoice_lines WHERE invoice_id = ?', [id]);
    if (!lines.length) throw bad('لا يمكن إصدار فاتورة فارغة');
    if (method === 'credit' && !inv.customer_id) throw bad('البيع الآجل (ذمم) يتطلب تحديد العميل');

    // stock check & deduction (refresh unit cost snapshot)
    const needs = new Map();
    for (const l of lines) if (l.item_id) needs.set(l.item_id, (needs.get(l.item_id) || 0) + l.qty);
    const cons = all(`SELECT lc.* FROM line_consumables lc JOIN invoice_lines l ON l.id = lc.line_id WHERE l.invoice_id = ?`, [id]);
    for (const c of cons) needs.set(c.item_id, (needs.get(c.item_id) || 0) + c.qty);
    const short = [];
    for (const [itemId, q] of needs) {
      const it = one('SELECT name, qty, unit FROM items WHERE id = ?', [itemId]);
      if (it.qty + 1e-9 < q) short.push(`${it.name} (المتوفر ${round3(it.qty)} ${it.unit}، المطلوب ${round3(q)})`);
    }
    if (short.length) throw bad('الكمية غير كافية في المخزون: ' + short.join('، '));
    for (const l of lines) {
      if (!l.item_id) continue;
      const it = one('SELECT cost FROM items WHERE id = ?', [l.item_id]);
      run('UPDATE invoice_lines SET unit_cost = ? WHERE id = ?', [it.cost, l.id]);
      moveStock({ item_id: l.item_id, type: 'sale', qty: -l.qty, ref_type: 'invoice', ref_id: id, user_id: ctx.user.id });
    }
    for (const c of cons) {
      const it = one('SELECT cost FROM items WHERE id = ?', [c.item_id]);
      run('UPDATE line_consumables SET unit_cost = ? WHERE id = ?', [it.cost, c.id]);
      moveStock({ item_id: c.item_id, type: 'consume', qty: -c.qty, ref_type: 'invoice', ref_id: id, user_id: ctx.user.id });
    }
    recalc(id);
    const fresh = one('SELECT * FROM invoices WHERE id = ?', [id]);
    const number = nextInvoiceNumber(inv.branch_id);
    const paidNow = method === 'credit' ? round3(Math.min(num(b.paid_now), fresh.total)) : fresh.total;
    run(`UPDATE invoices SET status='issued', number=?, payment_method=?, paid=?, issued_at=?, issued_by=? WHERE id=?`,
      [number, method, paidNow, nowLocal(), ctx.user.id, id]);
    if (paidNow > 0)
      insert('payments', { branch_id: inv.branch_id, kind: 'issue', invoice_id: id, customer_id: fresh.customer_id, amount: paidNow, method: method === 'credit' ? b.paid_method || 'cash' : method, user_id: ctx.user.id, note: 'دفعة عند الإصدار' });
    if (inv.visit_id) run(`UPDATE visits SET status='invoiced' WHERE id = ?`, [inv.visit_id]);
    promoOnIssue(id); // promo code usage counted with the invoice
    loyaltyOnIssue(id, ctx.user.id); // points spent / earned — same transaction as the invoice
    referralOnIssue(id, ctx.user.id); // a referred friend's first visit rewards both
    return { number, total: fresh.total };
  });
  const inv = getInvoice(id, ctx.user);
  const discPct = inv.subtotal ? (inv.discount / inv.subtotal) * 100 : 0;
  audit(ctx, 'issue', 'invoice', id, {
    summary: `إصدار فاتورة ${result.number} بقيمة ${result.total} د.أ (${inv.payment_method})${discPct > 0 ? ` — خصم ${discPct.toFixed(1)}%` : ''}`,
    after: { number: inv.number, total: inv.total, discount: inv.discount, method: inv.payment_method },
  });
  try { notifyReceipt(id); } catch (e) { console.error('[messages]', e.message); } // receipt link to the customer's phone
  emit('invoice.issued', { id, number: inv.number, total: inv.total, tax: inv.tax, method: inv.payment_method, customer_id: inv.customer_id, plate: inv.plate || null, lines: inv.lines.map((l) => ({ dept: l.dept, description: l.description, qty: l.qty, total: l.line_total })) }, inv.branch_id);
  // auto e-invoice submission when configured
  import('./einvoice.js').then((m) => m.autoSubmit?.(id)).catch(() => {});
  return inv;
}

/** cancel an issued invoice: stock back, money back, points back — the document itself is never deleted */
export function voidInvoice(id, reason, ctx) {
  if (!reason || reason.length < 5) throw bad('يجب كتابة سبب واضح للإلغاء');
  ownRow('invoices', id, ctx);
  const before = getInvoice(id);
  if (before.status !== 'issued') throw bad('يمكن إلغاء الفواتير الصادرة فقط');
  if (before.returns.length) throw bad('على الفاتورة مرتجعات جزئية — أرجع باقي القطع من زر الإرجاع بدل إلغاء الفاتورة كاملة');
  tx(() => {
    for (const l of before.lines) {
      if (l.item_id) moveStock({ item_id: l.item_id, type: 'return', qty: l.qty, unit_cost: l.unit_cost, ref_type: 'invoice_void', ref_id: id, user_id: ctx.user.id });
      for (const c of l.consumables) moveStock({ item_id: c.item_id, type: 'return', qty: c.qty, unit_cost: c.unit_cost, ref_type: 'invoice_void', ref_id: id, user_id: ctx.user.id });
    }
    if (before.paid > 0)
      insert('payments', { branch_id: before.branch_id, kind: 'refund', invoice_id: id, customer_id: before.customer_id, amount: -before.paid, method: before.payments[0]?.method || 'cash', user_id: ctx.user.id, note: 'استرداد بسبب إلغاء الفاتورة' });
    run(`UPDATE invoices SET status='void', void_reason=?, voided_by=?, voided_at=?, paid=0 WHERE id=?`, [reason, ctx.user.id, nowLocal(), id]);
    loyaltyOnVoid(id, ctx.user.id);
    promoOnVoid(id);
  });
  audit(ctx, 'void', 'invoice', id, {
    summary: `إلغاء الفاتورة ${before.number} بقيمة ${before.total} د.أ`, reason,
    before: { number: before.number, total: before.total, lines: before.lines.map((l) => [l.description, l.qty, l.line_total]) },
  });
  return before;
}

/**
 * Edit everything on an issued invoice (price, quantity, remove a line, customer…): the law does not allow changing a numbered
 * document, so the old one is cancelled and an identical DRAFT opens in its place, ready to edit and issue again.
 */
export function reviseInvoice(id, reason, ctx) {
  ownRow('invoices', id, ctx);
  if (one('SELECT 1 FROM sub_uses WHERE invoice_id = ?', [id])) throw bad('هذه الفاتورة فيها غسلة من الاشتراك — لا يمكن تعديلها بالكامل، استخدم إضافة بند أو الإلغاء');
  const newId = tx(() => {
    const before = voidInvoice(id, reason, ctx);
    const nid = insert('invoices', { branch_id: before.branch_id, visit_id: before.visit_id, customer_id: before.customer_id, vehicle_id: before.vehicle_id, status: 'draft', payment_method: before.payment_method,
      discount: before.discount, notes: before.notes, created_by: ctx.user.id, replaces_id: id });
    for (const l of all('SELECT * FROM invoice_lines WHERE invoice_id = ? ORDER BY id', [id])) {
      const { id: oldLine, created_at, ...copy } = l;
      const lid = insert('invoice_lines', { ...copy, invoice_id: nid });
      for (const c of all('SELECT item_id, qty, unit_cost FROM line_consumables WHERE line_id = ?', [oldLine])) insert('line_consumables', { ...c, line_id: lid });
    }
    if (before.visit_id) {
      run(`UPDATE visits SET status = 'open' WHERE id = ? AND exited_at IS NULL`, [before.visit_id]);
      run('UPDATE work_orders SET invoice_id = ? WHERE visit_id = ?', [nid, before.visit_id]);
    }
    recalc(nid);
    audit(ctx, 'revise', 'invoice', nid, { summary: `فتح الفاتورة ${before.number} للتعديل: أُلغيت وفُتحت مسودة بديلة #${nid}`, reason });
    return nid;
  });
  const old = one('SELECT number, total, branch_id FROM invoices WHERE id = ?', [id]);
  emit('invoice.voided', { id, number: old.number, total: old.total, reason, replaced_by: newId }, old.branch_id);
  return { ...getInvoice(newId, ctx.user), replaces: { id, number: old.number, total: old.total } };
}

export default (r) => {
  r.get('/api/invoices', perm('invoices.view_all', 'finance.view'), (ctx) => {
    const { fromTs, toTs } = dateRange(ctx.query, 30);
    const where = [`i.branch_id = :b`, `COALESCE(i.issued_at, i.created_at) BETWEEN :fromTs AND :toTs`];
    const p = { fromTs, toTs, b: ctx.branch };
    if (ctx.query.status) { where.push('i.status = :status'); p.status = ctx.query.status; } else where.push(`i.status != 'draft'`);
    if (ctx.query.source === 'camera') where.push(`vi.source IN ('camera','kiosk')`);
    if (ctx.query.method) { where.push('i.payment_method = :method'); p.method = ctx.query.method; }
    if (ctx.query.unpaid) where.push(`i.status='issued' AND i.total - i.paid > 0.0005`);
    if (ctx.query.dept) { where.push('EXISTS (SELECT 1 FROM invoice_lines l WHERE l.invoice_id = i.id AND l.dept = :dept)'); p.dept = ctx.query.dept; }
    if (ctx.query.q) { where.push('(i.number LIKE :q OR v.plate LIKE :q OR c.name LIKE :q OR c.phone LIKE :q)'); p.q = `%${ctx.query.q}%`; }
    const rows = all(
      `SELECT i.id, i.number, i.status, i.payment_method, i.total, i.paid, i.discount, i.tax, ${can(ctx.user, 'costs.view') ? 'i.cost_total,' : ''}
              i.issued_at, i.created_at, i.einv_status, i.visit_id, v.plate, v.make, v.model, v.color, vi.source visit_source, vi.entered_at, vi.exited_at, wo.id work_order_id, wo.confirmed,
              (SELECT e.image_url FROM camera_events e WHERE e.id = vi.camera_event_id) image_url, (SELECT COUNT(*) FROM invoice_lines l WHERE l.invoice_id = i.id) n_lines, c.name customer_name, u.name issued_by_name,
              (SELECT group_concat(DISTINCT l.dept) FROM invoice_lines l WHERE l.invoice_id = i.id) depts
       FROM invoices i LEFT JOIN vehicles v ON v.id = i.vehicle_id LEFT JOIN customers c ON c.id = i.customer_id
       LEFT JOIN visits vi ON vi.id = i.visit_id LEFT JOIN work_orders wo ON wo.visit_id = i.visit_id
       LEFT JOIN users u ON u.id = i.issued_by WHERE ${where.join(' AND ')} ORDER BY COALESCE(i.issued_at, i.created_at) DESC LIMIT 1000`,
      p
    );
    // what the camera recognised, until reception confirms the car
    if (ctx.query.source === 'camera') for (const x of rows.slice(0, 60)) if (!x.make && x.plate) { const s = vehicleSuggestion(x.plate, ctx.branch); if (s?.make) Object.assign(x, { make: s.make, model: s.model, color: x.color || s.color }); }
    return rows;
  });

  r.get('/api/invoices/:id', perm('invoices.create', 'invoices.view_all', 'finance.view'), (ctx) => { ownRow('invoices', ctx.params.id, ctx, 'الفاتورة غير موجودة'); return getInvoice(Number(ctx.params.id), ctx.user); });

  // add a department group of lines (e.g. oil + filter + labour)
  r.post('/api/invoices/:id/lines', perm('invoices.create'), (ctx) => {
    const id = Number(ctx.params.id);
    const inv = ownRow('invoices', id, ctx, 'الفاتورة غير موجودة');
    assertDraft(inv);
    const { dept, entries } = ctx.body;
    if (!one('SELECT code FROM departments WHERE code = ?', [dept])) throw bad('قسم غير معروف');
    if (!canDept(ctx.user, dept)) throw forbidden('لا تملك صلاحية على هذا القسم');
    if (!Array.isArray(entries) || !entries.length) throw bad('لا توجد بنود');
    if (entries.some((e) => num(e.discount) > 0) && !can(ctx.user, 'invoices.discount')) throw forbidden('منح الخصم يحتاج صلاحية');
    const groupId = crypto.randomUUID().slice(0, 8);
    const ids = tx(() => {
      const out = [];
      for (const e of entries) {
        const line = buildLine(e, dept, groupId, inv.branch_id);
        const lineId = insert('invoice_lines', { invoice_id: id, ...line });
        for (const c of e.consumables || []) {
          const it = one('SELECT * FROM items WHERE id = ? AND branch_id = ?', [c.item_id, inv.branch_id]);
          if (!it || !(num(c.qty) > 0)) continue;
          insert('line_consumables', { line_id: lineId, item_id: it.id, qty: num(c.qty), unit_cost: it.cost });
        }
        out.push(lineId);
      }
      // odometer → vehicle
      const odo = entries.find((e) => e.meta?.odometer)?.meta?.odometer;
      if (odo && inv.vehicle_id) run('UPDATE vehicles SET odometer = ? WHERE id = ? AND (odometer IS NULL OR odometer < ?)', [num(odo), inv.vehicle_id, num(odo)]);
      recalc(id);
      return out;
    });
    audit(ctx, 'create', 'invoice_line', id, { summary: `إضافة ${entries.length} بند (${dept}) لأمر العمل #${id}`, after: entries });
    return { ids, invoice: getInvoice(id, ctx.user) };
  });

  r.put('/api/invoices/:id/lines/:lineId', perm('invoices.create'), (ctx) => {
    const id = Number(ctx.params.id);
    const inv = ownRow('invoices', id, ctx, 'الفاتورة غير موجودة');
    assertDraft(inv);
    const before = one('SELECT * FROM invoice_lines WHERE id = ? AND invoice_id = ?', [ctx.params.lineId, id]);
    if (!before) throw notFound();
    if (!canDept(ctx.user, before.dept)) throw forbidden();
    const b = ctx.body;
    if (b.discount != null && num(b.discount) > 0 && !can(ctx.user, 'invoices.discount')) throw forbidden('منح الخصم يحتاج صلاحية');
    const meta = b.meta ? JSON.stringify({ ...parseJSON(before.meta, {}), ...b.meta }) : undefined;
    update('invoice_lines', before.id, {
      qty: b.qty != null ? Math.max(0.001, num(b.qty)) : undefined, unit_price: b.unit_price != null ? round3(num(b.unit_price)) : undefined,
      discount: b.discount != null ? round3(num(b.discount)) : undefined, worker_id: b.worker_id !== undefined ? b.worker_id || null : undefined,
      duration_min: b.duration_min !== undefined ? (b.duration_min === '' || b.duration_min == null ? null : num(b.duration_min)) : undefined,
      description: b.description ? str(b.description, 200) : undefined, meta,
    });
    recalc(id);
    audit(ctx, 'update', 'invoice_line', before.id, { summary: `تعديل بند في أمر العمل #${id}: ${before.description}`, before, after: one('SELECT * FROM invoice_lines WHERE id = ?', [before.id]) });
    return getInvoice(id, ctx.user);
  });

  r.post('/api/invoices/:id/lines/:lineId/:action', perm('invoices.create'), (ctx) => {
    const id = Number(ctx.params.id);
    ownRow('invoices', id, ctx);
    const l = one('SELECT * FROM invoice_lines WHERE id = ? AND invoice_id = ?', [ctx.params.lineId, id]);
    if (!l) throw notFound();
    if (!canDept(ctx.user, l.dept)) throw forbidden();
    const now = nowLocal();
    if (ctx.params.action === 'start') update('invoice_lines', l.id, { started_at: now, finished_at: null });
    else if (ctx.params.action === 'finish') {
      const start = l.started_at || now;
      update('invoice_lines', l.id, { started_at: start, finished_at: now, duration_min: round3(minutesBetween(start, now)) });
      try { maybeCarReady(id); } catch (e) { console.error('[messages]', e.message); }
    } else throw bad('إجراء غير معروف');
    return getInvoice(id, ctx.user);
  });

  r.delete('/api/invoices/:id/lines/:lineId', perm('invoices.create'), (ctx) => {
    const id = Number(ctx.params.id);
    const inv = ownRow('invoices', id, ctx, 'الفاتورة غير موجودة');
    assertDraft(inv);
    const l = one('SELECT * FROM invoice_lines WHERE id = ? AND invoice_id = ?', [ctx.params.lineId, id]);
    if (!l) throw notFound();
    if (!canDept(ctx.user, l.dept)) throw forbidden();
    tx(() => { releaseLine(l.id); run('DELETE FROM invoice_lines WHERE id = ?', [l.id]); recalc(id); });
    audit(ctx, 'delete', 'invoice_line', l.id, { summary: `حذف بند من أمر العمل #${id}: ${l.description} (${l.line_total})`, before: l });
    return getInvoice(id, ctx.user);
  });

  r.put('/api/invoices/:id', perm('invoices.create'), (ctx) => {
    const id = Number(ctx.params.id);
    const inv = ownRow('invoices', id, ctx, 'الفاتورة غير موجودة');
    assertDraft(inv);
    const b = ctx.body;
    if (b.discount != null && num(b.discount) > 0 && !can(ctx.user, 'invoices.discount')) throw forbidden('منح الخصم يحتاج صلاحية');
    if (b.payment_method && !PAY.includes(b.payment_method)) throw bad('طريقة دفع غير معروفة');
    update('invoices', id, {
      customer_id: b.customer_id, discount: b.discount != null ? round3(num(b.discount)) : undefined, payment_method: b.payment_method, notes: b.notes,
    });
    if (b.customer_id) ownRow('customers', b.customer_id, ctx);
    if (b.customer_id && inv.vehicle_id) run('UPDATE vehicles SET customer_id = ? WHERE id = ? AND customer_id IS NULL', [b.customer_id, inv.vehicle_id]);
    if (b.customer_id && inv.visit_id) run('UPDATE visits SET customer_id = ? WHERE id = ?', [b.customer_id, inv.visit_id]);
    recalc(id);
    return getInvoice(id, ctx.user);
  });

  // ---- issue: stock deduction + numbering + payment ----
  r.post('/api/invoices/:id/issue', perm('invoices.issue'), (ctx) => issueInvoice(Number(ctx.params.id), ctx.body, ctx));

  // ---- receive payment for credit invoice ----
  r.post('/api/invoices/:id/pay', perm('invoices.issue', 'finance.manage'), (ctx) => {
    const id = Number(ctx.params.id);
    const inv = ownRow('invoices', id, ctx, 'الفاتورة غير موجودة');
    if (!inv || inv.status !== 'issued') throw bad('الفاتورة غير صادرة');
    const amount = round3(num(ctx.body.amount));
    const remaining = round3(inv.total - inv.paid);
    if (!(amount > 0) || amount > remaining + 0.0005) throw bad(`المبلغ يجب أن يكون بين 0 و ${remaining}`);
    tx(() => {
      insert('payments', { branch_id: inv.branch_id, kind: 'collection', invoice_id: id, customer_id: inv.customer_id, amount, method: ctx.body.method || 'cash', user_id: ctx.user.id, note: str(ctx.body.note) });
      run('UPDATE invoices SET paid = round(paid + ?, 3) WHERE id = ?', [amount, id]);
    });
    audit(ctx, 'payment', 'invoice', id, { summary: `قبض ${amount} د.أ على الفاتورة ${inv.number}` });
    return getInvoice(id, ctx.user);
  });

  // ---- amend an issued invoice: add something that was forgotten (new lines, stock, a balance to collect) ----
  r.post('/api/invoices/:id/amend', perm('invoices.amend'), (ctx) => {
    const id = Number(ctx.params.id);
    const inv = ownRow('invoices', id, ctx, 'الفاتورة غير موجودة');
    if (inv.status !== 'issued') throw bad('التعديل متاح على الفواتير الصادرة فقط (المسودة تُعدّل مباشرة، والملغاة لا تُعدّل)');
    if (['submitted', 'accepted', 'reported', 'cleared'].includes(inv.einv_status)) throw bad('الفاتورة أُرسلت لنظام الفوترة الإلكترونية — أصدر فاتورة جديدة بالإضافة بدل تعديلها');
    const reason = str(ctx.body.reason, 300);
    if (!reason) throw bad('اكتب سبب التعديل (مثلاً: نسينا إضافة فلتر)');
    const { dept, entries } = ctx.body;
    if (!one('SELECT code FROM departments WHERE code = ?', [dept])) throw bad('قسم غير معروف');
    if (!canDept(ctx.user, dept)) throw forbidden('لا تملك صلاحية على هذا القسم');
    if (!Array.isArray(entries) || !entries.length) throw bad('لا توجد بنود');
    if (entries.some((e) => num(e.discount) > 0) && !can(ctx.user, 'invoices.discount')) throw forbidden('منح الخصم يحتاج صلاحية');
    // the original sale must be in the books first, so only the difference is posted for the amendment
    let basePosted = 1;
    try { postPending(inv.branch_id); } catch { /* reported in accounting */ }
    if (!one("SELECT 1 x FROM journal_entries WHERE ref_type = 'invoice' AND ref_id = ?", [id])) basePosted = 0;
    const groupId = crypto.randomUUID().slice(0, 8);
    const result = tx(() => {
      const before = one('SELECT * FROM invoices WHERE id = ?', [id]);
      const sBefore = invoiceSplit(before);
      const added = [];
      for (const e of entries) {
        const line = buildLine(e, dept, groupId, inv.branch_id);
        line.meta = JSON.stringify({ ...parseJSON(line.meta, {}), amended: true });
        const lineId = insert('invoice_lines', { invoice_id: id, ...line });
        for (const c of e.consumables || []) {
          const it = one('SELECT * FROM items WHERE id = ? AND branch_id = ?', [c.item_id, inv.branch_id]);
          if (it && num(c.qty) > 0) insert('line_consumables', { line_id: lineId, item_id: it.id, qty: num(c.qty), unit_cost: it.cost });
        }
        added.push(lineId);
      }
      // stock for the new lines only (same rules as issuing)
      const newLines = all(`SELECT * FROM invoice_lines WHERE id IN (${added.map(() => '?').join(',')})`, added);
      const cons = all(`SELECT * FROM line_consumables WHERE line_id IN (${added.map(() => '?').join(',')})`, added);
      const needs = new Map();
      for (const l of newLines) if (l.item_id) needs.set(l.item_id, (needs.get(l.item_id) || 0) + l.qty);
      for (const c of cons) needs.set(c.item_id, (needs.get(c.item_id) || 0) + c.qty);
      const short = [];
      for (const [itemId, q] of needs) { const it = one('SELECT name, qty, unit FROM items WHERE id = ?', [itemId]); if (it.qty + 1e-9 < q) short.push(`${it.name} (المتوفر ${round3(it.qty)} ${it.unit})`); }
      if (short.length) throw bad('الكمية غير كافية في المخزون: ' + short.join('، '));
      for (const l of newLines) {
        if (!l.item_id) continue;
        const it = one('SELECT cost FROM items WHERE id = ?', [l.item_id]);
        run('UPDATE invoice_lines SET unit_cost = ? WHERE id = ?', [it.cost, l.id]);
        moveStock({ item_id: l.item_id, type: 'sale', qty: -l.qty, ref_type: 'invoice', ref_id: id, user_id: ctx.user.id, note: 'إضافة على فاتورة صادرة' });
      }
      for (const c of cons) {
        const it = one('SELECT cost FROM items WHERE id = ?', [c.item_id]);
        run('UPDATE line_consumables SET unit_cost = ? WHERE id = ?', [it.cost, c.id]);
        moveStock({ item_id: c.item_id, type: 'consume', qty: -c.qty, ref_type: 'invoice', ref_id: id, user_id: ctx.user.id, note: 'إضافة على فاتورة صادرة' });
      }
      recalc(id);
      const after = one('SELECT * FROM invoices WHERE id = ?', [id]);
      const sAfter = invoiceSplit(after);
      const diff = (a, b) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, round3((a[k] || 0) - (b[k] || 0))]).filter(([, v]) => Math.abs(v) > 0.0004));
      const amendId = insert('invoice_amendments', {
        branch_id: inv.branch_id, invoice_id: id, reason, total_before: before.total, total_after: after.total, tax_delta: round3(after.tax - before.tax),
        rev_delta: JSON.stringify(diff(sAfter.rev, sBefore.rev)), cost_delta: JSON.stringify(diff(sAfter.cost, sBefore.cost)), base_posted: basePosted,
        lines: JSON.stringify(newLines.map((l) => ({ id: l.id, description: l.description, qty: l.qty, total: l.line_total }))), user_id: ctx.user.id,
      });
      return { amendId, before: before.total, after: after.total };
    });
    try { postPending(inv.branch_id); } catch {}
    const due = round3(result.after - inv.paid);
    audit(ctx, 'amend', 'invoice', id, { summary: `تعديل فاتورة ${inv.number}: إضافة ${entries.length} بند — من ${result.before} إلى ${result.after} د.أ${due > 0 ? ` (متبقي ${due} د.أ)` : ''}`, reason, after: entries });
    return { invoice: getInvoice(id, ctx.user), due, amendment: result.amendId };
  });

  // ---- void issued invoice (never hard-deleted) ----
  r.post('/api/invoices/:id/void', perm('invoices.void'), (ctx) => {
    const id = Number(ctx.params.id), reason = str(ctx.body.reason, 500);
    const before = voidInvoice(id, reason, ctx);
    emit('invoice.voided', { id, number: before.number, total: before.total, reason }, before.branch_id);
    return getInvoice(id, ctx.user);
  });
  // ---- full edit of an issued invoice: cancel + identical draft to change and issue again ----
  r.post('/api/invoices/:id/revise', perm('invoices.void'), (ctx) => reviseInvoice(Number(ctx.params.id), str(ctx.body.reason, 500), ctx));

  // ---- partial return of products from a paid invoice (one reversing entry per return, stock back, refund) ----
  r.post('/api/invoices/:id/return', perm('invoices.void'), (ctx) => {
    const id = Number(ctx.params.id);
    ownRow('invoices', id, ctx);
    const inv = getInvoice(id);
    if (inv.status !== 'issued') throw bad('الإرجاع للفواتير الصادرة فقط');
    if (inv.total - inv.paid > 0.001) throw bad('الفاتورة غير مسددة بالكامل — حصّل الباقي أولاً أو ألغِ الفاتورة');
    const reason = str(ctx.body.reason, 300);
    if (!reason || reason.length < 3) throw bad('اكتب سبب الإرجاع');
    const req = (Array.isArray(ctx.body.lines) ? ctx.body.lines : []).filter((x) => num(x.qty) > 0);
    if (!req.length) throw bad('اختر القطع المرتجعة وكمياتها');
    const method = ['cash', 'card', 'cliq'].includes(ctx.body.method) ? ctx.body.method : (inv.payments.find((p) => p.amount > 0)?.method || 'cash');
    const sumLines = inv.lines.reduce((s, l) => s + l.line_total, 0) || 1;
    const done = [];
    tx(() => {
      for (const x of req) {
        const l = inv.lines.find((y) => y.id === Number(x.line_id));
        if (!l || !l.item_id) throw bad('يمكن إرجاع القطع والمنتجات فقط (الخدمات لا تُرجع)');
        const q = round3(num(x.qty));
        if (q > round3(l.qty - l.returned) + 1e-9) throw bad(`الكمية المرتجعة من ${l.description} أكبر من المتبقي (${round3(l.qty - l.returned)})`);
        const amount = round3((inv.total * (l.line_total * q / l.qty)) / sumLines); // discount and tax spread pro-rata
        const tax = round3(inv.total ? (amount * inv.tax) / inv.total : 0);
        const cost = round3(q * l.unit_cost);
        const rid = insert('invoice_returns', { branch_id: inv.branch_id, invoice_id: id, line_id: l.id, item_id: l.item_id, dept: l.dept, qty: q, amount, tax, cost, method, reason, user_id: ctx.user.id });
        moveStock({ item_id: l.item_id, type: 'return', qty: q, unit_cost: l.unit_cost, ref_type: 'invoice_return', ref_id: rid, user_id: ctx.user.id, note: reason });
        insert('payments', { branch_id: inv.branch_id, kind: 'refund', invoice_id: id, customer_id: inv.customer_id, amount: -amount, method, user_id: ctx.user.id, note: `مرتجع #${rid}: ${q} × ${l.description}` });
        done.push({ id: rid, description: l.description, qty: q, amount });
      }
    });
    const total = round3(done.reduce((a, d) => a + d.amount, 0));
    audit(ctx, 'return', 'invoice', id, { summary: `مرتجع من الفاتورة ${inv.number}: ${done.map((d) => `${d.qty} × ${d.description}`).join('، ')} — استرداد ${total} د.أ`, reason });
    return getInvoice(id, ctx.user);
  });

  // ---- cancel a draft job card ----
  r.delete('/api/invoices/:id', perm('invoices.create'), (ctx) => {
    if (deptLimited(ctx.user) && one('SELECT 1 x FROM invoice_lines WHERE invoice_id = ? AND dept NOT IN (SELECT value FROM json_each(?)) LIMIT 1', [Number(ctx.params.id), JSON.stringify(userDepts(ctx.user))]))
      throw forbidden('أمر العمل فيه خدمات أقسام أخرى — لا يُلغى من القسم');
    const id = Number(ctx.params.id);
    ownRow('invoices', id, ctx);
    const inv = getInvoice(id);
    assertDraft(inv);
    const reason = str(ctx.body?.reason || ctx.query.reason, 300);
    if (inv.lines.length && !reason) throw bad('اكتب سبب إلغاء أمر العمل');
    tx(() => {
      releaseInvoice(id);
      run('DELETE FROM invoices WHERE id = ?', [id]);
      if (inv.visit_id) run(`UPDATE visits SET status='cancelled', exited_at=COALESCE(exited_at, ?) WHERE id = ?`, [nowLocal(), inv.visit_id]);
    });
    audit(ctx, 'delete', 'invoice', id, { summary: `إلغاء أمر عمل (مسودة) للسيارة ${inv.plate} بقيمة ${inv.total}`, reason, before: { lines: inv.lines.map((l) => [l.description, l.line_total]) } });
    return { ok: true };
  });

  // department view: cars inside the centre now with an open job card — plate and car only, plus how many lines my department has on it
  r.get('/api/my/cars', perm('invoices.create'), (ctx) => {
    const depts = JSON.stringify(userDepts(ctx.user).length ? userDepts(ctx.user) : all('SELECT code FROM departments').map((d) => d.code));
    return all(
      `SELECT i.id invoice_id, vi.entered_at, v.plate, v.make, v.model, v.color,
              (SELECT COUNT(*) FROM invoice_lines l WHERE l.invoice_id = i.id AND l.dept IN (SELECT value FROM json_each(?))) my_lines,
              (SELECT COUNT(*) FROM invoice_lines l WHERE l.invoice_id = i.id AND l.dept IN (SELECT value FROM json_each(?)) AND l.kind = 'service' AND l.finished_at IS NULL) my_open
       FROM invoices i JOIN visits vi ON vi.id = i.visit_id LEFT JOIN vehicles v ON v.id = i.vehicle_id
       WHERE i.branch_id = ? AND i.status = 'draft' AND vi.exited_at IS NULL ORDER BY vi.entered_at DESC LIMIT 80`, [depts, depts, ctx.branch]
    );
  });

  // worker view: my jobs today
  r.get('/api/my/jobs', perm('invoices.create'), (ctx) => {
    const depts = userDepts(ctx.user);
    const where = depts.length ? `AND l.dept IN (${depts.map((d) => `'${d.replace(/'/g, '')}'`).join(',')})` : '';
    return all(
      `SELECT l.*, i.status invoice_status, v.plate, e.name worker_name FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
       LEFT JOIN vehicles v ON v.id = i.vehicle_id LEFT JOIN employees e ON e.id = l.worker_id
       WHERE i.branch_id = ? AND date(l.created_at) = date('now','localtime') ${where} ORDER BY l.id DESC`, [ctx.branch]
    );
  });
};
