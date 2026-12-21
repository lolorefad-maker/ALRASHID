// Live channel for staff screens + covering plates in photos before they go to the customers' tablet.
import { api, state, currentBranch } from './lib.js';
import { detectPlates } from './anpr-global.js';

const listeners = new Set();
let ws = null, wait = 1000, timer = 0, branch = null;
const branchId = () => Number(currentBranch()) || state.meta?.branch?.id || state.meta?.branches?.[0]?.id || 1;
export const liveOn = () => ws?.readyState === 1;
function connect() {
  clearTimeout(timer);
  if (!listeners.size || !state.user) return;
  branch = branchId();
  const me = ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?branch=${branch}`);
  me.onmessage = (e) => { wait = 1000; let m; try { m = JSON.parse(e.data); } catch { return; } for (const f of listeners) try { f(m); } catch (x) { console.error(x); } };
  me.onclose = () => { if (ws !== me) return; ws = null; for (const f of listeners) try { f({ t: 'closed' }); } catch {} timer = setTimeout(connect, wait); wait = Math.min(30000, wait * 2); };
}
/** listen while `el` is on the page; returns stop() */
export function onLive(fn, el) {
  const f = (m) => { if (el && !el.isConnected) return stop(); fn(m); };
  const stop = () => { listeners.delete(f); if (!listeners.size && ws) { const w = ws; ws = null; w.close(); } };
  listeners.add(f);
  if (!ws || branch !== branchId()) { const old = ws; ws = null; old?.close(); connect(); }
  return stop;
}

// ---------- plate covering ----------
const cvs = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.round(w), height: Math.round(h) });
/** photo → JPEG where every plate is under a solid plate-shaped cover, or null when no plate was found (then it is not shown) */
export async function coverPlates(img) {
  const s = Math.min(1, 1280 / Math.max(img.width, img.height)), c = cvs(img.width * s, img.height * s), x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, c.width, c.height);
  const all = await detectPlates(c);
  // a small plate in a wide photo is easier to see in halves
  const half = c.width / 2;
  for (const ox of [0, half * 0.5, half]) { const p = cvs(half, c.height); p.getContext('2d').drawImage(c, -ox, 0); for (const b of await detectPlates(p)) all.push({ ...b, x0: b.x0 + ox, x1: b.x1 + ox }); }
  const boxes = all.filter((b) => b.score >= 0.25);
  if (!boxes.some((b) => b.score >= 0.45)) return null;
  const cover = (b) => { const w = b.x1 - b.x0, h = b.y1 - b.y0; x.fillStyle = '#17140D'; x.fillRect(b.x0 - w * 0.14, b.y0 - h * 0.25, w * 1.28, h * 1.5); x.strokeStyle = '#D9B24A'; x.lineWidth = Math.max(1, h * 0.08); x.strokeRect(b.x0 - w * 0.14, b.y0 - h * 0.25, w * 1.28, h * 1.5); };
  // the halves see parts of the same plate: one cover per plate
  const merged = [];
  for (const b of boxes) { let n = { ...b }; for (let i = merged.length - 1; i >= 0; i--) { const m = merged[i]; if (n.x0 < m.x1 && m.x0 < n.x1 && n.y0 < m.y1 && m.y0 < n.y1) { n = { x0: Math.min(n.x0, m.x0), y0: Math.min(n.y0, m.y0), x1: Math.max(n.x1, m.x1), y1: Math.max(n.y1, m.y1) }; merged.splice(i, 1); i = merged.length; } } merged.push(n); }
  merged.forEach(cover);
  const again = (await detectPlates(c)).filter((b) => b.score >= 0.5); // something still looks like a plate → cover it too
  again.forEach(cover);
  const o = Math.min(1, 720 / c.width), out = cvs(c.width * o, c.height * o); out.getContext('2d').drawImage(c, 0, 0, out.width, out.height);
  return out.toDataURL('image/jpeg', 0.8);
}
/** a drawn car with a random plate, exactly what a camera would send (photo, plate, confidence, vehicle) — trial data only */
export async function simulatedCar() {
  const pick = (a) => a[Math.floor(Math.random() * a.length)], n = (a, b) => a + Math.floor(Math.random() * (b - a));
  const [make, model, body] = pick([['Toyota', 'Corolla', 'sedan'], ['Hyundai', 'Tucson', 'suv'], ['Kia', 'Picanto', 'small'], ['Mercedes', 'C200', 'sedan'], ['Toyota', 'Hilux', 'truck'], ['Nissan', 'X-Trail', 'suv'], ['Honda', 'Civic', 'sedan']]);
  const [color, hex] = pick([['أبيض', '#e9e9e6'], ['أسود', '#26272b'], ['فضي', '#b4b8bf'], ['أزرق', '#2b4f8f'], ['أحمر', '#9b2720']]), plate = `${n(10, 50)}-${n(10000, 99999)}`;
  const c = cvs(960, 600), x = c.getContext('2d'), tall = body === 'suv' || body === 'truck' ? 60 : 0;
  const g = x.createLinearGradient(0, 0, 0, 600); g.addColorStop(0, '#9fb4c4'); g.addColorStop(0.42, '#d6dcdf'); g.addColorStop(0.43, '#6f7479'); g.addColorStop(1, '#4c5055'); x.fillStyle = g; x.fillRect(0, 0, 960, 600);
  x.fillStyle = 'rgba(0,0,0,.4)'; x.beginPath(); x.ellipse(480, 548, 330, 24, 0, 0, 7); x.fill();
  x.fillStyle = '#0c0c0d'; x.fillRect(205, 470, 95, 85); x.fillRect(660, 470, 95, 85);
  x.fillStyle = hex; x.beginPath(); x.moveTo(290, 260 - tall / 2); x.lineTo(345, 120 - tall); x.quadraticCurveTo(480, 96 - tall, 615, 120 - tall); x.lineTo(670, 260 - tall / 2); x.fill(); x.beginPath(); x.roundRect(185, 245 - tall / 2, 590, 275 + tall / 2, 46); x.fill();
  x.fillStyle = '#1b2530'; x.beginPath(); x.moveTo(315, 252 - tall / 2); x.lineTo(362, 140 - tall); x.quadraticCurveTo(480, 122 - tall, 598, 140 - tall); x.lineTo(645, 252 - tall / 2); x.fill();
  x.fillStyle = '#121315'; x.beginPath(); x.roundRect(330, 330, 300, 62, 12); x.fill(); x.fillStyle = '#fff6d8'; for (const lx of [205, 655]) { x.beginPath(); x.roundRect(lx, 322, 100, 46, 18); x.fill(); }
  x.fillStyle = '#fdfdfb'; x.fillRect(365, 428, 230, 54); x.strokeStyle = '#111'; x.lineWidth = 3; x.strokeRect(365, 428, 230, 54); x.fillStyle = '#111'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = 'bold 40px Arial'; x.fillText(plate, 494, 457); x.font = 'bold 12px Arial'; x.fillText('JOR', 383, 445); x.fillText('الأردن', 383, 466);
  return { plate, direction: 'in', confidence: n(88, 99) / 100, vehicle: { make, model, color, body }, image: c.toDataURL('image/jpeg', 0.85) };
}
const tried = new Set(); let masking = false;
/** the reception computer prepares the tablet photos in the background, one at a time */
export async function maskPending(cars) {
  if (masking) return; masking = true;
  try {
    for (const c of cars) {
      if (!c.needs_mask || tried.has(c.event_id)) continue;
      tried.add(c.event_id);
      try {
        const r = await api(c.image_url.replace(/^\/api/, ''), { raw: true }); if (!r.ok) continue;
        const image = await coverPlates(await createImageBitmap(await r.blob()));
        if (image) await api(`/frontdesk/events/${c.event_id}/photo`, { method: 'POST', body: { image } });
      } catch (e) { console.warn('[tablet photo]', e.message); }
    }
  } finally { masking = false; }
}
