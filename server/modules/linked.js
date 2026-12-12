// Linked systems hub: register / test / disable the group's other systems, and the group report across all of them.
import { all, one, run, insert, today } from '../core/db.js';
import { bad, notFound, str } from '../core/http.js';
import { perm, audit, sha256, randomToken, userBranches, canBranch } from '../core/auth.js';
import { KINDS, ensureLinkedAccount, checkHealth, systemDay, groupReport } from '../lib/linked.js';

const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
const visible = (ctx) => all('SELECT * FROM linked_systems ORDER BY active DESC, id').filter((s) => canBranch(ctx.user, s.branch_id));

/** register a new system: creates its API key (write, bound to one branch) and its own revenue account; the key is returned once */
export function createLinked(b, ctx) {
  const name = str(b.name, 80);
  if (!name) throw bad('اكتب اسم النظام');
  const kind = KINDS[b.kind] ? b.kind : 'other';
  const branch = Number(b.branch_id) || ctx.branch;
  if (!canBranch(ctx.user, branch)) throw bad('لا تملك صلاحية على هذا الفرع');
  const url = str(b.url, 200).replace(/\/+$/, '');
  if (url && !/^https?:\/\/[^\s]+$/i.test(url)) throw bad('الرابط يجب أن يبدأ بـ http:// أو https://');
  let code = slug(b.code) || `${kind}-${randomToken(3).toLowerCase().replace(/[^a-z0-9]/g, '')}`;
  if (one('SELECT id FROM linked_systems WHERE code = ?', [code])) code = `${code}-${Date.now().toString(36).slice(-4)}`;
  const key = 'rk_' + randomToken(30);
  const keyId = insert('api_keys', { name: `ربط: ${name}`, key_hash: sha256(key), prefix: key.slice(0, 10), scopes: JSON.stringify(['read', 'write']), branches: JSON.stringify([branch]), created_by: ctx.user.id });
  const account = ensureLinkedAccount(code, name);
  const id = insert('linked_systems', { code, name, kind, url, branch_id: branch, api_key_id: keyId, account_code: account, color: KINDS[kind].color });
  audit(ctx, 'create', 'linked_system', id, { summary: `ربط نظام جديد: ${name} (${KINDS[kind].label}) — حساب ${account}` });
  return { id, code, key, account, branch_id: branch, hub_url: `${ctx.req.headers['x-forwarded-proto'] || 'http'}://${ctx.req.headers.host}` };
}

export default (r) => {
  r.get('/api/linked', perm('reports.view'), async (ctx) => {
    const rows = visible(ctx);
    if (ctx.query.check === '1') await Promise.all(rows.filter((s) => s.active).map(checkHealth));
    return { kinds: KINDS, systems: visible(ctx).map((s) => systemDay(s, ctx.query.date || today())) };
  });

  r.get('/api/linked/group', perm('reports.view'), (ctx) => {
    const all_ = userBranches(ctx.user);
    return groupReport(ctx.query.date || today(), all_.length ? all_ : null);
  });

  r.post('/api/linked', perm('settings.manage'), (ctx) => createLinked(ctx.body || {}, ctx));

  r.put('/api/linked/:id', perm('settings.manage'), (ctx) => {
    const s = one('SELECT * FROM linked_systems WHERE id = ?', [ctx.params.id]);
    if (!s || !canBranch(ctx.user, s.branch_id)) throw notFound();
    const b = ctx.body || {};
    const name = b.name != null ? str(b.name, 80) : s.name;
    const url = b.url != null ? str(b.url, 200).replace(/\/+$/, '') : s.url;
    if (url && !/^https?:\/\/[^\s]+$/i.test(url)) throw bad('الرابط يجب أن يبدأ بـ http:// أو https://');
    const kind = KINDS[b.kind] ? b.kind : s.kind;
    run('UPDATE linked_systems SET name = ?, url = ?, kind = ?, color = ? WHERE id = ?', [name, url, kind, KINDS[kind].color, s.id]);
    if (name !== s.name) ensureLinkedAccount(s.code, name);
    audit(ctx, 'update', 'linked_system', s.id, { summary: `تعديل النظام المرتبط ${name}`, before: { name: s.name, url: s.url }, after: { name, url } });
    return { ok: true };
  });

  // switch off: the key stops working immediately; history stays in the books
  r.post('/api/linked/:id/active', perm('settings.manage'), (ctx) => {
    const s = one('SELECT * FROM linked_systems WHERE id = ?', [ctx.params.id]);
    if (!s || !canBranch(ctx.user, s.branch_id)) throw notFound();
    const on = !!ctx.body.active;
    run('UPDATE linked_systems SET active = ? WHERE id = ?', [on ? 1 : 0, s.id]);
    if (s.api_key_id) run('UPDATE api_keys SET revoked = ? WHERE id = ?', [on ? 0 : 1, s.api_key_id]);
    audit(ctx, on ? 'enable' : 'disable', 'linked_system', s.id, { summary: `${on ? 'تفعيل' : 'إيقاف'} ربط ${s.name}` });
    return { ok: true };
  });

  // new key (old one stops working) — for when a key leaks or the system is reinstalled
  r.post('/api/linked/:id/rotate', perm('settings.manage'), (ctx) => {
    const s = one('SELECT * FROM linked_systems WHERE id = ?', [ctx.params.id]);
    if (!s || !canBranch(ctx.user, s.branch_id)) throw notFound();
    if (s.api_key_id) run('UPDATE api_keys SET revoked = 1 WHERE id = ?', [s.api_key_id]);
    const key = 'rk_' + randomToken(30);
    const keyId = insert('api_keys', { name: `ربط: ${s.name}`, key_hash: sha256(key), prefix: key.slice(0, 10), scopes: JSON.stringify(['read', 'write']), branches: JSON.stringify([s.branch_id]), created_by: ctx.user.id });
    run('UPDATE linked_systems SET api_key_id = ? WHERE id = ?', [keyId, s.id]);
    audit(ctx, 'rotate', 'linked_system', s.id, { summary: `مفتاح ربط جديد لـ ${s.name} (القديم أُلغي)` });
    return { key };
  });

  r.post('/api/linked/:id/check', perm('reports.view'), async (ctx) => {
    const s = one('SELECT * FROM linked_systems WHERE id = ?', [ctx.params.id]);
    if (!s || !canBranch(ctx.user, s.branch_id)) throw notFound();
    return checkHealth(s);
  });
};
