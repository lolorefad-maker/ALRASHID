import { linkStays, closeStaysForVisit } from '../lib/stations.js';
// Car entry (دخول السيارة إلى الراشد) and cars currently inside
import { all, one, insert, update, run, tx, nowLocal, today, parseJSON } from '../core/db.js';
import { bad, notFound, num, str } from '../core/http.js';
import { perm, audit, ownRow } from '../core/auth.js';
import { normalizePlate, normalizePhone } from '../lib/util.js';
import { upsertVehicle } from './customers.js';
import { emit } from '../lib/webhooks.js';
import { applyConsent } from './retention.js';
import { ensureWorkOrder, linkPerson, opensWorkOrder, byMachine } from '../lib/workorders.js';

/** a car can stay overnight or over a weekend: the same visit goes on until it leaves */
export const STAY_HOURS = 72;
const back = (at, h) => nowLocal(new Date(new Date(at.replace(' ', 'T')).getTime() - h * 3600e3));
/** the visit this car is in right now, if any */
export function activeVisit(plate, branch, at = nowLocal()) {
  return one(`SELECT * FROM visits WHERE branch_id = ? AND plate = ? AND status = 'open' AND exited_at IS NULL AND (date(entered_at) = ? OR entered_at BETWEEN ? AND ?) ORDER BY id DESC`,
    [branch, plate, at.slice(0, 10), back(at, STAY_HOURS), at]);
}
/**
 * The entrance camera saw a car again. Still the same visit when it never left (work order open), when it was read a moment ago
 * (several frames, or the driver reversed and came back in), and never a second one inside the repeat window.
 */
export function visitForGateRead(plate, branch, at, dedupeMin = 30) {
  const open = activeVisit(plate, branch, at);
  if (open) return open;
  return one(`SELECT * FROM visits WHERE branch_id = ? AND plate = ? AND status != 'cancelled'
    AND ((exited_at IS NULL AND entered_at BETWEEN ? AND ?) OR exited_at BETWEEN ? AND ?) ORDER BY id DESC`, [branch, plate, back(at, dedupeMin / 60), at, back(at, 2 / 60), at]);
}

export function openVisit(args, ctx) {
  const res = openVisitTx(args, ctx);
  // how the customer heard of us + message consent, asked once at reception (never overwrites a recorded source)
  const m = args.marketing || {};
  const cid = res.customer_id;
  if (cid && (m.source || m.consent_reminders != null || m.consent_offers != null)) applyConsent(cid, m, ctx, 'reception');
  return res;
}
function openVisitTx({ plate, customer, vehicle = {}, odometer, notes, source = 'manual', camera_event_id, at }, ctx) {
  const p = normalizePlate(plate);
  if (!p || p.length < 3) throw bad('رقم لوحة غير صالح');
  return tx(() => {
    const B = ctx.branch;
    if (!B) throw bad('لا يوجد فرع محدد');
    const existing = activeVisit(p, B, at || nowLocal());
    const veh = one('SELECT * FROM vehicles WHERE plate = ? AND branch_id = ?', [p, B]);
    // customer from the form (id, or phone/name → existing or new customer); null when the form had none
    const fromForm = () => {
      if (customer?.id) return ownRow('customers', customer.id, ctx).id;
      if (!customer?.phone && !customer?.name) return null;
      const phone = normalizePhone(customer.phone);
      const c = phone ? one('SELECT id FROM customers WHERE phone = ? AND branch_id = ?', [phone, B]) : null;
      return c?.id || insert('customers', { branch_id: B, name: str(customer.name, 120) || 'عميل نقدي', phone });
    };
    if (existing) {
      if (camera_event_id && !existing.camera_event_id) update('visits', existing.id, { camera_event_id });
      const inv = one(`SELECT id, status, customer_id FROM invoices WHERE visit_id = ? AND status != 'void' ORDER BY id LIMIT 1`, [existing.id]);
      // the camera usually opens the visit first (no customer): what reception types afterwards must not be lost
      const formCustomer = source !== 'camera' ? fromForm() : null;
      const hasVehicleInfo = Object.values(vehicle || {}).some((x) => x != null && x !== '') || odometer;
      if (formCustomer && !existing.customer_id) {
        update('visits', existing.id, { customer_id: formCustomer });
        if (inv && inv.status === 'draft' && !inv.customer_id) update('invoices', inv.id, { customer_id: formCustomer });
      }
      if ((formCustomer && !existing.customer_id) || (source !== 'camera' && hasVehicleInfo)) {
        // the owner on record is never replaced here: another person is remembered as one more user of the car
        const vehicleId = upsertVehicle({ plate: p, customer_id: veh?.customer_id || existing.customer_id || formCustomer, ...vehicle, odometer }, ctx);
        if (formCustomer) linkPerson(vehicleId, formCustomer, B, { role: !veh?.customer_id || veh.customer_id === formCustomer ? 'owner' : 'driver', verified: 1 });
        if (!existing.vehicle_id) update('visits', existing.id, { vehicle_id: vehicleId });
        if (odometer && !existing.odometer) update('visits', existing.id, { odometer: num(odometer) });
        audit(ctx, 'update', 'visit', existing.id, { summary: `استكمال بيانات السيارة ${p} من الاستقبال${formCustomer && !existing.customer_id ? ' وربطها بالعميل' : ''}` });
      }
      const wo = opensWorkOrder(source) ? ensureWorkOrder(existing.id, ctx, { confirmed: !byMachine(source) }) : null; // staff working on it = confirmed
      return { visit_id: existing.id, invoice_id: wo?.invoice_id ?? inv?.id ?? null, work_order_id: wo?.id ?? null, existing: true, customer_linked: !!(formCustomer && !existing.customer_id), customer_id: existing.customer_id || formCustomer || null };
    }
    // customer
    let customerId = fromForm();
    if (!customerId && veh?.customer_id) customerId = veh.customer_id;

    const vehicleId = upsertVehicle({ plate: p, customer_id: veh?.customer_id ?? customerId, ...vehicle, odometer }, ctx);
    if (customerId) linkPerson(vehicleId, customerId, B, { role: !veh?.customer_id || veh.customer_id === customerId ? 'owner' : 'driver', verified: ctx?.user ? 1 : 0 });
    const visitId = insert('visits', {
      branch_id: B, plate: p, vehicle_id: vehicleId, customer_id: customerId, entered_at: at || nowLocal(), source,
      camera_event_id: camera_event_id || null, status: 'open', odometer: odometer ? num(odometer) : null,
      notes: str(notes, 500), created_by: ctx?.user?.id || null,
    });
    const wo = opensWorkOrder(source) ? ensureWorkOrder(visitId, ctx, { confirmed: !byMachine(source) }) : null;
    const invoiceId = wo?.invoice_id ?? null;
    linkStays(visitId, p, B, (at || nowLocal()).slice(0, 10)); // a wash camera may have seen the car before its job card was opened
    audit(ctx, 'create', 'visit', visitId, { summary: `دخول السيارة ${p} (${source === 'camera' ? 'كاميرا' : source === 'kiosk' ? 'تابلت الزبائن' : 'يدوي'})` });
    emit('visit.opened', { visit_id: visitId, invoice_id: invoiceId, plate: p, source }, B);
    return { visit_id: visitId, invoice_id: invoiceId, work_order_id: wo?.id ?? null, existing: false, customer_id: customerId || null };
  });
}

export default (r) => {
  r.post('/api/visits', perm('visits.manage'), (ctx) => openVisit(ctx.body, ctx));

  r.get('/api/visits/open', perm('visits.manage', 'dashboard.view'), (ctx) => {
    const visits = all(
      `SELECT v.*, ve.make, ve.model, ve.color, ve.size_class, c.name customer_name, c.phone customer_phone,
              i.id invoice_id, i.status invoice_status
       FROM visits v LEFT JOIN vehicles ve ON ve.id = v.vehicle_id LEFT JOIN customers c ON c.id = v.customer_id
       LEFT JOIN invoices i ON i.visit_id = v.id AND (i.status != 'void' OR NOT EXISTS (SELECT 1 FROM invoices x WHERE x.visit_id = v.id AND x.status != 'void'))
       WHERE v.branch_id = ? AND (v.status = 'open' OR (v.exited_at IS NULL AND date(v.entered_at) = ? AND v.status != 'cancelled'))
       ORDER BY v.entered_at DESC`,
      [ctx.branch, today()]
    );
    const ids = visits.map((v) => v.invoice_id).filter(Boolean);
    const lines = ids.length
      ? all(`SELECT l.invoice_id, l.id, l.dept, l.description, l.line_total, l.started_at, l.finished_at, e.name worker
             FROM invoice_lines l LEFT JOIN employees e ON e.id = l.worker_id WHERE l.invoice_id IN (${ids.join(',')})`)
      : [];
    for (const v of visits) {
      v.lines = lines.filter((l) => l.invoice_id === v.invoice_id);
      v.total = v.lines.reduce((s, l) => s + l.line_total, 0);
      v.depts = [...new Set(v.lines.map((l) => l.dept))];
      v.inProgress = v.lines.some((l) => l.started_at && !l.finished_at);
    }
    return visits;
  });

  r.get('/api/visits', perm('visits.manage', 'reports.view'), (ctx) => {
    const date = ctx.query.date || today();
    return all(
      `SELECT v.*, i.number, i.status invoice_status, i.total, c.name customer_name
       FROM visits v LEFT JOIN invoices i ON i.visit_id = v.id AND (i.status != 'void' OR NOT EXISTS (SELECT 1 FROM invoices x WHERE x.visit_id = v.id AND x.status != 'void')) LEFT JOIN customers c ON c.id = v.customer_id
       WHERE v.branch_id = ? AND date(v.entered_at) = ? ORDER BY v.entered_at DESC`,
      [ctx.branch, date]
    );
  });

  r.post('/api/visits/:id/exit', perm('visits.manage'), (ctx) => {
    const v = ownRow('visits', ctx.params.id, ctx);
    const inv = one(`SELECT * FROM invoices WHERE visit_id = ? ORDER BY status = 'void', id LIMIT 1`, [v.id]);
    if (inv?.status === 'draft' && one('SELECT id FROM invoice_lines WHERE invoice_id = ? LIMIT 1', [inv.id]) && !ctx.body.force)
      throw bad('الفاتورة لم تصدر بعد. أصدر الفاتورة أولاً أو أكّد الخروج بدون فاتورة');
    closeStaysForVisit(v.id, v.plate, v.branch_id); // still "inside the wash" when it drove out → closed at the exit time
    update('visits', v.id, { exited_at: nowLocal(), status: inv?.status === 'issued' ? 'invoiced' : ctx.body.force ? 'left_unbilled' : 'closed' });
    audit(ctx, 'update', 'visit', v.id, { summary: `خروج السيارة ${v.plate}${ctx.body.force ? ' بدون فاتورة' : ''}`, reason: str(ctx.body.reason) });
    return { ok: true };
  });
};
