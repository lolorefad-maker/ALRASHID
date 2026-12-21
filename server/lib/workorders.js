// Work orders and the people behind a car.
//  Customer ID ← vehicle_customers → Vehicle ID ← Visit ID ← Work Order ID → Invoice ID
//  • every car the camera sees gets its visit, work order and an editable DRAFT invoice right away (setting: auto_work_order);
//    staff then confirm that the car and the customer match. Nothing is issued to the customer without a person.
//  • one car can belong to several people (owner + drivers); the owner is never replaced silently
import { db, one, all, insert, run, nowLocal, getSetting } from '../core/db.js';
import { audit } from '../core/auth.js';
import { emit } from './webhooks.js';

db.exec(`
CREATE TABLE IF NOT EXISTS work_orders (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL, visit_id INTEGER NOT NULL UNIQUE, invoice_id INTEGER, confirmed INTEGER DEFAULT 0,
  opened_by INTEGER, opened_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_wo_branch ON work_orders(branch_id, opened_at);
CREATE TABLE IF NOT EXISTS vehicle_customers (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL, vehicle_id INTEGER NOT NULL, customer_id INTEGER NOT NULL,
  role TEXT NOT NULL DEFAULT 'driver', verified INTEGER DEFAULT 0, first_at TEXT, last_at TEXT, UNIQUE(vehicle_id, customer_id)
);
CREATE INDEX IF NOT EXISTS ix_vc_customer ON vehicle_customers(customer_id);
CREATE TABLE IF NOT EXISTS checkins (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL, visit_id INTEGER NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'done',
  kind TEXT NOT NULL DEFAULT 'new', phone TEXT, name TEXT, source TEXT, consent_reminders INTEGER, consent_offers INTEGER, vehicle TEXT,
  seconds REAL, kiosk_id INTEGER, created_at TEXT NOT NULL, decision TEXT, confirmed_by INTEGER, confirmed_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_ck_branch ON checkins(branch_id, created_at);
CREATE TABLE IF NOT EXISTS kiosk_devices (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL, name TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE, key_prefix TEXT, active INTEGER DEFAULT 1,
  last_seen_at TEXT, created_at TEXT, created_by INTEGER
);
CREATE TABLE IF NOT EXISTS camera_log (
  id INTEGER PRIMARY KEY, branch_id INTEGER, device_id INTEGER, at TEXT NOT NULL, level TEXT NOT NULL, kind TEXT NOT NULL, message TEXT NOT NULL, times INTEGER DEFAULT 1
);
CREATE INDEX IF NOT EXISTS ix_camlog ON camera_log(branch_id, at);
`);
for (const [t, c, def] of [['kiosk_devices', 'kind', "TEXT DEFAULT 'tablet'"], ['kiosk_devices', 'public_key', 'TEXT'], ['checkins', 'claim_hash', 'TEXT'], ['camera_events', 'public_image', 'INTEGER DEFAULT 0'], ['camera_events', 'raw_plate', 'TEXT'], ['camera_devices', 'heartbeat', 'INTEGER DEFAULT 0'], ['camera_devices', 'link_state', 'TEXT']])
  if (!db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`);

/** existing data (before work orders had their own number) — runs on every start, only fills what is missing */
export function backfill() {
  run(`INSERT OR IGNORE INTO work_orders(branch_id, visit_id, invoice_id, confirmed, opened_by, opened_at)
       SELECT i.branch_id, i.visit_id, MIN(i.id), 1, i.created_by, COALESCE(i.created_at, v.entered_at) FROM invoices i JOIN visits v ON v.id = i.visit_id
       WHERE NOT EXISTS (SELECT 1 FROM work_orders w WHERE w.visit_id = i.visit_id) GROUP BY i.visit_id ORDER BY i.visit_id`);
  run(`INSERT OR IGNORE INTO vehicle_customers(branch_id, vehicle_id, customer_id, role, verified, first_at, last_at)
       SELECT branch_id, id, customer_id, 'owner', 1, created_at, created_at FROM vehicles WHERE customer_id IS NOT NULL`);
}
backfill();

export const woNumber = (id) => (id ? 'WO-' + String(id).padStart(5, '0') : null);

/** the work order of a visit; opened now if it has none. Must run inside the caller's transaction when there is one. */
export function ensureWorkOrder(visitId, ctx, { confirmed = true } = {}) {
  const v = one('SELECT * FROM visits WHERE id = ?', [visitId]);
  const has = one('SELECT * FROM work_orders WHERE visit_id = ?', [visitId]);
  const inv = one(`SELECT id FROM invoices WHERE visit_id = ? AND status != 'void' ORDER BY id LIMIT 1`, [visitId]);
  if (has && confirmed && !has.confirmed) run('UPDATE work_orders SET confirmed = 1, opened_by = COALESCE(opened_by, ?) WHERE id = ?', [ctx?.user?.id || null, has.id]);
  if (has && inv) { if (has.invoice_id !== inv.id) run('UPDATE work_orders SET invoice_id = ? WHERE id = ?', [inv.id, has.id]); return { id: has.id, invoice_id: inv.id, existing: true }; }
  const invoiceId = inv?.id || insert('invoices', { branch_id: v.branch_id, visit_id: v.id, customer_id: v.customer_id, vehicle_id: v.vehicle_id, status: 'draft', created_by: ctx?.user?.id || null });
  if (has) { run('UPDATE work_orders SET invoice_id = ? WHERE id = ?', [invoiceId, has.id]); return { id: has.id, invoice_id: invoiceId, existing: true }; }
  const id = insert('work_orders', { branch_id: v.branch_id, visit_id: v.id, invoice_id: invoiceId, confirmed: confirmed ? 1 : 0, opened_by: ctx?.user?.id || null, opened_at: nowLocal() });
  emit('work_order.opened', { work_order: woNumber(id), visit_id: v.id, invoice_id: invoiceId, plate: v.plate }, v.branch_id);
  return { id, invoice_id: invoiceId, existing: false };
}

/** remember that this person uses this car */
export function linkPerson(vehicleId, customerId, branch, { role = 'driver', verified = 0 } = {}) {
  if (!vehicleId || !customerId) return;
  const now = nowLocal();
  if (role === 'owner') run(`UPDATE vehicle_customers SET role = 'driver' WHERE vehicle_id = ? AND customer_id != ? AND role = 'owner'`, [vehicleId, customerId]);
  run(`INSERT INTO vehicle_customers(branch_id, vehicle_id, customer_id, role, verified, first_at, last_at) VALUES(?,?,?,?,?,?,?)
       ON CONFLICT(vehicle_id, customer_id) DO UPDATE SET last_at = excluded.last_at, role = CASE WHEN excluded.role = 'owner' THEN 'owner' ELSE role END, verified = MAX(verified, excluded.verified)`,
    [branch, vehicleId, customerId, role, verified ? 1 : 0, now, now]);
}
export const peopleOf = (vehicleId) => all(`SELECT vc.customer_id, vc.role, vc.verified, vc.first_at, vc.last_at, c.name, c.phone FROM vehicle_customers vc JOIN customers c ON c.id = vc.customer_id
  WHERE vc.vehicle_id = ? AND c.merged_into IS NULL ORDER BY vc.role = 'owner' DESC, vc.last_at DESC`, [vehicleId]);

/** cars nobody has confirmed yet (camera / tablet) */
export const byMachine = (source) => ['camera', 'kiosk'].includes(source);
/** does this source open the work order + draft invoice right away? yes, unless the owner switched it off for the cameras */
export const opensWorkOrder = (source) => !byMachine(source) || getSetting('cameras')?.auto_work_order !== false;

/** connection problems of cameras: the same problem repeated is one line with a counter */
export function camLog({ branch = null, device = null, level = 'warn', kind, message }) {
  const last = one('SELECT id FROM camera_log WHERE kind = ? AND device_id IS ? AND branch_id IS ? AND message = ? AND at >= ? ORDER BY id DESC', [kind, device, branch, message, nowLocal(new Date(Date.now() - 3600e3))]);
  if (last) run('UPDATE camera_log SET times = times + 1, at = ? WHERE id = ?', [nowLocal(), last.id]);
  else insert('camera_log', { branch_id: branch, device_id: device, at: nowLocal(), level, kind, message: String(message).slice(0, 400) });
}
export { audit };
