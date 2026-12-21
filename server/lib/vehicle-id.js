// Vehicle make / model recognition for the entrance cameras.
//  1) a car that was here before → its make/model come from the customer records (confirmed by staff: exact)
//  2) a new car (or one saved without a make) → the Al-Rashed AI vision model looks at the camera frame and
//     *suggests* make, model, colour and body type; reception confirms it with the check-in (never written silently)
// Results live on the camera event (camera_events.vehicle.mmr) so reception and the job card can show them.
import { one, all, run, nowLocal, getSetting } from '../core/db.js';
import { identifyVehicleVision, llmAvailable } from './llm.js';
import { changed } from '../core/live.js';

const parse = (s) => { try { return JSON.parse(s || 'null') || {}; } catch { return {}; } };
const save = (id, vehicle) => run('UPDATE camera_events SET vehicle = ? WHERE id = ?', [JSON.stringify(vehicle), id]);
const inflight = new Map(); // plate|branch → promise (two frames of the same car share one AI call)

/** the car as the customer records know it (null when unknown or saved without a make) */
export function knownVehicle(plate, branch) {
  if (!plate) return null;
  const v = one('SELECT id, make, model, year, color, size_class FROM vehicles WHERE plate = ? AND branch_id = ?', [plate, branch]);
  return v?.make ? { make: v.make, model: v.model || null, year: v.year || null, color: v.color || null, body: v.size_class || null, source: 'records', confidence: 1, vehicle_id: v.id } : null;
}

/** the most recent AI suggestion for a plate (last 3 days), or null */
export function aiSuggestion(plate, branch) {
  if (!plate) return null;
  for (const e of all(`SELECT id, vehicle, image_url FROM camera_events WHERE branch_id = ? AND plate = ? AND vehicle LIKE '%"mmr"%' AND at >= datetime('now','localtime','-3 days') ORDER BY id DESC LIMIT 5`, [branch, plate])) {
    const m = parse(e.vehicle).mmr;
    if (m?.make && m.source === 'ai') return { ...m, event_id: e.id, image_url: e.image_url || null };
  }
  return null;
}

/** what reception / the job card should show for a plate: records first, then the AI suggestion */
export function vehicleSuggestion(plate, branch) {
  return knownVehicle(plate, branch) || aiSuggestion(plate, branch);
}

/**
 * Called (without awaiting) right after a gate camera event is stored. Never throws.
 * image: data URL of the frame. Returns the mmr object stored, or null.
 */
export async function identifyCameraEvent({ id, plate, branch, image, zone = 'gate', direction = 'in' }) {
  try {
    if (zone !== 'gate' || direction === 'out') return null;
    if (getSetting('cameras')?.identify_vehicles === false) return null;
    const ev = one('SELECT vehicle FROM camera_events WHERE id = ?', [id]);
    if (!ev) return null;
    const veh = parse(ev.vehicle);
    // 1) known car: exact, free
    const known = knownVehicle(plate, branch);
    if (known) { save(id, { ...veh, mmr: { ...known, at: nowLocal() } }); return known; }
    if (veh.mmr?.make) return veh.mmr; // the camera itself recognised the car
    // 2) already identified recently (same car seen again): reuse, no second AI call
    const recent = aiSuggestion(plate, branch);
    if (recent && recent.confidence >= 0.5) { const { event_id, image_url, ...m } = recent; save(id, { ...veh, mmr: m }); return m; }
    // 3) ask the vision model
    const mm = String(image || '').match(/^data:(image\/\w+);base64,(.+)$/);
    if (!mm || !llmAvailable()) return null;
    const key = (plate || 'event:' + id) + '|' + branch;
    if (!inflight.has(key)) inflight.set(key, identifyVehicleVision(mm[2], mm[1]).finally(() => setTimeout(() => inflight.delete(key), 60000)));
    const r = await inflight.get(key);
    if (!r?.make) return null;
    const { model_used, ...rest } = r;
    const mmr = { ...rest, source: 'ai', at: nowLocal() };
    if (one('SELECT id FROM camera_events WHERE id = ?', [id])) save(id, { ...parse(one('SELECT vehicle FROM camera_events WHERE id = ?', [id]).vehicle), mmr });
    changed(branch); // the screens show the make as soon as it is known
    return mmr;
  } catch (e) {
    console.warn('[vehicle-id]', e.message);
    return null;
  }
}
