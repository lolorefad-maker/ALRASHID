// What the entrance tells the owner (and the AI team): cars in / out, new vs returning, waiting, peak hours, who left without
// service, where customers come from, spend per customer and which departments a customer never tried.
import { all, one, round3, addDays, today } from '../core/db.js';
import { minutesBetween } from './util.js';
import { cameraReconciliation } from './analytics.js';
import { SOURCES } from './retention.js';

const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
const avg = (l) => (l.length ? round3(l.reduce((a, x) => a + x, 0) / l.length) : null);
export function gateReport(branch, from, to) {
  if (from > to) [from, to] = [to, from];
  const A = from + ' 00:00:00', Z = to + ' 23:59:59';
  const visits = all(`SELECT v.id, v.plate, v.vehicle_id, v.entered_at, v.exited_at, v.status, v.source, (SELECT MIN(l.started_at) FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE i.visit_id = v.id AND i.status != 'void') started,
      (SELECT COUNT(*) FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE i.visit_id = v.id AND i.status != 'void') lines, (SELECT COUNT(*) FROM invoices i WHERE i.visit_id = v.id AND i.status = 'issued') issued,
      EXISTS (SELECT 1 FROM visits p WHERE p.vehicle_id = v.vehicle_id AND p.id != v.id AND p.status != 'cancelled' AND p.entered_at < v.entered_at) came_before
    FROM visits v WHERE v.branch_id = ? AND v.status != 'cancelled' AND v.entered_at BETWEEN ? AND ? ORDER BY v.entered_at`, [branch, A, Z]);
  const unread = one(`SELECT COUNT(*) n FROM camera_events WHERE branch_id = ? AND direction = 'in' AND COALESCE(zone,'gate') = 'gate' AND visit_id IS NULL AND plate IS NULL AND review_status = 'auto' AND at BETWEEN ? AND ?`, [branch, A, Z]).n;
  const gone = visits.filter((v) => v.exited_at || ['closed', 'left_unbilled'].includes(v.status));
  const noService = gone.filter((v) => !v.issued && !v.lines), notBilled = gone.filter((v) => !v.issued && v.lines);
  const waits = visits.filter((v) => v.started).map((v) => minutesBetween(v.entered_at, v.started)).filter((m) => m >= 0 && m < 600);
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, cars: visits.filter((v) => Number(v.entered_at.slice(11, 13)) === h).length }));
  const top = [...hours].sort((a, b) => b.cars - a.cars)[0], days = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1);
  const ck = all('SELECT status, kind, seconds, source, decision FROM checkins WHERE branch_id = ? AND created_at BETWEEN ? AND ?', [branch, A, Z]);
  const times = ck.map((c) => c.seconds).filter((x) => x > 0).sort((a, b) => a - b);
  const src = all(`SELECT c.source, COUNT(DISTINCT c.id) customers, ROUND(SUM(i.total), 3) revenue FROM customers c JOIN invoices i ON i.customer_id = c.id AND i.status = 'issued' WHERE c.branch_id = ? AND c.source IS NOT NULL AND i.issued_at BETWEEN ? AND ? GROUP BY c.source ORDER BY customers DESC`, [branch, A, Z]);
  const spend = one(`SELECT COUNT(DISTINCT customer_id) n, SUM(total) t FROM invoices WHERE branch_id = ? AND status = 'issued' AND customer_id IS NOT NULL AND issued_at BETWEEN ? AND ?`, [branch, A, Z]);
  // cross-selling: customers of department A in the last 90 days who never bought from B
  const since = addDays(to, -89) + ' 00:00:00', depts = all(`SELECT code, name FROM departments WHERE active = 1 ORDER BY sort`), use = new Map();
  for (const x of all(`SELECT DISTINCT i.customer_id c, l.dept FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE i.branch_id = ? AND i.status = 'issued' AND i.customer_id IS NOT NULL AND i.issued_at BETWEEN ? AND ?`, [branch, since, Z])) (use.get(x.c) || use.set(x.c, new Set()).get(x.c)).add(x.dept);
  const cross = [];
  for (const a of depts) for (const b of depts) if (a.code !== b.code) {
    const base = [...use.values()].filter((s) => s.has(a.code)), both = base.filter((s) => s.has(b.code)).length;
    if (base.length >= 10 && base.length - both > 0) cross.push({ from: a.name, to: b.name, customers: base.length - both, already: both, share_pct: pct(both, base.length) });
  }
  const span = Math.min(days, 31), recon = [];
  for (let i = 0; i < span; i++) { const d = addDays(to, -i); if (d <= today()) { const r = cameraReconciliation(d, branch); recon.push({ date: d, entries: r.cameraEntries, invoices: r.invoices, to_review: r.pending, violations: r.violations }); } }
  return {
    from, to, days, entered: visits.length, unread, left: visits.filter((v) => v.exited_at).length, left_not_seen: gone.filter((v) => !v.exited_at).length,
    new_customers: visits.filter((v) => !v.came_before).length, returning: visits.filter((v) => v.came_before).length, returning_pct: pct(visits.filter((v) => v.came_before).length, visits.length),
    left_without_service: { count: noService.length, pct: pct(noService.length, visits.length), cars: noService.slice(-20).reverse().map((v) => ({ plate: v.plate, entered_at: v.entered_at, exited_at: v.exited_at, minutes: v.exited_at ? Math.round(minutesBetween(v.entered_at, v.exited_at)) : null })) },
    served_not_billed: { count: notBilled.length, cars: notBilled.slice(-20).reverse().map((v) => ({ plate: v.plate, entered_at: v.entered_at })), note: 'للمراجعة فقط — لا تُعتبر مخالفة قبل معرفة السبب' },
    wait: { avg_minutes: avg(waits), max_minutes: waits.length ? Math.round(Math.max(...waits)) : null, measured: waits.length }, hours, peak: top?.cars ? { hour: top.hour, cars_per_day: Math.round((top.cars / days) * 10) / 10 } : null,
    checkin: { count: ck.length, of_visits_pct: pct(ck.length, visits.length), median_seconds: times.length ? times[Math.floor(times.length / 2)] : null, within_15s_pct: pct(times.filter((x) => x <= 15).length, times.length), returning_one_tap: ck.filter((c) => c.kind === 'known').length, waiting_confirm: ck.filter((c) => c.status === 'done').length },
    sources: src.map((s) => ({ ...s, name: SOURCES[s.source] || s.source })), avg_spend_per_customer: spend.n ? round3(spend.t / spend.n) : null, cross_sell: cross.sort((a, b) => b.customers - a.customers).slice(0, 8),
    reconciliation: { days: recon, to_review: recon.reduce((a, r) => a + r.to_review, 0), confirmed_violations: recon.reduce((a, r) => a + r.violations, 0) },
  };
}
