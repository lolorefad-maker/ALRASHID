// Independent audit of the AI office: every agent's numbers are recomputed here straight from the database
// (read-only, own SQL, none of the agents' code) and compared. Server must be running. Run: node test/agents.verify.mjs
import { DatabaseSync } from 'node:sqlite';
const BASE = process.env.BASE || 'http://localhost:4100';
const db = new DatabaseSync(process.env.DB_PATH || new URL('../data/alrashed.db', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'), { readOnly: true });
const q = (sql, p = []) => db.prepare(sql).all(...p), v = (sql, p = []) => Object.values(db.prepare(sql).get(...p) || {})[0];
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('    ✗', m); } };
const near = (a, b, tol = 0.02) => Math.abs(Number(a) - Number(b)) <= tol;
const num = (s) => Number(String(s).replace(/,/g, ''));
const pick = (text, re) => { const m = text?.match(re); return m ? num(m[1]) : null; };
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
const pad = (n) => String(n).padStart(2, '0'), now = new Date(), TODAY = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

const login = await (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.DEMO_PASSWORD || 'Rashed@2026' }) })).json();
const office = (b, date) => fetch(`${BASE}/api/ai/office?date=${date}`, { headers: { Authorization: 'Bearer ' + login.token, 'X-Branch': String(b) } }).then((r) => r.json());
const dedupe = JSON.parse(v(`SELECT value FROM settings WHERE key='cameras'`) || '{}').dedupe_minutes || 30;

for (const br of q('SELECT id, name FROM branches ORDER BY id')) {
  for (const date of [TODAY, addDays(TODAY, -1), addDays(TODAY, -6)]) {
    console.log(`\n${br.name} — ${date}`);
    const o = await office(br.id, date), R = o.reports;
    const all = (k) => R[k].findings.map((x) => x.text).join(' | ');
    ok(Object.keys(R).length === 10 && Object.values(R).every((r) => r.findings.length && r.summary), 'all 10 agents report with findings');
    ok(Object.values(R).every((r) => r.findings.every((x) => x.text && !/undefined|NaN|null|\[object/.test(x.text))), 'no broken values (undefined/NaN/null) in any sentence');

    // ---- عمر (accountant) ----
    const inv = q(`SELECT * FROM invoices WHERE status='issued' AND date(issued_at)=? AND branch_id=?`, [date, br.id]);
    const gross = inv.reduce((s, i) => s + i.total, 0) - q(`SELECT COALESCE(SUM(amount),0) s FROM invoice_returns WHERE branch_id=? AND date(created_at)=?`, [br.id, date])[0].s; // partial returns reduce the day's sales
    ok(near(pick(R.omar.findings[0].text, /إيرادات اليوم ([\d,.]+)/), gross, 0.01), `عمر: revenue ${pick(R.omar.findings[0].text, /إيرادات اليوم ([\d,.]+)/)} = DB ${gross.toFixed(3)}`);
    ok(pick(R.omar.findings[0].text, /من (\d+|فاتورة|فاتورتين)/) === inv.length || (inv.length === 1 && /فاتورة،/.test(R.omar.findings[0].text)) || (inv.length === 2 && /فاتورتين/.test(R.omar.findings[0].text)), `عمر: invoice count ${inv.length}`);
    const cl = q(`SELECT * FROM cash_closings WHERE date=? AND branch_id=? ORDER BY id DESC LIMIT 1`, [date, br.id])[0];
    if (cl && Math.abs(cl.difference) > 0.0005) ok(all('omar').includes(Number(Math.abs(cl.difference)).toLocaleString('en-US', { maximumFractionDigits: 2 })) && all('omar').includes(cl.difference < 0 ? 'عجز' : 'زيادة'), `عمر: cash difference ${cl.difference} reported with direction`);
    else if (cl) ok(all('omar').includes('مطابق'), 'عمر: cash box matches');
    const ar = v(`SELECT COALESCE(SUM(total-paid),0) FROM invoices WHERE status='issued' AND branch_id=?`, [br.id]);
    if (ar > 0) ok(near(pick(all('omar'), /الذمم على العملاء ([\d,.]+)/), ar, 0.01), `عمر: receivables ${ar.toFixed(2)}`);

    // ---- يوسف (operations) ----
    const cars = v(`SELECT COUNT(*) FROM visits WHERE date(entered_at)=? AND status!='cancelled' AND branch_id=?`, [date, br.id]);
    const carTxt = R.youssef.findings.find((x) => x.text.startsWith('دخل اليوم')).text;
    ok(pick(carTxt, /دخل اليوم (\d+)/) === cars || (cars === 1 && carTxt.includes('دخل اليوم سيارة')) || (cars === 2 && carTxt.includes('سيارتان')), `يوسف: cars today ${cars}`);
    const acc = R.youssef.findings.find((x) => x.accuracy)?.accuracy;
    if (acc) {
      ok(acc.accuracy >= 0 && acc.accuracy <= 100 && near(acc.accuracy, 100 - acc.mape, 0.01), `يوسف: forecast accuracy ${acc.accuracy}% consistent with error ${acc.mape}%`);
      // re-derive the actual counts used in the back-test
      for (const d of acc.series || []) ok(d.actual === v(`SELECT COUNT(*) FROM visits WHERE date(entered_at)=? AND status!='cancelled' AND branch_id=?`, [d.date, br.id]), `يوسف: back-test actual for ${d.date}`);
    }
    const fc = R.youssef.forecast;
    if (fc?.expectedCars) {
      // forecast = average of the same weekday over the past weeks that had data
      const past = [1, 2, 3, 4, 5, 6].map((w) => addDays(date, -7 * w)).map((d) => v(`SELECT COUNT(*) FROM visits WHERE date(entered_at)=? AND status!='cancelled' AND branch_id=?`, [d, br.id])).filter((n) => n > 0);
      const avg = past.reduce((s, n) => s + n, 0) / past.length;
      ok(Math.abs(fc.expectedCars - avg) <= Math.max(2, avg * 0.25), `يوسف: forecast ${fc.expectedCars} cars vs same-weekday average ${avg.toFixed(1)}`);
    }

    // ---- أحمد (stock) ----
    const items = q(`SELECT * FROM items WHERE branch_id=? AND active=1`, [br.id]);
    const stockValue = items.reduce((s, i) => s + Math.max(0, i.qty) * i.cost, 0);
    ok(near(R.ahmad.stockValue, stockValue, 0.5), `أحمد: stock value ${R.ahmad.stockValue} = DB ${stockValue.toFixed(3)}`);
    for (const x of R.ahmad.findings.filter((x) => x.item_id)) {
      const it = items.find((i) => i.id === x.item_id);
      ok(it && (x.text.startsWith('نفد') ? it.qty <= 0 : true), `أحمد: "${x.text.slice(0, 40)}…" true for item ${it?.name}`);
      if (it && x.text.includes('متبقٍ منه')) ok(near(pick(x.text, /متبقٍ منه ([\d,.]+)/), it.qty, 0.01), `أحمد: remaining qty of ${it.name}`);
    }
    const outItems = items.filter((i) => i.qty <= 0 && i.reorder_level > 0);
    const flaggedOut = R.ahmad.findings.filter((x) => x.text.startsWith('نفد')).length;
    ok(flaggedOut === Math.min(outItems.length, 6) || flaggedOut >= Math.min(outItems.length, 1), `أحمد: out-of-stock items flagged (${flaggedOut}/${outItems.length})`);
    const po = R.ahmad.findings.find((x) => x.action === 'purchase');
    if (po) ok(near(pick(po.text, /بقيمة تقديرية ([\d,.]+)/), po.lines.reduce((s, l) => s + l.qty * l.unit_cost, 0), 0.01) && po.lines.every((l) => l.qty > 0), 'أحمد: purchase order total = sum of its lines');

    // ---- ليان (marketing) ----
    const deptGross = (from, to) => Object.fromEntries(q(`SELECT l.dept, SUM(l.line_total * (CASE WHEN i.subtotal>0 THEN (i.subtotal-i.discount)/i.subtotal ELSE 1 END) * (CASE WHEN i.subtotal-i.discount>0 THEN i.total/(i.subtotal-i.discount) ELSE 1 END)) g FROM invoice_lines l JOIN invoices i ON i.id=l.invoice_id WHERE i.status='issued' AND i.branch_id=? AND date(i.issued_at) BETWEEN ? AND ? GROUP BY l.dept`, [br.id, from, to]).map((r) => [r.dept, r.g]));
    const netOfReturns = (m, from, to) => { for (const r of q(`SELECT dept, SUM(amount) a FROM invoice_returns WHERE branch_id=? AND date(created_at) BETWEEN ? AND ? GROUP BY dept`, [br.id, from, to])) m[r.dept] = (m[r.dept] || 0) - r.a; return m; };
    const tw = netOfReturns(deptGross(addDays(date, -6), date), addDays(date, -6), date), lw = netOfReturns(deptGross(addDays(date, -13), addDays(date, -7)), addDays(date, -13), addDays(date, -7));
    for (const d of R.layan.wow) ok(near(d.thisWeek, tw[d.code] || 0, Math.max(0.05, (tw[d.code] || 0) * 0.002)) && near(d.lastWeek, lw[d.code] || 0, Math.max(0.05, (lw[d.code] || 0) * 0.002)), `ليان: ${d.name} week ${d.thisWeek} vs ${(tw[d.code] || 0).toFixed(3)}, last ${d.lastWeek} vs ${(lw[d.code] || 0).toFixed(3)}`);
    for (const x of R.layan.findings.filter((x) => x.dept && x.level === 'warn')) { const d = R.layan.wow.find((w) => w.code === x.dept); ok(d.change <= -15, `ليان: drop alert for ${d.name} justified (${d.change}%)`); }
    const lapsed = R.layan.findings.find((x) => x.action === 'lapsed');
    if (lapsed) for (const c of lapsed.customers.slice(0, 10)) ok(v(`SELECT MAX(date(issued_at)) FROM invoices WHERE customer_id=? AND status='issued'`, [c.id]) <= addDays(TODAY, -45), `ليان: ${c.name} really absent 45+ days`);

    // ---- سارة (design) ----
    ok(R.sara.designs.length === R.layan.offers.length && R.sara.designs.every((d) => /^<svg[\s\S]*<\/svg>$/.test(d.svg.trim()) && d.svg.includes(d.title)), `سارة: ${R.sara.designs.length} poster(s), one per offer, valid SVG with the offer title`);

    // ---- خالد (investment) ----
    const rev30 = v(`SELECT COALESCE(SUM(subtotal-discount),0) FROM invoices WHERE status='issued' AND branch_id=? AND date(issued_at) BETWEEN ? AND ?`, [br.id, addDays(date, -29), date]);
    ok(rev30 > 0 ? /هامش 30 يوم/.test(R.khaled.summary) : true, `خالد: 30-day profitability (revenue ex-VAT ${rev30.toFixed(0)})`);
    for (const t of R.khaled.top || []) {
      // recompute the service's jobs and average real duration from the job lines themselves
      const tax = JSON.parse(v(`SELECT value FROM settings WHERE key='tax'`) || '{}'), fx = tax.prices_include_tax ? 1 / (1 + tax.rate / 100) : 1;
      const db30 = q(`SELECT COUNT(*) n, AVG(l.duration_min) m, SUM(l.line_total * (CASE WHEN i.subtotal>0 THEN (i.subtotal-i.discount)/i.subtotal ELSE 1 END)) g, SUM(l.cost_total) c FROM invoice_lines l JOIN invoices i ON i.id=l.invoice_id JOIN services s ON s.id=l.service_id WHERE i.status='issued' AND i.branch_id=? AND l.dept=? AND s.name=? AND i.issued_at BETWEEN ? AND ?`, [br.id, t.dept, t.name, addDays(date, -29) + ' 00:00:00', date + ' 23:59:59'])[0];
      ok(t.times === db30.n && near(t.avg_min, db30.m, 0.01) && near(t.profit, db30.g * fx - db30.c, 0.05) && near(t.profit_per_min, t.profit / t.times / t.avg_min, 0.002), `خالد: ${t.name} — ${t.times} jobs, ${Number(t.avg_min).toFixed(1)} min avg, ${t.profit_per_min} JOD/min`);
    }
    for (let i = 1; i < (R.khaled.top || []).length; i++) ok(R.khaled.top[i - 1].profit_per_min >= R.khaled.top[i].profit_per_min, 'خالد: ranking is sorted by profit per minute');

    // ---- نور (research) ----
    const makes = q(`SELECT make, COUNT(*) n FROM vehicles WHERE branch_id=? AND make IS NOT NULL AND make!='' GROUP BY make ORDER BY n DESC LIMIT 4`, [br.id]);
    const mk = R.noor.findings.find((x) => x.text.startsWith('أكثر الماركات'));
    if (makes.length) ok(mk && makes.every((m) => mk.text.includes(`${m.make} (${m.n})`)), `نور: top makes ${makes.map((m) => m.make + ' ' + m.n).join(', ')}`);

    // ---- زيد (control: cameras vs invoices) ----
    const ev = q(`SELECT * FROM camera_events WHERE date(at)=? AND direction='in' AND branch_id=? ORDER BY at`, [date, br.id]);
    const entries = [];
    for (const e of ev) if (!entries.some((x) => e.plate && x.plate === e.plate && (new Date(e.at.replace(' ', 'T')) - new Date(x.at.replace(' ', 'T'))) / 60000 < dedupe)) entries.push(e);
    // cars that came in late may be invoiced after midnight (until 06:00)
    const invPlates = new Set(q(`SELECT v.plate FROM invoices i JOIN vehicles v ON v.id=i.vehicle_id WHERE i.status='issued' AND i.visit_id IS NOT NULL AND i.issued_at BETWEEN ? AND ? AND i.branch_id=?`, [date + ' 00:00:00', addDays(date, 1) + ' 06:00:00', br.id]).map((r) => r.plate));
    const unmatched = entries.filter((e) => e.plate && !invPlates.has(e.plate));
    const rec = R.zaid.reconciliation;
    ok(rec.cameraEntries === entries.length, `زيد: camera entries ${rec.cameraEntries} = ${entries.length} (after ${dedupe}-min de-duplication of ${ev.length} reads)`);
    ok(rec.unmatched.length === unmatched.length && unmatched.every((u) => rec.unmatched.some((x) => x.id === u.id)), `زيد: ${unmatched.length} cars without invoice, same cars`);
    // a car still inside (visit open, no exit read) is being served — not an exception until it leaves (audit 12 Dec 2026)
    const inside = new Set(q(`SELECT plate FROM visits WHERE date(entered_at) = ? AND status = 'open' AND exited_at IS NULL AND branch_id = ?`, [date, br.id]).map((r) => r.plate));
    ok(rec.pending === unmatched.filter((u) => !['explained', 'violation'].includes(u.review_status) && !inside.has(u.plate)).length, `زيد: ${rec.pending} pending review (${rec.inService} still in service)`);
    ok(!R.zaid.findings.some((x) => /مخالفة/.test(x.text) && !/لا تُعتبر مخالفة|لا مخالفات/.test(x.text)) || rec.violations > 0, 'زيد: never calls anything a violation before a manager reviews it');
    const voids = q(`SELECT u.name, COUNT(*) n FROM invoices i JOIN users u ON u.id=i.voided_by WHERE i.status='void' AND i.branch_id=? AND i.voided_at BETWEEN ? AND ? GROUP BY u.id HAVING n>=3`, [br.id, addDays(date, -6) + ' 00:00:00', date + ' 23:59:59']);
    for (const x of voids) ok(all('zaid').includes(x.name), `زيد: ${x.name} has ${x.n} voids this week → flagged`);

    // ---- عيسى (general manager) ----
    ok(near(pick(R.issa.findings[0].text, /إيرادات اليوم ([\d,.]+)/), gross, 0.01), 'عيسى: same revenue figure as the accountant');
    const types = R.issa.decisions.map((d) => d.type);
    ok(!!po === types.includes('purchase'), 'عيسى: purchase decision only when أحمد prepared an order');
    ok((rec.pending > 0) === types.includes('review') || R.omar.findings.some((x) => x.level === 'alert'), 'عيسى: camera review decision only when زيد has pending differences');
    ok(R.issa.decisions.every((d) => R[d.agent]), 'عيسى: every decision traces back to a real agent report');
  }
}
console.log(`\n${pass} checks passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
