// Seed: `npm run seed` → catalog only (services, items, departments) on an empty system.
//       `npm run seed:demo` → WIPES the database and builds 60 days of realistic demo operations.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEMO = process.argv.includes('--demo');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
if (DEMO) {
  // systems the builder agent started belong to the database being wiped: stop them first (their folders stay on disk)
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const old = new DatabaseSync(path.join(DATA_DIR, 'alrashed.db'), { readOnly: true });
    for (const r of old.prepare("SELECT pid, name FROM built_systems WHERE pid IS NOT NULL").all()) { try { process.kill(r.pid); console.log('  stopped built system', r.name); } catch {} }
    old.close();
  } catch {}
  for (const f of ['alrashed.db', 'alrashed.db-wal', 'alrashed.db-shm', 'INITIAL_ADMIN_PASSWORD.txt']) {
    try { fs.unlinkSync(path.join(DATA_DIR, f)); } catch {}
  }
  // the content studio's media belongs to the old database
  try { fs.rmSync(path.join(DATA_DIR, 'content'), { recursive: true, force: true }); } catch {}
}
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || (DEMO ? 'Rashed@2026' : undefined);
if (!process.env.ADMIN_PASSWORD) delete process.env.ADMIN_PASSWORD;

const { all, one, insert, run, tx, val, nowLocal, today, addDays, round3, setSetting, getSetting } = await import('./core/db.js');
const { bootstrap } = await import('./bootstrap.js');
const { hashPassword } = await import('./core/auth.js');
const { recalc } = await import('./modules/invoices.js');
const { moveStock } = await import('./modules/inventory.js');
const { expectedCash } = await import('./lib/analytics.js');
bootstrap();
const { postPending } = await import('./lib/ledger.js');
let CUR_B = 1;
const BT = new Set(['employees', 'customers', 'vehicles', 'services', 'items', 'purchases', 'visits', 'invoices', 'payments', 'expenses', 'cash_closings', 'camera_devices', 'camera_events', 'ai_decisions', 'audit_log']);
const ins = (t, o) => insert(t, BT.has(t) && o.branch_id == null ? { branch_id: CUR_B, ...o } : o);

// deterministic random
let seed = 20261209;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const chance = (p) => rnd() < p;
const between = (a, b) => a + rnd() * (b - a);
const int = (a, b) => Math.floor(between(a, b + 1));

// ---------------- catalog ----------------
function seedCatalog() {
  if (val('SELECT COUNT(*) FROM services WHERE branch_id = 1')) return;
  const S = (dept, name, price, est, size = null, labor = 0) => ins('services', { dept, name, price, est_minutes: est, size_class: size, labor_cost: labor });
  const sizes = { small: 1, sedan: 1.15, suv: 1.5, van: 1.8, truck: 1.7 };
  for (const [sz, m] of Object.entries(sizes)) {
    S('wash', 'غسيل خارجي', round3(3 * m), Math.round(15 * m), sz);
    S('wash', 'غسيل داخلي فقط', round3(3.5 * m), Math.round(20 * m), sz);
    S('wash', 'غسيل داخلي وخارجي', round3(5.5 * m), Math.round(30 * m), sz);
    S('wash', 'غسيل VIP مع تلميع', round3(11 * m), Math.round(60 * m), sz);
  }
  S('wash', 'تنظيف محرك', 5, 20);
  S('wash', 'تلميع إطارات', 1, 5);
  S('wash', 'تنظيف فرش بالبخار', 15, 60);
  S('tires', 'تركيب إطار', 1, 8);
  S('tires', 'ترصيص (ميزان) للإطار', 1.5, 6);
  S('tires', 'تصليح بنشر', 2, 15);
  S('tires', 'نفخ نيتروجين (4 إطارات)', 2, 8);
  S('tires', 'ضبط زوايا (Alignment)', 12, 30);
  S('oil', 'أجرة غيار زيت', 2, 15);
  S('oil', 'فحص 10 نقاط', 0, 5);
  S('oil', 'غيار زيت جير', 8, 30);
  S('electric', 'فحص كمبيوتر', 10, 20);
  S('electric', 'أجرة تبديل بطارية', 2, 10);
  S('electric', 'تصليح كهرباء (ساعة عمل)', 12, 60);
  S('electric', 'فحص وشحن تكييف', 15, 40);
  S('accessories', 'تركيب إكسسوارات', 5, 20);
  S('accessories', 'تركيب شاشة / كاميرا', 10, 45);
  S('accessories', 'تظليل زجاج كامل', 30, 90);

  const sup = {
    tires: ins('suppliers', { name: 'شركة الإطارات الحديثة', phone: '065512340', contact: 'أبو سامر' }),
    oil: ins('suppliers', { name: 'مؤسسة الزيوت المتحدة', phone: '064401122', contact: 'م. رامي' }),
    parts: ins('suppliers', { name: 'قطع غيار الشرق', phone: '064987766', contact: 'أبو خليل' }),
    acc: ins('suppliers', { name: 'عالم الإكسسوارات', phone: '0795554433', contact: 'وسام' }),
    clean: ins('suppliers', { name: 'المواد الكيماوية للتنظيف', phone: '065347788', contact: 'أبو علي' }),
  };
  const I = (sku, name, dept, category, unit, cost, price, reorder, attrs = {}, warranty = 0, supplier = null) =>
    ins('items', { sku, name, dept, category, unit, cost, price, reorder_level: reorder, attrs: JSON.stringify(attrs), warranty_months: warranty, supplier_id: supplier, qty: 0 });
  // wash consumables
  I('W-SH', 'شامبو سيارات', 'wash', 'consumable', 'لتر', 1.2, 0, 40, {}, 0, sup.clean);
  I('W-WX', 'شمع تلميع', 'wash', 'consumable', 'لتر', 4.5, 0, 10, {}, 0, sup.clean);
  I('W-TS', 'ملمع إطارات', 'wash', 'consumable', 'لتر', 2.5, 0, 10, {}, 0, sup.clean);
  I('W-FR', 'معطر سيارة', 'wash', 'consumable', 'قطعة', 0.3, 1, 60, {}, 0, sup.clean);
  I('W-IN', 'منظف داخلي', 'wash', 'consumable', 'لتر', 2, 0, 15, {}, 0, sup.clean);
  // tires
  I('T-LW', 'رصاص ترصيص — بالكيلو', 'tires', 'weights', 'كيلو', 3, 6, 3, {}, 0, sup.tires);
  I('T-BR15', 'إطار Bridgestone 195/65R15', 'tires', 'tire', 'إطار', 38, 52, 8, { size: '195/65R15', brand: 'Bridgestone' }, 0, sup.tires);
  I('T-MI16', 'إطار Michelin 205/55R16', 'tires', 'tire', 'إطار', 55, 76, 8, { size: '205/55R16', brand: 'Michelin' }, 0, sup.tires);
  I('T-HK17', 'إطار Hankook 225/65R17', 'tires', 'tire', 'إطار', 52, 72, 8, { size: '225/65R17', brand: 'Hankook' }, 0, sup.tires);
  I('T-KU14', 'إطار Kumho 185/65R14', 'tires', 'tire', 'إطار', 28, 39, 8, { size: '185/65R14', brand: 'Kumho' }, 0, sup.tires);
  I('T-YO18', 'إطار Yokohama 265/60R18', 'tires', 'tire', 'إطار', 78, 108, 4, { size: '265/60R18', brand: 'Yokohama' }, 0, sup.tires);
  I('T-PT', 'رقعة بنشر', 'tires', 'consumable', 'قطعة', 0.25, 0, 50, {}, 0, sup.tires);
  I('T-WT', 'رصاص ترصيص', 'tires', 'consumable', 'غرام×10', 0.1, 0, 100, {}, 0, sup.tires);
  // oil
  I('O-5W30', 'زيت Total Quartz 5W-30', 'oil', 'oil', 'لتر', 3.2, 5, 24, { viscosity: '5W-30', interval_km: 7500, interval_days: 120 }, 0, sup.oil);
  I('O-0W20', 'زيت Mobil 1 0W-20', 'oil', 'oil', 'لتر', 5, 7, 16, { viscosity: '0W-20', interval_km: 10000, interval_days: 180 }, 0, sup.oil);
  I('O-10W40', 'زيت Castrol 10W-40', 'oil', 'oil', 'لتر', 2.5, 3.5, 24, { viscosity: '10W-40', interval_km: 5000, interval_days: 60 }, 0, sup.oil);
  I('O-GR', 'شحم (جريس) — بالكيلو', 'oil', 'grease', 'كيلو', 2.5, 4, 5, {}, 0, sup.oil);
  I('O-FT', 'فلتر زيت تويوتا', 'oil', 'filter', 'قطعة', 2, 4, 10, { fits: 'Toyota' }, 0, sup.oil);
  I('O-FH', 'فلتر زيت هيونداي/كيا', 'oil', 'filter', 'قطعة', 1.8, 3.5, 10, { fits: 'Hyundai/Kia' }, 0, sup.oil);
  I('O-FA', 'فلتر هواء', 'oil', 'filter', 'قطعة', 3, 6, 8, {}, 0, sup.oil);
  I('O-FC', 'فلتر مكيف', 'oil', 'filter', 'قطعة', 2.5, 5, 8, {}, 0, sup.oil);
  // electric
  I('E-B70', 'بطارية 70 أمبير', 'electric', 'battery', 'قطعة', 45, 60, 4, { amp: 70 }, 12, sup.parts);
  I('E-B55', 'بطارية 55 أمبير', 'electric', 'battery', 'قطعة', 36, 48, 4, { amp: 55 }, 12, sup.parts);
  I('E-LED', 'لمبة LED أمامية', 'electric', 'part', 'قطعة', 4, 8, 10, {}, 3, sup.parts);
  I('E-FU', 'فيوز', 'electric', 'part', 'قطعة', 0.2, 0.5, 50, {}, 0, sup.parts);
  I('E-RL', 'ريليه', 'electric', 'part', 'قطعة', 2.5, 5, 10, {}, 0, sup.parts);
  I('E-SP', 'بواجي (طقم)', 'electric', 'part', 'طقم', 9, 16, 6, {}, 0, sup.parts);
  // accessories
  I('A-MT', 'فرش أرضيات', 'accessories', 'accessory', 'طقم', 8, 15, 6, {}, 0, sup.acc);
  I('A-RC', 'كاميرا خلفية', 'accessories', 'accessory', 'قطعة', 18, 35, 4, {}, 12, sup.acc);
  I('A-AS', 'شاشة أندرويد 9 إنش', 'accessories', 'accessory', 'قطعة', 85, 140, 2, {}, 12, sup.acc);
  I('A-PS', 'حساسات اصطفاف', 'accessories', 'accessory', 'طقم', 15, 30, 3, {}, 6, sup.acc);
  I('A-SC', 'كسوة مقاعد', 'accessories', 'accessory', 'طقم', 20, 38, 3, {}, 0, sup.acc);
  I('A-DC', 'كاميرا داش كام', 'accessories', 'accessory', 'قطعة', 22, 45, 3, {}, 12, sup.acc);
  I('A-PH', 'حامل جوال', 'accessories', 'accessory', 'قطعة', 2, 6, 10, {}, 0, sup.acc);
}

tx(seedCatalog);
if (!DEMO) { console.log('✓ catalog ready'); process.exit(0); }

// ---------------- demo: people ----------------
const FIRST = ['محمد', 'أحمد', 'علي', 'حسن', 'إبراهيم', 'يزن', 'عبدالله', 'سامر', 'رامي', 'مالك', 'فادي', 'طارق', 'باسل', 'معاذ', 'ليث', 'أنس', 'زياد', 'عمرو', 'هشام', 'وائل', 'رنا', 'دانة', 'هبة', 'لينا', 'سلمى', 'ريم', 'نادين', 'مجد', 'قيس', 'بلال'];
const LAST = ['الخطيب', 'العمري', 'الزعبي', 'الحياري', 'النسور', 'المومني', 'الشوابكة', 'الطراونة', 'الرواشدة', 'العبادي', 'الحمود', 'البطاينة', 'القضاة', 'الدويري', 'المصري', 'السعدي', 'الكردي', 'الخوالدة', 'العزام', 'الجبور'];
const MAKES = [['Toyota', ['Corolla', 'Camry', 'Land Cruiser', 'Prado', 'Yaris', 'RAV4', 'Prius Hybrid']], ['Hyundai', ['Elantra', 'Sonata', 'Tucson', 'Accent', 'Ioniq Hybrid']],
  ['Kia', ['Sportage', 'Cerato', 'Optima', 'Picanto', 'Niro Hybrid']], ['Mercedes', ['C200', 'E200', 'GLE']], ['BMW', ['320i', 'X5', '520i']], ['Nissan', ['Sunny', 'Altima', 'Patrol']],
  ['Mitsubishi', ['Lancer', 'Pajero', 'L200']], ['Ford', ['Fusion', 'Explorer', 'Ranger']], ['Volkswagen', ['Golf', 'Passat', 'Tiguan']], ['Honda', ['Civic', 'Accord', 'CR-V']]];
const SIZE_BY_MODEL = (m) => (/Land Cruiser|Prado|RAV4|Tucson|Sportage|GLE|X5|Patrol|Pajero|Explorer|Tiguan|CR-V/.test(m) ? 'suv' : /Yaris|Accent|Picanto/.test(m) ? 'small' : /L200|Ranger/.test(m) ? 'truck' : 'sedan');
const COLORS = ['أبيض', 'أسود', 'فضي', 'رمادي', 'أحمر', 'أزرق', 'كحلي', 'ذهبي'];

const EMP = [
  ['سليم الحوراني', 'wash', 'رئيس عمال المغسلة', 380], ['محمود عودة', 'wash', 'عامل غسيل', 320], ['جهاد سعيد', 'wash', 'عامل غسيل', 310],
  ['أيمن قاسم', 'wash', 'عامل غسيل', 310], ['رائد فرج', 'wash', 'عامل تلميع', 340],
  ['نضال الشامي', 'tires', 'فني بناشر', 420], ['حمزة يوسف', 'tires', 'فني بناشر', 380],
  ['عماد الربيع', 'oil', 'فني زيوت', 430], ['شادي منصور', 'oil', 'فني زيوت', 400],
  ['م. وليد حداد', 'electric', 'فني كهرباء أول', 600], ['كرم عيسى', 'electric', 'فني كهرباء', 450],
  ['تامر الرفاعي', 'accessories', 'فني تركيب', 450],
  ['منى خليل', 'admin', 'كاشير / استقبال', 420], ['أسامة البدور', 'admin', 'محاسب', 650], ['م. سامي الراشد', 'admin', 'المدير العام', 1100],
];

const DEMO_DAYS = Math.min(61, Math.max(14, Number(process.env.DEMO_DAYS) || 61)); // fewer days = faster seed (free hosting)
const START = addDays(today(), -(DEMO_DAYS - 1));
const tsAt = (date, h, m) => `${date} ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(int(0, 59)).padStart(2, '0')}`;
const addMin = (ts, mins) => {
  const d = new Date(ts.replace(' ', 'T'));
  d.setMinutes(d.getMinutes() + mins);
  return nowLocal(d);
};

function demoBranch(B, cfg) {
  CUR_B = B;
  const D = (d) => cfg.depts.includes(d);
tx(() => {
  const emp = {};
  for (const [nm, dept, position, sal] of EMP.filter((e) => e[1] === 'admin' || D(e[1])).filter((e) => B === 1 || e[2] !== 'المدير العام')) {
    if (B > 1 && dept !== 'admin' && (emp[dept]?.length || 0) >= Math.max(1, Math.round(EMP.filter((x) => x[1] === dept).length * cfg.scale))) continue;
    if (B > 1 && dept === 'admin' && (emp.admin?.length || 0) >= 1) continue;
    const name = B === 1 ? nm : `${pick(FIRST)} ${pick(LAST)}`;
    const id = ins('employees', { name, dept, position, base_salary: sal, hire_date: addDays(today(), -int(120, 900)), phone: '07' + pick(['9', '8', '7']) + String(int(1000000, 9999999)), active: 1 });
    (emp[dept] ||= []).push(id);
  }
  const pw = hashPassword('Rashed@2026');
  const U = (username, name, role, depts = [], employee_id = null, branches = [B]) =>
    ins('users', { username, name, password_hash: pw, role, depts: JSON.stringify(depts), branches: JSON.stringify(branches), employee_id, must_change_password: 0 });
  if (B === 1) {
    run(`UPDATE users SET must_change_password = 0, name = 'صاحب المشروع' WHERE username = 'admin'`);
    U('manager', 'م. سامي الراشد', 'manager', [], emp.admin[2], []);
    U('accountant', 'أسامة البدور', 'accountant', [], emp.admin[1], []);
    U('cashier', 'منى خليل', 'cashier', [], emp.admin[0]);
    U('wash', 'سليم الحوراني', 'dept_manager', ['wash'], emp.wash[0]);
    U('electric', 'م. وليد حداد', 'dept_manager', ['electric'], emp.electric[0]);
    U('tires', 'حمزة يوسف', 'dept_manager', ['tires'], emp.tires[1]);
    U('oil', 'عماد الربيع', 'dept_manager', ['oil'], emp.oil[0]);
    U('accessories', 'تامر الرفاعي', 'dept_manager', ['accessories'], emp.accessories[0]);
    U('tech', 'نضال الشامي', 'worker', ['tires'], emp.tires[0]);
  } else {
    U(cfg.user + '_mgr', `مدير ${cfg.short}`, 'branch_manager', [], null);
    U(cfg.user + '_cashier', `كاشير ${cfg.short}`, 'cashier', [], emp.admin?.[0] || null);
  }
  const ownerId = one(`SELECT id FROM users WHERE username='admin'`).id;
  const cashierId = one(`SELECT id FROM users WHERE username = ?`, [B === 1 ? 'cashier' : cfg.user + '_cashier']).id;


  // customers + vehicles
  const vehicles = [];
  for (let i = 0; i < Math.round(480 * cfg.scale); i++) {
    const isCo = i % 37 === 0;
    const name = isCo ? pick(['شركة النخبة للتجارة', 'مؤسسة الأفق للنقل', 'شركة البيان للمقاولات', 'شركة رؤى للتأجير', 'مجموعة الصفوة', 'شركة الهدى اللوجستية']) + ' ' + (i + 1) : `${pick(FIRST)} ${pick(LAST)}`;
    const cid = ins('customers', { name, phone: '07' + pick(['9', '8', '7']) + String(1000000 + (i * 37919 + B * 7717) % 8999999).padStart(7, '0'), type: isCo ? 'company' : 'individual', city: 'عمّان', credit_limit: isCo ? 500 : 0 });
    const nCars = isCo ? 3 : chance(0.12) ? 2 : 1;
    for (let k = 0; k < nCars; k++) {
      const [make, models] = pick(MAKES);
      const model = pick(models);
      const plate = `${int(10, 50)}-${int(10000, 99999)}`;
      if (one('SELECT id FROM vehicles WHERE plate = ? AND branch_id = ?', [plate, B])) continue;
      const vid = ins('vehicles', { plate, customer_id: cid, make, model, year: int(2008, 2025), color: pick(COLORS), size_class: SIZE_BY_MODEL(model), odometer: int(20000, 240000) });
      vehicles.push({ id: vid, cid, plate, make, size: SIZE_BY_MODEL(model), odo: int(20000, 240000), credit: isCo });
    }
  }

  const services = all('SELECT * FROM services WHERE branch_id = ?', [B]);
  const items = all('SELECT * FROM items WHERE branch_id = ?', [B]);
  const svc = (dept, name, size) => services.find((s) => s.dept === dept && s.name === name && (size === undefined || s.size_class === size)) || services.find((s) => s.dept === dept && s.name === name);
  const item = (sku) => items.find((i) => i.sku === sku);
  const camDevice = ins('camera_devices', { name: 'كاميرا المدخل الرئيسي', location: 'البوابة الرئيسية', direction: 'in', key_hash: 'demo-no-key-' + B, key_prefix: 'cam_demo' });
  ins('camera_devices', { name: 'كاميرا المخرج', location: 'بوابة الخروج', direction: 'out', key_hash: 'demo-no-key-out-' + B, key_prefix: 'cam_dem2' });

  const now = new Date();
  const nowH = now.getHours();
  let invoiceSeq = 1;
  const DAYS = DEMO_DAYS;
  for (let d = 0; d < DAYS; d++) {
    const date = addDays(START, d);
    const isToday = date === today();
    const dow = new Date(date + 'T12:00:00').getDay(); // 5 = Friday
    const base = (dow === 5 ? 30 : dow === 4 || dow === 6 ? 68 : 54) * cfg.scale;
    const trend = 1 + d / DAYS * 0.12;
    let nCars = Math.round(base * trend * between(0.85, 1.15));
    const lastWeek = d >= DAYS - 7;
    const hours = dow === 5 ? [13, 14, 15, 16, 17, 18, 19, 20] : [8, 9, 10, 11, 12, 13, 14, 15, 15, 16, 16, 17, 17, 17, 18, 18, 18, 19, 19, 20, 21];
    for (let n = 0; n < nCars; n++) {
      const h = isToday && n >= nCars - 4 ? nowH : pick(hours);
      if (isToday && h > nowH) continue;
      const enteredAt = isToday && h === nowH ? tsAt(date, h, int(0, Math.max(0, now.getMinutes() - 1))) : tsAt(date, h, int(0, 59));
      const returning = chance(0.7);
      const v = returning ? pick(vehicles) : vehicles[int(0, vehicles.length - 1)];
      let openNow = false;
      const visitId = ins('visits', { plate: v.plate, vehicle_id: v.id, customer_id: v.cid, entered_at: enteredAt, source: 'camera', status: openNow ? 'open' : 'invoiced', odometer: v.odo, created_by: cashierId });
      v.odo += int(300, 2500);
      // camera read 1 minute before
      const ev = ins('camera_events', { device_id: camDevice, at: addMin(enteredAt, -1), plate: v.plate, direction: 'in', confidence: round3(between(0.9, 0.99)), visit_id: visitId, review_status: 'auto' });
      run('UPDATE visits SET camera_event_id = ? WHERE id = ?', [ev, visitId]);
      const invId = ins('invoices', { visit_id: visitId, customer_id: v.cid, vehicle_id: v.id, status: 'draft', created_by: cashierId, created_at: enteredAt });

      let t = enteredAt;
      const L = (dept, kind, ref, qty, extra = {}) => {
        const isSvc = kind === 'service';
        const est = isSvc ? ref.est_minutes || 10 : 0;
        const dur = isSvc ? Math.max(3, Math.round(est * between(0.75, 1.45))) : null;
        const started = isSvc ? t : null;
        const finished = isSvc ? addMin(t, dur) : null;
        if (isSvc) t = finished;
        const meta = extra.meta || {};
        return ins('invoice_lines', {
          invoice_id: invId, group_id: extra.group || dept, dept, kind, service_id: isSvc ? ref.id : null, item_id: isSvc ? null : ref.id,
          description: ref.name, qty, unit_price: extra.price ?? ref.price, unit_cost: isSvc ? ref.labor_cost || 0 : ref.cost,
          worker_id: pick(emp[dept]), started_at: openNow && chance(0.5) ? started : started, finished_at: openNow && chance(0.5) ? null : finished,
          duration_min: openNow ? null : dur, meta: JSON.stringify(meta), created_at: enteredAt,
        });
      };
      // wash
      if (D('wash') && chance(0.78)) {
        const kind = chance(0.12) ? 'غسيل VIP مع تلميع' : chance(0.55) ? 'غسيل داخلي وخارجي' : 'غسيل خارجي';
        const s = svc('wash', kind, v.size);
        const lid = L('wash', 'service', s, 1, { meta: { size_class: v.size } });
        ins('line_consumables', { line_id: lid, item_id: item('W-SH').id, qty: kind === 'غسيل خارجي' ? 0.3 : 0.5, unit_cost: item('W-SH').cost });
        if (kind !== 'غسيل خارجي') ins('line_consumables', { line_id: lid, item_id: item('W-IN').id, qty: 0.2, unit_cost: item('W-IN').cost });
        if (kind === 'غسيل VIP مع تلميع') ins('line_consumables', { line_id: lid, item_id: item('W-WX').id, qty: 0.15, unit_cost: item('W-WX').cost });
        if (chance(0.4)) { const l2 = L('wash', 'service', svc('wash', 'تلميع إطارات'), 1); ins('line_consumables', { line_id: l2, item_id: item('W-TS').id, qty: 0.05, unit_cost: item('W-TS').cost }); }
        if (chance(0.25)) L('wash', 'item', item('W-FR'), 1);
      }
      // oil
      if (D('oil') && chance(0.2 * cfg.mix.oil)) {
        const oil = v.make === 'Toyota' || v.make === 'Honda' ? (chance(0.5) ? item('O-0W20') : item('O-5W30')) : chance(0.65) ? item('O-5W30') : item('O-10W40');
        const attrs = JSON.parse(oil.attrs || '{}');
        const liters = v.size === 'suv' || v.size === 'truck' ? 6 : 4;
        L('oil', 'item', oil, liters, { meta: { odometer: v.odo, oil_type: oil.name, next_change_km: v.odo + (attrs.interval_km || 5000), next_change_date: addDays(date, attrs.interval_days || 90) } });
        L('oil', 'item', v.make === 'Toyota' ? item('O-FT') : item('O-FH'), 1);
        if (chance(0.2)) L('oil', 'item', item('O-FA'), 1);
        L('oil', 'service', svc('oil', 'أجرة غيار زيت'), 1);
      }
      // tires
      if (D('tires') && chance(0.11 * cfg.mix.tires)) {
        if (chance(0.55)) { const lid = L('tires', 'service', svc('tires', 'تصليح بنشر'), 1); ins('line_consumables', { line_id: lid, item_id: item('T-PT').id, qty: 1, unit_cost: item('T-PT').cost }); }
        else {
          const tire = v.size === 'suv' ? (chance(0.5) ? item('T-HK17') : item('T-YO18')) : v.size === 'small' ? item('T-KU14') : chance(0.5) ? item('T-BR15') : item('T-MI16');
          const q = chance(0.6) ? 2 : 4;
          L('tires', 'item', tire, q, { meta: { tire_size: JSON.parse(tire.attrs).size } });
          L('tires', 'service', svc('tires', 'تركيب إطار'), q);
          const lb = L('tires', 'service', svc('tires', 'ترصيص (ميزان) للإطار'), q);
          ins('line_consumables', { line_id: lb, item_id: item('T-WT').id, qty: q * 3, unit_cost: item('T-WT').cost });
        }
      }
      // electric
      if (D('electric') && chance(0.07)) {
        const fault = pick(['بطارية', 'فحص كمبيوتر', 'إضاءة', 'دينامو', 'حساسات', 'تمديدات وأسلاك']);
        if (fault === 'بطارية') { const b = v.size === 'suv' ? item('E-B70') : item('E-B55'); L('electric', 'item', b, 1, { meta: { fault_type: fault, warranty_months: 12, warranty_until: addDays(date, 365) } }); L('electric', 'service', svc('electric', 'أجرة تبديل بطارية'), 1, { meta: { fault_type: fault } }); }
        else if (fault === 'إضاءة') { L('electric', 'item', item('E-LED'), 2, { meta: { fault_type: fault } }); L('electric', 'service', svc('electric', 'تصليح كهرباء (ساعة عمل)'), 0.5, { meta: { fault_type: fault } }); }
        else { L('electric', 'service', svc('electric', 'فحص كمبيوتر'), 1, { meta: { fault_type: fault } }); if (chance(0.5)) L('electric', 'service', svc('electric', 'تصليح كهرباء (ساعة عمل)'), pick([1, 1.5, 2]), { meta: { fault_type: fault } }); if (chance(0.3)) L('electric', 'item', item('E-RL'), 1, { meta: { fault_type: fault } }); }
      }
      // accessories (weaker in the last week → marketing agent reacts)
      if (D('accessories') && chance((lastWeek && B === 1 ? 0.035 : 0.09) * cfg.mix.accessories)) {
        const a = pick(['A-MT', 'A-RC', 'A-AS', 'A-PS', 'A-SC', 'A-DC', 'A-PH', 'A-MT', 'A-PH']);
        const it = item(a);
        L('accessories', 'item', it, 1, { meta: it.warranty_months ? { warranty_months: it.warranty_months, warranty_until: addDays(date, Math.round(it.warranty_months * 30.4)) } : {} });
        if (['A-RC', 'A-AS', 'A-PS', 'A-DC'].includes(a)) L('accessories', 'service', svc('accessories', 'تركيب شاشة / كاميرا'), 1);
      }
      if (!one('SELECT id FROM invoice_lines WHERE invoice_id = ? LIMIT 1', [invId])) L('wash', 'service', svc('wash', 'غسيل خارجي', v.size), 1, { meta: { size_class: v.size } });

      if (isToday && t > nowLocal()) {
        // still being serviced right now → keep it as an open job card
        openNow = true;
        run(`UPDATE visits SET status='open' WHERE id = ?`, [visitId]);
        run(`UPDATE invoice_lines SET finished_at = NULL, duration_min = NULL WHERE invoice_id = ? AND finished_at > ?`, [invId, nowLocal()]);
        run(`UPDATE invoice_lines SET started_at = NULL WHERE invoice_id = ? AND started_at > ?`, [invId, nowLocal()]);
        recalc(invId);
        continue;
      }
      // issue
      if (chance(0.06)) run('UPDATE invoices SET discount = ? WHERE id = ?', [round3(pick([0.5, 1, 1, 2, 3])), invId]);
      recalc(invId);
      const inv = one('SELECT * FROM invoices WHERE id = ?', [invId]);
      const method = v.credit && chance(0.7) ? 'credit' : pick(['cash', 'cash', 'cash', 'cash', 'cash', 'cash', 'card', 'card', 'cliq', 'cliq']);
      let issuedAt = addMin(t, int(1, 8));
      if (isToday && issuedAt > nowLocal()) issuedAt = nowLocal();
      const paid = method === 'credit' ? (chance(0.4) ? round3(inv.total * 0.5) : 0) : inv.total;
      const number = `${cfg.prefix}-${date.slice(0, 4)}-${String(invoiceSeq++).padStart(6, '0')}`;
      run(`UPDATE invoices SET status='issued', number=?, payment_method=?, paid=?, issued_at=?, issued_by=? WHERE id=?`, [number, method, paid, issuedAt, cashierId, invId]);
      if (paid > 0) ins('payments', { invoice_id: invId, customer_id: v.cid, amount: paid, method: method === 'credit' ? 'cash' : method, received_at: issuedAt, user_id: cashierId, note: 'دفعة عند الإصدار', kind: 'issue' });
      // stock moves (allow negative now; opening stock is reconciled below)
      for (const l of all('SELECT * FROM invoice_lines WHERE invoice_id = ?', [invId])) {
        if (l.item_id) ins('stock_moves', { item_id: l.item_id, type: 'sale', qty: -l.qty, unit_cost: l.unit_cost, ref_type: 'invoice', ref_id: invId, user_id: cashierId, created_at: issuedAt });
        for (const c of all('SELECT * FROM line_consumables WHERE line_id = ?', [l.id]))
          ins('stock_moves', { item_id: c.item_id, type: 'consume', qty: -c.qty, unit_cost: c.unit_cost, ref_type: 'invoice', ref_id: invId, user_id: cashierId, created_at: issuedAt });
      }
      { const ex = addMin(issuedAt, int(2, 10)); run(`UPDATE visits SET exited_at = ? WHERE id = ?`, [isToday && ex > nowLocal() ? null : ex, visitId]); }
    }

    // camera reads without invoices (staff cars, people leaving without service, etc.)
    if (d >= DAYS - 4) {
      const extra = isToday ? 2 : int(1, 3);
      for (let e = 0; e < extra; e++) {
        const hh = isToday ? Math.max(8, nowH - int(1, 4)) : int(9, 20);
        const plate = chance(0.5) ? pick(vehicles).plate : `${int(10, 50)}-${int(10000, 99999)}`;
        const at = tsAt(date, hh, int(0, 59));
        const past = !isToday;
        ins('camera_events', {
          device_id: camDevice, at, plate, direction: 'in', confidence: round3(between(0.85, 0.98)),
          review_status: past && d < DAYS - 2 ? (chance(0.7) ? 'explained' : 'violation') : 'auto',
          review_reason: past && d < DAYS - 2 ? pick(['سيارة موظف', 'دخل للاستفسار عن الأسعار وغادر', 'مراجعة ضمان بدون رسوم', 'خدمة بدون فاتورة — تم إنذار العامل']) : null,
          reviewed_by: past && d < DAYS - 2 ? ownerId : null, reviewed_at: past && d < DAYS - 2 ? addMin(at, 600) : null,
        });
      }
    }

    // expenses
    const dateDay = Number(date.slice(8, 10));
    if (dateDay === 1) {
      ins('expenses', { dept: null, category: 'إيجار', amount: Math.round(1800 * cfg.scale), method: 'card', date, description: 'إيجار الموقع الشهري', user_id: ownerId });
      ins('expenses', { dept: null, category: 'كهرباء ومياه', amount: round3(between(380, 520)), method: 'card', date, description: 'فاتورة الكهرباء والمياه', user_id: ownerId });
      ins('expenses', { dept: null, category: 'تسويق وإعلان', amount: 120, method: 'card', date, description: 'إعلانات ممولة فيسبوك/إنستغرام', user_id: ownerId });
    }
    if (dow === 0 && D('wash')) ins('expenses', { dept: 'wash', category: 'صيانة معدات', amount: round3(between(10, 35)), method: 'cash', date, description: 'صيانة مضخات وخراطيم', user_id: ownerId });
    if (chance(0.5)) ins('expenses', { dept: null, category: 'ضيافة', amount: round3(between(2, 6)), method: 'cash', date, description: 'قهوة وماء للزبائن', user_id: cashierId });
    if (d === DAYS - 2 && D('electric')) ins('expenses', { dept: 'electric', category: 'صيانة معدات', amount: 145, method: 'cash', date, description: 'إصلاح جهاز فحص الكمبيوتر', user_id: ownerId });

    // attendance (last 30 days)
    if (d >= DAYS - 30 && dow !== 5) {
      for (const [, ids] of Object.entries(emp)) for (const eid of ids) {
        const r = rnd();
        const status = r < 0.04 ? 'absent' : r < 0.12 ? 'late' : 'present';
        if (isToday && nowH < 8) continue;
        ins('attendance', { employee_id: eid, date, status, check_in: status === 'absent' ? null : tsAt(date, status === 'late' ? 8 : 7, status === 'late' ? int(20, 55) : int(40, 59)), check_out: isToday || status === 'absent' ? null : tsAt(date, 21, int(0, 59)) });
      }
    }
  }

  // one car left without invoice + a couple of voids for the audit trail
  const someVisit = one(`SELECT id FROM visits WHERE date(entered_at) = ? AND branch_id = ? LIMIT 1`, [addDays(today(), -3), B]);
  if (someVisit) run(`UPDATE visits SET status='left_unbilled' WHERE id = ?`, [someVisit.id]);
  const toVoid = all(`SELECT id, number, total, paid, issued_at FROM invoices WHERE status='issued' AND branch_id = ? AND date(issued_at) BETWEEN ? AND ? ORDER BY random() LIMIT 3`, [B, addDays(today(), -6), addDays(today(), -1)]);
  for (const v of toVoid) {
    const reason = pick(['خطأ في اختيار الخدمة — أعيد إصدارها', 'العميل ألغى الطلب قبل البدء', 'تكرار الفاتورة بالخطأ']);
    const voidedAt = one(`SELECT datetime(?, '+20 minutes') t`, [v.issued_at]).t;
    for (const l of all('SELECT * FROM invoice_lines WHERE invoice_id = ? AND item_id IS NOT NULL', [v.id]))
      ins('stock_moves', { item_id: l.item_id, type: 'return', qty: l.qty, unit_cost: l.unit_cost, ref_type: 'invoice_void', ref_id: v.id, user_id: cashierId, created_at: voidedAt });
    for (const c of all('SELECT lc.* FROM line_consumables lc JOIN invoice_lines l ON l.id = lc.line_id WHERE l.invoice_id = ?', [v.id]))
      ins('stock_moves', { item_id: c.item_id, type: 'return', qty: c.qty, unit_cost: c.unit_cost, ref_type: 'invoice_void', ref_id: v.id, user_id: cashierId, created_at: voidedAt });
    if (v.paid) ins('payments', { invoice_id: v.id, amount: -v.paid, method: (one(`SELECT method FROM payments WHERE invoice_id = ? AND amount > 0 ORDER BY id LIMIT 1`, [v.id])?.method) || 'cash', user_id: cashierId, note: 'استرداد بسبب إلغاء الفاتورة', kind: 'refund', received_at: voidedAt });
    run(`UPDATE invoices SET status='void', void_reason=?, voided_by=?, voided_at=?, paid=0 WHERE id=?`, [reason, cashierId, voidedAt, v.id]);
    ins('audit_log', { at: nowLocal(), user_id: cashierId, user_name: B === 1 ? 'منى خليل' : `كاشير ${cfg.short}`, action: 'void', entity: 'invoice', entity_id: String(v.id), summary: `إلغاء الفاتورة ${v.number} بقيمة ${v.total} د.أ`, reason });
  }
  run('UPDATE branches SET next_seq = ? WHERE id = ?', [invoiceSeq, B]);

  // ---- stock: opening balances + purchase orders so that today's levels are realistic ----
  const target = B === 1 ? { 'O-5W30': 6, 'W-SH': 55, 'T-MI16': 3, 'A-AS': 2, 'E-B70': 2 } : { 'O-FH': 4 }; // a few deliberately low
  const opening = addDays(START, -1) + ' 08:00:00';
  for (const it of all('SELECT * FROM items WHERE branch_id = ?', [B])) {
    const used = -val(`SELECT COALESCE(SUM(qty),0) FROM stock_moves WHERE item_id = ?`, [it.id]);
    const finalQty = target[it.sku] ?? Math.ceil(it.reorder_level * between(1.6, 3.2));
    const need = Math.max(0, used + finalQty);
    const openQty = Math.ceil(need * 0.55);
    const purchaseQty = need - openQty;
    ins('stock_moves', { item_id: it.id, type: 'opening', qty: openQty, unit_cost: it.cost, ref_type: 'opening', note: 'رصيد افتتاحي', created_at: opening });
    if (purchaseQty > 0) {
      const at = addDays(START, Math.min(28, Math.floor(DEMO_DAYS / 2))) + ' 10:00:00'; // never after today
      let po = one(`SELECT id FROM purchases WHERE supplier_id = ? AND source = 'seed' AND branch_id = ?`, [it.supplier_id, B]);
      if (!po) po = { id: ins('purchases', { supplier_id: it.supplier_id, status: 'received', source: 'seed', created_by: ownerId, created_at: at, approved_by: ownerId, approved_at: at, received_at: at, note: 'طلب توريد دوري' }) };
      ins('purchase_lines', { purchase_id: po.id, item_id: it.id, qty: purchaseQty, unit_cost: it.cost });
      ins('stock_moves', { item_id: it.id, type: 'purchase', qty: purchaseQty, unit_cost: it.cost, ref_type: 'purchase', ref_id: po.id, created_at: at });
    }
    run('UPDATE items SET qty = (SELECT ROUND(SUM(qty),3) FROM stock_moves WHERE item_id = ?) WHERE id = ?', [it.id, it.id]);
  }
  run(`UPDATE purchases SET status='received', total = (SELECT ROUND(SUM(qty*unit_cost),3) FROM purchase_lines WHERE purchase_id = purchases.id) WHERE source='seed'`);
  run(`UPDATE purchases SET source='manual' WHERE source='seed'`);

  // ---- cash closings for past days (yesterday has a 17 JOD shortage to review) ----
  for (let d = 0; d < DAYS - 1; d++) {
    const date = addDays(START, d);
    const { expected } = expectedCash(date, B);
    if (!expected) continue;
    const yesterday = date === addDays(today(), -1);
    const diff = yesterday && B === 1 ? -17 : chance(0.12) ? round3(pick([-2, -1, 1, -0.5, 3])) : 0;
    ins('cash_closings', {
      date, expected_cash: expected, counted_cash: round3(expected + diff), difference: diff, user_id: cashierId,
      status: Math.abs(diff) > 5 ? 'needs_review' : 'ok', note: yesterday ? 'إغلاق نهاية الدوام' : null, created_at: date + ' 22:05:00',
    });
  }

  // ---- payroll for last month (paid) ----
  const lastMonth = addDays(today().slice(0, 8) + '01', -1).slice(0, 7);
  for (const e of all('SELECT * FROM employees WHERE branch_id = ?', [B])) ins('payroll', { employee_id: e.id, month: lastMonth, base: e.base_salary, net: e.base_salary, status: 'paid', paid_at: lastMonth + '-28 12:00:00' });

  ins('audit_log', { user_id: ownerId, user_name: 'النظام', action: 'seed', entity: 'database', summary: 'تهيئة بيانات تجريبية لمدة 60 يوماً' });
});
}

// the centre has ONE branch (Awajan, Russeifa). DEMO_BRANCHES=3 rebuilds the old three-branch demo — only the multi-branch tests need it.
const MULTI = Number(process.env.DEMO_BRANCHES || 1) >= 3;
run(`UPDATE branches SET name = 'الراشد — الرصيفة، عوجان', short_name = 'الراشد • عوجان', code = 'JORDAN', phone = '06 555 1234', address = 'الرصيفة — عوجان', city = 'الرصيفة', invoice_prefix = 'RS', color = '#C9A227' WHERE id = 1`);
const COPY = (to) => {
  run(`INSERT INTO services(branch_id, dept, name, size_class, price, est_minutes, labor_cost, active) SELECT ?, dept, name, size_class, price, est_minutes, labor_cost, active FROM services WHERE branch_id = 1`, [to]);
  run(`INSERT INTO items(branch_id, sku, name, dept, category, unit, cost, price, qty, reorder_level, attrs, warranty_months, supplier_id, active) SELECT ?, sku, name, dept, category, unit, cost, price, 0, reorder_level, attrs, warranty_months, supplier_id, active FROM items WHERE branch_id = 1`, [to]);
};
const ALL5 = ['wash', 'tires', 'oil', 'electric', 'accessories'];
run(`UPDATE branches SET depts = ? WHERE id = 1`, [JSON.stringify(ALL5)]);
if (MULTI) run(`INSERT INTO branches(id, code, name, short_name, phone, address, city, invoice_prefix, depts, color, sort) VALUES (2, 'KHALDA', 'الراشد — خلدا', 'الراشد • خلدا', '06 533 7788', 'عمّان — خلدا، شارع وصفي التل', 'عمّان', 'RK', ?, '#0891B2', 2)`, [JSON.stringify(['wash', 'oil', 'tires'])]);
if (MULTI) run(`INSERT INTO branches(id, code, name, short_name, phone, address, city, invoice_prefix, depts, color, sort) VALUES (3, 'AIRPORT', 'الراشد إكسبرس — طريق المطار', 'الراشد إكسبرس', '06 444 9911', 'عمّان — طريق المطار', 'عمّان', 'RX', ?, '#DB2777', 3)`, [JSON.stringify(['wash', 'accessories'])]);
if (MULTI) { COPY(2); COPY(3); }
demoBranch(1, { depts: ALL5, scale: 1, prefix: 'RS', mix: { oil: 1, tires: 1, accessories: 1 }, user: 'jordan', short: 'عوجان' });
if (MULTI) demoBranch(2, { depts: ['wash', 'oil', 'tires'], scale: 0.6, prefix: 'RK', mix: { oil: 1.4, tires: 1.3, accessories: 0 }, user: 'khalda', short: 'خلدا' });
if (MULTI) demoBranch(3, { depts: ['wash', 'accessories'], scale: 0.4, prefix: 'RX', mix: { oil: 0, tires: 0, accessories: 2.2 }, user: 'airport', short: 'إكسبرس' });
// wash subscription packages on every branch (sold from "Subscriptions")
for (const b of MULTI ? [1, 2, 3] : [1]) {
  run(`INSERT INTO sub_plans(branch_id, name, price, days, washes, dept) VALUES (?, 'باقة 4 غسلات شهرية', 18, 30, 4, 'wash')`, [b]);
  run(`INSERT INTO sub_plans(branch_id, name, price, days, washes, dept) VALUES (?, 'غسيل غير محدود — شهر', 35, 30, NULL, 'wash')`, [b]);
}
{
  const slotsToday = [['10:00', 'wash', 'غسيل خارجي وداخلي'], ['11:30', 'oil', 'تغيير زيت + فلتر'], ['13:00', 'tires', 'ترصيص وميزان'], ['16:30', 'wash', 'غسيل VIP']];
  slotsToday.forEach(([t, dept, note], i) => run(`INSERT INTO appointments(branch_id, name, phone, plate, dept, start_at, minutes, status, source, notes) VALUES (1, ?, ?, ?, ?, ?, ?, 'booked', ?, ?)`,
    [['خالد العمري', 'رنا حداد', 'محمد الزعبي', 'سامر النابلسي'][i], '0790000' + String(101 + i), ['22-41871', '13-55210', '41-30922', '10-77341'][i], dept, today() + ' ' + t + ':00', dept === 'wash' ? 40 : 30, i % 2 ? 'online' : 'staff', note]));
}
// demo invoices are fictitious: they are never queued for JoFotara (the national e-invoicing system)
run(`UPDATE invoices SET einv_status = 'demo' WHERE status IN ('issued','void') AND einv_status IS NULL`);
console.log('  posting journal entries…');
console.log('  ✓ journal entries:', postPending());

const stats = {
  invoices: val(`SELECT COUNT(*) FROM invoices WHERE status='issued'`), revenue: val(`SELECT ROUND(SUM(total),3) FROM invoices WHERE status='issued'`),
  customers: val('SELECT COUNT(*) FROM customers'), vehicles: val('SELECT COUNT(*) FROM vehicles'), open: val(`SELECT COUNT(*) FROM visits WHERE status='open'`),
};
console.log('✓ demo data ready', stats);
console.log('  logins (password Rashed@2026): admin, manager, accountant (all branches) · cashier, wash, tires, oil, electric, accessories, tech' + (MULTI ? ' · khalda_mgr, khalda_cashier · airport_mgr, airport_cashier (DEMO_BRANCHES=3)' : ' · one branch: Awajan, Russeifa'));
