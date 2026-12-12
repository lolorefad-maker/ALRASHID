// Time a car spends inside a department (wash bay, oil pit…), measured by a camera at that station.
// A station camera never opens job cards and never counts as a gate entry: it only opens / closes a "stay".
//   direction 'in'   → the car entered the station      direction 'out' → it left
//   direction 'both' → one camera over the bay: first read opens the stay, a later read closes it
import { all, one, insert, update, run, nowLocal, round3 } from '../core/db.js';
import { minutesBetween } from './util.js';
import { maybeCarReady } from './messaging.js';

export const REREAD_MIN = 2; // reads of the same car within 2 minutes are the same moment (camera fires several frames)

/** plates that differ by one character are treated as the same car (one misread digit) */
const near = (a, b) => a && b && a.length === b.length && [...a].filter((c, i) => c !== b[i]).length <= 1;

function openStay(branch, dept, plate, day) {
  const rows = all(`SELECT * FROM station_stays WHERE branch_id = ? AND dept = ? AND exited_at IS NULL AND date(entered_at) = ? ORDER BY id DESC`, [branch, dept, day]);
  return rows.find((s) => s.plate === plate) || rows.find((s) => near(s.plate, plate)) || null;
}
const visitFor = (branch, plate, day) =>
  one(`SELECT id FROM visits WHERE branch_id = ? AND plate = ? AND status != 'cancelled' AND date(entered_at) = ? ORDER BY exited_at IS NULL DESC, id DESC`, [branch, plate, day]);

/** the department's service lines on the car's job card follow the camera: started on entry, finished on exit */
function syncLines(stay, phase) {
  if (!stay.visit_id) return;
  const lines = all(`SELECT l.* FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE i.visit_id = ? AND i.status != 'void' AND l.dept = ? AND l.kind = 'service' ORDER BY l.id`, [stay.visit_id, stay.dept]);
  if (phase === 'in') { for (const l of lines) if (!l.started_at) update('invoice_lines', l.id, { started_at: stay.entered_at }); return; }
  const first = lines.find((l) => !l.finished_at); // the whole stay is the time of one job — not repeated on every service
  if (first) { setImmediate(() => { try { const inv = one('SELECT invoice_id FROM invoice_lines WHERE id = ?', [first.id]); if (inv) maybeCarReady(inv.invoice_id); } catch {} });
    const start = first.started_at && first.started_at >= stay.entered_at ? first.started_at : stay.entered_at; update('invoice_lines', first.id, { started_at: start, finished_at: stay.exited_at, duration_min: round3(minutesBetween(start, stay.exited_at)) }); }
}

function close(stay, when, source, eventId) {
  const minutes = round3(minutesBetween(stay.entered_at, when));
  update('station_stays', stay.id, { exited_at: when, minutes, exit_source: source, out_event_id: eventId ?? null });
  const s = { ...stay, exited_at: when, minutes, exit_source: source };
  syncLines(s, 'out');
  return { action: 'exit', stay_id: s.id, plate: s.plate, minutes };
}

/** a read from a station camera (device.zone = department code) */
export function stationRead(device, { plate, direction, when, eventId }) {
  if (!plate) return { action: 'unread' }; // nothing to time — the stay stays open until a readable frame / the gate exit
  const branch = device.branch_id, dept = device.zone, day = when.slice(0, 10);
  const open = openStay(branch, dept, plate, day);
  const sinceIn = open ? minutesBetween(open.entered_at, when) : null;
  if (open && sinceIn < REREAD_MIN) return { action: 'duplicate', stay_id: open.id };
  if (direction === 'out' || (direction === 'both' && open)) {
    if (!open) return { action: 'exit_without_entry', plate }; // entry was not seen — nothing reliable to time
    return close(open, when, 'camera', eventId);
  }
  if (open) return { action: 'already_inside', stay_id: open.id }; // entry seen twice without an exit
  // the camera keeps firing while the car pulls away after its exit — not a new wash
  const left = one(`SELECT id, exited_at FROM station_stays WHERE branch_id = ? AND dept = ? AND plate = ? AND exited_at IS NOT NULL AND exit_source = 'camera' AND date(entered_at) = ? ORDER BY exited_at DESC LIMIT 1`, [branch, dept, plate, day]);
  if (left && when >= left.exited_at && minutesBetween(left.exited_at, when) < REREAD_MIN) return { action: 'duplicate', stay_id: left.id };
  const v = visitFor(branch, plate, day);
  const id = insert('station_stays', { branch_id: branch, dept, plate, visit_id: v?.id ?? null, entered_at: when, in_event_id: eventId ?? null, device_id: device.id });
  syncLines({ id, visit_id: v?.id, dept, entered_at: when }, 'in');
  return { action: 'enter', stay_id: id, plate, visit_id: v?.id ?? null };
}

/** the car left the centre while a station never saw it leave: close at the gate time, marked as estimated */
export function closeStaysForVisit(visitId, plate, branch, when = nowLocal()) {
  const rows = all(`SELECT * FROM station_stays WHERE branch_id = ? AND exited_at IS NULL AND (visit_id = ? OR (visit_id IS NULL AND plate = ? AND date(entered_at) = ?))`, [branch, visitId, plate, when.slice(0, 10)]);
  return rows.map((s) => close(s, when, 'gate'));
}

/** a stay that started before the job card existed gets linked when the card is opened */
export function linkStays(visitId, plate, branch, day) {
  run(`UPDATE station_stays SET visit_id = ? WHERE visit_id IS NULL AND branch_id = ? AND plate = ? AND date(entered_at) = ?`, [visitId, branch, plate, day]);
}

/** standard minutes for the department's services on this car (from the price list), else the department average */
function standard(stay) {
  const s = stay.visit_id && one(`SELECT SUM(s.est_minutes) m FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id JOIN services s ON s.id = l.service_id WHERE i.visit_id = ? AND l.dept = ? AND i.status != 'void'`, [stay.visit_id, stay.dept])?.m;
  return s || one(`SELECT AVG(est_minutes) m FROM services WHERE dept = ? AND est_minutes > 0`, [stay.dept])?.m || null;
}

export function staysReport(branch, day, dept = 'wash') {
  const now = nowLocal();
  const rows = all(
    `SELECT st.*, c.name customer, i.id invoice_id, i.number invoice_number FROM station_stays st
     LEFT JOIN visits v ON v.id = st.visit_id LEFT JOIN customers c ON c.id = v.customer_id
     LEFT JOIN invoices i ON i.visit_id = st.visit_id AND i.status != 'void'
     WHERE st.branch_id = ? AND st.dept = ? AND date(st.entered_at) = ? GROUP BY st.id ORDER BY st.entered_at DESC`, [branch, dept, day]);
  const out = rows.map((s) => {
    const inside = !s.exited_at, minutes = inside ? round3(minutesBetween(s.entered_at, now)) : s.minutes, std = standard(s);
    return { ...s, inside, minutes, standard: std ? round3(std) : null, over: !!(std && minutes > std * 1.25 + 2) };
  });
  const done = out.filter((s) => !s.inside), cam = done.filter((s) => s.exit_source === 'camera');
  const avg = cam.length ? round3(cam.reduce((a, s) => a + s.minutes, 0) / cam.length) : null;
  return {
    date: day, dept, inside: out.filter((s) => s.inside), done,
    stats: { cars: out.length, inside: out.filter((s) => s.inside).length, finished: done.length, avg_minutes: avg, max_minutes: cam.length ? Math.max(...cam.map((s) => s.minutes)) : null, over: out.filter((s) => s.over).length, estimated: done.length - cam.length },
  };
}

/** what a job card shows: each station the car went through and for how long */
export function staysForVisit(visitId) {
  const now = nowLocal();
  return all(`SELECT id, dept, entered_at, exited_at, minutes, exit_source FROM station_stays WHERE visit_id = ? ORDER BY entered_at`, [visitId])
    .map((s) => ({ ...s, inside: !s.exited_at, minutes: s.exited_at ? s.minutes : round3(minutesBetween(s.entered_at, now)) }));
}
