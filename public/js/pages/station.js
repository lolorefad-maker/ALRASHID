// Smart camera station: live entrance camera (simulator or a real webcam) + on-device ANPR + optional Claude Vision double-check
import { api, html, icon, $, $$, on, int, pct, plate as plateTag, state, can, toast, errToast, ftime, esc } from '../lib.js';
import { anpr, drawGray, drawMask, drawPlateBin, PLATE_FONT } from '../cv.js';

const W = 960, H = 540;
const COLORS = ['#f8fafc', '#111827', '#9ca3af', '#4b5563', '#b91c1c', '#1d4ed8', '#1e3a8a', '#a16207', '#065f46', '#e5e7eb'];
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const NOISE = Float32Array.from({ length: 1 << 16 }, () => Math.random() - 0.5);
// realistic Jordanian mix: mostly 2-digit code + 5 digits, some 1-digit codes and 4-digit numbers
const randomPlate = () => `${Math.random() < 0.15 ? Math.floor(rnd(1, 10)) : Math.floor(rnd(10, 51))}-${Math.random() < 0.1 ? Math.floor(rnd(1000, 9999)) : Math.floor(rnd(10000, 99999))}`;

export async function stationTab(el, head, setSub) {
  const [devices, acc, vehicles] = await Promise.all([api('/cameras/devices'), api('/cameras/accuracy'), can('customers.manage') ? api('/vehicles') : Promise.resolve([])]);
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
            <div class="seg" id="src"><button data-v="sim" class="on">${icon('camera', 'sm')} محاكي المدخل</button><button data-v="cam">${icon('eye', 'sm')} كاميرا حقيقية</button></div>
            <div class="seg" id="light"><button data-v="day" class="on">نهار</button><button data-v="dusk">مغيب</button><button data-v="night">ليل (IR)</button></div>
            <label class="small row" style="gap:6px">تشويش <input type="range" id="noise" min="0" max="40" value="10" style="width:90px"></label>
            <label class="small row" style="gap:6px">اتساخ اللوحات <input type="range" id="dirt" min="0" max="100" value="15" style="width:90px"></label>
            <label class="small row" style="gap:6px">حركة السيارات <input type="range" id="speed" min="1" max="10" value="5" style="width:90px"></label>
            <span class="grow"></span>
            <button class="btn sm" id="pause">${icon('stop', 'sm')} إيقاف</button>
            <button class="btn sm primary" id="snap" hidden>${icon('camera', 'sm')} التقاط وقراءة</button>
          </div>
          <div class="row wrap mt-s small">
            <label class="check"><input type="checkbox" id="send" ${inDevices.length && can('cameras.manage') ? '' : 'disabled'}> إرسال القراءات للنظام (فتح أوامر عمل تلقائياً)</label><span class="xs muted" id="sendHint">المحاكي للتجربة فقط — سياراته لا تدخل سجلات المركز إلا إذا فعّلت الإرسال</span>
            <select class="input" id="dev" style="width:220px;height:32px">${inDevices.map((d) => html`<option value="${d.id}">${d.name}</option>`)}</select>
            <label class="check"><input type="checkbox" id="verify" ${acc.vision ? 'checked' : 'disabled'}> تحقق مزدوج بـ Claude Vision عند ضعف الثقة ${acc.vision ? '' : html`<span class="faint">(أضف مفتاح Claude)</span>`}</label>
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
          <div class="card kpi" style="padding:12px"><div class="lbl">زمن المعالجة</div><div class="val" id="sT">—</div></div>
          <div class="card kpi" style="padding:12px"><div class="lbl">غير مقروءة</div><div class="val" id="sU">0</div></div>
        </div>
        <div class="card"><div class="card-h"><h3>القراءات</h3><span class="grow"></span><span class="xs muted">الصحيح ✓ يقارن مع اللوحة الحقيقية في المحاكي</span></div><div class="card-b reads" id="reads"><div class="muted small">بانتظار أول سيارة…</div></div></div>
        <div class="card pad"><div class="row"><b class="small grow">اختبار دقة المحرك</b><button class="btn sm primary" id="bench">${icon('gauge', 'sm')} اختبار 180 سيارة</button></div><div id="benchOut" class="mt-s"><div class="xs muted">يولّد سيارات بلوحات عشوائية في النهار والمغيب والليل ويقيس نسبة القراءة الصحيحة.</div></div></div>
        <div class="card pad small"><b>دقة المحرك آخر 30 يوم (من الخادم)</b>
          <div id="srvAcc" class="col mt-s" style="gap:4px">${acc.engines.length ? acc.engines.map((e) => html`<div class="row"><span class="grow">${e.engine}</span><span class="muted">${e.total} قراءة</span><b>${pct(e.accuracy)}</b></div>`) : html`<span class="muted">لا توجد قراءات مقيّمة بعد</span>`}</div>
          <div class="xs muted mt-s">في الكاميرات الحقيقية، أي قراءة خاطئة يصححها المراجع من صفحة المطابقة فتدخل في حساب الدقة.</div></div>
      </div>
    </div></div>`);

  const box = $('#st', el);
  const scene = $('#scene', box), hud = $('#hud', box), vid = $('#vid', box);
  const sx = scene.getContext('2d', { willReadFrequently: true }), hx = hud.getContext('2d');
  const opt = { src: 'sim', light: 'day', noise: 10, dirt: 15, speed: 5, paused: false };
  const stats = { n: 0, ok: 0, judged: 0, unread: 0, ms: [] };
  let car = null, gapUntil = 0, stream = null, raf = 0, frames = 0, lastFps = performance.now();
  const alive = () => document.body.contains(scene);

  // ---------- scene rendering ----------
  function spawn() {
    const plate = known.length && Math.random() < 0.65 ? pick(known) : randomPlate();
    const dirty = Math.random() * 100 < opt.dirt;
    car = { plate, color: pick(COLORS), x: W / 2 + rnd(-60, 60), s: 0.28, captured: false, suv: Math.random() < 0.35,
      smudges: dirty ? Array.from({ length: Math.floor(rnd(2, 6)) }, () => ({ x: rnd(0.15, 0.95), y: rnd(0.1, 0.9), r: rnd(0.05, 0.14), a: rnd(0.25, 0.75) })) : [] };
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
    const cx = c.x, by = 215 + (H - 150) * Math.min(1.1, (s - 0.28) / 1.6) + ch * 0.12; // bottom of car (plate stays in frame through the capture window)
    const x0 = cx - cw / 2, y0 = by - ch;
    if (opt.speed > 6) sx.filter = `blur(${((opt.speed - 6) * 0.35).toFixed(2)}px)`;
    // shadow
    sx.fillStyle = 'rgba(0,0,0,.35)'; sx.beginPath(); sx.ellipse(cx, by + 4 * s, cw * 0.55, 14 * s, 0, 0, Math.PI * 2); sx.fill();
    // body
    sx.fillStyle = c.color;
    rr(x0, y0 + ch * 0.32, cw, ch * 0.68, 22 * s); sx.fill();
    sx.beginPath(); sx.moveTo(x0 + cw * 0.14, y0 + ch * 0.34); sx.lineTo(x0 + cw * 0.24, y0); sx.lineTo(x0 + cw * 0.76, y0); sx.lineTo(x0 + cw * 0.86, y0 + ch * 0.34); sx.closePath(); sx.fill();
    // windshield
    sx.fillStyle = '#1e293b'; sx.beginPath(); sx.moveTo(x0 + cw * 0.2, y0 + ch * 0.31); sx.lineTo(x0 + cw * 0.27, y0 + ch * 0.06); sx.lineTo(x0 + cw * 0.73, y0 + ch * 0.06); sx.lineTo(x0 + cw * 0.8, y0 + ch * 0.31); sx.closePath(); sx.fill();
    // grille, lights
    sx.fillStyle = '#111827'; rr(x0 + cw * 0.3, y0 + ch * 0.45, cw * 0.4, ch * 0.13, 6 * s); sx.fill();
    const lightOn = opt.light !== 'day';
    sx.fillStyle = lightOn ? '#fff7cc' : '#e5e7eb';
    sx.beginPath(); sx.ellipse(x0 + cw * 0.15, y0 + ch * 0.5, cw * 0.09, ch * 0.06, 0, 0, Math.PI * 2); sx.fill();
    sx.beginPath(); sx.ellipse(x0 + cw * 0.85, y0 + ch * 0.5, cw * 0.09, ch * 0.06, 0, 0, Math.PI * 2); sx.fill();
    // tyres
    sx.fillStyle = '#0b0b0b'; sx.fillRect(x0 + cw * 0.06, by - ch * 0.08, cw * 0.14, ch * 0.12); sx.fillRect(x0 + cw * 0.8, by - ch * 0.08, cw * 0.14, ch * 0.12);
    sx.filter = 'none';
    // plate
    const pw = 170 * s, ph = pw / 4.3, px = cx - pw / 2, py = y0 + ch * 0.68;
    c.plateBox = { x: px, y: py, w: pw, h: ph };
    drawPlate(c, px, py, pw, ph, 1);
    if (opt.speed > 6) { sx.filter = 'none'; }
  }
  function drawPlate(c, px, py, pw, ph, alpha) {
    sx.save(); sx.globalAlpha = alpha;
    sx.fillStyle = '#ffffff'; sx.fillRect(px, py, pw, ph);
    sx.lineWidth = Math.max(2, ph * 0.08); sx.strokeStyle = '#111'; sx.strokeRect(px, py, pw, ph);
    // country section
    sx.fillStyle = '#111'; sx.fillRect(px + pw * 0.15, py + ph * 0.12, Math.max(1, ph * 0.04), ph * 0.76);
    sx.font = `bold ${Math.max(4, ph * 0.22)}px Arial`; sx.textAlign = 'center'; sx.textBaseline = 'middle';
    sx.fillText('JOR', px + pw * 0.075, py + ph * 0.36); sx.fillText('الأردن', px + pw * 0.075, py + ph * 0.66);
    // number
    const size = ph * 0.78;
    sx.font = PLATE_FONT.replace('52px', `${size.toFixed(1)}px`);
    sx.fillText(c.plate, px + pw * 0.58, py + ph * 0.54);
    for (const m of c.smudges) { sx.fillStyle = `rgba(70,55,35,${m.a})`; sx.beginPath(); sx.ellipse(px + pw * m.x, py + ph * m.y, pw * m.r, ph * m.r * 2.2, 0.4, 0, Math.PI * 2); sx.fill(); }
    sx.restore();
  }
  function rr(x, y, w, h, r) { sx.beginPath(); sx.moveTo(x + r, y); sx.arcTo(x + w, y, x + w, y + h, r); sx.arcTo(x + w, y + h, x, y + h, r); sx.arcTo(x, y + h, x, y, r); sx.arcTo(x, y, x + w, y, r); sx.closePath(); }
  function postFx() {
    if (opt.light !== 'day') {
      sx.fillStyle = opt.light === 'night' ? 'rgba(2,6,23,.62)' : 'rgba(40,20,40,.28)'; sx.fillRect(0, 0, W, H);
      if (car?.plateBox) { const p = car.plateBox; drawPlate(car, p.x, p.y, p.w, p.h, opt.light === 'night' ? 0.88 : 0.95); } // IR illuminator / retro-reflective plate
    }
    if (opt.noise > 0) {
      const img = sx.getImageData(0, 0, W, H), d = img.data, n = opt.noise * 2;
      let k = (Math.random() * 65536) | 0;
      for (let i = 0; i < d.length; i += 4) { const r = NOISE[k++ & 65535] * n; d[i] += r; d[i + 1] += r; d[i + 2] += r; }
      sx.putImageData(img, 0, 0);
    }
  }

  // ---------- recognition ----------
  async function process(truth) {
    const dbg = {};
    const r = anpr(scene, dbg);
    stats.ms.push(r.ms);
    // pipeline visuals
    const p1 = $('#p1', box); p1.width = 120; p1.height = 68; const p1x = p1.getContext('2d'); p1x.drawImage(scene, 0, 0, 120, 68); if (r.box) { p1x.strokeStyle = '#ef4444'; p1x.lineWidth = 2; p1x.strokeRect(r.box.x0 / 8 - 18, r.box.y0 / 8 - 22, r.box.w / 8 + 36, r.box.h / 8 + 30); }
    drawGray($('#p2', box), dbg.gray, W, H);
    drawMask($('#p3', box), dbg.mask, W, H, dbg.box);
    drawPlateBin($('#p4', box), dbg);
    $('#p5', box).innerHTML = String(r.plate ? html`<span class="${truth && r.plate !== truth ? 'c-bad' : 'c-good'}">${r.plate}</span>` : html`<span class="c-warn">غير مقروءة</span>`);
    // hud box
    hx.clearRect(0, 0, W, H);
    if (r.box) { hx.strokeStyle = r.plate ? '#22c55e' : '#f59e0b'; hx.lineWidth = 3; hx.strokeRect(r.box.x0 - 4, r.box.y0 - 4, r.box.w + 8, r.box.h + 8); hx.fillStyle = 'rgba(0,0,0,.7)'; hx.fillRect(r.box.x0 - 4, r.box.y0 - 34, 210, 28); hx.fillStyle = '#fff'; hx.font = 'bold 16px Arial'; hx.textAlign = 'left'; hx.fillText(`${r.plate || '??'}  ${Math.round(r.confidence * 100)}%  ${r.ms}ms`, r.box.x0, r.box.y0 - 15); }
    // snapshot (downscaled jpeg)
    const snap = document.createElement('canvas'); snap.width = 640; snap.height = 360; snap.getContext('2d').drawImage(scene, 0, 0, 640, 360);
    const image = snap.toDataURL('image/jpeg', 0.72);
    let server = null;
    if ($('#send', box).checked && $('#dev', box).value) {
      try {
        server = await api('/cameras/detect', { method: 'POST', body: { device_id: Number($('#dev', box).value), plate: r.plate, confidence: r.confidence, engine: 'edge-ocr', image, truth_plate: truth || undefined, verify: opt.src === 'cam' ? true : $('#verify', box).checked ? undefined : false } });
      } catch (e) { errToast(e); }
    }
    const final = server?.read?.plate ?? r.plate;
    const engine = server?.read?.engine || 'edge-ocr';
    stats.n++;
    if (!final) stats.unread++;
    if (truth) { stats.judged++; if (final === truth) stats.ok++; }
    renderStats();
    const list = $('#reads', box);
    if (stats.n === 1) list.innerHTML = '';
    list.insertAdjacentHTML('afterbegin', String(html`<div class="read-row"><img src="${image}" alt="">
      <div><div class="row" style="gap:6px">${final ? plateTag(final) : html`<span class="badge warn">غير مقروءة</span>`}${truth ? (final === truth ? html`<span class="c-good b">✓</span>` : html`<span class="c-bad b">✗ ${truth}</span>`) : ''}</div>
        <div class="xs muted mt-s">${engine === 'claude-vision' ? 'Claude Vision' : 'المحرك المحلي'} · ثقة ${Math.round((server?.read?.confidence ?? r.confidence) * 100)}% · ${r.ms}ms · ${ftime(new Date())}</div></div>
      <div>${server?.visit?.invoice_id ? html`<a class="btn xs" href="#/job/${server.visit.invoice_id}">أمر العمل</a>` : ''}</div></div>`));
    while (list.children.length > 40) list.lastChild.remove();
  }
  function renderStats() {
    $('#sN', box).textContent = int(stats.n);
    $('#sA', box).textContent = stats.judged ? pct((stats.ok / stats.judged) * 100) : '—';
    $('#sU', box).textContent = int(stats.unread);
    const avg = stats.ms.reduce((a, b) => a + b, 0) / (stats.ms.length || 1);
    $('#sT', box).textContent = stats.ms.length ? `${avg.toFixed(0)}ms` : '—';
  }

  // ---------- loop ----------
  let busy = false, lastT = 0, benching = false;
  function tick(now) {
    if (!alive()) { stop(); return; }
    raf = requestAnimationFrame(tick);
    if (opt.paused || benching) { lastT = now; return; }
    frames++;
    if (now - lastFps > 1000) { $('#fps', box).textContent = `${frames} fps`; frames = 0; lastFps = now; }
    if (opt.src === 'cam') { if (vid.readyState >= 2) sx.drawImage(vid, 0, 0, W, H); return; }
    background();
    if (!car && now > gapUntil) spawn();
    const dt = Math.min(250, lastT ? now - lastT : 16.7); lastT = now;
    if (car) {
      car.s *= Math.pow(1 + 0.004 * opt.speed, dt / 16.7);
      drawCar(car);
    }
    postFx();
    const pb = car?.plateBox;
    if (car && !car.captured && pb.w >= 178 && pb.y + pb.h < H - 4 && !busy) {
      car.captured = true; busy = true;
      process(car.plate).finally(() => { busy = false; });
    }
    if (car && car.s > 1.75) { car = null; gapUntil = now + rnd(400, 2200) * (11 - opt.speed) / 5; setTimeout(() => hx.clearRect(0, 0, W, H), 600); }
  }
  function stop() { cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()); }
  raf = requestAnimationFrame(tick);

  // ---------- controls ----------
  on(box, 'click', '#light button', (e, b) => { opt.light = b.dataset.v; $$('#light button', box).forEach((x) => x.classList.toggle('on', x === b)); });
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
      toast('وضع الكاميرا الحقيقية: وجّه الكاميرا للوحة واضغط "التقاط وقراءة". للوحات الحقيقية يُستخدم Claude Vision للقراءة النهائية.');
    } else { stream?.getTracks().forEach((t) => t.stop()); stream = null; $('#send', box).checked = false; } // simulated cars stay out of the books by default
    opt.src = v; car = null; hx.clearRect(0, 0, W, H);
    $$('#src button', box).forEach((x) => x.classList.toggle('on', x === b));
    $('#snap', box).hidden = v !== 'cam';
    $('#srcLbl', box).textContent = v === 'cam' ? 'كاميرا حقيقية' : 'محاكي';
  });
  on(box, 'click', '#snap', () => process(null));

  // ---------- accuracy benchmark: N synthetic cars per lighting condition, no network ----------
  async function bench(n = 60) {
    const saved = { ...opt, car };
    const wasPaused = opt.paused; opt.paused = true; benching = true;
    const res = [];
    for (const light of ['day', 'dusk', 'night']) {
      let okN = 0, unread = 0, wrong = 0, ms = 0; const wrongs = [];
      for (let i = 0; i < n; i++) {
        opt.light = light;
        spawn();
        car.s = rnd(1.02, 1.18); // plate width ≈ 175–200 px at trigger
        background(); drawCar(car); postFx();
        const dbg = {};
        const r = anpr(scene, dbg);
        ms += r.ms;
        if (!r.plate) unread++; else if (r.plate === car.plate) okN++; else { wrong++; wrongs.push({ truth: car.plate, read: r.plate, raw: r.raw, conf: r.confidence, min: r.minChar, geo: dbg.geo, chars: (dbg.boxes || []).map((b) => b.ch + ':' + b.conf.toFixed(2)).join(' ') }); }
        if (i % 10 === 9) await new Promise((z) => setTimeout(z, 0));
      }
      res.push({ light, n, ok: okN, unread, wrong, acc: (okN / n) * 100, ms: ms / n, wrongs });
    }
    Object.assign(opt, { light: saved.light }); car = null; opt.paused = wasPaused; benching = false;
    background(); postFx(); hx.clearRect(0, 0, W, H);
    return res;
  }
  window.__anprBench = bench;
  on(box, 'click', '#bench', async (e, b) => {
    b.disabled = true;
    $('#benchOut', box).innerHTML = '<div class="small muted">جاري اختبار المحرك على 180 سيارة…</div>';
    const r = await bench(60);
    b.disabled = false;
    const L = { day: 'نهار', dusk: 'مغيب', night: 'ليل (IR)' };
    $('#benchOut', box).innerHTML = String(html`<table class="tbl"><thead><tr><th>الإضاءة</th><th class="n">صحيح</th><th class="n">غير مقروءة</th><th class="n">خطأ</th><th class="n">الدقة</th><th class="n">زمن/سيارة</th></tr></thead><tbody>
      ${r.map((x) => html`<tr><td>${L[x.light]}</td><td class="n">${x.ok}/${x.n}</td><td class="n">${x.unread}</td><td class="n ${x.wrong ? 'c-bad' : ''}">${x.wrong}</td><td class="n b ${x.acc >= 95 ? 'c-good' : x.acc >= 85 ? 'c-warn' : 'c-bad'}">${pct(x.acc)}</td><td class="n">${x.ms.toFixed(0)}ms</td></tr>`)}</tbody></table>
      <div class="xs muted mt-s">بإعدادات التشويش (${opt.noise}) والاتساخ (${opt.dirt}%) الحالية. اللوحات غير المقروءة لا تفتح أمر عمل بالخطأ — تُحسب كدخول وتُراجع، أو يقرأها Claude Vision عند تفعيله.</div>`);
  });
}
