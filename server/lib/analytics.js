// Analytics engine — the numbers behind accounting, dashboards and the AI staff.
// Every function takes a branch id as its LAST argument: a number scopes to that branch, null = all branches (group view).
import { all, one, val, round3, today, addDays, parseJSON, getSetting } from '../core/db.js';

const r3 = round3;
const pct = (a, b) => (b ? r3(((a - b) / Math.abs(b)) * 100) : null);
/** SQL fragment filtering a column by branch (value is a validated integer) */
export const BR = (b, col) => (b ? ` AND ${col} = ${Number(b)}` : '');
/** departments active in a branch (all departments for the group view) */
export function DEPTS(b) {
  const list = all('SELECT code, name, color FROM departments WHERE active = 1 ORDER BY sort');
  if (!b) return list;
  const enabled = parseJSON(one('SELECT depts FROM branches WHERE id = ?', [b])?.depts, null);
  return Array.isArray(enabled) ? list.filter((d) => enabled.includes(d.code)) : list;
}

/** Revenue / direct cost per department for a period (issued invoices; invoice discount spread pro-rata) */
export function deptRevenue(fromTs, toTs, b = null) {
  const rows = all(
    `SELECT l.dept,
            SUM(l.line_total * (CASE WHEN i.subtotal > 0 THEN (i.subtotal - i.discount) / i.subtotal ELSE 1 END)) gross,
            SUM(l.cost_total) cost, COUNT(DISTINCT i.id) invoices, COUNT(*) lines
     FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
     WHERE i.status = 'issued' AND i.issued_at BETWEEN ? AND ? ${BR(b, 'i.branch_id')} GROUP BY l.dept`,
    [fromTs, toTs]
  );
  const { rate, prices_include_tax } = getSetting('tax');
  const factor = prices_include_tax ? 1 / (1 + rate / 100) : 1;
  const map = {};
  for (const r of rows) map[r.dept] = { gross: r3(r.gross), revenue: r3(r.gross * factor), cost: r3(r.cost), invoices: r.invoices, lines: r.lines };
  return map;
}

/** Full P&L: per department + central. Salaries allocated by employee dept; unassigned salaries & central expenses stay central. */
export function profitAndLoss(from, to, b = null) {
  const fromTs = from + ' 00:00:00', toTs = to + ' 23:59:59';
  const rev = deptRevenue(fromTs, toTs, b);
  const days = Math.round((new Date(to) - new Date(from)) / 864e5) + 1;
  // paid salaries are a cash movement only — the management P&L accrues salaries from the employee file (no double counting)
  const exp = all(`SELECT COALESCE(dept, 'central') dept, category, SUM(amount) amount FROM expenses WHERE date BETWEEN ? AND ? AND category != 'رواتب مدفوعة' ${BR(b, 'branch_id')} GROUP BY 1, 2`, [from, to]);
  const sal = all(`SELECT COALESCE(dept,'central') dept, SUM(base_salary) monthly FROM employees WHERE active = 1 ${BR(b, 'branch_id')} GROUP BY 1`);
  const voids = one(`SELECT COUNT(*) n, COALESCE(SUM(total),0) t FROM invoices WHERE status='void' AND voided_at BETWEEN ? AND ? ${BR(b, 'branch_id')}`, [fromTs, toTs]);
  const discounts = val(`SELECT COALESCE(SUM(discount),0) FROM invoices WHERE status='issued' AND issued_at BETWEEN ? AND ? ${BR(b, 'branch_id')}`, [fromTs, toTs]);
  const depts = DEPTS(b).map((d) => {
    const r = rev[d.code] || { gross: 0, revenue: 0, cost: 0, invoices: 0, lines: 0 };
    const expenses = r3(exp.filter((e) => e.dept === d.code).reduce((s, e) => s + e.amount, 0));
    const salaries = r3(((sal.find((s) => s.dept === d.code)?.monthly || 0) / 30) * days);
    const grossProfit = r3(r.revenue - r.cost);
    const net = r3(grossProfit - expenses - salaries);
    return { ...d, ...r, grossProfit, expenses, salaries, net, margin: r.revenue ? r3((net / r.revenue) * 100) : null };
  });
  const deptCodes = new Set(depts.map((d) => d.code));
  const centralExpenses = r3(exp.filter((e) => !deptCodes.has(e.dept)).reduce((s, e) => s + e.amount, 0));
  const centralSalaries = r3((sal.filter((s) => !deptCodes.has(s.dept)).reduce((a, s) => a + s.monthly, 0) / 30) * days);
  const sum = (k) => r3(depts.reduce((s, d) => s + (d[k] || 0), 0));
  const total = {
    gross: sum('gross'), revenue: sum('revenue'), cost: sum('cost'), grossProfit: sum('grossProfit'),
    deptExpenses: sum('expenses'), deptSalaries: sum('salaries'), centralExpenses, centralSalaries,
  };
  total.tax = r3(total.gross - total.revenue);
  total.net = r3(total.grossProfit - total.deptExpenses - total.deptSalaries - centralExpenses - centralSalaries);
  total.margin = total.revenue ? r3((total.net / total.revenue) * 100) : null;
  return { from, to, days, depts, total, expensesByCategory: exp, voids: { count: voids.n, total: r3(voids.t) }, discounts: r3(discounts) };
}

/** Profitability of every service and product */
export function profitability(fromTs, toTs, b = null) {
  const { rate, prices_include_tax } = getSetting('tax');
  const f = prices_include_tax ? 1 / (1 + rate / 100) : 1;
  const rows = all(
    `SELECT l.dept, l.kind, COALESCE(s.name, it.name, l.description) name, SUM(l.qty) qty,
            SUM(l.line_total * (CASE WHEN i.subtotal > 0 THEN (i.subtotal - i.discount) / i.subtotal ELSE 1 END)) gross, SUM(l.cost_total) cost,
            COUNT(*) times, AVG(l.duration_min) avg_min, AVG(s.est_minutes) std_min
     FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
     LEFT JOIN services s ON s.id = l.service_id LEFT JOIN items it ON it.id = l.item_id
     WHERE i.status='issued' AND i.issued_at BETWEEN ? AND ? ${BR(b, 'i.branch_id')} GROUP BY l.dept, l.kind, COALESCE(s.name, it.name, l.description) ORDER BY gross DESC`,
    [fromTs, toTs]
  );
  return rows.map((x) => {
    const revenue = r3(x.gross * f);
    const profit = r3(revenue - x.cost);
    return {
      dept: x.dept, kind: x.kind, name: x.name, qty: r3(x.qty), times: x.times, revenue, cost: r3(x.cost), profit,
      margin: revenue ? r3((profit / revenue) * 100) : null, avg_min: x.avg_min ? r3(x.avg_min) : null, std_min: x.std_min,
      profit_per_min: x.avg_min ? r3(profit / x.times / x.avg_min) : null,
    };
  });
}

/** Expected cash in drawer for a day (cash payments − cash expenses) */
export function expectedCash(date, b = null) {
  const inflow = val(`SELECT COALESCE(SUM(amount),0) FROM payments WHERE method='cash' AND date(received_at) = ? ${BR(b, 'branch_id')}`, [date]);
  const outflow = val(`SELECT COALESCE(SUM(amount),0) FROM expenses WHERE method='cash' AND date = ? ${BR(b, 'branch_id')}`, [date]);
  const byMethod = all(`SELECT method, SUM(amount) amount, COUNT(*) n FROM payments WHERE date(received_at) = ? ${BR(b, 'branch_id')} GROUP BY method`, [date]);
  return { inflow: r3(inflow), outflow: r3(outflow), expected: r3(inflow - outflow), byMethod };
}

/** Day KPIs (for dashboard + daily report) */
export function dayKpis(date = today(), b = null) {
  const fromTs = date + ' 00:00:00', toTs = date + ' 23:59:59';
  const pl = profitAndLoss(date, date, b);
  const yday = addDays(date, -1);
  const plY = profitAndLoss(yday, yday, b);
  const lw = profitAndLoss(addDays(date, -7), addDays(date, -7), b);
  const cars = val(`SELECT COUNT(*) FROM visits WHERE date(entered_at) = ? AND status != 'cancelled' ${BR(b, 'branch_id')}`, [date]);
  const carsY = val(`SELECT COUNT(*) FROM visits WHERE date(entered_at) = ? AND status != 'cancelled' ${BR(b, 'branch_id')}`, [yday]);
  const invoices = val(`SELECT COUNT(*) FROM invoices WHERE status='issued' AND issued_at BETWEEN ? AND ? ${BR(b, 'branch_id')}`, [fromTs, toTs]);
  const avgTicket = invoices ? r3(pl.total.gross / invoices) : 0;
  const hourly = all(`SELECT CAST(strftime('%H', entered_at) AS INTEGER) h, COUNT(*) n FROM visits WHERE date(entered_at) = ? AND status != 'cancelled' ${BR(b, 'branch_id')} GROUP BY h`, [date]);
  const receivables = val(`SELECT COALESCE(SUM(total - paid),0) FROM invoices WHERE status='issued' ${BR(b, 'branch_id')}`);
  return {
    date, cars, carsY, invoices, avgTicket,
    gross: pl.total.gross, grossY: plY.total.gross, grossLW: lw.total.gross,
    revenue: pl.total.revenue, net: pl.total.net, margin: pl.total.margin, cost: pl.total.cost,
    vsYesterday: pct(pl.total.gross, plY.total.gross), vsLastWeek: pct(pl.total.gross, lw.total.gross),
    depts: pl.depts, hourly, receivables: r3(receivables), cash: expectedCash(date, b), discounts: pl.discounts, voids: pl.voids,
  };
}

/** Series of daily gross revenue */
export function dailySeries(days = 30, end = today(), b = null) {
  const from = addDays(end, -(days - 1));
  const rows = all(
    `SELECT date(i.issued_at) d, l.dept, SUM(l.line_total * (CASE WHEN i.subtotal > 0 THEN (i.subtotal - i.discount)/i.subtotal ELSE 1 END)) g
     FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
     WHERE i.status='issued' AND date(i.issued_at) BETWEEN ? AND ? ${BR(b, 'i.branch_id')} GROUP BY d, l.dept`,
    [from, end]
  );
  const cars = all(`SELECT date(entered_at) d, COUNT(*) n FROM visits WHERE date(entered_at) BETWEEN ? AND ? AND status!='cancelled' ${BR(b, 'branch_id')} GROUP BY d`, [from, end]);
  const out = [];
  for (let i = 0; i < days; i++) {
    const d = addDays(from, i);
    const byDept = {};
    rows.filter((r) => r.d === d).forEach((r) => (byDept[r.dept] = r3(r.g)));
    out.push({ date: d, total: r3(Object.values(byDept).reduce((s, v) => s + v, 0)), byDept, cars: cars.find((c) => c.d === d)?.n || 0 });
  }
  return out;
}

/** Hour-of-day traffic profile for a weekday based on the last N weeks */
export function trafficForecast(date = today(), weeks = 6, b = null) {
  const dow = new Date(date + 'T12:00:00').getDay(); // 0 = Sunday
  const from = addDays(date, -7 * weeks);
  const rows = all(
    `SELECT CAST(strftime('%H', entered_at) AS INTEGER) h, COUNT(*) n FROM visits
     WHERE date(entered_at) >= ? AND date(entered_at) < ? AND CAST(strftime('%w', entered_at) AS INTEGER) = ? AND status != 'cancelled' ${BR(b, 'branch_id')} GROUP BY h`,
    [from, date, dow]
  );
  const nDays = val(`SELECT COUNT(DISTINCT date(entered_at)) FROM visits WHERE date(entered_at) >= ? AND date(entered_at) < ? AND CAST(strftime('%w', entered_at) AS INTEGER) = ? ${BR(b, 'branch_id')}`, [from, date, dow]) || 1;
  const hours = [];
  for (let h = 7; h <= 23; h++) hours.push({ h, avg: r3((rows.find((r) => r.h === h)?.n || 0) / nDays) });
  const expectedCars = r3(hours.reduce((s, x) => s + x.avg, 0));
  let best = { start: 0, sum: -1 };
  for (let i = 0; i + 2 < hours.length; i++) {
    const s = hours[i].avg + hours[i + 1].avg + hours[i + 2].avg;
    if (s > best.sum) best = { start: hours[i].h, sum: s };
  }
  return { dow, hours, expectedCars, peak: { from: best.start, to: best.start + 3, cars: r3(best.sum) }, basedOnDays: nDays };
}

/** Worker productivity over a period */
export function workerStats(fromTs, toTs, b = null) {
  return all(
    `SELECT e.id, e.name, e.dept, e.base_salary, e.branch_id, COUNT(l.id) jobs, SUM(l.line_total) gross, AVG(l.duration_min) avg_min,
            SUM(l.duration_min) total_min, AVG(CASE WHEN s.est_minutes > 0 AND l.duration_min IS NOT NULL THEN l.duration_min * 1.0 / s.est_minutes END) speed_ratio
     FROM employees e LEFT JOIN invoice_lines l ON l.worker_id = e.id
       AND l.invoice_id IN (SELECT id FROM invoices WHERE status='issued' AND issued_at BETWEEN ? AND ?)
     LEFT JOIN services s ON s.id = l.service_id
     WHERE e.active = 1 ${BR(b, 'e.branch_id')} GROUP BY e.id ORDER BY gross DESC NULLS LAST`,
    [fromTs, toTs]
  ).map((w) => ({ ...w, gross: r3(w.gross || 0), avg_min: w.avg_min ? r3(w.avg_min) : null, total_min: r3(w.total_min || 0), speed_ratio: w.speed_ratio ? r3(w.speed_ratio) : null }));
}

/** Consumption rate & stock-out forecast for every item */
export function stockForecast(windowDays = 14, b = null) {
  const from = addDays(today(), -windowDays) + ' 00:00:00';
  const usage = new Map(all(`SELECT m.item_id, -SUM(m.qty) used FROM stock_moves m JOIN items i ON i.id = m.item_id WHERE m.type IN ('sale','consume') AND m.created_at >= ? ${BR(b, 'i.branch_id')} GROUP BY m.item_id`, [from]).map((u) => [u.item_id, u.used]));
  const lastMove = new Map(all(`SELECT m.item_id, MAX(m.created_at) last FROM stock_moves m JOIN items i ON i.id = m.item_id WHERE m.type IN ('sale','consume') ${BR(b, 'i.branch_id')} GROUP BY m.item_id`).map((u) => [u.item_id, u.last]));
  return all(`SELECT i.*, s.name supplier_name FROM items i LEFT JOIN suppliers s ON s.id = i.supplier_id WHERE i.active = 1 ${BR(b, 'i.branch_id')}`).map((it) => {
    const used = usage.get(it.id) || 0;
    const perDay = r3(used / windowDays);
    const daysLeft = perDay > 0 ? r3(it.qty / perDay) : null;
    const last = lastMove.get(it.id) || null;
    const idleDays = last ? Math.max(0, Math.floor((Date.now() - new Date(last.replace(' ', 'T'))) / 864e5)) : null;
    const suggest = perDay > 0 ? Math.max(0, Math.ceil(perDay * 21 + it.reorder_level - it.qty)) : it.qty <= it.reorder_level ? Math.ceil(it.reorder_level * 2 - it.qty) : 0;
    return {
      id: it.id, branch_id: it.branch_id, name: it.name, dept: it.dept, category: it.category, unit: it.unit, qty: it.qty, cost: it.cost, price: it.price,
      reorder_level: it.reorder_level, supplier_id: it.supplier_id, supplier_name: it.supplier_name,
      perDay, daysLeft, idleDays, lastMove: last, stockValue: r3(it.qty * it.cost), suggest,
      status: it.qty <= 0 ? 'out' : daysLeft != null && daysLeft <= 3 ? 'critical' : it.qty <= it.reorder_level ? 'low' : idleDays == null || idleDays > 45 ? 'stale' : 'ok',
    };
  });
}

/** Week-over-week sales by department */
export function weekOverWeek(end = today(), b = null) {
  const thisFrom = addDays(end, -6), lastFrom = addDays(end, -13), lastTo = addDays(end, -7);
  const a = deptRevenue(thisFrom + ' 00:00:00', end + ' 23:59:59', b);
  const p = deptRevenue(lastFrom + ' 00:00:00', lastTo + ' 23:59:59', b);
  return DEPTS(b).map((d) => ({ ...d, thisWeek: a[d.code]?.gross || 0, lastWeek: p[d.code]?.gross || 0, change: pct(a[d.code]?.gross || 0, p[d.code]?.gross || 0) }));
}

/** edit distance between two plates (a misread is usually one wrong, missing or extra digit) */
export function plateDistance(a, b) {
  a = String(a || ''); b = String(b || '');
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

/** Camera vs invoice reconciliation for a day */
export function cameraReconciliation(date = today(), b = null) {
  const dedupe = getSetting('cameras').dedupe_minutes || 30;
  const events = all(`SELECT * FROM camera_events WHERE date(at) = ? AND direction = 'in' AND COALESCE(zone, 'gate') = 'gate' ${BR(b, 'branch_id')} ORDER BY at`, [date]); // station cameras (wash bay…) are not centre entries
  const entries = [];
  for (const e of events) {
    const prev = entries.find((x) => e.plate && x.plate === e.plate && x.branch_id === e.branch_id && (new Date(e.at.replace(' ', 'T')) - new Date(x.at.replace(' ', 'T'))) / 60000 < dedupe);
    if (!prev) entries.push(e);
  }
  const issued = all(
    `SELECT i.id, i.number, i.total, i.branch_id, v.plate, i.issued_at FROM invoices i LEFT JOIN vehicles v ON v.id = i.vehicle_id
     WHERE i.status = 'issued' AND i.visit_id IS NOT NULL AND date(i.issued_at) = ? ${BR(b, 'i.branch_id')}`, [date]
  );
  // matching also accepts invoices issued after midnight for cars that came in late (until 06:00 next day)
  const matchable = all(
    `SELECT i.number, i.branch_id, v.plate FROM invoices i LEFT JOIN vehicles v ON v.id = i.vehicle_id
     WHERE i.status = 'issued' AND i.visit_id IS NOT NULL AND i.issued_at BETWEEN ? AND ? ${BR(b, 'i.branch_id')}`, [date + ' 00:00:00', addDays(date, 1) + ' 06:00:00']
  );
  const visits = all(`SELECT id, plate, status, source, branch_id FROM visits WHERE date(entered_at) = ? ${BR(b, 'branch_id')}`, [date]);
  const invoiced = new Set(matchable.map((i) => i.branch_id + '|' + i.plate));
  const seen = new Set(entries.filter((e) => e.plate).map((e) => e.branch_id + '|' + e.plate));
  // invoiced cars the camera never "saw" under their real plate — the likely true identity of a misread
  const orphanInv = matchable.filter((i) => i.plate && !seen.has(i.branch_id + '|' + i.plate));
  const unmatched = entries.filter((e) => e.plate && !invoiced.has(e.branch_id + '|' + e.plate)).map((e) => {
    const visit = visits.find((v) => v.plate === e.plate && v.branch_id === e.branch_id);
    const near = orphanInv.filter((i) => i.branch_id === e.branch_id && plateDistance(i.plate, e.plate) <= 1);
    return { ...e, visit_status: visit?.status || null, likely: near.length === 1 ? { plate: near[0].plate, invoice: near[0].number } : null };
  });
  return {
    date, cameraEntries: entries.length, rawEvents: events.length, invoices: issued.length, visits: visits.length,
    anonymous: entries.filter((e) => !e.plate).length, gap: entries.length - issued.length, unmatched,
    pending: unmatched.filter((u) => !['explained', 'violation'].includes(u.review_status)).length,
    likelyMisreads: unmatched.filter((u) => u.likely && !['explained', 'violation'].includes(u.review_status)).length,
    violations: unmatched.filter((u) => u.review_status === 'violation').length,
  };
}

/** Anomalies for the monitoring agent */
export function anomalies(fromTs, toTs, b = null) {
  const voidsByUser = all(
    `SELECT u.name, COUNT(*) n, SUM(i.total) t FROM invoices i JOIN users u ON u.id = i.voided_by
     WHERE i.status='void' AND i.voided_at BETWEEN ? AND ? ${BR(b, 'i.branch_id')} GROUP BY u.id ORDER BY n DESC`, [fromTs, toTs]
  );
  const threshold = getSetting('alerts').discount_pct || 15;
  const bigDiscounts = all(
    `SELECT i.number, i.subtotal, i.discount, u.name issued_by, i.issued_at FROM invoices i LEFT JOIN users u ON u.id = i.issued_by
     WHERE i.status='issued' AND i.issued_at BETWEEN ? AND ? AND i.subtotal > 0 AND i.discount * 100.0 / i.subtotal >= ? ${BR(b, 'i.branch_id')}
     ORDER BY i.discount DESC LIMIT 20`, [fromTs, toTs, threshold]
  );
  const deletedLines = all(`SELECT user_name, COUNT(*) n FROM audit_log WHERE action='delete' AND entity IN ('invoice_line','invoice') AND at BETWEEN ? AND ? ${BR(b, 'branch_id')} GROUP BY user_name ORDER BY n DESC`, [fromTs, toTs]);
  const afterHours = all(
    `SELECT user_name, action, summary, at FROM audit_log WHERE at BETWEEN ? AND ? ${BR(b, 'branch_id')}
       AND action IN ('void','delete','adjust') AND (CAST(strftime('%H', at) AS INTEGER) >= 23 OR CAST(strftime('%H', at) AS INTEGER) < 7)
     ORDER BY at DESC LIMIT 20`, [fromTs, toTs]
  );
  const adjustments = all(
    `SELECT i.name, m.qty, m.note, m.created_at, u.name user_name, ROUND(m.qty * i.cost, 3) value FROM stock_moves m JOIN items i ON i.id = m.item_id
     LEFT JOIN users u ON u.id = m.user_id WHERE m.type='adjust' AND m.qty < 0 AND m.created_at BETWEEN ? AND ? ${BR(b, 'i.branch_id')} ORDER BY value LIMIT 20`, [fromTs, toTs]
  );
  const closings = all(`SELECT * FROM cash_closings WHERE created_at BETWEEN ? AND ? AND ABS(difference) > 0.0005 ${BR(b, 'branch_id')} ORDER BY created_at DESC`, [fromTs, toTs]);
  const unbilledExits = all(`SELECT plate, entered_at, exited_at FROM visits WHERE status='left_unbilled' AND entered_at BETWEEN ? AND ? ${BR(b, 'branch_id')}`, [fromTs, toTs]);
  return { voidsByUser, bigDiscounts, deletedLines, afterHours, adjustments, closings, unbilledExits };
}

/** Customer insights: lapsed customers, cross-sell, vehicle mix */
export function customerInsights(b = null) {
  const lapsed = all(
    `SELECT c.id, c.name, c.phone, MAX(i.issued_at) last, COUNT(i.id) visits, SUM(i.total) spent FROM customers c JOIN invoices i ON i.customer_id = c.id
     WHERE i.status='issued' AND c.phone IS NOT NULL ${BR(b, 'c.branch_id')} GROUP BY c.id HAVING last < ? AND visits >= 2 ORDER BY spent DESC LIMIT 50`,
    [addDays(today(), -45)]
  );
  const deptsPerInvoice = one(
    `SELECT AVG(n) avg, SUM(CASE WHEN n >= 2 THEN 1 ELSE 0 END) * 100.0 / COUNT(*) multi FROM (
       SELECT i.id, COUNT(DISTINCT l.dept) n FROM invoices i JOIN invoice_lines l ON l.invoice_id = i.id
       WHERE i.status='issued' AND i.issued_at >= ? ${BR(b, 'i.branch_id')} GROUP BY i.id)`, [addDays(today(), -30)]
  );
  const mix = all(`SELECT size_class, COUNT(*) n FROM vehicles WHERE 1=1 ${BR(b, 'branch_id')} GROUP BY size_class ORDER BY n DESC`);
  const makes = all(`SELECT make, COUNT(*) n FROM vehicles WHERE make IS NOT NULL ${BR(b, 'branch_id')} GROUP BY make ORDER BY n DESC LIMIT 8`);
  return { lapsed, crossSell: { avgDepts: r3(deptsPerInvoice?.avg || 0), multiPct: r3(deptsPerInvoice?.multi || 0) }, mix, makes };
}

/** Group view: one row per branch with today's and period KPIs */
export function branchComparison(branches, from, to) {
  return branches.map((br) => {
    const k = dayKpis(today(), br.id);
    const pl = profitAndLoss(from, to, br.id);
    const stock = stockForecast(14, br.id);
    const cam = cameraReconciliation(today(), br.id);
    return {
      id: br.id, code: br.code, name: br.name, short_name: br.short_name, color: br.color,
      today: { gross: k.gross, net: k.net, cars: k.cars, invoices: k.invoices, vsYesterday: k.vsYesterday, cashExpected: k.cash.expected },
      period: { gross: pl.total.gross, revenue: pl.total.revenue, net: pl.total.net, margin: pl.total.margin, depts: pl.depts.map((d) => ({ code: d.code, gross: d.gross, net: d.net })) },
      cafe: one(`SELECT COALESCE(SUM(gross),0) today FROM external_sales WHERE system='cafe' AND branch_id = ? AND date = ?`, [br.id, today()]).today,
      receivables: k.receivables, openNow: val(`SELECT COUNT(*) FROM visits WHERE status='open' AND branch_id = ?`, [br.id]),
      alerts: { stock: stock.filter((s) => ['out', 'critical'].includes(s.status)).length, camera: cam.pending, cash: val(`SELECT COUNT(*) FROM cash_closings WHERE status='needs_review' AND branch_id = ?`, [br.id]) },
      series: dailySeries(Math.min(60, Math.round((new Date(to) - new Date(from)) / 864e5) + 1), to, br.id).map((s) => ({ date: s.date, total: s.total })),
    };
  });
}

/** Back-test of the traffic forecast: forecast each of the last N days with only the data before it, compare with reality */
export function forecastAccuracy(end = today(), b = null, days = 14) {
  const rows = [];
  for (let i = 1; i <= days; i++) {
    const d = addDays(end, -i);
    const actual = val(`SELECT COUNT(*) FROM visits WHERE date(entered_at) = ? AND status != 'cancelled' ${BR(b, 'branch_id')}`, [d]);
    const f = trafficForecast(d, 6, b);
    if (!f.basedOnDays || !actual) continue;
    rows.push({ date: d, forecast: Math.round(f.expectedCars), actual, errorPct: r3((Math.abs(f.expectedCars - actual) / actual) * 100) });
  }
  const mape = rows.length ? r3(rows.reduce((a, r) => a + r.errorPct, 0) / rows.length) : null;
  return { days: rows.length, mape, accuracy: mape == null ? null : r3(Math.max(0, 100 - mape)), rows: rows.reverse() };
}
