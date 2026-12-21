// The customers' QR (/join) and supplier invoices from Excel. Needs a running server on an isolated demo copy: BASE=… DB_PATH=… node test/join.test.mjs
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { writeXlsx } from '../server/lib/xlsx.js';

const BASE = process.env.BASE || 'http://localhost:4100', PW = process.env.DEMO_PASSWORD || 'Rashed@2026';
const db = new DatabaseSync(process.env.DB_PATH || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'alrashed.db'));
db.exec('PRAGMA busy_timeout = 5000');
const q1 = (s, ...p) => db.prepare(s).get(...p);
let pass = 0, fail = 0;
const ok = (c, m, x = '') => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m, x); } };
const call = async (p, body, method, headers = {}) => { const r = await fetch(BASE + '/api' + p, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) }); const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { status: r.status, data: d, text: t }; };
async function login(u) { const r = await call('/auth/login', { username: u, password: PW }); return (p, b, m) => call(p, b, m, { Authorization: 'Bearer ' + r.data.token, 'X-Branch': '1' }); }
const admin = await login('admin'), cashier = await login('cashier'), wash = await login('wash');
const rnd = () => `${70 + Math.floor(Math.random() * 9)}-${10000 + Math.floor(Math.random() * 89999)}`, phone = () => '079' + String(1000000 + Math.floor(Math.random() * 8999999));
const arrive = async (plate) => { const r = await admin('/cameras/simulate', { plate, confidence: 0.97, direction: 'in' }); return q1("SELECT * FROM visits WHERE plate = ? AND status = 'open' ORDER BY id DESC", plate) || r; };

console.log('1) the printed code');
ok((await cashier('/kiosks', { name: 'x', kind: 'qr' })).status === 403, 'only the manager creates the code');
const old = (await admin('/kiosks', { name: 'QR', kind: 'qr' })).data, K = (await admin('/kiosks', { name: 'QR', kind: 'qr' })).data, key = K.path.split('#')[1];
ok(K.path.startsWith('/join#kio_'), 'the code opens /join');
const phoneCall = (p, b) => call('/public/kiosk' + p, b, null, { 'X-Kiosk-Key': key });
ok((await call('/public/kiosk/state', null, null, { 'X-Kiosk-Key': old.path.split('#')[1] })).status === 401 && (await phoneCall('/state')).status === 200, 'a new code switches the old print off');
ok((await cashier('/kiosks')).data.every((d) => d.kind === 'qr') && (await cashier('/kiosks')).data.some((d) => d.path === K.path), 'reception can open and print the code, and sees no tablets');
ok((await fetch(BASE + '/join')).ok && (await fetch(BASE + '/poster.html')).ok, 'customer page and poster are served');

console.log('2) cars inside');
const A = rnd(), B = rnd(), C = rnd(), va = await arrive(A), vb = await arrive(B), vc = await arrive(C);
db.prepare("UPDATE visits SET entered_at = datetime('now','localtime','-4 hours') WHERE id = ?").run(vb.id);
let st = await phoneCall('/state');
ok([va, vb, vc].every((v) => st.data.cars.some((c) => c.id === v.id)), 'every camera car still inside is listed, even 4 hours later');
ok(st.data.mode === 'qr' && st.data.loyalty?.per_jod > 0, 'the page explains the points from the real settings');
ok(![A, B, C].some((p) => st.text.includes(p)) && !/07[789]\d{7}/.test(st.text) && !/"(phone|name|customer)"/.test(st.text), 'no full plate, phone or name reaches the phone');
const T = (await admin('/kiosks', { name: 'tab' })).data;
const tab = await call('/public/kiosk/state', null, null, { 'X-Kiosk-Key': T.path.split('#')[1] });
ok(tab.data.cars.some((c) => c.id === va.id) && !tab.data.cars.some((c) => c.id === vb.id), 'the tablet still shows only recent arrivals');
ok((await phoneCall('/manual', { plate: rnd(), phone: phone() })).status === 403, 'the public code cannot invent visits');

console.log('3) register, confirm, points');
const P = phone();
ok((await phoneCall('/checkin', { visit: va.id, phone: '12' })).status === 400, 'a wrong phone is refused');
const r1 = await phoneCall('/checkin', { visit: va.id, phone: P, name: 'زبون تجربة', consent_offers: true, consent_reminders: false });
ok(r1.status === 200 && r1.data.claim?.length > 20, 'registered from the phone', r1.text);
ok((await phoneCall('/checkin', { visit: va.id, phone: phone() })).status === 409, 'the same car cannot be registered twice');
ok(!(await phoneCall('/state')).data.cars.some((c) => c.id === va.id), 'the car leaves the list');
let cl = await phoneCall('/claim/' + r1.data.claim); ok(cl.data.status === 'done' && !cl.data.portal, 'no points page before reception confirms');
let fd = (await cashier('/frontdesk')).data.cars.find((c) => c.id === va.id);
ok(fd.to_confirm && fd.checkin.via === 'qr' && fd.checkin.phone === P, 'reception sees it waiting, marked as from the phone');
const cf = (await cashier(`/frontdesk/${va.id}/confirm`, { phone: P, name: 'زبون تجربة' })).data;
cl = await phoneCall('/claim/' + r1.data.claim);
ok(cl.data.status === 'confirmed' && /^\/me\/[\w-]{20,}$/.test(cl.data.portal || ''), 'after confirmation the customer gets the points page', cl.text);
const cust = q1('SELECT * FROM customers WHERE id = ?', cf.customer_id); ok(cust.phone === P && cust.consent_offers === 1 && cust.consent_reminders === 0, 'phone and separate consents saved');
const svc = q1("SELECT id, price FROM services WHERE branch_id = 1 AND active = 1 AND price > 3 AND dept = 'wash' LIMIT 1");
const ln = await admin(`/invoices/${cf.invoice_id}/lines`, { dept: 'wash', entries: [{ kind: 'service', service_id: svc.id, qty: 1 }] });
const is = await admin(`/invoices/${cf.invoice_id}/issue`, { payment_method: 'cash' });
const portal = await call('/public/portal/' + cl.data.portal.slice(4));
ok(is.status === 200 && portal.data.points?.balance > 0, 'paying the invoice adds points, visible on the page', ln.text.slice(0, 200) + is.text.slice(0, 200) + JSON.stringify(portal.data.points));
ok((await phoneCall('/claim/' + 'x'.repeat(32))).status === 404, 'an unknown follow-up link says nothing');

console.log('4) people already in the system');
const vb2 = await phoneCall('/checkin', { visit: vb.id, phone: P }); // known phone, other car
await cashier(`/frontdesk/${vb.id}/confirm`, { phone: P });
ok(vb2.status === 200 && (await phoneCall('/claim/' + vb2.data.claim)).data.portal === null, "somebody typing an existing customer's number never receives that customer's page");
const r3 = await phoneCall('/checkin', { visit: vc.id, phone: phone() }); const real = phone(); await cashier(`/frontdesk/${vc.id}/confirm`, { phone: real });
ok((await phoneCall('/claim/' + r3.data.claim)).data.portal === null, 'when reception corrects the number, the phone that typed the wrong one gets nothing');
const D = rnd(), vd = await arrive(D); const inv = q1('SELECT invoice_id i FROM work_orders WHERE visit_id = ?', vd.id)?.i;
await admin(`/invoices/${inv}/lines`, { dept: 'wash', entries: [{ kind: 'service', service_id: svc.id, qty: 1 }] });
ok((await phoneCall('/state')).data.cars.some((c) => c.id === vd.id), 'a car whose service already started can still be registered');
await phoneCall('/checkin', { visit: vd.id, phone: phone() }); fd = (await cashier('/frontdesk')).data.cars.find((c) => c.id === vd.id);
ok(fd.to_confirm && (await cashier(`/frontdesk/${vd.id}/confirm`, {})).status === 200, 'and reception can confirm it');

console.log('5) supplier invoices');
const H = ['المورد', 'رقم الفاتورة', 'التاريخ', 'رمز الصنف', 'رقم القطعة', 'الصنف', 'الماركة', 'القسم', 'الفئة', 'الوحدة', 'الكمية', 'سعر القائمة', 'الخصم %', 'السعر الصافي', 'إجمالي السطر', 'ضريبة %', 'مجموع الفاتورة قبل الضريبة', 'ضريبة الفاتورة', 'المجموع النهائي'];
const no = 'T-' + Date.now(), sku = 'X' + Date.now();
const file = (rows) => 'data:x;base64,' + writeXlsx([{ name: 's', rows: [H, ...rows] }]).toString('base64');
const rows = [['مورد تجربة', no, '2026-12-20', sku, '205/55R16-T', 'إطار 205/55R16 تجربة ' + sku, 'T', 'tires', 'tire', 'قطعة', 4, 30, 0, 25, 100, 16, 110, 16, 126], ['مورد تجربة', no, '2026-12-20', sku + 'b', '', 'أدبلو تجربة ' + sku, 'T', 'oil', 'other', '10 لتر', 2, 5, 0, 5, 10, 0, 110, 16, 126]];
let pv = await admin('/purchases/import/preview', { file: file(rows) }); ok(pv.data.summary?.new === 1 && pv.data.summary.new_items === 2 && !pv.data.summary.bad, 'preview adds up', pv.text);
const wrong = rows.map((r) => r.map((x) => (x === 126 ? 130 : x))); pv = await admin('/purchases/import/commit', { file: file(wrong), paid: 'cash' }); ok(pv.status === 400 && !q1('SELECT 1 FROM purchases WHERE supplier_ref = ?', no), 'an invoice that does not add up is refused and nothing is saved');
ok((await admin('/purchases/import/commit', { file: file(rows) })).status === 400, 'how it was paid must be chosen');
ok((await wash('/purchases/import/commit', { file: file(rows), paid: 'cash' })).status === 403, 'a department head cannot import');
const cm = await admin('/purchases/import/commit', { file: file(rows), paid: 'cash' });
const it = q1('SELECT * FROM items WHERE sku = ?', sku), it2 = q1('SELECT * FROM items WHERE sku = ?', sku + 'b');
ok(cm.status === 200 && it.qty === 4 && it.cost === 29 && it.price === 0 && it2.cost === 5 && JSON.parse(it.attrs).size === '205/55R16', 'stock, real cost with tax, size; no invented selling price', JSON.stringify(it));
ok((await admin('/purchases/import/commit', { file: file(rows), paid: 'cash' })).data.new === 0 && q1('SELECT qty FROM items WHERE sku = ?', sku).qty === 4, 'the same file twice adds nothing');
const pc = (await cashier('/pos/catalog')).data.items; ok(pc.some((x) => x.id === it.id && x.price === 0), 'the cashier sees the new product before it is priced');
const s0 = await admin('/pos/sale', { lines: [{ item_id: it.id, qty: 1 }], payment_method: 'cash' });
const d2 = (await admin('/visits', { plate: rnd() })).data; const add = await admin(`/invoices/${d2.invoice_id}/lines`, { dept: 'tires', entries: [{ kind: 'item', item_id: it.id, qty: 1 }] });
ok(add.status === 400 && /بدون سعر/.test(add.text) && s0.status !== 200, 'a product without a price cannot be sold for zero', add.text + s0.text.slice(0, 80));
ok((await admin(`/invoices/${d2.invoice_id}/lines`, { dept: 'tires', entries: [{ kind: 'item', item_id: it.id, qty: 1, unit_price: 45 }] })).status === 200, 'typing a price on the line works');
await admin('/items/' + it.id, { price: 45 }, 'PUT'); const s1 = await cashier('/pos/sale', { lines: [{ item_id: it.id, qty: 1 }], payment_method: 'cash' }); const i1 = q1('SELECT * FROM items WHERE id = ?', it.id);
ok(s1.status === 200 && s1.data.total === 45 && i1.price === 45 && i1.cost === 29 && i1.name === it.name, 'once priced, the cashier sells it', s1.text.slice(0, 200));
await admin('/accounting/trial');
const j = q1("SELECT j.id, (SELECT SUM(debit) FROM journal_lines WHERE entry_id = j.id) d, (SELECT SUM(credit) FROM journal_lines WHERE entry_id = j.id AND account_code = '1100') c FROM journal_entries j WHERE ref_type = 'purchase' AND ref_id = ?", cm.data.ids[0]);
ok(!!j && (Math.abs(j.d - 126) < 0.001 && Math.abs(j.c - 126) < 0.001), 'books: stock up, cash down, balanced', JSON.stringify(j));
await admin('/kiosks/' + K.id, undefined, 'DELETE'); ok((await phoneCall('/state')).status === 401, 'a cancelled code stops at once');
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
