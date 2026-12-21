import crypto from 'node:crypto';
import { peerUrls } from '../lib/linked.js';
// Login / logout / me / change password / users management
import { one, run, all, insert, update, getSetting, nowLocal, parseJSON } from '../core/db.js';
import { newSecret, verifyTotp, otpauthUri, recoveryCodes } from '../lib/totp.js';
import { queueMessage, intlPhone } from '../lib/messaging.js';
import { issueCode, redeemCode, tryPeer } from '../lib/sso.js';
import { bad, notFound, required, str } from '../core/http.js';
import {
  verifyPassword, hashPassword, createSession, destroySession, publicUser, parseCookies, checkLoginRate,
  loginFailed, loginOk, requireAuth, perm, audit, ROLES, PERMISSIONS, listUsers, sha256, randomToken, NOT_GRANTABLE, can,
} from '../core/auth.js';
import { HttpError } from '../core/http.js';

// password OK + 2FA on → a short-lived ticket; the session is only created after the 6-digit code
const otpTickets = new Map();
function secondFactor(u, code) {
  const fresh = one('SELECT totp_secret, totp_last_step, recovery_codes FROM users WHERE id = ?', [u.id]);
  const st = verifyTotp(fresh.totp_secret, code, fresh.totp_last_step || 0);
  if (st) { run('UPDATE users SET totp_last_step = ? WHERE id = ?', [st, u.id]); return 'totp'; }
  const rc = String(code || '').toUpperCase().replace(/[^A-F0-9]/g, '');
  if (rc.length === 10) {
    const list = parseJSON(fresh.recovery_codes, []);
    const h = sha256(rc);
    if (list.includes(h)) { run('UPDATE users SET recovery_codes = ? WHERE id = ?', [JSON.stringify(list.filter((x) => x !== h)), u.id]); return 'recovery'; }
  }
  return null;
}
function startSession(ctx, u, how) {
  const { token } = createSession(u.id, ctx.req);
  run("UPDATE users SET last_login_at = datetime('now','localtime') WHERE id = ?", [u.id]);
  ctx.user = u;
  audit(ctx, 'login', 'user', u.id, { summary: how === 'recovery' ? 'تسجيل دخول برمز استرداد (التحقق بخطوتين)' : how === 'totp' ? 'تسجيل دخول (مع التحقق بخطوتين)' : 'تسجيل دخول' });
  ctx.res.setHeader('Set-Cookie', COOKIE(token, 30 * 86400));
  return { user: publicUser(u), token };
}

const COOKIE = (token, maxAge) =>
  `rs_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${process.env.COOKIE_SECURE === '1' ? '; Secure' : ''}`;

export default (r) => {
  r.post('/api/auth/sso-code', (ctx) => {
    const { username, password } = ctx.body;
    const key = 'sso|' + ctx.ip + '|' + String(username).toLowerCase();
    checkLoginRate(key);
    const u = one('SELECT * FROM users WHERE lower(username) = lower(?) AND active = 1', [username]);
    if (!u || !verifyPassword(password, u.password_hash)) { loginFailed(key); throw Object.assign(new Error('no'), { status: 401 }); }
    if (u.totp_enabled && !secondFactor(u, ctx.body.otp)) { loginFailed(key); throw Object.assign(new Error('الحساب محمي بالتحقق بخطوتين — ادخل من نظام الراشد'), { status: 401 }); }
    loginOk(key);
    return { code: issueCode(u.id), system: 'alrashed' };
  });
  r.get('/api/auth/sso', (ctx) => {
    const uid = redeemCode(String(ctx.query.code || ''));
    if (!uid) { ctx.res.writeHead(302, { Location: '/#/login' }); return ctx.res.end(); }
    const { token } = createSession(uid, ctx.req);
    ctx.user = one('SELECT * FROM users WHERE id = ?', [uid]);
    audit(ctx, 'login', 'user', uid, { summary: 'دخول عبر شاشة الدخول الموحدة' });
    ctx.res.writeHead(302, { 'Set-Cookie': COOKIE(token, 30 * 86400), Location: '/#/' });
    ctx.res.end();
  });

  r.post('/api/auth/login', async (ctx) => {
    const { username, password } = ctx.body;
    required(ctx.body, ['username', 'password']);
    const key = ctx.ip + '|' + String(username).toLowerCase();
    checkLoginRate(key);
    const u = one('SELECT * FROM users WHERE lower(username) = lower(?) AND active = 1', [username]);
    if (!u || !verifyPassword(password, u.password_hash)) {
      // unified login: the account may belong to a linked system (the café) → send the browser there
      // ask every linked system at once; the first one that recognises the account wins
      const peer = await Promise.any(peerUrls().map((u) => tryPeer(u, username, password).then((x) => x || Promise.reject()))).catch(() => null);
      if (peer) return peer;
      loginFailed(key);
      audit({ ip: ctx.ip }, 'login_failed', 'user', u?.id, { summary: `محاولة دخول فاشلة: ${username}` });
      throw bad('اسم المستخدم أو كلمة المرور غير صحيحة');
    }
    loginOk(key);
    if (u.totp_enabled) {
      const ticket = randomToken(24);
      otpTickets.set(sha256(ticket), { uid: u.id, exp: Date.now() + 5 * 60000, tries: 0 });
      for (const [k, t] of otpTickets) if (t.exp < Date.now()) otpTickets.delete(k);
      return { need_otp: true, ticket };
    }
    return startSession(ctx, u);
  });

  r.post('/api/auth/login/otp', (ctx) => {
    const t = otpTickets.get(sha256(String(ctx.body.ticket || '')));
    if (!t || t.exp < Date.now()) throw bad('انتهت مهلة الدخول، أعد إدخال كلمة المرور');
    const u = one('SELECT * FROM users WHERE id = ? AND active = 1', [t.uid]);
    const how = u && secondFactor(u, ctx.body.code);
    if (!how) {
      if (++t.tries >= 5) otpTickets.delete(sha256(String(ctx.body.ticket)));
      audit({ ip: ctx.ip }, 'login_failed', 'user', t.uid, { summary: 'رمز تحقق بخطوتين غير صحيح' });
      throw bad('الرمز غير صحيح');
    }
    otpTickets.delete(sha256(String(ctx.body.ticket)));
    return startSession(ctx, u, how);
  });

  // ---- two-step verification for my account ----
  r.post('/api/auth/2fa/setup', requireAuth, (ctx) => {
    if (ctx.user.apiKey) throw bad('غير متاح');
    if (ctx.user.totp_enabled) throw bad('التحقق بخطوتين مفعّل مسبقاً');
    const secret = newSecret();
    run('UPDATE users SET totp_secret = ?, totp_last_step = 0 WHERE id = ?', [secret, ctx.user.id]);
    return { secret, uri: otpauthUri(secret, ctx.user.username, getSetting('business')?.logo_text ? `Al-Rashed (${getSetting('business').logo_text})` : 'Al-Rashed OS') };
  });
  r.post('/api/auth/2fa/enable', requireAuth, (ctx) => {
    const u = one('SELECT * FROM users WHERE id = ?', [ctx.user.id]);
    if (u.totp_enabled) throw bad('مفعّل مسبقاً');
    const st = verifyTotp(u.totp_secret, ctx.body.code, 0);
    if (!st) throw bad('الرمز غير صحيح — تأكد أن وقت الموبايل مضبوط تلقائياً');
    const codes = recoveryCodes();
    run('UPDATE users SET totp_enabled = 1, totp_last_step = ?, recovery_codes = ? WHERE id = ?', [st, JSON.stringify(codes.map((c) => sha256(c.replace('-', '')))), u.id]);
    run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', [u.id, sha256(parseCookies(ctx.req).rs_session || String(ctx.req.headers.authorization || '').slice(7))]);
    audit(ctx, 'update', 'user', u.id, { summary: 'تفعيل التحقق بخطوتين' });
    return { recovery_codes: codes }; // shown once
  });
  r.post('/api/auth/2fa/disable', requireAuth, (ctx) => {
    const u = one('SELECT * FROM users WHERE id = ?', [ctx.user.id]);
    if (!u.totp_enabled) throw bad('غير مفعّل');
    if (!verifyPassword(ctx.body.password, u.password_hash) || !secondFactor(u, ctx.body.code)) throw bad('كلمة المرور أو الرمز غير صحيح');
    if ((getSetting('security')?.require_2fa_roles || []).includes(u.role)) throw bad('التحقق بخطوتين إلزامي لدورك — لا يمكن إيقافه');
    run('UPDATE users SET totp_enabled = 0, totp_secret = NULL, recovery_codes = NULL WHERE id = ?', [u.id]);
    audit(ctx, 'update', 'user', u.id, { summary: 'إيقاف التحقق بخطوتين' });
    return { ok: true };
  });

  // ---- forgotten password ----
  // a 6-digit code to the phone on the account — only when messages are delivered automatically (a code must never wait in a staff outbox)
  r.post('/api/auth/forgot', (ctx) => {
    const username = String(ctx.body.username || '').trim();
    const key = 'forgot|' + ctx.ip + '|' + username.toLowerCase();
    checkLoginRate(key); loginFailed(key); // at most a few requests per 15 minutes
    const generic = { ok: true, message: 'إذا كان الحساب مرتبطاً برقم موبايل ستصلك رسالة فيها رمز خلال دقيقة. إن لم تصل، اطلب من المالك رابط إعادة تعيين.' };
    const cfg = getSetting('messaging') || {};
    const auto = (cfg.provider === 'whatsapp_cloud' && cfg.wa_phone_id && cfg.wa_token && (cfg.wa_templates?.reset_code || cfg.wa_allow_text)) || (cfg.provider === 'sms_http' && cfg.sms_url);
    const u = one('SELECT * FROM users WHERE lower(username) = lower(?) AND active = 1', [username]);
    if (!u || !u.phone || !intlPhone(u.phone) || !auto) return generic;
    const code = String(crypto.randomInt(100000, 1000000));
    run(`UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL`, [nowLocal(), u.id]);
    insert('password_resets', { user_id: u.id, kind: 'code', secret_hash: sha256(u.id + ':' + code), expires_at: nowLocal(new Date(Date.now() + 15 * 60000)) });
    queueMessage({ phone: u.phone, kind: 'reset_code', body: `رمز استعادة كلمة المرور لنظام الراشد: ${code} (صالح 15 دقيقة). إذا لم تطلبه تجاهل هذه الرسالة.`, ref_type: 'user', ref_id: u.id, force: true });
    audit({ ip: ctx.ip }, 'reset_request', 'user', u.id, { summary: `طلب استعادة كلمة المرور: ${u.username}` });
    return generic;
  });
  r.post('/api/auth/reset', (ctx) => {
    const { token, username, code, next } = ctx.body;
    if (!next || String(next).length < 8) throw bad('كلمة المرور الجديدة 8 أحرف على الأقل');
    let row, u;
    if (token) {
      row = one(`SELECT * FROM password_resets WHERE kind = 'link' AND secret_hash = ? AND used_at IS NULL AND expires_at > ?`, [sha256(String(token)), nowLocal()]);
      u = row && one('SELECT * FROM users WHERE id = ? AND active = 1', [row.user_id]);
      if (!u) throw bad('الرابط غير صالح أو منتهي');
    } else {
      const key = 'reset|' + ctx.ip + '|' + String(username).toLowerCase();
      checkLoginRate(key);
      u = one('SELECT * FROM users WHERE lower(username) = lower(?) AND active = 1', [username]);
      row = u && one(`SELECT * FROM password_resets WHERE kind = 'code' AND user_id = ? AND used_at IS NULL AND expires_at > ? ORDER BY id DESC`, [u.id, nowLocal()]);
      if (!row || row.tries >= 5 || row.secret_hash !== sha256(u.id + ':' + String(code || '').trim())) {
        if (row) run('UPDATE password_resets SET tries = tries + 1 WHERE id = ?', [row.id]);
        loginFailed(key);
        throw bad('الرمز غير صحيح أو منتهي');
      }
    }
    run('UPDATE password_resets SET used_at = ? WHERE id = ?', [nowLocal(), row.id]);
    run('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?', [hashPassword(next), u.id]);
    run('DELETE FROM sessions WHERE user_id = ?', [u.id]); // every device is logged out
    audit({ ip: ctx.ip, user: u }, 'update', 'user', u.id, { summary: `إعادة تعيين كلمة المرور ${token ? 'برابط من المالك' : 'برمز على الموبايل'}` });
    return { ok: true, totp: !!u.totp_enabled };
  });

  r.post('/api/auth/logout', (ctx) => {
    const token = parseCookies(ctx.req).rs_session;
    if (token) destroySession(token);
    ctx.res.setHeader('Set-Cookie', COOKIE('', 0));
    return { ok: true };
  });

  r.get('/api/auth/me', (ctx) => ({ user: publicUser(ctx.user) }));

  r.post('/api/auth/password', requireAuth, (ctx) => {
    const { current, next } = ctx.body;
    if (!next || String(next).length < 8) throw bad('كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل');
    const u = one('SELECT * FROM users WHERE id = ?', [ctx.user.id]);
    if (!verifyPassword(current, u.password_hash)) throw bad('كلمة المرور الحالية غير صحيحة');
    run('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?', [hashPassword(next), u.id]);
    audit(ctx, 'update', 'user', u.id, { summary: 'تغيير كلمة المرور' });
    return { ok: true };
  });

  // ---- users & roles ----
  r.get('/api/roles', requireAuth, () => ({
    roles: Object.entries(ROLES).map(([code, v]) => ({ code, name: v.name, perms: v.perms })),
    permissions: PERMISSIONS,
    notGrantable: NOT_GRANTABLE,
  }));
  // extra permissions: only ones the granting user has themself, never owner-level powers
  const cleanExtras = (ctx, list, role) => (Array.isArray(list) ? [...new Set(list)].filter((p) => PERMISSIONS[p] && !NOT_GRANTABLE.includes(p) && can(ctx.user, p) && !(ROLES[role]?.perms || []).includes(p)) : undefined);

  r.get('/api/users', perm('users.manage'), () => listUsers());

  r.post('/api/users', perm('users.manage'), (ctx) => {
    const b = ctx.body;
    required(b, ['username', 'name', 'password', 'role']);
    if (!ROLES[b.role]) throw bad('دور غير معروف');
    if (b.role === 'owner' && ctx.user.role !== 'owner') throw bad('فقط المالك يمكنه إنشاء حساب مالك');
    if (String(b.password).length < 8) throw bad('كلمة المرور 8 أحرف على الأقل');
    if (one('SELECT id FROM users WHERE lower(username)=lower(?)', [b.username])) throw bad('اسم المستخدم مستخدم مسبقاً');
    const id = insert('users', {
      username: str(b.username, 50), name: str(b.name, 100), phone: str(b.phone, 20), password_hash: hashPassword(b.password), role: b.role,
      depts: JSON.stringify(Array.isArray(b.depts) ? b.depts : []), branches: JSON.stringify(Array.isArray(b.branches) ? b.branches.map(Number) : []), employee_id: b.employee_id || null, must_change_password: 1,
      extra_perms: JSON.stringify(cleanExtras(ctx, b.extra_perms, b.role) || []),
    });
    audit(ctx, 'create', 'user', id, { summary: `إنشاء مستخدم ${b.username} (${ROLES[b.role].name})` });
    return { id };
  });

  r.put('/api/users/:id', perm('users.manage'), (ctx) => {
    const id = Number(ctx.params.id);
    const before = one('SELECT id, username, name, phone, role, depts, branches, extra_perms, active, employee_id FROM users WHERE id = ?', [id]);
    if (!before) throw notFound();
    const b = ctx.body;
    if (b.role && !ROLES[b.role]) throw bad('دور غير معروف');
    if ((b.role === 'owner' || before.role === 'owner') && ctx.user.role !== 'owner') throw bad('فقط المالك يعدّل حساب مالك');
    if (id === ctx.user.id && b.active === false) throw bad('لا يمكنك تعطيل حسابك');
    const patch = {
      name: b.name, phone: b.phone === undefined ? undefined : str(b.phone, 20), role: b.role, active: b.active === undefined ? undefined : b.active ? 1 : 0,
      depts: b.depts ? JSON.stringify(b.depts) : undefined, branches: Array.isArray(b.branches) ? JSON.stringify(b.branches.map(Number)) : undefined, employee_id: b.employee_id,
      extra_perms: Array.isArray(b.extra_perms) ? JSON.stringify(cleanExtras(ctx, b.extra_perms, b.role || before.role)) : undefined,
    };
    if (patch.extra_perms !== undefined && id === ctx.user.id && ctx.user.role !== 'owner') throw bad('لا يمكنك تعديل صلاحياتك بنفسك');
    if (b.password) {
      if (String(b.password).length < 8) throw bad('كلمة المرور 8 أحرف على الأقل');
      patch.password_hash = hashPassword(b.password);
      patch.must_change_password = 1;
    }
    update('users', id, patch);
    if (patch.active === 0 || b.password) run('DELETE FROM sessions WHERE user_id = ?', [id]);
    const after = one('SELECT id, username, name, role, depts, branches, extra_perms, active, employee_id FROM users WHERE id = ?', [id]);
    audit(ctx, 'update', 'user', id, { summary: `تعديل مستخدم ${before.username}${b.password ? ' (إعادة تعيين كلمة المرور)' : ''}`, before, after });
    return { ok: true };
  });

  r.post('/api/users/:id/reset-link', perm('users.manage'), (ctx) => {
    const u = one('SELECT * FROM users WHERE id = ?', [Number(ctx.params.id)]);
    if (!u) throw notFound();
    if (u.role === 'owner' && ctx.user.role !== 'owner') throw bad('فقط المالك يعدّل حساب مالك');
    const token = randomToken(24);
    run(`UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL`, [nowLocal(), u.id]);
    insert('password_resets', { user_id: u.id, kind: 'link', secret_hash: sha256(token), expires_at: nowLocal(new Date(Date.now() + 24 * 36e5)), created_by: ctx.user.id });
    audit(ctx, 'update', 'user', u.id, { summary: `إنشاء رابط إعادة تعيين كلمة المرور لـ ${u.username} (صالح 24 ساعة)` });
    return { path: `/#/reset?t=${token}`, phone: intlPhone(u.phone), expires_hours: 24 };
  });
  r.post('/api/users/:id/reset-2fa', perm('users.manage'), (ctx) => {
    if (ctx.user.role !== 'owner') throw bad('فقط المالك يلغي التحقق بخطوتين لمستخدم آخر');
    const u = one('SELECT * FROM users WHERE id = ?', [Number(ctx.params.id)]);
    if (!u) throw notFound();
    run('UPDATE users SET totp_enabled = 0, totp_secret = NULL, recovery_codes = NULL WHERE id = ?', [u.id]);
    run('DELETE FROM sessions WHERE user_id = ?', [u.id]);
    audit(ctx, 'update', 'user', u.id, { summary: `إلغاء التحقق بخطوتين للمستخدم ${u.username} (فقد موبايله)`, reason: str(ctx.body.reason, 300) });
    return { ok: true };
  });

  r.get('/api/sessions', perm('users.manage'), () =>
    all(`SELECT s.user_id, u.name, s.created_at, s.expires_at, s.ip, s.ua FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.expires_at > datetime('now','localtime') ORDER BY s.created_at DESC LIMIT 100`));
};
