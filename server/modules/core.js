// Departments, settings, service catalog
import { all, one, insert, update, allSettings, setSetting, getSetting, round3 } from '../core/db.js';
import { bad, notFound, required, num, str, send } from '../core/http.js';
import { cleanImage, withImageUrl } from '../lib/util.js';
import { requireAuth, perm, audit, can, allowedBranches, ownRow, userBranches } from '../core/auth.js';
import { DEPTS } from '../lib/analytics.js';
import { envKeySet } from '../lib/llm.js';
import { branchEinvoice } from '../bootstrap.js';
import { DEFAULT_SETTINGS } from '../bootstrap.js';

const SECRET_PATHS = [['einvoice', 'secret_key'], ['einvoice', 'client_id'], ['ai', 'api_key'], ['backup', 's3_secret_key'], ['backup', 'encrypt_key'], ['messaging', 'wa_token'], ['messaging', 'sms_token']];
const mask = (s) => (s ? '••••' + String(s).slice(-4) : '');

export function safeSettings() {
  const s = allSettings();
  for (const [a, b] of SECRET_PATHS) if (s[a]) s[a] = { ...s[a], [b]: mask(s[a][b]), [`${b}_set`]: !!s[a][b] };
  if (s.ai) s.ai.env_key = envKeySet();
  return s;
}

export const SIZE_CLASSES = { small: 'صغيرة', sedan: 'صالون', suv: 'جيب / SUV', van: 'فان / باص', truck: 'بكب / شاحنة' };

export default (r) => {
  // for uptime monitors (UptimeRobot, Better Stack…): no data, just "alive and the database answers"
  r.get('/api/health', () => ({ ok: !!one('SELECT 1 x'), time: new Date().toISOString(), version: process.env.npm_package_version || null, demo: process.env.DEMO_MODE === '1' }));

  r.get('/api/meta', requireAuth, (ctx) => ({
    demo: process.env.DEMO_MODE === '1', features: { builder: process.env.DISABLE_BUILDER !== '1' },
    departments: ctx.branch ? DEPTS(ctx.branch).map((d) => ({ ...d, ...one('SELECT icon, sort FROM departments WHERE code = ?', [d.code]) })) : [],
    allDepartments: all('SELECT * FROM departments WHERE active = 1 ORDER BY sort'),
    branch: ctx.branchRow ? publicBranch(ctx.branchRow) : null,
    branches: allowedBranches(ctx.user).map(publicBranch),
    multiBranch: userBranches(ctx.user).length === 0 && allowedBranches(ctx.user).length > 1 || allowedBranches(ctx.user).length > 1,
    sizeClasses: SIZE_CLASSES,
    settings: safeSettings(),
    paymentMethods: { cash: 'نقداً', card: 'بطاقة', cliq: 'كليك CliQ', credit: 'ذمم (آجل)' },
  }));

  r.put('/api/settings/:key', perm('settings.manage'), (ctx) => {
    const key = ctx.params.key;
    if (!(key in DEFAULT_SETTINGS)) throw bad('إعداد غير معروف');
    const before = getSetting(key);
    let v = ctx.body.value;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      v = { ...before, ...v };
      // keep secrets unless a new (non-masked) value is provided
      for (const [a, b] of SECRET_PATHS) if (a === key && (v[b] == null || String(v[b]).startsWith('••••'))) v[b] = before?.[b] || '';
      for (const k of Object.keys(v)) if (k.endsWith('_set')) delete v[k];
      delete v.env_key;
    }
    if (key === 'einvoice' && ctx.user.role !== 'owner' && !can(ctx.user, 'einvoice.manage')) throw bad('غير مسموح');
    setSetting(key, v);
    audit(ctx, 'update', 'settings', key, { summary: `تعديل إعدادات: ${key}` });
    return safeSettings();
  });

  // ---- services catalog ----
  // product / service photos (same branch only)
  r.get('/api/img/:kind/:id', requireAuth, (ctx) => {
    const table = { item: 'items', service: 'services' }[ctx.params.kind];
    if (!table) throw notFound();
    const row = ownRow(table, Number(ctx.params.id), ctx);
    const m = /^data:(image\/[a-z+]+);base64,(.+)$/.exec(row.image || '');
    if (!m) throw notFound();
    const buf = Buffer.from(m[2], 'base64');
    return send(ctx.res, 200, buf, { 'Content-Type': m[1], 'Cache-Control': 'private, max-age=31536000, immutable' });
  });
  r.get('/api/services', requireAuth, (ctx) => {
    const where = ctx.query.all ? '' : 'AND s.active = 1';
    return all(`SELECT s.* FROM services s WHERE s.branch_id = ? ${where} ORDER BY s.dept, s.name, s.size_class`, [ctx.branch]).map((s) => withImageUrl(s, 'service'));
  });
  r.post('/api/services', perm('settings.manage', 'inventory.manage'), (ctx) => {
    const b = ctx.body;
    required(b, ['dept', 'name']);
    const id = insert('services', {
      branch_id: ctx.branch, dept: b.dept, name: str(b.name, 120), size_class: b.size_class || null, price: round3(num(b.price)),
      est_minutes: num(b.est_minutes), labor_cost: round3(num(b.labor_cost)), active: 1, image: cleanImage(b.image) ?? null,
    });
    audit(ctx, 'create', 'service', id, { summary: `خدمة جديدة: ${b.name}`, after: b });
    return { id };
  });
  r.put('/api/services/:id', perm('settings.manage', 'inventory.manage'), (ctx) => {
    const id = Number(ctx.params.id);
    const before = ownRow('services', id, ctx);
    const b = ctx.body;
    update('services', id, {
      name: b.name, dept: b.dept, size_class: b.size_class === '' ? null : b.size_class,
      price: b.price == null ? undefined : round3(num(b.price)), est_minutes: b.est_minutes == null ? undefined : num(b.est_minutes),
      labor_cost: b.labor_cost == null ? undefined : round3(num(b.labor_cost)), active: b.active === undefined ? undefined : b.active ? 1 : 0,
      image: cleanImage(b.image),
    });
    const after = withImageUrl(one('SELECT * FROM services WHERE id = ?', [id]), 'service');
    if (before.image) withImageUrl(before, 'service');
    audit(ctx, 'update', 'service', id, { summary: `تعديل خدمة: ${before.name}${before.price !== after.price ? ` (السعر ${before.price} ← ${after.price})` : ''}`, before, after });
    return after;
  });
};

export function publicBranch(b) {
  const e = branchEinvoice(b.id);
  return {
    id: b.id, code: b.code, name: b.name, short_name: b.short_name, phone: b.phone, address: b.address, city: b.city, city_code: b.city_code,
    tax_number: b.tax_number, commercial_reg: b.commercial_reg, invoice_prefix: b.invoice_prefix, next_seq: b.next_seq, color: b.color,
    depts: JSON.parse(b.depts || '[]'), active: b.active,
    einvoice: { ...e, client_id: e.client_id ? '••••' + String(e.client_id).slice(-4) : '', secret_key: e.secret_key ? '••••' + String(e.secret_key).slice(-4) : '', client_id_set: !!e.client_id, secret_key_set: !!e.secret_key },
  };
}
