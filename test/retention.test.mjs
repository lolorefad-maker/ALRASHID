// Customer Retention & Loyalty end-to-end. Run with the server up on demo data: `node test/retention.test.mjs`
const BASE = process.env.BASE || 'http://localhost:4100';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };
async function session(username, password = 'Rashed@2026') {
  const r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
  const j = await r.json();
  if (!r.ok) throw new Error(username + ': ' + j.error);
  return async (path, opts = {}) => {
    const res = await fetch(BASE + '/api' + path, { method: opts.method || 'GET', headers: { Authorization: 'Bearer ' + j.token, 'Content-Type': 'application/json' }, body: opts.body ? JSON.stringify(opts.body) : undefined });
    const t = await res.text(); let data; try { data = JSON.parse(t); } catch { data = t; }
    return { status: res.status, data };
  };
}
const admin = await session('admin'), manager = await session('manager'), cashier = await session('cashier');
const uniq = String(Date.now()).slice(-6);
const services = (await admin('/services')).data;
const washSvc = services.find((s) => s.dept === 'wash' && s.price > 0 && s.name.includes('غسيل')), oilSvc = services.find((s) => s.dept === 'oil' && s.price > 0);
async function visitAndPay(plate, body = {}, dept = 'wash', svc = washSvc) {
  const v = await cashier('/visits', { method: 'POST', body: { plate, ...body } });
  await cashier(`/invoices/${v.data.invoice_id}/lines`, { method: 'POST', body: { dept, entries: [{ kind: 'service', service_id: svc.id }] } });
  const r = await cashier(`/invoices/${v.data.invoice_id}/issue`, { method: 'POST', body: { payment_method: 'cash' } });
  return { visit: v.data, issue: r };
}

console.log('1) reception captures source + consent once (no extra typing later)');
const phone = '0791' + uniq.padStart(6, '0').slice(-6);
const plate = '41-' + uniq.slice(-5);
const first = await visitAndPay(plate, { customer: { name: 'زبون الولاء ' + uniq, phone }, marketing: { source: 'instagram', consent_reminders: true, consent_offers: false } });
ok(first.issue.status === 200, 'first visit invoiced');
const cid = first.visit.customer_id;
ok(!!cid, 'visit returns the customer id');
let p = (await admin('/retention/customers/' + cid)).data;
ok(p.source === 'instagram' && p.consent_reminders === 1 && p.consent_offers === 0 && p.consent_channel === 'reception', 'source and consent recorded with the channel');
ok(p.visits === 1 && p.segment === 'new', 'profile built from invoices: 1 visit, segment new');
await visitAndPay(plate, { marketing: { source: 'tiktok' } });
p = (await admin('/retention/customers/' + cid)).data;
ok(p.source === 'instagram', 'a recorded source is never overwritten');
ok(p.invoices === 2 && p.spent > 0 && p.points > 0, 'spend and points pulled automatically from the 2 invoices');
const lookup = (await cashier('/vehicles/by-plate/' + plate)).data;
ok(lookup.vehicle.customer_source === 'instagram' && lookup.vehicle.consent_reminders === 1, 'reception lookup knows the customer was already asked (no repeat question)');

console.log('2) permissions');
ok((await cashier('/retention/dashboard')).status === 403, 'cashier cannot see the retention dashboard (customer spending)');
ok((await cashier('/retention/customers/' + cid)).data.spent === undefined, 'cashier sees the profile without money figures');
ok((await manager('/retention/dashboard')).status === 200, 'manager sees the dashboard');
ok((await manager('/retention/approvals', { method: 'POST', body: { ids: [1], action: 'approve' } })).status === 403, 'only the owner approves messages (manager → 403)');

console.log('3) dashboard');
const d = (await admin('/retention/dashboard')).data;
ok(d.new_customers >= 1 && d.retention[30] && 'churn' in d && d.by_source.some((s) => s.source === 'instagram'), 'dashboard: new customers, 30/60/90 retention, churn, sources');
ok(typeof d.clv_avg === 'number' && d.avg_ticket > 0 && d.revenue_returning_pct != null, 'CLV, average ticket, returning revenue share');

console.log('4) marketing spend → CAC per channel');
const today = new Date().toISOString().slice(0, 10);
const sp = await admin('/retention/spend', { method: 'POST', body: { channel: 'instagram', amount: 50, period_from: today.slice(0, 8) + '01', period_to: today } });
ok(sp.status === 200, 'ad spend recorded');
const ig = (await admin('/retention/dashboard')).data.by_source.find((s) => s.source === 'instagram');
ok(ig.spend >= 50 && ig.cac > 0, `CAC calculated (${ig.cac} JD per new customer)`);
ok((await cashier('/retention/spend', { method: 'POST', body: { channel: 'instagram', amount: 1, period_from: today, period_to: today } })).status === 403, 'cashier cannot record ad spend');
await admin('/retention/spend/' + sp.data.id, { method: 'DELETE' });

console.log('5) reminders: consent, approval, no duplicates');
// make the engine see a due wash reminder: short default interval and no personal rhythm
await admin('/retention/settings', { method: 'PUT', body: { retention: { holdout_pct: 0, min_gap_days: 0, rules: { wash: { personal: false, interval_days: 0 } } } } });
let run = (await admin('/retention/run', { method: 'POST', body: { dry: false, customer: cid } })).data;
const mine = run.items.filter((x) => x.customer_id === cid); if (process.env.DBG) console.log(JSON.stringify(mine));
ok(mine.length && mine.every((x) => !x.reason), 'consented customer gets the reminder');
ok((run.skipped['لا توجد موافقة مسجلة على الرسائل'] || 0) > 0, 'customers without consent are held back');
let ap = (await admin('/retention/approvals')).data.filter((m) => m.customer_name?.includes(uniq));
ok(ap.length >= 1 && ap[0].body.includes('/stop/'), 'message waits for approval and carries the stop link');
const run2 = (await admin('/retention/run', { method: 'POST', body: { dry: false, customer: cid } })).data;
ok(!run2.items.some((x) => x.customer_id === cid && !x.reason), 'running twice the same day prepares nothing new for the same customer');
const approve = await admin('/retention/approvals', { method: 'POST', body: { ids: [ap[0].id], action: 'approve', body: ap[0].body + ' 🎁' } });
ok(approve.status === 200 && approve.data.done === 1, 'owner approves (with an edited text)');
const out = (await admin('/messages')).data.rows.find((m) => m.id === ap[0].id);
ok(out && out.status !== 'pending_approval' && out.body.endsWith('🎁'), 'approved message leaves the queue with the edited text');

console.log('6) visit after the reminder is attributed');
await visitAndPay(plate);
const after = (await admin('/retention/customers/' + cid)).data;
ok(after.reminders.some((r) => r.converted_at), 'the reminder is marked as converted when the customer came back');

console.log('7) stop link (no login)');
const token = ap[0].body.match(/\/stop\/([\w-]+)/)[1];
let st = await fetch(BASE + '/api/public/stop/' + token, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"stop":true}' });
ok(st.status === 200, 'customer stops messages from the link');
p = (await admin('/retention/customers/' + cid)).data;
ok(p.no_messages === 1 && p.consent_reminders === 0, 'opt-out stored; no reminder can be prepared any more');
run = (await admin('/retention/run', { method: 'POST', body: { dry: true, customer: cid } })).data;
ok(!run.items.some((x) => x.customer_id === cid && !x.reason), 'engine skips the opted-out customer');
ok((await fetch(BASE + '/api/public/stop/not-a-real-token-123456789')).status === 404, 'bad stop token → 404');

console.log('8) loyalty: per-department rate, milestone, expiry settings');
await admin('/retention/settings', { method: 'PUT', body: { loyalty: { enabled: true, earn_per_jod: 1, dept_rates: { oil: 3 }, milestones: [{ visits: 1, points: 77 }] } } });
const plate2 = '42-' + uniq.slice(-5);
const a = await visitAndPay(plate2, { customer: { name: 'زبون نقاط ' + uniq, phone: '0781' + uniq.padStart(6, '0').slice(-6) } }, 'oil', oilSvc);
const c2 = a.visit.customer_id;
const total1 = (await admin('/invoices/' + a.visit.invoice_id)).data.total;
const L1 = (await admin('/customers/' + c2 + '/loyalty')).data;
const earn1 = L1.moves.find((m) => m.kind === 'earn')?.points;
ok(earn1 === Math.floor(total1 * 3 + 1e-9), `oil earns 3 points per JD (${earn1} for ${total1} JD)`);
ok(L1.moves.some((m) => m.kind === 'milestone' && m.points === 77), 'visit milestone bonus awarded on the milestone visit (+77)');
const w2 = await visitAndPay(plate2, {}, 'wash', washSvc);
const wTotal = (await admin('/invoices/' + w2.visit.invoice_id)).data.total;
const L2 = (await admin('/customers/' + c2 + '/loyalty')).data;
ok(L2.moves.filter((m) => m.kind === 'milestone').length === 1, 'milestone is awarded only once');
const earn2 = L2.moves.find((m) => m.kind === 'earn' && m.invoice_id === w2.visit.invoice_id)?.points;
ok(earn2 === Math.floor(wTotal + 1e-9), `wash earns at the default 1 point per JD (${earn2} for ${wTotal} JD)`);
await admin('/retention/settings', { method: 'PUT', body: { loyalty: { dept_rates: {}, milestones: [] }, retention: { holdout_pct: 10, min_gap_days: 7, rules: { wash: { personal: true, interval_days: 14 } } } } });

console.log('9) duplicates & merge');
const dupA = await admin('/customers', { method: 'POST', body: { name: 'مكرر ' + uniq, phone: '0770' + uniq.padStart(6, '0').slice(-6) } });
const dupB = await admin('/customers', { method: 'POST', body: { name: 'مكرر ' + uniq, phone: '+962770' + uniq.padStart(6, '0').slice(-6) } });
ok(dupA.status === 200, 'customer created from the customers page');
const groups = (await admin('/retention/duplicates')).data;
const g = groups.find((x) => x.some((c) => c.id === dupA.data.id));
if (dupB.status === 200) {
  ok(g && g.some((c) => c.id === dupB.data.id), 'same phone in two formats is flagged as a duplicate');
  const m = await admin(`/customers/${dupB.data.id}/merge`, { method: 'POST', body: { into: dupA.data.id } });
  ok(m.status === 200, 'merge into the kept profile');
  ok(!(await admin('/retention/duplicates')).data.some((x) => x.some((c) => c.id === dupB.data.id)), 'merged profile no longer listed');
} else ok(dupB.status === 400, 'the same phone (other format) is refused at creation');

console.log('10) Rana (Customer Retention Manager) in the AI office');
const office = (await admin('/ai/office')).data;
ok(office.agents.some((x) => x.id === 'rana') && office.reports.rana?.findings?.length, 'Rana reports daily with findings');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
