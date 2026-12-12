// App shell, auth, router
import { api, state, html, raw, icon, $, $$, on, can, toast, errToast, modal, debounce, plate, esc, loading, currentBranch, setBranch } from './lib.js';

const NAV = [
  { group: 'التشغيل' },
  { path: '/branches', label: 'كل الفروع', icon: 'building', perm: 'dashboard.view', only: () => state.meta?.branches?.length > 1 },
  { path: '/linked', label: 'المجموعة والأنظمة المرتبطة', icon: 'hub', perm: 'reports.view' },
  { path: '/builder', label: 'وكيل بناء الأنظمة', icon: 'sparkle', perm: 'settings.manage' },
  { path: '/', label: 'لوحة القيادة', icon: 'home', perm: 'dashboard.view' },
  { path: '/reception', label: 'الاستقبال والسيارات', icon: 'car', perm: 'visits.manage', badge: 'open' },
  { path: '/pos', label: 'نقطة البيع — الكاشير', icon: 'pos', perm: 'invoices.issue' },
  { path: '/invoices', label: 'الفواتير', icon: 'receipt', perm: ['invoices.view_all', 'finance.view'] },
  { path: '/customers', label: 'العملاء والسيارات', icon: 'users', perm: 'customers.manage' },
  { path: '/my', label: 'مهامي اليوم', icon: 'wrench', perm: 'invoices.create', only: (u) => ['worker', 'dept_manager'].includes(u.role) },
  { group: 'الأقسام والإدارة' },
  { path: '/departments', label: 'أداء الأقسام', icon: 'chart', perm: 'reports.view' },
  { path: '/inventory', label: 'المخزون والمشتريات', icon: 'box', perm: 'inventory.view' },
  { path: '/finance', label: 'المحاسبة والأرباح', icon: 'wallet', perm: 'finance.view' },
  { path: '/hr', label: 'الموظفون والحضور', icon: 'badge', perm: 'hr.view' },
  { path: '/cameras', label: 'الكاميرات والرقابة', icon: 'camera', perm: 'cameras.view' },
  { group: 'الذكاء الاصطناعي' },
  { path: '/office', label: 'المكتب الذكي', icon: 'spark', perm: 'ai.use' },
  { group: 'النظام' },
  { path: '/einvoice', label: 'الفوترة الإلكترونية', icon: 'file', perm: 'einvoice.manage' },
  { path: '/reports', label: 'التصدير والتدقيق', icon: 'database', perm: ['export.data', 'audit.view', 'backup.manage'] },
  { path: '/settings', label: 'الإعدادات', icon: 'settings', perm: ['settings.manage', 'users.manage', 'apikeys.manage'] },
];

const ROUTES = [
  { re: /^\/branches$/, page: 'branches', title: 'كل الفروع — نظرة شاملة', perm: 'dashboard.view' },
  { re: /^\/linked$/, page: 'linked', title: 'المجموعة والأنظمة المرتبطة', perm: 'reports.view' },
  { re: /^\/builder$/, page: 'builder', title: 'وكيل بناء الأنظمة — اوصف مشروعك وأنا أبنيه', perm: 'settings.manage' },
  { re: /^\/$/, page: 'dashboard', title: 'لوحة القيادة', perm: 'dashboard.view' },
  { re: /^\/reception$/, page: 'reception', title: 'الاستقبال والسيارات', perm: 'visits.manage' },
  { re: /^\/job\/(\d+)$/, page: 'jobcard', title: 'أمر العمل', perm: ['invoices.create', 'invoices.view_all'] },
  { re: /^\/pos$/, page: 'pos', title: 'نقطة البيع — الكاشير والكافيتيريا', perm: 'invoices.issue' },
  { re: /^\/invoices$/, page: 'invoices', title: 'الفواتير', perm: ['invoices.view_all', 'finance.view'] },
  { re: /^\/customers$/, page: 'customers', title: 'العملاء والسيارات', perm: 'customers.manage' },
  { re: /^\/vehicle\/(\d+)$/, page: 'vehicle', title: 'سجل السيارة', perm: 'customers.manage' },
  { re: /^\/customer\/(\d+)$/, page: 'customer', title: 'ملف العميل', perm: ['customers.manage', 'finance.view'] },
  { re: /^\/my$/, page: 'my', title: 'مهامي اليوم', perm: 'invoices.create' },
  { re: /^\/departments$/, page: 'departments', title: 'أداء الأقسام', perm: 'reports.view' },
  { re: /^\/inventory$/, page: 'inventory', title: 'المخزون والمشتريات', perm: 'inventory.view' },
  { re: /^\/finance$/, page: 'finance', title: 'المحاسبة والأرباح', perm: 'finance.view' },
  { re: /^\/hr$/, page: 'hr', title: 'الموظفون والحضور', perm: 'hr.view' },
  { re: /^\/cameras$/, page: 'cameras', title: 'الكاميرات والرقابة', perm: 'cameras.view' },
  { re: /^\/office$/, page: 'office', title: 'المكتب الذكي', perm: 'ai.use' },
  { re: /^\/einvoice$/, page: 'einvoice', title: 'الفوترة الإلكترونية — جوفوترة', perm: 'einvoice.manage' },
  { re: /^\/reports$/, page: 'reports', title: 'التصدير والتدقيق والنسخ الاحتياطي', perm: ['export.data', 'audit.view', 'backup.manage'] },
  { re: /^\/settings$/, page: 'settings', title: 'الإعدادات', perm: ['settings.manage', 'users.manage', 'apikeys.manage'] },
];
const allowed = (perm) => !perm || (Array.isArray(perm) ? perm.some(can) : can(perm));
const homePath = () => (can('dashboard.view') ? '/' : can('visits.manage') ? '/reception' : '/my');

async function boot() {
  try {
    const me = await api('/auth/me');
    state.user = me.user;
    if (state.user) await loadMeta();
  } catch { state.user = null; }
  window.addEventListener('hashchange', route);
  route();
}

export async function reloadMeta() { await loadMeta(); }
async function loadMeta() {
  state.meta = await api('/meta');
  // keep the selected branch valid for this user
  if (state.meta.branch && String(state.meta.branch.id) !== currentBranch()) setBranch(state.meta.branch.id);
}

function shell() {
  const u = state.user;
  const navHtml = NAV.filter((n) => n.group || (allowed(n.perm) && (!n.only || n.only(u))))
    .filter((n, i, arr) => !n.group || (arr[i + 1] && !arr[i + 1].group))
    .map((n) => n.group ? html`<h6>${n.group}</h6>` : html`<a href="#${n.path}" data-path="${n.path}">${icon(n.icon)}<span>${n.label}</span>${n.badge ? html`<span class="badge" data-badge="${n.badge}" hidden></span>` : ''}</a>`);
  const biz = state.meta?.settings?.business || {};
  $('#app').innerHTML = String(html`
  <div class="shell">
    <aside class="side" id="side">
      <div class="logo"><div class="logo-mark">ر</div><div><b>${biz.logo_text || 'الراشد'}</b><small>AL-RASHED OS</small></div></div>
      ${state.meta.branches.length > 1 ? html`<label class="branch-pick">${icon('building', 'sm')}<select id="branch-sel" aria-label="الفرع">${state.meta.branches.map((b) => html`<option value="${b.id}" ${b.id === state.meta.branch?.id ? 'selected' : ''}>${b.name}</option>`)}</select></label>`
        : state.meta.branch ? html`<div class="branch-pick static">${icon('building', 'sm')}<span>${state.meta.branch.name}</span></div>` : ''}
      <nav class="nav">${navHtml}</nav>
      <div class="me">
        <div class="avatar">${(u.name || '?').trim()[0]}</div>
        <div class="grow"><b class="ellipsis">${u.name}</b><small>${u.roleName}</small></div>
        <button data-act="theme" title="الوضع الليلي">${icon('moon', 'sm')}</button>
        <button data-act="account" title="حسابي">${icon('key', 'sm')}</button>
        <button data-act="logout" title="تسجيل الخروج">${icon('logout', 'sm')}</button>
      </div>
    </aside>
    <div class="backdrop" id="backdrop"></div>
    <main class="main">
      <header class="top" id="top">
        <button class="btn ghost icon mobile-only" data-act="menu" aria-label="القائمة">${icon('menu')}</button>
        <div class="grow"><h1 id="page-title"></h1><div class="sub" id="page-sub"></div></div>
        ${can('customers.manage') || can('visits.manage') ? html`<label class="search desktop-only">${icon('search', 'sm')}<input id="gsearch" placeholder="ابحث برقم اللوحة أو الهاتف أو الاسم…" autocomplete="off"><kbd>/</kbd></label>
          <button class="btn icon mobile-only" data-act="search" aria-label="بحث">${icon('search')}</button>` : ''}
        ${can('visits.manage') ? html`<a class="btn gold desktop-only" href="#/reception?new=1">${icon('plus')} دخول سيارة</a>` : ''}
      </header>
      <section class="content" id="view"></section>
    </main>
    <nav class="bottom-nav">
      ${[
        can('dashboard.view') && { p: '/', l: 'الرئيسية', i: 'home' },
        can('visits.manage') && { p: '/reception', l: 'الاستقبال', i: 'car' },
        can('ai.use') && { p: '/office', l: 'المكتب الذكي', i: 'spark' },
        can('finance.view') ? { p: '/finance', l: 'الأرباح', i: 'wallet' } : can('invoices.create') && { p: '/my', l: 'مهامي', i: 'wrench' },
      ].filter(Boolean).slice(0, 4).map((x) => html`<a href="#${x.p}" data-path="${x.p}">${icon(x.i)}<span>${x.l}</span></a>`)}
      <a href="javascript:void 0" data-act="menu">${icon('menu')}<span>المزيد</span></a>
    </nav>
  </div>`);

  const app = $('#app');
  on(app, 'click', '[data-act]', async (e, b) => {
    const a = b.dataset.act;
    if (a === 'menu') { $('#side').classList.toggle('open'); $('#backdrop').classList.toggle('on'); }
    if (a === 'logout') { await api('/auth/logout', { method: 'POST' }); state.user = null; location.hash = '#/login'; }
    if (a === 'theme') {
      const cur = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
      const next = cur === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem('rs-theme', next); } catch {}
    }
    if (a === 'account') accountModal();
    if (a === 'search') searchModal('');
  });
  $('#branch-sel')?.addEventListener('change', async (e) => {
    setBranch(e.target.value);
    await loadMeta();
    toast('تم التبديل إلى ' + state.meta.branch.name);
    route(true);
  });
  on(app, 'click', '.nav a, #backdrop', () => { $('#side').classList.remove('open'); $('#backdrop').classList.remove('on'); });
  const gs = $('#gsearch');
  if (gs) {
    gs.addEventListener('keydown', (e) => { if (e.key === 'Enter' && gs.value.trim()) { searchModal(gs.value.trim()); gs.value = ''; } });
    document.addEventListener('keydown', (e) => { if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); gs.focus(); } });
  }
  window.addEventListener('scroll', () => $('#top')?.classList.toggle('scrolled', scrollY > 4), { passive: true });
  refreshBadges();
  clearInterval(window.__badgeTimer);
  window.__badgeTimer = setInterval(refreshBadges, 60000);
}

async function refreshBadges() {
  if (!can('visits.manage')) return;
  try {
    const v = await api('/visits/open');
    const n = v.filter((x) => x.status === 'open').length;
    $$('[data-badge=open]').forEach((b) => { b.textContent = n; b.hidden = !n; });
  } catch {}
}

function searchModal(q) {
  const m = modal({
    title: 'بحث سريع',
    body: html`<input class="input" id="sq" value="${q}" placeholder="رقم اللوحة، الهاتف أو الاسم" autocomplete="off"><div id="sres" class="mt"></div>`,
  });
  const run = debounce(async () => {
    const v = $('#sq', m.el).value.trim();
    const box = $('#sres', m.el);
    if (v.length < 2) { box.innerHTML = ''; return; }
    try {
      const r = await api('/search?q=' + encodeURIComponent(v));
      box.innerHTML = String(html`
        ${r.vehicles.map((x) => html`<a class="alert mt-s" href="#/vehicle/${x.id}" data-close>${plate(x.plate)}<div class="grow"><b>${x.make || ''} ${x.model || ''}</b><div class="small muted">${x.customer_name || 'بدون عميل'} ${x.customer_phone ? '— ' + x.customer_phone : ''}</div></div>${icon('chevron')}</a>`)}
        ${r.customers.map((c) => html`<a class="alert mt-s" href="#/customer/${c.id}" data-close><div class="ic-box">${icon('users', 'sm')}</div><div class="grow"><b>${c.name}</b><div class="small muted ltr">${c.phone || ''}</div></div>${icon('chevron')}</a>`)}
        ${!r.vehicles.length && !r.customers.length ? html`<div class="muted small">لا توجد نتائج.</div>` : ''}
        ${can('visits.manage') ? html`<a class="btn gold block mt" href="#/reception?new=1&plate=${encodeURIComponent(v)}" data-close>${icon('plus')} تسجيل دخول سيارة ${v}</a>` : ''}`);
    } catch (e) { errToast(e); }
  });
  $('#sq', m.el).addEventListener('input', run);
  if (q) run();
}

function accountModal() {
  const m = modal({
    title: 'تغيير كلمة المرور',
    body: html`<form class="form" id="pwf"><label class="field"><span>كلمة المرور الحالية</span><input class="input" type="password" name="current" required autocomplete="current-password"></label>
      <label class="field"><span>كلمة المرور الجديدة</span><input class="input" type="password" name="next" required minlength="8" autocomplete="new-password"><small>8 أحرف على الأقل</small></label></form>`,
    footer: html`<button class="btn primary" data-save>حفظ</button><button class="btn ghost" data-close>إلغاء</button>`,
  });
  on(m.el, 'click', '[data-save]', async () => {
    const f = $('#pwf', m.el);
    try { await api('/auth/password', { method: 'POST', body: { current: f.current.value, next: f.next.value } }); toast('تم تغيير كلمة المرور'); m.close(); state.user.must_change_password = false; } catch (e) { errToast(e); }
  });
}

function loginView() {
  $('#app').innerHTML = String(html`
  <div class="login">
    <div class="art">
      <div class="row"><div class="logo-mark">ر</div><div><b style="font-size:18px">الراشد</b><div style="color:#7D8BA3;font-size:12px;letter-spacing:.5px">AL-RASHED OS</div></div></div>
      <div>
        <h2>إدارة مركز الراشد بالكامل — من دخول السيارة حتى صافي الربح.</h2>
        <p>مغسلة، بناشر، زيوت، كهرباء وإكسسوارات في نظام واحد، مع محاسبة لكل قسم وموظفين أذكياء يتابعون عملك وأنت مسافر.</p>
        <div class="feat mt">
          <div>${icon('receipt')} فاتورة موحدة مرتبطة بالمخزون</div><div>${icon('wallet')} ربحية كل قسم وخدمة</div>
          <div>${icon('camera')} مطابقة الكاميرات مع الفواتير</div><div>${icon('spark')} مكتب ذكاء اصطناعي يومي</div>
          <div>${icon('file')} متوافق مع جوفوترة</div><div>${icon('shield')} صلاحيات وسجل تدقيق</div>
        </div>
      </div>
      <small style="color:#5B6A83">© ${new Date().getFullYear()} Al-Rashed OS</small>
    </div>
    <div class="panel">
      <form id="lf" class="form">
        <div><div class="logo-mark mobile-only" style="margin-bottom:14px">ر</div><h2 style="margin:0 0 4px;font-size:24px">تسجيل الدخول</h2><div class="muted">أهلاً بك في نظام إدارة الراشد</div></div>
        <label class="field"><span>اسم المستخدم</span><input class="input" name="username" autocomplete="username" required autofocus dir="ltr"></label>
        <label class="field"><span>كلمة المرور</span><input class="input" type="password" name="password" autocomplete="current-password" required dir="ltr"></label>
        <button class="btn primary lg block">دخول</button>
        <div class="small muted" id="lerr"></div>
      </form>
    </div>
  </div>`);
  $('#lf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = $('button', f);
    btn.disabled = true;
    try {
      const r = await api('/auth/login', { method: 'POST', body: { username: f.username.value.trim(), password: f.password.value } });
      if (r.redirect) { $('#lerr').textContent = r.system === 'cafe' ? 'جاري تحويلك إلى نظام الكافيه…' : 'جاري تحويلك…'; location.href = r.redirect; return; }
      state.user = r.user;
      await loadMeta();
      location.hash = '#' + homePath();
      route(true);
      if (r.user.must_change_password) setTimeout(() => { toast('يرجى تغيير كلمة المرور الافتراضية'); accountModal(); }, 400);
    } catch (err) { $('#lerr').textContent = err.message; $('#lerr').className = 'small c-bad'; btn.disabled = false; }
  });
}

let mounted = false;
let renderSeq = 0;
async function route(force) {
  const hash = location.hash.slice(1) || '/';
  const path = hash.split('?')[0];
  if (path === '/login' || !state.user) {
    mounted = false;
    if (state.user && path === '/login') { location.hash = '#' + homePath(); return; }
    if (!state.user) { if (path !== '/login') history.replaceState(null, '', '#/login'); return loginView(); }
  }
  if (!mounted || force === true) { shell(); mounted = true; }
  const r = ROUTES.find((x) => x.re.test(path));
  const view = $('#view');
  $$('.nav a, .bottom-nav a[data-path]').forEach((a) => a.classList.toggle('on', a.dataset.path === path || (a.dataset.path !== '/' && path.startsWith(a.dataset.path))));
  if (!r) { view.innerHTML = String(html`<div class="empty">${icon('info')}<div>الصفحة غير موجودة</div></div>`); return; }
  if (!allowed(r.perm)) { location.hash = '#' + homePath(); return; }
  const params = path.match(r.re).slice(1);
  $('#page-title').textContent = r.title;
  $('#page-sub').textContent = '';
  document.title = `${r.title} — الراشد`;
  const seq = ++renderSeq;
  view.innerHTML = String(loading());
  try {
    const mod = await import(`./pages/${r.page}.js`);
    if (seq !== renderSeq) return;
    view.innerHTML = '';
    const page = document.createElement('div');
    view.appendChild(page);
    await mod.default(page, params, { setSub: (s) => ($('#page-sub').textContent = s), setTitle: (t) => { $('#page-title').textContent = t; document.title = `${t} — الراشد`; }, isCurrent: () => seq === renderSeq });
  } catch (e) {
    console.error(e);
    if (seq === renderSeq) view.innerHTML = String(html`<div class="empty">${icon('alert')}<div>${e.message}</div></div>`);
  }
  window.scrollTo(0, 0);
}
export const rerender = () => route();

boot();
