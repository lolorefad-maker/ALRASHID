import { peerUrls } from '../lib/linked.js';
// Login / logout / me / change password / users management
import { one, run, all, insert, update, getSetting } from '../core/db.js';
import { issueCode, redeemCode, tryPeer } from '../lib/sso.js';
import { bad, notFound, required, str } from '../core/http.js';
import {
  verifyPassword, hashPassword, createSession, destroySession, publicUser, parseCookies, checkLoginRate,
  loginFailed, loginOk, requireAuth, perm, audit, ROLES, PERMISSIONS, listUsers,
} from '../core/auth.js';

const COOKIE = (token, maxAge) =>
  `rs_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${process.env.COOKIE_SECURE === '1' ? '; Secure' : ''}`;

export default (r) => {
  r.post('/api/auth/sso-code', (ctx) => {
    const { username, password } = ctx.body;
    const key = 'sso|' + ctx.ip + '|' + String(username).toLowerCase();
    checkLoginRate(key);
    const u = one('SELECT * FROM users WHERE lower(username) = lower(?) AND active = 1', [username]);
    if (!u || !verifyPassword(password, u.password_hash)) { loginFailed(key); throw Object.assign(new Error('no'), { status: 401 }); }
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
    const { token } = createSession(u.id, ctx.req);
    run("UPDATE users SET last_login_at = datetime('now','localtime') WHERE id = ?", [u.id]);
    ctx.user = u;
    audit(ctx, 'login', 'user', u.id, { summary: 'تسجيل دخول' });
    ctx.res.setHeader('Set-Cookie', COOKIE(token, 30 * 86400));
    return { user: publicUser(u), token };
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
  }));

  r.get('/api/users', perm('users.manage'), () => listUsers());

  r.post('/api/users', perm('users.manage'), (ctx) => {
    const b = ctx.body;
    required(b, ['username', 'name', 'password', 'role']);
    if (!ROLES[b.role]) throw bad('دور غير معروف');
    if (b.role === 'owner' && ctx.user.role !== 'owner') throw bad('فقط المالك يمكنه إنشاء حساب مالك');
    if (String(b.password).length < 8) throw bad('كلمة المرور 8 أحرف على الأقل');
    if (one('SELECT id FROM users WHERE lower(username)=lower(?)', [b.username])) throw bad('اسم المستخدم مستخدم مسبقاً');
    const id = insert('users', {
      username: str(b.username, 50), name: str(b.name, 100), password_hash: hashPassword(b.password), role: b.role,
      depts: JSON.stringify(Array.isArray(b.depts) ? b.depts : []), branches: JSON.stringify(Array.isArray(b.branches) ? b.branches.map(Number) : []), employee_id: b.employee_id || null, must_change_password: 1,
    });
    audit(ctx, 'create', 'user', id, { summary: `إنشاء مستخدم ${b.username} (${ROLES[b.role].name})` });
    return { id };
  });

  r.put('/api/users/:id', perm('users.manage'), (ctx) => {
    const id = Number(ctx.params.id);
    const before = one('SELECT id, username, name, role, depts, branches, active, employee_id FROM users WHERE id = ?', [id]);
    if (!before) throw notFound();
    const b = ctx.body;
    if (b.role && !ROLES[b.role]) throw bad('دور غير معروف');
    if ((b.role === 'owner' || before.role === 'owner') && ctx.user.role !== 'owner') throw bad('فقط المالك يعدّل حساب مالك');
    if (id === ctx.user.id && b.active === false) throw bad('لا يمكنك تعطيل حسابك');
    const patch = {
      name: b.name, role: b.role, active: b.active === undefined ? undefined : b.active ? 1 : 0,
      depts: b.depts ? JSON.stringify(b.depts) : undefined, branches: Array.isArray(b.branches) ? JSON.stringify(b.branches.map(Number)) : undefined, employee_id: b.employee_id,
    };
    if (b.password) {
      if (String(b.password).length < 8) throw bad('كلمة المرور 8 أحرف على الأقل');
      patch.password_hash = hashPassword(b.password);
      patch.must_change_password = 1;
    }
    update('users', id, patch);
    if (patch.active === 0 || b.password) run('DELETE FROM sessions WHERE user_id = ?', [id]);
    const after = one('SELECT id, username, name, role, depts, branches, active, employee_id FROM users WHERE id = ?', [id]);
    audit(ctx, 'update', 'user', id, { summary: `تعديل مستخدم ${before.username}${b.password ? ' (إعادة تعيين كلمة المرور)' : ''}`, before, after });
    return { ok: true };
  });

  r.get('/api/sessions', perm('users.manage'), () =>
    all(`SELECT s.user_id, u.name, s.created_at, s.expires_at, s.ip, s.ua FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.expires_at > datetime('now','localtime') ORDER BY s.created_at DESC LIMIT 100`));
};
