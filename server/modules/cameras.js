// Smart entrance cameras: device ingest (ANPR / counters), computer-vision snapshots, reconciliation with invoices, discrepancy review.
// Every device belongs to one branch; its reads open job cards in that branch only.
import fs from 'node:fs';
import path from 'node:path';
import { all, one, insert, update, run, nowLocal, today, getSetting, DATA_DIR, round3 } from '../core/db.js';
import { bad, notFound, num, str, required, HttpError, send } from '../core/http.js';
import { perm, audit, sha256, randomToken, ownRow } from '../core/auth.js';
import { normalizePlate } from '../lib/util.js';
import { cameraReconciliation, plateDistance } from '../lib/analytics.js';
import { readPlateVision, llmAvailable } from '../lib/llm.js';
import { openVisit, visitForGateRead, STAY_HOURS } from './visits.js';
import { adapt, cameraTime, plateCandidates } from '../lib/camera-adapters.js';
import { camLog } from '../lib/workorders.js';
import { cameraHealth, checkCameras } from '../lib/camera-health.js';
import { broadcast, changed } from '../core/live.js';
import { stationRead, closeStaysForVisit, staysReport } from '../lib/stations.js';
import { addJob } from '../lib/scheduler.js';
import { addDays } from '../core/db.js';
import { identifyCameraEvent, vehicleSuggestion } from '../lib/vehicle-id.js';

/** privacy: plate photos are kept N days (setting), then deleted; reads themselves are kept for the audit trail up to event_days */
export function purgeCameraData(day = today()) {
  const p = getSetting('privacy') || {};
  const snapDays = Math.max(1, Number(p.snapshot_days ?? 30)), eventDays = Math.max(snapDays, Number(p.event_days ?? 365));
  const cut = addDays(day, -snapDays) + ' 00:00:00';
  let files = 0;
  for (const e of all(`SELECT id FROM camera_events WHERE at < ? AND image_url LIKE '/api/cameras/snapshot/%'`, [cut])) {
    for (const ext of ['jpg', 'png', 'webp']) { const f = path.join(SNAP_DIR, `${e.id}.${ext}`); if (fs.existsSync(f)) { fs.unlinkSync(f); files++; } }
  }
  const cleared = run(`UPDATE camera_events SET image_url = NULL WHERE at < ? AND image_url IS NOT NULL`, [cut]).changes;
  // the plate-covered copies shown on the customers' tablet follow the same rule
  const pub = path.join(DATA_DIR, 'snapshots-public');
  if (fs.existsSync(pub)) for (const f of fs.readdirSync(pub)) if (Date.now() - fs.statSync(path.join(pub, f)).mtimeMs > snapDays * 864e5) fs.unlinkSync(path.join(pub, f));
  run('UPDATE camera_events SET public_image = 0 WHERE at < ? AND public_image = 1', [cut]);
  run('DELETE FROM camera_log WHERE at < ?', [addDays(day, -90) + ' 00:00:00']);
  // orphan files (event already gone)
  for (const f of fs.readdirSync(SNAP_DIR)) { const st = fs.statSync(path.join(SNAP_DIR, f)); if (Date.now() - st.mtimeMs > (snapDays + 1) * 864e5) { fs.unlinkSync(path.join(SNAP_DIR, f)); files++; } }
  const old = addDays(day, -eventDays) + ' 00:00:00';
  run(`UPDATE station_stays SET in_event_id = NULL, out_event_id = NULL WHERE entered_at < ?`, [old]);
  run(`UPDATE visits SET camera_event_id = NULL WHERE camera_event_id IN (SELECT id FROM camera_events WHERE at < ?)`, [old]);
  const events = run(`DELETE FROM camera_events WHERE at < ?`, [old]).changes;
  return { files, cleared, events };
}
addJob('camera_retention', 'daily@03:00', (now) => purgeCameraData(today(now)));

const SNAP_DIR = path.join(DATA_DIR, 'snapshots');
fs.mkdirSync(SNAP_DIR, { recursive: true });
const PLATE_RE = /^\d{1,2}-\d{4,5}$/;

function saveSnapshot(id, dataUrl) {
  const m = String(dataUrl || '').match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return null;
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 2.5 * 1024 * 1024) return null;
  fs.writeFileSync(path.join(SNAP_DIR, `${id}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`), buf);
  return `/api/cameras/snapshot/${id}`;
}

/**
 * A machine read that is NOT a registered car but is one digit away from exactly one registered car is far more likely
 * a misread (dirt, a hidden digit) than a new customer. Returns that registered plate, or null.
 */
export function nearKnownPlate(p, branch) {
  if (!p || one('SELECT 1 FROM vehicles WHERE plate = ? AND branch_id = ?', [p, branch])) return null;
  const [code, number] = p.split('-');
  const cands = all('SELECT DISTINCT plate FROM vehicles WHERE branch_id = ? AND (plate LIKE ? OR plate LIKE ?) LIMIT 400', [branch, code + '-%', '%-' + number])
    .map((v) => v.plate).filter((x) => plateDistance(x, p) === 1);
  return cands.length === 1 ? cands[0] : null;
}

export function ingestEvent(device, { plate, direction, at, confidence, image, image_url, engine, truth_plate, vehicle }) {
  let p = plate ? normalizePlate(plate) : null, raw = null;
  if (p && !PLATE_RE.test(p)) {
    // printed without its dash: use it when it can only mean one plate, or when exactly one reading is a registered car
    const cands = plateCandidates(plate, normalizePlate), known = cands.filter((c) => one('SELECT 1 FROM vehicles WHERE plate = ? AND branch_id = ?', [c, device.branch_id]));
    raw = String(plate).slice(0, 24);
    p = known.length === 1 ? known[0] : cands.length === 1 ? cands[0] : null; // unreadable / ambiguous → reception decides
  }
  if (p && engine !== 'manual') {
    const near = nearKnownPlate(p, device.branch_id);
    if (near) { confidence = Math.min(confidence == null ? 1 : num(confidence), 0.45); vehicle = { ...(vehicle || {}), near_plate: near }; } // → no automatic job card; reception confirms
  }
  const zone = device.zone && device.zone !== 'gate' ? device.zone : 'gate';
  const dir = direction === 'out' ? 'out' : direction === 'in' ? 'in' : direction === 'both' ? 'both' : device?.direction || 'in';
  const when = at ? String(at).replace('T', ' ').slice(0, 19) : nowLocal();
  const branch = device.branch_id;
  const id = insert('camera_events', {
    branch_id: branch, device_id: device.id, at: when, plate: p, direction: dir, zone, confidence: confidence != null ? round3(num(confidence)) : null,
    image_url: str(image_url, 500), review_status: 'auto', engine: str(engine, 40), truth_plate: truth_plate ? normalizePlate(truth_plate) : null,
    vehicle: vehicle ? JSON.stringify(vehicle).slice(0, 900) : null, raw_plate: raw,
  });
  if (image) { const url = saveSnapshot(id, image); if (url) run('UPDATE camera_events SET image_url = ? WHERE id = ?', [url, id]); }
  // make / model in the background (records first, AI vision only for unknown cars) — never delays the gate
  if (zone === 'gate' && direction !== 'out' && (image || p)) setImmediate(() => identifyCameraEvent({ id, plate: p, branch: device.branch_id, image, zone, direction: dir }));
  run('UPDATE camera_devices SET last_seen_at = ? WHERE id = ?', [nowLocal(), device.id]);
  if (zone !== 'gate') return { id, plate: p, zone, stay: stationRead(device, { plate: p, direction: dir, when, eventId: id }) }; // timing only
  const cfg = getSetting('cameras');
  const minConf = Number(cfg.min_confidence ?? 0.6);
  let visit = null;
  if (p && dir === 'in' && cfg.auto_open_visit && (confidence == null || num(confidence) >= minConf)) {
    // the same car again (more frames, or it moved inside the yard): the same visit, never a second one
    const same = visitForGateRead(p, branch, when, Number(cfg.dedupe_minutes) || 30);
    if (same) {
      const wo = one('SELECT id, invoice_id FROM work_orders WHERE visit_id = ?', [same.id]);
      visit = { visit_id: same.id, invoice_id: wo?.invoice_id ?? null, work_order_id: wo?.id ?? null, existing: true, customer_id: same.customer_id };
      if (!same.camera_event_id) run('UPDATE visits SET camera_event_id = ? WHERE id = ?', [id, same.id]);
      if (same.exited_at) run('UPDATE visits SET exited_at = NULL WHERE id = ?', [same.id]); // it only reversed over the gate
    } else {
      visit = openVisit({ plate: p, source: 'camera', camera_event_id: id, at: when }, { user: null, ip: 'camera', branch });
      const back = !!visit.customer_id;
      visit.returning = back;
      broadcast(branch, { t: 'arrival', visit: visit.visit_id, plate: p, returning: back }, { staffOnly: true });
    }
    run('UPDATE camera_events SET visit_id = ? WHERE id = ?', [visit.visit_id, id]);
  } else if (dir === 'in' && !visit) broadcast(branch, { t: 'unread', event: id }, { staffOnly: true });
  if (p && dir === 'out') {
    const v = one(`SELECT id FROM visits WHERE branch_id = ? AND plate = ? AND exited_at IS NULL AND status != 'cancelled' AND (date(entered_at) = ? OR entered_at BETWEEN ? AND ?) ORDER BY id DESC`,
      [branch, p, when.slice(0, 10), nowLocal(new Date(new Date(when.replace(' ', 'T')).getTime() - STAY_HOURS * 3600e3)), when]);
    if (v) { run('UPDATE visits SET exited_at = ? WHERE id = ?', [when, v.id]); run('UPDATE camera_events SET visit_id = COALESCE(visit_id, ?) WHERE id = ?', [v.id, id]); closeStaysForVisit(v.id, p, branch, when); }
  }
  return { id, plate: p, visit };
}

/** ANPR accuracy measured on events where the true plate is known (simulator / manual corrections) */
function accuracyStats(branch, days = 30) {
  const rows = all(`SELECT engine, COALESCE(read_plate, plate) plate, truth_plate, confidence FROM camera_events WHERE branch_id = ? AND truth_plate IS NOT NULL AND at >= date('now','localtime', ?)`, [branch, `-${days} days`]);
  const by = {};
  for (const r of rows) {
    const k = r.engine || 'unknown';
    const s = (by[k] ||= { engine: k, total: 0, correct: 0, unread: 0, wrong: 0, confSum: 0 });
    s.total++; s.confSum += r.confidence || 0;
    if (!r.plate) s.unread++; else if (r.plate === r.truth_plate) s.correct++; else s.wrong++;
  }
  return Object.values(by).map((s) => ({ ...s, accuracy: s.total ? round3((s.correct / s.total) * 100) : null, avgConfidence: s.total ? round3(s.confSum / s.total) : null }));
}

/** gate cameras: in / out. A station camera (zone = department, e.g. wash) can also be 'both' — one camera over the bay */
function zoneDir(b) {
  const zone = b.zone && b.zone !== 'gate' ? String(b.zone) : 'gate';
  if (zone !== 'gate' && !one('SELECT code FROM departments WHERE code = ?', [zone])) throw bad('قسم غير معروف');
  const direction = b.direction === 'out' ? 'out' : b.direction === 'both' && zone !== 'gate' ? 'both' : 'in';
  return { zone, direction };
}

/** which camera is calling? A wrong key is written to the connection log (once per hour per address), never the key itself */
function deviceOf(ctx, key) {
  if (!key) throw new HttpError(401, 'X-Device-Key مطلوب');
  const device = one('SELECT * FROM camera_devices WHERE key_hash = ? AND active = 1', [sha256(key)]);
  if (!device) { camLog({ level: 'error', kind: 'bad_key', message: `محاولة ربط كاميرا بمفتاح غير صالح من ${ctx.ip}` }); throw new HttpError(401, 'مفتاح جهاز غير صالح'); }
  ctx.branch = device.branch_id;
  run('UPDATE camera_devices SET last_seen_at = ? WHERE id = ?', [nowLocal(), device.id]);
  return device;
}
/** the camera speaks its own language (XML / multipart / JSON of its brand): translate, then the normal path */
async function pushFromCamera(ctx) {
  const basic = String(ctx.req.headers.authorization || '').match(/^Basic\s+(.+)$/i);
  const device = deviceOf(ctx, ctx.params.key || ctx.req.headers['x-device-key'] || (basic && Buffer.from(basic[1], 'base64').toString('utf8').split(':').slice(1).join(':')));
  let msg;
  try { msg = adapt(ctx.req.headers['content-type'], ctx.rawBody); }
  catch (e) {
    camLog({ branch: device.branch_id, device: device.id, level: 'error', kind: 'format', message: `لم نفهم رسالة الكاميرا «${device.name}»: ${String(e.message).slice(0, 160)}` });
    throw bad('صيغة غير مفهومة');
  }
  const out = [];
  for (const e of msg.events) {
    if (e.heartbeat) { if (!device.heartbeat) run('UPDATE camera_devices SET heartbeat = 1 WHERE id = ?', [device.id]); out.push({ heartbeat: true }); continue; }
    const now = nowLocal();
    let at = cameraTime(e.at);
    if (at && Math.abs(new Date(at.replace(' ', 'T')) - new Date(now.replace(' ', 'T'))) > 10 * 60000) {
      camLog({ branch: device.branch_id, device: device.id, kind: 'clock', message: `ساعة الكاميرا «${device.name}» غير مضبوطة — استخدمنا وقت النظام` });
      at = null; // a wrong clock must not put today's cars on another day
    }
    at ||= now;
    // the camera repeats a message when the answer was slow: the same car at the same second is one reading
    const dup = one('SELECT id, visit_id FROM camera_events WHERE device_id = ? AND at = ? AND (plate IS ? OR raw_plate IS ?)', [device.id, at, e.plate ? normalizePlate(e.plate) : null, e.plate]);
    if (dup) { out.push({ id: dup.id, duplicate: true }); continue; }
    const v = e.vehicle, cam = v?.make ? { mmr: { make: v.make, model: v.model, color: v.color, body: v.body, source: 'ai', by: 'camera', confidence: e.confidence ?? 0.7, at: now } } : v ? { camera: v } : undefined;
    out.push(ingestEvent(device, { plate: e.plate, direction: e.direction, at, confidence: e.confidence, image: e.image, engine: 'camera', vehicle: cam }));
  }
  return { Result: true, ok: true, format: msg.format, results: out }; // "Result" is what some cameras wait for before they stop repeating
}

export default (r) => {
  for (const p of ['/api/cameras/push', '/api/cameras/push/:key', '/api/cameras/push/:key/:a', '/api/cameras/push/:key/:a/:b']) r.post(p, pushFromCamera);
  r.get('/api/cameras/health', perm('cameras.view', 'visits.manage'), (ctx) => ({ devices: cameraHealth(ctx.branch), log: all('SELECT l.*, d.name device FROM camera_log l LEFT JOIN camera_devices d ON d.id = l.device_id WHERE l.branch_id = ? OR l.branch_id IS NULL ORDER BY l.at DESC LIMIT 60', [ctx.branch]) }));
  // ---- device ingest (called by the camera / NVR / edge box) ----
  r.post('/api/cameras/ingest', async (ctx) => {
    const device = deviceOf(ctx, ctx.req.headers['x-device-key'] || ctx.query.key);
    const events = Array.isArray(ctx.body.events) ? ctx.body.events : [ctx.body];
    const out = [];
    for (const e of events.slice(0, 200)) {
      // camera sent only a frame → read the plate server-side with vision
      if (!e.plate && e.image && llmAvailable()) {
        const m = String(e.image).match(/^data:(image\/\w+);base64,(.+)$/);
        const v = m ? await readPlateVision(m[2], m[1]) : null;
        if (v) Object.assign(e, { plate: v.plate, confidence: v.confidence, engine: v.engine, vehicle: v.vehicle });
      }
      out.push(ingestEvent(device, e));
    }
    return { results: out };
  });

  // logged-in edge (the browser camera station / simulator): local CV result + optional vision double-check
  r.post('/api/cameras/detect', perm('cameras.manage'), async (ctx) => {
    const b = ctx.body;
    const device = one('SELECT * FROM camera_devices WHERE id = ? AND branch_id = ? AND active = 1', [b.device_id, ctx.branch]);
    if (!device) throw bad('اختر كاميرا فعّالة في هذا الفرع');
    let result = { plate: b.plate, confidence: b.confidence, engine: b.engine || 'edge-ocr', vehicle: b.vehicle };
    let vision = null;
    const lowConf = !b.plate || num(b.confidence) < Number(getSetting('cameras').verify_below ?? 0.85);
    if ((b.verify === true || (b.verify !== false && lowConf)) && b.image && llmAvailable()) {
      const m = String(b.image).match(/^data:(image\/\w+);base64,(.+)$/);
      vision = m ? await readPlateVision(m[2], m[1]) : null;
      if (vision?.plate && (!b.plate || vision.confidence > num(b.confidence))) result = { ...vision, engine: 'ai-vision' };
    }
    const ev = ingestEvent(device, { ...result, direction: b.direction || device.direction, image: b.image, truth_plate: b.truth_plate });
    return { ...ev, read: result, edge: { plate: b.plate, confidence: b.confidence }, vision };
  });

  r.get('/api/cameras/snapshot/:id', perm('cameras.view'), (ctx) => {
    ownRow('camera_events', ctx.params.id, ctx);
    for (const ext of ['jpg', 'png', 'webp']) {
      const f = path.join(SNAP_DIR, `${Number(ctx.params.id)}.${ext}`);
      if (fs.existsSync(f)) return send(ctx.res, 200, fs.readFileSync(f), { 'Content-Type': `image/${ext === 'jpg' ? 'jpeg' : ext}`, 'Cache-Control': 'private, max-age=86400' });
    }
    throw notFound();
  });

  r.post('/api/cameras/purge', perm('settings.manage'), (ctx) => {
    const out = purgeCameraData();
    audit(ctx, 'delete', 'camera_snapshots', null, { summary: `حذف صور الكاميرات الأقدم من ${getSetting('privacy')?.snapshot_days ?? 30} يوم (${out.files} صورة)` });
    return out;
  });

  r.get('/api/cameras/accuracy', perm('cameras.view'), (ctx) => ({ engines: accuracyStats(ctx.branch, num(ctx.query.days, 30)), vision: llmAvailable() }));

  // make / model for a plate: from the customer records, else the latest AI suggestion from the cameras
  r.get('/api/cameras/vehicle/:plate', perm('cameras.view', 'visits.manage'), (ctx) => ({ plate: normalizePlate(ctx.params.plate), suggestion: vehicleSuggestion(normalizePlate(ctx.params.plate), ctx.branch) }));
  // identify the car in a stored camera event now (button on the events list)
  r.post('/api/cameras/events/:id/identify', perm('cameras.review', 'cameras.manage'), async (ctx) => {
    const ev = one('SELECT * FROM camera_events WHERE id = ? AND branch_id = ?', [Number(ctx.params.id), ctx.branch]);
    if (!ev) throw notFound('حدث غير موجود');
    const f = ev.image_url?.startsWith('/api/cameras/snapshot/') ? fs.readdirSync(SNAP_DIR).find((n) => n.startsWith(ev.id + '.')) : null;
    const image = f ? `data:image/${f.endsWith('png') ? 'png' : f.endsWith('webp') ? 'webp' : 'jpeg'};base64,${fs.readFileSync(path.join(SNAP_DIR, f)).toString('base64')}` : null;
    const mmr = await identifyCameraEvent({ id: ev.id, plate: ev.plate, branch: ev.branch_id, image, zone: ev.zone || 'gate', direction: ev.direction === 'out' ? 'in' : ev.direction });
    return { ok: !!mmr, mmr, reason: mmr ? undefined : image ? 'لم يتمكن الذكاء الاصطناعي من تمييز السيارة في الصورة' : 'لا توجد صورة لهذا الحدث' };
  });

  r.get('/api/cameras/devices', perm('cameras.view'), (ctx) =>
    all(`SELECT id, name, location, direction, COALESCE(zone, 'gate') zone, key_prefix, active, last_seen_at, created_at,
           (SELECT COUNT(*) FROM camera_events e WHERE e.device_id = d.id AND date(e.at) = date('now','localtime')) today
         FROM camera_devices d WHERE d.branch_id = ? ORDER BY id`, [ctx.branch]));

  r.post('/api/cameras/devices', perm('cameras.manage'), (ctx) => {
    required(ctx.body, ['name']);
    const key = 'cam_' + randomToken(24);
    const id = insert('camera_devices', {
      branch_id: ctx.branch, name: str(ctx.body.name, 80), location: str(ctx.body.location, 120), ...zoneDir(ctx.body),
      key_hash: sha256(key), key_prefix: key.slice(0, 8),
    });
    audit(ctx, 'create', 'camera_device', id, { summary: `إضافة كاميرا: ${ctx.body.name}` });
    return { id, key }; // shown once
  });
  r.put('/api/cameras/devices/:id', perm('cameras.manage'), (ctx) => {
    ownRow('camera_devices', ctx.params.id, ctx);
    update('camera_devices', Number(ctx.params.id), {
      name: ctx.body.name, location: ctx.body.location, ...(ctx.body.direction !== undefined || ctx.body.zone !== undefined ? zoneDir({ zone: ctx.body.zone ?? one('SELECT zone FROM camera_devices WHERE id = ?', [Number(ctx.params.id)])?.zone, direction: ctx.body.direction ?? one('SELECT direction FROM camera_devices WHERE id = ?', [Number(ctx.params.id)])?.direction }) : {}), active: ctx.body.active === undefined ? undefined : ctx.body.active ? 1 : 0,
    });
    audit(ctx, 'update', 'camera_device', ctx.params.id, { summary: 'تعديل كاميرا' });
    return { ok: true };
  });

  // how long each car stayed in the wash (or another station) today — live for cars still inside
  r.get('/api/cameras/stays', perm('cameras.view'), (ctx) => staysReport(ctx.branch, ctx.query.date || today(), ctx.query.dept || 'wash'));

  r.get('/api/cameras/events', perm('cameras.view'), (ctx) => {
    const date = ctx.query.date || today();
    return all(
      `SELECT e.*, d.name device_name, u.name reviewed_by_name FROM camera_events e LEFT JOIN camera_devices d ON d.id = e.device_id
       LEFT JOIN users u ON u.id = e.reviewed_by WHERE e.branch_id = ? AND date(e.at) = ? ORDER BY e.at DESC LIMIT 2000`, [ctx.branch, date]
    );
  });

  r.get('/api/cameras/reconcile', perm('cameras.view'), (ctx) => cameraReconciliation(ctx.query.date || today(), ctx.branch));

  r.get('/api/cameras/history', perm('cameras.view'), (ctx) => {
    const days = Math.min(60, num(ctx.query.days, 14));
    const out = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const rec = cameraReconciliation(today(d), ctx.branch);
      out.push({ date: today(d), cameraEntries: rec.cameraEntries, invoices: rec.invoices, gap: rec.gap, pending: rec.pending, violations: rec.violations });
    }
    return out;
  });

  // review a discrepancy — never auto-treated as violation; a wrong plate read can be corrected (feeds accuracy stats)
  r.post('/api/cameras/events/:id/review', perm('cameras.review'), (ctx) => {
    const e = ownRow('camera_events', ctx.params.id, ctx);
    const status = ctx.body.status;
    if (!['explained', 'violation', 'auto'].includes(status)) throw bad('حالة غير معروفة');
    const reason = str(ctx.body.reason, 500);
    if (status !== 'auto' && !reason) throw bad('اكتب التوضيح / سبب القرار');
    run('UPDATE camera_events SET review_status = ?, review_reason = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?', [status, reason, ctx.user.id, nowLocal(), e.id]);
    audit(ctx, 'review', 'camera_event', e.id, {
      summary: `مراجعة فرق كاميرا ${e.plate || ''} ${e.at}: ${status === 'violation' ? 'مخالفة' : status === 'explained' ? 'مبرر' : 'إعادة فتح'}`, reason,
    });
    return { ok: true };
  });
  r.post('/api/cameras/events/:id/correct', perm('cameras.review'), (ctx) => {
    const e = ownRow('camera_events', ctx.params.id, ctx);
    const p = normalizePlate(ctx.body.plate);
    if (!PLATE_RE.test(p)) throw bad('رقم لوحة غير صالح');
    // keep what the camera originally read (accuracy statistics), then use the corrected plate for matching
    run('UPDATE camera_events SET read_plate = COALESCE(read_plate, ?), truth_plate = ?, plate = ? WHERE id = ?', [e.plate, p, p, e.id]);
    // the misread opened a job card for a car that never came: cancel it (only if nothing was billed) and attach the right car
    let visitFix = null;
    if (e.visit_id && e.plate !== p) {
      const v = one('SELECT * FROM visits WHERE id = ?', [e.visit_id]);
      const billed = one(`SELECT id FROM invoices WHERE visit_id = ? AND status = 'issued'`, [e.visit_id]);
      const lines = v ? one('SELECT COUNT(*) n FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE i.visit_id = ?', [v.id]).n : 0;
      if (v && v.status === 'open' && !billed && !lines && v.source === 'camera') {
        run(`UPDATE visits SET status = 'cancelled' WHERE id = ?`, [v.id]);
        run(`DELETE FROM invoices WHERE visit_id = ? AND status = 'draft' AND id NOT IN (SELECT invoice_id FROM invoice_lines) AND id NOT IN (SELECT invoice_id FROM payments WHERE invoice_id IS NOT NULL)`, [v.id]);
        const real = one(`SELECT id FROM visits WHERE branch_id = ? AND plate = ? AND date(entered_at) = ? AND status != 'cancelled'`, [e.branch_id, p, e.at.slice(0, 10)]);
        const nv = real ? { visit_id: real.id } : openVisit({ plate: p, source: 'camera', camera_event_id: e.id, at: e.at }, { user: ctx.user, ip: ctx.ip, branch: e.branch_id });
        run('UPDATE camera_events SET visit_id = ? WHERE id = ?', [nv.visit_id, e.id]);
        visitFix = { cancelled: v.id, visit_id: nv.visit_id };
      }
    }
    audit(ctx, 'update', 'camera_event', e.id, { summary: `تصحيح قراءة لوحة ${e.plate || '(غير مقروءة)'} ← ${p}${visitFix ? ' (أُلغي أمر العمل الخاطئ)' : ''}`, before: { plate: e.plate }, after: { plate: p } });
    return { ok: true, visit: visitFix };
  });

  // quick manual test without image
  r.post('/api/cameras/simulate', perm('cameras.manage'), (ctx) => {
    const device = ctx.body.device_id ? one('SELECT * FROM camera_devices WHERE id = ? AND active = 1 AND branch_id = ?', [ctx.body.device_id, ctx.branch]) : one(`SELECT * FROM camera_devices WHERE active = 1 AND branch_id = ? AND COALESCE(zone, 'gate') = 'gate' ORDER BY id LIMIT 1`, [ctx.branch]);
    if (!device) throw bad('لا توجد كاميرا في هذا الفرع');
    const at = ctx.body.at && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(ctx.body.at) && ctx.body.at.slice(0, 10) === today() && ctx.body.at.replace('T', ' ') <= nowLocal() ? ctx.body.at : undefined; // a test may replay earlier today, never the future
    // the arrival simulator also sends a drawn photo, a confidence and what the camera "recognised"
    const sim = ctx.body.vehicle && typeof ctx.body.vehicle === 'object' ? { mmr: { make: str(ctx.body.vehicle.make, 40), model: str(ctx.body.vehicle.model, 40), color: str(ctx.body.vehicle.color, 30), body: str(ctx.body.vehicle.body, 20), source: 'ai', by: 'simulator', confidence: 0.9, at: nowLocal() } } : undefined;
    const res = ingestEvent(device, { plate: ctx.body.plate, direction: ctx.body.direction || undefined, at, confidence: ctx.body.confidence != null ? Math.min(1, Math.max(0, num(ctx.body.confidence))) : 0.97, engine: 'manual', image: ctx.body.image, vehicle: sim });
    audit(ctx, 'simulate', 'camera_event', res.id, { summary: `محاكاة قراءة كاميرا ${ctx.body.plate || '(بدون لوحة)'}` });
    return res;
  });
};
