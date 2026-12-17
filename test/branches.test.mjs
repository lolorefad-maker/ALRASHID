// Branch isolation, Excel import, ledger, accounting exports, camera CV ingest. Run with the server up after `DEMO_BRANCHES=3 npm run seed:demo` (needs the multi-branch demo).
const BASE = process.env.BASE || 'http://localhost:4100';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };
async function session(username, password = 'Rashed@2026') {
  const r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
  const { token, error } = await r.json();
  if (!token) throw new Error(username + ': ' + error);
  return (path, { method = 'GET', body, branch, raw } = {}) => fetch(BASE + '/api' + path, {
    method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...(branch ? { 'X-Branch': String(branch) } : {}) }, body: body ? JSON.stringify(body) : undefined,
  }).then(async (res) => (raw ? res : { status: res.status, data: await res.json().catch(() => null) }));
}
const admin = await session('admin');
const khalda = await session('khalda_cashier');
const jordanMgr = await session('airport_mgr'); // a manager of another branch

console.log('1) branch isolation');
const meta = (await khalda('/meta')).data;
ok(meta.branch.code === 'KHALDA' && meta.branches.length === 1, 'Khalda cashier sees only Khalda');
ok(!meta.departments.some((d) => d.code === 'electric'), 'Khalda departments exclude electric');
const forced = (await khalda('/meta', { branch: 1 })).data;
ok(forced.branch.code === 'KHALDA', 'X-Branch header cannot switch a restricted user to another branch');
const jInv = (await admin('/invoices?status=issued', { branch: 1 })).data[0];
ok((await khalda(`/invoices/${jInv.id}`)).status === 404, 'Khalda cannot open a Jordan invoice by id');
const jCust = (await admin('/customers', { branch: 1 })).data[0];
ok((await khalda(`/customers/${jCust.id}`)).status === 404, 'Khalda cannot open a Jordan customer');
const kItems = (await khalda('/items')).data;
ok(kItems.length > 0 && (await admin('/items', { branch: 1 })).data.every((i) => !kItems.some((k) => k.id === i.id)), 'stock lists are separate per branch');
const over = await admin('/branches/overview');
ok(over.status === 200 && over.data.branches.length === 3, 'owner group overview shows 3 branches');
ok((await khalda('/branches/overview')).status === 403, 'branch user cannot open group overview');
const sum1 = (await admin('/dashboard', { branch: 1 })).data, sum2 = (await admin('/dashboard', { branch: 2 })).data;
ok(sum1.depts.length === 5 && sum2.depts.length === 3 && sum1.receivables !== sum2.receivables, 'dashboards computed per branch (own departments and figures)');

console.log('2) per-branch numbering + job flow');
const v = (await khalda('/visits', { method: 'POST', body: { plate: '33-12121' } })).data;
const svc = (await khalda('/services')).data.find((s) => s.dept === 'wash');
await khalda(`/invoices/${v.invoice_id}/lines`, { method: 'POST', body: { dept: 'wash', entries: [{ kind: 'service', service_id: svc.id }] } });
const iss = (await khalda(`/invoices/${v.invoice_id}/issue`, { method: 'POST', body: { payment_method: 'cash' } })).data;
ok(/^RK-\d{4}-\d{6}$/.test(iss.number), `Khalda invoice uses its own prefix (${iss.number})`);
const jSvc = (await admin('/services', { branch: 1 })).data[0];
const bad = await khalda(`/invoices/${(await khalda('/visits', { method: 'POST', body: { plate: '33-12122' } })).data.invoice_id}/lines`, { method: 'POST', body: { dept: 'wash', entries: [{ kind: 'service', service_id: jSvc.id }] } });
ok(bad.status === 400, 'cannot bill a service from another branch catalog');

console.log('3) ledger');
const tb = (await admin('/accounting/trial', { branch: 2 })).data;
ok(tb.balanced && tb.totals.debit > 0, `Khalda trial balance balanced (${tb.totals.debit.toFixed(2)})`);
const jr = (await admin(`/accounting/journal?from=${new Date().toISOString().slice(0, 10)}`, { branch: 2 })).data;
ok(jr.some((e) => e.ref_type === 'invoice' && e.memo.includes(iss.number)), 'new invoice posted to the journal automatically');
ok(jr.every((e) => Math.abs(e.lines.reduce((a, l) => a + l.debit - l.credit, 0)) < 0.001), 'every journal entry balances exactly');
for (const f of ['quickbooks', 'xero', 'odoo', 'generic']) {
  const res = await admin(`/accounting/export/${f}`, { branch: 1, raw: true });
  const text = await res.text();
  ok(res.status === 200 && text.split('\n').length > 10, `${f} journal export file (${text.split('\n').length} lines)`);
}

console.log('4) Excel import');
const tpl = await admin('/products/template.xlsx', { raw: true, branch: 3 });
const tbuf = Buffer.from(await tpl.arrayBuffer());
ok(tpl.status === 200 && tbuf[0] === 0x50 && tbuf[1] === 0x4b, 'Excel template downloads as .xlsx');
const NEW = 'معطر فاخر ' + Date.now().toString(36);
const csv = ['﻿اسم الصنف,القسم,التكلفة,سعر البيع,الكمية', `${NEW},المغسلة,0.8,2.5,40`, 'كاميرا خلفية,الإكسسوارات,18,39,', 'صنف خاطئ,,abc,5,1', ''].join('\n');
const file = 'data:text/csv;base64,' + Buffer.from(csv).toString('base64');
const pv = (await admin('/products/import/preview', { method: 'POST', body: { file }, branch: 3 })).data;
ok(pv.summary.create === 1 && pv.summary.update === 1 && pv.summary.errors === 1, `preview: 1 new, 1 update, 1 error (${JSON.stringify(pv.summary)})`);
const xl = (await admin('/products/import/preview', { method: 'POST', body: { file: 'data:application/octet-stream;base64,' + tbuf.toString('base64') }, branch: 3 })).data;
ok(xl.summary.total === 4, 'own .xlsx template parses back (4 rows)');
const cm = (await admin('/products/import/commit', { method: 'POST', body: { file, qty_mode: 'ignore' }, branch: 3 })).data;
ok(cm.created === 1 && cm.updated === 1 && cm.skipped === 1, 'import commit applied');
const airItems = (await admin('/items', { branch: 3 })).data;
ok(airItems.find((i) => i.name === NEW)?.qty === 40 && airItems.find((i) => i.name === 'كاميرا خلفية')?.price === 39, 'new item has opening stock; existing price updated');
ok(!(await admin('/items', { branch: 1 })).data.some((i) => i.name === NEW), 'import stayed inside its branch');
const rp = (await admin('/products/reprice', { method: 'POST', body: { mode: 'pct', value: 10, round_to: 0.05, dept: 'accessories', preview: true }, branch: 3 })).data;
ok(rp.changes.length > 0 && rp.changes.every((c) => Math.abs(c.price / 0.05 - Math.round(c.price / 0.05)) < 1e-6), 'smart repricing preview rounds to 5 qirsh');

console.log('5) cameras');
const dev = (await admin('/cameras/devices', { branch: 2 })).data.find((d) => d.direction === 'in');
const tiny = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';
const det = (await admin('/cameras/detect', { method: 'POST', body: { device_id: dev.id, plate: '44-55667', confidence: 0.93, engine: 'edge-ocr', image: tiny, truth_plate: '44-55667', verify: false }, branch: 2 })).data;
ok(det.visit?.invoice_id && det.plate === '44-55667', 'edge CV read opens a Khalda job card');
const snap = await admin(`/cameras/snapshot/${det.id}`, { raw: true, branch: 2 });
ok(snap.status === 200 && snap.headers.get('content-type') === 'image/jpeg', 'snapshot stored and served');
ok((await jordanMgr(`/cameras/snapshot/${det.id}`, { raw: true })).status === 404, 'another branch manager cannot see the snapshot');
ok((await jordanMgr(`/cameras/reconcile`)).data.unmatched.every((u) => u.id !== det.id), 'camera events do not leak to other branches');
const lowConf = (await admin('/cameras/detect', { method: 'POST', body: { device_id: dev.id, plate: '4-1', confidence: 0.3, engine: 'edge-ocr', verify: false }, branch: 2 })).data;
ok(lowConf.plate === null && !lowConf.visit, 'malformed plate is stored as unreadable, no job card');
const accu = (await admin('/cameras/accuracy', { branch: 2 })).data;
ok(accu.engines.some((e) => e.engine === 'edge-ocr' && e.total >= 1), 'accuracy stats per engine');

console.log('6) linked café system (external sales)');
const keyR = (await admin('/apikeys', { method: 'POST', body: { name: 'cafe-test', write: true, branches: [1] } })).data.key;
const ext = (path, body) => fetch('http://localhost:4100/api' + path, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + keyR, 'Content-Type': 'application/json', 'X-Branch': '1' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, data: await r.json() }));
const day = new Date().toISOString().slice(0, 10);
const push = { system: 'cafe', ref: 'test-' + Date.now(), date: day, orders: 10, gross: 25.5, tax: 3.517, discount: 0, cost: 6, by_method: { cash: 15.5, card: 5, cliq: 5 } };
ok((await ext('/v1/external/sales', push)).status === 200, 'café pushes its daily sales to Al-Rashed');
ok((await ext('/v1/external/sales', { ...push, gross: 30.5, by_method: { cash: 20.5, card: 5, cliq: 5 } })).data.updated === true, 're-sending the same day updates instead of duplicating');
ok((await ext('/v1/external/sales', { ...push, ref: push.ref + 'x', gross: 99 })).status === 400, 'rejects totals that do not match the payment split');
const jr6 = (await admin(`/accounting/journal?from=${day}&to=${day}`, { branch: 1 })).data.filter((e) => e.ref_type === 'external');
ok(jr6.length >= 1 && jr6.every((e) => Math.abs(e.lines.reduce((a, l) => a + l.debit - l.credit, 0)) < 0.001) && jr6.some((e) => e.lines.some((l) => l.account_code === '4160' && l.credit > 0)), 'café sales posted to the ledger as café revenue (4160), balanced');
const veh = (await admin('/vehicles', { branch: 1 })).data[0];
const vr = await ext('/v1/vehicles/' + encodeURIComponent(veh.plate) + '?history=0');
ok(vr.status === 200 && 'inside' in vr.data && vr.data.customer_name !== undefined, 'café can look up a car by plate (customer + inside now)');

console.log('7) AI agents per branch');
const o1 = (await admin('/ai/office', { branch: 1 })).data, o3 = (await admin('/ai/office', { branch: 3 })).data;
ok(o1.reports.issa.findings[0].text !== o3.reports.issa.findings[0].text, 'each branch gets its own daily AI report');
ok(o1.reports.youssef.findings.some((f) => f.text.includes('دقة توقعاتي')), 'operations agent reports measured forecast accuracy');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
