// Authentication, sessions, roles & permissions, audit
import crypto from 'node:crypto';
import { one, run, all, nowLocal, parseJSON, getSetting } from './db.js';
import { HttpError, forbidden } from './http.js';

// ---------- passwords ----------
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(pw), salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
export function verifyPassword(pw, stored) {
  try {
    const [, saltHex, hashHex] = stored.split('$');
    const hash = crypto.scryptSync(String(pw), Buffer.from(saltHex, 'hex'), 64, { N: 16384, r: 8, p: 1 });
    return crypto.timingSafeEqual(hash, Buffer.from(hashHex, 'hex'));
  } catch { return false; }
}
export const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

// ---------- roles ----------
export const PERMISSIONS = {
  'dashboard.view': 'عرض لوحة القيادة',
  'visits.manage': 'استقبال السيارات وأوامر العمل',
  'appointments.view': 'عرض المواعيد والحجوزات (للجميع)',
  'invoices.create': 'إنشاء الفواتير وإضافة الخدمات',
  'invoices.issue': 'إصدار الفاتورة وقبض المبلغ',
  'invoices.discount': 'منح خصومات',
  'invoices.void': 'إلغاء فاتورة صادرة',
  'invoices.amend': 'إضافة بنود على فاتورة صادرة (نسيان صنف أو خدمة)',
  'invoices.view_all': 'عرض كل الفواتير',
  'customers.manage': 'إدارة العملاء والسيارات',
  'retention.view': 'لوحة عودة الزبائن وتحليل إنفاق العملاء',
  'marketing.approve': 'اعتماد رسائل العملاء والمحتوى قبل الإرسال أو النشر',
  'content.manage': 'استوديو المحتوى (التخطيط والإنتاج)',
  'content.upload': 'رفع صور وفيديوهات خام للاستوديو',
  'costs.view': 'رؤية التكاليف والأرباح',
  'inventory.view': 'عرض المخزون',
  'inventory.manage': 'إدارة المخزون والأصناف والتسويات',
  'purchases.manage': 'إنشاء طلبات الشراء والاستلام',
  'purchases.approve': 'اعتماد طلبات الشراء',
  'finance.view': 'عرض المحاسبة والتقارير المالية',
  'finance.manage': 'المصاريف والدفعات وإغلاق الصندوق',
  'hr.view': 'عرض الموظفين والحضور',
  'hr.manage': 'إدارة الموظفين والحضور',
  'payroll.manage': 'إدارة الرواتب',
  'cameras.view': 'عرض الكاميرات والمطابقة',
  'cameras.review': 'مراجعة فروقات الكاميرات',
  'cameras.manage': 'إدارة أجهزة الكاميرات',
  'ai.use': 'استخدام المكتب الذكي',
  'ai.decide': 'اعتماد قرارات الذكاء الاصطناعي',
  'reports.view': 'عرض التقارير',
  'export.data': 'تصدير البيانات',
  'audit.view': 'عرض سجل التدقيق',
  'einvoice.manage': 'الفوترة الإلكترونية (جوفوترة)',
  'settings.manage': 'إعدادات النظام',
  'users.manage': 'إدارة المستخدمين والصلاحيات',
  'apikeys.manage': 'مفاتيح API للذكاء الاصطناعي',
  'backup.manage': 'النسخ الاحتياطي',
  'branches.manage': 'إدارة الفروع ومقارنتها',
  'accounting.manage': 'القيود المحاسبية والربط مع أنظمة المحاسبة',
  'products.import': 'استيراد المنتجات وتعديل الأسعار بالجملة',
};

const ALL = Object.keys(PERMISSIONS);
export const ROLES = {
  owner: { name: 'صاحب المشروع', perms: ALL },
  // approving what customers receive / what gets published stays with the owner (can be granted to a person explicitly)
  manager: { name: 'المدير العام', perms: ALL.filter((p) => !['backup.manage', 'apikeys.manage', 'branches.manage', 'marketing.approve'].includes(p)) },
  accountant: {
    name: 'المحاسب',
    perms: ['dashboard.view', 'invoices.view_all', 'invoices.create', 'invoices.issue', 'customers.manage', 'costs.view', 'inventory.view',
      'purchases.manage', 'finance.view', 'finance.manage', 'hr.view', 'payroll.manage', 'cameras.view', 'cameras.review', 'invoices.amend',
      'ai.use', 'reports.view', 'export.data', 'audit.view', 'einvoice.manage', 'accounting.manage', 'products.import'],
  },
  dept_manager: {
    name: 'مدير قسم',
    // only his own department(s): its performance, today's work, cars inside, its stock and its team — no company dashboard, customers, invoices, cameras or AI office
    perms: ['dept.view', 'invoices.create', 'invoices.issue', 'invoices.amend', 'costs.view', 'inventory.view', 'inventory.manage', 'purchases.manage', 'hr.view', 'hr.manage', 'products.import'],
  },
  // a branch manager runs a whole branch (the branch restriction comes from users.branches)
  branch_manager: {
    name: 'مدير فرع',
    perms: ['dashboard.view', 'visits.manage', 'invoices.create', 'invoices.issue', 'invoices.discount', 'invoices.view_all', 'customers.manage',
      'costs.view', 'inventory.view', 'inventory.manage', 'purchases.manage', 'hr.view', 'hr.manage', 'cameras.view', 'ai.use', 'reports.view', 'products.import',
      'invoices.amend', 'cameras.review', 'export.data', 'finance.view', 'retention.view', 'content.manage'],
  },
  cashier: {
    name: 'كاشير / استقبال',
    perms: ['visits.manage', 'invoices.create', 'invoices.issue', 'invoices.view_all', 'invoices.amend', 'customers.manage', 'inventory.view', 'cameras.view'],
  },
  worker: { name: 'عامل / فني', perms: ['visits.manage', 'invoices.create', 'inventory.view', 'customers.manage'] },
};

// every role sees the bookings (online + staff); creating / changing them stays with visits.manage
// every role can film and upload raw footage to the content studio
for (const r of Object.values(ROLES)) for (const p of ['appointments.view', 'content.upload']) if (!r.perms.includes(p)) r.perms.push(p);

/** a 'dept_manager' with no department set is really a branch manager (older accounts) */
const effectiveRole = (user) => (user.role === 'dept_manager' && !userDepts(user).length ? 'branch_manager' : user.role);
// owner-level powers are never granted one by one
export const NOT_GRANTABLE = ['users.manage', 'settings.manage', 'backup.manage', 'apikeys.manage', 'branches.manage'];
/** role permissions + the extra ones the owner/manager granted to this user */
export function userPerms(user) {
  const set = new Set(ROLES[effectiveRole(user)]?.perms || []);
  for (const p of parseJSON(user.extra_perms, [])) if (PERMISSIONS[p] && !NOT_GRANTABLE.includes(p)) set.add(p);
  return set;
}
export function can(user, perm) {
  return !!user && userPerms(user).has(perm);
}
/** departments a user may act on ([] = all) */
export function userDepts(user) {
  const d = parseJSON(user.depts, []);
  return Array.isArray(d) ? d : [];
}
/** true for users tied to specific departments (department managers / workers): every list is cut to those departments */
export const deptLimited = (user) => userDepts(user).length > 0;
export function canDept(user, dept) {
  const d = userDepts(user);
  return d.length === 0 || d.includes(dept);
}

// ---------- branches (each branch is fully isolated; users see only their allowed branches) ----------
export function userBranches(user) {
  const b = parseJSON(user?.apiKey ? user.apiKey.branches : user?.branches, []);
  return Array.isArray(b) ? b.map(Number) : [];
}
export function canBranch(user, id) {
  const b = userBranches(user);
  return b.length === 0 || b.includes(Number(id));
}
export function allowedBranches(user) {
  return all('SELECT * FROM branches WHERE active = 1 ORDER BY sort, id').filter((b) => canBranch(user, b.id));
}
/** pick the working branch: X-Branch header / ?branch= / first allowed */
export function resolveBranch(ctx) {
  if (!ctx.user) return null;
  const list = allowedBranches(ctx.user);
  const want = Number(ctx.req.headers['x-branch'] || ctx.query.branch || 0);
  const b = list.find((x) => x.id === want) || list[0];
  if (!b) return null;
  ctx.branchRow = b;
  return b.id;
}
/** load a row by id and make sure it belongs to a branch the caller may access */
export function ownRow(table, id, ctx, msg = 'غير موجود') {
  const row = one(`SELECT * FROM ${table} WHERE id = ?`, [id]);
  if (!row || !canBranch(ctx.user, row.branch_id)) throw new HttpError(404, msg);
  return row;
}

// ---------- sessions ----------
const SESSION_DAYS = 30;
export function createSession(userId, req) {
  const token = randomToken();
  const exp = new Date(Date.now() + SESSION_DAYS * 864e5);
  run('INSERT INTO sessions(token_hash,user_id,expires_at,ip,ua) VALUES(?,?,?,?,?)', [
    sha256(token), userId, nowLocal(exp), clientIp(req), String(req.headers['user-agent'] || '').slice(0, 200),
  ]);
  run("DELETE FROM sessions WHERE expires_at < datetime('now','localtime')");
  return { token, expires: exp };
}
export function destroySession(token) {
  run('DELETE FROM sessions WHERE token_hash = ?', [sha256(token)]);
}
export function sessionUser(token) {
  if (!token) return null;
  const row = one(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > datetime('now','localtime') AND u.active = 1`,
    [sha256(token)]
  );
  return row || null;
}
export function apiKeyUser(key) {
  if (!key || !key.startsWith('rk_')) return null;
  const k = one('SELECT * FROM api_keys WHERE key_hash = ? AND revoked = 0', [sha256(key)]);
  if (!k) return null;
  run("UPDATE api_keys SET last_used_at = datetime('now','localtime') WHERE id = ?", [k.id]);
  return { id: 0, username: 'api:' + k.prefix, name: 'API: ' + k.name, role: 'accountant', depts: '[]', branches: k.branches || '[]', apiKey: k, scopes: parseJSON(k.scopes, ['read']) };
}

/** behind a reverse proxy (Caddy / nginx / Cloudflare) set TRUST_PROXY=1; otherwise these headers could be forged to dodge login limits */
export function clientIp(req) {
  if (process.env.TRUST_PROXY === '1') return String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  return String(req.socket.remoteAddress || '');
}

export function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}

// ---------- login rate limiting ----------
const attempts = new Map();
export function checkLoginRate(key) {
  const now = Date.now();
  const a = attempts.get(key) || { n: 0, until: 0, first: now };
  if (a.until > now) throw new HttpError(429, `محاولات كثيرة. حاول بعد ${Math.ceil((a.until - now) / 60000)} دقيقة`);
  return a;
}
export function loginFailed(key) {
  const now = Date.now();
  const a = attempts.get(key) || { n: 0, until: 0, first: now };
  if (now - a.first > 15 * 60000) { a.n = 0; a.first = now; }
  a.n++;
  if (a.n >= 6) { a.until = now + 15 * 60000; a.n = 0; a.first = now; }
  attempts.set(key, a);
}
export const loginOk = (key) => attempts.delete(key);

// ---------- guards (used in route handler chains) ----------
export const requireAuth = (ctx) => {
  if (!ctx.user) throw new HttpError(401, 'يرجى تسجيل الدخول');
};
export const perm = (...perms) => (ctx) => {
  requireAuth(ctx);
  if (!perms.some((p) => can(ctx.user, p))) throw forbidden();
};

// ---------- audit ----------
export function audit(ctx, action, entity, entityId, { summary, before, after, reason } = {}) {
  const u = ctx?.user;
  run(
    'INSERT INTO audit_log(branch_id,user_id,user_name,action,entity,entity_id,summary,before,after,reason,ip) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    [ctx?.branch ?? null, u?.id ?? null, u?.name ?? 'النظام', action, entity, entityId == null ? null : String(entityId), summary ?? null,
      before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, reason ?? null, ctx?.ip ?? null]
  );
}

/** the owner can require two-step verification for some roles; such a user must set it up before using the system */
export function mustSetup2fa(u) {
  if (!u || u.apiKey || u.totp_enabled) return false;
  return (getSetting('security')?.require_2fa_roles || []).includes(u.role);
}

export function publicUser(u) {
  if (!u) return null;
  return {
    totp_enabled: !!u.totp_enabled, must_setup_2fa: mustSetup2fa(u), phone: u.phone || null,
    id: u.id, username: u.username, name: u.name, role: u.role, roleName: ROLES[effectiveRole(u)]?.name || u.role,
    depts: userDepts(u), branches: userBranches(u), employee_id: u.employee_id, perms: [...userPerms(u)], must_change_password: !!u.must_change_password,
  };
}

export function listUsers() {
  return all('SELECT id, username, name, phone, role, depts, branches, extra_perms, employee_id, active, totp_enabled, last_login_at, created_at FROM users ORDER BY id').map((u) => ({
    ...u, depts: parseJSON(u.depts, []), branches: parseJSON(u.branches, []), extra_perms: parseJSON(u.extra_perms, []), roleName: ROLES[effectiveRole(u)]?.name,
  }));
}
