// Offline branch mode: when the internet drops, reception and the cashier keep working on the device;
// each operation is queued on the device with a unique op_id and replayed here once the connection is back.
// Replays are idempotent (offline_ops), so a retry after a lost response never creates a second car entry or sale.
import { one, run, nowLocal, today, parseJSON } from '../core/db.js';
import { bad } from '../core/http.js';
import { requireAuth, can, audit } from '../core/auth.js';
import { openVisit } from './visits.js';
import { posSale } from './pos.js';

const KINDS = {
  visit: { perm: 'visits.manage', run: (p, ctx) => openVisit({ ...p, source: 'offline' }, ctx) },
  pos_sale: { perm: 'invoices.issue', run: (p, ctx) => { const inv = posSale(p, ctx); return { id: inv.id, number: inv.number, total: inv.total }; } },
};

/** the time the operation really happened on the device — today, never in the future */
function realTime(at) {
  const s = String(at || '').replace('T', ' ').slice(0, 19);
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s) || s > nowLocal() || s.slice(0, 10) !== today()) return undefined;
  return s;
}

export default (r) => {
  r.post('/api/offline/sync', requireAuth, (ctx) => {
    const ops = Array.isArray(ctx.body.ops) ? ctx.body.ops.slice(0, 100) : [];
    if (!ops.length) throw bad('لا توجد عمليات');
    const results = [];
    for (const op of ops) {
      const id = String(op.op_id || '');
      if (!/^[\w-]{16,64}$/.test(id)) { results.push({ op_id: id, ok: false, error: 'معرف عملية غير صالح' }); continue; }
      const done = one('SELECT * FROM offline_ops WHERE op_id = ?', [id]);
      if (done) { results.push({ op_id: id, ...parseJSON(done.result, {}), replay: true }); continue; }
      const k = KINDS[op.kind];
      let res;
      try {
        if (!k) throw bad('نوع عملية غير معروف');
        if (!can(ctx.user, k.perm)) throw bad('ليس لديك صلاحية');
        const at = realTime(op.at);
        const payload = { ...(op.payload || {}), at };
        const out = k.run(payload, ctx);
        if (op.kind === 'pos_sale' && out.id) run('UPDATE invoices SET offline_ref = ? WHERE id = ?', [id, out.id]);
        if (op.kind === 'visit' && out.visit_id) run('UPDATE visits SET offline_ref = ? WHERE id = ?', [id, out.visit_id]);
        res = { ok: true, result: out };
      } catch (e) {
        if ((e.status || 500) >= 500) console.error('[offline]', e);
        res = { ok: false, error: e.status && e.status < 500 ? e.message : 'خطأ داخلي' }; // e.g. out of stock now: staff must fix it by hand
      }
      run('INSERT INTO offline_ops(op_id, user_id, kind, result) VALUES(?,?,?,?)', [id, ctx.user.id, op.kind, JSON.stringify(res)]);
      results.push({ op_id: id, ...res });
    }
    const okN = results.filter((x) => x.ok && !x.replay).length, bad2 = results.filter((x) => !x.ok).length;
    if (okN || bad2) audit(ctx, 'sync', 'offline', null, { summary: `مزامنة عمليات بدون إنترنت: ${okN} نجحت${bad2 ? `، ${bad2} تحتاج مراجعة` : ''}` });
    return { results };
  });
};
