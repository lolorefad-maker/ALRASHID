// Is every camera still talking to us? Two kinds of cameras:
//  • one that sends a keep-alive: silent for offline_minutes (10) = disconnected
//  • one that only speaks when a car passes: silent for silent_minutes (180) INSIDE working hours = check it (it may just be quiet)
import { all, run, nowLocal, getSetting } from '../core/db.js';
import { minutesBetween } from './util.js';
import { camLog } from './workorders.js';
import { broadcast } from '../core/live.js';
import { addJob } from './scheduler.js';

const toMin = (t) => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + (m || 0); };
export function cameraHealth(branch, now = nowLocal()) {
  const c = getSetting('cameras') || {}, h = getSetting('hours') || {}, m = toMin(now.slice(11, 16)), open = toMin(h.open || '08:00'), close = toMin(h.close || '22:00');
  const working = close > open ? m >= open && m < close : m >= open || m < close, sinceOpen = (m - open + 1440) % 1440;
  return all('SELECT id, name, zone, direction, last_seen_at, heartbeat, link_state FROM camera_devices WHERE branch_id = ? AND active = 1 ORDER BY id', [branch]).map((d) => {
    const quiet = d.last_seen_at ? Math.round(minutesBetween(d.last_seen_at, now)) : null;
    let state = 'ok';
    if (quiet == null) state = 'never';
    else if (d.heartbeat && quiet >= Number(c.offline_minutes || 10)) state = 'offline';
    else if (!d.heartbeat && working && Math.min(quiet, sinceOpen) >= Number(c.silent_minutes || 180)) state = 'silent';
    return { id: d.id, name: d.name, zone: d.zone || 'gate', direction: d.direction, state, quiet_minutes: quiet, last_seen_at: d.last_seen_at };
  });
}
export function checkCameras(now = new Date()) {
  const t = nowLocal(now), out = [];
  for (const b of all('SELECT id FROM branches WHERE active = 1')) for (const d of cameraHealth(b.id, t)) {
    const prev = all('SELECT link_state FROM camera_devices WHERE id = ?', [d.id])[0].link_state;
    if (d.state === prev || (d.state === 'never' && !prev)) continue;
    run('UPDATE camera_devices SET link_state = ? WHERE id = ?', [d.state, d.id]);
    if (d.state === 'offline' || d.state === 'silent') {
      const message = d.state === 'offline' ? `انقطع الاتصال بالكاميرا «${d.name}» — آخر إشارة ${d.last_seen_at}` : `الكاميرا «${d.name}» لم ترسل أي سيارة منذ ${d.quiet_minutes} دقيقة خلال الدوام — تأكد منها`;
      camLog({ branch: b.id, device: d.id, level: d.state === 'offline' ? 'error' : 'warn', kind: d.state, message });
      broadcast(b.id, { t: 'camera', state: d.state, name: d.name }, { staffOnly: true });
      out.push(d);
    } else if (prev === 'offline' || prev === 'silent') {
      camLog({ branch: b.id, device: d.id, level: 'info', kind: 'back', message: `رجعت الكاميرا «${d.name}» للعمل` });
      broadcast(b.id, { t: 'camera', state: 'ok', name: d.name }, { staffOnly: true });
    }
  }
  return out;
}
addJob('camera_health', 'minute', checkCameras);
