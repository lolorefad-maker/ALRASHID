// Inventory: items, stock moves (moving average cost), suppliers, purchase orders
import { all, one, insert, update, run, tx, round3, parseJSON, nowLocal } from '../core/db.js';
import { bad, notFound, forbidden, num, str, required } from '../core/http.js';
import { perm, can, canDept, deptLimited, audit, requireAuth, ownRow } from '../core/auth.js';
import { dateRange, cleanImage, withImageUrl, itemCode } from '../lib/util.js';
import { stockForecast } from '../lib/analytics.js';

export const CATEGORIES = {
  consumable: 'مواد استهلاكية', tire: 'إطارات', oil: 'زيوت', grease: 'شحوم (بالكيلو)', weights: 'رصاص ترصيص (بالكيلو)', filter: 'فلاتر', part: 'قطع غيار', battery: 'بطاريات', accessory: 'إكسسوارات',
  drink: 'مشروبات', hot_drink: 'مشروبات ساخنة', snack: 'سناكات وحلويات', food: 'مأكولات', cafe_supply: 'مستلزمات الكافيتيريا', other: 'أخرى',
};

/** Single entry point for every stock change. qty is signed. Purchases/returns update moving-average cost. */
export function moveStock({ item_id, type, qty, unit_cost, ref_type, ref_id, user_id, note }) {
  const it = one('SELECT * FROM items WHERE id = ?', [item_id]);
  if (!it) throw bad('الصنف غير موجود');
  const q = round3(qty);
  let cost = it.cost;
  if (q > 0 && (type === 'purchase' || type === 'return' || type === 'opening') && unit_cost != null) {
    const oldQty = Math.max(0, it.qty);
    cost = oldQty + q > 0 ? (oldQty * it.cost + q * num(unit_cost)) / (oldQty + q) : num(unit_cost);
  }
  run('UPDATE items SET qty = round(qty + ?, 3), cost = ? WHERE id = ?', [q, round3(cost), item_id]);
  return insert('stock_moves', { item_id, type, qty: q, unit_cost: unit_cost ?? it.cost, ref_type, ref_id, user_id, note });
}

const itemCols = ['sku', 'barcode', 'name', 'dept', 'category', 'unit', 'cost', 'price', 'reorder_level', 'attrs', 'warranty_months', 'supplier_id', 'active', 'image'];
function cleanItem(b) {
  const o = {};
  for (const k of itemCols) if (b[k] !== undefined) o[k] = b[k];
  if (o.attrs && typeof o.attrs === 'object') o.attrs = JSON.stringify(o.attrs);
  for (const k of ['cost', 'price', 'reorder_level']) if (o[k] !== undefined) o[k] = round3(num(o[k]));
  if (o.warranty_months !== undefined) o.warranty_months = num(o.warranty_months);
  if (o.active !== undefined) o.active = o.active ? 1 : 0;
  if (o.sku === '') o.sku = null;
  if (o.barcode !== undefined) o.barcode = String(o.barcode || '').replace(/\s+/g, '') || null;
  if ('image' in o) { o.image = cleanImage(o.image); if (o.image === undefined) delete o.image; }
  if (o.supplier_id === '') o.supplier_id = null;
  return o;
}

/** one code, one product: otherwise a scan could sell the wrong thing */
function freeCode(code, branch, id = 0) {
  const c = String(code || '').replace(/\s+/g, ''); if (!c) return;
  const x = one('SELECT name FROM items WHERE barcode IN (?, ?) AND branch_id = ? AND active = 1 AND id != ?', [c, /^0\d{12}$/.test(c) ? c.slice(1) : /^\d{12}$/.test(c) ? '0' + c : c, branch, id]);
  if (x) throw bad(`هذا الكود مستخدم للصنف: ${x.name}`);
}

export default (r) => {
  r.get('/api/items', perm('inventory.view', 'invoices.create'), (ctx) => {
    const w = ['i.branch_id = :b'];
    const p = { b: ctx.branch };
    if (!ctx.query.all) w.push('i.active = 1');
    if (ctx.query.dept) { w.push('i.dept = :dept'); p.dept = ctx.query.dept; }
    if (ctx.query.category) { w.push('i.category = :cat'); p.cat = ctx.query.category; }
    if (ctx.query.low) w.push('i.qty <= i.reorder_level');
    const rows = all(
      `SELECT i.*, s.name supplier_name FROM items i LEFT JOIN suppliers s ON s.id = i.supplier_id WHERE ${w.join(' AND ')} ORDER BY i.dept, i.category, i.name`, p
    ).map((x) => withImageUrl({ ...x, code: itemCode(x), attrs: parseJSON(x.attrs, {}) }, 'item'));
    if (!can(ctx.user, 'costs.view')) rows.forEach((x) => delete x.cost);
    return deptLimited(ctx.user) ? rows.filter((x) => canDept(ctx.user, x.dept)) : rows;
  });

  r.get('/api/items/forecast', perm('inventory.view'), (ctx) => stockForecast(14, ctx.branch).filter((x) => !deptLimited(ctx.user) || canDept(ctx.user, x.dept)));

  r.get('/api/items/:id', perm('inventory.view'), (ctx) => {
    ownRow('items', ctx.params.id, ctx);
    const it = one('SELECT i.*, s.name supplier_name FROM items i LEFT JOIN suppliers s ON s.id = i.supplier_id WHERE i.id = ?', [ctx.params.id]);
    if (!canDept(ctx.user, it.dept)) throw forbidden();
    it.attrs = parseJSON(it.attrs, {});
    it.code = itemCode(it);
    it.moves = all(`SELECT m.*, u.name user_name FROM stock_moves m LEFT JOIN users u ON u.id = m.user_id WHERE item_id = ? ORDER BY m.id DESC LIMIT 300`, [it.id]);
    return it;
  });

  r.post('/api/items', perm('inventory.manage'), (ctx) => {
    const b = ctx.body;
    required(b, ['name', 'dept', 'category']);
    if (!canDept(ctx.user, b.dept)) throw forbidden();
    freeCode(b.barcode, ctx.branch);
    if (b.sku && one('SELECT id FROM items WHERE sku = ? AND branch_id = ?', [b.sku, ctx.branch])) throw bad('رمز الصنف مستخدم');
    const id = tx(() => {
      const id = insert('items', { ...cleanItem(b), branch_id: ctx.branch, qty: 0 });
      if (num(b.qty) > 0) moveStock({ item_id: id, type: 'opening', qty: num(b.qty), unit_cost: num(b.cost), ref_type: 'opening', user_id: ctx.user.id, note: 'رصيد افتتاحي' });
      return id;
    });
    audit(ctx, 'create', 'item', id, { summary: `صنف جديد: ${b.name} (رصيد ${num(b.qty)})`, after: b });
    return { id };
  });

  r.put('/api/items/:id', perm('inventory.manage'), (ctx) => {
    const id = Number(ctx.params.id);
    const before = ownRow('items', id, ctx);
    if (!canDept(ctx.user, before.dept)) throw forbidden();
    const patch = cleanItem(ctx.body);
    if (patch.barcode && patch.barcode !== before.barcode) freeCode(patch.barcode, ctx.branch, id);
    delete patch.qty;
    if (patch.cost !== undefined && !can(ctx.user, 'costs.view')) delete patch.cost;
    update('items', id, patch);
    const after = one('SELECT * FROM items WHERE id = ?', [id]);
    const changes = [];
    if (before.price !== after.price) changes.push(`سعر البيع ${before.price} ← ${after.price}`);
    if (before.cost !== after.cost) changes.push(`التكلفة ${before.cost} ← ${after.cost}`);
    audit(ctx, 'update', 'item', id, { summary: `تعديل صنف ${before.name}${changes.length ? ': ' + changes.join('، ') : ''}`, before, after });
    return { ok: true };
  });

  // manual adjustment (stock count / damage / transfer to use)
  r.post('/api/items/:id/adjust', perm('inventory.manage'), (ctx) => {
    const id = Number(ctx.params.id);
    const it = ownRow('items', id, ctx);
    if (!canDept(ctx.user, it.dept)) throw forbidden();
    const reason = str(ctx.body.reason, 300);
    if (!reason) throw bad('سبب التسوية مطلوب');
    let delta;
    if (ctx.body.counted != null && ctx.body.counted !== '') delta = round3(num(ctx.body.counted) - it.qty);
    else delta = round3(num(ctx.body.delta));
    if (!delta) throw bad('لا يوجد فرق');
    tx(() => moveStock({ item_id: id, type: 'adjust', qty: delta, ref_type: 'adjust', user_id: ctx.user.id, note: reason }));
    audit(ctx, 'adjust', 'item', id, { summary: `تسوية مخزون ${it.name}: ${delta > 0 ? '+' : ''}${delta} ${it.unit} (قيمة ${round3(delta * it.cost)} د.أ)`, reason });
    return { ok: true };
  });

  r.get('/api/stock-moves', perm('inventory.view'), (ctx) => {
    const { fromTs, toTs } = dateRange(ctx.query, 30);
    return all(
      `SELECT m.*, i.name item_name, i.unit, i.dept, u.name user_name FROM stock_moves m JOIN items i ON i.id = m.item_id
       LEFT JOIN users u ON u.id = m.user_id WHERE i.branch_id = ? AND m.created_at BETWEEN ? AND ? ${ctx.query.type ? 'AND m.type = ?' : ''}
       ORDER BY m.id DESC LIMIT 2000`,
      ctx.query.type ? [ctx.branch, fromTs, toTs, ctx.query.type] : [ctx.branch, fromTs, toTs]
    ).filter((m) => !deptLimited(ctx.user) || canDept(ctx.user, m.dept));
  });

  // ---- suppliers ----
  r.get('/api/suppliers', perm('inventory.view', 'purchases.manage'), (ctx) =>
    all(`SELECT s.*, (SELECT COUNT(*) FROM purchases p WHERE p.supplier_id = s.id AND p.branch_id = :b) orders,
          (SELECT COALESCE(SUM(total),0) FROM purchases p WHERE p.supplier_id = s.id AND p.status='received' AND p.branch_id = :b) spent
         FROM suppliers s ORDER BY s.name`, { b: ctx.branch }));
  r.post('/api/suppliers', perm('purchases.manage', 'inventory.manage'), (ctx) => {
    required(ctx.body, ['name']);
    const id = insert('suppliers', { name: str(ctx.body.name, 120), phone: str(ctx.body.phone, 30), contact: str(ctx.body.contact, 80), notes: str(ctx.body.notes, 500) });
    audit(ctx, 'create', 'supplier', id, { summary: `مورد جديد: ${ctx.body.name}` });
    return { id };
  });
  r.put('/api/suppliers/:id', perm('purchases.manage', 'inventory.manage'), (ctx) => {
    update('suppliers', Number(ctx.params.id), { name: ctx.body.name, phone: ctx.body.phone, contact: ctx.body.contact, notes: ctx.body.notes });
    audit(ctx, 'update', 'supplier', ctx.params.id, { summary: `تعديل مورد` });
    return { ok: true };
  });

  // ---- purchases ----
  r.get('/api/purchases', perm('purchases.manage', 'inventory.view'), (ctx) => {
    const rows = all(`SELECT p.*, s.name supplier_name, u.name created_by_name, u2.name approved_by_name FROM purchases p
                      LEFT JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN users u ON u.id = p.created_by LEFT JOIN users u2 ON u2.id = p.approved_by
                      WHERE p.branch_id = ? ORDER BY p.id DESC LIMIT 300`, [ctx.branch]);
    const lines = rows.length ? all(`SELECT pl.*, i.name item_name, i.unit, i.dept FROM purchase_lines pl JOIN items i ON i.id = pl.item_id WHERE purchase_id IN (${rows.map((x) => x.id).join(',')})`) : [];
    const mine = (l) => !deptLimited(ctx.user) || canDept(ctx.user, l.dept);
    rows.forEach((p) => (p.lines = lines.filter((l) => l.purchase_id === p.id && mine(l))));
    // a department sees only the orders (and the lines of them) for its own items; totals of other departments are not shown
    return deptLimited(ctx.user) ? rows.filter((p) => p.lines.length).map((p) => ({ ...p, tax: null, total: Math.round(p.lines.reduce((a, l) => a + l.qty * l.unit_cost, 0) * 1000) / 1000 })) : rows;
  });

  r.post('/api/purchases', perm('purchases.manage'), (ctx) => {
    const { supplier_id, lines, note, source } = ctx.body;
    if (!Array.isArray(lines) || !lines.length) throw bad('أضف أصنافاً للطلب');
    const id = tx(() => {
      const id = insert('purchases', { branch_id: ctx.branch, supplier_id: supplier_id || null, note: str(note, 500), source: source === 'ai' ? 'ai' : 'manual', created_by: ctx.user.id });
      let total = 0;
      for (const l of lines) {
        const it = one('SELECT * FROM items WHERE id = ? AND branch_id = ?', [l.item_id, ctx.branch]);
        if (!it || !(num(l.qty) > 0)) continue;
        const uc = l.unit_cost != null && l.unit_cost !== '' ? round3(num(l.unit_cost)) : it.cost;
        insert('purchase_lines', { purchase_id: id, item_id: it.id, qty: num(l.qty), unit_cost: uc });
        total += num(l.qty) * uc;
      }
      run('UPDATE purchases SET total = ? WHERE id = ?', [round3(total), id]);
      return id;
    });
    audit(ctx, 'create', 'purchase', id, { summary: `طلب شراء #${id}${source === 'ai' ? ' (مقترح من الذكاء الاصطناعي)' : ''}` });
    return { id };
  });

  r.post('/api/purchases/:id/approve', perm('purchases.approve'), (ctx) => {
    const p = ownRow('purchases', ctx.params.id, ctx);
    if (!p || p.status !== 'draft') throw bad('الطلب غير قابل للاعتماد');
    run(`UPDATE purchases SET status='approved', approved_by=?, approved_at=? WHERE id=?`, [ctx.user.id, nowLocal(), p.id]);
    audit(ctx, 'approve', 'purchase', p.id, { summary: `اعتماد طلب الشراء #${p.id} بقيمة ${p.total}` });
    return { ok: true };
  });

  r.post('/api/purchases/:id/receive', perm('purchases.manage'), (ctx) => {
    const p = ownRow('purchases', ctx.params.id, ctx);
    if (!p || !['approved', 'draft'].includes(p.status)) throw bad('الطلب غير قابل للاستلام');
    if (p.status === 'draft' && !can(ctx.user, 'purchases.approve')) throw forbidden('يجب اعتماد الطلب أولاً');
    const received = ctx.body.lines; // optional [{id, qty, unit_cost}]
    tx(() => {
      let total = 0;
      for (const l of all('SELECT * FROM purchase_lines WHERE purchase_id = ?', [p.id])) {
        const ov = Array.isArray(received) ? received.find((x) => Number(x.id) === l.id) : null;
        const qty = ov ? num(ov.qty) : l.qty;
        const uc = ov?.unit_cost != null ? round3(num(ov.unit_cost)) : l.unit_cost;
        if (ov) run('UPDATE purchase_lines SET qty = ?, unit_cost = ? WHERE id = ?', [qty, uc, l.id]);
        if (qty > 0) moveStock({ item_id: l.item_id, type: 'purchase', qty, unit_cost: uc, ref_type: 'purchase', ref_id: p.id, user_id: ctx.user.id });
        total += qty * uc;
      }
      run(`UPDATE purchases SET status='received', received_at=?, total=?, approved_by=COALESCE(approved_by, ?), approved_at=COALESCE(approved_at, ?) WHERE id=?`,
        [nowLocal(), round3(total), ctx.user.id, nowLocal(), p.id]);
    });
    audit(ctx, 'receive', 'purchase', p.id, { summary: `استلام طلب الشراء #${p.id} وإدخاله للمخزون` });
    return { ok: true };
  });

  r.post('/api/purchases/:id/cancel', perm('purchases.manage'), (ctx) => {
    const p = ownRow('purchases', ctx.params.id, ctx);
    if (!p || p.status === 'received') throw bad('لا يمكن إلغاء طلب مستلم');
    run(`UPDATE purchases SET status='cancelled' WHERE id=?`, [p.id]);
    audit(ctx, 'cancel', 'purchase', p.id, { summary: `إلغاء طلب الشراء #${p.id}`, reason: str(ctx.body.reason) });
    return { ok: true };
  });

  r.get('/api/inventory/categories', requireAuth, () => CATEGORIES);
};
