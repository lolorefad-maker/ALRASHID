// Customer Retention & Loyalty: dashboard, unified customer profiles, smart reminders (approval queue), consent & source,
// marketing spend (CAC per channel), duplicate customers (merge), and the public unsubscribe link.
import { all, one, insert, run, tx, nowLocal, today, addDays, getSetting, setSetting, round3 } from '../core/db.js';
import { bad, notFound, num, str } from '../core/http.js';
import { perm, audit, ownRow, can } from '../core/auth.js';
import { normalizePhone } from '../lib/util.js';
import { approveMessage, rejectMessage, publicUrl } from '../lib/messaging.js';
import { addJob } from '../lib/scheduler.js';
import { profiles, dashboard, runRetention, markConversions, refreshSegments, dueDates, settings, SOURCES, SEGMENTS, RULE_KINDS } from '../lib/retention.js';
import { pointsBalance } from './loyalty.js';
import { portalToken } from './growth.js';
import '../lib/workorders.js'; // tables: work orders, people per car

/** consent / source written from any form (reception, customer page, booking) — every change is timestamped */
export function applyConsent(customerId, b, ctx, channel = 'reception') {
  const c = one('SELECT * FROM customers WHERE id = ?', [customerId]);
  if (!c) return;
  const set = {};
  if (b.source && SOURCES[b.source] && !c.source) { set.source = b.source; set.source_detail = str(b.source_detail, 120); }
  for (const k of ['consent_reminders', 'consent_offers']) if (b[k] === true || b[k] === false || b[k] === 1 || b[k] === 0) set[k] = b[k] ? 1 : 0;
  if ('consent_reminders' in set || 'consent_offers' in set) {
    Object.assign(set, { consent_at: nowLocal(), consent_by: ctx?.user?.id || null, consent_channel: channel });
    if (set.consent_reminders === 1 || set.consent_offers === 1) set.no_messages = 0;
  }
  if (!Object.keys(set).length) return;
  run(`UPDATE customers SET ${Object.keys(set).map((k) => k + ' = ?').join(', ')} WHERE id = ?`, [...Object.values(set), customerId]);
  if (ctx?.user) audit(ctx, 'update', 'customer', customerId, { summary: `بيانات التسويق للعميل ${c.name}: ${[set.source ? 'المصدر ' + SOURCES[set.source] : '', 'consent_reminders' in set ? `التذكيرات ${set.consent_reminders ? 'موافق' : 'رافض'}` : '', 'consent_offers' in set ? `العروض ${set.consent_offers ? 'موافق' : 'رافض'}` : ''].filter(Boolean).join('، ')}` });
}

/** move everything of customer `from` into `into` (same branch), keep an audit trail; the old row stays as merged */
export function mergeCustomers(fromId, intoId, ctx) {
  if (fromId === intoId) throw bad('اختر عميلين مختلفين');
  const a = ownRow('customers', fromId, ctx), b = ownRow('customers', intoId, ctx);
  if (a.merged_into) throw bad('هذا العميل مدموج مسبقاً');
  tx(() => {
    for (const t of ['invoices', 'vehicles', 'visits', 'payments', 'loyalty_moves', 'messages', 'feedback', 'appointments', 'subscriptions', 'retention_reminders'])
      run(`UPDATE ${t} SET customer_id = ? WHERE customer_id = ?`, [intoId, fromId]);
    run('UPDATE OR IGNORE vehicle_customers SET customer_id = ? WHERE customer_id = ?', [intoId, fromId]); // people behind each car
    run('DELETE FROM vehicle_customers WHERE customer_id = ?', [fromId]);
    run('UPDATE customers SET referred_by = ? WHERE referred_by = ?', [intoId, fromId]);
    const keep = {};
    for (const k of ['phone', 'source', 'source_detail', 'city', 'tax_number', 'national_id']) if (!b[k] && a[k]) keep[k] = a[k];
    if (b.consent_reminders == null && a.consent_reminders != null) Object.assign(keep, { consent_reminders: a.consent_reminders, consent_offers: a.consent_offers, consent_at: a.consent_at, consent_channel: a.consent_channel });
    if (a.no_messages) keep.no_messages = 1;
    if (keep.phone) run('UPDATE customers SET phone = NULL WHERE id = ?', [fromId]);
    if (Object.keys(keep).length) run(`UPDATE customers SET ${Object.keys(keep).map((k) => k + ' = ?').join(', ')} WHERE id = ?`, [...Object.values(keep), intoId]);
    run('UPDATE customers SET merged_into = ?, phone = NULL, name = name || \' (مدموج)\' WHERE id = ?', [intoId, fromId]);
  });
  audit(ctx, 'update', 'customer', intoId, { summary: `دمج العميل المكرر «${a.name}» في «${b.name}»`, before: a, after: one('SELECT * FROM customers WHERE id = ?', [intoId]) });
  return { ok: true };
}

/** likely duplicates: same phone in different formats, or same name + same car */
function duplicates(branch) {
  const rows = all('SELECT id, name, phone, created_at FROM customers WHERE branch_id = ? AND merged_into IS NULL', [branch]);
  const groups = new Map();
  const key = (p) => { const s = String(p || '').replace(/\D/g, ''); return s.length >= 9 ? s.slice(-9) : null; };
  for (const c of rows) { const k = key(c.phone); if (k) groups.set('p' + k, [...(groups.get('p' + k) || []), c]); }
  for (const v of all(`SELECT v.plate, GROUP_CONCAT(DISTINCT i.customer_id) ids FROM vehicles v JOIN invoices i ON i.vehicle_id = v.id
                       WHERE v.branch_id = ? AND i.customer_id IS NOT NULL GROUP BY v.id HAVING COUNT(DISTINCT i.customer_id) > 1`, [branch])) {
    const cs = v.ids.split(',').map(Number).map((id) => rows.find((r) => r.id === id)).filter(Boolean);
    const names = new Set(cs.map((c) => c.name.trim()));
    if (cs.length > 1 && names.size < cs.length) groups.set('v' + v.plate, cs);
  }
  return [...groups.values()].filter((g) => g.length > 1).map((g) => g.sort((x, y) => x.id - y.id));
}

addJob('retention', 'daily@10:10', (now) => {
  for (const b of all('SELECT id FROM branches WHERE active = 1 OR active IS NULL')) {
    try { markConversions(b.id, today(now)); runRetention(b.id, { day: today(now) }); } catch (e) { console.warn('[retention]', e.message); }
  }
});

const VIEW = ['retention.view'];
export default (r) => {
  r.get('/api/retention/meta', perm('customers.manage', ...VIEW), () => ({ sources: SOURCES, segments: SEGMENTS, rules: RULE_KINDS }));

  r.get('/api/retention/dashboard', perm(...VIEW), (ctx) => {
    const to = ctx.query.to || today(), from = ctx.query.from || addDays(to, -29);
    markConversions(ctx.branch);
    return dashboard(ctx.branch, from, to);
  });

  r.get('/api/retention/customers', perm(...VIEW), (ctx) => {
    const q = String(ctx.query.q || '').trim();
    let ps = profiles(ctx.branch).filter((p) => p.visits > 0 || ctx.query.segment === 'all');
    if (ctx.query.segment && ctx.query.segment !== 'all') ps = ps.filter((p) => p.segment === ctx.query.segment);
    if (ctx.query.source) ps = ps.filter((p) => (p.source || 'unknown') === ctx.query.source);
    if (q) ps = ps.filter((p) => p.name?.includes(q) || (p.phone || '').includes(q) || p.vehicles.some((v) => v.plate.includes(q)));
    const sort = { spent: (a, b) => b.spent - a.spent, recent: (a, b) => String(b.last_visit).localeCompare(String(a.last_visit)), risk: (a, b) => (b.days_since || 0) - (a.days_since || 0), clv: (a, b) => b.clv - a.clv }[ctx.query.sort || 'spent'];
    ps.sort(sort);
    return { total: ps.length, rows: ps.slice(0, 500).map(({ lines, ...p }) => p) };
  });

  r.get('/api/retention/customers/:id', perm('customers.manage', ...VIEW), (ctx) => {
    const c = ownRow('customers', ctx.params.id, ctx);
    const [p] = profiles(ctx.branch, c.id);
    const { lines, ...rest } = p;
    const seeMoney = can(ctx.user, 'retention.view');
    try { markConversions(c.branch_id); } catch {}
    return {
      ...rest, spent: seeMoney ? rest.spent : undefined, profit: seeMoney ? rest.profit : undefined, clv: seeMoney ? rest.clv : undefined, clv_profit: seeMoney ? rest.clv_profit : undefined,
      source_detail: c.source_detail, consent_at: c.consent_at, consent_channel: c.consent_channel, points: pointsBalance(c.id),
      due: dueDates(p).sort((a, b) => a.due.localeCompare(b.due)),
      reminders: all('SELECT id, rule, due_date, status, reason, created_at, sent_at, converted_at FROM retention_reminders WHERE customer_id = ? ORDER BY id DESC LIMIT 30', [c.id]),
      services: Object.entries(lines).map(([dept, l]) => ({ dept: one('SELECT name FROM departments WHERE code = ?', [dept])?.name || dept, count: l.length, last: l[l.length - 1].at, last_desc: l[l.length - 1].desc })),
    };
  });

  // consent & source (reception asks once; the customer can withdraw any time)
  r.post('/api/customers/:id/consent', perm('customers.manage'), (ctx) => {
    const c = ownRow('customers', ctx.params.id, ctx);
    applyConsent(c.id, ctx.body, ctx, str(ctx.body.channel, 20) || 'staff');
    return { ok: true };
  });

  // ---- the reminder engine ----
  r.post('/api/retention/run', perm('marketing.approve', 'settings.manage'), (ctx) => {
    const dry = ctx.body.dry !== false;
    markConversions(ctx.branch);
    const res = runRetention(ctx.branch, { dry, userId: ctx.user.id });
    if (!dry) audit(ctx, 'create', 'retention_run', null, { summary: `تشغيل التذكيرات: ${res.queued} رسالة للموافقة، ${res.holdout} مجموعة مقارنة` });
    // queued first (what the owner will review), then the held-back ones; ?customer= narrows the list
    const cid = Number(ctx.query.customer || ctx.body.customer || 0);
    const items = (res.items || []).filter((x) => !cid || x.customer_id === cid).sort((a, b) => (a.reason ? 1 : 0) - (b.reason ? 1 : 0));
    return { ...res, items: items.slice(0, 300) };
  });
  r.post('/api/retention/segments/refresh', perm(...VIEW), (ctx) => refreshSegments(ctx.branch));

  // ---- approval queue (messages wait here until the owner approves) ----
  r.get('/api/retention/approvals', perm('marketing.approve', ...VIEW), (ctx) =>
    all(`SELECT m.id, m.kind, m.body, m.phone, m.created_at, m.ref_type, c.name customer_name, c.segment, r.rule, r.due_date
         FROM messages m LEFT JOIN customers c ON c.id = m.customer_id LEFT JOIN retention_reminders r ON r.message_id = m.id
         WHERE (m.branch_id = ? OR m.branch_id IS NULL) AND m.status = 'pending_approval' ORDER BY m.id LIMIT 500`, [ctx.branch]));
  r.post('/api/retention/approvals', perm('marketing.approve'), (ctx) => {
    const ids = (Array.isArray(ctx.body.ids) ? ctx.body.ids : []).map(Number).filter(Boolean).slice(0, 500);
    if (!ids.length) throw bad('اختر رسائل');
    const action = ctx.body.action === 'reject' ? 'reject' : 'approve';
    let done = 0;
    for (const id of ids) {
      const m = one('SELECT id FROM messages WHERE id = ? AND (branch_id = ? OR branch_id IS NULL)', [id, ctx.branch]);
      if (!m) continue;
      if (ctx.body.body && ids.length === 1 && action === 'approve') run('UPDATE messages SET body = ? WHERE id = ? AND status = \'pending_approval\'', [str(ctx.body.body, 1000), id]);
      if ((action === 'approve' ? approveMessage : rejectMessage)(id, ctx.user.id).ok) done++;
    }
    audit(ctx, 'update', 'messages', null, { summary: `${action === 'approve' ? 'اعتماد' : 'رفض'} ${done} رسالة للعملاء` });
    return { done };
  });

  // ---- settings ----
  r.get('/api/retention/settings', perm(...VIEW), () => ({ settings: settings(), loyalty: getSetting('loyalty') || {}, rules: RULE_KINDS, segments: SEGMENTS }));
  r.put('/api/retention/settings', perm('settings.manage'), (ctx) => {
    const b = ctx.body || {};
    const cur = getSetting('retention') || {};
    const clean = (o, depth = 0) => (o && typeof o === 'object' && depth < 4 ? Object.fromEntries(Object.entries(o).slice(0, 60).map(([k, v]) => [String(k).slice(0, 40), typeof v === 'string' ? v.slice(0, 600) : typeof v === 'object' ? clean(v, depth + 1) : v])) : o);
    const next = { ...cur, ...clean(b.retention || {}) };
    if (next.holdout_pct != null) next.holdout_pct = Math.max(0, Math.min(50, num(next.holdout_pct)));
    setSetting('retention', next);
    if (b.loyalty) {
      const L = { ...(getSetting('loyalty') || {}), ...clean(b.loyalty) };
      if (L.milestones) L.milestones = (Array.isArray(L.milestones) ? L.milestones : Object.values(L.milestones)).filter((m) => num(m.visits) > 0 && num(m.points) > 0).slice(0, 10);
      setSetting('loyalty', L);
    }
    audit(ctx, 'update', 'settings', null, { summary: 'تعديل إعدادات عودة الزبائن والولاء', before: cur, after: next });
    return { ok: true };
  });

  // ---- marketing spend per channel → CAC ----
  r.get('/api/retention/spend', perm(...VIEW), (ctx) => all('SELECT * FROM marketing_spend WHERE branch_id = ? ORDER BY period_from DESC LIMIT 200', [ctx.branch]));
  r.post('/api/retention/spend', perm('finance.manage', 'settings.manage'), (ctx) => {
    const b = ctx.body;
    if (!SOURCES[b.channel]) throw bad('اختر القناة');
    if (!(num(b.amount) > 0)) throw bad('المبلغ مطلوب');
    if (!b.period_from || !b.period_to || b.period_to < b.period_from) throw bad('حدد الفترة');
    const id = insert('marketing_spend', { branch_id: ctx.branch, channel: b.channel, period_from: b.period_from, period_to: b.period_to, amount: round3(num(b.amount)), note: str(b.note, 200), created_by: ctx.user.id });
    audit(ctx, 'create', 'marketing_spend', id, { summary: `مصروف تسويق ${SOURCES[b.channel]}: ${round3(num(b.amount))} د.أ` });
    return { id };
  });
  r.delete('/api/retention/spend/:id', perm('finance.manage', 'settings.manage'), (ctx) => {
    const s = one('SELECT * FROM marketing_spend WHERE id = ? AND branch_id = ?', [ctx.params.id, ctx.branch]);
    if (!s) throw notFound();
    run('DELETE FROM marketing_spend WHERE id = ?', [s.id]);
    audit(ctx, 'delete', 'marketing_spend', s.id, { summary: `حذف مصروف تسويق ${SOURCES[s.channel]} ${s.amount} د.أ`, before: s });
    return { ok: true };
  });

  // ---- duplicates ----
  r.get('/api/retention/duplicates', perm('customers.manage'), (ctx) => duplicates(ctx.branch));
  r.post('/api/customers/:id/merge', perm('customers.manage'), (ctx) => mergeCustomers(Number(ctx.params.id), Number(ctx.body.into), ctx));

  // ---- the customer stops messages from a link (no login) ----
  r.get('/api/public/stop/:token', (ctx) => {
    const c = /^[\w-]{20,}$/.test(ctx.params.token) ? one('SELECT id, name, no_messages FROM customers WHERE portal_token = ?', [ctx.params.token]) : null;
    if (!c) throw notFound('الرابط غير صالح');
    return { name: c.name, stopped: !!c.no_messages };
  });
  r.post('/api/public/stop/:token', (ctx) => {
    const c = /^[\w-]{20,}$/.test(ctx.params.token) ? one('SELECT id, branch_id, name FROM customers WHERE portal_token = ?', [ctx.params.token]) : null;
    if (!c) throw notFound('الرابط غير صالح');
    const stop = ctx.body.stop !== false;
    run('UPDATE customers SET no_messages = ?, consent_offers = ?, consent_reminders = ?, consent_at = ?, consent_channel = ? WHERE id = ?', [stop ? 1 : 0, stop ? 0 : 1, stop ? 0 : 1, nowLocal(), 'link', c.id]);
    if (stop) run(`UPDATE messages SET status = 'rejected' WHERE customer_id = ? AND status = 'pending_approval'`, [c.id]);
    audit({ branch: c.branch_id, ip: 'customer-link' }, 'update', 'customer', c.id, { summary: `${c.name} ${stop ? 'أوقف' : 'أعاد تفعيل'} رسائل المركز من رابط الإيقاف` });
    return { ok: true, stopped: stop };
  });
};

export const stopUrl = (customerId) => publicUrl('/stop/' + portalToken(customerId));
