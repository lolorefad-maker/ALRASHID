// Versioned REST API for external AI agents / integrations (auth: "Authorization: Bearer rk_...")
import { all, one, today, addDays, parseJSON } from '../core/db.js';
import { HttpError, bad, num } from '../core/http.js';
import { dateRange, normalizePlate } from '../lib/util.js';
import { dayKpis, profitAndLoss, profitability, stockForecast, cameraReconciliation, dailySeries, workerStats } from '../lib/analytics.js';
import { runDailyCycle } from '../lib/agents.js';
import { exportRows, EXPORTS, exportScope } from './admin.js';
import { allowedBranches } from '../core/auth.js';
import { run, insert } from '../core/db.js';
import { reverseRef, postPending } from '../lib/ledger.js';
import { vehicleHistory } from './customers.js';
import { openVisit } from './visits.js';
import { can } from '../core/auth.js';
import { linkedForKey, linkedBy, migrateLinked } from '../lib/linked.js';

const apiAuth = (ctx) => {
  if (!ctx.user) throw new HttpError(401, 'API key required: Authorization: Bearer rk_...');
  if (!ctx.user.apiKey && !can(ctx.user, 'export.data')) throw new HttpError(403, 'forbidden');
};
const writeScope = (ctx) => {
  if (ctx.user.apiKey && !ctx.user.scopes.includes('write')) throw new HttpError(403, 'write scope required');
};

const OPENAPI = {
  openapi: '3.0.3',
  info: { title: 'Al-Rashed OS API', version: '1.0.0', description: 'واجهة ربط برمجية للذكاء الاصطناعي والتكاملات. جميع المبالغ بالدينار الأردني.' },
  components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } },
  security: [{ bearer: [] }],
  paths: {
    '/api/v1/branches': { get: { summary: 'الفروع المسموحة للمفتاح — مرّر X-Branch: <id> أو ?branch=<id> لباقي الطلبات' } },
    '/api/v1/summary': { get: { summary: 'مؤشرات يوم (date=YYYY-MM-DD)' } },
    '/api/v1/series': { get: { summary: 'إيرادات يومية لعدد أيام (days)' } },
    '/api/v1/pl': { get: { summary: 'الأرباح والخسائر لكل قسم ومركزي (from,to)' } },
    '/api/v1/profitability': { get: { summary: 'ربحية كل خدمة ومنتج (from,to)' } },
    '/api/v1/stock': { get: { summary: 'المخزون مع معدل الاستهلاك وتوقع النفاد' } },
    '/api/v1/workers': { get: { summary: 'إنتاجية العمال (from,to)' } },
    '/api/v1/cameras': { get: { summary: 'مطابقة الكاميرات مع الفواتير (date)' } },
    '/api/v1/office': { get: { summary: 'تقارير الموظفين الافتراضيين اليومية' } },
    '/api/v1/vehicles/{plate}': { get: { summary: 'سجل خدمات سيارة' } },
    '/api/v1/tables': { get: { summary: 'قائمة الجداول القابلة للتصدير' } },
    '/api/v1/tables/{table}': { get: { summary: 'تصدير جدول كامل (from,to اختياري)' } },
    '/api/v1/visits': { post: { summary: 'تسجيل دخول سيارة (يتطلب صلاحية write) body: {plate}' } },
  },
};

export default (r) => {
  r.get('/api/v1/openapi.json', () => OPENAPI);
  r.get('/api/v1/branches', apiAuth, (ctx) => allowedBranches(ctx.user).map(({ id, code, name, short_name, city }) => ({ id, code, name, short_name, city })));
  r.get('/api/v1/summary', apiAuth, (ctx) => dayKpis(ctx.query.date || today(), ctx.branch));
  r.get('/api/v1/series', apiAuth, (ctx) => dailySeries(Math.min(365, num(ctx.query.days, 30)), undefined, ctx.branch));
  r.get('/api/v1/pl', apiAuth, (ctx) => { const { from, to } = dateRange(ctx.query, 30); return profitAndLoss(from, to, ctx.branch); });
  r.get('/api/v1/profitability', apiAuth, (ctx) => { const { fromTs, toTs } = dateRange(ctx.query, 30); return profitability(fromTs, toTs, ctx.branch); });
  r.get('/api/v1/stock', apiAuth, (ctx) => stockForecast(14, ctx.branch));
  r.get('/api/v1/workers', apiAuth, (ctx) => { const { fromTs, toTs } = dateRange(ctx.query, 30); return workerStats(fromTs, toTs, ctx.branch).map(({ base_salary, ...w }) => w); });
  r.get('/api/v1/cameras', apiAuth, (ctx) => cameraReconciliation(ctx.query.date || today(), ctx.branch));
  r.get('/api/v1/office', apiAuth, (ctx) => {
    const c = runDailyCycle(ctx.query.date || today(), ctx.branch);
    for (const k of Object.keys(c.reports)) delete c.reports[k].designs;
    return c;
  });
  r.get('/api/v1/vehicles/:plate', apiAuth, (ctx) => {
    const v = one('SELECT v.*, c.name customer_name, c.phone customer_phone FROM vehicles v LEFT JOIN customers c ON c.id = v.customer_id WHERE v.plate = ? AND v.branch_id = ?', [normalizePlate(ctx.params.plate), ctx.branch]);
    if (!v) throw new HttpError(404, 'not found');
    const visit = one(`SELECT id, entered_at FROM visits WHERE vehicle_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1`, [v.id]);
    return { ...v, inside: !!visit, entered_at: visit?.entered_at || null, history: ctx.query.history === '0' ? undefined : vehicleHistory(v.id).slice(0, 10) };
  });
  r.get('/api/v1/tables', apiAuth, () => Object.entries(EXPORTS).map(([k, v]) => ({ table: k, label: v.label, dated: !!v.date })));
  r.get('/api/v1/tables/:table', apiAuth, (ctx) => {
    const rows = exportRows(ctx.params.table, ctx.query, exportScope(ctx));
    const limit = Math.min(50000, num(ctx.query.limit, 50000));
    const offset = num(ctx.query.offset, 0);
    return { total: rows.length, offset, rows: rows.slice(offset, offset + limit) };
  });
  // linked external systems (the café) report their sales: one row per shift/day, idempotent on (system, ref)
  r.post('/api/v1/external/sales', apiAuth, writeScope, (ctx) => {
    const b = ctx.body || {};
    // a key issued for a linked system can only report as that system, into that system's branch
    const bound = linkedForKey(ctx.user.apiKey?.id);
    if (bound) ctx.branch = bound.branch_id;
    const system = bound ? bound.code : String(b.system || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 30);
    const ref = String(b.ref || '').slice(0, 80);
    if (!system || !ref || !/^\d{4}-\d{2}-\d{2}$/.test(String(b.date || ''))) throw bad('system, ref, date required');
    const n = (v) => Math.round((Number(v) || 0) * 1000) / 1000;
    const row = { branch_id: ctx.branch, system, ref, date: b.date, orders: Math.round(Number(b.orders) || 0), gross: n(b.gross), tax: n(b.tax), discount: n(b.discount), cost: n(b.cost),
      cash: n(b.by_method?.cash), card: n(b.by_method?.card), cliq: n(b.by_method?.cliq), credit: n(b.by_method?.credit), collected: n(b.collected), payload: JSON.stringify(b.details || {}).slice(0, 20000) };
    if (Math.abs(row.cash + row.card + row.cliq + row.credit - row.gross) > 0.01) throw bad('payment split must equal gross');
    if (row.collected < 0) throw bad('collected must be ≥ 0'); // money received that day against earlier credit sales
    const ex = one('SELECT * FROM external_sales WHERE system = ? AND ref = ?', [system, ref]);
    if (ex) {
      if (ex.branch_id !== ctx.branch) throw new HttpError(409, 'ref belongs to another branch');
      reverseRef('external', ex.id);
      run(`UPDATE external_sales SET date=?, orders=?, gross=?, tax=?, discount=?, cost=?, cash=?, card=?, cliq=?, credit=?, collected=?, payload=?, received_at=datetime('now','localtime') WHERE id=?`,
        [row.date, row.orders, row.gross, row.tax, row.discount, row.cost, row.cash, row.card, row.cliq, row.credit, row.collected, row.payload, ex.id]);
    } else insert('external_sales', row);
    if (!bound && !linkedBy(system)) migrateLinked(); // unknown sender → appears in the registry for the owner to name
    postPending(ctx.branch);
    return { ok: true, updated: !!ex, system };
  });
  r.get('/api/v1/ping', apiAuth, (ctx) => ({ ok: true, system: 'alrashed-os', branch: ctx.branchRow ? { id: ctx.branchRow.id, name: ctx.branchRow.name } : null, scopes: ctx.user.scopes || ['session'] }));

  r.post('/api/v1/visits', apiAuth, writeScope, (ctx) => {
    if (!ctx.body.plate) throw bad('plate required');
    return openVisit({ plate: ctx.body.plate, source: 'api' }, ctx);
  });
};
