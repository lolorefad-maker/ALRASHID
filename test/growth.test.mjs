// End-to-end test of the 13 growth/ops upgrades. Run with the server up on demo data: `node test/growth.test.mjs`
import http from 'node:http';
import crypto from 'node:crypto';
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
const pub = async (path, body) => {
  const res = await fetch(BASE + '/api/public' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  return { status: res.status, data: await res.json() };
};

// a local webhook receiver that checks the signature
const got = [];
let SECRET = '';
const srv = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const ts = req.headers['x-rashed-timestamp'];
    const sig = 'sha256=' + crypto.createHmac('sha256', SECRET).update(`${ts}.${b}`).digest('hex');
    got.push({ event: req.headers['x-rashed-event'], valid: sig === req.headers['x-rashed-signature'], body: JSON.parse(b) });
    res.writeHead(200); res.end('ok');
  });
}).listen(0);
const HOOK = `http://localhost:${srv.address().port}/hook`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const admin = await session('admin');
const cashier = await session('cashier');

console.log('12) webhooks');
let r = await admin('/webhooks', { method: 'POST', body: { name: 'test', url: HOOK, events: ['invoice.issued', 'visit.opened', 'feedback.received', 'inspection.decided'] } });
ok(r.status === 200 && r.data.secret?.startsWith('whsec_'), 'webhook created, secret shown once');
SECRET = r.data.secret; const hookId = r.data.id;
r = await admin('/webhooks', { method: 'POST', body: { name: 'bad', url: 'http://169.254.169.254/latest', events: ['ping'] } });
ok(r.status === 400, 'internal-network / non-https URL refused');
r = await admin(`/webhooks/${hookId}/test`, { method: 'POST' });
ok(r.data.status === 'sent' && r.data.code === 200, 'test ping delivered');

console.log('6) referral + 5) promo setup');
const services = (await admin('/services')).data;
const washSvc = services.find((s) => s.dept === 'wash' && s.size_class === 'sedan');
const oilSvc = services.find((s) => s.dept === 'oil');
const tag = Date.now() % 100000;
const friendPhone = '0791' + String(100000 + (tag % 899999)).padStart(6, '0');
const referrerPhone = '0781' + String(100000 + ((tag * 7) % 899999)).padStart(6, '0');
let v = await cashier('/visits', { method: 'POST', body: { plate: `7-${tag}`, customer: { name: 'الداعي ' + tag, phone: referrerPhone } } });
const refInv = (await admin('/invoices/' + v.data.invoice_id)).data;
const referrerId = refInv.customer_id;
r = await admin(`/customers/${referrerId}/growth`);
ok(/^R\d{5}[A-Z]$/.test(r.data.ref_code) && r.data.portal.includes('/me/'), `referral code ${r.data.ref_code} + portal link`);
const refCode = r.data.ref_code;
const portalToken = r.data.portal.split('/me/')[1];
const code = 'T' + tag;
r = await admin('/promos', { method: 'POST', body: { code, kind: 'percent', value: 10, max_uses: 1 } });
ok(r.status === 200 && r.data.code === code, 'promo code created');

console.log('1) tracking');
v = await cashier('/visits', { method: 'POST', body: { plate: `8-${tag}`, customer: { name: 'الصديق ' + tag, phone: friendPhone } } });
const inv = v.data.invoice_id;
await wait(300);
ok(got.some((g) => g.event === 'visit.opened' && g.valid), 'visit.opened webhook delivered with valid signature');
const friendId = (await admin('/invoices/' + inv)).data.customer_id;
r = await admin(`/customers/${friendId}/referral`, { method: 'POST', body: { code: refCode } });
ok(r.status === 200 && r.data.referred_by.id === referrerId, 'friend linked to referrer by code');
r = await admin(`/customers/${friendId}/referral`, { method: 'POST', body: { code: refCode } });
ok(r.status === 400, 'cannot be referred twice');
await cashier(`/invoices/${inv}/lines`, { method: 'POST', body: { dept: 'wash', entries: [{ kind: 'service', service_id: washSvc.id }] } });
r = await cashier(`/invoices/${inv}/track-link`);
const token = r.data.url.split('/t/')[1];
ok(token?.length >= 20, 'tracking link issued');
r = await pub('/track/' + token);
ok(r.status === 200 && r.data.stage === 'received' && r.data.depts[0].status === 'waiting', 'tracking page: received / waiting');
r = await pub('/track/xxxxxxxxxxxxxxxxxxxxxxxxx');
ok(r.status === 404, 'unknown token → 404');

console.log('9) wait times');
r = await admin('/wait-times');
const w = r.data.find((x) => x.dept === 'wash');
ok(w && w.queue >= 1 && w.minutes >= 0, `wash queue ${w?.queue}, wait ${w?.minutes} min`);
r = await pub('/site');
ok(r.data.wait_times && Object.keys(r.data.wait_times).length > 0, 'website API publishes wait times');

console.log('2) inspection + 3) online approval');
r = await cashier(`/invoices/${inv}/inspection`, { method: 'POST', body: {} });
ok(r.data.inspection.items.length >= 15, `inspection started with ${r.data.inspection.items.length} checks`);
const items = r.data.inspection.items;
const tyre = items.find((i) => i.dept === 'tires'), oilItem = items.find((i) => i.dept === 'oil');
const okItem = items.find((i) => i.dept === 'electric');
await cashier('/inspection-items/' + okItem.id, { method: 'PUT', body: { status: 'ok' } });
r = await cashier('/inspection-items/' + oilItem.id, { method: 'PUT', body: { status: 'urgent', note: 'الزيت أسود ومنخفض', service_id: oilSvc.id } });
ok(r.data.inspection.items.find((i) => i.id === oilItem.id).price === oilSvc.price, 'recommended service priced from the list');
r = await cashier('/inspection-items/' + tyre.id, { method: 'PUT', body: { status: 'watch', price: 5, photo: 'data:text/html;base64,PHNjcmlwdD4=' } });
ok(r.status === 400, 'non-image photo rejected');
await cashier('/inspection-items/' + tyre.id, { method: 'PUT', body: { status: 'watch', price: 5, note: 'نقشة 3 ملم' } });
r = await pub(`/track/${token}/inspection`);
ok(r.status === 404, 'inspection hidden from customer until sent');
r = await cashier(`/invoices/${inv}/inspection/send`, { method: 'POST', body: { notes: 'فحص عام' } });
ok(r.status === 200 && r.data.message?.id, 'inspection report sent to customer outbox');
r = await pub(`/track/${token}/inspection`);
ok(r.status === 200 && r.data.items.length === 3 && r.data.summary.urgent === 1, 'customer sees checked items only');
const before = (await admin('/invoices/' + inv)).data.lines.length;
r = await pub(`/track/${token}/decide`, { item_id: oilItem.id, decision: 'approved' });
ok(r.status === 200 && r.data.line_id, 'customer approved → line created');
r = await pub(`/track/${token}/decide`, { item_id: oilItem.id, decision: 'declined' });
ok(r.status === 400, 'decision cannot be changed by the customer');
r = await pub(`/track/${token}/decide`, { item_id: tyre.id, decision: 'declined' });
ok(r.status === 200 && !r.data.line_id, 'declined → nothing added');
r = await pub(`/track/${token}/decide`, { item_id: okItem.id, decision: 'approved' });
ok(r.status === 400, 'an OK item needs no approval');
const after = (await admin('/invoices/' + inv)).data;
ok(after.lines.length === before + 1 && after.lines.some((l) => l.service_id === oilSvc.id), 'approved oil service is on the job card');
await wait(200);
ok(got.some((g) => g.event === 'inspection.decided' && g.valid), 'inspection.decided webhook');

console.log('5) promo code on the invoice');
r = await cashier(`/invoices/${inv}/promo`, { method: 'POST', body: { code: 'NOPE' } });
ok(r.status === 400, 'unknown code refused');
r = await cashier(`/invoices/${inv}/promo`, { method: 'POST', body: { code: code.toLowerCase() } });
const sub = after.subtotal;
ok(r.status === 200 && Math.abs(r.data.discount - Math.round(sub * 100) / 1000) < 0.002, `10% applied (${r.data.discount}) without discount permission`);

console.log('11) commissions (worker on the line)');
const emps = (await admin('/employees')).data;
const worker = (Array.isArray(emps) ? emps : emps.rows || []).find((e) => e.dept === 'wash') || (Array.isArray(emps) ? emps : emps.rows)[0];
const washLine = after.lines.find((l) => l.dept === 'wash');
await admin(`/invoices/${inv}/lines/${washLine.id}`, { method: 'PUT', body: { worker_id: worker.id } });
r = await admin('/ops/commissions', { method: 'PUT', body: { wash: 10 } });
ok(r.status === 200 && r.data.rates.wash === 10, 'commission rate saved');
r = await admin('/ops/commissions', { method: 'PUT', body: { wash: 80 } });
ok(r.status === 400, 'unreasonable rate refused');

console.log('issue → promo used, referral points, webhook');
r = await cashier(`/invoices/${inv}/issue`, { method: 'POST', body: { payment_method: 'cash' } });
ok(r.status === 200 && r.data.status === 'issued', `issued ${r.data.number}`);
const promo = (await admin('/promos')).data.find((p) => p.code === code);
ok(promo.used === 1, 'promo usage counted');
const lf = (await admin(`/customers/${friendId}/loyalty`)).data, lr = (await admin(`/customers/${referrerId}/loyalty`)).data;
ok(lf.moves.some((m) => m.kind === 'referral_friend') && lr.moves.some((m) => m.kind === 'referral'), 'friend and referrer both rewarded once');
await wait(300);
const issuedHook = got.find((g) => g.event === 'invoice.issued');
ok(issuedHook?.valid && issuedHook.body.data.number === r.data.number, 'invoice.issued webhook with signed payload');
r = await admin('/ops/commissions');
const wc = r.data.rows.find((x) => x.id === worker.id);
ok(wc && wc.commission > 0, `commission computed (${wc?.commission})`);

console.log('4) feedback');
r = await pub('/track/' + token);
ok(r.data.stage === 'paid' && r.data.feedback && !r.data.feedback.done, 'tracking shows paid + rating form');
r = await pub(`/track/${token}/feedback`, { score: 9 });
ok(r.status === 400, 'score out of range refused');
r = await pub(`/track/${token}/feedback`, { score: 2, comment: 'انتظرت كثير', tags: ['الانتظار'] });
ok(r.status === 200 && r.data.points === 20, 'feedback saved, 20 internal-survey points');
r = await pub(`/track/${token}/feedback`, { score: 5 });
ok(r.status === 400, 'one rating per visit');
r = await admin('/feedback');
const fb = r.data.rows.find((x) => x.invoice_id === inv);
ok(fb && r.data.stats.open_issues >= 1, 'low score appears in recovery queue');
r = await admin(`/feedback/${fb.id}/resolve`, { method: 'POST', body: { resolution: 'اتصلنا واعتذرنا' } });
ok(r.status === 200, 'low score resolved');
r = await admin('/growth/settings', { method: 'PUT', body: { feedback: { enabled: true, points: 20, google_url: 'https://evil.example.com/x', low_score: 3 } } });
ok(r.status === 400, 'only Google URLs accepted for the review link');
await wait(200);
ok(got.some((g) => g.event === 'feedback.received' && g.valid), 'feedback.received webhook');

console.log('8) portal');
r = await pub('/portal/' + portalToken);
ok(r.status === 200 && r.data.referral?.code === refCode && r.data.points.balance >= 50, `portal: ${r.data.points?.balance} points, referral code`);

console.log('7) campaigns');
r = await admin('/campaigns/preview', { method: 'POST', body: { segment: 'all', body: 'مرحباً {name} رصيدك {points}' } });
ok(r.status === 200 && r.data.audience > 0 && !r.data.sample[0].text.includes('{'), `preview audience ${r.data.audience}`);
r = await admin('/campaigns', { method: 'POST', body: { name: 'اختبار', segment: 'new', params: { days: 1 }, body: 'أهلاً {name}' } });
ok(r.status === 200 && r.data.queued >= 1, `campaign queued ${r.data.queued}`);

console.log('10) targets + 13) health');
r = await admin('/ops/targets', { method: 'PUT', body: { wash: 100, oil: 200 } });
ok(r.status === 200 && r.data.total.daily_target === 300 && r.data.rows.find((x) => x.dept === 'wash').today > 0, 'targets saved and progress computed');
r = await cashier('/ops/targets', { method: 'PUT', body: { wash: 1 } });
ok(r.status === 403, 'cashier cannot change targets');
r = await admin('/ops/health');
ok(r.status === 200 && r.data.checks.length >= 5, `health: ${r.data.checks.map((c) => (c.ok ? '✓' : '!') + c.key).join(' ')}`);
r = await cashier('/ops/health');
ok(r.status === 403, 'cashier cannot see system health');

console.log('void → promo given back');
r = await admin(`/invoices/${inv}/void`, { method: 'POST', body: { reason: 'اختبار الإلغاء' } });
ok(r.status === 200 && (await admin('/promos')).data.find((p) => p.code === code).used === 0, 'promo usage returned on void');

await admin('/webhooks/' + hookId, { method: 'DELETE' });
await admin('/ops/targets', { method: 'PUT', body: {} });
await admin('/ops/commissions', { method: 'PUT', body: {} });
srv.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
