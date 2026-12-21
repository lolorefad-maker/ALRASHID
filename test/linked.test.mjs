// Linked-systems hub: registry, keys bound to one system, own revenue account, group report, permissions, unified login.
// Needs Al-Rashed (:4100) and the café (:4200) running and linked (alrashed-cafe/scripts/link-demo.mjs). Run: node test/linked.test.mjs
import { DatabaseSync } from 'node:sqlite';
const BASE = process.env.BASE || 'http://localhost:4100', CAFE = process.env.CAFE || 'http://localhost:4200', PW = process.env.DEMO_PASSWORD || 'Rashed@2026';
const db = new DatabaseSync(process.env.DB_PATH || new URL('../data/alrashed.db', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'), { readOnly: true });
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };
const near = (a, b, t = 0.01) => Math.abs(a - b) <= t;
async function session(u, branch = 1) {
  const r = await (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: PW }) })).json();
  return (path, body, method) => fetch(BASE + '/api' + path, { method: method || (body ? 'POST' : 'GET'), headers: { Authorization: 'Bearer ' + r.token, 'Content-Type': 'application/json', 'X-Branch': String(branch) }, body: body ? JSON.stringify(body) : undefined })
    .then(async (x) => ({ status: x.status, data: await x.json().catch(() => null) }));
}
const withKey = (key, path, body) => fetch(BASE + '/api' + path, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (x) => ({ status: x.status, data: await x.json().catch(() => null) }));
const pad = (n) => String(n).padStart(2, '0'), d0 = new Date(), TODAY = `${d0.getFullYear()}-${pad(d0.getMonth() + 1)}-${pad(d0.getDate())}`;
const admin = await session('admin'), cashier = await session('cashier'), khalda = await session('khalda_mgr', 2), manager = await session('manager');

console.log('1) registry & health');
const L = (await admin('/linked?check=1')).data;
const cafe = L.systems.find((s) => s.code === 'cafe');
ok(cafe && cafe.health?.ok && cafe.health.system === 'alrashed-cafe', `café registered and answering (${cafe?.health?.ms} ms)`);
const dbCafe = db.prepare(`SELECT COALESCE(SUM(gross),0) g, COALESCE(SUM(orders),0) n FROM external_sales WHERE system='cafe' AND date=?`).get(TODAY);
ok(near(cafe.gross, dbCafe.g) && cafe.orders === dbCafe.n, `café today ${cafe.gross} JOD / ${cafe.orders} orders = database`);
ok(Array.isArray(cafe.highlights) && cafe.highlights.every((h) => h.text && h.agent), `café agents' highlights arrive (${cafe.highlights.length})`);
ok((await khalda('/linked')).data.systems.every((s) => s.branch_id === 2), 'another branch does not see branch-1 systems');

console.log('2) group report');
const G = (await admin('/linked/group')).data;
const branchSum = G.units.filter((u) => u.type === 'branch').reduce((a, u) => a + u.gross, 0), sysSum = G.units.filter((u) => u.type === 'system').reduce((a, u) => a + u.gross, 0);
ok(near(G.total, branchSum + sysSum, 0.02), `group total ${G.total} = branches ${branchSum.toFixed(2)} + systems ${sysSum.toFixed(2)}`);
for (const u of G.units.filter((u) => u.type === 'branch')) {
  const g = db.prepare(`SELECT COALESCE(SUM(total),0) g FROM invoices WHERE status='issued' AND branch_id=? AND date(issued_at)=?`).get(u.id, TODAY).g;
  ok(near(u.gross, g, 0.02), `${u.name}: ${u.gross} = invoices ${g.toFixed(3)}`);
}
ok(G.findings[0].text.includes('المجموعة') && G.findings.every((f) => !/undefined|NaN/.test(f.text)), 'group manager writes a clean summary');

console.log('3) register a new system (restaurant)');
ok((await cashier('/linked', { name: 'x', kind: 'restaurant' })).status === 403, 'cashier cannot register systems');
const R = (await admin('/linked', { name: 'مطعم اختبار ' + Date.now().toString(36), kind: 'restaurant', url: 'http://localhost:9', branch_id: 2 })).data;
ok(R.key?.startsWith('rk_') && /^41\d\d$/.test(R.account) && R.account !== '4160', `key issued once + own revenue account ${R.account}`);
const sale = { system: 'cafe', ref: 'r-' + Date.now(), date: TODAY, orders: 4, gross: 23.2, tax: 3.2, cost: 7, by_method: { cash: 20, card: 3.2, cliq: 0 } };
const pushed = await withKey(R.key, '/v1/external/sales', sale);
ok(pushed.status === 200 && pushed.data.system === R.code, `its key can only report as itself (sent "cafe" → booked as ${pushed.data?.system})`);
const ext = db.prepare(`SELECT * FROM external_sales WHERE ref=?`).get(sale.ref);
ok(ext.branch_id === 2 && ext.system === R.code, 'booked into the branch chosen for it');
const je = db.prepare(`SELECT l.account_code, l.debit, l.credit FROM journal_entries j JOIN journal_lines l ON l.entry_id=j.id WHERE j.ref_type='external' AND j.ref_id=?`).all(ext.id);
ok(je.some((l) => l.account_code === R.account && near(l.credit, 20)) && near(je.reduce((a, l) => a + l.debit - l.credit, 0), 0), 'ledger: revenue 20.000 in its own account, VAT separate, entry balances');
const sys = () => db.prepare('SELECT * FROM linked_systems WHERE id=?').get(R.id);
ok(sys().account_code === R.account, 'registry row stored');

console.log('4) health, key rotation, switch off');
ok((await admin(`/linked/${R.id}/check`, {})).data.ok === false, 'unreachable system reported as down (not a crash)');
const rot = (await admin(`/linked/${R.id}/rotate`, {})).data;
ok((await withKey(R.key, '/v1/external/sales', { ...sale, ref: sale.ref + 'b' })).status === 401, 'old key stops working after rotation');
ok((await withKey(rot.key, '/v1/external/sales', { ...sale, ref: sale.ref + 'c' })).status === 200, 'new key works');
await admin(`/linked/${R.id}/active`, { active: false });
ok((await withKey(rot.key, '/v1/external/sales', { ...sale, ref: sale.ref + 'd' })).status === 401, 'switched-off system cannot send anything');
ok(!(await admin('/linked/group')).data.units.some((u) => u.code === R.code), 'switched-off system leaves the group report (history stays in the books)');
ok([403, 404].includes((await khalda(`/linked/${cafe.id}/active`, { active: false })).status), 'a branch manager cannot switch off another branch\'s system');

console.log('5) unified login across all linked systems');
const a = await (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'cafe_cashier', password: PW }) })).json();
ok(a.redirect?.startsWith(CAFE + '/api/auth/sso?code='), 'café account on the Al-Rashed screen → sent to the café (even with a down system in the list)');
const bad = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'nobody', password: 'x' }) });
ok(bad.status === 400, 'unknown account rejected');
const audit = (await manager('/audit?entity=linked_system')).data;
ok((Array.isArray(audit) ? audit : audit?.rows || []).some((x) => String(x.summary).includes('ربط نظام جديد')), 'every hub action is in the audit log');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
