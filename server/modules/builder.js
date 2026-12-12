// System-builder agent API: describe → plan (blueprint + reasoning) → build (real separate system, linked to the hub).
import { one } from '../core/db.js';
import { bad, notFound } from '../core/http.js';
import { perm, audit } from '../core/auth.js';
import { plan, build, listInstances, startInstance, stopInstance, removeInstance, ENGINES, TEMPLATES } from '../lib/builder.js';
import { createLinked } from './linked.js';

let busy = false;
export default (r) => {
  r.get('/api/builder', perm('settings.manage'), async () => ({
    engines: ENGINES, templates: Object.fromEntries(Object.entries(TEMPLATES).map(([k, t]) => [k, { label: t.label, engine: t.engine }])), systems: await listInstances(), busy,
  }));
  r.post('/api/builder/plan', perm('settings.manage'), (ctx) => {
    const text = String(ctx.body?.text || '').trim();
    if (text.length < 4) throw bad('اكتب وصف المشروع (نوعه، اسمه، شو بدك فيه)');
    return plan(text.slice(0, 2000));
  });
  r.post('/api/builder/build', perm('settings.manage'), async (ctx) => {
    if (busy) throw bad('وكيل البناء يعمل على نظام آخر الآن — انتظر دقيقة');
    busy = true;
    try {
      const hubUrl = `${ctx.req.headers['x-forwarded-proto'] || 'http'}://${ctx.req.headers.host}`;
      const res = await build(ctx.body?.blueprint || {}, { ctx, createLinked, hubUrl });
      audit(ctx, 'build', 'built_system', res.id, { summary: `وكيل البناء: أنشأ "${res.name}" على ${res.url} وربطه بالمجموعة (حساب ${res.account})` });
      return res;
    } catch (e) { throw e.status ? e : bad(e.message); } finally { busy = false; }
  });
  r.post('/api/builder/:id/remove', perm('settings.manage'), async (ctx) => {
    const row = one('SELECT * FROM built_systems WHERE id = ?', [ctx.params.id]);
    if (!row) throw notFound();
    if (String(ctx.body?.confirm || '').trim() !== row.name) throw bad('اكتب اسم النظام كما هو لتأكيد الحذف');
    let res;
    try { res = await removeInstance(row); } catch (e) { throw bad(e.message); }
    audit(ctx, 'delete', 'built_system', row.id, { summary: `حذف النظام المبني "${row.name}": أُوقف، أُلغي مفتاحه، وأُزيلت ${res.days} يوم مبيعات (${res.gross.toFixed(2)} د.أ) من دفاتر المجموعة. بياناته محفوظة في ${res.kept}` });
    return res;
  });
  r.post('/api/builder/:id/:action', perm('settings.manage'), (ctx) => {
    const row = one('SELECT * FROM built_systems WHERE id = ?', [ctx.params.id]);
    if (!row) throw notFound();
    if (ctx.params.action === 'start') startInstance(row);
    else if (ctx.params.action === 'stop') stopInstance(row);
    else throw notFound();
    audit(ctx, ctx.params.action, 'built_system', row.id, { summary: `${ctx.params.action === 'start' ? 'تشغيل' : 'إيقاف'} ${row.name}` });
    return { ok: true };
  });
};
