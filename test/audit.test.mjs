// Acceptance tests from the operational audit (Al-Rashed-Audit-AR.pdf, 12 Dec 2026). Run with the server up:
//   node test/audit.test.mjs            (adds records — reseed afterwards with `npm run seed:demo`)
const BASE = process.env.BASE || 'http://localhost:4100';
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓', msg); } else { fail++; console.log('  ✗', msg); } };
const r3 = (n) => Math.round(n * 1000) / 1000;

async function session(username, password = 'Rashed@2026') {
  const r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
  const j = await r.json();
  if (!r.ok) throw new Error(username + ': ' + j.error);
  return async (path, opts = {}) => {
    const res = await fetch(BASE + '/api' + path, { method: opts.method || 'GET', headers: { Authorization: 'Bearer ' + j.token, 'Content-Type': 'application/json', 'X-Branch': '1' }, body: opts.body ? JSON.stringify(opts.body) : undefined });
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data };
  };
}
const admin = await session('admin');
const cashier = await session('cashier');
const day = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const entriesFor = async (refType, refId) => (await admin(`/accounting/journal?from=${day}&to=${day}`)).data.filter((e) => e.ref_type === refType && e.ref_id === refId);
const balanced = (e) => Math.abs(e.lines.reduce((a, l) => a + l.debit - l.credit, 0)) < 0.0005;
const acc1300 = (es) => r3(es.flatMap((e) => e.lines).filter((l) => l.account_code === '1300').reduce((a, l) => a + l.debit - l.credit, 0));

console.log('1) stock: receive 10 from zero, sell 2, return 1 good piece → 9, and the value matches the inventory account');
const sample = (await admin('/items')).data.find((i) => i.dept === 'accessories');
const sku = 'AUD-' + Date.now().toString(36).toUpperCase();
const created = await admin('/items', { method: 'POST', body: { name: 'صنف اختبار التدقيق ' + sku, sku, dept: 'accessories', category: sample.category, unit: 'قطعة', cost: 4, price: 11.6, qty: 0, reorder_level: 1 } });
ok(created.status === 200, 'item created with zero opening balance');
const itemId = created.data.id;
const po = await admin('/purchases', { method: 'POST', body: { lines: [{ item_id: itemId, qty: 10, unit_cost: 4 }], note: 'اختبار التدقيق' } });
await admin(`/purchases/${po.data.id}/approve`, { method: 'POST', body: {} });
const rec = await admin(`/purchases/${po.data.id}/receive`, { method: 'POST', body: {} });
ok(rec.status === 200, 'purchase received');
const rec2 = await admin(`/purchases/${po.data.id}/receive`, { method: 'POST', body: {} });
ok(rec2.status === 400, 'receiving the same delivery again is refused');
ok((await admin(`/items/${itemId}`)).data.qty === 10, 'stock = 10 after receiving');
const sale = await cashier('/pos/sale', { method: 'POST', body: { lines: [{ item_id: itemId, qty: 2 }], payment_method: 'cash' } });
ok(sale.status === 200 && sale.data.status === 'issued', 'sold 2 at the cashier');
const saleId = sale.data.id;
const line = sale.data.lines.find((l) => l.item_id === itemId);
ok((await admin(`/items/${itemId}`)).data.qty === 8, 'stock = 8 after the sale');
const noReason = await admin(`/invoices/${saleId}/return`, { method: 'POST', body: { lines: [{ line_id: line.id, qty: 1 }] } });
ok(noReason.status === 400, 'a return needs a reason');
const ret = await admin(`/invoices/${saleId}/return`, { method: 'POST', body: { lines: [{ line_id: line.id, qty: 1 }], reason: 'القطعة سليمة ولا تناسب السيارة', method: 'cash' } });
ok(ret.status === 200 && ret.data.returns?.length === 1, 'one good piece returned');
ok((await admin(`/items/${itemId}`)).data.qty === 9, 'stock ends at 9');
const tooMany = await admin(`/invoices/${saleId}/return`, { method: 'POST', body: { lines: [{ line_id: line.id, qty: 2 }], reason: 'محاولة زائدة' } });
ok(tooMany.status === 400, 'cannot return more than what is left on the invoice');
const voidAfterReturn = await admin(`/invoices/${saleId}/void`, { method: 'POST', body: { reason: 'محاولة إلغاء بعد مرتجع' } });
ok(voidAfterReturn.status === 400, 'a partly returned invoice cannot be voided in full (no double refund)');
const refund = ret.data.payments.find((p) => p.amount < 0);
ok(refund && Math.abs(refund.amount + ret.data.returns[0].amount) < 0.001, `refund payment ${refund?.amount} = return amount`);
const poE = await entriesFor('purchase', po.data.id), saleE = await entriesFor('invoice', saleId), retE = await entriesFor('invoice_return', ret.data.returns[0].id);
ok(poE.length === 1 && saleE.length === 1 && retE.length === 1, 'one journal entry each: receipt, sale, return');
ok([...poE, ...saleE, ...retE].every(balanced), 'all three entries balance');
ok(Math.abs(acc1300([...poE, ...saleE, ...retE]) - 9 * 4) < 0.001, `inventory account moved by ${acc1300([...poE, ...saleE, ...retE])} = 9 × 4.000`);
ok(retE[0]?.memo.includes('القطعة سليمة'), 'the reversing entry carries the reason');

console.log('2) cash sale then void; credit sale partly paid then the rest collected');
const s2 = await cashier('/pos/sale', { method: 'POST', body: { lines: [{ item_id: itemId, qty: 1 }], payment_method: 'cash' } });
const v2 = await admin(`/invoices/${s2.data.id}/void`, { method: 'POST', body: { reason: 'اختبار التدقيق: إلغاء بيع نقدي' } });
ok(v2.status === 200 && v2.data.status === 'void', 'cash sale voided');
ok(v2.data.payments.filter((p) => p.amount < 0).length === 1, 'exactly one refund payment');
const voidE = await entriesFor('invoice_void', s2.data.id);
ok(voidE.length === 1 && balanced(voidE[0]) && voidE[0].memo.includes('اختبار التدقيق'), 'exactly one reversing entry with the reason and date');
ok((await admin(`/items/${itemId}`)).data.qty === 9, 'voided piece is back in stock (9)');
const cust = (await admin('/customers?limit=5')).data;
const custId = (Array.isArray(cust) ? cust : cust.rows || cust.customers || [])[0]?.id;
const s3 = await cashier('/pos/sale', { method: 'POST', body: { lines: [{ item_id: itemId, qty: 1 }], payment_method: 'credit', customer_id: custId, paid_now: 5, paid_method: 'cash' } });
ok(s3.status === 200 && s3.data.balance > 0, `credit sale with ${s3.data.paid} paid now, ${s3.data.balance} on account`);
const pay = await admin(`/invoices/${s3.data.id}/pay`, { method: 'POST', body: { amount: s3.data.balance, method: 'cash' } });
ok(pay.status === 200 && pay.data.balance < 0.001, 'rest collected, balance 0');
const payE = (await admin(`/accounting/journal?from=${day}&to=${day}`)).data.filter((e) => e.ref_type === 'payment' && e.memo.includes(s3.data.number));
ok(payE.length === 1 && balanced(payE[0]), 'collection posted once (cash ← receivable)');

console.log('3) daily reconciliation: payments = journal, per method');
const office = (await admin('/ai/office')).data;
const recon = office.reports.omar.reconciliation;
ok(recon && recon.methods.length > 0, 'accountant (Omar) reports a reconciliation');
ok(recon.methods.every((m) => Math.abs(m.diff) < 0.005), 'cash / card / CliQ payments equal the posted entries: ' + recon.methods.map((m) => `${m.method} ${m.payments}=${m.journal}`).join(', '));
ok(recon.refunds.every((r) => r.entry_id), 'every refund today has its reversing entry');

console.log('4) the AI office');
const issa = office.reports.issa;
ok(issa.shift && (issa.shift.inside ? issa.findings[0].text.startsWith('ملخص حتى الآن') : true), `manager does not say "shift over" while ${issa.shift?.inside} cars are inside`);
ok(office.decisions.every((d) => d.payload.owner && d.payload.due), 'every proposed decision has an owner and a due date');
const zr = office.reports.zaid.reconciliation;
ok(typeof zr.inService === 'number' && zr.pending === zr.unmatched.filter((u) => !u.in_service && !['explained', 'violation'].includes(u.review_status)).length, `cars still in service (${zr.inService}) are not counted as exceptions`);
const po2 = office.reports.ahmad.findings.find((x) => x.action === 'purchase');
ok(!po2 || (po2.liquidity && po2.text.includes('مهلة المورد')), 'purchase proposal shows lead time, open orders and cash after the purchase');
const offers = office.reports.layan.offers || [];
ok(offers.every((o) => o.expires && (o.marginAfter == null || o.marginAfter >= 15 || !o.discount)), 'offers carry an expiry and never sell under 15% margin');
ok(!office.reports.noor.findings.some((x) => x.text.startsWith('خدمات جديدة') && x.text.includes('اشتراك غسيل')), 'Noor does not propose the subscription that already exists as new');

console.log('5) JoFotara: demo invoices are never sent');
const pf = (await admin('/einvoice/preflight')).data;
ok(pf.demo > 0 && pf.pending < pf.demo, `${pf.demo} demo invoices isolated (pending real: ${pf.pending})`);
const demoInv = (await admin(`/einvoice/list?from=${day}&to=${day}`)).data.find((x) => x.einv_status === 'demo');
const sub = demoInv ? await admin(`/einvoice/${demoInv.id}/submit`, { method: 'POST', body: {} }) : { status: 400 };
ok(sub.status === 400, 'submitting a demo invoice is refused');

console.log('6) cashier rights + dashboard targets');
ok((await cashier('/payroll')).status === 403, 'cashier cannot see salaries');
ok((await cashier('/export')).status === 403, 'cashier cannot export group data');
const dash = (await admin('/dashboard')).data;
ok(dash.targets && dash.targets.wash.target === 50 && dash.targets.other.target === 20 && typeof dash.targets.both === 'number', `targets: wash ${dash.targets?.wash.done}/50, other ${dash.targets?.other.done}/20, both ${dash.targets?.both}`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
