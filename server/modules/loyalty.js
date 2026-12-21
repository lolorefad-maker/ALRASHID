// Wash subscriptions (monthly packages) and loyalty points.
//  - A subscription is sold as a normal invoice (revenue booked at sale), then each covered wash on a job card is priced at 0
//    (line discount = full price, linked in sub_uses). Deleting the line or voiding the invoice gives the wash back.
//  - Points: earned on every issued invoice of a known customer, redeemed as an invoice discount (points_discount).
//    Moves are written inside the issue/void transaction, so a failed issue leaves no points behind.
import { all, one, insert, update, run, tx, nowLocal, today, addDays, getSetting, round3 } from '../core/db.js';
import { bad, notFound, num, str, required } from '../core/http.js';
import { perm, audit, ownRow, can } from '../core/auth.js';
import { normalizePlate, normalizePhone } from '../lib/util.js';
import { queueMessage } from '../lib/messaging.js';
import { addJob } from '../lib/scheduler.js';
import { issueInvoice, recalc, getInvoice } from './invoices.js';
import { upsertVehicle } from './customers.js';

const L = () => getSetting('loyalty') || {};

export function pointsBalance(customerId) {
  return one('SELECT COALESCE(SUM(points),0) p FROM loyalty_moves WHERE customer_id = ?', [customerId]).p;
}

/** the active subscription that covers this car today (with washes left) */
export function activeSubscription(branch, plate, dept = 'wash') {
  if (!plate) return null;
  const s = one(`SELECT s.*, p.name plan_name FROM subscriptions s JOIN sub_plans p ON p.id = s.plan_id
                 WHERE s.branch_id = ? AND s.plate = ? AND s.dept = ? AND s.status = 'active' AND s.start_date <= ? AND s.end_date >= ?
                   AND (s.washes_total IS NULL OR s.washes_used < s.washes_total) ORDER BY s.end_date LIMIT 1`, [branch, normalizePlate(plate), dept, today(), today()]);
  return s ? { ...s, remaining: s.washes_total == null ? null : s.washes_total - s.washes_used } : null;
}

/** inside issueInvoice's transaction: spend redeemed points, earn new ones */
export function loyaltyOnIssue(invId, userId) {
  const inv = one('SELECT * FROM invoices WHERE id = ?', [invId]);
  if (!inv.customer_id) {
    if (inv.points_used) throw bad('استبدال النقاط يحتاج تحديد العميل');
    return;
  }
  if (inv.points_used > 0) {
    if (pointsBalance(inv.customer_id) < inv.points_used) throw bad('رصيد نقاط العميل لا يكفي');
    if (inv.points_discount > round3(inv.subtotal - (inv.discount || 0)) + 0.0005) throw bad('قيمة النقاط أكبر من مبلغ الفاتورة بعد التعديل — أعد اختيار عدد النقاط');
    insert('loyalty_moves', { branch_id: inv.branch_id, customer_id: inv.customer_id, points: -inv.points_used, kind: 'redeem', invoice_id: invId, created_by: userId, note: `خصم ${inv.points_discount} د.أ` });
  }
  const c = L();
  if (!c.enabled) return;
  // points per JOD can differ per department (e.g. wash 2, oil 1): each department earns on its share of the bill
  const base = num(c.earn_per_jod, 1), rates = c.dept_rates || {};
  const lines = all('SELECT dept, SUM(line_total) t FROM invoice_lines WHERE invoice_id = ? GROUP BY dept', [invId]);
  const sum = lines.reduce((a, l) => a + l.t, 0);
  const rate = sum > 0 ? lines.reduce((a, l) => a + (l.t / sum) * num(rates[l.dept] ?? base, base), 0) : base;
  const earn = Math.floor(inv.total * rate + 1e-9);
  if (earn > 0) insert('loyalty_moves', { branch_id: inv.branch_id, customer_id: inv.customer_id, points: earn, kind: 'earn', invoice_id: invId, created_by: userId });
  // visit milestones (e.g. the 5th visit earns 100 bonus points) — once per milestone per customer
  const ms = Array.isArray(c.milestones) ? c.milestones : [];
  if (ms.length) {
    const visits = one("SELECT COUNT(DISTINCT date(issued_at)) n FROM invoices WHERE customer_id = ? AND status = 'issued'", [inv.customer_id]).n + (inv.status === 'issued' ? 0 : 1);
    for (const m of ms) {
      if (num(m.visits) > 0 && visits === num(m.visits) && num(m.points) > 0 && !one("SELECT id FROM loyalty_moves WHERE customer_id = ? AND kind = 'milestone' AND note = ?", [inv.customer_id, 'milestone:' + m.visits]))
        insert('loyalty_moves', { branch_id: inv.branch_id, customer_id: inv.customer_id, points: num(m.points), kind: 'milestone', invoice_id: invId, created_by: userId, note: 'milestone:' + m.visits });
    }
  }
}
/** daily: points older than the validity period expire (oldest points are spent first) */
export function expirePoints(day = today()) {
  const months = num(L().expiry_months, 0);
  if (!months) return 0;
  const cut = addDays(day, -Math.round(months * 30.4));
  let n = 0;
  for (const r of all(`SELECT customer_id, branch_id, SUM(CASE WHEN points > 0 AND date(created_at) < ? THEN points ELSE 0 END) old_plus,
                       SUM(CASE WHEN points < 0 THEN points ELSE 0 END) minus FROM loyalty_moves GROUP BY customer_id`, [cut])) {
    const expiring = r.old_plus + r.minus; // negatives consume the oldest points first
    if (expiring > 0) { insert('loyalty_moves', { branch_id: r.branch_id, customer_id: r.customer_id, points: -expiring, kind: 'expire', note: `انتهاء صلاحية النقاط الأقدم من ${cut}` }); n++; }
  }
  return n;
}
addJob('points_expiry', 'daily@03:30', (now) => expirePoints(today(now)));
/** inside the void transaction: undo the invoice's points, give back covered washes, cancel a subscription it sold */
export function loyaltyOnVoid(invId, userId) {
  for (const m of all(`SELECT customer_id, branch_id, SUM(points) p FROM loyalty_moves WHERE invoice_id = ? GROUP BY customer_id`, [invId]))
    if (m.p) insert('loyalty_moves', { branch_id: m.branch_id, customer_id: m.customer_id, points: -m.p, kind: 'reverse', invoice_id: invId, created_by: userId, note: 'إلغاء الفاتورة' });
  for (const u of all('SELECT * FROM sub_uses WHERE invoice_id = ?', [invId])) revertUse(u);
  run(`UPDATE subscriptions SET status = 'cancelled' WHERE invoice_id = ? AND status = 'active'`, [invId]);
}
function revertUse(u) {
  run('DELETE FROM sub_uses WHERE id = ?', [u.id]);
  run('UPDATE subscriptions SET washes_used = MAX(0, washes_used - 1) WHERE id = ?', [u.subscription_id]);
}
/** a covered line was deleted / its draft cancelled */
export function releaseLine(lineId) { for (const u of all('SELECT * FROM sub_uses WHERE line_id = ?', [lineId])) revertUse(u); }
export function releaseInvoice(invId) { for (const u of all('SELECT * FROM sub_uses WHERE invoice_id = ?', [invId])) revertUse(u); }

/** daily: expire finished subscriptions; tell customers 3 days before the end */
export function subscriptionJobs(day = today()) {
  const expired = run(`UPDATE subscriptions SET status = 'expired' WHERE status = 'active' AND end_date < ?`, [day]).changes;
  let notified = 0;
  for (const s of all(`SELECT s.*, p.name plan_name, c.phone, b.name branch_name FROM subscriptions s JOIN sub_plans p ON p.id = s.plan_id
                       LEFT JOIN customers c ON c.id = s.customer_id JOIN branches b ON b.id = s.branch_id
                       WHERE s.status = 'active' AND s.notified_at IS NULL AND s.end_date BETWEEN ? AND ?`, [day, addDays(day, 3)])) {
    const r = queueMessage({ branch_id: s.branch_id, customer_id: s.customer_id, phone: s.phone, kind: 'subscription', ref_type: 'subscription', ref_id: s.id,
      body: `اشتراك "${s.plan_name}" لسيارتك ${s.plate} في ${s.branch_name} ينتهي بتاريخ ${s.end_date}${s.washes_total != null ? ` (باقي ${s.washes_total - s.washes_used} غسلة)` : ''}. جدّده عند زيارتك القادمة.` });
    run('UPDATE subscriptions SET notified_at = ? WHERE id = ?', [nowLocal(), s.id]);
    if (r.id) notified++;
  }
  return { expired, notified };
}
addJob('subscriptions', 'daily@10:05', (now) => subscriptionJobs(today(now)));

export default (r) => {
  // ---- plans ----
  r.get('/api/sub-plans', perm('invoices.create', 'customers.manage'), (ctx) =>
    all(`SELECT p.*, (SELECT COUNT(*) FROM subscriptions s WHERE s.plan_id = p.id AND s.status = 'active') active_subs FROM sub_plans p WHERE p.branch_id = ? ${ctx.query.all ? '' : 'AND p.active = 1'} ORDER BY p.price`, [ctx.branch]));
  r.post('/api/sub-plans', perm('settings.manage'), (ctx) => {
    const b = ctx.body;
    required(b, ['name', 'price', 'days']);
    if (!(num(b.price) > 0) || !(num(b.days) >= 1)) throw bad('السعر والمدة يجب أن تكون أكبر من صفر');
    if (b.washes !== '' && b.washes != null && !(num(b.washes) >= 1)) throw bad('عدد الغسلات يجب أن يكون 1 أو أكثر (أو فارغاً لغير محدود)');
    const id = insert('sub_plans', { branch_id: ctx.branch, name: str(b.name, 80), price: round3(num(b.price)), days: Math.round(num(b.days)), washes: b.washes === '' || b.washes == null ? null : Math.round(num(b.washes)), dept: b.dept || 'wash' });
    audit(ctx, 'create', 'sub_plan', id, { summary: `باقة اشتراك: ${b.name} — ${b.price} د.أ` });
    return { id };
  });
  r.put('/api/sub-plans/:id', perm('settings.manage'), (ctx) => {
    const p = ownRow('sub_plans', ctx.params.id, ctx);
    update('sub_plans', p.id, { name: ctx.body.name ? str(ctx.body.name, 80) : undefined, price: ctx.body.price == null ? undefined : round3(num(ctx.body.price)), active: ctx.body.active === undefined ? undefined : ctx.body.active ? 1 : 0 });
    audit(ctx, 'update', 'sub_plan', p.id, { summary: `تعديل باقة ${p.name}` });
    return { ok: true };
  });

  // ---- subscriptions ----
  r.get('/api/subscriptions', perm('customers.manage', 'invoices.create'), (ctx) => {
    const where = ['s.branch_id = ?'], p = [ctx.branch];
    if (ctx.query.plate) { where.push('s.plate = ?'); p.push(normalizePlate(ctx.query.plate)); }
    if (ctx.query.customer_id) { where.push('s.customer_id = ?'); p.push(Number(ctx.query.customer_id)); }
    if (ctx.query.status) { where.push('s.status = ?'); p.push(ctx.query.status); }
    return all(`SELECT s.*, p.name plan_name, c.name customer_name, c.phone, i.number invoice_number FROM subscriptions s JOIN sub_plans p ON p.id = s.plan_id
                LEFT JOIN customers c ON c.id = s.customer_id LEFT JOIN invoices i ON i.id = s.invoice_id WHERE ${where.join(' AND ')} ORDER BY s.id DESC LIMIT 500`, p);
  });
  // sell a package: a normal invoice (cash drawer, VAT, ledger, JoFotara) + the subscription
  r.post('/api/subscriptions/sell', perm('invoices.issue'), (ctx) => {
    const b = ctx.body;
    const plan = ownRow('sub_plans', b.plan_id, ctx, 'الباقة غير موجودة');
    if (!plan.active) throw bad('الباقة متوقفة');
    const plate = normalizePlate(b.plate || '');
    if (!/^\d{1,2}-\d{4,5}$/.test(plate)) throw bad('رقم لوحة غير صالح');
    let customerId = b.customer_id ? ownRow('customers', b.customer_id, ctx).id : null;
    if (!customerId && (b.customer?.phone || b.customer?.name)) {
      const phone = normalizePhone(b.customer.phone);
      customerId = (phone && one('SELECT id FROM customers WHERE phone = ? AND branch_id = ?', [phone, ctx.branch])?.id)
        || insert('customers', { branch_id: ctx.branch, name: str(b.customer.name, 120) || 'عميل اشتراك', phone });
    }
    const veh = one('SELECT * FROM vehicles WHERE plate = ? AND branch_id = ?', [plate, ctx.branch]);
    customerId ||= veh?.customer_id || null;
    const vehicleId = upsertVehicle({ plate, customer_id: customerId }, ctx);
    const invId = tx(() => {
      const id = insert('invoices', { branch_id: ctx.branch, customer_id: customerId, vehicle_id: vehicleId, status: 'draft', created_by: ctx.user.id, notes: `اشتراك: ${plan.name}` });
      insert('invoice_lines', { invoice_id: id, group_id: 'sub', dept: plan.dept, kind: 'labor', description: `اشتراك ${plan.name} — ${plate}`, qty: 1, unit_price: plan.price, unit_cost: 0, meta: JSON.stringify({ sub_plan_id: plan.id, plate }) });
      recalc(id);
      return id;
    });
    let inv;
    try { inv = issueInvoice(invId, { payment_method: b.payment_method || 'cash' }, ctx); }
    catch (e) { run(`DELETE FROM invoices WHERE id = ? AND status = 'draft'`, [invId]); throw e; }
    // a new package starts when the current one for this car ends (no overlap, nothing lost)
    const cur = one(`SELECT MAX(end_date) d FROM subscriptions WHERE branch_id = ? AND plate = ? AND dept = ? AND status = 'active' AND end_date >= ?`, [ctx.branch, plate, plan.dept, today()])?.d;
    const start = cur ? addDays(cur, 1) : today();
    const subId = insert('subscriptions', { branch_id: ctx.branch, plan_id: plan.id, customer_id: customerId, plate, dept: plan.dept, start_date: start, end_date: addDays(start, plan.days - 1), washes_total: plan.washes, invoice_id: invId, created_by: ctx.user.id });
    audit(ctx, 'create', 'subscription', subId, { summary: `بيع اشتراك ${plan.name} للسيارة ${plate} (${inv.number})` });
    return { subscription: one('SELECT * FROM subscriptions WHERE id = ?', [subId]), invoice: inv };
  });
  r.post('/api/subscriptions/:id/cancel', perm('invoices.void'), (ctx) => {
    const s = ownRow('subscriptions', ctx.params.id, ctx);
    const reason = str(ctx.body.reason, 300);
    if (!reason) throw bad('اكتب سبب الإلغاء');
    if (s.status !== 'active') throw bad('الاشتراك ليس فعّالاً');
    update('subscriptions', s.id, { status: 'cancelled' });
    audit(ctx, 'update', 'subscription', s.id, { summary: `إلغاء اشتراك السيارة ${s.plate} (المبلغ لا يُسترد تلقائياً — ألغِ الفاتورة إن لزم)`, reason });
    return { ok: true };
  });

  // a wash on the job card is covered by the car's subscription
  r.post('/api/subscriptions/use', perm('invoices.create'), (ctx) => {
    const inv = ownRow('invoices', ctx.body.invoice_id, ctx, 'الفاتورة غير موجودة');
    if (inv.status !== 'draft') throw bad('أمر العمل صادر');
    const l = one(`SELECT * FROM invoice_lines WHERE id = ? AND invoice_id = ? AND kind = 'service'`, [ctx.body.line_id, inv.id]);
    if (!l) throw notFound('البند غير موجود');
    if (one('SELECT id FROM sub_uses WHERE line_id = ?', [l.id])) throw bad('هذا البند مغطى بالاشتراك مسبقاً');
    const plate = inv.vehicle_id ? one('SELECT plate FROM vehicles WHERE id = ?', [inv.vehicle_id])?.plate : null;
    const s = activeSubscription(inv.branch_id, plate, l.dept);
    if (!s) throw bad('لا يوجد اشتراك فعّال لهذه السيارة على هذا القسم');
    tx(() => {
      const amount = round3(l.qty * l.unit_price);
      run('UPDATE invoice_lines SET discount = ?, meta = json_set(COALESCE(meta, \'{}\'), \'$.sub_id\', ?) WHERE id = ?', [amount, s.id, l.id]);
      insert('sub_uses', { subscription_id: s.id, invoice_id: inv.id, line_id: l.id, amount });
      run('UPDATE subscriptions SET washes_used = washes_used + 1 WHERE id = ?', [s.id]);
      recalc(inv.id);
    });
    audit(ctx, 'update', 'invoice_line', l.id, { summary: `غسلة من اشتراك ${s.plan_name} للسيارة ${plate}` });
    return getInvoice(inv.id, ctx.user);
  });
  r.post('/api/subscriptions/unuse', perm('invoices.create'), (ctx) => {
    const inv = ownRow('invoices', ctx.body.invoice_id, ctx, 'الفاتورة غير موجودة');
    if (inv.status !== 'draft') throw bad('أمر العمل صادر');
    const u = one('SELECT * FROM sub_uses WHERE line_id = ? AND invoice_id = ?', [ctx.body.line_id, inv.id]);
    if (!u) throw notFound();
    tx(() => { revertUse(u); run(`UPDATE invoice_lines SET discount = 0, meta = json_remove(COALESCE(meta, '{}'), '$.sub_id') WHERE id = ?`, [u.line_id]); recalc(inv.id); });
    return getInvoice(inv.id, ctx.user);
  });

  // ---- points ----
  r.get('/api/customers/:id/loyalty', perm('customers.manage', 'invoices.create'), (ctx) => {
    const c = ownRow('customers', ctx.params.id, ctx);
    const cfg = L();
    const bal = pointsBalance(c.id);
    return {
      balance: bal, value: round3(bal * num(cfg.point_value, 0.01)), config: cfg,
      moves: all(`SELECT m.*, i.number FROM loyalty_moves m LEFT JOIN invoices i ON i.id = m.invoice_id WHERE m.customer_id = ? ORDER BY m.id DESC LIMIT 100`, [c.id]),
      subscriptions: all(`SELECT s.*, p.name plan_name FROM subscriptions s JOIN sub_plans p ON p.id = s.plan_id WHERE s.customer_id = ? ORDER BY s.id DESC LIMIT 20`, [c.id]),
    };
  });
  // use points on a draft (applied for real when the invoice is issued)
  r.post('/api/invoices/:id/points', perm('invoices.create'), (ctx) => {
    const inv = ownRow('invoices', ctx.params.id, ctx, 'الفاتورة غير موجودة');
    if (inv.status !== 'draft') throw bad('أمر العمل صادر');
    const cfg = L();
    if (!cfg.enabled) throw bad('نقاط الولاء متوقفة');
    const pts = Math.floor(num(ctx.body.points));
    if (pts === 0) { update('invoices', inv.id, { points_used: 0, points_discount: 0 }); recalc(inv.id); return getInvoice(inv.id, ctx.user); }
    if (!inv.customer_id) throw bad('حدد العميل أولاً');
    if (pts < num(cfg.min_redeem, 100)) throw bad(`أقل عدد نقاط للاستبدال ${cfg.min_redeem}`);
    const bal = pointsBalance(inv.customer_id);
    if (pts > bal) throw bad(`رصيد العميل ${bal} نقطة فقط`);
    const value = round3(pts * num(cfg.point_value, 0.01));
    const room = round3(inv.subtotal - (inv.discount || 0));
    if (value > room + 0.0005) throw bad(`قيمة النقاط (${value} د.أ) أكبر من المبلغ المتبقي (${room} د.أ)`);
    update('invoices', inv.id, { points_used: pts, points_discount: value });
    recalc(inv.id);
    audit(ctx, 'update', 'invoice', inv.id, { summary: `استبدال ${pts} نقطة بخصم ${value} د.أ` });
    return getInvoice(inv.id, ctx.user);
  });
};
