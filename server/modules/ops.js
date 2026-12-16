// Operations: 10) daily & monthly targets per department  11) worker commissions
//             12) outbound webhooks (management + delivery log)  13) system health
import fs from 'node:fs';
import crypto from 'node:crypto';
import { all, one, insert, update, run, today, addDays, getSetting, setSetting, round3, parseJSON, DB_PATH } from '../core/db.js';
import { bad, notFound, num, str } from '../core/http.js';
import { perm, audit } from '../core/auth.js';
import { dateRange } from '../lib/util.js';
import { EVENTS, checkUrl, emit, deliverWebhook, retryWebhooks } from '../lib/webhooks.js';
import { listBackups } from '../lib/backup.js';
import { addJob } from '../lib/scheduler.js';

addJob('webhook_retry', 'minute', () => retryWebhooks());
const STARTED = Date.now();

const depts = () => all('SELECT code, name, color FROM departments WHERE active = 1 ORDER BY sort');
const revenueByDept = (branch, from, to) => Object.fromEntries(all(
  `SELECT l.dept, SUM(l.line_total) v, COUNT(DISTINCT i.id) n FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
   WHERE i.branch_id = ? AND i.status = 'issued' AND date(i.issued_at) BETWEEN ? AND ? GROUP BY l.dept`, [branch, from, to]).map((r) => [r.dept, r]));
const daysIn = (d) => { const x = new Date(d.slice(0, 7) + '-01T12:00:00'); return new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate(); };
const targetsCfg = (branch) => (getSetting('sales_targets') || {})[branch] || {};

export function targetsReport(branch, date = today()) {
  const cfg = targetsCfg(branch);
  const monthStart = date.slice(0, 8) + '01';
  const day = revenueByDept(branch, date, date), month = revenueByDept(branch, monthStart, date);
  const dim = daysIn(date), dayNo = Number(date.slice(8, 10));
  const rows = depts().map((d) => {
    const t = num(cfg[d.code]);
    const dv = round3(day[d.code]?.v || 0), mv = round3(month[d.code]?.v || 0), mt = round3(t * dim);
    const pace = dayNo ? round3((mv / dayNo) * dim) : 0;
    return { dept: d.code, name: d.name, color: d.color, daily_target: t, today: dv, today_pct: t ? round3((dv / t) * 100) : null,
      month: mv, month_target: mt, month_pct: mt ? round3((mv / mt) * 100) : null, forecast: pace, on_track: t ? pace >= mt : null };
  });
  const sum = (k) => round3(rows.reduce((a, r) => a + (r[k] || 0), 0));
  return { date, rows, total: { daily_target: sum('daily_target'), today: sum('today'), month: sum('month'), month_target: sum('month_target'), forecast: sum('forecast') } };
}

export function commissionsReport(branch, fromTs, toTs) {
  const rates = (getSetting('commissions') || {})[branch] || {};
  const rows = all(`SELECT e.id, e.name, e.dept home_dept, l.dept, COUNT(l.id) jobs, SUM(l.line_total) sales
                    FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id JOIN employees e ON e.id = l.worker_id
                    WHERE i.branch_id = ? AND i.status = 'issued' AND i.issued_at BETWEEN ? AND ? AND l.kind IN ('service','labor')
                    GROUP BY e.id, l.dept`, [branch, fromTs, toTs]);
  const by = new Map();
  for (const r of rows) {
    const pct = num(rates[r.dept]);
    const w = by.get(r.id) || { id: r.id, name: r.name, dept: r.home_dept, jobs: 0, sales: 0, commission: 0, lines: [] };
    const c = round3((r.sales * pct) / 100);
    w.jobs += r.jobs; w.sales = round3(w.sales + r.sales); w.commission = round3(w.commission + c);
    w.lines.push({ dept: r.dept, jobs: r.jobs, sales: round3(r.sales), pct, commission: c });
    by.set(r.id, w);
  }
  const list = [...by.values()].sort((a, b) => b.commission - a.commission);
  return { rates, rows: list, total: round3(list.reduce((a, w) => a + w.commission, 0)) };
}

export default (r) => {
  // ---- targets ----
  r.get('/api/ops/targets', perm('dashboard.view', 'reports.view', 'dept.view'), (ctx) => targetsReport(ctx.branch, ctx.query.date || today()));
  r.put('/api/ops/targets', perm('settings.manage'), (ctx) => {
    const all_ = getSetting('sales_targets') || {};
    const t = {};
    for (const d of depts()) { const v = num(ctx.body?.[d.code]); if (v > 0) t[d.code] = round3(v); }
    all_[ctx.branch] = t;
    setSetting('sales_targets', all_);
    audit(ctx, 'update', 'settings', null, { summary: 'تعديل الأهداف اليومية للأقسام', after: t });
    return targetsReport(ctx.branch);
  });

  // ---- commissions ----
  r.get('/api/ops/commissions', perm('payroll.manage', 'hr.manage'), (ctx) => {
    const { fromTs, toTs, from, to } = dateRange(ctx.query, 30);
    return { from, to, ...commissionsReport(ctx.branch, fromTs, toTs) };
  });
  r.put('/api/ops/commissions', perm('payroll.manage'), (ctx) => {
    const all_ = getSetting('commissions') || {};
    const t = {};
    for (const d of depts()) { const v = num(ctx.body?.[d.code]); if (v < 0 || v > 50) throw bad('نسبة العمولة بين 0 و 50%'); if (v > 0) t[d.code] = round3(v); }
    all_[ctx.branch] = t;
    setSetting('commissions', all_);
    audit(ctx, 'update', 'settings', null, { summary: 'تعديل نسب عمولات العمال', after: t });
    return { rates: t };
  });

  // ---- webhooks ----
  r.get('/api/webhooks', perm('apikeys.manage', 'settings.manage'), (ctx) => ({
    events: EVENTS,
    rows: all(`SELECT w.id, w.name, w.url, w.events, w.active, w.created_at, substr(w.secret,1,6) secret_hint,
                 (SELECT COUNT(*) FROM webhook_deliveries d WHERE d.webhook_id = w.id AND d.status = 'sent') sent,
                 (SELECT COUNT(*) FROM webhook_deliveries d WHERE d.webhook_id = w.id AND d.status IN ('failed','retry')) failing
               FROM webhooks w WHERE w.branch_id IS NULL OR w.branch_id = ? ORDER BY w.id DESC`, [ctx.branch]).map((w) => ({ ...w, events: parseJSON(w.events, []) })),
    deliveries: all(`SELECT d.id, d.webhook_id, d.event, d.status, d.code, d.error, d.attempts, d.created_at, d.done_at FROM webhook_deliveries d
                     JOIN webhooks w ON w.id = d.webhook_id WHERE w.branch_id IS NULL OR w.branch_id = ? ORDER BY d.id DESC LIMIT 50`, [ctx.branch]),
  }));
  r.post('/api/webhooks', perm('apikeys.manage', 'settings.manage'), (ctx) => {
    const b = ctx.body || {};
    const url = String(b.url || '').trim();
    const e = checkUrl(url);
    if (e) throw bad(e);
    const events = (Array.isArray(b.events) ? b.events : []).filter((x) => EVENTS[x] && x !== 'ping');
    if (!events.length) throw bad('اختر حدثاً واحداً على الأقل');
    const secret = 'whsec_' + crypto.randomBytes(24).toString('base64url');
    const id = insert('webhooks', { branch_id: b.all_branches ? null : ctx.branch, name: str(b.name, 80) || new URL(url).host, url, secret, events: JSON.stringify(events), created_by: ctx.user.id });
    audit(ctx, 'create', 'webhook', id, { summary: `ربط Webhook: ${url}` });
    return { id, secret }; // shown once
  });
  r.put('/api/webhooks/:id', perm('apikeys.manage', 'settings.manage'), (ctx) => {
    const w = one('SELECT * FROM webhooks WHERE id = ?', [ctx.params.id]);
    if (!w) throw notFound();
    const b = ctx.body || {};
    const patch = {};
    if (b.active != null) patch.active = b.active ? 1 : 0;
    if (Array.isArray(b.events)) patch.events = JSON.stringify(b.events.filter((x) => EVENTS[x] && x !== 'ping'));
    update('webhooks', w.id, patch);
    audit(ctx, 'update', 'webhook', w.id, { summary: `تعديل Webhook ${w.url}` });
    return { ok: true };
  });
  r.delete('/api/webhooks/:id', perm('apikeys.manage', 'settings.manage'), (ctx) => {
    const w = one('SELECT * FROM webhooks WHERE id = ?', [ctx.params.id]);
    if (!w) throw notFound();
    run('DELETE FROM webhook_deliveries WHERE webhook_id = ?', [w.id]);
    run('DELETE FROM webhooks WHERE id = ?', [w.id]);
    audit(ctx, 'delete', 'webhook', w.id, { summary: `حذف Webhook ${w.url}` });
    return { ok: true };
  });
  r.post('/api/webhooks/:id/test', perm('apikeys.manage', 'settings.manage'), async (ctx) => {
    const w = one('SELECT * FROM webhooks WHERE id = ?', [ctx.params.id]);
    if (!w) throw notFound();
    const payload = JSON.stringify({ id: crypto.randomUUID(), event: 'ping', at: new Date().toISOString(), data: { hello: 'Al-Rashed OS' } });
    const id = insert('webhook_deliveries', { webhook_id: w.id, event: 'ping', payload });
    return deliverWebhook(id);
  });

  // ---- system health ----
  r.get('/api/ops/health', perm('settings.manage', 'backup.manage'), () => {
    let dbSize = 0; try { dbSize = fs.statSync(DB_PATH).size; } catch {}
    let backups = []; try { backups = listBackups(); } catch {}
    const last = backups[0] || null;
    const ageH = last ? round3((Date.now() - new Date(last.at).getTime()) / 3600000) : null;
    const msgs = one(`SELECT SUM(status='failed') failed, SUM(status='manual') manual, SUM(status='queued') queued FROM messages WHERE created_at >= datetime('now','localtime','-3 days')`);
    const wh = one(`SELECT SUM(status='failed') failed, SUM(status='retry') retry, SUM(status='sent') sent FROM webhook_deliveries WHERE created_at >= datetime('now','localtime','-3 days')`);
    const sched = getSetting('scheduler_state') || {};
    const mem = process.memoryUsage();
    const errors = one(`SELECT COUNT(*) n FROM audit_log WHERE action = 'error' AND at >= datetime('now','localtime','-1 day')`).n;
    const checks = [
      { key: 'db', label: 'قاعدة البيانات', ok: true, detail: `${round3(dbSize / 1048576)} MB` },
      { key: 'backup', label: 'آخر نسخة احتياطية', ok: ageH != null && ageH < 30, detail: last ? `قبل ${ageH < 1 ? 'أقل من ساعة' : Math.round(ageH) + ' ساعة'} (${backups.length} نسخة)` : 'لا توجد نسخ' },
      { key: 'messages', label: 'الرسائل (آخر 3 أيام)', ok: !(msgs.failed > 0), detail: `${msgs.failed || 0} فاشلة · ${msgs.manual || 0} بانتظار الضغط` },
      { key: 'webhooks', label: 'الربط الخارجي (Webhooks)', ok: !(wh.failed > 0), detail: `${wh.sent || 0} ناجحة · ${wh.retry || 0} إعادة · ${wh.failed || 0} فاشلة` },
      { key: 'scheduler', label: 'المهام المجدولة', ok: process.env.NO_SCHEDULER !== '1', detail: Object.entries(sched).map(([k, v]) => `${k}: ${v}`).join(' · ') || 'لم تعمل بعد اليوم' },
      { key: 'ai', label: 'الذكاء الاصطناعي', ok: true, detail: process.env.ALRASHED_AI_KEY ? 'مفعّل' : 'وضع التحليل المحلي (بدون مفتاح)' },
    ];
    return {
      ok: checks.every((c) => c.ok), checks, uptime_min: Math.round((Date.now() - STARTED) / 60000), node: process.version,
      memory_mb: Math.round(mem.rss / 1048576), errors_24h: errors, demo: process.env.DEMO_MODE === '1',
      counts: one(`SELECT (SELECT COUNT(*) FROM invoices) invoices, (SELECT COUNT(*) FROM customers) customers, (SELECT COUNT(*) FROM vehicles) vehicles, (SELECT COUNT(*) FROM users WHERE active = 1) users`),
    };
  });
};

export { emit };
