// Customers, vehicles, unified service history, receivables, oil reminders
import { applyConsent } from './retention.js';
import { aiSuggestion } from '../lib/vehicle-id.js';
import { peopleOf, linkPerson } from '../lib/workorders.js';
import { all, one, insert, update, val, round3, parseJSON, today, addDays } from '../core/db.js';
import { bad, notFound, required, str, num } from '../core/http.js';
import { perm, requireAuth, audit, ownRow, can } from '../core/auth.js';
import { normalizePlate, normalizePhone } from '../lib/util.js';

export function customerBalance(customerId) {
  const inv = one(
    `SELECT COALESCE(SUM(total),0) t, COALESCE(SUM(paid),0) p FROM invoices WHERE customer_id = ? AND status = 'issued'`,
    [customerId]
  );
  return round3(inv.t - inv.p);
}

export function upsertVehicle({ plate, customer_id, make, model, year, color, size_class, odometer }, ctx) {
  const p = normalizePlate(plate);
  if (!p) throw bad('رقم اللوحة مطلوب');
  const v = one('SELECT * FROM vehicles WHERE plate = ? AND branch_id = ?', [p, ctx.branch]);
  if (v) {
    update('vehicles', v.id, {
      customer_id: customer_id ?? undefined, make: make || undefined, model: model || undefined, year: year || undefined,
      color: color || undefined, size_class: size_class || undefined, odometer: odometer ? num(odometer) : undefined,
    });
    return v.id;
  }
  const id = insert('vehicles', { branch_id: ctx.branch, plate: p, customer_id, make, model, year: year ? num(year) : null, color, size_class: size_class || 'sedan', odometer: odometer ? num(odometer) : null });
  if (ctx.user) audit(ctx, 'create', 'vehicle', id, { summary: `سيارة جديدة ${p}` });
  return id;
}

export function vehicleHistory(vehicleId) {
  const invoices = all(
    `SELECT i.id, i.number, i.status, i.total, i.paid, i.payment_method, i.issued_at, i.created_at, v.entered_at, v.odometer
     FROM invoices i LEFT JOIN visits v ON v.id = i.visit_id
     WHERE i.vehicle_id = ? AND i.status != 'draft' ORDER BY COALESCE(i.issued_at, i.created_at) DESC`,
    [vehicleId]
  );
  const lines = invoices.length
    ? all(
        `SELECT l.invoice_id, l.dept, l.kind, l.description, l.qty, l.line_total, l.meta, e.name worker
         FROM invoice_lines l LEFT JOIN employees e ON e.id = l.worker_id
         WHERE l.invoice_id IN (${invoices.map((i) => i.id).join(',')}) ORDER BY l.id`
      )
    : [];
  for (const inv of invoices) inv.lines = lines.filter((l) => l.invoice_id === inv.id).map((l) => ({ ...l, meta: parseJSON(l.meta, {}) }));
  return invoices;
}

export default (r) => {
  r.get('/api/search', requireAuth, (ctx) => {
    const q = String(ctx.query.q || '').trim();
    if (q.length < 2) return { vehicles: [], customers: [] };
    const plate = normalizePlate(q);
    const phone = normalizePhone(q);
    const vehicles = all(
      `SELECT v.*, c.name customer_name, c.phone customer_phone FROM vehicles v LEFT JOIN customers c ON c.id = v.customer_id
       WHERE v.branch_id = ? AND (v.plate LIKE ? OR replace(v.plate,'-','') LIKE ? OR c.phone LIKE ? OR c.name LIKE ?) LIMIT 15`,
      [ctx.branch, `%${plate}%`, `%${plate.replace(/-/g, '')}%`, `%${phone || q}%`, `%${q}%`]
    );
    if (!can(ctx.user, 'customers.manage') && !can(ctx.user, 'visits.manage')) return { vehicles: vehicles.map((v) => ({ id: v.id, plate: v.plate, make: v.make, model: v.model, color: v.color })), customers: [] };
    const customers = all(`SELECT * FROM customers WHERE branch_id = ? AND (name LIKE ? OR phone LIKE ?) LIMIT 10`, [ctx.branch, `%${q}%`, `%${phone || q}%`]);
    return { vehicles, customers };
  });

  // ---- customers ----
  r.get('/api/customers', perm('customers.manage', 'finance.view'), (ctx) => {
    const q = ctx.query.q ? `%${ctx.query.q}%` : null;
    const rows = all(
      `SELECT c.*, (SELECT COUNT(*) FROM vehicles v WHERE v.customer_id = c.id) vehicles,
        (SELECT COUNT(*) FROM invoices i WHERE i.customer_id = c.id AND i.status='issued') visits,
        (SELECT COALESCE(SUM(total),0) FROM invoices i WHERE i.customer_id = c.id AND i.status='issued') spent,
        (SELECT COALESCE(SUM(total - paid),0) FROM invoices i WHERE i.customer_id = c.id AND i.status='issued') balance,
        (SELECT MAX(issued_at) FROM invoices i WHERE i.customer_id = c.id AND i.status='issued') last_visit
       FROM customers c WHERE c.branch_id = :b ${q ? 'AND (c.name LIKE :q OR c.phone LIKE :q)' : ''}
       ORDER BY last_visit DESC NULLS LAST, c.id DESC LIMIT 500`,
      q ? { q, b: ctx.branch } : { b: ctx.branch }
    );
    return rows.map((c) => ({ ...c, spent: round3(c.spent), balance: round3(c.balance) }));
  });

  r.get('/api/customers/:id', perm('customers.manage', 'finance.view'), (ctx) => {
    const c = ownRow('customers', ctx.params.id, ctx);
    c.vehicles = all('SELECT * FROM vehicles WHERE customer_id = ?', [c.id]);
    c.balance = customerBalance(c.id);
    c.invoices = all(`SELECT id, number, status, total, paid, payment_method, issued_at FROM invoices WHERE customer_id = ? AND status != 'draft' ORDER BY issued_at DESC LIMIT 200`, [c.id]);
    c.payments = all('SELECT * FROM payments WHERE customer_id = ? ORDER BY received_at DESC LIMIT 200', [c.id]);
    return c;
  });

  r.post('/api/customers', perm('customers.manage'), (ctx) => {
    const b = ctx.body;
    required(b, ['name']);
    const phone = normalizePhone(b.phone);
    if (phone && one('SELECT id FROM customers WHERE phone = ? AND branch_id = ?', [phone, ctx.branch])) throw bad('رقم الهاتف مسجل لعميل آخر');
    const id = insert('customers', { branch_id: ctx.branch,
      name: str(b.name, 120), phone, type: b.type === 'company' ? 'company' : 'individual', tax_number: str(b.tax_number, 30),
      national_id: str(b.national_id, 30), city: str(b.city, 60), credit_limit: round3(num(b.credit_limit)), notes: str(b.notes, 1000),
    });
    audit(ctx, 'create', 'customer', id, { summary: `عميل جديد: ${b.name}` });
    applyConsent(id, b, ctx, 'staff');
    return { id };
  });

  r.put('/api/customers/:id', perm('customers.manage'), (ctx) => {
    const id = Number(ctx.params.id);
    const before = ownRow('customers', id, ctx);
    const b = ctx.body;
    const phone = b.phone !== undefined ? normalizePhone(b.phone) : undefined;
    if (phone && one('SELECT id FROM customers WHERE phone = ? AND id != ? AND branch_id = ?', [phone, id, before.branch_id])) throw bad('رقم الهاتف مسجل لعميل آخر');
    update('customers', id, {
      name: b.name, phone, type: b.type, tax_number: b.tax_number, national_id: b.national_id, city: b.city,
      credit_limit: b.credit_limit == null ? undefined : round3(num(b.credit_limit)), notes: b.notes, no_messages: b.no_messages === undefined ? undefined : b.no_messages ? 1 : 0,
    });
    audit(ctx, 'update', 'customer', id, { summary: `تعديل عميل: ${before.name}`, before, after: one('SELECT * FROM customers WHERE id = ?', [id]) });
    applyConsent(id, b, ctx, 'staff');
    return { ok: true };
  });

  // ---- vehicles ----
  r.get('/api/vehicles', perm('customers.manage'), (ctx) => {
    const q = ctx.query.q ? `%${normalizePlate(ctx.query.q)}%` : null;
    return all(
      `SELECT v.*, c.name customer_name, c.phone customer_phone,
        (SELECT COUNT(*) FROM invoices i WHERE i.vehicle_id = v.id AND i.status='issued') visits,
        (SELECT MAX(issued_at) FROM invoices i WHERE i.vehicle_id = v.id AND i.status='issued') last_visit
       FROM vehicles v LEFT JOIN customers c ON c.id = v.customer_id WHERE v.branch_id = :b ${q ? 'AND v.plate LIKE :q' : ''}
       ORDER BY last_visit DESC NULLS LAST LIMIT 500`,
      q ? { q, b: ctx.branch } : { b: ctx.branch }
    );
  });

  r.get('/api/vehicles/by-plate/:plate', requireAuth, (ctx) => {
    const v = one(
      `SELECT v.*, c.name customer_name, c.phone customer_phone, c.source customer_source, c.consent_reminders, c.consent_offers, c.no_messages FROM vehicles v LEFT JOIN customers c ON c.id = v.customer_id WHERE v.plate = ? AND v.branch_id = ?`,
      [normalizePlate(ctx.params.plate), ctx.branch]
    );
    const plate = normalizePlate(ctx.params.plate);
    // a camera may already have recognised the car (AI vision): offered to reception as a suggestion
    const suggestion = !v?.make ? aiSuggestion(plate, ctx.branch) : null;
    if (!v) return { found: false, plate, suggestion };
    v.history = vehicleHistory(v.id).slice(0, 5);
    return { found: true, vehicle: v, suggestion };
  });

  r.get('/api/vehicles/:id', perm('customers.manage'), (ctx) => {
    ownRow('vehicles', ctx.params.id, ctx);
    const v = one(
      `SELECT v.*, c.name customer_name, c.phone customer_phone FROM vehicles v LEFT JOIN customers c ON c.id = v.customer_id WHERE v.id = ?`,
      [ctx.params.id]
    );
    if (!v) throw notFound();
    v.history = vehicleHistory(v.id);
    v.people = peopleOf(v.id); // owner + everyone who came with this car
    v.stats = {
      visits: v.history.filter((i) => i.status === 'issued').length,
      spent: round3(v.history.filter((i) => i.status === 'issued').reduce((s, i) => s + i.total, 0)),
      byDept: {},
    };
    for (const inv of v.history.filter((i) => i.status === 'issued'))
      for (const l of inv.lines) v.stats.byDept[l.dept] = round3((v.stats.byDept[l.dept] || 0) + l.line_total);
    const lastOil = one(
      `SELECT l.meta, i.issued_at FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
       WHERE i.vehicle_id = ? AND i.status='issued' AND l.dept='oil' AND l.meta LIKE '%next_change%' ORDER BY i.issued_at DESC LIMIT 1`,
      [v.id]
    );
    v.nextOil = lastOil ? { ...parseJSON(lastOil.meta, {}), at: lastOil.issued_at } : null;
    v.activeWarranties = all(
      `SELECT l.description, l.meta, i.issued_at, i.number FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
       WHERE i.vehicle_id = ? AND i.status='issued' AND json_extract(l.meta,'$.warranty_until') >= ?`,
      [v.id, today()]
    ).map((w) => ({ ...w, meta: parseJSON(w.meta, {}) }));
    return v;
  });

  r.post('/api/vehicles', perm('customers.manage'), (ctx) => {
    const b = ctx.body;
    required(b, ['plate']);
    const plate = normalizePlate(b.plate);
    if (one('SELECT id FROM vehicles WHERE plate = ? AND branch_id = ?', [plate, ctx.branch])) throw bad('اللوحة مسجلة مسبقاً');
    return { id: upsertVehicle(b, ctx) };
  });

  r.put('/api/vehicles/:id', perm('customers.manage'), (ctx) => {
    const id = Number(ctx.params.id);
    const before = ownRow('vehicles', id, ctx);
    const b = ctx.body;
    if (b.plate) {
      const p = normalizePlate(b.plate);
      if (one('SELECT id FROM vehicles WHERE plate = ? AND id != ? AND branch_id = ?', [p, id, before.branch_id])) throw bad('اللوحة مسجلة لسيارة أخرى');
      b.plate = p;
    }
    update('vehicles', id, {
      plate: b.plate, customer_id: b.customer_id, make: b.make, model: b.model, year: b.year, color: b.color,
      size_class: b.size_class, odometer: b.odometer, notes: b.notes,
    });
    if (b.customer_id && Number(b.customer_id) !== before.customer_id) linkPerson(id, Number(b.customer_id), before.branch_id, { role: 'owner', verified: 1 });
    audit(ctx, 'update', 'vehicle', id, { summary: `تعديل سيارة ${before.plate}`, before, after: one('SELECT * FROM vehicles WHERE id = ?', [id]) });
    return { ok: true };
  });

  // ---- oil-change reminders (customer follow-up) ----
  r.get('/api/reminders/oil', perm('customers.manage', 'reports.view'), (ctx) => {
    const horizon = addDays(today(), num(ctx.query.days, 7));
    const rows = all(
      `SELECT v.id vehicle_id, v.plate, v.make, v.model, c.name customer_name, c.phone,
              json_extract(l.meta,'$.next_change_date') due_date, json_extract(l.meta,'$.next_change_km') due_km,
              json_extract(l.meta,'$.oil_type') oil_type, i.issued_at last_change
       FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id JOIN vehicles v ON v.id = i.vehicle_id
       LEFT JOIN customers c ON c.id = v.customer_id
       WHERE i.status='issued' AND l.dept='oil' AND v.branch_id = ? AND json_extract(l.meta,'$.next_change_date') IS NOT NULL
         AND i.issued_at = (SELECT MAX(i2.issued_at) FROM invoices i2 JOIN invoice_lines l2 ON l2.invoice_id = i2.id
                            WHERE i2.vehicle_id = v.id AND i2.status='issued' AND l2.dept='oil')
         AND json_extract(l.meta,'$.next_change_date') <= ?
       GROUP BY v.id ORDER BY due_date`,
      [ctx.branch, horizon]
    );
    return rows.map((x) => ({ ...x, overdue: x.due_date < today() }));
  });
};
