// Department users see only their own department. Run with the server up after `DEMO_BRANCHES=3 npm run seed:demo` (needs the multi-branch demo).
const BASE = process.env.BASE || 'http://localhost:4100';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };
async function session(username, password = 'Rashed@2026') {
  const r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
  const { token, error } = await r.json();
  if (!token) throw new Error(username + ': ' + error);
  return (path, { method = 'GET', body } = {}) => fetch(BASE + '/api' + path, {
    method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  }).then(async (res) => ({ status: res.status, data: await res.json().catch(() => null) }));
}
const admin = await session('admin');
const DEPTS = ['wash', 'tires', 'oil', 'electric', 'accessories'];

console.log('1) every department has its own login, limited to that department');
for (const d of DEPTS) {
  const s = await session(d);
  const me = (await s('/auth/me')).data;
  const u = me.user || me;
  ok(JSON.stringify(u.depts) === JSON.stringify([d]) && u.roleName === 'مدير قسم', `${d}: department manager of ${d} only`);
  for (const [p, label] of [['/dashboard', 'company dashboard'], ['/invoices', 'all invoices'], ['/customers', 'customers'], ['/cameras/devices', 'cameras'], ['/departments/' + DEPTS.find((x) => x !== d) + '/stats', 'another department']])
    ok((await s(p)).status === 403, `${d}: no ${label}`);
  ok((await s('/departments/' + d + '/stats')).status === 200, `${d}: own department performance`);
  const items = (await s('/items')).data;
  ok(items.length > 0 && items.every((i) => i.dept === d), `${d}: stock list has only ${d} items (${items.length})`);
  const moves = (await s('/stock-moves')).data;
  ok(moves.every((m) => m.dept === d), `${d}: stock moves of ${d} only`);
  const emps = (await s('/employees')).data;
  ok(emps.length > 0 && emps.every((e) => e.dept === d), `${d}: team list is ${d} staff only`);
  const purchases = (await s('/purchases')).data;
  ok(purchases.every((p) => p.lines.every((l) => l.dept === d)), `${d}: purchase orders show only ${d} lines`);
  const search = (await s('/search?q=10')).data;
  ok(!search.customers.length && search.vehicles.every((v) => !('customer_phone' in v)), `${d}: search finds plates, no customer details`);
}

console.log('2) job card: own lines only, no totals or payment of other departments');
const acc = await session('accessories');
const cars = (await acc('/my/cars')).data;
ok(Array.isArray(cars) && cars.length > 0, `cars inside now listed (${cars.length})`);
// a car whose job card has another department's work
let target = null;
for (const c of cars) {
  const full = (await admin('/invoices/' + c.invoice_id)).data;
  if (full.lines.some((l) => l.dept !== 'accessories')) { target = full; break; }
}
ok(!!target, 'found a car with other departments on its job card');
const view = (await acc('/invoices/' + target.id)).data;
ok(view.dept_view === true && view.lines.every((l) => l.dept === 'accessories'), 'accessories sees only accessories lines');
ok(view.customer_phone == null && view.payments.length === 0, 'no customer phone, no payments');
ok(view.total === Math.round(view.lines.reduce((a, l) => a + l.line_total, 0) * 1000) / 1000, 'total = its own lines only');
ok((await acc('/invoices/' + target.id + '/issue', { method: 'POST', body: { payment_method: 'cash' } })).status === 403, 'cannot issue a job card that has other departments');
ok((await acc('/invoices/' + target.id, { method: 'DELETE' })).status === 403, 'cannot cancel a job card that has other departments');
ok((await acc('/invoices/' + target.id + '/lines', { method: 'POST', body: { dept: 'wash', entries: [{ kind: 'labor', description: 'x', unit_price: 1, qty: 1 }] } })).status === 403, 'cannot add work to another department');

console.log('3) branch managers keep the whole branch');
const br = await session('khalda_mgr');
const bme = (await br('/auth/me')).data;
ok((bme.user || bme).roleName === 'مدير فرع', 'khalda_mgr is a branch manager');
ok((await br('/dashboard')).status === 200 && (await br('/invoices')).status === 200, 'branch manager sees the branch dashboard and invoices');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
