// Every feature added after the "what is missing" review, end-to-end over HTTP like real staff and customers use it:
// 2FA, password reset, customer messages, receipt link, loyalty points, wash subscriptions, appointments (staff + public page),
// waiting-room screen, camera retention, offline sync, off-site backups (folder + an S3 server), JoFotara preflight, health.
// Server must be running. Run: node test/features.e2e.mjs   (never sends anything to JoFotara, WhatsApp or SMS)
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { totp } from '../server/lib/totp.js';
import { decryptBuffer } from '../server/lib/backup-crypto.js';

const BASE = process.env.BASE || 'http://localhost:4100', PW = process.env.DEMO_PASSWORD || 'Rashed@2026';
let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m, extra !== undefined ? JSON.stringify(extra).slice(0, 300) : ''); } };
const raw = (p, body, method, headers = {}) => fetch(BASE + '/api' + p, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined })
  .then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }));
const login = (username, password = PW) => raw('/auth/login', { username, password });
const as = (token, branch = 1) => (p, body, method) => raw(p, body, method, { Authorization: 'Bearer ' + token, 'X-Branch': String(branch) });
async function session(u) { const r = await login(u); if (!r.data?.token) throw new Error('login failed ' + u + ' ' + JSON.stringify(r.data)); return as(r.data.token); }
const admin = await session('admin'), cashier = await session('cashier');
const rnd = (n) => String(crypto.randomInt(10 ** (n - 1), 10 ** n));
const plate = () => `${10 + crypto.randomInt(40)}-${rnd(5)}`;
const phone = () => `079${rnd(7)}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const msgs = async () => (await admin('/messages')).data.rows;

const meta = (await admin('/meta')).data;
const S0 = meta.settings;
const services = (await admin('/services')).data;
const wash = services.find((s) => s.dept === 'wash' && s.active !== 0 && s.price > 3);
const oilSvc = services.find((s) => s.dept === 'oil' && s.active !== 0);
// a known, reachable configuration for the run (restored at the end)
await admin('/settings/messaging', { value: { enabled: true, provider: 'link', auto: { car_ready: true, receipt: true, oil_reminder: true, appointment: true, appointment_reminder: true, subscription: true } } }, 'PUT');
await admin('/settings/loyalty', { value: { enabled: true, earn_per_jod: 1, point_value: 0.01, min_redeem: 100 } }, 'PUT');
await admin('/settings/booking', { value: { enabled: true, online: true } }, 'PUT');

async function carWithWash(p, ph, name = 'عميل اختبار') {
  const v = (await cashier('/visits', { plate: p, customer: { name, phone: ph } })).data;
  const inv = (await cashier(`/invoices/${v.invoice_id}/lines`, { dept: 'wash', entries: [{ kind: 'service', service_id: wash.id }] })).data.invoice;
  return { visit: v, inv, line: inv.lines.find((l) => l.dept === 'wash') };
}

// ------------------------------------------------------------------------------------------------
console.log('1) two-step verification (2FA)');
const uname = 'qa2fa' + rnd(5);
const uid = (await admin('/users', { username: uname, name: 'موظف تجربة', password: PW, role: 'cashier', phone: phone() })).data.id;
ok(uid, 'owner created a staff account with a phone number');
let t = (await login(uname)).data;
ok(t.token && !t.need_otp, 'without 2FA: password alone logs in');
const me = as(t.token);
const setup = (await me('/auth/2fa/setup', {})).data;
ok(/^[A-Z2-7]{32}$/.test(setup.secret) && setup.uri.startsWith('otpauth://totp/'), 'setup gives a secret + QR link for Google/Microsoft Authenticator');
ok((await me('/auth/2fa/enable', { code: '000000' })).status === 400, 'a wrong code does not enable it');
const en = (await me('/auth/2fa/enable', { code: totp(setup.secret) })).data;
ok(en.recovery_codes?.length === 8 && /^[A-Z0-9]{5}-[A-Z0-9]{5}$/.test(en.recovery_codes[0]), 'enabled with the app code; 8 one-time recovery codes shown once');
t = (await login(uname)).data;
ok(t.need_otp && t.ticket && !t.token, 'now the password alone is not enough: asks for the code');
ok((await raw('/auth/login/otp', { ticket: t.ticket, code: '123456' })).status === 400, 'wrong code refused');
let o = (await raw('/auth/login/otp', { ticket: t.ticket, code: en.recovery_codes[0] })).data;
ok(o.token, 'a recovery code logs in (lost phone)');
t = (await login(uname)).data;
ok((await raw('/auth/login/otp', { ticket: t.ticket, code: en.recovery_codes[0] })).status === 400, 'the same recovery code cannot be used twice');
o = (await raw('/auth/login/otp', { ticket: t.ticket, code: totp(setup.secret, Date.now() + 30000) })).data;
ok(o.token, 'the app code logs in');
ok((await raw('/auth/login/otp', { ticket: t.ticket, code: totp(setup.secret, Date.now() + 30000) })).status === 400, 'the login ticket is single-use');
const sso = await raw('/auth/sso-code', { username: uname, password: PW });
ok(sso.status >= 400 && !sso.data?.code, 'jumping to a linked system (café) also needs the code');
ok((await as(o.token)('/auth/2fa/disable', { password: PW, code: '111111' })).status === 400, 'cannot switch 2FA off without a valid code');
ok((await cashier(`/users/${uid}/reset-2fa`, {})).status === 403, 'a cashier cannot remove anyone\'s 2FA');
ok((await admin(`/users/${uid}/reset-2fa`, { reason: 'فقد موبايله' })).data?.ok, 'owner removes 2FA of a staff member who lost the phone');
ok((await as(o.token)('/auth/me')).data?.user == null, '…and that logs the staff member out everywhere');
ok((await login(uname)).data.token, 'password alone works again for that account');
console.log('   required for a role');
const acc = 'qaacc' + rnd(5);
const accId = (await admin('/users', { username: acc, name: 'محاسب تجربة', password: PW, role: 'accountant' })).data.id;
await admin('/settings/security', { value: { require_2fa_roles: ['accountant'] } }, 'PUT');
const accT = (await login(acc)).data.token;
const accMe = (await as(accT)('/auth/me')).data.user;
ok(accMe.must_setup_2fa === true, 'an accountant without 2FA is told to set it up');
const blocked = await as(accT)('/dashboard');
ok(blocked.status === 403 && blocked.data?.details?.code === 'setup_2fa', 'and cannot open anything else until it is set up');
await admin('/settings/security', { value: { require_2fa_roles: [] } }, 'PUT');
ok((await as(accT)('/dashboard')).status !== 403, 'requirement removed → access back');

console.log('2) forgotten password');
const codesBefore = (await msgs()).filter((m) => m.kind === 'reset_code').length;
const f1 = (await raw('/auth/forgot', { username: uname })).data, f2 = (await raw('/auth/forgot', { username: 'nobody' + rnd(6) })).data;
ok(f1.ok && f1.message === f2.message, 'same answer for a real and a fake account (no way to discover usernames)');
await wait(200);
ok((await msgs()).filter((m) => m.kind === 'reset_code').length === codesBefore, 'in "WhatsApp by tap" mode no code is left in a staff outbox (owner sends a link instead)');
const oldSess = (await login(uname)).data.token;
const link = (await admin(`/users/${uid}/reset-link`, {})).data;
ok(link.path.startsWith('/#/reset?t=') && link.phone?.startsWith('9627') && link.expires_hours === 24, 'owner makes a 24-hour reset link, with the staff phone for WhatsApp');
const tok = link.path.split('t=')[1];
ok((await raw('/auth/reset', { token: tok, next: 'short' })).status === 400, 'new password must be 8+ characters');
ok((await raw('/auth/reset', { token: tok, next: PW })).data?.ok, 'staff sets a new password from the link');
ok((await raw('/auth/reset', { token: tok, next: PW })).status === 400, 'the link works once');
ok((await as(oldSess)('/auth/me')).data?.user == null, 'every old session is logged out after the reset');
ok((await raw('/auth/reset', { username: uname, code: '123456', next: PW })).status === 400, 'a guessed SMS code is refused');
await admin(`/users/${uid}`, { active: false }, 'PUT'); await admin(`/users/${accId}`, { active: false }, 'PUT');

// ------------------------------------------------------------------------------------------------
console.log('3) customer messages: car ready + receipt link');
const P1 = plate(), PH1 = phone();
const c1 = await carWithWash(P1, PH1, 'سامي اختبار');
await cashier(`/invoices/${c1.visit.invoice_id}/lines/${c1.line.id}/start`, {});
await cashier(`/invoices/${c1.visit.invoice_id}/lines/${c1.line.id}/finish`, {});
await wait(300);
let ready = (await msgs()).find((m) => m.kind === 'car_ready' && m.ref_id === c1.visit.invoice_id);
ok(ready && ready.status === 'manual' && ready.body.includes(P1), 'wash finished → "your car is ready" message prepared automatically');
ok(ready?.link?.startsWith('https://wa.me/9627') && ready.link.includes(encodeURIComponent(P1)), 'one tap opens WhatsApp with the customer number and text ready');
ok((await admin(`/messages/${ready.id}/sent`, {})).data?.ok, 'cashier marks it as sent');
let inv1 = (await cashier(`/invoices/${c1.visit.invoice_id}/issue`, { payment_method: 'cash' })).data;
ok(inv1.number && inv1.status === 'issued', `invoice ${inv1.number} issued (${inv1.total} JOD)`);
await wait(300);
const rec = (await msgs()).find((m) => m.kind === 'receipt' && m.ref_id === inv1.id);
const rtok = rec?.body.match(/\/r\/([\w-]{20,})/)?.[1];
ok(rec && rtok, 'receipt message with a private invoice link prepared');
const pub = await raw('/public/receipt/' + rtok);
ok(pub.status === 200 && pub.data.number === inv1.number && Math.abs(pub.data.total - inv1.total) < 0.001, 'the customer opens the invoice on the phone without logging in');
ok(!JSON.stringify(pub.data).match(/cost|created_by|notes|customer_id/), 'the public invoice shows no costs, staff or internal notes');
ok((await raw('/public/receipt/' + 'x'.repeat(30))).status === 404, 'a guessed link shows nothing');
const page = await fetch(BASE + '/r/' + rtok);
ok(page.status === 200 && (await page.text()).includes('/api/public/receipt/'), 'the /r/… page is served');
const cust1 = inv1.customer_id;
await admin('/customers/' + cust1, { no_messages: true }, 'PUT');
ok((await cashier(`/invoices/${inv1.id}/notify-ready`, {})).status === 400, 'customer who asked for no messages gets none');
await admin('/customers/' + cust1, { no_messages: false }, 'PUT');

// ------------------------------------------------------------------------------------------------
console.log('4) loyalty points');
let loy = (await admin(`/customers/${cust1}/loyalty`)).data;
ok(loy.balance === Math.floor(inv1.total), `earned ${loy.balance} points (1 per JOD) on the first invoice`);
await admin('/settings/loyalty', { value: { earn_per_jod: 40 } }, 'PUT'); // fast-forward a loyal customer
await cashier(`/visits/${c1.visit.visit_id}/exit`, {});
const c2 = await carWithWash(P1, PH1);
const inv2 = (await cashier(`/invoices/${c2.visit.invoice_id}/issue`, { payment_method: 'card' })).data;
await admin('/settings/loyalty', { value: { earn_per_jod: 1 } }, 'PUT');
await cashier(`/visits/${c2.visit.visit_id}/exit`, {});
const balBefore = (await admin(`/customers/${cust1}/loyalty`)).data.balance;
ok(balBefore >= 100, `balance now ${balBefore} points`);
const c3 = await carWithWash(P1, PH1);
const id3 = c3.visit.invoice_id;
ok(c3.inv.points_balance === balBefore, 'the job card shows the customer points');
ok((await cashier(`/invoices/${id3}/points`, { points: 50 })).status === 400, 'below the minimum (100) refused');
ok((await cashier(`/invoices/${id3}/points`, { points: balBefore + 1 })).status === 400, 'more than the balance refused');
const before3 = (await cashier('/invoices/' + id3)).data.total;
const pts = 100;
let d3 = (await cashier(`/invoices/${id3}/points`, { points: pts })).data;
ok(Math.abs(d3.points_discount - 1) < 0.0001 && Math.abs(d3.total - (before3 - 1)) < 0.001, `100 points = 1.000 JOD off (${before3} → ${d3.total})`);
const inv3 = (await cashier(`/invoices/${id3}/issue`, { payment_method: 'cash' })).data;
const adminTok = (await login('admin')).data.token;
const xml3 = await (await fetch(`${BASE}/api/einvoice/${inv3.id}/xml`, { headers: { Authorization: 'Bearer ' + adminTok, 'X-Branch': '1' } })).text();
const payable = Number(xml3.match(/<cbc:PayableAmount[^>]*>([\d.]+)</)?.[1]);
ok(Math.abs(payable - inv3.total) < 0.001, `JoFotara XML payable ${payable} = invoice total ${inv3.total} (points counted as a discount)`);
loy = (await admin(`/customers/${cust1}/loyalty`)).data;
ok(loy.balance === balBefore - pts + Math.floor(inv3.total), `after issue: −100 redeemed, +${Math.floor(inv3.total)} earned → ${loy.balance}`);
await admin(`/invoices/${inv3.id}/void`, { reason: 'اختبار إلغاء النقاط' });
loy = (await admin(`/customers/${cust1}/loyalty`)).data;
ok(loy.balance === balBefore, 'voiding the invoice gives the points back and removes what it earned');
const tb = (await admin('/accounting/trial')).data;
ok(tb.balanced, `ledger still balanced (debit ${tb.totals.debit.toFixed(3)} = credit ${tb.totals.credit.toFixed(3)})`);
await cashier(`/visits/${c3.visit.visit_id}/exit`, { force: true, reason: 'test' });

// ------------------------------------------------------------------------------------------------
console.log('5) wash subscriptions');
const plan = (await admin('/sub-plans', { name: 'باقة اختبار ' + rnd(3), price: 20, days: 30, washes: 2, dept: 'wash' })).data;
ok(plan.id, 'owner created a package: 2 washes / 30 days / 20 JOD');
ok((await cashier('/sub-plans', { name: 'x', price: 1, days: 1 })).status === 403, 'a cashier cannot create packages');
const P2 = plate(), PH2 = phone();
const sold = (await cashier('/subscriptions/sell', { plan_id: plan.id, plate: P2, customer: { name: 'مشترك اختبار', phone: PH2 }, payment_method: 'cash' })).data;
ok(sold.subscription?.washes_total === 2 && sold.invoice?.number && Math.abs(sold.invoice.total - 20) < 0.001, `sold as a normal invoice ${sold.invoice?.number} (20 JOD, VAT, cash drawer)`);
await wait(300);
ok((await msgs()).some((m) => m.kind === 'receipt' && m.ref_id === sold.invoice.id), 'subscriber gets the invoice link');
const s1 = await carWithWash(P2, PH2);
ok(s1.inv.subscription?.id === sold.subscription.id && s1.inv.subscription.remaining === 2, 'job card shows "subscribed: 2 washes left"');
let u1 = (await cashier('/subscriptions/use', { invoice_id: s1.visit.invoice_id, line_id: s1.line.id })).data;
ok(u1.lines.find((l) => l.id === s1.line.id).line_total === 0 && u1.subscription?.remaining === 1, 'wash covered by the subscription: line 0 JOD, 1 left');
ok((await cashier('/subscriptions/use', { invoice_id: s1.visit.invoice_id, line_id: s1.line.id })).status === 400, 'the same wash cannot be counted twice');
u1 = (await cashier('/subscriptions/unuse', { invoice_id: s1.visit.invoice_id, line_id: s1.line.id })).data;
ok(u1.subscription?.remaining === 2 && u1.lines.find((l) => l.id === s1.line.id).line_total > 0, 'undo gives the wash back');
await cashier('/subscriptions/use', { invoice_id: s1.visit.invoice_id, line_id: s1.line.id });
const si1 = (await cashier(`/invoices/${s1.visit.invoice_id}/issue`, { payment_method: 'cash' })).data;
ok(si1.status === 'issued' && si1.total === 0, 'job card issued at 0 JOD');
await cashier(`/visits/${s1.visit.visit_id}/exit`, {});
const s2 = await carWithWash(P2, PH2);
await cashier('/subscriptions/use', { invoice_id: s2.visit.invoice_id, line_id: s2.line.id });
const s2x = (await cashier(`/invoices/${s2.visit.invoice_id}/lines`, { dept: 'wash', entries: [{ kind: 'service', service_id: wash.id }] })).data.invoice;
const extra = s2x.lines.filter((l) => l.dept === 'wash').find((l) => l.id !== s2.line.id);
ok((await cashier('/subscriptions/use', { invoice_id: s2.visit.invoice_id, line_id: extra.id })).status === 400, 'a third wash on a 2-wash package is refused (customer pays)');
await cashier(`/invoices/${s2.visit.invoice_id}/lines/${s2.line.id}`, null, 'DELETE');
let subs = (await admin(`/subscriptions?plate=${P2}`)).data;
ok(subs[0].washes_used === 1, 'deleting a covered line gives the wash back');
await cashier(`/invoices/${s2.visit.invoice_id}`, null, 'DELETE');
await cashier(`/visits/${s2.visit.visit_id}/exit`, { force: true, reason: 'test' });
await admin(`/invoices/${si1.id}/void`, { reason: 'اختبار إرجاع الغسلة' });
subs = (await admin(`/subscriptions?plate=${P2}`)).data;
ok(subs[0].washes_used === 0, 'voiding the job card gives its wash back');
await admin(`/invoices/${sold.invoice.id}/void`, { reason: 'اختبار إلغاء الاشتراك' });
subs = (await admin(`/subscriptions?plate=${P2}`)).data;
ok(subs[0].status === 'cancelled', 'voiding the sale invoice cancels the subscription');
await admin(`/sub-plans/${plan.id}`, { active: false }, 'PUT');

// ------------------------------------------------------------------------------------------------
console.log('6) appointments');
const br = (await admin('/branches')).data.find((b) => b.id === 1);
const closed = (await admin('/meta')).data.settings.booking.closed_days || [];
let day = new Date(Date.now() + 864e5);
while (closed.includes(day.getDay())) day = new Date(+day + 864e5);
const pad = (n) => String(n).padStart(2, '0');
const D = `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
const info = (await raw('/public/booking/' + br.code)).data;
ok(info.branch?.name && info.depts?.length && !JSON.stringify(info).includes('labor_cost'), `public booking page data for ${br.code} (no internal prices)`);
ok((await raw('/public/booking/NOPE')).status === 404, 'unknown branch: nothing');
const oilCap = (await admin('/meta')).data.settings.booking.capacity.oil;
let times = (await raw(`/public/booking/${br.code}/slots?date=${D}&dept=oil`)).data;
const washTimes = (await raw(`/public/booking/${br.code}/slots?date=${D}&dept=wash`)).data;
const T = times.find((x) => x >= '10:00' && washTimes.includes(x)) || times.find((x) => washTimes.includes(x));
ok(times.length > 5 && T, `${times.length} free times on ${D} for oil change`);
const book = (body) => raw('/public/booking/' + br.code, { name: 'زبون حجز', phone: phone(), plate: plate(), dept: 'oil', date: D, time: T, service_id: oilSvc?.id, ...body });
ok((await book({ website: 'http://spam' })).status === 400, 'bots that fill the hidden field are refused');
ok((await book({ phone: '123' })).status === 400, 'a wrong phone number is refused');
const bk = (await book({})).data;
ok(bk.ok && bk.token, `customer booked ${D} ${T} online`);
if (oilCap === 1) ok((await book({})).status === 400, 'the same time is now full (capacity 1)');
const st = (await raw('/public/booking-status/' + bk.token)).data;
ok(st.status === 'booked' && st.start_at.startsWith(`${D} ${T}`), 'customer sees the booking from the link in the message');
await wait(300);
ok((await msgs()).some((m) => m.kind === 'appointment' && m.body.includes('/book?c=' + bk.token)), 'confirmation message with a cancel link prepared');
ok((await raw('/public/booking-cancel/' + bk.token, {})).data?.ok, 'customer cancels from the link');
ok((await raw('/public/booking-cancel/' + bk.token, {})).status === 400, 'cannot cancel twice');
times = (await raw(`/public/booking/${br.code}/slots?date=${D}&dept=oil`)).data;
ok(times.includes(T), 'the cancelled time is free again');
const staffAppt = (await cashier('/appointments', { name: 'زبون هاتف', phone: phone(), dept: 'wash', date: D, time: T, plate: plate() })).data;
ok(staffAppt.id, 'reception books a phone call into the same system');
const list = (await cashier('/appointments?date=' + D)).data;
ok(list.some((a) => a.id === staffAppt.id && a.status === 'confirmed' && a.source === 'staff'), 'appointments list for the day');
const arr = (await cashier(`/appointments/${staffAppt.id}/arrive`, {})).data;
ok(arr.visit_id && arr.invoice_id, 'customer arrived → job card opened in one tap');
ok((await cashier(`/appointments/${staffAppt.id}`, { status: 'cancelled' }, 'PUT')).status === 400, 'an arrived appointment cannot be cancelled');
await cashier(`/visits/${arr.visit_id}/exit`, { force: true, reason: 'test' });
ok((await fetch(BASE + '/book/' + br.code)).status === 200 && (await fetch(BASE + '/book?c=x')).status === 200, '/book page served (booking + manage link)');

// ------------------------------------------------------------------------------------------------
console.log('7) waiting-room screen');
ok((await cashier('/display')).status === 403, 'a cashier cannot create screen links');
const disp = (await admin('/display', {})).data;
ok(disp.key && disp.path.startsWith('/screen?k='), 'owner creates the TV link');
const P3 = plate();
const c4 = await carWithWash(P3, phone());
await cashier(`/invoices/${c4.visit.invoice_id}/lines/${c4.line.id}/start`, {});
let scr = (await raw('/public/screen?k=' + disp.key)).data;
const mine = scr.cars?.find((c) => c.plate === P3.split('-')[0] + '-***' + P3.slice(-2));
ok(mine && mine.tone === 'work', `car shown as ${mine?.plate} "${mine?.stage}" — plate partly hidden`);
ok(!JSON.stringify(scr).includes(P3), 'the full plate never reaches the screen');
await cashier(`/invoices/${c4.visit.invoice_id}/lines/${c4.line.id}/finish`, {});
scr = (await raw('/public/screen?k=' + disp.key)).data;
ok(scr.cars.find((c) => c.plate === mine.plate)?.tone === 'ready' && scr.cars[0].tone === 'ready', '"ready to collect" moves to the top');
ok((await raw('/public/screen?k=wrong-key-1234')).status === 404, 'a wrong key shows nothing');
const disp2 = (await admin('/display', {})).data;
ok((await raw('/public/screen?k=' + disp.key)).status === 404 && (await raw('/public/screen?k=' + disp2.key)).status === 200, 'a new link disables the old one');
ok((await fetch(BASE + '/screen?k=' + disp2.key)).status === 200, '/screen page served');
await cashier(`/invoices/${c4.visit.invoice_id}`, null, 'DELETE').catch(() => {});
await cashier(`/visits/${c4.visit.visit_id}/exit`, { force: true, reason: 'test' });

// ------------------------------------------------------------------------------------------------
console.log('8) camera privacy');
const pg = await admin('/cameras/purge', {});
ok(pg.status === 200 && typeof pg.data.files === 'number', `retention purge ran (${pg.data.files} old images, ${pg.data.events ?? 0} old reads)`);
ok((await cashier('/cameras/purge', {})).status === 403, 'only the owner/manager can purge');

// ------------------------------------------------------------------------------------------------
console.log('9) branch without internet (offline queue → sync)');
const opV = crypto.randomUUID(), P4 = plate();
const pad2 = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const fiveAgo = pad2(new Date(Date.now() - 5 * 60000));
let sy = (await cashier('/offline/sync', { ops: [{ op_id: opV, kind: 'visit', payload: { plate: P4 }, at: fiveAgo }] })).data;
ok(sy.results[0].ok && sy.results[0].result.visit_id, 'car registered while offline arrives when the internet is back');
const vOpen = (await cashier('/visits/open')).data;
const vRow = (Array.isArray(vOpen) ? vOpen : vOpen.rows || []).find((v) => v.plate === P4);
ok(vRow && vRow.entered_at.slice(0, 16) === fiveAgo.slice(0, 16), 'with the real entry time from the device (5 minutes ago)');
sy = (await cashier('/offline/sync', { ops: [{ op_id: opV, kind: 'visit', payload: { plate: P4 }, at: fiveAgo }] })).data;
ok(sy.results[0].replay && sy.results[0].result.visit_id === vRow.id, 'sent twice (lost answer) → still one car, not two');
const cat = (await cashier('/pos/catalog')).data;
const item = (cat.items || cat).find((i) => i.kind !== 'service' && (i.qty ?? i.stock ?? 0) > 3 && i.price > 0);
const opS = crypto.randomUUID();
const sale = { ops: [{ op_id: opS, kind: 'pos_sale', payload: { lines: [{ item_id: item.id, qty: 1 }], payment_method: 'cash' }, at: pad2(new Date(Date.now() + 36e5)) }] };
sy = (await cashier('/offline/sync', sale)).data;
const sInv = sy.results[0].result;
ok(sy.results[0].ok && sInv.number, `offline sale became invoice ${sInv?.number}`);
const sDet = (await admin('/invoices/' + sInv.id)).data;
ok(sDet.offline_ref === opS && sDet.issued_at <= pad2(new Date(Date.now() + 1000)), 'marked as an offline sale; a time in the future is not trusted');
sy = (await cashier('/offline/sync', sale)).data;
ok(sy.results[0].replay && sy.results[0].result.id === sInv.id, 'replaying the sale does not sell (or take stock) twice');
sy = (await cashier('/offline/sync', { ops: [{ op_id: 'bad', kind: 'visit', payload: {} }, { op_id: crypto.randomUUID(), kind: 'hack', payload: {} }] })).data;
ok(!sy.results[0].ok && !sy.results[1].ok, 'bad operation ids and unknown kinds are refused');
await admin(`/invoices/${sInv.id}/void`, { reason: 'اختبار بيع بدون انترنت' });
await cashier(`/visits/${vRow.id}/exit`, { force: true, reason: 'test' });
const sw = await (await fetch(BASE + '/sw.js')).text();
const swPages = JSON.parse(sw.match(/const PAGES = (\[[^\]]+\])/)[1].replace(/'/g, '"'));
const missing = fs.readdirSync(new URL('../public/js/pages/', import.meta.url)).map((f) => f.replace('.js', '')).filter((f) => !swPages.includes(f));
ok(!missing.length, 'the app shell and every page are stored on the device for offline use', missing);

// ------------------------------------------------------------------------------------------------
console.log('10) off-site backups');
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(BASE); // the temp folder and fake S3 live on this machine
if (!LOCAL) console.log('   (skipped: needs the server on this machine)');
else {
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-offsite-'));
const KEY = 'test-only-' + rnd(8);
const got = [];
let s3Status = 200;
const s3 = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => { got.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) }); res.writeHead(s3Status); res.end(s3Status === 200 ? '' : '<Error>AccessDenied</Error>'); });
});
await new Promise((r) => s3.listen(0, '127.0.0.1', r));
const s3url = `http://127.0.0.1:${s3.address().port}`;
let h = (await admin('/backups/offsite')).data;
ok(h.configured === false && h.healthy === false && h.warning, 'not set up → the owner sees a warning');
await admin('/settings/backup', { value: { offsite_folder: dir, encrypt_key: KEY, s3_endpoint: s3url, s3_bucket: 'rashed-test', s3_access_key: 'AKIDTEST', s3_secret_key: 'test-secret', s3_region: 'auto', s3_prefix: 'alrashed' } }, 'PUT');
const pushed = (await admin('/backups/offsite', {})).data;
ok(pushed.ok && pushed.targets.folder?.ok && pushed.targets.s3?.ok && pushed.encrypted, 'backup copied to the synced folder and uploaded to the bucket, encrypted');
const fileName = fs.readdirSync(dir).find((f) => f.endsWith('.enc'));
ok(fileName && !fs.readdirSync(dir).some((f) => f.endsWith('.part')), `folder has ${fileName}`);
const encBuf = fs.readFileSync(path.join(dir, fileName));
ok(!encBuf.includes(Buffer.from('SQLite format 3')), 'the file is unreadable without the key');
ok(decryptBuffer(encBuf, KEY).subarray(0, 15).toString() === 'SQLite format 3', 'with the key it is a complete database again (restore works)');
let wrong = null; try { decryptBuffer(encBuf, 'nope'); } catch (e) { wrong = e.message; }
ok(wrong && /كلمة|مفتاح/.test(wrong), 'a wrong key gives a clear Arabic error');
const put = got.find((g) => g.method === 'PUT');
ok(put && put.url === `/rashed-test/alrashed/${encodeURIComponent(fileName)}`, `S3 PUT ${put?.url}`);
ok(put && /^AWS4-HMAC-SHA256 Credential=AKIDTEST\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/.test(put.headers.authorization), 'signed with AWS Signature V4 (works with R2 / B2 / S3)');
ok(put && put.headers['x-amz-content-sha256'] === crypto.createHash('sha256').update(put.body).digest('hex') && put.body.equals(encBuf), 'uploaded bytes are exactly the encrypted backup (hash checked)');
h = (await admin('/backups/offsite')).data;
ok(h.configured && h.healthy && h.encrypted && !h.warning, 'health: OK, encrypted');
s3Status = 403;
const bad = (await admin('/backups/offsite', {})).data;
ok(!bad.ok && bad.targets.s3?.ok === false && /403/.test(bad.targets.s3.error), 'a refused upload is reported, not hidden');
h = (await admin('/backups/offsite')).data;
ok(h.last?.ok === false && h.last_ok_at, 'last failure recorded, last good copy time kept');
s3.close();
await admin('/settings/backup', { value: { offsite_folder: '', encrypt_key: '', s3_endpoint: '', s3_bucket: '', s3_access_key: '', s3_secret_key: '' } }, 'PUT');
fs.rmSync(dir, { recursive: true, force: true });
}

// ------------------------------------------------------------------------------------------------
console.log('11) JoFotara go-live check + health');
const pf = (await admin('/einvoice/preflight')).data;
ok(Array.isArray(pf.checks) && pf.checks.length >= 7 && typeof pf.ready === 'boolean', `preflight lists ${pf.checks.length} checks (ready: ${pf.ready}) — nothing sent to JoFotara`);
ok(pf.checks.find((c) => c.label.includes('XML'))?.ok !== false, 'the XML of the latest invoice matches its total');
ok((await cashier('/einvoice/preflight')).status === 403, 'cashier cannot see it');
const hl = await raw('/health');
ok(hl.status === 200 && hl.data.ok === true && !JSON.stringify(hl.data).match(/user|invoice/), '/api/health for uptime monitors (no data)');

// ------------------------------------------------------------------------------------------------
await admin('/settings/messaging', { value: S0.messaging }, 'PUT');
await admin('/settings/loyalty', { value: S0.loyalty }, 'PUT');
await admin('/settings/booking', { value: S0.booking }, 'PUT');
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
