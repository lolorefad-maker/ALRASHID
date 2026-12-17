// Smart camera station: live entrance camera (simulator or a real webcam) + on-device ANPR + optional AI vision double-check
import { api, html, icon, $, $$, on, int, pct, plate as plateTag, state, can, toast, errToast, ftime, esc } from '../lib.js';
import { anpr, drawGray, drawMask, drawPlateBin, PlateTracker, loadModel, MODEL } from '../cv.js';
import { TRAIN_FONTS, HOLDOUT_FONT, availableFonts } from '../ocr-train.js';
import { anprPlus, loadGlobal, GLOBAL } from '../anpr-global.js';

const W = 960, H = 540;
const COLORS = ['#f8fafc', '#111827', '#9ca3af', '#4b5563', '#b91c1c', '#1d4ed8', '#1e3a8a', '#a16207', '#065f46', '#e5e7eb'];
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const NOISE = Float32Array.from({ length: 1 << 16 }, () => Math.random() - 0.5);
// realistic Jordanian mix: mostly 2-digit code + 5 digits, some 1-digit codes and 4-digit numbers
const randomPlate = () => `${Math.random() < 0.15 ? Math.floor(rnd(1, 10)) : Math.floor(rnd(10, 51))}-${Math.random() < 0.1 ? Math.floor(rnd(1000, 9999)) : Math.floor(rnd(10000, 99999))}`;

function modelCard() {
  const m = MODEL.meta;
  if (!m) return html`<div class="card pad small"><b>نموذج قراءة الأرقام</b><div class="xs muted mt-s">النموذج المدرّب غير محمّل — يعمل المحرك بالمطابقة بالقوالب فقط.</div></div>`;
  return html`<div class="card pad small"><b>نموذج قراءة الأرقام (شبكة عصبية مدرّبة)</b>
    <div class="col mt-s" style="gap:3px">
      <div class="row"><span class="grow muted">البنية</span><span dir="ltr">${m.architecture}</span></div>
      <div class="row"><span class="grow muted">عينات التدريب</span><b>${int(m.samples.train)}</b></div>
      <div class="row"><span class="grow muted">دقة التحقق (عينات صعبة)</span><b>${pct(m.accuracy.validation)}</b></div>
      <div class="row"><span class="grow muted">دقة أرقام واضحة</span><b>${pct(m.accuracy.cleanDigits)}</b></div>
      ${m.accuracy.unseenFont != null ? html`<div class="row"><span class="grow muted">خط لم يره (${m.heldOutFont})</span><b>${pct(m.accuracy.unseenFont)}</b></div>` : ''}
      <div class="row"><span class="grow muted">الخطوط</span><span class="xs" dir="ltr">${m.fonts.length} fonts</span></div>
    </div>
    <div class="xs muted mt-s">مدرّب على بيانات مُولّدة (أرقام بخطوط مختلفة + بُعد، ضبابية حركة، ميلان، ليل، تشويش، أوساخ). لم يُدرّب على تصوير كاميرات حقيقية بعد.</div></div>`;
}

export async function stationTab(el, head, setSub) {
  loadGlobal(); // the global detector + OCR (≈13 MB, cached for a week) load in the background; until then the local engine works alone
  const [, devices, acc, vehicles] = await Promise.all([loadModel().then(() => null), api('/cameras/devices'), api('/cameras/accuracy'), can('customers.manage') ? api('/vehicles') : Promise.resolve([])]);
  const inDevices = devices.filter((d) => d.direction === 'in' && d.active);
  const known = vehicles.map((v) => v.plate).filter((p) => /^\d{2}-\d{5}$/.test(p));
  setSub('رؤية حاسوبية على الجهاز: تحديد اللوحة ← تقطيع الأحرف ← التعرف — ثم فتح أمر العمل تلقائياً');
  el.innerHTML = String(html`${head}<div id="st">
    <div class="grid g3">
      <div class="span2 col" style="gap:12px">
        <div class="cam-wrap"><canvas id="scene" width="${W}" height="${H}"></canvas><canvas id="hud" width="${W}" height="${H}" style="position:absolute;inset:0;width:100%;height:100%"></canvas>
          <video id="vid" playsinline muted style="display:none"></video>
          <div class="cam-hud"><span class="badge"><i class="rec"></i> LIVE</span><span class="badge" id="fps">— fps</span><span class="badge" id="srcLbl">محاكي</span></div></div>
        <div class="card pad">
          <div class="row wrap">
            <div class="seg" id="src"><button data-v="sim" class="on">${icon('camera', 'sm')} محاكي المدخل</button><button data-v="cam">${icon('eye', 'sm')} كاميرا حقيقية</button><button data-v="video">${icon('play', 'sm')} فيديو مسجّل</button></div>
            <div class="seg" id="light"><button data-v="day" class="on">نهار</button><button data-v="dusk">مغيب</button><button data-v="night">ليل (IR)</button></div>
            <div class="seg" id="view"><button data-v="mixed" class="on">دخول وخروج</button><button data-v="front">مقتربة (أمامية)</button><button data-v="rear">مبتعدة (خلفية)</button></div>
            <label class="small row" style="gap:6px">تشويش <input type="range" id="noise" min="0" max="40" value="10" style="width:90px"></label>
            <label class="small row" style="gap:6px">اتساخ اللوحات <input type="range" id="dirt" min="0" max="100" value="15" style="width:90px"></label>
            <label class="small row" style="gap:6px">حركة السيارات <input type="range" id="speed" min="1" max="10" value="5" style="width:90px"></label>
            <span class="grow"></span>
            <button class="btn sm" id="pause">${icon('stop', 'sm')} إيقاف</button>
            <button class="btn sm primary" id="snap" hidden>${icon('camera', 'sm')} التقاط وقراءة</button>
          </div>
          <div class="row wrap mt-s small" id="vrow" hidden>
            <label class="btn sm">${icon('upload', 'sm')} اختر ملف فيديو<input type="file" id="vfile" accept="video/*" hidden></label>
            <input class="input" id="vurl" placeholder="أو رابط فيديو مباشر (mp4 / webm)" style="width:300px;height:32px" dir="ltr">
            <button class="btn sm" id="vload">تشغيل الرابط</button>
            <span class="xs muted" id="vinfo">تسجيل كاميرا المدخل أو أي فيديو — يقرأ كل سيارة تمر ويحدد اتجاهها</span>
          </div>
          <div class="row wrap mt-s small">
            <label class="check"><input type="checkbox" id="send" ${inDevices.length && can('cameras.manage') ? '' : 'disabled'}> إرسال القراءات للنظام (فتح أوامر عمل تلقائياً)</label><span class="xs muted" id="sendHint">المحاكي للتجربة فقط — سياراته لا تدخل سجلات المركز إلا إذا فعّلت الإرسال</span>
            <label class="check"><input type="checkbox" id="autodir" checked> تحديد الدخول/الخروج من حركة السيارة</label><select class="input" id="approach" style="width:auto;height:32px" title="تركيب الكاميرا"><option value="in">المقتربة = دخول</option><option value="out">المقتربة = خروج</option></select>
            <select class="input" id="dev" style="width:220px;height:32px">${inDevices.map((d) => html`<option value="${d.id}">${d.name}</option>`)}</select>
            <label class="check"><input type="checkbox" id="verify" ${acc.vision ? 'checked' : 'disabled'}> تحقق مزدوج برؤية الراشد AI عند ضعف الثقة ${acc.vision ? '' : html`<span class="faint">(فعّل الراشد AI)</span>`}</label>
          </div>
        </div>
        <div class="card pad"><b class="small">مراحل المعالجة لآخر سيارة</b>
          <div class="pipeline mt-s">
            <div>1. اكتشاف الحركة<canvas id="p1"></canvas></div>
            <div>2. تدرج رمادي<canvas id="p2"></canvas></div>
            <div>3. تحديد اللوحة<canvas id="p3"></canvas></div>
            <div>4. تقطيع الأحرف<canvas id="p4"></canvas></div>
            <div>5. النتيجة<div id="p5" style="height:54px;display:grid;place-items:center;font-weight:800;font-size:18px;direction:ltr">—</div></div>
          </div></div>
      </div>
      <div class="col" style="gap:12px">
        <div class="grid g2" style="gap:8px">
          <div class="card kpi" style="padding:12px"><div class="lbl">سيارات مقروءة</div><div class="val" id="sN">0</div></div>
          <div class="card kpi" style="padding:12px"><div class="lbl">دقة القراءة (الجلسة)</div><div class="val c-good" id="sA">—</div></div>
          <div class="card kpi" style="padding:12px"><div class="lbl">دقة اتجاه الحركة</div><div class="val" id="sD">—</div></div>
          <div class="card kpi" style="padding:12px"><div class="lbl">غير مقروءة</div><div class="val" id="sU">0</div></div>
        </div>
        <div class="card"><div class="card-h"><h3>القراءات</h3><span class="grow"></span><span class="xs muted">الصحيح ✓ يقارن مع اللوحة الحقيقية في المحاكي</span></div><div class="card-b reads" id="reads"><div class="muted small">بانتظار أول سيارة…</div></div></div>
        <div class="card pad"><div class="row"><b class="small grow">اختبار دقة المحرك</b><button class="btn sm primary" id="bench">${icon('gauge', 'sm')} اختبار 210 سيارات</button></div><div id="benchOut" class="mt-s"><div class="xs muted">7 حالات صعبة (ليل، سرعة، نمرة بعيدة، خط جديد، نمرة خلفية لسيارة مبتعدة، مرور كامل) — يقارن النموذج المدرّب مع المحرك القديم على نفس السيارات.</div></div></div>
        ${modelCard()}
        <div class="card pad small"><b>دقة المحرك آخر 30 يوم (من الخادم)</b>
          <div id="srvAcc" class="col mt-s" style="gap:4px">${acc.engines.length ? acc.engines.map((e) => html`<div class="row"><span class="grow">${e.engine}</span><span class="muted">${e.total} قراءة</span><b>${pct(e.accuracy)}</b></div>`) : html`<span class="muted">لا توجد قراءات مقيّمة بعد</span>`}</div>
          <div class="xs muted mt-s">في الكاميرات الحقيقية، أي قراءة خاطئة يصححها المراجع من صفحة المطابقة فتدخل في حساب الدقة.</div></div>
      </div>
    </div></div>`);

  const box = $('#st', el);
  const scene = $('#scene', box), hud = $('#hud', box), vid = $('#vid', box);
  const sx = scene.getContext('2d', { willReadFrequently: true }), hx = hud.getContext('2d');
  const opt = { src: 'sim', light: 'day', view: 'mixed', noise: 10, dirt: 15, speed: 5, paused: false };
  const simFonts = availableFonts(TRAIN_FONTS).slice(0, 4).concat(availableFonts(['Arial']));
  const holdoutFont = availableFonts([HOLDOUT_FONT])[0] || 'Impact';
  const stats = { n: 0, ok: 0, judged: 0, unread: 0, ms: [], frames: 0, dirOk: 0, dirJudged: 0 };
  let car = null, gapUntil = 0, stream = null, raf = 0, frames = 0, lastFps = performance.now();
  const alive = () => document.body.contains(scene);

  // ---------- scene rendering ----------
  // a car either drives TOWARDS the gate camera (we see its front plate, it grows) or AWAY from it (rear plate, it shrinks).
  // Some rear plates in Jordan are the square two-line type.
  function spawn(over = {}) {
    const plate = over.plate || (known.length && Math.random() < 0.65 ? pick(known) : randomPlate());
    const dirty = Math.random() * 100 < opt.dirt;
    const view = over.view || (opt.view === 'mixed' ? (Math.random() < 0.5 ? 'front' : 'rear') : opt.view);
    const format = over.format || (view === 'rear' && Math.random() < 0.3 ? 'square' : 'long');
    car = { plate, view, format, font: over.font || pick(simFonts), color: pick(COLORS), x: W / 2 + rnd(-60, 60), s: view === 'rear' ? 1.5 : 0.28, captured: false, suv: Math.random() < 0.35,
      smudges: dirty ? Array.from({ length: Math.floor(rnd(2, 6)) }, () => ({ x: rnd(0.15, 0.95), y: rnd(0.1, 0.9), r: rnd(0.05, 0.14), a: rnd(0.25, 0.75) })) : [] };
    return car;
  }
  function background() {
    const night = opt.light === 'night', dusk = opt.light === 'dusk';
    const sky = sx.createLinearGradient(0, 0, 0, 200);
    sky.addColorStop(0, night ? '#05070d' : dusk ? '#3b2a4a' : '#8ec5ff'); sky.addColorStop(1, night ? '#111827' : dusk ? '#e08a5b' : '#dbeafe');
    sx.fillStyle = sky; sx.fillRect(0, 0, W, 200);
    sx.fillStyle = night ? '#1f2937' : '#cbd5e1'; sx.fillRect(0, 120, W, 90); // building
    sx.fillStyle = night ? '#111827' : '#0b1424'; sx.fillRect(330, 132, 300, 44);
    sx.fillStyle = '#e5be3c'; sx.font = 'bold 26px "IBM Plex Sans Arabic", Tahoma'; sx.textAlign = 'center'; sx.textBaseline = 'middle'; sx.fillText('مركز الراشد', 480, 155);
    // road (perspective)
    sx.fillStyle = night ? '#0f1115' : '#4b5563';
    sx.beginPath(); sx.moveTo(360, 210); sx.lineTo(600, 210); sx.lineTo(W + 200, H); sx.lineTo(-200, H); sx.closePath(); sx.fill();
    sx.fillStyle = night ? '#2a2f3a' : '#9ca3af'; sx.fillRect(0, 200, W, 12);
    sx.strokeStyle = night ? '#4b5563' : '#e5e7eb'; sx.lineWidth = 4; sx.setLineDash([26, 22]);
    sx.beginPath(); sx.moveTo(480, 212); sx.lineTo(480, H); sx.stroke(); sx.setLineDash([]);
    // gate posts
    sx.fillStyle = '#e5e7eb'; sx.fillRect(250, 150, 14, 300); sx.fillRect(696, 150, 14, 300);
    sx.fillStyle = '#ef4444'; for (let i = 0; i < 6; i++) sx.fillRect(250, 160 + i * 48, 14, 22);
  }
  function drawCar(c) {
    const s = c.s, cw = (c.suv ? 380 : 350) * s, ch = (c.suv ? 250 : 210) * s;
    const cx = c.x, by = 215 + (H - 150) * Math.min(1.1, (s - 0.28) / 1.6) + ch * 0.12; // bottom of car
    const x0 = cx - cw / 2, y0 = by - ch, rear = c.view === 'rear';
    // shadow
    sx.fillStyle = 'rgba(0,0,0,.35)'; sx.beginPath(); sx.ellipse(cx, by + 4 * s, cw * 0.55, 14 * s, 0, 0, Math.PI * 2); sx.fill();
    // body
    sx.fillStyle = c.color;
    rr(x0, y0 + ch * 0.32, cw, ch * 0.68, 22 * s); sx.fill();
    sx.beginPath(); sx.moveTo(x0 + cw * 0.14, y0 + ch * 0.34); sx.lineTo(x0 + cw * 0.24, y0); sx.lineTo(x0 + cw * 0.76, y0); sx.lineTo(x0 + cw * 0.86, y0 + ch * 0.34); sx.closePath(); sx.fill();
    // windshield / rear window
    sx.fillStyle = rear ? '#0f172a' : '#1e293b'; sx.beginPath(); sx.moveTo(x0 + cw * 0.2, y0 + ch * 0.31); sx.lineTo(x0 + cw * 0.27, y0 + ch * 0.06); sx.lineTo(x0 + cw * 0.73, y0 + ch * 0.06); sx.lineTo(x0 + cw * 0.8, y0 + ch * 0.31); sx.closePath(); sx.fill();
    const lightOn = opt.light !== 'day';
    if (rear) {
      // boot line, red tail lights (brighter at night), exhaust
      sx.strokeStyle = 'rgba(0,0,0,.35)'; sx.lineWidth = Math.max(1, 2 * s); sx.beginPath(); sx.moveTo(x0 + cw * 0.12, y0 + ch * 0.5); sx.lineTo(x0 + cw * 0.88, y0 + ch * 0.5); sx.stroke();
      sx.fillStyle = lightOn ? '#ff2d2d' : '#b91c1c';
      rr(x0 + cw * 0.04, y0 + ch * 0.4, cw * 0.17, ch * 0.1, 4 * s); sx.fill(); rr(x0 + cw * 0.79, y0 + ch * 0.4, cw * 0.17, ch * 0.1, 4 * s); sx.fill();
      sx.fillStyle = '#1f2937'; sx.beginPath(); sx.ellipse(x0 + cw * 0.78, by - ch * 0.04, cw * 0.03, ch * 0.02, 0, 0, Math.PI * 2); sx.fill();
    } else {
      sx.fillStyle = '#111827'; rr(x0 + cw * 0.3, y0 + ch * 0.45, cw * 0.4, ch * 0.13, 6 * s); sx.fill();
      sx.fillStyle = lightOn ? '#fff7cc' : '#e5e7eb';
      sx.beginPath(); sx.ellipse(x0 + cw * 0.15, y0 + ch * 0.5, cw * 0.09, ch * 0.06, 0, 0, Math.PI * 2); sx.fill();
      sx.beginPath(); sx.ellipse(x0 + cw * 0.85, y0 + ch * 0.5, cw * 0.09, ch * 0.06, 0, 0, Math.PI * 2); sx.fill();
    }
    // tyres
    sx.fillStyle = '#0b0b0b'; sx.fillRect(x0 + cw * 0.06, by - ch * 0.08, cw * 0.14, ch * 0.12); sx.fillRect(x0 + cw * 0.8, by - ch * 0.08, cw * 0.14, ch * 0.12);
    // plate
    const square = c.format === 'square';
    const pw = (square ? 100 : 170) * s, ph = pw / (square ? 1.75 : 4.3), px = cx - pw / 2, py = y0 + ch * (rear ? 0.6 : 0.68);
    c.plateBox = { x: px, y: py, w: pw, h: ph };
    c.carBox = { x: x0, y: y0, w: cw, h: ch * 1.15 };
    drawPlate(c, px, py, pw, ph, 1);
  }
  function drawPlate(c, px, py, pw, ph, alpha) {
    sx.save(); sx.globalAlpha = alpha;
    sx.fillStyle = '#ffffff'; sx.fillRect(px, py, pw, ph);
    sx.lineWidth = Math.max(2, Math.min(pw, ph * 4.3) * 0.02); sx.strokeStyle = '#111'; sx.strokeRect(px, py, pw, ph);
    sx.fillStyle = '#111'; sx.textAlign = 'center'; sx.textBaseline = 'middle';
    const font = (px2) => `bold ${px2.toFixed(1)}px "${c.font}", Arial, sans-serif`;
    const [code, num] = c.plate.split('-');
    if (c.format === 'square') {
      // two lines: small "JORDAN · الأردن" + code on top, number below
      sx.font = `bold ${Math.max(3, ph * 0.1)}px Arial`;
      sx.fillText('JORDAN', px + pw * 0.2, py + ph * 0.13); sx.fillText('الأردن', px + pw * 0.8, py + ph * 0.13);
      sx.font = font(ph * 0.36); sx.fillText(code, px + pw * 0.5, py + ph * 0.32);
      sx.font = font(ph * 0.4); sx.fillText(num, px + pw * 0.5, py + ph * 0.72);
    } else {
      // country section
      sx.fillRect(px + pw * 0.15, py + ph * 0.12, Math.max(1, ph * 0.04), ph * 0.76);
      sx.font = `bold ${Math.max(4, ph * 0.22)}px Arial`;
      sx.fillText('JOR', px + pw * 0.075, py + ph * 0.36); sx.fillText('الأردن', px + pw * 0.075, py + ph * 0.66);
      let size = ph * 0.78;
      sx.font = font(size);
      const tw = sx.measureText(c.plate).width; // wide fonts must still fit the plate
      if (tw > pw * 0.78) { size *= (pw * 0.78) / tw; sx.font = font(size); }
      sx.fillText(c.plate, px + pw * 0.58, py + ph * 0.54);
    }
    for (const m of c.smudges) { sx.fillStyle = `rgba(70,55,35,${m.a})`; sx.beginPath(); sx.ellipse(px + pw * m.x, py + ph * m.y, pw * m.r, ph * m.r * 2.2, 0.4, 0, Math.PI * 2); sx.fill(); }
    sx.restore();
  }
  function rr(x, y, w, h, r) { sx.beginPath(); sx.moveTo(x + r, y); sx.arcTo(x + w, y, x + w, y + h, r); sx.arcTo(x + w, y + h, x, y + h, r); sx.arcTo(x, y + h, x, y, r); sx.arcTo(x, y, x + w, y, r); sx.closePath(); }
  // motion blur: the car moves during the exposure → average of shifted copies along its path (mostly vertical on a gate camera)
  const blurCv = document.createElement('canvas');
  function motionBlur(b, px) {
    if (!b || px < 0.6) return;
    const x0 = Math.max(0, Math.floor(b.x - px)), y0 = Math.max(0, Math.floor(b.y - px * 2)), w = Math.min(W - x0, Math.ceil(b.w + px * 2)), h = Math.min(H - y0, Math.ceil(b.h + px * 4));
    if (w <= 0 || h <= 0) return;
    blurCv.width = w; blurCv.height = h; blurCv.getContext('2d').drawImage(scene, x0, y0, w, h, 0, 0, w, h);
    const k = Math.min(10, Math.ceil(px * 1.5));
    sx.save();
    for (let i = 0; i <= k; i++) { const t = (i / k - 0.5) * px * 2; sx.globalAlpha = 1 / (i + 1); sx.drawImage(blurCv, x0 + t * 0.25, y0 + t); }
    sx.restore();
  }
  const blurPx = () => (opt.speed > 5 ? (opt.speed - 5) * 0.9 : 0);
  function postFx() {
    if (opt.light !== 'day') {
      sx.fillStyle = opt.light === 'night' ? 'rgba(2,6,23,.62)' : 'rgba(40,20,40,.28)'; sx.fillRect(0, 0, W, H);
      if (car?.plateBox) { const p = car.plateBox; drawPlate(car, p.x, p.y, p.w, p.h, opt.light === 'night' ? 0.88 : 0.95); } // IR illuminator / retro-reflective plate
    }
    if (car?.carBox) motionBlur(car.carBox, car.blur ?? blurPx());
    if (opt.noise > 0) {
      const img = sx.getImageData(0, 0, W, H), d = img.data, n = opt.noise * 2;
      let k = (Math.random() * 65536) | 0;
      for (let i = 0; i < d.length; i += 4) { const r = NOISE[k++ & 65535] * n; d[i] += r; d[i + 1] += r; d[i + 2] += r; }
      sx.putImageData(img, 0, 0);
    }
  }

  // ---------- recognition ----------
  // live: every 2nd frame while a plate is in range → tracker; when the car is gone the track is fused into one decision
  const tracker = new PlateTracker({ maxGapMs: 700 });
  let pass = null; // the car currently being tracked { truth, view, best: { score, image, dbg, r } }
  function drawHud(r, label) {
    hx.clearRect(0, 0, W, H);
    if (!r?.box) return;
    hx.strokeStyle = r.plate ? '#22c55e' : '#f59e0b'; hx.lineWidth = 3; hx.strokeRect(r.box.x0 - 4, r.box.y0 - 4, r.box.w + 8, r.box.h + 8);
    hx.fillStyle = 'rgba(0,0,0,.7)'; hx.fillRect(r.box.x0 - 4, r.box.y0 - 34, 250, 28); hx.fillStyle = '#fff'; hx.font = 'bold 16px system-ui'; hx.textAlign = 'left'; hx.textBaseline = 'middle';
    hx.fillText(label, r.box.x0 + 2, r.box.y0 - 20);
  }
  function pipelineViews(r, dbg) {
    const p1 = $('#p1', box); p1.width = 120; p1.height = 68; const p1x = p1.getContext('2d'); p1x.drawImage(dbg.frame || scene, 0, 0, 120, 68);
    if (r.box) { p1x.strokeStyle = '#ef4444'; p1x.lineWidth = 2; p1x.strokeRect(r.box.x0 / 8 - 2, r.box.y0 / 8 - 2, r.box.w / 8 + 4, r.box.h / 8 + 4); }
    drawGray($('#p2', box), dbg.gray, W, H);
    drawMask($('#p3', box), dbg.mask, W, H, dbg.box);
    drawPlateBin($('#p4', box), dbg);
  }
  async function frameStep(now) {
    const dbg = {};
    const r = GLOBAL.ready ? await anprPlus(scene, dbg) : anpr(scene, dbg);
    stats.frames++;
    const done = tracker.push(r, now);
    if (r.located) {
      const tr = tracker.tracks[tracker.tracks.length - 1];
      drawHud(r, `${r.raw || '…'}  · ${Math.round(r.confidence * 100)}% · إطار ${tr?.obs.length || 1}`);
      const score = r.confidence * (0.5 + Math.min(1, (r.sharp || 0) / 900)) * Math.min(1, r.box.w / 160);
      if (pass && (!pass.best || score > pass.best.score)) {
        const snap = document.createElement('canvas'); snap.width = 640; snap.height = 360; snap.getContext('2d').drawImage(scene, 0, 0, 640, 360);
        dbg.frame = snap;
        pass.best = { score, image: snap.toDataURL('image/jpeg', 0.72), dbg, r };
      }
    }
    return done;
  }
  // recorded video: draw the frame letterboxed (keeps the plate's shape), read every 2nd frame, one decision per tracked car
  function drawVideoFrame() {
    const vw = vid.videoWidth, vh = vid.videoHeight; if (!vw) return false;
    const k = Math.min(W / vw, H / vh), dw = vw * k, dh = vh * k;
    sx.fillStyle = '#000'; sx.fillRect(0, 0, W, H); sx.drawImage(vid, (W - dw) / 2, (H - dh) / 2, dw, dh);
    return true;
  }
  async function videoStep(now) {
    if (!pass) pass = { truth: null, view: null, best: null };
    const done = (await frameStep(now)) || [];
    for (const f of done) {
      if (f.frames < 2) continue; // a single-frame blip (sign, text) is not a car
      finishPass(pass, f); pass = { truth: null, view: null, best: null };
    }
  }
  function videoEnded() {
    const done = tracker.flush(performance.now(), true).filter((f) => f.frames >= 2);
    for (const f of done) { finishPass(pass || { truth: null, view: null, best: null }, f); pass = null; }
    const P = (window.__lastPasses || []).filter((p) => p.video);
    $('#vinfo', box).textContent = `انتهى الفيديو: ${P.length} لوحة متتبعة، ${P.filter((p) => p.plate).length} مقروءة بثقة`;
  }
  async function playVideo(src, name) {
    stream?.getTracks().forEach((t) => t.stop()); stream = null;
    vid.srcObject = null; vid.crossOrigin = /^https?:/.test(src) ? 'anonymous' : null; vid.src = src; vid.loop = false;
    tracker.flush(0, true); pass = null; hx.clearRect(0, 0, W, H);
    $('#vinfo', box).textContent = 'يحمّل… ' + (name || '');
    try { await vid.play(); $('#vinfo', box).textContent = 'يقرأ: ' + (name || decodeURIComponent(src.split('/').pop().split('?')[0])); }
    catch (e) { toast('تعذر تشغيل الفيديو: ' + e.message, 'err'); }
  }
  /** one car finished its pass → fused decision, direction from motion, optional send to the server */
  async function finishPass(p, fused) {
    if (!fused || !p) return;
    window.__lastPasses = [...(window.__lastPasses || []).slice(-59), { video: opt.src === 'video', view: p.view, truth: p.truth, plate: fused.plate, motion: fused.motion, widths: fused.widths, span: fused.span, agree: fused.agree, cands: fused.candidates, conf: fused.confidence, margin: fused.margin, raw: fused.raw }];
    if (p.best) pipelineViews(p.best.r, p.best.dbg);
    const truth = p.truth;
    const dir = $('#autodir', box).checked && fused.motion !== 'unknown' && fused.motion !== 'static' ? (fused.motion === 'approaching' ? $('#approach', box).value : $('#approach', box).value === 'in' ? 'out' : 'in') : null;
    $('#p5', box).innerHTML = String(fused.plate ? html`<span class="${truth && fused.plate !== truth ? 'c-bad' : 'c-good'}">${fused.plate}</span>` : html`<span class="c-warn">غير مقروءة</span>`);
    const image = p.best?.image;
    let server = null;
    if ($('#send', box).checked && $('#dev', box).value && image) {
      try {
        server = await api('/cameras/detect', { method: 'POST', body: { device_id: Number($('#dev', box).value), plate: fused.plate, confidence: fused.confidence, engine: 'edge-ocr', image, truth_plate: truth || undefined, verify: $('#verify', box).checked ? undefined : false, direction: dir || undefined, vehicle: { view: fused.view, motion: fused.motion, frames: fused.frames } } });
      } catch (e) { errToast(e); }
    }
    record({ final: server?.read?.plate ?? fused.plate, engine: server?.read?.engine || 'edge-ocr', conf: server?.read?.confidence ?? fused.confidence, truth, image, ms: null, fused, dir, server, view: p.view });
  }
  function record({ final, engine, conf, truth, image, ms, fused, dir, server, view }) {
    stats.n++;
    if (!final) stats.unread++;
    if (truth) { stats.judged++; if (final === truth) stats.ok++; }
    if (fused && view) { stats.dirJudged++; if ((view === 'front' && fused.motion === 'approaching') || (view === 'rear' && fused.motion === 'receding')) stats.dirOk++; }
    renderStats();
    const list = $('#reads', box);
    if (stats.n === 1) list.innerHTML = '';
    const mot = fused ? { approaching: 'مقتربة · نمرة أمامية', receding: 'مبتعدة · نمرة خلفية', static: 'واقفة', unknown: '—' }[fused.motion] : null;
    list.insertAdjacentHTML('afterbegin', String(html`<div class="read-row">${image ? html`<img src="${image}" alt="">` : ''}
      <div><div class="row" style="gap:6px">${final ? plateTag(final) : html`<span class="badge warn">غير مقروءة</span>`}${truth ? (final === truth ? html`<span class="c-good b">✓</span>` : html`<span class="c-bad b">✗ ${truth}</span>`) : ''}${dir ? html`<span class="badge ${dir === 'in' ? 'ok' : ''}">${dir === 'in' ? 'دخول' : 'خروج'}</span>` : ''}</div>
        <div class="xs muted mt-s">${(engine === 'ai-vision' || engine === 'claude-vision') ? 'رؤية الراشد AI' : 'المحرك المحلي'} · ثقة ${Math.round((conf || 0) * 100)}%${fused ? ` · ${fused.frames} إطار (${fused.agree} متفق) · ${mot}` : ''}${ms != null ? ` · ${ms}ms` : ''} · ${ftime(new Date())}</div></div>
      <div>${server?.visit?.invoice_id ? html`<a class="btn xs" href="#/job/${server.visit.invoice_id}">أمر العمل</a>` : ''}</div></div>`));
    while (list.children.length > 40) list.lastChild.remove();
  }
  // real camera: one manual snapshot (no motion available)
  async function process(truth) {
    const dbg = {};
    const r = GLOBAL.ready ? await anprPlus(scene, dbg) : anpr(scene, dbg);
    stats.ms.push(r.ms);
    pipelineViews(r, dbg);
    $('#p5', box).innerHTML = String(r.plate ? html`<span class="${truth && r.plate !== truth ? 'c-bad' : 'c-good'}">${r.plate}</span>` : html`<span class="c-warn">غير مقروءة</span>`);
    drawHud(r, `${r.plate || r.raw || 'غير مقروءة'} · ${Math.round(r.confidence * 100)}%`);
    const snap = document.createElement('canvas'); snap.width = 640; snap.height = 360; snap.getContext('2d').drawImage(scene, 0, 0, 640, 360);
    const image = snap.toDataURL('image/jpeg', 0.72);
    let server = null;
    if ($('#send', box).checked && $('#dev', box).value) {
      try {
        server = await api('/cameras/detect', { method: 'POST', body: { device_id: Number($('#dev', box).value), plate: r.plate, confidence: r.confidence, engine: 'edge-ocr', image, truth_plate: truth || undefined, verify: opt.src === 'cam' ? true : $('#verify', box).checked ? undefined : false } });
      } catch (e) { errToast(e); }
    }
    record({ final: server?.read?.plate ?? r.plate, engine: server?.read?.engine || 'edge-ocr', conf: server?.read?.confidence ?? r.confidence, truth, image, ms: r.ms, server });
  }
  function renderStats() {
    $('#sN', box).textContent = int(stats.n);
    $('#sA', box).textContent = stats.judged ? pct((stats.ok / stats.judged) * 100) : '—';
    $('#sU', box).textContent = int(stats.unread);
    $('#sD', box).textContent = stats.dirJudged ? pct((stats.dirOk / stats.dirJudged) * 100) : '—';
  }

  // ---------- loop ----------
  let lastT = 0, benching = false, frameNo = 0, busy = false;
  function tick(now) {
    if (!alive()) { stop(); return; }
    raf = requestAnimationFrame(tick);
    if (opt.paused || benching) { lastT = now; return; }
    frames++;
    if (now - lastFps > 1000) { $('#fps', box).textContent = `${frames} fps`; frames = 0; lastFps = now; }
    if (opt.src === 'cam') { if (vid.readyState >= 2) sx.drawImage(vid, 0, 0, W, H); return; }
    if (opt.src === 'video') { if (vid.readyState >= 2 && !vid.paused && drawVideoFrame() && (frameNo++ & 1) === 0 && !busy) { busy = true; videoStep(now).finally(() => { busy = false; }); } return; }
    background();
    if (!car && now > gapUntil) { spawn(); pass = { truth: car.plate, view: car.view, best: null }; }
    const dt = Math.min(250, lastT ? now - lastT : 16.7); lastT = now;
    if (car) {
      const k = Math.pow(1 + 0.004 * opt.speed, dt / 16.7);
      car.s = car.view === 'rear' ? car.s / k : car.s * k;
      drawCar(car);
    }
    postFx();
    const pb = car?.plateBox;
    if (car && pb.w >= 48 && pb.w <= 270 && pb.y + pb.h < H - 4 && (frameNo++ & 1) === 0 && !busy) { busy = true; frameStep(now).finally(() => { busy = false; }); }
    if (car && (car.view === 'rear' ? car.s < 0.3 : car.s > 1.75)) {
      const done = tracker.flush(now, true), p = pass;
      car = null; pass = null;
      finishPass(p, done.sort((a, b) => b.frames - a.frames)[0]);
      gapUntil = now + rnd(400, 2200) * (11 - opt.speed) / 5; setTimeout(() => hx.clearRect(0, 0, W, H), 600);
    }
  }
  function stop() { cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()); }
  raf = requestAnimationFrame(tick);

  // ---------- controls ----------
  on(box, 'click', '#light button', (e, b) => { opt.light = b.dataset.v; $$('#light button', box).forEach((x) => x.classList.toggle('on', x === b)); });
  on(box, 'click', '#view button', (e, b) => { opt.view = b.dataset.v; $$('#view button', box).forEach((x) => x.classList.toggle('on', x === b)); });
  for (const k of ['noise', 'dirt', 'speed']) $('#' + k, box).addEventListener('input', (e) => (opt[k] = Number(e.target.value)));
  on(box, 'click', '#pause', (e, b) => { opt.paused = !opt.paused; b.innerHTML = String(opt.paused ? html`${icon('play', 'sm')} تشغيل` : html`${icon('stop', 'sm')} إيقاف`); });
  on(box, 'click', '#src button', async (e, b) => {
    const v = b.dataset.v;
    if (v === 'cam') {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'environment' }, audio: false });
        vid.srcObject = stream; await vid.play();
      } catch (err) { return toast('تعذر فتح الكاميرا: ' + err.message, 'err'); }
      $('#verify', box).checked = !$('#verify', box).disabled;
      $('#send', box).checked = !$('#send', box).disabled; // a real camera reports real cars
      toast('وضع الكاميرا الحقيقية: وجّه الكاميرا للوحة واضغط "التقاط وقراءة". للوحات الحقيقية تُستخدم رؤية الراشد AI للقراءة النهائية.');
    } else if (v === 'video') { $('#send', box).checked = false; }
    else { stream?.getTracks().forEach((t) => t.stop()); stream = null; vid.pause(); $('#send', box).checked = false; } // simulated cars stay out of the books by default
    opt.src = v; car = null; pass = null; tracker.flush(0, true); hx.clearRect(0, 0, W, H);
    $$('#src button', box).forEach((x) => x.classList.toggle('on', x === b));
    $('#snap', box).hidden = v !== 'cam';
    $('#vrow', box).hidden = v !== 'video';
    $('#srcLbl', box).textContent = { cam: 'كاميرا حقيقية', video: 'فيديو', sim: 'محاكي' }[v];
  });
  on(box, 'click', '#snap', () => process(null));
  $('#vfile', box).addEventListener('change', (e) => { const file = e.target.files[0]; if (file) playVideo(URL.createObjectURL(file), file.name); });
  on(box, 'click', '#vload', () => { const u = $('#vurl', box).value.trim(); if (/^https?:\/\//.test(u)) playVideo(u); else toast('ضع رابطاً مباشراً لملف فيديو', 'err'); });
  vid.addEventListener('ended', () => { if (opt.src === 'video') videoEnded(); });
  window.__playVideo = playVideo;

  // ---------- accuracy benchmark (no network): hard conditions, trained network vs the old template matcher ----------
  // single-frame rows: one frame at the trigger point. Tracked rows: the whole pass at 15 processed frames/s, fused.
  const CONDS = [
    { key: 'day', label: 'نهار — نمرة أمامية', light: 'day' },
    { key: 'night', label: 'ليل (IR)', light: 'night' },
    { key: 'motion', label: 'سيارة مسرعة (ضبابية حركة)', light: 'day', blur: [2.5, 4.5] },
    { key: 'small', label: 'نمرة بعيدة/صغيرة', light: 'dusk', width: [95, 130] },
    { key: 'font', label: 'خط لم يتدرب عليه النموذج', light: 'day', holdout: true },
    { key: 'rear', label: 'نمرة خلفية — سيارة مبتعدة (تتبع)', view: 'rear', tracked: true },
    { key: 'pass', label: 'مرور كامل مع تتبع متعدد الإطارات', view: 'front', tracked: true, blur: [0, 3.5] },
  ];
  async function bench(n = 40, { conds = CONDS.map((c) => c.key), engines = ['model', 'templates'] } = {}) {
    await loadModel();
    if (engines.includes('global') && !(await loadGlobal())) engines = engines.filter((e) => e !== 'global');
    const saved = { light: opt.light, view: opt.view };
    const wasPaused = opt.paused; opt.paused = true; benching = true; car = null; pass = null;
    const res = [];
    const lights = ['day', 'dusk', 'night'];
    for (const c of CONDS.filter((x) => conds.includes(x.key))) {
      const row = { key: c.key, label: c.label, n, tracked: !!c.tracked, by: {} };
      // same cars for both engines → a fair comparison
      const cars = Array.from({ length: n }, () => ({ plate: randomPlate(), light: c.light || pick(lights), view: c.view || 'front', format: c.view === 'rear' && Math.random() < 0.3 ? 'square' : 'long',
        font: c.holdout ? holdoutFont : pick(simFonts), width: c.width ? rnd(...c.width) : rnd(175, 200), blur: c.blur ? rnd(...c.blur) : 0, dirtSeed: Math.random() }));
      for (const eng of engines) {
        MODEL.enabled = eng !== 'templates';
        let ok = 0, unread = 0, wrong = 0, ms = 0, frames = 0, dirOk = 0; const wrongs = [];
        for (let i = 0; i < n; i++) {
          const cc = cars[i];
          opt.light = cc.light;
          spawn({ plate: cc.plate, view: cc.view, format: cc.format, font: cc.font });
          car.smudges = cc.dirtSeed * 100 < opt.dirt ? car.smudges : [];
          car.blur = cc.blur;
          let read;
          if (!c.tracked || eng === 'templates') {
            // single frame at the trigger point (the old engine had no tracking)
            car.s = cc.width / (cc.format === 'square' ? 100 : 170);
            background(); drawCar(car); postFx();
            const r = eng === 'global' ? await anprPlus(scene, {}) : anpr(scene, {}); ms += r.ms; frames++;
            read = r.plate;
          } else {
            const tr = new PlateTracker({ maxGapMs: 1e9 });
            let t = 0;
            for (let s = cc.view === 'rear' ? 1.45 : 0.5; cc.view === 'rear' ? s > 0.42 : s < 1.25; s = cc.view === 'rear' ? s / 1.07 : s * 1.07) {
              car.s = s; background(); drawCar(car); postFx();
              const r = eng === 'global' ? await anprPlus(scene, {}) : anpr(scene, {}); ms += r.ms; frames++;
              tr.push(r, t); t += 66;
            }
            const f = tr.flush(t, true).sort((a, b) => b.frames - a.frames)[0];
            read = f?.plate || null;
            if (f && ((cc.view === 'front' && f.motion === 'approaching') || (cc.view === 'rear' && f.motion === 'receding'))) dirOk++;
          }
          if (!read) unread++; else if (read === cc.plate) ok++; else { wrong++; wrongs.push({ truth: cc.plate, read, font: cc.font, light: cc.light, format: cc.format }); }
          if (i % 4 === 3) await new Promise((z) => setTimeout(z, 0));
        }
        row.by[eng] = { ok, unread, wrong, acc: (ok / n) * 100, msPerFrame: ms / Math.max(1, frames), frames: frames / n, dir: c.tracked && eng !== 'templates' ? (dirOk / n) * 100 : null, wrongs };
      }
      res.push(row);
    }
    MODEL.enabled = true;
    Object.assign(opt, saved); car = null; opt.paused = wasPaused; benching = false;
    background(); postFx(); hx.clearRect(0, 0, W, H);
    return res;
  }
  window.__anprBench = bench;
  // diagnostics: render one car exactly like the benchmark and return the engine's internals
  window.__anprRender = (cc) => {
    opt.paused = true; benching = true; opt.light = cc.light || 'day';
    spawn({ plate: cc.plate, view: cc.view || 'front', format: cc.format || 'long', font: cc.font || 'Arial' }); if (!cc.dirt) car.smudges = []; else if (!car.smudges.length) car.smudges = Array.from({ length: 3 }, () => ({ x: rnd(0.15, 0.95), y: rnd(0.1, 0.9), r: rnd(0.05, 0.14), a: rnd(0.25, 0.75) })); car.blur = cc.blur || 0;
    car.s = (cc.width || 185) / (cc.format === 'square' ? 100 : 170); background(); drawCar(car); postFx();
    const dbg = {}; const r = anpr(scene, dbg);
    if (cc.show) { pipelineViews(r, dbg); drawHud(r, r.raw || ''); }
    const out = { plate: r.plate, raw: r.raw, reasons: r.reasons, conf: r.confidence, geo: dbg.geo, box: r.box && { w: r.box.w, h: r.box.h, sq: r.box.square }, dash: dbg.dash && { x0: dbg.dash.x0, x1: dbg.dash.x1, w: dbg.dash.w, h: dbg.dash.h }, chars: (dbg.boxes || []).map((b) => `${b.ch}@${b.x0}-${b.x1} h${b.h} c${b.conf.toFixed(2)} j${b.junk.toFixed(2)}`), W: dbg.plate?.W };
    if (!cc.keep) { benching = false; opt.paused = false; car = null; }
    return out;
  };
  on(box, 'click', '#bench', async (e, b) => {
    b.disabled = true;
    const n = 30;
    $('#benchOut', box).innerHTML = `<div class="small muted">جاري اختبار ${CONDS.length * n} سيارة بثلاث محركات… (المحرك العالمي أبطأ، عدة دقائق)</div>`;
    const r = await bench(n, { engines: ['templates', 'model', 'global'] });
    const hasG = r.some((x) => x.by.global);
    b.disabled = false;
    const cls = (a) => (a >= 95 ? 'c-good' : a >= 85 ? 'c-warn' : 'c-bad');
    $('#benchOut', box).innerHTML = String(html`<table class="tbl"><thead><tr><th>الحالة</th><th class="n">قبل (قوالب)</th><th class="n">بعد (نموذج مدرّب${r.some((x) => x.tracked) ? ' + تتبع' : ''})</th>${hasG ? html`<th class="n">عالمي + محلي (محركان متفقان)</th>` : ''}<th class="n">خطأ</th><th class="n">الاتجاه</th></tr></thead><tbody>
      ${r.map((x) => html`<tr><td>${x.label}</td><td class="n ${cls(x.by.templates.acc)}">${pct(x.by.templates.acc)}</td><td class="n b ${cls(x.by.model.acc)}">${pct(x.by.model.acc)}</td>${x.by.global ? html`<td class="n b ${cls(x.by.global.acc)}">${pct(x.by.global.acc)}</td>` : ''}<td class="n ${x.by.model.wrong + (x.by.global?.wrong || 0) ? 'c-bad' : ''}">${x.by.model.wrong + (x.by.global?.wrong || 0)}</td><td class="n">${x.by.model.dir != null ? pct(x.by.model.dir) : '—'}</td></tr>`)}</tbody></table>
      <div class="xs muted mt-s">${n} سيارة لكل حالة، نفس السيارات لكل المحركات. "قبل" = المطابقة بالقوالب على إطار واحد. "عالمي" = كاشف YOLOv9 + قارئ fast-plate-ocr المدرّبان على نمر حقيقية من 66 دولة، ولا تُقبل القراءة من إطار واحد إلا إذا اتفق المحركان. غير المقروءة لا تفتح أمر عمل بالخطأ — تُراجع أو يقرأها رؤية الراشد AI.</div>`);
  });
}
