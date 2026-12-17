// Branches: management (owner), group overview & comparison (users with access to several branches)
import { all, one, insert, update, run, tx, today, addDays } from '../core/db.js';
import { bad, notFound, forbidden, str, required, num } from '../core/http.js';
import { perm, audit, allowedBranches, canBranch, requireAuth } from '../core/auth.js';
import { dateRange } from '../lib/util.js';
import { branchComparison } from '../lib/analytics.js';
import { branchEinvoice, setBranchEinvoice, DEFAULT_EINVOICE } from '../bootstrap.js';
import { publicBranch } from './core.js';

const DEPT_CODES = ['wash', 'tires', 'oil', 'electric', 'accessories'];
const cleanDepts = (d) => (Array.isArray(d) ? d.filter((x) => DEPT_CODES.includes(x)) : undefined);

export default (r) => {
  r.get('/api/branches', requireAuth, (ctx) => allowedBranches(ctx.user).map(publicBranch));

  // group view: compare every branch the user can see
  r.get('/api/branches/overview', perm('dashboard.view'), (ctx) => {
    const list = allowedBranches(ctx.user);
    if (!list.length) throw forbidden('لا يوجد فرع متاح لك'); // one branch still gets its own overview (no error page)
    const { from, to } = dateRange(ctx.query, 30);
    const rows = branchComparison(list, from, to);
    const sum = (f) => rows.reduce((a, b) => a + f(b), 0);
    return {
      from, to, branches: rows,
      total: {
        todayGross: sum((b) => b.today.gross), todayNet: sum((b) => b.today.net), todayCars: sum((b) => b.today.cars),
        periodGross: sum((b) => b.period.gross), periodNet: sum((b) => b.period.net), periodRevenue: sum((b) => b.period.revenue),
        receivables: sum((b) => b.receivables), openNow: sum((b) => b.openNow),
      },
    };
  });

  r.post('/api/branches', perm('branches.manage'), (ctx) => {
    const b = ctx.body;
    required(b, ['name', 'code', 'invoice_prefix']);
    const code = String(b.code).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const prefix = String(b.invoice_prefix).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code || !prefix) throw bad('رمز الفرع وبادئة الفواتير بالأحرف الإنجليزية والأرقام فقط');
    if (one('SELECT id FROM branches WHERE code = ?', [code])) throw bad('رمز الفرع مستخدم');
    if (one('SELECT id FROM branches WHERE invoice_prefix = ?', [prefix])) throw bad('بادئة الفواتير مستخدمة لفرع آخر — يجب أن تكون فريدة');
    const id = tx(() => {
      const id = insert('branches', {
        code, name: str(b.name, 120), short_name: str(b.short_name, 40) || str(b.name, 40), phone: str(b.phone, 30), address: str(b.address, 200),
        city: str(b.city, 60) || 'عمّان', city_code: str(b.city_code, 10) || 'JO-AM', tax_number: str(b.tax_number, 30), commercial_reg: str(b.commercial_reg, 40),
        invoice_prefix: prefix, depts: JSON.stringify(cleanDepts(b.depts) || DEPT_CODES), einvoice: JSON.stringify(DEFAULT_EINVOICE),
        color: str(b.color, 10) || '#C9A227', sort: num(one('SELECT MAX(sort) m FROM branches').m) + 1,
      });
      // copy the price list & product catalog (without stock) from an existing branch
      const src = Number(b.copy_from || 0);
      if (src) {
        if (!canBranch(ctx.user, src)) throw forbidden();
        run(`INSERT INTO services(branch_id, dept, name, size_class, price, est_minutes, labor_cost, active)
             SELECT ?, dept, name, size_class, price, est_minutes, labor_cost, active FROM services WHERE branch_id = ?`, [id, src]);
        run(`INSERT INTO items(branch_id, sku, name, barcode, dept, category, unit, cost, price, qty, reorder_level, attrs, warranty_months, supplier_id, active)
             SELECT ?, sku, name, barcode, dept, category, unit, cost, price, 0, reorder_level, attrs, warranty_months, supplier_id, active FROM items WHERE branch_id = ?`, [id, src]);
      }
      return id;
    });
    audit({ ...ctx, branch: id }, 'create', 'branch', id, { summary: `فرع جديد: ${b.name} (${code})${b.copy_from ? ' — نسخ الأسعار والأصناف' : ''}` });
    return { id };
  });

  r.put('/api/branches/:id', perm('branches.manage', 'einvoice.manage', 'settings.manage'), (ctx) => {
    const id = Number(ctx.params.id);
    if (!canBranch(ctx.user, id)) throw notFound();
    const before = one('SELECT * FROM branches WHERE id = ?', [id]);
    if (!before) throw notFound();
    const b = ctx.body;
    const can = (p) => ctx.user && ctx.user.role && (ctx.user.role === 'owner' || (p === 'einvoice' ? ['accountant', 'manager'].includes(ctx.user.role) : ctx.user.role === 'manager'));
    if (b.invoice_prefix) {
      const prefix = String(b.invoice_prefix).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (one('SELECT id FROM branches WHERE invoice_prefix = ? AND id != ?', [prefix, id])) throw bad('بادئة الفواتير مستخدمة لفرع آخر');
      b.invoice_prefix = prefix;
    }
    if (can('branch')) {
      update('branches', id, {
        name: b.name, short_name: b.short_name, phone: b.phone, address: b.address, city: b.city, city_code: b.city_code, tax_number: b.tax_number,
        commercial_reg: b.commercial_reg, invoice_prefix: b.invoice_prefix, next_seq: b.next_seq != null ? num(b.next_seq) : undefined, color: b.color,
        depts: cleanDepts(b.depts) ? JSON.stringify(cleanDepts(b.depts)) : undefined,
        active: b.active === undefined ? undefined : b.active ? 1 : 0,
      });
    }
    if (b.einvoice && can('einvoice')) {
      const cur = branchEinvoice(id);
      const next = { ...cur, ...b.einvoice };
      for (const k of ['client_id', 'secret_key']) if (next[k] == null || String(next[k]).startsWith('••••')) next[k] = cur[k];
      delete next.client_id_set; delete next.secret_key_set;
      next.enabled = !!next.enabled;
      setBranchEinvoice(id, next);
    }
    audit({ ...ctx, branch: id }, 'update', 'branch', id, { summary: `تعديل بيانات الفرع ${before.name}${b.einvoice ? ' (إعدادات جوفوترة)' : ''}` });
    return publicBranch(one('SELECT * FROM branches WHERE id = ?', [id]));
  });
};
