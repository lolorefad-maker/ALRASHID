// End-to-end "real day at the gate": cars pass the entrance camera, job cards open, the cashier invoices,
// one car leaves without an invoice, the camera misreads a plate, a manager reviews — then the control agent (زيد)
// and the general manager (عيسى) must report exactly what happened. Server must be running. Run: node test/camera.e2e.mjs
const BASE = process.env.BASE || 'http://localhost:4100', PW = process.env.DEMO_PASSWORD || 'Rashed@2026';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };
async function session(u, branch = 1) {
  const { token } = await (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: PW }) })).json();
  return (path, body, method) => fetch(BASE + '/api' + path, { method: method || (body ? 'POST' : 'GET'), headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'X-Branch': String(branch) }, body: body ? JSON.stringify(body) : undefined })
    .then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }));
}
const admin = await session('admin'), cashier = await session('cashier'), manager = await session('manager'), khalda = await session('khalda_mgr', 2);
// codes 70–79: no registered car there, so a random plate is never one digit from a real one (that read would be held back as a likely misread)
const rnd = () => String(70 + Math.floor(Math.random() * 10)) + '-' + String(10000 + Math.floor(Math.random() * 89999));
const [A, B, C] = [rnd(), rnd(), rnd()];
const C_MISREAD = C.slice(0, -1) + ((Number(C.slice(-1)) + 1) % 10); // camera gets the last digit wrong
const cam = (await admin('/cameras/devices')).data.find((d) => d.direction === 'in' && d.active);
const exitCam = (await admin('/cameras/devices')).data.find((d) => d.direction === 'out' && d.active);
const detect = (plate, confidence, truth, direction = 'in') => admin('/cameras/detect', { device_id: direction === 'in' ? cam.id : exitCam?.id, plate, confidence, truth_plate: truth || plate, engine: 'edge-ocr', verify: false, direction });
const rec = async () => (await admin('/cameras/reconcile')).data;
const zaid = async () => (await admin('/ai/office')).data.reports;
const before = await rec();
const wash = (await admin('/services')).data.find((s) => s.dept === 'wash' && s.active !== 0);
async function bill(invoiceId) {
  await cashier(`/invoices/${invoiceId}/lines`, { dept: 'wash', entries: [{ kind: 'service', service_id: wash.id }] });
  return cashier(`/invoices/${invoiceId}/issue`, { payment_method: 'cash' });
}

console.log('1) car A: camera → automatic job card → invoice');
const a = (await detect(A, 0.96)).data;
ok(a.plate === A && a.visit?.invoice_id, `camera read ${A} and opened a job card automatically`);
ok((await detect(A, 0.94)).data.visit?.invoice_id === a.visit.invoice_id, 'second read of the same car a minute later reuses the job card');
ok((await bill(a.visit.invoice_id)).data.status === 'issued', 'cashier issued the invoice');
let r = await rec();
ok(r.cameraEntries === before.cameraEntries + 1, 'counted once (duplicate read removed)');
ok(!r.unmatched.some((u) => u.plate === A), 'car A matched to its invoice');

console.log('2) car B: enters and leaves without an invoice');
const b = (await detect(B, 0.93)).data;
if (exitCam) await detect(B, 0.93, B, 'out');
r = await rec();
const ub = r.unmatched.find((u) => u.plate === B);
ok(ub && ub.review_status === 'auto', 'car B listed as "entered without invoice", pending review');
ok(r.pending === before.pending + 1, 'pending reviews +1');
let rep = await zaid();
ok(rep.zaid.findings.some((x) => x.text.includes('لا تُعتبر مخالفة قبل مراجعة السبب')), 'زيد reports the gap but does not call it a violation');
ok(rep.issa.decisions.some((d) => d.agent === 'zaid'), 'عيسى adds "review camera differences" to his decisions');

console.log('3) car C: camera misreads one digit; reception opens the real plate and invoices it');
const c = (await detect(C_MISREAD, 0.9, C)).data;
ok(c.visit?.invoice_id, `misread ${C_MISREAD} opened a job card for a car that does not exist`);
const real = (await cashier('/visits', { plate: C })).data;
ok((await bill(real.invoice_id)).data.status === 'issued', `real car ${C} invoiced by reception`);
r = await rec();
const uc = r.unmatched.find((u) => u.plate === C_MISREAD);
ok(uc?.likely?.plate === C, `system flags ${C_MISREAD} as a likely misread of ${C} (has invoice ${uc?.likely?.invoice})`);
rep = await zaid();
ok(rep.zaid.findings.some((x) => x.text.includes('خطأ قراءة كاميرا')), 'زيد explains the likely camera misread');
const fix = (await manager(`/cameras/events/${uc.id}/correct`, { plate: C })).data;
ok(fix.ok && fix.visit?.cancelled === c.visit.visit_id, 'correcting the plate cancels the wrong job card');
r = await rec();
ok(!r.unmatched.some((u) => u.plate === C_MISREAD || u.plate === C), 'after correction car C is matched to its invoice');
const accRows = (await admin('/cameras/accuracy')).data.engines;
ok(accRows.some((e) => e.engine === 'edge-ocr' && e.wrong >= 1), 'the correction is counted in the camera accuracy statistics');

console.log('4) review rules');
ok((await cashier(`/cameras/events/${ub.id}/review`, { status: 'violation', reason: 'x' })).status === 403, 'cashier cannot judge camera differences');
ok((await manager(`/cameras/events/${ub.id}/review`, { status: 'violation' })).status === 400, 'a decision without a written reason is refused');
ok((await khalda(`/cameras/events/${ub.id}/review`, { status: 'explained', reason: 'x' })).status >= 400, 'another branch cannot touch this event');
ok((await manager(`/cameras/events/${ub.id}/review`, { status: 'explained', reason: 'سيارة موظف — دخل للاستفسار فقط' })).data.ok, 'manager explains car B with a reason');
r = await rec();
ok(r.pending === before.pending, 'pending back to where it started');
const audit = (await admin('/audit?entity=camera_event')).data;
const auditRows = Array.isArray(audit) ? audit : audit?.rows || [];
ok(auditRows.some((x) => String(x.summary || '').includes('مبرر')) && auditRows.some((x) => String(x.summary || '').includes('تصحيح قراءة لوحة')), 'review and correction are in the audit log with the manager\'s name');

console.log('5) low-confidence read');
const low = (await detect(rnd(), 0.4)).data;
ok(!low.visit, 'a 40%-confidence read is counted but does NOT open a job card automatically');

// a read that is one digit away from exactly one REGISTERED car (and is not registered itself) is treated as a likely misread
const REG = '5' + String(Math.floor(Math.random() * 10)) + '-' + String(10000 + Math.floor(Math.random() * 89999)); // codes 50–59: unused by the demo data
const regVisit = (await cashier('/visits', { plate: REG })).data; // reception registers the car
const OFF = REG.slice(0, -1) + ((Number(REG.slice(-1)) + 5) % 10);
const nr = (await detect(OFF, 0.97, REG)).data;
ok(regVisit?.visit_id && !nr.visit, `${OFF} is one digit from registered ${REG} → no automatic job card even at 97% (reception confirms)`);
const fresh = rnd().replace(/^\d+/, '5' + String(Math.floor(Math.random() * 10)));
ok((await detect(fresh, 0.97)).data.visit, `a brand-new car ${fresh} still opens its job card automatically`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
