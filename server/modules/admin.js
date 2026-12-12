// Audit log, unlimited data export (CSV / JSON), backups, API keys
import fs from 'node:fs';
import { all, one, insert, run, parseJSON } from '../core/db.js';
import { bad, notFound, send, str, required } from '../core/http.js';
import { perm, audit, sha256, randomToken, userBranches } from '../core/auth.js';
import { dateRange } from '../lib/util.js';
import { createBackup, listBackups, backupPath } from '../lib/backup.js';
import { offsiteHealth, pushOffsite, offsiteConfigured } from '../lib/offsite.js';

// every table is exportable; date column used for range filtering when present
export const EXPORTS = {
  invoices: { label: 'الفواتير', sql: `SELECT i.*, v.plate, c.name customer_name, c.phone customer_phone FROM invoices i LEFT JOIN vehicles v ON v.id=i.vehicle_id LEFT JOIN customers c ON c.id=i.customer_id`, date: 'COALESCE(i.issued_at, i.created_at)', b: 'i.branch_id' },
  invoice_lines: { label: 'بنود الفواتير (الخدمات والمنتجات)', sql: `SELECT l.*, i.number invoice_number, i.status invoice_status, i.issued_at, e.name worker_name FROM invoice_lines l JOIN invoices i ON i.id=l.invoice_id LEFT JOIN employees e ON e.id=l.worker_id`, date: 'l.created_at', b: 'i.branch_id' },
  line_consumables: { label: 'المواد المستهلكة', sql: `SELECT lc.*, it.name item_name FROM line_consumables lc JOIN items it ON it.id=lc.item_id JOIN invoice_lines l ON l.id=lc.line_id JOIN invoices i ON i.id=l.invoice_id`, date: null, b: 'i.branch_id' },
  payments: { label: 'الدفعات', sql: `SELECT p.*, i.number invoice_number FROM payments p LEFT JOIN invoices i ON i.id=p.invoice_id`, date: 'p.received_at', b: 'p.branch_id' },
  customers: { label: 'العملاء', sql: `SELECT * FROM customers`, date: null, b: 'branch_id' },
  vehicles: { label: 'السيارات', sql: `SELECT v.*, c.name customer_name FROM vehicles v LEFT JOIN customers c ON c.id=v.customer_id`, date: null, b: 'v.branch_id' },
  visits: { label: 'دخول السيارات', sql: `SELECT * FROM visits`, date: 'entered_at', b: 'branch_id' },
  items: { label: 'أصناف المخزون', sql: `SELECT * FROM items`, date: null, b: 'branch_id' },
  stock_moves: { label: 'حركات المخزون', sql: `SELECT m.*, i.name item_name FROM stock_moves m JOIN items i ON i.id=m.item_id`, date: 'm.created_at', b: 'i.branch_id' },
  services: { label: 'قائمة الخدمات والأسعار', sql: `SELECT * FROM services`, date: null, b: 'branch_id' },
  suppliers: { label: 'الموردون', sql: `SELECT * FROM suppliers`, date: null, b: null },
  purchases: { label: 'طلبات الشراء', sql: `SELECT p.*, s.name supplier_name FROM purchases p LEFT JOIN suppliers s ON s.id=p.supplier_id`, date: 'p.created_at', b: 'p.branch_id' },
  purchase_lines: { label: 'بنود طلبات الشراء', sql: `SELECT pl.*, i.name item_name FROM purchase_lines pl JOIN items i ON i.id=pl.item_id JOIN purchases p ON p.id=pl.purchase_id`, date: null, b: 'p.branch_id' },
  expenses: { label: 'المصاريف', sql: `SELECT * FROM expenses`, date: 'date', b: 'branch_id' },
  employees: { label: 'الموظفون', sql: `SELECT * FROM employees`, date: null, b: 'branch_id' },
  attendance: { label: 'الحضور', sql: `SELECT a.*, e.name employee_name, e.branch_id FROM attendance a JOIN employees e ON e.id=a.employee_id`, date: 'a.date', b: 'e.branch_id' },
  payroll: { label: 'الرواتب', sql: `SELECT p.*, e.name employee_name, e.branch_id FROM payroll p JOIN employees e ON e.id=p.employee_id`, date: null, b: 'e.branch_id' },
  cash_closings: { label: 'إغلاقات الصندوق', sql: `SELECT * FROM cash_closings`, date: 'date', b: 'branch_id' },
  camera_events: { label: 'قراءات الكاميرات', sql: `SELECT * FROM camera_events`, date: 'at', b: 'branch_id' },
  audit_log: { label: 'سجل التدقيق', sql: `SELECT * FROM audit_log`, date: 'at', b: 'branch_id' },
  ai_decisions: { label: 'قرارات الذكاء الاصطناعي', sql: `SELECT * FROM ai_decisions`, date: 'date', b: 'branch_id' },
};

export function toCSV(rows) {
  if (!rows.length) return '﻿';
  const cols = Object.keys(rows[0]);
  const esc = (v) => {
    if (v == null) return '';
    const s = String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\r\n');
}

/** branch: a branch id, or null for every branch (only for users not restricted to branches) */
export function exportRows(entity, q, branch = null) {
  const e = EXPORTS[entity];
  if (!e) throw bad('جدول غير معروف');
  const where = [];
  const params = [];
  if (branch && e.b) { where.push(`${e.b} = ?`); params.push(branch); }
  if (e.date && (q.from || q.to)) {
    const { fromTs, toTs } = dateRange(q, 3650);
    where.push(`${e.date} BETWEEN ? AND ?`); params.push(fromTs, toTs);
  }
  return all(`${e.sql}${where.length ? ' WHERE ' + where.join(' AND ') : ''}`, params);
}
/** whole group only for users who are not limited to branches and asked for it */
export const exportScope = (ctx) => (ctx.query.scope === 'all' && userBranches(ctx.user).length === 0 ? null : ctx.branch);

export default (r) => {
  r.get('/api/audit', perm('audit.view'), (ctx) => {
    const { fromTs, toTs } = dateRange(ctx.query, 7);
    const w = ['at BETWEEN :fromTs AND :toTs', '(branch_id = :b OR branch_id IS NULL)'];
    const p = { fromTs, toTs, b: ctx.branch };
    if (ctx.query.action) { w.push('action = :action'); p.action = ctx.query.action; }
    if (ctx.query.entity) { w.push('entity = :entity'); p.entity = ctx.query.entity; }
    if (ctx.query.user) { w.push('user_name LIKE :user'); p.user = `%${ctx.query.user}%`; }
    if (ctx.query.q) { w.push('(summary LIKE :q OR reason LIKE :q)'); p.q = `%${ctx.query.q}%`; }
    return all(`SELECT * FROM audit_log WHERE ${w.join(' AND ')} ORDER BY id DESC LIMIT 3000`, p).map((x) => ({ ...x, before: parseJSON(x.before, null), after: parseJSON(x.after, null) }));
  });

  r.get('/api/export', perm('export.data'), (ctx) => Object.entries(EXPORTS).map(([k, v]) => ({ key: k, label: v.label, dated: !!v.date, count: one(`SELECT COUNT(*) n FROM (${v.sql}${v.b ? ` WHERE ${v.b} = ${Number(ctx.branch)}` : ''})`).n })));

  r.get('/api/export/all.json', perm('export.data'), (ctx) => {
    const out = { exported_at: new Date().toISOString(), system: 'Al-Rashed OS', tables: {} };
    const scope = exportScope(ctx);
    out.scope = scope ? `branch ${scope}` : 'all branches';
    for (const k of Object.keys(EXPORTS)) out.tables[k] = exportRows(k, {}, scope);
    audit(ctx, 'export', 'all', null, { summary: 'تصدير كامل لجميع البيانات (JSON)' });
    send(ctx.res, 200, JSON.stringify(out, null, 1), { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="alrashed-full-export-${Date.now()}.json"` });
  });

  r.get('/api/export/:entity', perm('export.data'), (ctx) => {
    const rows = exportRows(ctx.params.entity, ctx.query, exportScope(ctx));
    const fmt = ctx.query.format === 'json' ? 'json' : 'csv';
    audit(ctx, 'export', ctx.params.entity, null, { summary: `تصدير ${EXPORTS[ctx.params.entity].label} (${rows.length} سجل، ${fmt.toUpperCase()})` });
    const fname = `alrashed-${ctx.params.entity}-${ctx.query.from || 'all'}-${ctx.query.to || ''}.${fmt}`;
    if (fmt === 'json') return send(ctx.res, 200, JSON.stringify(rows, null, 1), { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="${fname}"` });
    send(ctx.res, 200, toCSV(rows), { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${fname}"` });
  });

  // ---- backups ----
  r.get('/api/backups', perm('backup.manage'), () => listBackups());
  r.post('/api/backups', perm('backup.manage'), async (ctx) => {
    const b = createBackup('manual');
    const offsite = await b.offsite;
    audit(ctx, 'backup', 'database', null, { summary: `نسخة احتياطية يدوية ${b.name}${offsite.skipped ? '' : offsite.ok ? ' + نسخة خارجية' : ' — فشلت النسخة الخارجية'}` });
    return { name: b.name, size: b.size, offsite };
  });
  r.get('/api/backups/offsite', perm('backup.manage'), () => offsiteHealth());
  // send the newest local backup off-site now (to test the target right after configuring it)
  r.post('/api/backups/offsite', perm('backup.manage'), async (ctx) => {
    if (!offsiteConfigured()) throw bad('حدد مجلداً خارجياً أو حساب تخزين سحابي أولاً');
    const last = listBackups()[0];
    const f = last ? backupPath(last.name) : createBackup('manual').file;
    const out = await pushOffsite(f);
    audit(ctx, 'backup', 'offsite', null, { summary: `إرسال نسخة خارجية ${out.name}: ${out.ok ? 'نجحت' : 'فشلت'}` });
    return out;
  });
  r.get('/api/backups/:name', perm('backup.manage'), (ctx) => {
    const f = backupPath(ctx.params.name);
    if (!f) throw notFound();
    audit(ctx, 'download', 'backup', ctx.params.name, { summary: `تنزيل نسخة احتياطية ${ctx.params.name}` });
    ctx.res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${ctx.params.name}"` });
    fs.createReadStream(f).pipe(ctx.res);
  });

  // ---- API keys for external AI / integrations ----
  r.get('/api/apikeys', perm('apikeys.manage'), () => all('SELECT id, name, prefix, scopes, created_at, last_used_at, revoked FROM api_keys ORDER BY id DESC').map((k) => ({ ...k, scopes: parseJSON(k.scopes, []) })));
  r.post('/api/apikeys', perm('apikeys.manage'), (ctx) => {
    required(ctx.body, ['name']);
    const key = 'rk_' + randomToken(30);
    const scopes = ctx.body.write ? ['read', 'write'] : ['read'];
    const branches = Array.isArray(ctx.body.branches) ? ctx.body.branches.map(Number).filter((b) => userBranches(ctx.user).length === 0 || userBranches(ctx.user).includes(b)) : [];
    const id = insert('api_keys', { name: str(ctx.body.name, 80), key_hash: sha256(key), prefix: key.slice(0, 10), scopes: JSON.stringify(scopes), branches: JSON.stringify(branches), created_by: ctx.user.id });
    audit(ctx, 'create', 'api_key', id, { summary: `إنشاء مفتاح API: ${ctx.body.name} (${scopes.join('+')})` });
    return { id, key };
  });
  r.post('/api/apikeys/:id/revoke', perm('apikeys.manage'), (ctx) => {
    run('UPDATE api_keys SET revoked = 1 WHERE id = ?', [ctx.params.id]);
    audit(ctx, 'revoke', 'api_key', ctx.params.id, { summary: 'إلغاء مفتاح API' });
    return { ok: true };
  });
};
