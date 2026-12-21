// Cross-check of the retention dashboard against raw SQL written independently (no shared helpers).
// node test/retention.sql-check.mjs   (read-only)
process.env.NO_SCHEDULER = '1';
const { DatabaseSync } = await import('node:sqlite');
const R = await import('../server/lib/retention.js');
const { today, addDays } = await import('../server/core/db.js');
const db = new DatabaseSync(process.env.DB_PATH || new URL('../data/alrashed.db', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'), { readOnly: true });
const q = (sql, ...a) => db.prepare(sql).all(...a);
const one = (sql, ...a) => db.prepare(sql).get(...a);
const day = today(), branch = 1;
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = typeof want === 'number' ? Math.abs((got ?? 0) - want) < 0.01 : JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++; console.log(`${ok ? '✓' : '✗'} ${name}: dashboard=${JSON.stringify(got)} sql=${JSON.stringify(want)}`); };
for (const [from, to] of [[addDays(day, -29), day], [addDays(day, -89), day], [addDays(day, -364), day]]) {
  console.log(`\n— period ${from} → ${to}`);
  const d = R.dashboard(branch, from, to, day);
  eq('customers', d.customers, one(`SELECT COUNT(*) n FROM customers WHERE branch_id=? AND merged_into IS NULL`, branch).n);
  const first = `SELECT c.id, MIN(i.issued_at) fv FROM customers c JOIN invoices i ON i.customer_id=c.id AND i.status='issued' WHERE c.branch_id=? AND c.merged_into IS NULL GROUP BY c.id`;
  eq('active (≥1 invoice)', d.active, q(first, branch).length);
  eq('new customers', d.new_customers, q(`SELECT * FROM (${first}) WHERE date(fv) BETWEEN ? AND ?`, branch, from, to).length);
  eq('returning customers', d.returning_customers, one(`SELECT COUNT(DISTINCT i.customer_id) n FROM invoices i JOIN (${first}) f ON f.id=i.customer_id WHERE i.branch_id=? AND i.status='issued' AND date(i.issued_at) BETWEEN ? AND ? AND date(f.fv) < ?`, branch, branch, from, to, from).n);
  const rev = one(`SELECT COALESCE(SUM(total),0) s, COUNT(*) n FROM invoices WHERE branch_id=? AND status='issued' AND date(issued_at) BETWEEN ? AND ?`, branch, from, to);
  eq('revenue', d.revenue, Math.round(rev.s * 1000) / 1000);
  eq('avg ticket', d.avg_ticket, rev.n ? Math.round((rev.s / rev.n) * 1000) / 1000 : 0);
  const rr = one(`SELECT COALESCE(SUM(i.total),0) s FROM invoices i JOIN (${first}) f ON f.id=i.customer_id WHERE i.branch_id=? AND i.status='issued' AND date(i.issued_at) BETWEEN ? AND ? AND date(f.fv) < ?`, branch, branch, from, to, from).s;
  eq('revenue from returning', d.revenue_returning, Math.round(rr * 1000) / 1000);
  for (const n of [30, 60, 90]) {
    const cohort = q(`SELECT * FROM (${first}) WHERE date(fv) <= ? AND date(fv) >= ?`, branch, addDays(day, -n), addDays(day, -365 - n));
    const back = cohort.filter((c) => one(`SELECT 1 x FROM invoices WHERE customer_id=? AND status='issued' AND date(issued_at) > date(?) AND date(issued_at) <= date(?, ?)`, c.id, c.fv, c.fv, `+${n} days`));
    eq(`${n}-day retention cohort/returned`, [d.retention[n].cohort, d.retention[n].returned], [cohort.length, back.length]);
  }
  const prev = q(`SELECT DISTINCT customer_id FROM invoices WHERE branch_id=? AND status='issued' AND customer_id IS NOT NULL AND date(issued_at) BETWEEN date(?, '-180 days') AND date(?, '-91 days')`, branch, day, day).map((x) => x.customer_id);
  const churned = prev.filter((id) => !one(`SELECT 1 x FROM invoices WHERE branch_id=? AND status='issued' AND customer_id=? AND date(issued_at) > date(?, '-91 days')`, branch, id, day)).length;
  eq('churn base/churned', [d.churn.base, d.churn.churned], [prev.length, churned]);
  const rem = one(`SELECT SUM(CASE WHEN holdout=0 AND status='sent' THEN 1 ELSE 0 END) sent, SUM(CASE WHEN holdout=0 AND status='sent' AND converted_at IS NOT NULL THEN 1 ELSE 0 END) conv, SUM(CASE WHEN holdout=1 THEN 1 ELSE 0 END) hold FROM retention_reminders WHERE branch_id=? AND date(created_at) BETWEEN ? AND ?`, branch, from, to);
  eq('reminders sent/converted/holdout', [d.reminders.sent, d.reminders.converted, d.reminders.holdout], [rem.sent || 0, rem.conv || 0, rem.hold || 0]);
  const red = one(`SELECT COALESCE(-SUM(points),0) p FROM loyalty_moves WHERE branch_id=? AND kind='redeem' AND date(created_at) BETWEEN ? AND ?`, branch, from, to).p;
  eq('points redeemed', d.rewards.points_redeemed, red);
  const segSum = Object.values(d.segments).reduce((a, b) => a + b, 0);
  console.log(`  segments: ${JSON.stringify(d.segments)} (sum ${segSum} of ${d.customers})`);
  const srcSum = d.by_source.reduce((a, s) => a + s.customers, 0);
  eq('new customers by source add up', srcSum, d.new_customers);
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
