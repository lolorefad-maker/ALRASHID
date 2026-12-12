// Products: Excel/CSV import with preview, Excel template/export, bulk price editing & smart repricing
import { all, one, insert, update, run, tx, round3, parseJSON } from '../core/db.js';
import { bad, num, str, send } from '../core/http.js';
import { perm, audit, can, canDept } from '../core/auth.js';
import { readXlsx, writeXlsx, readCsv } from '../lib/xlsx.js';
import { latinDigits } from '../lib/util.js';
import { moveStock, CATEGORIES } from './inventory.js';

const HEAD = ['رمز الصنف (SKU)', 'الباركود', 'اسم الصنف', 'القسم', 'الفئة', 'الوحدة', 'التكلفة', 'سعر البيع', 'الكمية', 'حد الطلب', 'الكفالة (شهر)', 'المقاس / المواصفة', 'المورد'];
const KEYS = ['sku', 'barcode', 'name', 'dept', 'category', 'unit', 'cost', 'price', 'qty', 'reorder_level', 'warranty_months', 'size', 'supplier'];
// header aliases (Arabic / English) → field
const ALIASES = {
  sku: ['sku', 'رمز', 'الرمز', 'رمز الصنف', 'كود', 'code', 'item code'], barcode: ['barcode', 'باركود', 'الباركود'],
  name: ['name', 'اسم', 'الاسم', 'اسم الصنف', 'الصنف', 'المنتج', 'item', 'product'], dept: ['dept', 'department', 'القسم', 'قسم'],
  category: ['category', 'الفئة', 'فئة', 'النوع'], unit: ['unit', 'الوحدة', 'وحدة'],
  cost: ['cost', 'التكلفة', 'تكلفة', 'سعر الشراء', 'سعر التكلفة', 'purchase price'], price: ['price', 'سعر البيع', 'البيع', 'السعر', 'sale price', 'selling price'],
  qty: ['qty', 'quantity', 'الكمية', 'كمية', 'المخزون', 'stock'], reorder_level: ['reorder', 'reorder level', 'حد الطلب', 'الحد الأدنى'],
  warranty_months: ['warranty', 'الكفالة', 'الكفالة (شهر)', 'الضمان'], size: ['size', 'المقاس', 'المقاس / المواصفة', 'المواصفة'], supplier: ['supplier', 'المورد', 'مورد'],
};
const norm = (s) => latinDigits(String(s ?? '')).trim().toLowerCase().replace(/\s+/g, ' ').replace(/[()]/g, '').replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه');
const DEPT_BY_NAME = { 'مغسله': 'wash', 'المغسله': 'wash', 'غسيل': 'wash', 'بناشر': 'tires', 'البناشر': 'tires', 'اطارات': 'tires', 'الاطارات': 'tires', 'زيوت': 'oil', 'الزيوت': 'oil', 'كهرباء': 'electric', 'الكهرباء': 'electric', 'اكسسوارات': 'accessories', 'الاكسسوارات': 'accessories', 'كافيتيريا': 'cafe', 'الكافيتيريا': 'cafe', 'كافتيريا': 'cafe', 'الكافتيريا': 'cafe', 'كوفي': 'cafe' };
const CAT_BY_NAME = Object.fromEntries(Object.entries(CATEGORIES).map(([k, v]) => [norm(v), k]));
Object.assign(CAT_BY_NAME, { [norm('إطار')]: 'tire', [norm('زيت')]: 'oil', [norm('فلتر')]: 'filter', [norm('قطعة')]: 'part', [norm('بطارية')]: 'battery', [norm('اكسسوار')]: 'accessory', [norm('استهلاكي')]: 'consumable' });
const parseNum = (v) => {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v;
  const n = Number(latinDigits(v).replace(/[^\d.,-]/g, '').replace(/٫/g, '.').replace(/,(?=\d{3}\b)/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
};

function parseFile(body) {
  const b64 = String(body.file || '').replace(/^data:[^,]+,/, '');
  if (!b64) throw bad('لم يتم رفع ملف');
  const buf = Buffer.from(b64, 'base64');
  if (buf.length > 10 * 1024 * 1024) throw bad('الملف أكبر من 10 ميغابايت');
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b;
  const rows = isZip ? readXlsx(buf) : readCsv(buf.toString('utf8'));
  if (rows.length < 2) throw bad('الملف فارغ أو لا يحتوي صفوفاً تحت العناوين');
  // locate header row (first row that maps a "name" column)
  let hIdx = -1, map = {};
  for (let r = 0; r < Math.min(rows.length, 10) && hIdx < 0; r++) {
    const m = {};
    rows[r].forEach((h, i) => {
      const n = norm(h);
      for (const [k, al] of Object.entries(ALIASES)) if (m[k] == null && al.some((a) => norm(a) === n || (n.length > 3 && n.includes(norm(a)) && norm(a).length > 3))) { m[k] = i; break; }
    });
    if (m.name != null && (m.price != null || m.cost != null)) { hIdx = r; map = m; }
  }
  if (hIdx < 0) throw bad('لم أجد عناوين الأعمدة. يجب أن يحتوي الملف على عمود "اسم الصنف" وعمود "سعر البيع" أو "التكلفة" — استخدم القالب الجاهز.');
  return { rows: rows.slice(hIdx + 1), map, headerRow: hIdx + 1 };
}

function analyse(ctx, body) {
  const { rows, map, headerRow } = parseFile(body);
  const items = all('SELECT * FROM items WHERE branch_id = ?', [ctx.branch]);
  const bySku = new Map(items.filter((i) => i.sku).map((i) => [String(i.sku).toLowerCase(), i]));
  const byName = new Map(items.map((i) => [norm(i.name), i]));
  const suppliers = all('SELECT id, name FROM suppliers');
  const enabledDepts = parseJSON(ctx.branchRow?.depts, []);
  const seen = new Set();
  const out = rows.map((r, i) => {
    const get = (k) => (map[k] != null ? r[map[k]] : null);
    const rec = { line: headerRow + i + 1, errors: [], warnings: [] };
    rec.name = str(get('name'), 160);
    rec.sku = get('sku') != null && get('sku') !== '' ? String(get('sku')).trim().slice(0, 60) : null;
    rec.barcode = get('barcode') != null ? String(get('barcode')).trim().slice(0, 60) || null : null;
    const dRaw = get('dept');
    rec.dept = dRaw ? (Object.keys(DEPT_BY_NAME).includes(norm(dRaw)) ? DEPT_BY_NAME[norm(dRaw)] : ['wash', 'tires', 'oil', 'electric', 'accessories', 'cafe'].includes(norm(dRaw)) ? norm(dRaw) : null) : null;
    const cRaw = get('category');
    rec.category = cRaw ? CAT_BY_NAME[norm(cRaw)] || (CATEGORIES[norm(cRaw)] ? norm(cRaw) : null) : null;
    rec.unit = str(get('unit'), 20);
    for (const k of ['cost', 'price', 'qty', 'reorder_level', 'warranty_months']) {
      const v = parseNum(get(k));
      if (Number.isNaN(v)) rec.errors.push(`قيمة غير رقمية في "${HEAD[KEYS.indexOf(k)]}"`);
      else rec[k] = v;
    }
    rec.size = str(get('size'), 40);
    const supName = str(get('supplier'), 120);
    rec.supplier_id = supName ? suppliers.find((s) => norm(s.name) === norm(supName))?.id || null : null;
    if (supName && !rec.supplier_id) rec.warnings.push(`المورد "${supName}" غير مسجل — سيُترك فارغاً`);
    if (!rec.name && !rec.sku) { rec.skip = true; return rec; }
    const existing = (rec.sku && bySku.get(rec.sku.toLowerCase())) || (rec.name && byName.get(norm(rec.name)));
    const key = rec.sku ? 'sku:' + rec.sku.toLowerCase() : 'name:' + norm(rec.name);
    if (seen.has(key)) rec.errors.push('صنف مكرر في الملف');
    seen.add(key);
    if (existing) {
      rec.action = 'update'; rec.item_id = existing.id; rec.dept = rec.dept || existing.dept; rec.category = rec.category || existing.category;
      rec.before = { cost: existing.cost, price: existing.price, qty: existing.qty, reorder_level: existing.reorder_level, name: existing.name };
    } else {
      rec.action = 'create';
      if (!rec.name) rec.errors.push('اسم الصنف مطلوب للأصناف الجديدة');
      if (!rec.dept) rec.errors.push('القسم مطلوب (مغسلة / بناشر / زيوت / كهرباء / إكسسوارات)');
      if (!rec.category) rec.category = { wash: 'consumable', tires: 'tire', oil: 'oil', electric: 'part', accessories: 'accessory', cafe: 'drink' }[rec.dept] || 'other';
    }
    if (rec.dept && enabledDepts.length && !enabledDepts.includes(rec.dept)) rec.warnings.push('هذا القسم غير مفعّل في الفرع الحالي');
    if (rec.dept && !canDept(ctx.user, rec.dept)) rec.errors.push('لا تملك صلاحية على هذا القسم');
    if (rec.cost != null && rec.cost < 0) rec.errors.push('التكلفة سالبة');
    if (rec.price != null && rec.price < 0) rec.errors.push('السعر سالب');
    const cost = rec.cost ?? rec.before?.cost, price = rec.price ?? rec.before?.price;
    if (cost != null && price && price > 0 && price < cost) rec.warnings.push(`سعر البيع (${price}) أقل من التكلفة (${cost}) — بيع بخسارة`);
    if (cost > 0 && price > 0) rec.margin = round3(((price / 1.16 - cost) / (price / 1.16)) * 100);
    if (rec.before && rec.price != null && rec.before.price && Math.abs(rec.price - rec.before.price) / rec.before.price > 0.5) rec.warnings.push(`تغيير كبير في السعر: ${rec.before.price} ← ${rec.price}`);
    return rec;
  }).filter((r) => !r.skip);
  return {
    rows: out, columns: Object.keys(map),
    summary: { total: out.length, create: out.filter((r) => r.action === 'create' && !r.errors.length).length, update: out.filter((r) => r.action === 'update' && !r.errors.length).length, errors: out.filter((r) => r.errors.length).length, warnings: out.filter((r) => r.warnings.length).length },
  };
}

function templateRows() {
  return [HEAD,
    ['O-5W30', '6291041500213', 'زيت Total Quartz 5W-30', 'الزيوت', 'زيوت', 'لتر', 3.2, 5, 48, 24, 0, '5W-30', ''],
    ['T-MI16', '', 'إطار Michelin 205/55R16', 'البناشر', 'إطارات', 'إطار', 55, 76, 12, 8, 0, '205/55R16', ''],
    ['A-RC', '', 'كاميرا خلفية', 'الإكسسوارات', 'إكسسوارات', 'قطعة', 18, 35, 6, 4, 12, '', ''],
    ['W-SH', '', 'شامبو سيارات', 'المغسلة', 'مواد استهلاكية', 'لتر', 1.2, 0, 80, 40, 0, '', ''],
  ];
}
const DEPT_AR = { wash: 'المغسلة', tires: 'البناشر', oil: 'الزيوت', electric: 'الكهرباء', accessories: 'الإكسسوارات', cafe: 'الكافيتيريا' };

export default (r) => {
  r.get('/api/products/template.xlsx', perm('inventory.view'), (ctx) => {
    const buf = writeXlsx([{ name: 'المنتجات', rows: templateRows(), widths: [14, 16, 34, 14, 16, 10, 10, 10, 10, 10, 12, 18, 22] },
      { name: 'تعليمات', rows: [['تعليمات الاستيراد'], ['• الأعمدة المطلوبة: اسم الصنف + سعر البيع أو التكلفة. باقي الأعمدة اختيارية.'], ['• القسم: المغسلة / البناشر / الزيوت / الكهرباء / الإكسسوارات'], ['• الفئة: مواد استهلاكية / إطارات / زيوت / فلاتر / قطع غيار / بطاريات / إكسسوارات / أخرى'], ['• الأسعار بالدينار الأردني، سعر البيع شامل ضريبة المبيعات.'], ['• إذا كان رمز الصنف (SKU) أو الاسم موجوداً يتم تحديث السعر، وإلا يُنشأ صنف جديد.'], ['• الكمية تُدخل كرصيد افتتاحي للأصناف الجديدة. للأصناف الموجودة اختر في شاشة الاستيراد: تجاهل / إضافة / استبدال (جرد).']], widths: [100] }]);
    send(ctx.res, 200, buf, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="alrashed-products-template.xlsx"` });
  });

  r.get('/api/products/export.xlsx', perm('inventory.view'), (ctx) => {
    const items = all('SELECT i.*, s.name supplier_name FROM items i LEFT JOIN suppliers s ON s.id = i.supplier_id WHERE i.branch_id = ? ORDER BY i.dept, i.name', [ctx.branch]);
    const showCost = can(ctx.user, 'costs.view');
    const rows = [HEAD, ...items.map((i) => [i.sku || '', i.barcode || '', i.name, DEPT_AR[i.dept] || i.dept, CATEGORIES[i.category] || i.category, i.unit, showCost ? i.cost : '', i.price, i.qty, i.reorder_level, i.warranty_months, parseJSON(i.attrs, {}).size || '', i.supplier_name || ''])];
    audit(ctx, 'export', 'items', null, { summary: `تصدير قائمة الأصناف Excel (${items.length})` });
    send(ctx.res, 200, writeXlsx([{ name: 'المنتجات', rows, widths: [14, 16, 34, 14, 16, 10, 10, 10, 10, 10, 12, 18, 22] }]), { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="alrashed-products-${ctx.branchRow?.code || ''}.xlsx"` });
  });

  r.post('/api/products/import/preview', perm('products.import'), (ctx) => analyse(ctx, ctx.body));

  r.post('/api/products/import/commit', perm('products.import'), (ctx) => {
    const { rows, summary } = analyse(ctx, ctx.body);
    const qtyMode = ['ignore', 'add', 'set'].includes(ctx.body.qty_mode) ? ctx.body.qty_mode : 'ignore';
    const updatePrices = ctx.body.update_prices !== false;
    const showCost = can(ctx.user, 'costs.view');
    let created = 0, updated = 0, skipped = 0;
    tx(() => {
      for (const r of rows) {
        if (r.errors.length) { skipped++; continue; }
        const attrs = r.size ? { size: r.size } : undefined;
        if (r.action === 'create') {
          const id = insert('items', {
            branch_id: ctx.branch, sku: r.sku, barcode: r.barcode, name: r.name, dept: r.dept, category: r.category, unit: r.unit || 'قطعة',
            cost: round3(r.cost || 0), price: round3(r.price || 0), qty: 0, reorder_level: r.reorder_level || 0, warranty_months: r.warranty_months || 0,
            attrs: JSON.stringify(attrs || {}), supplier_id: r.supplier_id,
          });
          if (r.qty > 0) moveStock({ item_id: id, type: 'opening', qty: r.qty, unit_cost: r.cost || 0, ref_type: 'import', user_id: ctx.user.id, note: 'رصيد افتتاحي — استيراد Excel' });
          created++;
        } else {
          const it = one('SELECT * FROM items WHERE id = ?', [r.item_id]);
          const patch = {};
          if (updatePrices) {
            if (r.price != null) patch.price = round3(r.price);
            if (r.cost != null && showCost && it.qty <= 0) patch.cost = round3(r.cost); // with stock on hand the moving average cost is kept
          }
          if (r.reorder_level != null) patch.reorder_level = r.reorder_level;
          if (r.warranty_months != null) patch.warranty_months = r.warranty_months;
          if (r.barcode) patch.barcode = r.barcode;
          if (r.unit) patch.unit = r.unit;
          if (r.supplier_id) patch.supplier_id = r.supplier_id;
          if (attrs) patch.attrs = JSON.stringify({ ...parseJSON(it.attrs, {}), ...attrs });
          update('items', it.id, patch);
          if (r.qty != null && qtyMode !== 'ignore') {
            const delta = round3(qtyMode === 'add' ? r.qty : r.qty - it.qty);
            if (delta) moveStock({ item_id: it.id, type: qtyMode === 'add' ? 'purchase' : 'adjust', qty: delta, unit_cost: r.cost ?? it.cost, ref_type: 'import', user_id: ctx.user.id, note: qtyMode === 'add' ? 'إضافة كمية — استيراد Excel' : 'جرد — استيراد Excel' });
          }
          updated++;
        }
      }
    });
    audit(ctx, 'import', 'items', null, { summary: `استيراد أصناف من Excel: ${created} جديد، ${updated} محدّث، ${skipped} متجاهل (أخطاء) — الكميات: ${qtyMode}`, after: summary });
    return { created, updated, skipped };
  });

  // inline bulk edit from the price grid
  r.put('/api/products/bulk', perm('inventory.manage', 'products.import'), (ctx) => {
    const changes = Array.isArray(ctx.body.changes) ? ctx.body.changes.slice(0, 5000) : [];
    const showCost = can(ctx.user, 'costs.view');
    const log = [];
    tx(() => {
      for (const c of changes) {
        const it = one('SELECT * FROM items WHERE id = ? AND branch_id = ?', [c.id, ctx.branch]);
        if (!it || !canDept(ctx.user, it.dept)) continue;
        const patch = {};
        for (const k of ['price', 'reorder_level', ...(showCost ? ['cost'] : [])]) if (c[k] != null && c[k] !== '' && Number.isFinite(Number(c[k])) && Number(c[k]) >= 0) patch[k] = round3(Number(c[k]));
        if (c.name) patch.name = str(c.name, 160);
        if (!Object.keys(patch).length) continue;
        update('items', it.id, patch);
        log.push([it.name, ...Object.entries(patch).map(([k, v]) => `${k}: ${it[k]} ← ${v}`)].join(' · '));
      }
    });
    if (log.length) audit(ctx, 'update', 'items', null, { summary: `تعديل أسعار بالجملة: ${log.length} صنف`, after: log.slice(0, 200) });
    return { updated: log.length };
  });

  // smart repricing: +x% on price, or price = cost × (1 + margin) incl. VAT, with psychological rounding
  r.post('/api/products/reprice', perm('inventory.manage', 'products.import'), (ctx) => {
    const { ids, mode, value, round_to, dept, category, preview } = ctx.body;
    const v = num(value);
    if (!['pct', 'margin'].includes(mode) || !Number.isFinite(v)) throw bad('طريقة التسعير أو القيمة غير صالحة');
    if (mode === 'margin' && !can(ctx.user, 'costs.view')) throw bad('التسعير حسب الهامش يحتاج صلاحية رؤية التكاليف');
    const rate = 0.16;
    let items = all('SELECT * FROM items WHERE branch_id = ? AND active = 1', [ctx.branch]).filter((i) => canDept(ctx.user, i.dept));
    if (Array.isArray(ids) && ids.length) items = items.filter((i) => ids.map(Number).includes(i.id));
    if (dept) items = items.filter((i) => i.dept === dept);
    if (category) items = items.filter((i) => i.category === category);
    const step = [0, 0.05, 0.1, 0.25, 0.5, 1].includes(Number(round_to)) ? Number(round_to) : 0;
    const roundP = (p) => (step ? Math.ceil(p / step - 1e-9) * step : p);
    const changes = items.filter((i) => mode === 'pct' ? i.price > 0 : i.cost > 0).map((i) => {
      const np = round3(roundP(mode === 'pct' ? i.price * (1 + v / 100) : i.cost * (1 + v / 100) * (1 + rate)));
      return { id: i.id, name: i.name, old: i.price, price: np, cost: i.cost };
    }).filter((c) => Math.abs(c.price - c.old) > 0.0005);
    if (preview) return { changes };
    tx(() => changes.forEach((c) => run('UPDATE items SET price = ? WHERE id = ?', [c.price, c.id])));
    audit(ctx, 'update', 'items', null, { summary: `إعادة تسعير ${changes.length} صنف (${mode === 'pct' ? `${v > 0 ? '+' : ''}${v}% على السعر` : `هامش ${v}% فوق التكلفة`})`, after: changes.slice(0, 200).map((c) => `${c.name}: ${c.old} ← ${c.price}`) });
    return { updated: changes.length };
  });
};
