// End-to-end API test of the core workflow. Run with the server up: `node test/workflow.test.mjs`
// Uses the demo accounts created by `npm run seed:demo`.
const BASE = process.env.BASE || 'http://localhost:4100';
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓', msg); } else { fail++; console.log('  ✗', msg); } };

async function session(username, password = 'Rashed@2026') {
  const r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
  const j = await r.json();
  if (!r.ok) throw new Error(username + ': ' + j.error);
  const token = j.token;
  return async (path, opts = {}) => {
    const res = await fetch(BASE + '/api' + path, { method: opts.method || 'GET', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: opts.body ? JSON.stringify(opts.body) : undefined });
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data };
  };
}

const admin = await session('admin');
const cashier = await session('cashier');
const wash = await session('wash');
const tech = await session('tech');

console.log('1) car entry');
const plate = `9${Math.floor(Math.random() * 9)}-${Math.floor(10000 + Math.random() * 89999)}`;
const v = await cashier('/visits', { method: 'POST', body: { plate, customer: { name: 'عميل اختبار', phone: '0790000' + Math.floor(100 + Math.random() * 899) }, vehicle: { make: 'Toyota', model: 'Camry', size_class: 'sedan' }, odometer: 85000 } });
ok(v.status === 200 && v.data.invoice_id, 'visit opened with draft job card');
const inv = v.data.invoice_id;
const again = await cashier('/visits', { method: 'POST', body: { plate } });
ok(again.data.existing && again.data.invoice_id === inv, 'same car same day reuses open job card');

console.log('2) department lines');
const services = (await admin('/services')).data;
const items = (await admin('/items')).data;
const washSvc = services.find((s) => s.dept === 'wash' && s.name === 'غسيل داخلي وخارجي' && s.size_class === 'sedan');
const shampoo = items.find((i) => i.sku === 'W-SH');
const oil = items.find((i) => i.sku === 'O-0W20');
const filter = items.find((i) => i.sku === 'O-FT');
const oilSvc = services.find((s) => s.dept === 'oil' && s.name === 'أجرة غيار زيت');
let r = await wash(`/invoices/${inv}/lines`, { method: 'POST', body: { dept: 'wash', entries: [{ kind: 'service', service_id: washSvc.id, consumables: [{ item_id: shampoo.id, qty: 0.5 }] }] } });
ok(r.status === 200, 'wash manager adds wash service with consumables');
r = await wash(`/invoices/${inv}/lines`, { method: 'POST', body: { dept: 'oil', entries: [{ kind: 'service', service_id: oilSvc.id }] } });
ok(r.status === 403, 'wash manager blocked from oil department');
r = await tech(`/invoices/${inv}/lines`, { method: 'POST', body: { dept: 'tires', entries: [{ kind: 'service', service_id: services.find((s) => s.dept === 'tires').id, discount: 1 }] } });
ok(r.status === 403, 'worker cannot give discounts');
r = await cashier(`/invoices/${inv}/lines`, { method: 'POST', body: { dept: 'oil', entries: [
  { kind: 'item', item_id: oil.id, qty: 4, meta: { odometer: 85000 } }, { kind: 'item', item_id: filter.id, qty: 1 }, { kind: 'service', service_id: oilSvc.id }] } });
ok(r.status === 200, 'oil change group added');
const oilLine = r.data.invoice.lines.find((l) => l.item_id === oil.id);
ok(oilLine.meta.next_change_km === 95000 && oilLine.meta.next_change_date, 'next oil change computed (km + date)');
const draft = r.data.invoice;
const expected = 4 * oil.price + filter.price + oilSvc.price + washSvc.price;
ok(Math.abs(draft.subtotal - expected) < 0.001, `subtotal correct (${draft.subtotal})`);
ok(Math.abs(draft.tax - (draft.total - draft.total / 1.16)) < 0.002, 'tax 16% extracted from inclusive price');

console.log('3) issue → stock linked');
const before = (await admin('/items')).data;
r = await cashier(`/invoices/${inv}/issue`, { method: 'POST', body: { payment_method: 'cash' } });
ok(r.status === 200 && r.data.status === 'issued' && /^RS-\d{4}-\d{6}$/.test(r.data.number), `issued ${r.data.number}`);
const after = (await admin('/items')).data;
const q = (arr, id) => arr.find((i) => i.id === id).qty;
ok(Math.abs(q(before, oil.id) - q(after, oil.id) - 4) < 1e-6, 'oil stock deducted by 4 L');
ok(Math.abs(q(before, shampoo.id) - q(after, shampoo.id) - 0.5) < 1e-6, 'wash consumable deducted');
r = await cashier(`/invoices/${inv}/lines`, { method: 'POST', body: { dept: 'wash', entries: [{ kind: 'service', service_id: washSvc.id }] } });
ok(r.status === 400, 'issued invoice cannot be edited');

console.log('4) permissions + void + audit');
r = await cashier(`/invoices/${inv}/void`, { method: 'POST', body: { reason: 'اختبار' } });
ok(r.status === 403, 'cashier cannot void');
r = await admin(`/invoices/${inv}/void`, { method: 'POST', body: { reason: '' } });
ok(r.status === 400, 'void requires a reason');
r = await admin(`/invoices/${inv}/void`, { method: 'POST', body: { reason: 'اختبار آلي للإلغاء' } });
ok(r.status === 200 && r.data.status === 'void', 'owner voids with reason');
const restored = (await admin('/items')).data;
ok(Math.abs(q(restored, oil.id) - q(before, oil.id)) < 1e-6, 'stock restored after void');
const audit = (await admin('/audit?q=' + encodeURIComponent('اختبار آلي'))).data;
ok(audit.some((a) => a.action === 'void' && a.reason === 'اختبار آلي للإلغاء'), 'void recorded in audit log with reason');
ok((await cashier('/audit')).status === 403, 'cashier cannot read audit log');
ok((await cashier('/finance/pl')).status === 403, 'cashier cannot see P&L');

console.log('5) reports, AI, e-invoice, API');
ok((await admin('/finance/pl')).data.depts.length === 5, 'P&L has 5 departments');
const office = (await admin('/ai/office')).data;
ok(office.agents.length === 10 && office.reports.issa.findings.length && office.reports.rana.findings.length, 'AI office: 10 agents (with Rana, retention) with reports');
const xml = await admin(`/einvoice/${inv}/xml`);
ok(typeof xml.data === 'string' && xml.data.includes('<cbc:InvoiceTypeCode') && xml.data.includes('urn:oasis:names:specification:ubl:schema:xsd:Invoice-2'), 'JoFotara UBL XML generated');
const key = (await admin('/apikeys', { method: 'POST', body: { name: 'test' } })).data.key;
const ext = await fetch(BASE + '/api/v1/summary', { headers: { Authorization: 'Bearer ' + key } });
ok(ext.status === 200, 'external AI API key reads /api/v1/summary');
const extW = await fetch(BASE + '/api/expenses', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: '{}' });
ok(extW.status === 403, 'read-only API key cannot write');
await admin(`/apikeys/${(await admin('/apikeys')).data.find((k) => k.name === 'test').id}/revoke`, { method: 'POST' });
const csv = await fetch(BASE + '/api/export/invoices', { headers: { Authorization: 'Bearer ' + key } });
ok(csv.status === 401 || csv.status === 403, 'revoked key rejected');

console.log('6) cameras');
const cam = await admin('/cameras/simulate', { method: 'POST', body: { plate: '77-12345' } });
ok(cam.status === 200 && cam.data.visit?.invoice_id, 'camera read opens a job card automatically');
const rec = (await admin('/cameras/reconcile')).data;
ok(rec.unmatched.some((u) => u.plate === '77-12345'), 'unbilled camera entry appears for review');
// the camera opened the visit with no customer; reception then types the customer — it must be attached, not dropped
const phone = '07900' + String(Date.now()).slice(-5);
const reVisit = await admin('/visits', { method: 'POST', body: { plate: '77-12345', customer: { name: 'عميل بعد الكاميرا', phone }, vehicle: { make: 'Kia', model: 'Rio', size_class: 'sedan' } } });
ok(reVisit.status === 200 && reVisit.data.existing && reVisit.data.visit_id === cam.data.visit.visit_id && reVisit.data.customer_linked, 'reception on a camera-opened visit reuses it and links the customer');
const camInv = (await admin('/invoices/' + cam.data.visit.invoice_id)).data;
const invCust = camInv?.customer_id || camInv?.invoice?.customer_id || camInv?.customer?.id;
ok(!!invCust, 'its draft invoice carries the new customer (' + (camInv?.customer?.name || camInv?.customer_name || invCust) + ')');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
