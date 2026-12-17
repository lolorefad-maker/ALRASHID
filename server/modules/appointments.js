// Appointments: booked by staff or online by the customer (public page /book), capacity per department per time slot,
// confirmation + reminder messages, "arrived" opens the job card, no-shows marked at the end of the day.
import crypto from 'node:crypto';
import { emit } from '../lib/webhooks.js';
import { waitTimes } from './growth.js';
import { all, one, insert, update, run, nowLocal, today, addDays, getSetting } from '../core/db.js';
import { bad, notFound, str, num, required, HttpError } from '../core/http.js';
import { perm, audit, ownRow, userDepts } from '../core/auth.js';
import { normalizePlate, normalizePhone } from '../lib/util.js';
import { queueMessage, intlPhone, publicUrl } from '../lib/messaging.js';
import { openVisit } from './visits.js';
import { addJob } from '../lib/scheduler.js';

const ACTIVE = ['booked', 'confirmed'];
const pad = (n) => String(n).padStart(2, '0');
const toMin = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + (m || 0); };
const fromMin = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

function cfg() { return getSetting('booking') || {}; }
const deptName = (code) => one('SELECT name FROM departments WHERE code = ?', [code])?.name || code;

/** free slots of one day for one department: [{time, free}] (past slots of today are not offered) */
export function slots(branch, date, dept) {
  const c = cfg(), h = getSetting('hours') || { open: '08:00', close: '22:00' };
  const step = Math.max(10, num(c.slot_minutes, 30));
  const cap = Math.max(0, num(c.capacity?.[dept], 1));
  const dow = new Date(date + 'T12:00:00').getDay();
  if ((c.closed_days || []).includes(dow) || !cap) return [];
  const booked = all(`SELECT start_at, minutes FROM appointments WHERE branch_id = ? AND dept = ? AND date(start_at) = ? AND status IN ('booked','confirmed','arrived')`, [branch, dept, date]);
  const nowM = date === today() ? toMin(nowLocal().slice(11, 16)) + 15 : -1;
  const out = [];
  for (let m = toMin(h.open); m + step <= toMin(h.close); m += step) {
    if (m < nowM) continue;
    const used = booked.filter((b) => { const s = toMin(b.start_at.slice(11, 16)); return s < m + step && m < s + b.minutes; }).length;
    out.push({ time: fromMin(m), free: Math.max(0, cap - used) });
  }
  return out;
}

function create(branch, b, { source, user }) {
  required(b, ['name', 'phone', 'dept', 'date', 'time']);
  if (!one('SELECT code FROM departments WHERE code = ?', [b.dept])) throw bad('قسم غير معروف');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date) || !/^\d{2}:\d{2}$/.test(b.time)) throw bad('تاريخ أو وقت غير صالح');
  if (b.date < today() || b.date > addDays(today(), Math.max(1, num(cfg().days_ahead, 14)))) throw bad('اختر تاريخاً خلال الأيام المتاحة للحجز');
  const phone = normalizePhone(b.phone);
  if (!intlPhone(phone)) throw bad('رقم موبايل غير صالح (07XXXXXXXX)');
  const slot = slots(branch, b.date, b.dept).find((s) => s.time === b.time);
  if (!slot || slot.free < 1) throw bad('هذا الوقت محجوز بالكامل، اختر وقتاً آخر');
  const svc = b.service_id ? one('SELECT * FROM services WHERE id = ? AND branch_id = ? AND dept = ? AND active = 1', [b.service_id, branch, b.dept]) : null;
  if (b.service_id && !svc) throw bad('الخدمة غير موجودة');
  const plate = b.plate ? normalizePlate(b.plate) : null;
  const cust = one('SELECT id FROM customers WHERE phone = ? AND branch_id = ?', [phone, branch]);
  const token = crypto.randomBytes(18).toString('base64url');
  const id = insert('appointments', {
    branch_id: branch, customer_id: cust?.id ?? null, name: str(b.name, 80), phone, plate, dept: b.dept, service_id: svc?.id ?? null,
    start_at: `${b.date} ${b.time}:00`, minutes: Math.max(10, num(cfg().slot_minutes, 30)), status: source === 'online' ? 'booked' : 'confirmed',
    source, notes: str(b.notes, 300), token, created_by: user?.id ?? null,
  });
  const br = one('SELECT name, phone FROM branches WHERE id = ?', [branch]);
  queueMessage({
    branch_id: branch, customer_id: cust?.id, phone, kind: 'appointment', ref_type: 'appointment', ref_id: id,
    body: `تم حجز موعدك في ${br.name}: ${deptName(b.dept)}${svc ? ` — ${svc.name}` : ''} يوم ${b.date} الساعة ${b.time}${plate ? ` للسيارة ${plate}` : ''}. للإلغاء: ${publicUrl('/book?c=' + token)}`,
  });
  emit('appointment.created', { id, dept: b.dept, start_at: `${b.date} ${b.time}:00`, source, plate }, branch);
  return { id, token, start_at: `${b.date} ${b.time}:00` };
}

/** mark late appointments as no-show at the end of the day; send reminders ~2 hours before */
export function appointmentJobs(now = new Date()) {
  const n = nowLocal(now);
  let reminded = 0;
  const soon = nowLocal(new Date(+now + 2 * 36e5));
  for (const a of all(`SELECT a.*, b.name branch_name FROM appointments a JOIN branches b ON b.id = a.branch_id WHERE a.status IN ('booked','confirmed') AND a.reminded_at IS NULL AND a.start_at > ? AND a.start_at <= ?`, [n, soon])) {
    const r = queueMessage({ branch_id: a.branch_id, customer_id: a.customer_id, phone: a.phone, kind: 'appointment_reminder', ref_type: 'appointment', ref_id: a.id,
      body: `تذكير: موعدك في ${a.branch_name} اليوم الساعة ${a.start_at.slice(11, 16)} (${deptName(a.dept)}). بانتظارك!` });
    run('UPDATE appointments SET reminded_at = ? WHERE id = ?', [n, a.id]);
    if (r.id) reminded++;
  }
  return { reminded };
}
export function markNoShows(day = today()) {
  return run(`UPDATE appointments SET status = 'no_show' WHERE status IN ('booked','confirmed') AND date(start_at) <= ?`, [day]).changes;
}
addJob('appointment_reminders', 'minute', (now) => appointmentJobs(now));
addJob('appointment_no_shows', 'daily@23:55', (now) => markNoShows(today(now)));

// public booking limits per IP and hour: 6 successful bookings, 5x that in attempts (BOOKING_LIMIT raises it for local testing)
const PER_HOUR = Math.max(1, Number(process.env.BOOKING_LIMIT) || 6);
const hits = new Map(), made = new Map();
const recent = (m, ip) => (m.get(ip) || []).filter((t) => Date.now() - t < 36e5);
function limit(ip) {
  const h = recent(hits, ip);
  if (h.length >= PER_HOUR * 5 || recent(made, ip).length >= PER_HOUR) throw new HttpError(429, 'محاولات كثيرة، حاول لاحقاً أو اتصل بنا');
  h.push(Date.now()); hits.set(ip, h);
}
const booked = (ip) => made.set(ip, [...recent(made, ip), Date.now()]);
const publicBranch = (code) => {
  const b = one('SELECT id, code, name, phone, address, depts FROM branches WHERE lower(code) = lower(?) AND active = 1', [code]);
  if (!b || !cfg().enabled || !cfg().online) throw notFound('الحجز الإلكتروني غير متاح');
  return b;
};

export default (r) => {
  r.get('/api/appointments', perm('visits.manage', 'appointments.view'), (ctx) => {
    const date = ctx.query.date || today();
    const rows = all(`SELECT a.*, s.name service_name, u.name created_by_name FROM appointments a LEFT JOIN services s ON s.id = a.service_id LEFT JOIN users u ON u.id = a.created_by
                WHERE a.branch_id = ? AND date(a.start_at) = ? ORDER BY a.start_at, a.id`, [ctx.branch, date]);
    // department staff see their own department's bookings
    const ds = userDepts(ctx.user);
    return ds.length ? rows.filter((a) => ds.includes(a.dept)) : rows;
  });
  r.get('/api/appointments/slots', perm('visits.manage'), (ctx) => slots(ctx.branch, ctx.query.date || today(), ctx.query.dept || 'wash'));
  r.post('/api/appointments', perm('visits.manage'), (ctx) => {
    const res = create(ctx.branch, ctx.body, { source: 'staff', user: ctx.user });
    audit(ctx, 'create', 'appointment', res.id, { summary: `موعد ${ctx.body.name} ${res.start_at.slice(0, 16)} (${deptName(ctx.body.dept)})` });
    return res;
  });
  r.put('/api/appointments/:id', perm('visits.manage'), (ctx) => {
    const a = ownRow('appointments', ctx.params.id, ctx);
    const st = ctx.body.status;
    if (st && !['booked', 'confirmed', 'cancelled', 'no_show'].includes(st)) throw bad('حالة غير معروفة');
    if (a.status === 'arrived') throw bad('السيارة وصلت — الموعد مغلق');
    update('appointments', a.id, { status: st, notes: ctx.body.notes === undefined ? undefined : str(ctx.body.notes, 300) });
    audit(ctx, 'update', 'appointment', a.id, { summary: `موعد ${a.name} ${a.start_at.slice(0, 16)}: ${st || 'تعديل'}` });
    return one('SELECT * FROM appointments WHERE id = ?', [a.id]);
  });
  // the customer arrived → job card opened (or the open one reused)
  r.post('/api/appointments/:id/arrive', perm('visits.manage'), (ctx) => {
    const a = ownRow('appointments', ctx.params.id, ctx);
    if (!ACTIVE.includes(a.status)) throw bad('الموعد ليس قائماً');
    const plate = normalizePlate(ctx.body.plate || a.plate || '');
    if (!plate) throw bad('اكتب رقم لوحة السيارة');
    const v = openVisit({ plate, customer: a.customer_id ? { id: a.customer_id } : { name: a.name, phone: a.phone }, notes: `موعد ${a.start_at.slice(11, 16)} — ${deptName(a.dept)}` }, ctx);
    update('appointments', a.id, { status: 'arrived', visit_id: v.visit_id, plate });
    audit(ctx, 'update', 'appointment', a.id, { summary: `وصول صاحب الموعد ${a.name} (${plate})` });
    return v;
  });

  // ---- public (no login) ----
  // everything the marketing website needs in one call: business, branches, departments, services with price ranges
  r.get('/api/public/site', () => {
    const biz = getSetting('business') || {};
    const hours = getSetting('hours') || { open: '08:00', close: '22:00' };
    const c = cfg();
    const branches = all('SELECT id, code, name, phone, address, depts FROM branches WHERE active = 1 ORDER BY id');
    const depts = all('SELECT code, name, color FROM departments WHERE active = 1 ORDER BY sort');
    return {
      business: { name: biz.name, name_en: biz.name_en, city: biz.city, phone: biz.phone || null },
      hours, closed_days: c.closed_days || [], booking: !!(c.enabled && c.online), days_ahead: num(c.days_ahead, 14),
      departments: depts, loyalty: (() => { const l = getSetting('loyalty') || {}; return l.enabled ? { per_jod: l.earn_per_jod, point_value: l.point_value, min_redeem: l.min_redeem || 100 } : null; })(),
      prices_include_tax: !!(getSetting('tax') || {}).prices_include_tax,
      wait_times: Object.fromEntries(branches.map((b) => [b.code, waitTimes(b.id).filter((w) => JSON.parse(b.depts || '[]').includes(w.dept)).map(({ dept, minutes, level }) => ({ dept, minutes, level }))])),
      branches: branches.map((b) => {
        const allowed = JSON.parse(b.depts || '[]');
        const svcs = all(`SELECT dept, name, MIN(price) min_price, MAX(price) max_price, MIN(est_minutes) minutes, MIN(id) id FROM services
                          WHERE branch_id = ? AND active = 1 GROUP BY dept, name ORDER BY dept, MIN(price)`, [b.id]).filter((s) => allowed.includes(s.dept));
        const plans = all('SELECT name, price, days, washes, dept FROM sub_plans WHERE branch_id = ? AND active = 1 ORDER BY price', [b.id]);
        return { code: b.code, name: b.name, phone: b.phone, address: b.address, depts: allowed, services: svcs, plans };
      }),
    };
  });
  r.get('/api/public/booking/:branch', (ctx) => {
    const b = publicBranch(ctx.params.branch);
    const depts = JSON.parse(b.depts || '[]').filter((d) => num(cfg().capacity?.[d], 1) > 0);
    return {
      branch: { code: b.code, name: b.name, phone: b.phone, address: b.address },
      depts: all(`SELECT code, name, color FROM departments WHERE active = 1 AND code IN (${depts.map(() => '?').join(',') || "''"}) ORDER BY sort`, depts),
      services: all(`SELECT id, dept, name, price, est_minutes FROM services WHERE branch_id = ? AND active = 1 ORDER BY dept, price`, [b.id]),
      days_ahead: num(cfg().days_ahead, 14), today: today(), closed_days: cfg().closed_days || [],
    };
  });
  r.get('/api/public/booking/:branch/slots', (ctx) => {
    const b = publicBranch(ctx.params.branch);
    const date = String(ctx.query.date || today());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw bad('تاريخ غير صالح');
    return slots(b.id, date, String(ctx.query.dept || 'wash')).filter((s) => s.free > 0).map((s) => s.time);
  });
  r.post('/api/public/booking/:branch', (ctx) => {
    limit(ctx.ip);
    const b = publicBranch(ctx.params.branch);
    if (ctx.body.website) throw bad('مرفوض'); // honeypot field — bots fill every input
    const res = create(b.id, ctx.body, { source: 'online' });
    booked(ctx.ip);
    audit({ ip: ctx.ip, branch: b.id }, 'create', 'appointment', res.id, { summary: `حجز إلكتروني: ${str(ctx.body.name, 80)} ${res.start_at.slice(0, 16)}` });
    return { ok: true, start_at: res.start_at, token: res.token };
  });
  r.get('/api/public/booking-status/:token', (ctx) => {
    const a = one(`SELECT a.start_at, a.status, a.dept, a.plate, a.name, b.name branch FROM appointments a JOIN branches b ON b.id = a.branch_id WHERE a.token = ?`, [String(ctx.params.token)]);
    if (!a) throw notFound('الحجز غير موجود');
    return { ...a, dept_name: deptName(a.dept) };
  });
  r.post('/api/public/booking-cancel/:token', (ctx) => {
    const a = one('SELECT * FROM appointments WHERE token = ?', [String(ctx.params.token)]);
    if (!a) throw notFound('الحجز غير موجود');
    if (!ACTIVE.includes(a.status)) throw bad('لا يمكن إلغاء هذا الحجز');
    update('appointments', a.id, { status: 'cancelled' });
    audit({ ip: ctx.ip, branch: a.branch_id }, 'update', 'appointment', a.id, { summary: `ألغى العميل موعده ${a.start_at.slice(0, 16)}` });
    return { ok: true };
  });
};
