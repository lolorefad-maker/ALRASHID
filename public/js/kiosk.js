// Customer Self Check-in (tablet). It only knows what the server lets it know: masked plates, covered photos, car details.
// Goal: from touching the car to "done" in about 15 seconds. The screen always returns to the start by itself.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = $('#app');

// /join = the same screens on the customer's own phone (printed QR): all cars inside, loyalty points, no kiosk lock
const JOIN = location.pathname === '/join', STORE = JOIN ? 'rs-join' : 'rs-kiosk';

// ---------- the tablet's key: arrives after # once, then stays on the device ----------
const fromHash = location.hash.slice(1);
if (/^kio_[\w-]{20,}$/.test(fromHash)) { try { localStorage.setItem(STORE, fromHash); } catch {} if (!JOIN) history.replaceState(null, '', '/kiosk'); } // the printed code is public: its address may stay, so the page can be reopened
let KEY = ''; try { KEY = localStorage.getItem(STORE) || ''; } catch {} KEY ||= fromHash;
async function call(path, body) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), 12000);
  try {
    const r = await fetch('/api/public/kiosk' + path, { method: body ? 'POST' : 'GET', headers: { 'X-Kiosk-Key': KEY, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body), signal: c.signal, credentials: 'omit', cache: 'no-store' });
    net(true);
    if (path.startsWith('/photo/')) return r.ok ? r.blob() : null;
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(d.error || 'حدث خطأ — توجّه لموظف الاستقبال'); e.status = r.status; throw e; }
    return d;
  } catch (e) { if (!e.status) { net(false); throw new Error('الاتصال مقطوع — توجّه لموظف الاستقبال'); } throw e; }
  finally { clearTimeout(t); }
}
const net = (ok) => { $('#net').hidden = ok; };

// ---------- drawings ----------
const PAINT = { 'أبيض': '#EDEAE0', 'أسود': '#2B2B2E', 'فضي': '#B9BCC2', 'رمادي': '#7D8188', 'أحمر': '#A82A22', 'أزرق': '#2A4F93', 'أخضر': '#2F6B4A', 'بني': '#6B4A32', 'بيج': '#CDBB95', 'ذهبي': '#C79F3C', 'أصفر': '#D9B32C', 'برتقالي': '#CF6A24' };
const BODY = {
  sedan: 'M14 74c0-9 4-14 14-16l26-5c12-14 24-22 44-23 24-1 40 8 54 23l24 5c10 2 14 8 14 17v6H14z', small: 'M22 74c0-10 4-15 13-17l17-4c10-15 22-24 44-24 22 0 36 9 46 25l18 5c8 2 12 7 12 16v5H22z',
  suv: 'M14 72c0-10 3-17 12-19l20-4c8-15 14-26 26-27l62-1c13 0 24 12 34 28l14 4c8 2 12 9 12 19v8H14z', van: 'M12 74V34c0-8 5-13 13-13h112c9 0 16 5 23 16l14 20c8 3 14 7 14 17v6H12z', truck: 'M12 76V54h80V34c0-6 4-10 10-10h34c8 0 14 6 22 26l18 5c8 2 12 9 12 21z',
};
const drawing = (type, color) => `<svg viewBox="0 0 200 104" aria-hidden="true"><ellipse cx="100" cy="93" rx="88" ry="6" fill="#000" opacity=".45"/><path d="${BODY[type] || BODY.sedan}" fill="${PAINT[color] || '#8C7A48'}" stroke="#0A0906" stroke-width="2"/><g fill="#14120C"><circle cx="54" cy="81" r="14"/><circle cx="150" cy="81" r="14"/></g><g fill="#A89F86"><circle cx="54" cy="81" r="7"/><circle cx="150" cy="81" r="7"/></g></svg>`;
const perJod = (n) => (n === 1 ? 'نقطة' : n === 2 ? 'نقطتان' : n + ' نقاط');
const TICK = '<svg viewBox="0 0 24 24" fill="none" stroke="#1A1405" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5 10 17.5 19 7"/></svg>';
const photos = new Map(); // event id → object URL
async function fillPhotos(root = app) {
  for (const el of root.querySelectorAll('[data-photo]')) {
    const id = el.dataset.photo;
    if (!photos.has(id)) { const b = await call('/photo/' + id).catch(() => null); if (b) photos.set(id, URL.createObjectURL(b)); }
    if (photos.has(id) && el.isConnected) el.innerHTML = `<img src="${photos.get(id)}" alt="">`;
  }
  const live = new Set(S.cars.map((c) => String(c.photo)));
  for (const [id, url] of photos) if (!live.has(id) && String(S.car?.photo) !== id) { URL.revokeObjectURL(url); photos.delete(id); }
}

// ---------- state ----------
const S = { cars: [], sources: {}, idle: 45, view: 'home', car: null };
let D = {}, t0 = 0, seen = null, homeTimer = 0;
const name = (c) => [c.make, c.model].filter(Boolean).join(' ') || c.type_name || 'سيارة';
const clock = (t) => { const [h, m] = t.split(':'); return `${h % 12 || 12}:${m}`; };
const carBox = (c, extra = '') => `<div class="pic" ${c.photo ? `data-photo="${c.photo}"` : ''}>${drawing(c.type, c.color)}</div><div class="info"><b dir="auto">${esc(name(c))}</b><div class="row"><span class="plate">${esc(c.plate)}</span>${c.color ? `<span class="sub">${esc(c.color)}</span>` : ''}</div>${extra}</div>`;

function home() {
  S.view = 'home'; S.car = null; D = {}; t0 = 0; $('#idle').hidden = true; clearTimeout(homeTimer);
  $('#foot').innerHTML = `${JOIN ? '<span>سيارتك غير ظاهرة؟ موظف الاستقبال يسجلها لك.</span>' : '<button class="btn" id="manual">سيارتي غير ظاهرة</button>'}<span>${esc(S.notice || '')}</span>`;
  drawCars(); app.scrollTop = 0;
}
function drawCars() {
  const fresh = (c) => seen && !seen.has(c.id);
  app.innerHTML = S.cars.length
    ? `<h1>أهلاً وسهلاً — اضغط على سيارتك</h1><p class="lead">${JOIN && S.loyalty ? `سجّل واجمع النقاط: ${perJod(S.loyalty.per_jod)} عن كل دينار، وكل ${S.loyalty.min} نقطة خصم ${(S.loyalty.min * S.loyalty.value).toFixed(2)} د.أ` : 'التسجيل ثوانٍ فقط، وبعدها يناديك الموظف'}</p><div class="cars">${S.cars.map((c) => `<button class="car ${fresh(c) ? 'fresh' : ''}" data-car="${c.id}">${carBox(c, `<span class="sub">دخلت ${esc(clock(c.at))}${c.known ? ' · مسجّلة لدينا' : ''}</span>`)}</button>`).join('')}</div>`
    : `<div class="empty">${drawing('suv', 'ذهبي')}<h1>أهلاً وسهلاً بكم في الراشد</h1><p class="lead">${JOIN ? 'لا توجد سيارات بانتظار التسجيل الآن. إذا كانت سيارتك داخل المركز فتوجّه لموظف الاستقبال.' : 'عند دخول سيارتك ستظهر صورتها هنا'}</p></div>`;
  seen = new Set(S.cars.map((c) => c.id));
  fillPhotos();
}
async function refresh() {
  try {
    const d = await call('/state');
    const before = JSON.stringify(S.cars);
    Object.assign(S, { cars: d.cars, sources: d.sources, idle: d.idle_seconds, notice: d.notice, loyalty: d.loyalty });
    $('#branch').textContent = d.branch;
    if (S.view === 'home' && (before !== JSON.stringify(S.cars) || !app.childElementCount)) home(); else if (S.view === 'off') home();
  } catch (e) {
    if (e.status === 401 || e.status === 403) { S.view = 'off'; app.innerHTML = `<div class="center"><h1>${esc(e.message)}</h1><p class="lead">${e.status === 401 ? '' + (JOIN ? 'هذا الكود لم يعد مستخدماً — اطلب الكود الجديد من موظف الاستقبال' : 'الرابط الجديد من النظام: الاستقبال ← تابلت الزبائن') + '' : ''}</p></div>`; $('#foot').textContent = ''; } else if (!app.childElementCount) home();
  }
}

// ---------- steps ----------
const back = '<button class="btn" data-home>رجوع</button>';
function pick(c) { S.car = c; D = { visit: c.id, phone: '07', vehicle: null }; t0 = Date.now(); c.known ? welcomeBack() : phoneStep(); }
function welcomeBack() {
  S.view = 'known';
  app.innerHTML = `<div class="split"><div class="side">${carBox(S.car)}</div><div style="display:grid;gap:16px"><h1>أهلاً بعودتك!</h1><p class="lead" style="margin:0">سيارتك مسجّلة لدينا. هل ما زالت بياناتك كما هي؟</p>
    <button class="btn gold big wide" data-same>نعم، سجّل دخولي</button><button class="btn wide" data-phone>لا، تغيّر رقم هاتفي</button><p class="err" id="err"></p></div></div>`;
  $('#foot').innerHTML = back; fillPhotos();
}
function phoneStep() {
  S.view = 'phone';
  app.innerHTML = `<div class="split"><div class="side">${S.car ? carBox({ ...S.car, ...(D.vehicle || {}) }, '<button class="btn" data-edit style="min-height:52px;font-size:17px">تعديل بيانات السيارة</button>') : `<div class="info" style="padding:24px"><b>سيارتك</b><span class="plate" style="justify-self:start">${esc(D.plate)}</span></div>`}</div>
    <div><h1>رقم هاتفك</h1><div class="field on" id="ph"></div>${pad()}<button class="btn gold big wide" data-next disabled>التالي</button><p class="err" id="err"></p></div></div>`;
  $('#foot').innerHTML = back; showPhone(); fillPhotos();
}
const pad = () => `<div class="pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button data-k="${n}">${n}</button>`).join('')}<button class="k" data-k="c">مسح</button><button data-k="0">0</button><button class="k" data-k="b" aria-label="حذف رقم">⌫</button></div>`;
const goodPhone = () => /^07[789]\d{7}$/.test(D.phone);
function showPhone() {
  const p = D.phone, sp = [p.slice(0, 3), p.slice(3, 6), p.slice(6)].filter(Boolean).join(' ');
  $('#ph').innerHTML = `${sp}<i></i><span class="ph">${'·'.repeat(Math.max(0, 10 - p.length))}</span>`;
  $('[data-next]').disabled = !goodPhone();
  const bad = p.length >= 3 && !/^07[789]/.test(p); $('#err').textContent = bad ? 'الرقم يبدأ بـ 077 أو 078 أو 079' : '';
}
function plateStep() {
  S.view = 'plate'; t0 = Date.now(); D = { code: '', num: '', part: 'code', phone: '07' }; S.car = null;
  app.innerHTML = `<div class="split"><div><h1>رقم لوحة سيارتك</h1><p class="lead">الرمز على اليسار، ثم الرقم</p><div class="two"><button class="field on" data-part="code"></button><button class="field" data-part="num"></button></div></div><div>${pad()}<button class="btn gold big wide" data-plate disabled>التالي</button><p class="err" id="err"></p></div></div>`;
  $('#foot').innerHTML = back; showPlate();
}
function showPlate() {
  for (const p of ['code', 'num']) { const el = $(`[data-part=${p}]`); el.classList.toggle('on', D.part === p); el.innerHTML = (D[p] || `<span class="ph">${p === 'code' ? '12' : '34567'}</span>`) + (D.part === p ? '<i></i>' : ''); }
  $('[data-plate]').disabled = !(D.code && D.num.length >= 4);
}
function lastStep() {
  S.view = 'last';
  const agree = (k, t) => `<button class="agree" role="checkbox" aria-checked="${!!D[k]}" data-agree="${k}"><span class="box">${TICK}</span><span>${t}</span></button>`;
  app.innerHTML = `<div class="form"><div><h2>كيف تعرّفت على الراشد؟ <small>اختياري</small></h2><div class="chips">${Object.entries(S.sources).map(([k, v]) => `<button class="chip ${D.source === k ? 'on' : ''}" data-src="${k}">${esc(v)}</button>`).join('')}</div></div>
    <div><h2>الاسم <small>اختياري</small></h2><input class="text" id="nm" maxlength="60" autocomplete="off" autocapitalize="words" enterkeyhint="done" value="${esc(D.name || '')}" placeholder="اكتب اسمك"></div>
    <div>${agree('consent_reminders', 'أوافق على استلام تذكيرات الصيانة والغسيل')}${agree('consent_offers', 'أوافق على استلام العروض والخصومات')}</div>
    <button class="btn gold big wide" data-send>تأكيد التسجيل</button><p class="err" id="err" style="margin:0"></p></div>`;
  $('#foot').innerHTML = `${back}<span>الموافقة اختيارية، ويمكنك إيقاف الرسائل متى شئت.</span>`; app.scrollTop = 0;
}
const MAKES = ['Toyota', 'Hyundai', 'Kia', 'Nissan', 'Mitsubishi', 'Honda', 'Ford', 'Mercedes', 'BMW', 'Volkswagen', 'Chevrolet', 'Lexus', 'Audi', 'Mazda', 'Tesla'];
function editStep() {
  S.view = 'edit'; const v = { ...S.car, ...(D.vehicle || {}) }; D.draft = { make: v.make, model: v.model, color: v.color };
  app.innerHTML = `<div class="form"><h1>بيانات السيارة</h1><div><h2>الشركة</h2><div class="chips" dir="ltr">${MAKES.map((m) => `<button class="chip ${v.make?.toLowerCase() === m.toLowerCase() ? 'on' : ''}" data-make="${m}">${m}</button>`).join('')}</div></div>
    <div><h2>الموديل</h2><input class="text" id="md" maxlength="40" autocomplete="off" dir="auto" value="${esc(v.model || '')}" placeholder="مثال: Corolla"></div>
    <div><h2>اللون</h2><div class="chips">${Object.keys(PAINT).map((c) => `<button class="chip ${v.color === c ? 'on' : ''}" data-color="${c}">${c}</button>`).join('')}</div></div><button class="btn gold big wide" data-saveveh>حفظ</button></div>`;
  $('#foot').innerHTML = '<button class="btn" data-backphone>رجوع</button>'; app.scrollTop = 0;
}
function done(known) {
  S.view = 'done'; S.cars = S.cars.filter((c) => c.id !== D.visit);
  app.innerHTML = `<div class="center"><div class="tick">${TICK}</div><h1>${known ? 'أهلاً بعودتك — تم تسجيل دخولك' : 'تم التسجيل — شكراً لك'}</h1><p class="lead">تفضّل بالجلوس، سيناديك موظف الاستقبال بعد قليل</p><div class="bar"><i></i></div><button class="btn" data-home>إنهاء</button></div>`;
  $('#foot').textContent = ''; D = {}; S.car = null;
  homeTimer = setTimeout(() => { home(); refresh(); }, 7000);
}
// ---------- the phone keeps following its registration until reception confirms it ----------
const claim = () => { try { const c = JSON.parse(localStorage.getItem('rs-claim')); return c && Date.now() - c.at < 24 * 36e5 ? c : null; } catch { return null; } };
let claimTimer = 0;
async function joined() {
  S.view = 'joined'; S.car = null; D = {}; clearTimeout(claimTimer); const c = claim(); if (!c) return home();
  let r = {}; try { r = await call('/claim/' + c.token); } catch (e) { if (e.status === 404) { try { localStorage.removeItem('rs-claim'); } catch {} return home(); } }
  if (S.view !== 'joined') return;
  const ok = r.status === 'confirmed', L = S.loyalty;
  app.innerHTML = `<div class="center"><div class="tick">${TICK}</div><h1>${ok ? 'أهلاً بك في نقاط الراشد' : 'وصلنا تسجيلك — شكراً لك'}</h1><p class="lead" style="margin:0">${ok ? (r.portal ? 'أكّد موظف الاستقبال سيارتك. افتح صفحتك لمتابعة رصيدك وزياراتك، واحفظها على هاتفك.' : 'أكّد موظف الاستقبال سيارتك. رصيدك محفوظ على رقمك، ويمكنك طلب رابط صفحتك من الاستقبال.') : 'أخبر موظف الاستقبال أنك سجّلت ليؤكد سيارتك. هذه الصفحة تتحدّث وحدها.'}</p>
    ${L ? `<p class="lead" style="margin:0">${perJod(L.per_jod)} عن كل دينار، وكل ${L.min} نقطة خصم ${(L.min * L.value).toFixed(2)} د.أ</p>` : ''}${r.portal ? `<a class="btn gold big wide" href="${esc(r.portal)}">افتح صفحتي ونقاطي</a>` : ''}<button class="btn" data-again>تسجيل سيارة أخرى</button></div>`;
  $('#foot').textContent = ''; app.scrollTop = 0;
  if (!ok) claimTimer = setTimeout(() => { if (S.view === 'joined') joined(); }, 8000);
}
let busy = false;
async function submit(btn, body) {
  if (busy) return; busy = true; btn.disabled = true; const txt = btn.textContent; btn.textContent = 'لحظة…';
  try {
    const r = await call(D.plate ? '/manual' : '/checkin', { ...body, seconds: Math.round((Date.now() - t0) / 100) / 10 });
    if (JOIN) { try { localStorage.setItem('rs-claim', JSON.stringify({ token: r.claim, at: Date.now() })); } catch {} await joined(); } else done(body.same);
  }
  catch (e) {
    const err = $('#err'); if (err) err.textContent = e.message; btn.textContent = txt; btn.disabled = false;
    if (e.status === 404 || e.status === 409) { btn.disabled = true; homeTimer = setTimeout(() => { home(); refresh(); }, 5000); }
  } finally { busy = false; }
}

document.addEventListener('click', (ev) => {
  const b = ev.target.closest('button'); kioskMode(); if (!b || b.disabled) return;
  const d = b.dataset;
  if ('again' in d) { home(); return void refresh(); }
  if (b.id === 'manual') return plateStep();
  if (b.id === 'stay') { $('#idle').hidden = true; return; }
  if (d.car) { const c = S.cars.find((x) => x.id === Number(d.car)); return c && pick(c); }
  if ('home' in d) { home(); return void refresh(); }
  if ('same' in d) return void submit(b, { visit: D.visit, same: true });
  if ('phone' in d || 'backphone' in d) return phoneStep();
  if ('edit' in d) return editStep();
  if ('next' in d) return lastStep();
  if (d.part) { D.part = d.part; return showPlate(); }
  if ('plate' in d) { D.plate = `${D.code}-${D.num}`; return phoneStep(); }
  if (d.k) {
    if (S.view === 'phone') { D.phone = d.k === 'c' ? '07' : d.k === 'b' ? D.phone.slice(0, -1) : (D.phone + d.k).slice(0, 10); return showPhone(); }
    if (S.view === 'plate') {
      const max = D.part === 'code' ? 2 : 5;
      if (d.k === 'c') { D.code = D.num = ''; D.part = 'code'; } else if (d.k === 'b') { if (!D[D.part] && D.part === 'num') D.part = 'code'; D[D.part] = D[D.part].slice(0, -1); }
      else { if (D[D.part].length < max) D[D.part] += d.k; if (D.part === 'code' && D.code.length === 2) D.part = 'num'; }
      return showPlate();
    }
  }
  if (d.src) { D.source = D.source === d.src ? null : d.src; for (const x of app.querySelectorAll('[data-src]')) x.classList.toggle('on', x.dataset.src === D.source); return; }
  if (d.agree) { D[d.agree] = !D[d.agree]; b.setAttribute('aria-checked', String(D[d.agree])); return; }
  if (d.make || d.color) { const k = d.make ? 'make' : 'color', v = d.make || d.color; D.draft[k] = v; for (const x of app.querySelectorAll(`[data-${k}]`)) x.classList.toggle('on', x.dataset[k] === v); return; }
  if ('saveveh' in d) { D.vehicle = { ...D.draft, model: $('#md').value.trim() || null }; return phoneStep(); }
  if ('send' in d) { D.name = $('#nm').value.trim(); return void submit(b, { visit: D.visit, plate: D.plate, phone: D.phone, name: D.name, source: D.source, consent_reminders: !!D.consent_reminders, consent_offers: !!D.consent_offers, vehicle: D.vehicle }); }
});
document.addEventListener('keydown', (e) => { // a tablet with a keyboard, or testing on a computer
  if (e.key === 'Enter' && e.target.id === 'nm') return e.target.blur();
  if (e.target.matches?.('input') || !['phone', 'plate'].includes(S.view)) return;
  const k = /^\d$/.test(e.key) ? e.key : e.key === 'Backspace' ? 'b' : null; if (k) { e.preventDefault(); $(`[data-k="${k}"]`)?.click(); }
});

// ---------- back to the start when nobody touches the screen ----------
let last = Date.now();
for (const e of ['pointerdown', 'keydown', 'input']) document.addEventListener(e, () => { last = Date.now(); }, true);
setInterval(() => {
  const d = new Date(); $('#clock').textContent = `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (JOIN || ['home', 'off', 'done'].includes(S.view)) { $('#idle').hidden = true; return; }
  const rest = Math.ceil(S.idle - (Date.now() - last) / 1000);
  if (rest <= 0) { home(); refresh(); } else { $('#idle').hidden = rest > 10; $('#left').textContent = `(${rest})`; }
}, 500);

// ---------- live ----------
let ws, wait = 1000, liveAt = 0;
function connect() {
  if (!KEY || JOIN) return;
  try { ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?as=kiosk`); } catch { return; }
  ws.onopen = () => ws.send(JSON.stringify({ k: KEY }));
  ws.onmessage = () => { wait = 1000; liveAt = Date.now(); refresh(); };
  ws.onclose = () => { liveAt = 0; setTimeout(connect, wait); wait = Math.min(30000, wait * 2); };
}
setInterval(() => { if (JOIN && (document.hidden || S.view !== 'home')) return; if (!liveAt || S.view === 'off' || !$('#net').hidden) refresh(); }, 8000); // no channel → ask regularly
setInterval(() => { if (S.view !== 'off') refresh(); }, 60000); // times and cars that expire

// ---------- kiosk mode: full screen, screen stays on, no menus, no way back ----------
let lock = null;
async function kioskMode() {
  if (JOIN) return;
  if (!document.fullscreenElement && matchMedia('(pointer: coarse)').matches) document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
  if (!lock && 'wakeLock' in navigator) { lock = await navigator.wakeLock.request('screen').catch(() => null); lock?.addEventListener('release', () => { lock = null; }); }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { kioskMode(); refresh(); } });
for (const e of ['contextmenu', 'dragstart', 'gesturestart']) document.addEventListener(e, (x) => x.preventDefault());
history.pushState(null, ''); addEventListener('popstate', () => { if (JOIN && ['home', 'joined', 'off'].includes(S.view)) return history.back(); history.pushState(null, ''); home(); });
if (JOIN) { document.title = 'سجّل سيارتك واجمع نقاطك — الراشد'; $('#title').textContent = 'سجّل سيارتك واجمع نقاطك'; }

if (!KEY && JOIN) KEY = 'none';
await refresh(); connect(); if (JOIN && S.view === 'home' && claim()) joined();
