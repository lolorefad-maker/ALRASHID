// UI toolkit: api, templating, formatting, icons, modals, toasts, charts
export const state = { user: null, meta: null };

// ---------- API ----------
// Offline branch mode: a few reads are kept on the device (so the app opens without internet) and two writes can wait
// in a queue on the device — car entry and counter sales — then sync with a unique op_id (never duplicated on the server).
const CACHE_GET = [/^\/auth\/me$/, /^\/meta$/, /^\/pos\/catalog$/, /^\/visits\/open$/, /^\/frontdesk$/, /^\/services$/, /^\/sub-plans$/];
const QUEUE_OPS = { 'POST /visits': 'visit', 'POST /pos/sale': 'pos_sale' };
const LS = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2));
const localNow = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };

export const offline = {
  on: false,
  queue: () => LS.get('rs-offline-queue', []),
  failed: () => LS.get('rs-offline-failed', []),
  listeners: new Set(),
  notify() { for (const f of this.listeners) try { f(); } catch {} },
  set(v) { if (this.on !== v) { this.on = v; this.notify(); if (!v) this.flush(); } },
  add(kind, payload) {
    const op = { op_id: uid(), kind, payload, at: localNow(), branch: currentBranch() };
    LS.set('rs-offline-queue', [...this.queue(), op]);
    this.notify();
    return op;
  },
  flushing: false,
  async flush() {
    const q = this.queue();
    if (!q.length || this.flushing) return;
    this.flushing = true; this.notify();
    try {
      for (const br of [...new Set(q.map((o) => o.branch))]) {
        const ops = q.filter((o) => o.branch === br);
        const res = await fetch('/api/offline/sync', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', ...(br ? { 'X-Branch': br } : {}) }, body: JSON.stringify({ ops }) });
        if (!res.ok) { if (res.status === 401) break; continue; }
        const { results } = await res.json();
        const doneIds = new Set(results.map((r) => r.op_id));
        const bad = results.filter((r) => !r.ok).map((r) => ({ ...ops.find((o) => o.op_id === r.op_id), error: r.error }));
        LS.set('rs-offline-queue', this.queue().filter((o) => !doneIds.has(o.op_id)));
        if (bad.length) LS.set('rs-offline-failed', [...this.failed(), ...bad].slice(-100));
        const okN = results.filter((r) => r.ok).length;
        if (okN) toast(`تمت مزامنة ${okN} عملية سُجلت بدون إنترنت`);
        if (bad.length) toast(`${bad.length} عملية لم تُقبل عند المزامنة — راجعها من شريط الاتصال`, 'err');
      }
      this.set(false);
    } catch { this.set(true); }
    finally { this.flushing = false; this.notify(); }
  },
  dismissFailed() { LS.set('rs-offline-failed', []); this.notify(); },
};
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => offline.flush());
  window.addEventListener('offline', () => offline.set(true));
  setInterval(() => { if (offline.queue().length) offline.flush(); }, 20000);
}

export async function api(path, { method = 'GET', body, raw } = {}) {
  const headers = body !== undefined ? { 'Content-Type': 'application/json' } : {};
  const br = currentBranch();
  if (br) headers['X-Branch'] = br;
  const cleanPath = path.split('?')[0];
  let res;
  try {
    res = await fetch('/api' + path, {
      method, credentials: 'same-origin', headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (netErr) {
    // no connection (or the server is unreachable)
    offline.set(true);
    if (method === 'GET' && CACHE_GET.some((re) => re.test(cleanPath))) {
      const hit = LS.get('rs-cache:' + br + ':' + path, null);
      if (hit) return hit;
    }
    const kind = QUEUE_OPS[`${method} ${cleanPath}`];
    if (kind) { const op = offline.add(kind, body); return { offline: true, op_id: op.op_id }; }
    throw new Error('لا يوجد اتصال بالإنترنت — هذه العملية تحتاج اتصالاً');
  }
  if (raw) return res;
  let data = null;
  try { data = await res.json(); } catch {}
  if (res.status === 401 && !path.startsWith('/auth/')) { location.hash = '#/login'; throw new Error(data?.error || 'يرجى تسجيل الدخول'); }
  if (!res.ok) throw Object.assign(new Error(data?.error || `خطأ ${res.status}`), { status: res.status, details: data?.details });
  if (offline.on) offline.set(false);
  if (method === 'GET' && CACHE_GET.some((re) => re.test(cleanPath))) LS.set('rs-cache:' + br + ':' + path, data);
  return data;
}
export function currentBranch() { try { return localStorage.getItem('rs-branch') || ''; } catch { return ''; } }
export function setBranch(id) { try { localStorage.setItem('rs-branch', String(id)); } catch {} }
/** URL for a file download that must carry the selected branch */
export const withBranch = (url) => url + (url.includes('?') ? '&' : '?') + 'branch=' + encodeURIComponent(currentBranch() || '');
export const can = (p) => !!state.user?.perms?.includes(p);
export const canDept = (d) => !state.user?.depts?.length || state.user.depts.includes(d);

// ---------- templating ----------
class Raw { constructor(h) { this.h = h; } toString() { return this.h; } }
export const raw = (h) => new Raw(h ?? '');
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function rnd(v) {
  if (v == null || v === false) return '';
  if (v instanceof Raw) return v.h;
  if (Array.isArray(v)) return v.map(rnd).join('');
  return esc(v);
}
export function html(strings, ...vals) {
  let out = '';
  strings.forEach((s, i) => { out += s + (i < vals.length ? rnd(vals[i]) : ''); });
  return new Raw(out);
}
export const $ = (sel, el = document) => el.querySelector(sel);
export const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
export function on(el, ev, sel, fn) {
  el.addEventListener(ev, (e) => {
    const t = e.target.closest(sel);
    if (t && el.contains(t)) fn(e, t);
  });
}
export const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const formData = (form) => {
  const o = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === 'checkbox') o[el.name] = el.checked;
    else if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; }
    else o[el.name] = el.value;
  }
  return o;
};

// ---------- formatting ----------
const nf = (min, max) => new Intl.NumberFormat('en-US', { minimumFractionDigits: min, maximumFractionDigits: max });
const nf0 = nf(0, 0), nf2 = nf(2, 2), nf3 = nf(0, 3), nf1 = nf(0, 1);
export const money = (n, d = 2) => (n == null ? '—' : (d === 3 ? nf(3, 3) : nf2).format(n));
export const jod = (n, d = 2) => html`<span class="num">${money(n, d)}</span> <small class="muted">د.أ</small>`;
export const int = (n) => (n == null ? '—' : nf0.format(n));
export const qty = (n) => (n == null ? '—' : nf3.format(n));
export const pct = (n) => (n == null ? '—' : nf1.format(n) + '%');
export const delta = (n, invert = false) => {
  if (n == null) return html`<span class="faint">—</span>`;
  const good = invert ? n < 0 : n >= 0;
  return html`<span class="${good ? 'c-good' : 'c-bad'}">${n >= 0 ? '↑' : '↓'} ${nf1.format(Math.abs(n))}%</span>`;
};
const AR_DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const AR_MONTHS = ['كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران', 'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول'];
export const toDate = (s) => (s instanceof Date ? s : new Date(String(s).replace(' ', 'T')));
export const fdate = (s) => { if (!s) return '—'; const d = toDate(s); return `${d.getDate()} ${AR_MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
export const fdateShort = (s) => { if (!s) return '—'; const d = toDate(s); return `${d.getDate()}/${d.getMonth() + 1}`; };
export const ftime = (s) => { if (!s) return '—'; const d = toDate(s); const h = d.getHours(); return `${(h % 12) || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'ص' : 'م'}`; };
export const fdt = (s) => (s ? `${fdate(s)} — ${ftime(s)}` : '—');
export const dayName = (s) => AR_DAYS[toDate(s).getDay()];
export const ago = (s) => {
  if (!s) return '—';
  const m = Math.round((Date.now() - toDate(s)) / 60000);
  if (m < 1) return 'الآن'; if (m < 60) return `منذ ${m} د`; const h = Math.floor(m / 60);
  if (h < 24) return `منذ ${h} س${m % 60 ? ` و${m % 60} د` : ''}`; return `منذ ${Math.floor(h / 24)} يوم`;
};
export const mins = (m) => (m == null ? '—' : m < 60 ? `${Math.round(m)} د` : `${Math.floor(m / 60)} س ${Math.round(m % 60)} د`);
export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const addDays = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return today(d); };
export const plate = (p) => html`<span class="plate-tag">${p}</span>`;
export const PAY = { cash: 'نقداً', card: 'بطاقة', cliq: 'كليك', credit: 'ذمم' };

export function dept(code) { return state.meta?.departments?.find((d) => d.code === code) || state.meta?.allDepartments?.find((d) => d.code === code) || { code, name: code === 'central' ? 'مركزي' : code === 'admin' ? 'الإدارة' : code, color: '#64748B' }; }
export const deptChip = (code) => { const d = dept(code); return html`<span class="dept-chip" style="--dc:${d.color}">${d.name}</span>`; };

// ---------- icons (stroke icons, 24px grid) ----------
const P = {
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  car: 'M5 17h14M6.5 17v2M17.5 17v2M3 13l2-5.5A2 2 0 0 1 6.9 6h10.2a2 2 0 0 1 1.9 1.5L21 13v4H3zM7 13.5h.01M17 13.5h.01',
  receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3',
  users: 'M16 20v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 20v-1a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
  box: 'M21 8 12 3 3 8v8l9 5 9-5zM3 8l9 5 9-5M12 13v8',
  chart: 'M3 3v18h18M7 15l4-4 3 3 5-6',
  wallet: 'M20 7V5a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v3M21 12h-4a2 2 0 0 0 0 4h4a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1M3 6v12a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-3',
  badge: 'M12 2 4 5v6c0 5 3.4 9.4 8 11 4.6-1.6 8-6 8-11V5z',
  camera: 'M3 8a2 2 0 0 1 2-2h2l2-2h6l2 2h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
  spark: 'M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4zM19 3v4M21 5h-4M5 17v4M7 19H3',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10M9 12l2 2 4-4',
  file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h6',
  download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
  upload: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12',
  plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', x: 'M18 6 6 18M6 6l12 12', check: 'M20 6 9 17l-5-5',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16M21 21l-4.3-4.3',
  menu: 'M3 6h18M3 12h18M3 18h18', more: 'M5 12h.01M12 12h.01M19 12h.01',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 7v5l3 2',
  play: 'M6 4l14 8-14 8z', stop: 'M6 6h12v12H6z',
  trash: 'M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  print: 'M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z',
  alert: 'M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0M12 9v4M12 17h.01',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 16v-4M12 8h.01',
  droplet: 'M12 2.7 6.3 8.4a8 8 0 1 0 11.4 0z',
  disc: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M12 3v3M12 18v3M3 12h3M18 12h3',
  oil: 'M7 3h6l1 3h3l3 4-3 1v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9l3-6M8 13h4',
  bolt: 'M13 2 3 14h9l-1 8 10-12h-9z',
  sparkle: 'M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8',
  cash: 'M3 6h18v12H3zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M6 9v.01M18 15v.01',
  cart: 'M3 3h2l2.4 12.2a2 2 0 0 0 2 1.8h8.7a2 2 0 0 0 2-1.6L21 8H6M9 21h.01M18 21h.01',
  crown: 'M3 18h18M4 8l4 4 4-7 4 7 4-4-2 10H6z', calc: 'M5 2h14v20H5zM8 6h8M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15h.01M8 19h8',
  gauge: 'M12 14l4-4M3.3 19a10 10 0 1 1 17.4 0z', megaphone: 'M3 11v3l12 5V6L3 11M15 8a4 4 0 0 1 0 8M7 13v6',
  palette: 'M12 22a10 10 0 1 1 10-10c0 2.8-2.2 4-4 4h-2a2 2 0 0 0-1.5 3.3A1.6 1.6 0 0 1 12 22M7.5 11h.01M10 7h.01M15 7h.01M17 11h.01',
  trend: 'M22 7l-8.5 8.5-5-5L2 17M16 7h6v6', moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8', sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10M12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4',
  key: 'M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8M15.5 7.5l3 3L22 7l-3-3', database: 'M12 8c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  phone: 'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z',
  send: 'M22 2 11 13M22 2l-7 20-4-9-9-4z', refresh: 'M21 12a9 9 0 1 1-2.6-6.4L21 8M21 3v5h-5', arrow: 'M19 12H5M12 19l-7-7 7-7',
  chevron: 'M15 18l-6-6 6-6', back: 'M5 12h14M12 5l7 7-7 7', calendar: 'M3 6h18v15H3zM3 10h18M8 3v4M16 3v4', building: 'M4 21V3h11v18M15 9h5v12M8 7h3M8 11h3M8 15h3M2 21h20',
  coffee: 'M17 8h1a4 4 0 0 1 0 8h-1M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4zM6 2v3M10 2v3M14 2v3',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  utensils: 'M4 2v7a3 3 0 0 0 6 0V2M7 2v20M17 2c-2 0-3 3-3 7s1 5 3 5v8', bag: 'M5 7h14l-1 14H6zM9 7a3 3 0 0 1 6 0', hub: 'M12 2v6M12 16v6M2 12h6M16 12h6M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  barcode: 'M3 5v14M7 5v14M10 5v14M14 5v14M17 5v14M21 5v14M3 5h2M19 5h2M3 19h2M19 19h2',
  pos: 'M4 3h16v8H4zM2 21h20l-2-10H4zM8 7h8M12 15v2',
  chat: 'M21 12a8.5 8.5 0 0 1-12.6 7.4L3 21l1.6-5.4A8.5 8.5 0 1 1 21 12z',
  tv: 'M3 5h18v12H3zM8 21h8M12 17v4',
  gift: 'M20 12v9H4v-9M2 7h20v5H2zM12 21V7M12 7H7.5a2.5 2.5 0 1 1 0-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 1 0 0-5C13 2 12 7 12 7z',
  wifi: 'M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M2 9a15 15 0 0 1 20 0M12 20h.01',
  tag: 'M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8M7.5 7.5h.01', eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6',
  wrench: 'M14.7 6.3a4 4 0 0 0 5 5L22 14l-8 8-2.3-2.3a4 4 0 0 0-5-5L2 10l8-8z', link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
};
export const icon = (name, cls = '') => raw(`<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${P[name] || P.info}"/></svg>`);
export const DEPT_ICON = { wash: 'droplet', tires: 'disc', oil: 'oil', electric: 'bolt', accessories: 'sparkle', cafe: 'coffee' };

// ---------- barcode ----------
/** Hardware scanners type fast and end with Enter: catch them anywhere on the page (except normal typing in other inputs). */
export function listenScanner(onCode, { minLen = 4 } = {}) {
  let buf = '', last = 0;
  const h = (e) => {
    const now = performance.now();
    if (now - last > 60) buf = '';
    last = now;
    if (e.key === 'Enter') {
      if (buf.length >= minLen) { const code = buf; buf = ''; const t = e.target; if (!(t.dataset && t.dataset.scan !== undefined)) { e.preventDefault(); onCode(code); } }
      buf = '';
      return;
    }
    if (e.key.length === 1) buf += e.key.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
  };
  document.addEventListener('keydown', h, true);
  return () => document.removeEventListener('keydown', h, true);
}
export const cameraScanSupported = () => !!navigator.mediaDevices?.getUserMedia;
/** Scan a barcode with the device camera. Uses our own computer-vision decoder (works on iPhone Safari), plus the native detector when available. */
export function cameraScan() {
  return new Promise(async (resolve) => {
    let stream; const stop = { stopped: false }; let done = false;
    const m = modal({
      title: 'مسح باركود أو QR بالكاميرا',
      body: html`<div class="cam-wrap" style="position:relative"><video id="bcv" playsinline muted style="width:100%;display:block"></video>
        <div style="position:absolute;inset:38% 8%;border:3px solid #22c55e;border-radius:10px;box-shadow:0 0 0 999px rgba(0,0,0,.35)"></div></div>
        <div class="small muted mt-s">ضع الباركود أو رمز QR أمام الكاميرا وقرّبه حتى يصير واضحاً — يُقرأ وحده.</div>`,
      onClose: () => { stop.stopped = true; stream?.getTracks().forEach((t) => t.stop()); if (!done) resolve(null); },
    });
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
      const v = m.el.querySelector('#bcv'); v.srcObject = stream; await v.play();
      const { scanFromVideo } = await import('./barcode.js');
      scanFromVideo(v, { stopSignal: stop, onCode: (code) => { done = true; navigator.vibrate?.(60); m.close(); resolve(code); } });
    } catch (e) { toast('تعذر فتح الكاميرا: ' + e.message, 'err'); m.close(); }
  });
}


// ---------- feedback ----------
export function toast(msg, type = 'ok') {
  let box = $('.toasts');
  if (!box) { box = document.createElement('div'); box.className = 'toasts'; document.body.appendChild(box); }
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.innerHTML = String(html`${icon(type === 'err' ? 'alert' : 'check')}<span>${msg}</span>`);
  box.appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .3s'; setTimeout(() => t.remove(), 300); }, type === 'err' ? 5000 : 2800);
}
export const errToast = (e) => toast(e?.message || String(e), 'err');

/** modal({title, body, footer, wide, onMount}) → {el, close} */
export function modal({ title, body, footer, size = '', onMount, onClose }) {
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = String(html`<div class="modal ${size}" role="dialog" aria-modal="true">
    <div class="modal-h"><h3>${title}</h3><button class="btn ghost sm icon" data-close aria-label="إغلاق">${icon('x')}</button></div>
    <div class="modal-b">${body}</div>${footer ? html`<div class="modal-f">${footer}</div>` : ''}</div>`);
  document.body.appendChild(ov);
  const close = () => { ov.remove(); document.removeEventListener('keydown', esc); onClose?.(); };
  const esc = (e) => { if (e.key === 'Escape' && [...document.querySelectorAll('.overlay')].pop() === ov) close(); }; // nested dialogs: only the top one closes
  document.addEventListener('keydown', esc);
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  on(ov, 'click', '[data-close]', close);
  const m = { el: ov.querySelector('.modal'), close };
  onMount?.(m);
  setTimeout(() => ov.querySelector('input:not([type=hidden]),select,textarea')?.focus(), 30);
  return m;
}
// ---------- pictures (for staff who pick by picture) ----------
/** the built-in drawing for a car size */
export const carPic = (size) => `/img/pics/car-${['small', 'sedan', 'suv', 'van', 'truck'].includes(size) ? size : 'sedan'}.svg`;
/** a service's / product's own photo, or the closest built-in drawing */
export function picOf(x = {}) {
  if (x.image) return x.image;
  const n = x.name || '', c = x.category || '', d = x.dept || '';
  const by = [
    [/شامبو|شمع/, 'bottle'], [/داخلي فقط/, 'wash-int'], [/تظليل/, 'tint'], [/أرضيات|دواسات/, 'mats'], [/داخلي وخارجي/, 'wash-full'], [/VIP|تلميع(?! إطارات)/, 'wash-vip'], [/خارجي/, 'wash-ext'], [/محرك/, 'engine'], [/تلميع إطارات|ملمع إطارات/, 'tire-shine'], [/بخار|منظف داخلي/, 'steam'],
    [/معطر/, 'freshener'],
    [/ترصيص|ميزان/, 'balance'], [/رصاص/, 'lead'], [/بنشر/, 'tire-fix'], [/نيتروجين/, 'nitrogen'], [/زوايا|Alignment/i, 'alignment'], [/إطار/, 'tire'],
    [/شحم|جريس/, 'grease'], [/فلتر/, 'filter'], [/زيت/, 'oil'], [/فحص 10|فحص نقاط/, 'check'],
    [/بطارية/, 'battery'], [/كمبيوتر/, 'computer'], [/تكييف|مكيف/, 'ac'], [/لمبة|LED/, 'bulb'], [/كهرباء|ريليه|فيوز|بواجي/, 'electric'],
    [/شاشة/, 'screen'], [/كاميرا|داش كام/, 'camera'], [/تظليل/, 'tint'], [/كسوة|مقاعد/, 'seat-cover'], [/أرضيات|دواسات/, 'mats'], [/حساسات/, 'sensor'], [/حامل جوال/, 'phone-holder'],
    [/قهوة|شاي|نسكافيه|كابتشينو|مشروب/, 'cup'],
  ].find(([re]) => re.test(n))?.[1];
  const cat = { tire: 'tire', oil: 'oil', filter: 'filter', grease: 'grease', weights: 'lead', battery: 'battery', part: 'part', accessory: 'accessory', consumable: 'bottle', drink: 'cup', hot_drink: 'cup', snack: 'box', food: 'box' }[c];
  const dep = { wash: 'wash-ext', tires: 'tire', oil: 'oil', electric: 'electric', accessories: 'accessory', cafe: 'cup' }[d];
  return `/img/pics/${by || cat || dep || 'box'}.svg`;
}
export const picImg = (x, size = 56, cls = 'pic') => html`<img class="${cls}" src="${picOf(x)}" alt="" loading="lazy" width="${size}" height="${size}">`;
/** photo field for a form: preview + choose/replace/remove; the browser shrinks the photo before saving (≈ 320px JPEG) */
export function imageField(current, fallback) {
  return html`<div class="field full img-field"><span>الصورة — تظهر للموظفين عند الاختيار (اختياري)</span>
    <div class="row" style="gap:12px"><img data-img-prev src="${current || fallback}" alt="" width="84" height="84" style="border-radius:14px;object-fit:cover;background:var(--soft)">
      <div class="col" style="gap:6px"><label class="btn sm">${icon('camera', 'sm')} اختيار صورة أو تصوير<input type="file" accept="image/*" capture="environment" data-img-file hidden></label>
        <button type="button" class="btn xs ghost" data-img-clear>بدون صورة (الرسمة التلقائية)</button>
        <input type="hidden" name="image" value="${current || ''}"></div></div></div>`;
}
export function bindImageField(root, fallback) {
  const file = root.querySelector('[data-img-file]'), prev = root.querySelector('[data-img-prev]'), hid = root.querySelector('input[name=image]');
  if (!file) return;
  file.addEventListener('change', async () => {
    const f = file.files[0]; if (!f) return;
    try {
      const bmp = await createImageBitmap(f);
      const k = Math.min(1, 320 / Math.max(bmp.width, bmp.height)), w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
      const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(bmp, 0, 0, w, h);
      hid.value = c.toDataURL('image/jpeg', 0.82); prev.src = hid.value;
    } catch { toast('تعذر قراءة الصورة', 'err'); }
  });
  root.querySelector('[data-img-clear]')?.addEventListener('click', () => { hid.value = ''; prev.src = fallback; file.value = ''; });
}

// ---------- selling by weight / volume ----------
/** units sold in fractions (kilo, litre, metre…) → the cashier types the amount instead of tapping +1 */
export const isMeasured = (unit) => /كيلو|كغ|كجم|kg|غرام|جرام|لتر|متر/i.test(unit || '');
/**
 * "1.25", "١٫٢٥", "1/4", "1 1/2", "كيلو وربع", "ربع كيلو", "كيلوين ونص", "3 الا ربع", "ثلاث ارباع", "250 غرام" → number (or null)
 */
export function parseQty(input) {
  if (input == null) return null;
  let t = String(input).trim().replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
    .replace(/[٫,]/g, '.').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ');
  if (!t) return null;
  if (/^\d*\.?\d+$/.test(t)) return +t > 0 ? +t : null;
  const g = t.match(/^(\d*\.?\d+)\s*(غ|غم|غرام|جرام|جم|g|gr)$/i); if (g) return +g[1] / 1000;
  const mixed = t.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)$/); if (mixed) return +mixed[1] + +mixed[2] / +mixed[3];
  const fr = t.match(/^(\d+)\s*\/\s*(\d+)$/); if (fr) return +fr[2] ? +fr[1] / +fr[2] : null;
  let frac = 0, joined = false, found = false;
  for (const [re, v] of [[/(ثلاث|تلات|ثلاثه|تلاته)\s*ارباع/, 0.75], [/(الا|إلا)\s*ربع/, -0.25], [/ربع/, 0.25], [/(نص|نصف)/, 0.5], [/(ثلث|تلت)/, 1 / 3]]) {
    const m = t.match(re); if (!m) continue;
    found = true; frac = v; joined = v < 0 || /و\s*$/.test(t.slice(0, m.index)); t = (t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length)).trim(); break;
  }
  let whole = null;
  const d = t.match(/\d*\.?\d+/);
  if (d) whole = +d[0];
  else {
    const W = [[/(كيلوين|لترين|مترين|اثنين|ثنتين|تنين)/, 2], [/(ثلاث|تلات)/, 3], [/اربع/, 4], [/خمس/, 5], [/ست/, 6], [/سبع/, 7], [/ثمان|تمان/, 8], [/تسع/, 9], [/عشر/, 10]];
    for (const [re, v] of W) if (re.test(t)) { whole = v; break; }
    if (whole == null && /(كيلو|لتر|متر|واحد)/.test(t) && (!found || joined)) whole = 1;
  }
  if (whole == null && !found) return null;
  const n = (whole || 0) + frac;
  return n > 0 ? Math.round(n * 1000) / 1000 : null;
}
/** ask how much of a weighed/measured item: quick fractions, free text ("كيلو وربع"), or by money amount → Promise<qty|null> */
export function askQty({ name, unit = 'كيلو', price = 0, initial = null }) {
  return new Promise((resolve) => {
    let done = false;
    const Q = [[0.25, '¼'], [0.5, '½'], [0.75, '¾'], [1, '1'], [1.25, '1¼'], [1.5, '1½'], [2, '2'], [3, '3']];
    const m = modal({
      title: name,
      body: html`<div class="form">
        <div class="row small"><span class="muted grow">السعر</span><b class="num">${money(price, 3)}</b>&nbsp;<span class="muted">د.أ / ${unit}</span></div>
        <div class="row wrap" style="gap:6px">${Q.map(([v, l]) => html`<button type="button" class="btn sm" data-q="${v}" style="min-width:52px"><b class="num">${l}</b></button>`)}</div>
        <label class="field"><span>الكمية (${unit}) — اكتب رقماً أو "${unit} وربع"، "ربع ${unit}"، "250 غرام"</span><input class="input" id="aq-q" value="${initial ?? ''}" autocomplete="off" style="font-size:20px;height:48px"></label>
        ${price > 0 ? html`<label class="field"><span>أو بالمبلغ (د.أ)</span><input class="input" id="aq-a" inputmode="decimal" autocomplete="off"></label>` : ''}
        <div class="card pad row" style="justify-content:space-between"><span id="aq-txt" class="muted">اكتب الكمية</span><b class="num" id="aq-t" style="font-size:20px">—</b></div>
      </div>`,
      footer: html`<button class="btn primary" data-ok>إضافة</button><button class="btn ghost" data-close>إلغاء</button>`,
      onClose: () => !done && resolve(null),
    });
    const qi = m.el.querySelector('#aq-q'), ai = m.el.querySelector('#aq-a');
    let cur = parseQty(initial);
    const show = () => {
      m.el.querySelector('#aq-txt').textContent = cur ? `${qty(cur)} ${unit} × ${money(price, 3)}` : qi.value.trim() ? 'لم أفهم الكمية' : 'اكتب الكمية';
      m.el.querySelector('#aq-t').textContent = cur ? money(cur * price, 3) + ' د.أ' : '—';
    };
    const ok = () => { if (!cur) { qi.focus(); return; } done = true; m.close(); resolve(cur); };
    qi.addEventListener('input', () => { cur = parseQty(qi.value); if (ai) ai.value = ''; show(); });
    ai?.addEventListener('input', () => { const a = parseQty(ai.value); cur = a && price ? Math.round((a / price) * 1000) / 1000 : null; qi.value = cur ? String(cur) : ''; show(); });
    m.el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    on(m.el, 'click', '[data-q]', (e, b) => { cur = Number(b.dataset.q); qi.value = String(cur); if (ai) ai.value = ''; show(); });
    on(m.el, 'click', '[data-ok]', ok);
    show(); setTimeout(() => qi.select(), 40);
  });
}
export function confirmBox(text, { title = 'تأكيد', ok = 'تأكيد', danger = false, reason = false, placeholder = 'السبب' } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title,
      body: html`<p style="margin:0 0 ${reason ? 12 : 0}px">${text}</p>${reason ? html`<textarea class="input" id="cf-reason" placeholder="${placeholder}"></textarea>` : ''}`,
      footer: html`<button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${ok}</button><button class="btn ghost" data-close>إلغاء</button>`,
      onClose: () => !done && resolve(null),
    });
    on(m.el, 'click', '[data-ok]', () => {
      const r = reason ? m.el.querySelector('#cf-reason').value.trim() : true;
      if (reason && r.length < 3) { m.el.querySelector('#cf-reason').focus(); return; }
      done = true; m.close(); resolve(r);
    });
  });
}
export const loading = () => html`<div class="loader"><div class="spin"></div></div>`;
export const empty = (text, ic = 'info') => html`<div class="empty">${icon(ic)}<div>${text}</div></div>`;

export function download(url) {
  const a = document.createElement('a');
  a.href = url.startsWith('/api/') ? withBranch(url) : url; a.download = ''; document.body.appendChild(a); a.click(); a.remove();
}

// ---------- charts (pure SVG) ----------
export function barChart(data, { height = 180, color = 'var(--gold)', fmt = (v) => int(v), showValues = false, highlight } = {}) {
  if (!data.length) return empty('لا توجد بيانات');
  const W = Math.max(320, data.length * 34), H = height, pad = 22, max = Math.max(1, ...data.map((d) => d.value));
  const bw = (W - 8) / data.length;
  const bars = data.map((d, i) => {
    const h = Math.max(d.value ? 2 : 0, ((H - pad - 16) * d.value) / max);
    const x = W - (i + 1) * bw + bw * 0.18, y = H - pad - h;
    const c = d.color || (highlight != null && i === highlight ? 'var(--gold)' : color);
    return `<rect x="${x}" y="${y}" width="${bw * 0.64}" height="${h}" rx="4" fill="${c}"><title>${esc(d.label)}: ${esc(fmt(d.value))}</title></rect>
      ${showValues && d.value ? `<text x="${x + bw * 0.32}" y="${y - 4}" text-anchor="middle" style="font-size:10px">${esc(fmt(d.value))}</text>` : ''}
      <text x="${x + bw * 0.32}" y="${H - 6}" text-anchor="middle">${esc(d.label)}</text>`;
  }).join('');
  return raw(`<div class="chart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="height:${H}px">${[0.25, 0.5, 0.75, 1].map((g) => `<line x1="0" x2="${W}" y1="${H - pad - (H - pad - 16) * g}" y2="${H - pad - (H - pad - 16) * g}" stroke="var(--line)" stroke-dasharray="3 4"/>`).join('')}${bars}</svg></div>`);
}
export function stackedBars(series, keys, { height = 200 } = {}) {
  if (!series.length) return empty('لا توجد بيانات');
  const W = Math.max(360, series.length * 26), H = height, pad = 22;
  const max = Math.max(1, ...series.map((s) => keys.reduce((a, k) => a + (s.values[k.key] || 0), 0)));
  const bw = (W - 8) / series.length;
  let out = [0.25, 0.5, 0.75, 1].map((g) => `<line x1="0" x2="${W}" y1="${H - pad - (H - pad - 10) * g}" y2="${H - pad - (H - pad - 10) * g}" stroke="var(--line)" stroke-dasharray="3 4"/>`).join('');
  series.forEach((s, i) => {
    const x = W - (i + 1) * bw + bw * 0.16;
    let y = H - pad;
    const tot = keys.reduce((a, k) => a + (s.values[k.key] || 0), 0);
    keys.forEach((k) => {
      const v = s.values[k.key] || 0;
      const h = ((H - pad - 10) * v) / max;
      y -= h;
      if (h > 0) out += `<rect x="${x}" y="${y}" width="${bw * 0.68}" height="${h}" fill="${k.color}"><title>${esc(s.label)} — ${esc(k.label)}: ${money(v)}</title></rect>`;
    });
    if (i % Math.ceil(series.length / 14) === 0) out += `<text x="${x + bw * 0.34}" y="${H - 6}" text-anchor="middle">${esc(s.label)}</text>`;
    out += `<rect x="${x}" y="${H - pad - ((H - pad - 10) * tot) / max}" width="${bw * 0.68}" height="${((H - pad - 10) * tot) / max}" fill="transparent"><title>${esc(s.label)}: ${money(tot)} د.أ</title></rect>`;
  });
  return raw(`<div class="chart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="height:${H}px">${out}</svg></div>`);
}
export function lineChart(points, { height = 140, color = 'var(--gold)', fill = true } = {}) {
  if (points.length < 2) return empty('لا توجد بيانات كافية');
  const W = 600, H = height, max = Math.max(1, ...points.map((p) => p.value)), min = 0;
  const xy = points.map((p, i) => [W - (i / (points.length - 1)) * W, H - 8 - ((p.value - min) / (max - min || 1)) * (H - 20)]);
  const d = xy.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  return raw(`<div class="chart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="height:${H}px">
    ${fill ? `<path d="${d} L0 ${H} L${W} ${H} Z" fill="${color}" opacity=".12"/>` : ''}
    <path d="${d}" fill="none" stroke="${color}" stroke-width="2.5" vector-effect="non-scaling-stroke"/>
    ${xy.map((p, i) => `<circle cx="${p[0]}" cy="${p[1]}" r="9" fill="transparent"><title>${esc(points[i].label)}: ${esc(money(points[i].value))}</title></circle>`).join('')}
  </svg></div>`);
}
export function donut(data, { size = 150, thickness = 22, center = '' } = {}) {
  const tot = data.reduce((a, d) => a + d.value, 0) || 1;
  const r = (size - thickness) / 2, c = 2 * Math.PI * r;
  let off = 0;
  const segs = data.map((d) => {
    const len = (d.value / tot) * c;
    const s = `<circle r="${r}" cx="${size / 2}" cy="${size / 2}" fill="none" stroke="${d.color}" stroke-width="${thickness}" stroke-dasharray="${len} ${c - len}" stroke-dashoffset="${-off}" transform="rotate(-90 ${size / 2} ${size / 2})"><title>${esc(d.label)}: ${money(d.value)}</title></circle>`;
    off += len;
    return s;
  }).join('');
  return raw(`<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="flex:none"><circle r="${r}" cx="${size / 2}" cy="${size / 2}" fill="none" stroke="var(--bg-2)" stroke-width="${thickness}"/>${segs}
    <text x="50%" y="50%" text-anchor="middle" dominant-baseline="middle" style="font-size:15px;font-weight:700;fill:var(--ink);font-family:var(--font)">${esc(center)}</text></svg>`);
}
export const progress = (v, max, color = 'var(--gold)') => raw(`<div class="bar"><i style="width:${Math.max(0, Math.min(100, (v / (max || 1)) * 100))}%;background:${color}"></i></div>`);

// table helper
export function table(cols, rows, { onRow, foot, rowClass, emptyText = 'لا توجد بيانات' } = {}) {
  if (!rows.length) return empty(emptyText);
  return html`<div class="tbl-wrap"><table class="tbl stack"><thead><tr>${cols.map((c) => html`<th class="${c.n ? 'n' : ''}">${c.label}</th>`)}</tr></thead>
    <tbody>${rows.map((r, i) => html`<tr class="${onRow ? 'click' : ''} ${rowClass ? rowClass(r) : ''}" ${onRow ? raw(`data-row="${i}"`) : ''}>${cols.map((c) => html`<td class="${c.n ? 'n' : ''}${c.label ? '' : ' act'}" data-label="${String(c.label ?? '').replace(/<[^>]*>/g, '').trim()}">${c.render ? c.render(r) : r[c.key]}</td>`)}</tr>`)}</tbody>
    ${foot ? html`<tfoot><tr>${foot}</tr></tfoot>` : ''}</table></div>`;
}
export function bindRows(el, rows, fn) { on(el, 'click', 'tr[data-row]', (e, tr) => { if (e.target.closest('button,a,input,select')) return; fn(rows[Number(tr.dataset.row)]); }); }

export const qs = () => Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] || ''));
export function setQs(patch) {
  const [path] = location.hash.split('?');
  const q = { ...qs(), ...patch };
  Object.keys(q).forEach((k) => (q[k] === '' || q[k] == null) && delete q[k]);
  const s = new URLSearchParams(q).toString();
  history.replaceState(null, '', path + (s ? '?' + s : ''));
}
export function rangePicker(from, to) {
  return html`<div class="row wrap">
    <div class="seg" data-range>
      <button data-days="1" class="${from === to && to === today() ? 'on' : ''}">اليوم</button>
      <button data-days="7" class="${from === addDays(today(), -6) && to === today() ? 'on' : ''}">7 أيام</button>
      <button data-days="30" class="${from === addDays(today(), -29) && to === today() ? 'on' : ''}">30 يوم</button>
      <button data-days="month" class="${from === today().slice(0, 8) + '01' && to === today() ? 'on' : ''}">هذا الشهر</button>
    </div>
    <input type="date" class="input" style="width:150px" name="from" value="${from}"><span class="muted">إلى</span><input type="date" class="input" style="width:150px" name="to" value="${to}">
  </div>`;
}
export function bindRange(el, cb) {
  on(el, 'click', '[data-range] button', (e, b) => {
    const d = b.dataset.days;
    const to = today();
    const from = d === 'month' ? to.slice(0, 8) + '01' : addDays(to, -(Number(d) - 1));
    cb(from, to);
  });
  on(el, 'change', 'input[name=from],input[name=to]', () => cb($('input[name=from]', el).value, $('input[name=to]', el).value));
}
