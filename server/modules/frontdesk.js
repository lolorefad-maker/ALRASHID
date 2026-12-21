// Smart Check-in: the customers' tablet, the live reception list and "this car belongs to this customer" (staff confirmation).
//  Privacy rules of the tablet: masked plates, photos only after the plate was covered, never a name / phone / history,
//  and it never says whether a number or a plate is already known to us beyond "your car is registered".
import fs from 'node:fs';
import path from 'node:path';
import { all, one, insert, update, run, tx, nowLocal, today, addDays, parseJSON, getSetting, DATA_DIR, round3 } from '../core/db.js';
import { bad, notFound, num, str, required, HttpError, send } from '../core/http.js';
import { perm, can, audit, sha256, randomToken, ownRow } from '../core/auth.js';
import { normalizePlate, normalizePhone, minutesBetween } from '../lib/util.js';
import { ensureWorkOrder, linkPerson, peopleOf, woNumber, camLog } from '../lib/workorders.js';
import { openVisit, activeVisit, STAY_HOURS } from './visits.js';
import { upsertVehicle } from './customers.js';
import { applyConsent } from './retention.js';
import { maskPlate } from './display.js';
import { plateDistance } from '../lib/analytics.js';
import { SOURCES } from '../lib/retention.js';
import { vehicleSuggestion } from '../lib/vehicle-id.js';
import { emit } from '../lib/webhooks.js';
import { portalToken } from './growth.js';
import { addJob } from '../lib/scheduler.js';
import { broadcast, changed, setKioskAuth, liveCount, dropKiosk } from '../core/live.js';
import { cameraHealth } from '../lib/camera-health.js';
import { gateReport } from '../lib/gate-stats.js';

export const PUB_DIR = path.join(DATA_DIR, 'snapshots-public');
fs.mkdirSync(PUB_DIR, { recursive: true });
const pubFile = (eventId) => path.join(PUB_DIR, `${Number(eventId)}.jpg`);
const PLATE_RE = /^\d{1,2}-\d{4,5}$/;
const cfg = () => ({ enabled: true, window_minutes: 90, idle_seconds: 45, returning_one_tap: true, ...(getSetting('kiosk') || {}) });
const ago = (min) => nowLocal(new Date(Date.now() - min * 60000));
/** Jordanian mobiles (07x xxxxxxx) or a foreign number with + / 00 */
export function validPhone(raw) {
  const p = normalizePhone(raw);
  return p && (/^07[789]\d{7}$/.test(p) || (/^(\+|00)\d{9,15}$/.test(p) && !p.startsWith('+962') && !p.startsWith('00962'))) ? p : null;
}

// ---------- the tablet ----------
const tries = new Map(); // ip|device → recent timestamps
function limit(key, max, ms) {
  const now = Date.now(), list = (tries.get(key) || []).filter((t) => now - t < ms);
  if (list.length >= max) throw new HttpError(429, 'محاولات كثيرة — توجّه لموظف الاستقبال من فضلك');
  list.push(now); tries.set(key, list);
  if (tries.size > 2000) for (const [k, v] of tries) if (!v.some((t) => now - t < 36e5)) tries.delete(k);
}
function kioskByKey(key, ip) {
  const bucket = 'bad|' + ip, bads = (tries.get(bucket) || []).filter((t) => Date.now() - t < 15 * 60000);
  if (bads.length >= 20) return null;
  const d = /^kio_[\w-]{20,}$/.test(key) ? one('SELECT * FROM kiosk_devices WHERE key_hash = ? AND active = 1', [sha256(key)]) : null;
  if (!d) { bads.push(Date.now()); tries.set(bucket, bads); return null; }
  if (!d.last_seen_at || d.last_seen_at < ago(1)) run('UPDATE kiosk_devices SET last_seen_at = ? WHERE id = ?', [nowLocal(), d.id]);
  return d;
}
setKioskAuth(kioskByKey);
function kiosk(ctx) {
  const d = kioskByKey(String(ctx.req.headers['x-kiosk-key'] || ''), ctx.ip);
  if (!d) throw new HttpError(401, 'رابط التابلت غير صالح — اطلب رابطاً جديداً من الإدارة');
  if (!cfg().enabled) throw new HttpError(403, 'التسجيل الذاتي متوقف حالياً — توجّه لموظف الاستقبال');
  ctx.branch = d.branch_id; ctx.kiosk = d;
  return d;
}

/** a phone that scanned the printed QR: every car inside that has no customer yet (also when its service already started), for the whole day */
const QR_LISTED = `v.status = 'open' AND v.exited_at IS NULL AND v.source IN ('camera','kiosk') AND v.entered_at >= ? AND NOT EXISTS (SELECT 1 FROM checkins k WHERE k.visit_id = v.id) AND NOT (v.customer_id IS NOT NULL AND EXISTS (SELECT 1 FROM work_orders w WHERE w.visit_id = v.id AND w.confirmed = 1))`;
const QR_MINUTES = 14 * 60;
const rules = (d) => (d.kind === 'qr' ? { listed: QR_LISTED, minutes: QR_MINUTES, max: 60 } : { listed: LISTED, minutes: cfg().window_minutes, max: 12 });
/** cars that may appear on the tablet: arrived lately, still here, nobody registered them yet */
const LISTED = `v.status = 'open' AND v.exited_at IS NULL AND v.source IN ('camera','kiosk') AND v.entered_at >= ? AND NOT EXISTS (SELECT 1 FROM checkins k WHERE k.visit_id = v.id)
  AND NOT EXISTS (SELECT 1 FROM work_orders w WHERE w.visit_id = v.id AND w.confirmed = 1) AND NOT EXISTS (SELECT 1 FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE i.visit_id = v.id)`;
export function kioskCars(branch, d = {}) {
  const { listed, minutes, max } = rules(d);
  const sizes = { small: 'صغيرة', sedan: 'صالون', suv: 'جيب / SUV', van: 'فان / باص', truck: 'بكب / شاحنة' };
  return all(`SELECT v.id, v.plate, v.entered_at, ve.make, ve.model, ve.color, ve.size_class, c.phone, e.id event_id, e.public_image, e.vehicle FROM visits v LEFT JOIN vehicles ve ON ve.id = v.vehicle_id
              LEFT JOIN customers c ON c.id = ve.customer_id LEFT JOIN camera_events e ON e.id = v.camera_event_id WHERE v.branch_id = ? AND ${listed} ORDER BY v.entered_at DESC, v.id DESC LIMIT ${max}`, [branch, ago(minutes)])
    .map((v) => {
      const s = v.make ? { make: v.make, model: v.model, color: v.color, body: v.size_class } : vehicleSuggestion(v.plate, branch) || {};
      return { id: v.id, plate: maskPlate(v.plate), make: s.make || null, model: s.model || null, color: s.color || v.color || null, type: sizes[s.body] ? s.body : null, type_name: sizes[s.body] || null,
        photo: v.public_image && fs.existsSync(pubFile(v.event_id)) ? v.event_id : null, minutes: Math.round(minutesBetween(v.entered_at, nowLocal())), at: v.entered_at.slice(11, 16), known: !!(v.phone && cfg().returning_one_tap) };
    });
}
function cleanVehicle(v) {
  if (!v || typeof v !== 'object') return null;
  const o = { make: str(v.make, 40), model: str(v.model, 40), color: str(v.color, 30) };
  return Object.values(o).some(Boolean) ? JSON.stringify(o) : null;
}
function saveCheckin(visit, b, d) {
  const owner = one('SELECT c.phone FROM vehicles ve JOIN customers c ON c.id = ve.customer_id WHERE ve.id = ?', [visit.vehicle_id]);
  const same = b.same === true && !!owner?.phone; // "my details did not change"
  const phone = same ? null : validPhone(b.phone);
  if (!same && !phone) throw bad('رقم الهاتف غير صحيح — مثال: 0791234567');
  if (one('SELECT 1 FROM checkins WHERE visit_id = ?', [visit.id])) throw new HttpError(409, 'هذه السيارة مسجّلة — تفضّل بالجلوس وسيناديك الموظف');
  const yes = (x) => (x === true ? 1 : 0); // consent only when the customer ticked it
  const id = insert('checkins', { branch_id: visit.branch_id, visit_id: visit.id, status: 'done', kind: same ? 'known' : owner?.phone ? 'changed' : 'new', phone, name: str(b.name, 80),
    source: SOURCES[b.source] ? b.source : null, consent_reminders: same ? null : yes(b.consent_reminders), consent_offers: same ? null : yes(b.consent_offers), vehicle: cleanVehicle(b.vehicle),
    seconds: b.seconds > 0 && b.seconds < 900 ? round3(num(b.seconds)) : null, kiosk_id: d.id, created_at: nowLocal() });
  emit('checkin.done', { visit_id: visit.id, plate: visit.plate, kind: same ? 'known' : 'new' }, visit.branch_id);
  broadcast(visit.branch_id, { t: 'checkin', visit: visit.id, plate: visit.plate }, { staffOnly: true });
  return id;
}

// ---------- the reception list ----------
const STAGES = { unregistered: 'لم تكمل التسجيل', returning: 'زبون سابق — بانتظار التأكيد', registered: 'سجّل نفسه — بانتظار التأكيد', waiting: 'بانتظار الخدمة', in_service: 'قيد الخدمة', done: 'صدرت فاتورتها', left: 'غادرت', left_no_service: 'غادرت بدون خدمة' };
export function frontdesk(branch) {
  const now = nowLocal(), T = today(), D = Object.fromEntries(all('SELECT code, name FROM departments').map((d) => [d.code, d.name]));
  const rows = all(`SELECT v.*, ve.make, ve.model, ve.color, ve.size_class, ve.customer_id owner_id, o.name owner_name, o.phone owner_phone, c.name customer_name, c.phone customer_phone,
      i.id invoice_id, i.status invoice_status, i.total, w.id wo_id, w.confirmed, k.id ck_id, k.kind ck_kind, k.phone ck_phone, k.name ck_name, k.source ck_source, k.consent_reminders ck_rem, k.consent_offers ck_off, k.vehicle ck_vehicle, k.created_at ck_at, k.seconds ck_seconds, k.decision, k.status ck_status, (SELECT d.kind FROM kiosk_devices d WHERE d.id = k.kiosk_id) ck_via,
      e.image_url, e.public_image, e.confidence, e.vehicle ev_vehicle
    FROM visits v LEFT JOIN vehicles ve ON ve.id = v.vehicle_id LEFT JOIN customers o ON o.id = ve.customer_id LEFT JOIN customers c ON c.id = v.customer_id
      LEFT JOIN work_orders w ON w.visit_id = v.id LEFT JOIN invoices i ON i.id = COALESCE(w.invoice_id, (SELECT MIN(x.id) FROM invoices x WHERE x.visit_id = v.id AND x.status != 'void'))
      LEFT JOIN checkins k ON k.visit_id = v.id LEFT JOIN camera_events e ON e.id = v.camera_event_id
    WHERE v.branch_id = ? AND v.status != 'cancelled' AND (date(v.entered_at) = ? OR (v.status = 'open' AND v.exited_at IS NULL AND v.entered_at >= ?)) ORDER BY v.entered_at DESC, v.id DESC LIMIT 300`, [branch, T, ago(STAY_HOURS * 60)]);
  const cars = rows.map((v) => {
    const L = v.invoice_id ? all(`SELECT dept, started_at, finished_at FROM invoice_lines WHERE invoice_id = ?`, [v.invoice_id]) : [];
    const started = L.map((l) => l.started_at).filter(Boolean).sort()[0] || null;
    const served = v.invoice_status === 'issued' || L.length > 0;
    const gone = !!v.exited_at || v.status === 'closed' || v.status === 'left_unbilled';
    const stage = gone ? (served ? 'left' : 'left_no_service') : v.invoice_status === 'issued' ? 'done' : started ? 'in_service' : v.confirmed || L.length ? 'waiting' : v.ck_id ? 'registered' : v.owner_phone ? 'returning' : 'unregistered';
    const before = one(`SELECT COUNT(*) n, MAX(issued_at) last FROM invoices WHERE vehicle_id = ? AND status = 'issued' AND visit_id IS NOT ?`, [v.vehicle_id, v.id]);
    const s = !v.make ? vehicleSuggestion(v.plate, branch) : null;
    const conflict = v.ck_status === 'done' && v.ck_phone && v.owner_phone && v.ck_phone !== v.owner_phone;
    const endWait = started || (gone ? v.exited_at : v.invoice_status === 'issued' ? null : now);
    return { id: v.id, plate: v.plate, entered_at: v.entered_at, exited_at: v.exited_at, source: v.source, stage, stage_name: STAGES[stage], waited: endWait ? Math.round(minutesBetween(v.entered_at, endWait)) : null, waiting_now: !gone && !started && v.invoice_status !== 'issued',
      make: v.make || s?.make || null, model: v.model || s?.model || null, color: v.color || s?.color || null, size_class: v.size_class, suggested: s?.make ? { ...s, image_url: undefined } : null,
      customer: v.customer_name || v.owner_name || null, phone: v.customer_phone || v.owner_phone || null, owner_id: v.owner_id, is_new: !before.n, visits_before: before.n, last_visit: before.last,
      checkin: v.ck_id ? { kind: v.ck_kind, phone: v.ck_phone, name: v.ck_name, source: v.ck_source, consent_reminders: v.ck_rem, consent_offers: v.ck_off, vehicle: parseJSON(v.ck_vehicle, null), at: v.ck_at, seconds: v.ck_seconds, decision: v.decision, via: v.ck_via || 'tablet' } : null, to_confirm: ['registered', 'returning'].includes(stage) || (v.ck_status === 'done' && !gone && v.status === 'open'), conflict: !!conflict,
      invoice_id: v.invoice_id, invoice_status: v.invoice_status, total: v.total || 0, work_order: woNumber(v.wo_id), confirmed: !!v.confirmed, depts: [...new Set(L.map((l) => l.dept))].map((c) => ({ code: c, name: D[c] || c })),
      image_url: v.image_url, event_id: v.camera_event_id, needs_mask: !!(!gone && v.camera_event_id && v.image_url?.startsWith('/api/cameras/snapshot/') && !v.public_image && !v.ck_id && !(v.confirmed && v.customer_id) && v.entered_at >= ago(QR_MINUTES)), confidence: v.confidence };
  });
  // cars the camera saw but could not read well enough — a person types the plate
  const unread = all(`SELECT e.id, e.at, e.plate, e.raw_plate, e.confidence, e.image_url, e.vehicle, d.name device FROM camera_events e LEFT JOIN camera_devices d ON d.id = e.device_id
      WHERE e.branch_id = ? AND e.direction = 'in' AND COALESCE(e.zone,'gate') = 'gate' AND e.visit_id IS NULL AND e.review_status = 'auto' AND e.at >= ? AND e.at <= ? ORDER BY e.at DESC LIMIT 30`, [branch, ago(180), now])
    .filter((e) => !(e.plate && activeVisit(e.plate, branch, now)))
    .filter((e, i, list) => !list.slice(0, i).some((x) => Math.abs(minutesBetween(e.at, x.at)) < 1 && (x.plate || '') === (e.plate || ''))) // frames of the same car
    .slice(0, 8).map((e) => ({ id: e.id, at: e.at, plate: e.plate || e.raw_plate || null, near: parseJSON(e.vehicle, {})?.near_plate || null, confidence: e.confidence, image_url: e.image_url, device: e.device }));
  const n = (f) => cars.filter(f).length, live = cars.filter((c) => c.waiting_now);
  return {
    at: now, cars, unread, cameras: cameraHealth(branch), tablets: liveCount(branch, 'kiosk'),
    counts: { entered: cars.filter((c) => c.entered_at.slice(0, 10) === T).length, registered: n((c) => c.checkin), unregistered: n((c) => ['unregistered', 'returning'].includes(c.stage)), to_confirm: n((c) => c.to_confirm), new: n((c) => c.is_new), returning: n((c) => !c.is_new),
      waiting: n((c) => c.stage === 'waiting'), in_service: n((c) => c.stage === 'in_service'), left_no_service: n((c) => c.stage === 'left_no_service'), avg_wait: live.length ? Math.round(live.reduce((a, c) => a + c.waited, 0) / live.length) : null },
    stages: STAGES, sources: SOURCES,
  };
}

/**
 * Staff confirm that this car and this customer belong together.
 * A phone different from the one on record is NEVER written over it by itself — staff must say what it means:
 *   same_person   the owner changed the number (needs "I verified it with the customer")
 *   another       somebody else brought the car today → a second person linked to the same car, the owner stays
 *   new_owner     the car was sold
 *   keep          ignore the typed number
 */
export function confirmVisit(visitId, b, ctx) {
  const v = ownRow('visits', visitId, ctx, 'الزيارة غير موجودة');
  if (v.status !== 'open' || v.exited_at) throw bad('هذه الزيارة منتهية');
  const ck = one('SELECT * FROM checkins WHERE visit_id = ?', [v.id]);
  return tx(() => {
    const veh = one('SELECT * FROM vehicles WHERE plate = ? AND branch_id = ?', [v.plate, v.branch_id]);
    const owner = veh?.customer_id ? one('SELECT * FROM customers WHERE id = ?', [veh.customer_id]) : null;
    const typed = b.phone !== undefined ? b.phone : ck?.phone;
    const phone = typed ? validPhone(typed) : null;
    if (typed && !phone) throw bad('رقم الهاتف غير صحيح');
    const name = str(b.name !== undefined ? b.name : ck?.name, 80);
    const byPhone = phone ? one('SELECT * FROM customers WHERE branch_id = ? AND phone = ? AND merged_into IS NULL', [v.branch_id, phone]) : null;
    const make = () => { const id = insert('customers', { branch_id: v.branch_id, name: name || 'زبون ' + phone.slice(-4), phone }); audit(ctx, 'create', 'customer', id, { summary: `عميل جديد من التسجيل الذاتي — السيارة ${v.plate}` }); return id; };
    let cid = v.customer_id || owner?.id || null, decision = 'confirmed', ownerId = owner?.id ?? null;
    if (phone && !owner) { cid = byPhone?.id || make(); ownerId = cid; decision = byPhone ? 'known_customer' : 'new_customer'; }
    else if (phone && owner && byPhone?.id !== owner.id && owner.phone !== phone) {
      if (!owner.phone && !byPhone) { // the owner had no number at all: nothing is replaced
        run('UPDATE customers SET phone = ? WHERE id = ?', [phone, owner.id]); cid = owner.id; decision = 'phone_added';
        audit(ctx, 'update', 'customer', owner.id, { summary: `إضافة رقم هاتف للعميل ${owner.name}` });
      } else if (b.decision === 'same_person') {
        if (b.verified !== true) throw bad('تحقق من الزبون أولاً (اتصل على الرقم أو اطلب إثباتاً) ثم أكّد');
        if (byPhone) throw bad(`الرقم مسجل لعميل آخر (${byPhone.name}) — ادمج السجلين من ملف العميل، أو اختر «شخص آخر أحضر السيارة»`);
        run('UPDATE customers SET phone = ? WHERE id = ?', [phone, owner.id]); cid = owner.id; decision = 'same_person';
        audit(ctx, 'update', 'customer', owner.id, { summary: `تغيير رقم هاتف ${owner.name} بعد التحقق`, before: { phone: owner.phone }, after: { phone } });
      } else if (b.decision === 'another') { cid = byPhone?.id || make(); decision = 'another'; }
      else if (b.decision === 'new_owner') {
        if (b.verified !== true) throw bad('تأكد من انتقال ملكية السيارة أولاً ثم أكّد');
        cid = byPhone?.id || make(); ownerId = cid; decision = 'new_owner';
        audit(ctx, 'update', 'vehicle', veh.id, { summary: `انتقال السيارة ${v.plate} من ${owner.name} إلى مالك جديد`, before: { customer_id: owner.id }, after: { customer_id: cid } });
      } else if (b.decision === 'keep') { cid = owner.id; decision = 'keep'; }
      else throw new HttpError(409, 'رقم الهاتف مختلف عن المسجل لهذه السيارة — حدد السبب', { code: 'phone_conflict', owner: { name: owner.name, phone: owner.phone }, typed: { phone, name }, other: byPhone ? { name: byPhone.name } : null });
    } else if (phone && owner) cid = owner.id;
    const x = b.vehicle || {};
    const vehicleId = upsertVehicle({ plate: v.plate, customer_id: ownerId, make: str(x.make, 40), model: str(x.model, 40), color: str(x.color, 30), size_class: str(x.size_class, 20), year: x.year ? num(x.year) : undefined, odometer: b.odometer }, ctx);
    if (cid) linkPerson(vehicleId, cid, v.branch_id, { role: cid === ownerId ? 'owner' : 'driver', verified: 1 });
    if (cid && ck && decision !== 'keep' && ck.kind !== 'known') {
      const cur = one('SELECT consent_reminders, consent_offers FROM customers WHERE id = ?', [cid]), m = { source: ck.source || undefined };
      // ticked = yes. Not ticked only counts as "no" when the person was never asked before.
      for (const k of ['consent_reminders', 'consent_offers']) if (ck[k] === 1 || (ck[k] === 0 && cur[k] == null)) m[k] = ck[k] === 1;
      applyConsent(cid, m, ctx, 'kiosk');
    }
    update('visits', v.id, { customer_id: cid, vehicle_id: vehicleId, odometer: b.odometer ? num(b.odometer) : undefined, notes: b.notes ? str(b.notes, 500) : undefined });
    const wo = ensureWorkOrder(v.id, ctx);
    if (cid) run(`UPDATE invoices SET customer_id = ?, vehicle_id = ? WHERE id = ? AND status = 'draft'`, [cid, vehicleId, wo.invoice_id]);
    if (ck) update('checkins', ck.id, { status: 'confirmed', decision, confirmed_by: ctx.user.id, confirmed_at: nowLocal() });
    audit(ctx, 'confirm', 'visit', v.id, { summary: `تأكيد السيارة ${v.plate} مع الزبون وفتح أمر العمل ${woNumber(wo.id)}`, after: { decision, customer_id: cid } });
    return { ok: true, visit_id: v.id, vehicle_id: vehicleId, customer_id: cid, work_order_id: wo.id, work_order: woNumber(wo.id), invoice_id: wo.invoice_id, decision };
  });
}

/** cars that were never registered, never served and never seen leaving: closed the next night (kept in the reports as "left without service") */
export function closeForgotten(now = new Date()) {
  const cut = nowLocal(new Date(now.getTime() - 12 * 3600e3));
  const n = run(`UPDATE visits SET status = 'closed' WHERE status = 'open' AND exited_at IS NULL AND source IN ('camera','kiosk') AND entered_at < ? AND NOT EXISTS (SELECT 1 FROM checkins k WHERE k.visit_id = visits.id)
    AND NOT EXISTS (SELECT 1 FROM work_orders w WHERE w.visit_id = visits.id AND w.confirmed = 1) AND NOT EXISTS (SELECT 1 FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE i.visit_id = visits.id)`, [cut]).changes;
  // numbers of people who left before anyone confirmed them are not kept longer than the photos
  const days = Math.max(1, num(getSetting('privacy')?.snapshot_days, 30));
  run(`UPDATE checkins SET phone = NULL, name = NULL WHERE status = 'done' AND created_at < ?`, [addDays(today(now), -days) + ' 00:00:00']);
  return { closed: n };
}
addJob('close_forgotten', 'daily@03:30', closeForgotten);

export default (r) => {
  // ---- tablet (its own key, no login, no personal data) ----
  r.get('/api/public/kiosk/state', (ctx) => {
    const d = kiosk(ctx);
    const b = one('SELECT name, short_name FROM branches WHERE id = ?', [ctx.branch]), c = cfg(), l = getSetting('loyalty') || {};
    return { branch: b.name, mode: d.kind || 'tablet', loyalty: l.enabled ? { per_jod: num(l.earn_per_jod), value: num(l.point_value), min: num(l.min_redeem) } : null, cars: kioskCars(ctx.branch, d), sources: SOURCES, idle_seconds: Math.min(300, Math.max(15, num(c.idle_seconds, 45))), notice: getSetting('privacy')?.notice || '' };
  });
  r.get('/api/public/kiosk/photo/:id', (ctx) => {
    const { listed, minutes } = rules(kiosk(ctx));
    const e = one(`SELECT e.id FROM camera_events e JOIN visits v ON v.camera_event_id = e.id WHERE e.id = ? AND e.branch_id = ? AND e.public_image = 1 AND ${listed}`, [Number(ctx.params.id), ctx.branch, ago(minutes)]);
    if (!e || !fs.existsSync(pubFile(e.id))) throw notFound();
    return send(ctx.res, 200, fs.readFileSync(pubFile(e.id)), { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
  });
  r.post('/api/public/kiosk/checkin', (ctx) => {
    const d = kiosk(ctx);
    if (d.kind === 'qr') limit('qr|' + ctx.ip, 40, 36e5); else limit('ck|' + d.id, 40, 10 * 60000);
    const v = one(`SELECT v.* FROM visits v WHERE v.id = ? AND v.branch_id = ? AND v.status = 'open' AND v.exited_at IS NULL AND v.entered_at >= ?`, [num(ctx.body.visit), ctx.branch, ago(rules(d).minutes + 15)]);
    if (!v || (d.kind === 'qr' && v.customer_id && one('SELECT 1 FROM work_orders WHERE visit_id = ? AND confirmed = 1', [v.id]))) throw notFound('لم نعد نجد هذه السيارة في القائمة — توجّه لموظف الاستقبال');
    const id = saveCheckin(v, ctx.body, d);
    if (d.kind !== 'qr') return { ok: true };
    const claim = randomToken(24); // the phone keeps it to follow its own registration
    run('UPDATE checkins SET claim_hash = ? WHERE id = ?', [sha256(claim), id]);
    return { ok: true, claim };
  });
  // the phone asks: did reception confirm me? The link to the points page is given only to a customer file created by this very registration
  // (an existing file holds history, and scanning a poster does not prove whose it is)
  r.get('/api/public/kiosk/claim/:token', (ctx) => {
    kiosk(ctx);
    const c = one('SELECT k.status, k.decision, k.phone, v.customer_id, c.phone real FROM checkins k JOIN visits v ON v.id = k.visit_id LEFT JOIN customers c ON c.id = v.customer_id WHERE k.claim_hash = ? AND k.branch_id = ? AND k.created_at >= ?', [sha256(String(ctx.params.token)), ctx.branch, ago(24 * 60)]);
    if (!c) throw notFound();
    return { status: c.status, portal: c.status === 'confirmed' && c.decision === 'new_customer' && c.phone === c.real ? '/me/' + portalToken(c.customer_id) : null };
  });
  // the car is not on the screen (camera down / plate not read): the customer types the plate
  r.post('/api/public/kiosk/manual', (ctx) => {
    const d = kiosk(ctx);
    if (d.kind === 'qr') throw new HttpError(403, 'سيارتك غير ظاهرة؟ توجّه لموظف الاستقبال وسيسجلها لك'); // a poster can be opened from anywhere: it never creates visits
    limit('mn|' + d.id, 15, 10 * 60000);
    const plate = normalizePlate(ctx.body.plate);
    if (!PLATE_RE.test(plate)) throw bad('رقم اللوحة غير مكتمل');
    if (!validPhone(ctx.body.phone)) throw bad('رقم الهاتف غير صحيح — مثال: 0791234567');
    const existing = activeVisit(plate, ctx.branch);
    // same answer whether the plate was already here or not: the tablet must not tell strangers who is inside
    if (existing && (one('SELECT 1 FROM checkins WHERE visit_id = ?', [existing.id]) || existing.source === 'manual')) return { ok: true };
    const ev = existing ? null : all(`SELECT id, plate FROM camera_events WHERE branch_id = ? AND visit_id IS NULL AND direction = 'in' AND COALESCE(zone,'gate') = 'gate' AND review_status = 'auto' AND at >= ? ORDER BY id DESC LIMIT 20`, [ctx.branch, ago(45)])
      .find((e) => e.plate && plateDistance(e.plate, plate) <= 1); // the unclear photo of this very car
    const o = openVisit({ plate, source: 'kiosk', camera_event_id: ev?.id }, { user: null, ip: 'kiosk', branch: ctx.branch });
    if (ev) run('UPDATE camera_events SET visit_id = ? WHERE id = ?', [o.visit_id, ev.id]);
    saveCheckin(one('SELECT * FROM visits WHERE id = ?', [o.visit_id]), { ...ctx.body, same: false }, d);
    return { ok: true };
  });

  // ---- reception ----
  r.get('/api/frontdesk', perm('visits.manage'), (ctx) => frontdesk(ctx.branch));
  r.post('/api/frontdesk/:id/confirm', perm('visits.manage'), (ctx) => confirmVisit(Number(ctx.params.id), ctx.body || {}, ctx));
  r.get('/api/frontdesk/:id', perm('visits.manage'), (ctx) => {
    const v = ownRow('visits', ctx.params.id, ctx);
    return { people: v.vehicle_id ? peopleOf(v.vehicle_id) : [], history: v.vehicle_id ? all(`SELECT i.id, i.number, i.issued_at, i.total, (SELECT group_concat(l.description, '، ') FROM invoice_lines l WHERE l.invoice_id = i.id) items FROM invoices i WHERE i.vehicle_id = ? AND i.status = 'issued' ORDER BY i.issued_at DESC LIMIT 5`, [v.vehicle_id]) : [] };
  });
  // the camera could not read the plate: reception types it → visit, draft invoice, and the reading counts in the accuracy numbers
  r.post('/api/frontdesk/events/:id/plate', perm('visits.manage'), (ctx) => {
    const e = ownRow('camera_events', ctx.params.id, ctx), p = normalizePlate(ctx.body.plate);
    if (!PLATE_RE.test(p)) throw bad('رقم لوحة غير صالح — مثال: 12-34567');
    if (e.visit_id) throw bad('هذه القراءة مرتبطة بزيارة');
    run('UPDATE camera_events SET read_plate = COALESCE(read_plate, plate), truth_plate = ?, plate = ? WHERE id = ?', [p, p, e.id]);
    const o = openVisit({ plate: p, source: 'camera', camera_event_id: e.id, at: e.at }, ctx);
    run('UPDATE camera_events SET visit_id = ? WHERE id = ?', [o.visit_id, e.id]);
    audit(ctx, 'update', 'camera_event', e.id, { summary: `إدخال اللوحة يدوياً ${p} لسيارة لم تقرأها الكاميرا` });
    return o;
  });
  r.post('/api/frontdesk/events/:id/dismiss', perm('visits.manage'), (ctx) => {
    const e = ownRow('camera_events', ctx.params.id, ctx);
    run(`UPDATE camera_events SET review_status = 'explained', review_reason = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?`, ['تجاهلها الاستقبال: ' + (str(ctx.body?.reason, 200) || 'ليست سيارة زبون'), ctx.user.id, nowLocal(), e.id]);
    audit(ctx, 'review', 'camera_event', e.id, { summary: 'تجاهل قراءة كاميرا غير مقروءة' });
    return { ok: true };
  });
  // the reception computer covered the plate in the photo → only this copy may go to the tablet
  r.post('/api/frontdesk/events/:id/photo', perm('visits.manage'), (ctx) => {
    const e = ownRow('camera_events', ctx.params.id, ctx);
    const m = String(ctx.body.image || '').match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/), buf = m && Buffer.from(m[1], 'base64');
    if (!buf || buf.length > 600000 || buf[0] !== 0xff || buf[1] !== 0xd8) throw bad('صورة غير صالحة');
    fs.writeFileSync(pubFile(e.id), buf);
    run('UPDATE camera_events SET public_image = 1 WHERE id = ?', [e.id]);
    return { ok: true };
  });

  // ---- tablets ----
  r.get('/api/kiosks', perm('settings.manage', 'visits.manage'), (ctx) => all(`SELECT id, name, key_prefix, active, last_seen_at, created_at, kind, CASE WHEN kind = 'qr' AND active = 1 THEN '/join#' || public_key END path FROM kiosk_devices WHERE branch_id = ? ORDER BY active DESC, id DESC`, [ctx.branch]).filter((d) => d.kind === 'qr' || can(ctx.user, 'settings.manage')));
  r.post('/api/kiosks', perm('settings.manage'), (ctx) => {
    required(ctx.body, ['name']);
    const key = 'kio_' + randomToken(24), qr = ctx.body.kind === 'qr';
    // one printed code per branch: making a new one switches the old print off
    if (qr) for (const o of all(`SELECT id FROM kiosk_devices WHERE branch_id = ? AND kind = 'qr' AND active = 1`, [ctx.branch])) { run('UPDATE kiosk_devices SET active = 0 WHERE id = ?', [o.id]); dropKiosk(o.id); }
    const id = insert('kiosk_devices', { branch_id: ctx.branch, name: str(ctx.body.name, 60), key_hash: sha256(key), key_prefix: key.slice(0, 8), created_at: nowLocal(), created_by: ctx.user.id, kind: qr ? 'qr' : 'tablet', public_key: qr ? key : null /* printed on the wall: not a secret */ });
    audit(ctx, 'create', 'kiosk', id, { summary: `ربط تابلت زبائن: ${ctx.body.name}` });
    return { id, path: (qr ? '/join#' : '/kiosk#') + key }; // after # → the browser never sends it to a server or a log
  });
  r.delete('/api/kiosks/:id', perm('settings.manage'), (ctx) => {
    const d = ownRow('kiosk_devices', ctx.params.id, ctx);
    run('UPDATE kiosk_devices SET active = 0 WHERE id = ?', [d.id]); dropKiosk(d.id);
    audit(ctx, 'delete', 'kiosk', d.id, { summary: `إلغاء تابلت: ${d.name}` });
    return { ok: true };
  });

  // ---- numbers ----
  r.get('/api/gate-report', perm('reports.view', 'cameras.view'), (ctx) => gateReport(ctx.branch, /^\d{4}-\d{2}-\d{2}$/.test(ctx.query.from) ? ctx.query.from : addDays(today(), -6), /^\d{4}-\d{2}-\d{2}$/.test(ctx.query.to) ? ctx.query.to : today()));
};
export { changed, camLog };
