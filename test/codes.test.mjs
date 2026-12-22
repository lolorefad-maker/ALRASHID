// Every product by barcode or QR: lookup, stickers' codes, linking, receiving, selling. Needs a server on an isolated demo copy: BASE=… node test/codes.test.mjs
import { internalCode } from '../server/lib/util.js';
const BASE = process.env.BASE || 'http://localhost:4100', PW = process.env.DEMO_PASSWORD || 'Rashed@2026';
let pass = 0, fail = 0;
const ok = (c, m, x = '') => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m, x); } };
const call = async (p, body, method, headers = {}) => { const r = await fetch(BASE + '/api' + p, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined }); const t = await r.text(); let data; try { data = JSON.parse(t); } catch {} return { status: r.status, data }; };
async function login(u) { const r = await call('/auth/login', { username: u, password: PW }); return (p, b, m) => call(p, b, m, { Authorization: 'Bearer ' + r.data.token, 'X-Branch': '1' }); }
const admin = await login('admin'), cashier = await login('cashier');
const find = (c, who = admin) => who('/barcode/' + encodeURIComponent(c));

const items = (await admin('/items')).data;
ok(items.length > 20 && items.every((i) => i.code), `all ${items.length} products have a code`);
ok(new Set(items.map((i) => i.code)).size === items.length, 'no two products share a code');
let miss = 0; for (const i of items) if ((await find(i.code)).data?.id !== i.id) miss++;
ok(!miss, 'scanning the code of every product opens that same product', miss);

const mk = async (b) => (await admin('/items', { name: 'اختبار ' + Math.random(), dept: 'tires', category: 'part', price: 5, qty: 10, ...b }));
const r12 = '0' + String(Math.floor(Math.random() * 1e11)).padStart(11, '0'), A = (await mk({ barcode: r12 })).data;
ok((await find(r12)).data?.id === A.id && (await find('0' + r12)).data?.id === A.id, 'a 12-digit American code is found as 13 digits too');
ok((await mk({ barcode: '0' + r12 })).status === 400 && (await mk({ barcode: r12 })).status === 400, 'the same code cannot belong to two products');
const B = (await mk({})).data, bCode = internalCode(B.id);
ok((await find(bCode)).data?.id === B.id && (await find(bCode, cashier)).data?.code === bCode, 'a product with no code on its box gets our own code');
ok((await find(bCode.slice(0, 12) + ((+bCode[12] + 1) % 10))).status === 404, 'a damaged sticker code is refused, not guessed');
const url = 'https://maker.example/p?id=77&x=ب/1 ' + Math.random();
ok((await find(url)).status === 404, 'an unknown code says so');
ok((await admin('/items/' + B.id, { barcode: url }, 'PUT')).status === 200 && (await find(url)).data?.id === B.id, 'any QR text (a link, slashes, Arabic) can be tied to a product');
ok((await find(bCode)).data?.id === B.id, 'our older sticker still works after that');
ok((await admin('/items/' + A.id, { barcode: url }, 'PUT')).status === 400, 'tying it to a second product is refused');
ok((await admin('/items/' + A.id, { barcode: r12, name: 'نفسه' }, 'PUT')).status === 200, 'saving a product with its own code is fine');
ok((await cashier('/items/' + A.id, { barcode: 'X1' }, 'PUT')).status === 403, 'only who manages the stock ties codes');
ok((await cashier('/pos/catalog')).data.items.every((i) => i.code), 'the cashier list carries the codes');

const rec = (await admin('/pos/receive', { lines: [{ barcode: bCode, qty: 3, unit_cost: 2 }, { barcode: '0' + r12, qty: 2, unit_cost: 2 }] })).data;
const s1 = await admin(`/purchases/${rec.id}/approve`, {}), s2 = await admin(`/purchases/${rec.id}/receive`, {});
ok(s2.status === 200 && (await find(bCode)).data.qty === 13 && (await find(r12)).data.qty === 12, 'goods received by scanning go into the stock', JSON.stringify([s1.status, s2.status, s2.data]));
ok((await call('/barcode/' + bCode)).status === 401, 'codes are not open to the public');
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
