import { systemDay } from '../lib/linked.js';
// Owner dashboard (designed for the iPhone first)
import { all, one, val, today, addDays, getSetting } from '../core/db.js';
import { perm, can, canDept } from '../core/auth.js';
import { forbidden } from '../core/http.js';
import { dateRange } from '../lib/util.js';
import { dayKpis, dailySeries, stockForecast, cameraReconciliation, trafficForecast, profitAndLoss, profitability, forecastAccuracy } from '../lib/analytics.js';

export default (r) => {
  // department dashboard (department managers see only their own departments)
  r.get('/api/departments/:code/stats', perm('reports.view', 'dept.view'), (ctx) => {
    const code = ctx.params.code;
    if (!canDept(ctx.user, code)) throw forbidden();
    const { from, to, fromTs, toTs } = dateRange(ctx.query, 30);
    const pl = profitAndLoss(from, to, ctx.branch).depts.find((d) => d.code === code);
    if (!pl) throw forbidden('القسم غير مفعّل في هذا الفرع');
    const prof = profitability(fromTs, toTs, ctx.branch).filter((p) => p.dept === code);
    const workers = all(
      `SELECT e.id, e.name, e.position, COUNT(l.id) jobs, ROUND(SUM(l.line_total),3) gross, ROUND(AVG(l.duration_min),1) avg_min,
              ROUND(AVG(CASE WHEN s.est_minutes > 0 AND l.duration_min IS NOT NULL THEN l.duration_min * 1.0 / s.est_minutes END), 2) speed_ratio
       FROM employees e LEFT JOIN invoice_lines l ON l.worker_id = e.id AND l.dept = ?
         AND l.invoice_id IN (SELECT id FROM invoices WHERE status='issued' AND issued_at BETWEEN ? AND ?)
       LEFT JOIN services s ON s.id = l.service_id WHERE e.dept = ? AND e.active = 1 AND e.branch_id = ? GROUP BY e.id ORDER BY gross DESC NULLS LAST`,
      [code, fromTs, toTs, code, ctx.branch]
    );
    const series = dailySeries(Math.min(90, Math.round((new Date(to) - new Date(from)) / 864e5) + 1), to, ctx.branch).map((s) => ({ date: s.date, value: s.byDept[code] || 0 }));
    const avgDur = val(`SELECT AVG(l.duration_min) FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE l.dept = ? AND i.status='issued' AND i.issued_at BETWEEN ? AND ? AND l.kind='service' AND i.branch_id = ?`, [code, fromTs, toTs, ctx.branch]);
    const faults = code === 'electric' ? all(`SELECT json_extract(l.meta,'$.fault_type') fault, COUNT(DISTINCT l.invoice_id) n FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE l.dept='electric' AND i.status='issued' AND i.issued_at BETWEEN ? AND ? AND i.branch_id = ? GROUP BY fault ORDER BY n DESC`, [fromTs, toTs, ctx.branch]) : [];
    const stock = stockForecast(14, ctx.branch).filter((s) => s.dept === code);
    const showCost = can(ctx.user, 'costs.view');
    if (!showCost) { delete pl.cost; delete pl.net; delete pl.grossProfit; delete pl.salaries; delete pl.expenses; prof.forEach((p) => { delete p.cost; delete p.profit; delete p.margin; delete p.profit_per_min; }); }
    return { from, to, pl, prof, workers, series, avgDur, faults, stock };
  });

  r.get('/api/dashboard', perm('dashboard.view'), (ctx) => {
    const date = ctx.query.date || today();
    const B = ctx.branch;
    const k = dayKpis(date, B);
    const stock = stockForecast(14, B);
    const cam = cameraReconciliation(date, B);
    const alerts = [];
    const crit = stock.filter((s) => s.status === 'out' || s.status === 'critical');
    if (crit.length) alerts.push({ level: 'alert', icon: 'box', text: `${crit.length} صنف نافد أو على وشك النفاد: ${crit.slice(0, 3).map((s) => s.name).join('، ')}`, link: '#/inventory?tab=forecast' });
    const low = stock.filter((s) => s.status === 'low');
    if (low.length) alerts.push({ level: 'warn', icon: 'box', text: `${low.length} صنف تحت حد الطلب`, link: '#/inventory?tab=forecast' });
    if (cam.pending) alerts.push({ level: 'warn', icon: 'camera', text: `${cam.pending} سيارة دخلت بالكاميرا بدون فاتورة — بانتظار المراجعة`, link: '#/cameras' });
    const closings = val(`SELECT COUNT(*) FROM cash_closings WHERE status = 'needs_review' AND branch_id = ?`, [B]);
    if (closings) alerts.push({ level: 'alert', icon: 'cash', text: `${closings} إغلاق صندوق فيه فرق يحتاج مراجعة`, link: '#/finance?tab=cash' });
    const decisions = val(`SELECT COUNT(*) FROM ai_decisions WHERE status = 'proposed' AND date >= ? AND branch_id = ?`, [addDays(date, -2), B]);
    if (decisions) alerts.push({ level: 'info', icon: 'spark', text: `${decisions} قرار مقترح من المكتب الذكي بانتظار موافقتك`, link: '#/office' });
    const oilDue = val(
      `SELECT COUNT(DISTINCT i.vehicle_id) FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
       WHERE i.status='issued' AND i.branch_id = ? AND l.dept='oil' AND json_extract(l.meta,'$.next_change_date') BETWEEN ? AND ?`, [B, date, addDays(date, 7)]);
    if (oilDue) alerts.push({ level: 'info', icon: 'oil', text: `${oilDue} سيارة موعد غيار زيتها هذا الأسبوع — فرصة تواصل`, link: '#/customers?tab=reminders' });
    const drafts = val(`SELECT COUNT(*) FROM purchases WHERE status = 'draft' AND branch_id = ?`, [B]);
    if (drafts) alerts.push({ level: 'info', icon: 'cart', text: `${drafts} طلب شراء بانتظار الاعتماد`, link: '#/inventory?tab=purchases' });
    const openNow = val(`SELECT COUNT(*) FROM visits WHERE status = 'open' AND branch_id = ?`, [B]);
    // sensitive accounts (owner / managers / accountant) without two-step verification
    if (can(ctx.user, 'users.manage')) {
      const weak = all(`SELECT name FROM users WHERE active = 1 AND COALESCE(totp_enabled, 0) = 0 AND role IN ('owner','manager','branch_manager','accountant')`);
      if (weak.length) alerts.push({ level: 'warn', icon: 'shield', text: `${weak.length} حساب حساس بدون التحقق بخطوتين (${weak.slice(0, 3).map((u) => u.name).join('، ')}) — فعّله قبل التشغيل الفعلي`, link: '#/settings?tab=users' });
    }
    // daily targets: unique visits with a completed wash vs visits with any other service (and the overlap)
    const tg = { wash: 50, other: 20, ...(getSetting('targets', {}) || {}) };
    const done = all(`SELECT COALESCE('v' || i.visit_id, 'i' || i.id) k, MAX(l.dept = 'wash') w, MAX(l.dept != 'wash') o FROM invoices i JOIN invoice_lines l ON l.invoice_id = i.id
                      WHERE i.status = 'issued' AND i.branch_id = ? AND date(i.issued_at) = ? GROUP BY k`, [B, date]);
    const targets = { wash: { done: done.filter((x) => x.w).length, target: Number(tg.wash) || 50 }, other: { done: done.filter((x) => x.o).length, target: Number(tg.other) || 20 },
      both: done.filter((x) => x.w && x.o).length, visits: done.length, waiting: openNow };
    const lastInvoices = all(
      `SELECT i.id, i.number, i.total, i.payment_method, i.issued_at, v.plate FROM invoices i LEFT JOIN vehicles v ON v.id = i.vehicle_id
       WHERE i.status='issued' AND i.branch_id = ? ORDER BY i.issued_at DESC LIMIT 8`, [B]);
    const linked = all('SELECT * FROM linked_systems WHERE active = 1 AND branch_id = ? ORDER BY id', [B]).map((x) => systemDay(x, date));
    return { ...k, linked, series: dailySeries(14, date, B), alerts, openNow, targets, camera: { entries: cam.cameraEntries, invoices: cam.invoices, pending: cam.pending }, forecast: trafficForecast(date, 6, B), lastInvoices };
  });
};
