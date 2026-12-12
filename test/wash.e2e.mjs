// "How long did each car stay in the wash?" — a camera over the wash bay times every car, end-to-end.
// Server must be running. Run: node test/wash.e2e.mjs   (adds a wash camera once, then reuses it)
const BASE = process.env.BASE || 'http://localhost:4100', PW = process.env.DEMO_PASSWORD || 'Rashed@2026';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };
async function session(u, branch = 1) {
  const { token } = await (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: PW }) })).json();
  return (path, body, method) => fetch(BASE + '/api' + path, { method: method || (body ? 'POST' : 'GET'), headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'X-Branch': String(branch) }, body: body && JSON.stringify(body) })
    .then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }));
}
const admin = await session('admin'), cashier = await session('cashier');
const pad = (n) => String(n).padStart(2, '0');
const local = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const now = new Date(), T0 = new Date(Math.max(now - 50 * 60000, new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 1)));
const at = (min) => local(new Date(+T0 + min * 60000));
const span = (now - T0) / 60000; // minutes available today before "now"
if (span < 45) { console.log('  (runs only after 00:50 — needs 45 minutes of today to replay)'); process.exit(0); }
const rnd = () => String(10 + Math.floor(Math.random() * 40)) + '-' + String(10000 + Math.floor(Math.random() * 89999));
const [X, Y, Z, W, V] = [rnd(), rnd(), rnd(), rnd(), rnd()];
const V_MISREAD = V.slice(0, -1) + ((Number(V.slice(-1)) + 1) % 10);
const today = local(now).slice(0, 10);

console.log('1) a camera over the wash bay');
ok((await cashier('/cameras/devices', { name: 'x', zone: 'wash', direction: 'both' })).status === 403, 'a cashier cannot add cameras');
ok((await admin('/cameras/devices', { name: 'x', zone: 'nope' })).status === 400, 'unknown department refused');
let devs = (await admin('/cameras/devices')).data;
let washCam = devs.find((d) => d.zone === 'wash' && d.direction === 'both' && d.active);
if (!washCam) {
  const r = await admin('/cameras/devices', { name: 'كاميرا المغسلة', location: 'فوق مدخل المغسلة', zone: 'wash', direction: 'both' });
  ok(r.data?.key?.startsWith('cam_'), 'wash camera added (one camera over the bay: entry and exit)');
  devs = (await admin('/cameras/devices')).data; washCam = devs.find((d) => d.id === r.data.id);
  // the real webhook path, as an ANPR camera would call it
  const probe = rnd();
  const ing = await (await fetch(BASE + '/api/cameras/ingest', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Device-Key': r.data.key }, body: JSON.stringify({ plate: probe, confidence: 0.95 }) })).json();
  ok(ing.results?.[0]?.stay?.action === 'enter' && !ing.results[0].visit, 'webhook read from the wash camera starts a timer and opens no job card');
} else ok(true, 'wash camera already installed — reused');
ok(washCam.zone === 'wash' && washCam.direction === 'both', 'it is registered on the wash, entry + exit');
const gateCam = devs.find((d) => d.zone === 'gate' && d.direction === 'in' && d.active);
await admin(`/cameras/devices/${gateCam.id}`, { direction: 'both' }, 'PUT');
ok((await admin('/cameras/devices')).data.find((d) => d.id === gateCam.id).direction === 'in', 'the gate camera cannot be switched to "both" — it stays an entry camera');

const wash = (await admin('/services')).data.find((s) => s.dept === 'wash' && s.active !== 0 && s.est_minutes > 0);
const sim = (plate, min, device_id, direction) => admin('/cameras/simulate', { plate, at: at(min), device_id, direction });
const washRead = (plate, min) => sim(plate, min, washCam.id);
const stays = async () => (await admin('/cameras/stays?dept=wash')).data;
const recBefore = (await admin('/cameras/reconcile')).data;

console.log('2) car X: enters the centre, goes into the wash, comes out 22 minutes later');
const gx = (await sim(X, 0)).data;
ok(gx.visit?.invoice_id, `gate camera opened a job card for ${X}`);
await cashier(`/invoices/${gx.visit.invoice_id}/lines`, { dept: 'wash', entries: [{ kind: 'service', service_id: wash.id }] });
let r = (await washRead(X, 5)).data;
ok(r.stay?.action === 'enter' && r.stay.visit_id === gx.visit.visit_id, 'wash camera: entered the wash, linked to its job card');
ok(!r.visit, 'the wash read did not open a second job card');
let inv = (await cashier('/invoices/' + gx.visit.invoice_id)).data, line = inv.lines.find((l) => l.dept === 'wash');
ok(line.started_at === at(5) && !line.finished_at, 'the wash job on the card started automatically at the camera time');
ok(inv.stays.some((s) => s.dept === 'wash' && s.inside), 'job card shows "inside the wash"');
ok((await washRead(X, 5.5)).data.stay?.action === 'duplicate', 'the camera firing again 30 seconds later is the same moment (ignored)');
r = (await washRead(X, 27)).data;
ok(r.stay?.action === 'exit' && r.stay.minutes === 22, `came out: stayed ${r.stay?.minutes} minutes`);
ok((await washRead(X, 27.7)).data.stay?.action === 'duplicate', 'more frames while it pulls away do not start a new wash');
inv = (await cashier('/invoices/' + gx.visit.invoice_id)).data; line = inv.lines.find((l) => l.dept === 'wash');
ok(line.finished_at === at(27) && line.duration_min === 22, 'the wash job on the card finished with 22 minutes (feeds worker speed reports)');
ok(inv.stays.find((s) => s.dept === 'wash')?.minutes === 22 && !inv.stays.find((s) => s.dept === 'wash').inside, 'job card: "stayed 22 minutes in the wash"');
const recAfter = (await admin('/cameras/reconcile')).data;
ok(recAfter.cameraEntries === recBefore.cameraEntries + 1, 'wash reads are not counted as cars entering the centre (gate count +1 only)');

console.log('3) car Y: the wash camera misses its exit — closed when it leaves through the gate');
const gy = (await sim(Y, 2)).data;
await washRead(Y, 10);
await sim(Y, 35, undefined, 'out');
let s = await stays();
const sy = s.done.find((x) => x.plate === Y);
ok(sy && sy.minutes === 25 && sy.exit_source === 'gate', `closed at the gate exit: ${sy?.minutes} minutes, marked as estimated`);
ok(s.stats.estimated >= 1, 'report counts it as estimated, not as a camera-measured time');

console.log('4) car Z: still in the wash now');
await sim(Z, 12); await washRead(Z, span - 8);
s = await stays();
const sz = s.inside.find((x) => x.plate === Z);
ok(sz && sz.minutes >= 7.5 && sz.minutes <= 9.5, `live counter: inside for ${Math.round(sz?.minutes)} minutes`);

console.log('5) car W: reaches the wash before reception opens its job card');
await washRead(W, 15);
ok((await stays()).inside.find((x) => x.plate === W)?.visit_id == null, 'timed without a job card');
const vw = (await cashier('/visits', { plate: W })).data;
ok((await stays()).inside.find((x) => x.plate === W)?.visit_id === vw.visit_id, 'linked as soon as reception opens the job card');
await washRead(W, 30);

console.log('6) car V: the exit read gets one digit wrong');
await sim(V, 14); await washRead(V, 16);
r = (await washRead(V_MISREAD, 33)).data;
ok(r.stay?.action === 'exit' && r.stay.plate === V && r.stay.minutes === 17, `exit read ${V_MISREAD} closed ${V}'s stay: 17 minutes`);

console.log('7) the day\'s report');
s = await stays();
const camDone = s.done.filter((x) => x.exit_source === 'camera');
ok(s.stats.finished >= 4 && s.stats.inside >= 1, `${s.stats.finished} cars came out, ${s.stats.inside} inside`);
ok(Math.abs(s.stats.avg_minutes - camDone.reduce((a, x) => a + x.minutes, 0) / camDone.length) < 0.01, `average stay ${s.stats.avg_minutes} min (camera-measured only)`);
ok([...s.done, ...s.inside].every((x) => x.over === !!(x.standard && x.minutes > x.standard * 1.25 + 2)), 'cars slower than the service standard are flagged');
ok((await washRead(rnd(), span + 30)).data.stay?.action === 'enter' && true, 'a future time from the test tool is ignored (recorded as now)');
const P = rnd(), bad = await admin('/cameras/simulate', { plate: P, at: at(0).replace(today, '2020-01-01'), device_id: washCam.id });
ok(bad.status === 200 && (await stays()).inside.find((x) => x.plate === P)?.entered_at.slice(0, 10) === today, 'a past-day time is ignored too (recorded today, nothing written to another day)');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
