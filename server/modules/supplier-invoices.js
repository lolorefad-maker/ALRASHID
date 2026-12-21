// Supplier invoices from Excel: many invoices in one file → received purchases, stock with its real cost (tax included), books.
//  • every invoice is checked first: its lines must add up to its printed subtotal, and subtotal + tax to its printed total
//  • the same invoice number of the same supplier is never entered twice
//  • new products arrive WITHOUT a selling price: the owner sets it; until then they cannot be sold
import { one, insert, run, tx, round3, nowLocal } from '../core/db.js';
import { bad, str } from '../core/http.js';
import { perm, audit, can, canDept } from '../core/auth.js';
import { readXlsx, writeXlsx } from '../lib/xlsx.js';
import { moveStock, CATEGORIES } from './inventory.js';
import { DEPARTMENTS } from '../bootstrap.js';

export const COLS = ['المورد', 'رقم الفاتورة', 'التاريخ', 'رمز الصنف', 'رقم القطعة', 'الصنف', 'الماركة', 'القسم', 'الفئة', 'الوحدة', 'الكمية', 'سعر القائمة', 'الخصم %', 'السعر الصافي', 'إجمالي السطر', 'ضريبة %', 'مجموع الفاتورة قبل الضريبة', 'ضريبة الفاتورة', 'المجموع النهائي'];
const KEYS = ['supplier', 'no', 'date', 'sku', 'part', 'name', 'brand', 'dept', 'category', 'unit', 'qty', 'list', 'disc', 'net', 'sum', 'rate', 'sub', 'tax', 'total'];
const PAID = { cash: 'cash', card: 'card', cliq: 'cliq' };
const n = (v) => (v === '' || v == null ? 0 : Number(v));
const near = (a, b, t) => Math.abs(a - b) <= t;

export function toWorkbook(rows) { return writeXlsx([{ name: 'فواتير المورد', rows: [COLS, ...rows], widths: [24, 14, 12, 11, 20, 52, 12, 10, 10, 13, 8, 10, 9, 11, 12, 9, 16, 13, 14] }]); }

function read(ctx, file) {
  const buf = Buffer.from(String(file || '').replace(/^data:[^,]+,/, ''), 'base64');
  if (!(buf[0] === 0x50 && buf[1] === 0x4b) || buf.length > 10 * 1024 * 1024) throw bad('ارفع ملف Excel بصيغة xlsx');
  const rows = readXlsx(buf), h = rows.findIndex((r) => r.some((x) => String(x).trim() === 'رقم الفاتورة') && r.some((x) => String(x).trim() === 'الصنف'));
  if (h < 0) throw bad('العناوين غير مطابقة لقالب فواتير المورد');
  const at = Object.fromEntries(KEYS.map((k, i) => [k, rows[h].findIndex((x) => String(x).trim() === COLS[i])]));
  const missing = ['supplier', 'no', 'date', 'name', 'dept', 'qty', 'sum', 'sub', 'tax', 'total'].filter((k) => at[k] < 0);
  if (missing.length) throw bad('أعمدة ناقصة: ' + missing.map((k) => COLS[KEYS.indexOf(k)]).join('، '));
  const depts = Object.fromEntries(DEPARTMENTS.flatMap((d) => [[d.code, d.code], [d.name, d.code]])), cats = Object.fromEntries(Object.entries(CATEGORIES).flatMap(([k, v]) => [[k, k], [v, k]]));
  const map = new Map();
  rows.slice(h + 1).forEach((r, i) => {
    const g = (k) => (at[k] < 0 || r[at[k]] == null ? '' : typeof r[at[k]] === 'string' ? r[at[k]].trim() : r[at[k]]);
    if (!g('no') && !g('name')) return;
    const key = g('supplier') + '|' + g('no');
    const v = map.get(key) || map.set(key, { supplier: str(g('supplier'), 120), no: str(String(g('no')), 40), date: String(g('date')), sub: n(g('sub')), tax: n(g('tax')), total: n(g('total')), lines: [], errors: [] }).get(key);
    const l = { row: h + i + 2, sku: str(String(g('sku') || g('part')), 60), part: str(String(g('part')), 60), name: str(String(g('name')), 200), brand: str(String(g('brand')), 40), dept: depts[g('dept')], category: cats[g('category')] || 'other', unit: str(String(g('unit')), 30) || 'قطعة', qty: n(g('qty')), list: n(g('list')), sum: n(g('sum')), rate: g('rate') === '' ? 16 : n(g('rate')) };
    if (!l.name || !(l.qty > 0) || !(l.sum >= 0) || !Number.isFinite(l.rate)) v.errors.push(`سطر ${l.row}: الاسم أو الكمية أو الإجمالي غير صحيح`);
    if (!l.dept) v.errors.push(`سطر ${l.row}: قسم غير معروف`); else if (!canDept(ctx.user, l.dept)) v.errors.push(`سطر ${l.row}: لا تملك صلاحية على القسم`);
    v.lines.push(l);
  });
  if (!map.size) throw bad('لا توجد فواتير في الملف');
  for (const v of map.values()) {
    if (!v.supplier || !v.no) v.errors.push('المورد ورقم الفاتورة مطلوبان');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date)) v.errors.push('التاريخ يجب أن يكون بصيغة 2026-12-20');
    const s = round3(v.lines.reduce((a, l) => a + l.sum, 0)), t = round3(v.lines.reduce((a, l) => a + (l.sum * l.rate) / 100, 0));
    if (!near(s, v.sub, 0.02)) v.errors.push(`مجموع السطور ${s} لا يساوي مجموع الفاتورة ${v.sub}`);
    if (!near(v.sub + v.tax, v.total, 0.02)) v.errors.push(`المجموع + الضريبة لا يساوي المجموع النهائي ${v.total}`);
    if (!near(t, v.tax, 0.05)) v.errors.push(`ضريبة السطور ${t} لا تساوي ضريبة الفاتورة ${v.tax}`);
    v.duplicate = !!one(`SELECT 1 FROM purchases p JOIN suppliers s ON s.id = p.supplier_id WHERE s.name = ? AND p.supplier_ref = ? AND p.branch_id = ? AND p.status != 'cancelled'`, [v.supplier, v.no, ctx.branch]);
    for (const l of v.lines) l.exists = !!find(l, ctx.branch);
  }
  return [...map.values()];
}
const find = (l, branch) => (l.sku ? one('SELECT * FROM items WHERE sku = ? AND branch_id = ?', [l.sku, branch]) : null) || one('SELECT * FROM items WHERE name = ? AND branch_id = ?', [l.name, branch]);
const summary = (list) => ({ invoices: list.length, new: list.filter((v) => !v.duplicate && !v.errors.length).length, duplicates: list.filter((v) => v.duplicate).length, bad: list.filter((v) => v.errors.length).length, total: round3(list.filter((v) => !v.duplicate).reduce((a, v) => a + v.total, 0)), new_items: new Set(list.filter((v) => !v.duplicate).flatMap((v) => v.lines.filter((l) => !l.exists).map((l) => l.sku || l.name))).size });

export default (r) => {
  r.post('/api/purchases/import/preview', perm('purchases.manage'), (ctx) => { const list = read(ctx, ctx.body.file); return { invoices: list, summary: summary(list) }; });
  r.post('/api/purchases/import/commit', perm('purchases.approve'), (ctx) => {
    if (!can(ctx.user, 'purchases.manage')) throw bad('لا تملك صلاحية المشتريات');
    const list = read(ctx, ctx.body.file), sum = summary(list), pay = ctx.body.paid === 'credit' ? null : PAID[ctx.body.paid];
    if (pay === undefined) throw bad('حدد كيف دُفعت الفواتير');
    if (sum.bad) throw bad('في الملف فواتير فيها أخطاء — صححها أولاً');
    const ids = [];
    tx(() => {
      for (const v of list.filter((x) => !x.duplicate)) {
        const sid = one('SELECT id FROM suppliers WHERE name = ?', [v.supplier])?.id || insert('suppliers', { name: v.supplier });
        const at = v.date + ' 12:00:00';
        const pid = insert('purchases', { branch_id: ctx.branch, supplier_id: sid, supplier_ref: v.no, status: 'received', total: v.total, tax: v.tax, paid_method: pay, note: `فاتورة مورد رقم ${v.no} بتاريخ ${v.date}`, created_by: ctx.user.id, created_at: at, approved_by: ctx.user.id, approved_at: nowLocal(), received_at: at });
        for (const l of v.lines) {
          // the tax is part of the cost: these invoices are not issued in the company's name, so it is not assumed to be refundable
          const cost = round3((l.sum * (1 + l.rate / 100)) / l.qty), old = find(l, ctx.branch);
          const attrs = { part_no: l.part || undefined, brand: l.brand || undefined, list_price: l.list || undefined, size: l.category === 'tire' ? l.name.match(/\d{3}(?:\/\d{2})?R\d{2}C?/)?.[0] : undefined };
          const id = old?.id || insert('items', { branch_id: ctx.branch, sku: l.sku || null, name: l.name, dept: l.dept, category: l.category, unit: l.unit, cost, price: 0, qty: 0, attrs: JSON.stringify(attrs), supplier_id: sid });
          if (old && !old.active) run('UPDATE items SET active = 1 WHERE id = ?', [id]);
          insert('purchase_lines', { purchase_id: pid, item_id: id, qty: l.qty, unit_cost: cost });
          moveStock({ item_id: id, type: 'purchase', qty: l.qty, unit_cost: cost, ref_type: 'purchase', ref_id: pid, user_id: ctx.user.id, note: 'فاتورة مورد ' + v.no });
        }
        audit(ctx, 'create', 'purchase', pid, { summary: `فاتورة مورد ${v.no} — ${v.supplier} — ${v.total} د.أ (${v.lines.length} صنف)` });
        ids.push(pid);
      }
    });
    return { ids, ...sum, no_price: one('SELECT COUNT(*) n FROM items WHERE branch_id = ? AND active = 1 AND price = 0 AND qty > 0 AND supplier_id IS NOT NULL AND attrs LIKE ?', [ctx.branch, '%list_price%']).n };
  });
  r.get('/api/purchases/import/template.xlsx', perm('purchases.manage'), (ctx) => {
    const x = ['اسم المورد', 'INV-1', '2026-12-20', 'S0001', '205/55R16', 'إطار 205/55R16', 'HIFLY', 'البناشر', 'إطارات', 'قطعة', 4, 36.4, 35.87, 23.343, 93.373, 16, 93.373, 14.94, 108.313];
    ctx.res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="supplier-invoices-template.xlsx"' }); ctx.res.end(toWorkbook([x]));
  });
};
