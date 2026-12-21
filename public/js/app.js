// App shell, auth, router
import { api, state, html, raw, icon, $, $$, on, can, toast, errToast, modal, debounce, plate, esc, loading, currentBranch, setBranch, offline } from './lib.js';

const NAV = [
  { group: 'التشغيل' },
  { path: '/branches', label: 'كل الفروع', icon: 'building', perm: 'dashboard.view', only: () => state.meta?.branches?.length > 1 },
  { path: '/linked', label: 'المجموعة والأنظمة المرتبطة', icon: 'hub', perm: 'reports.view' },
  { path: '/builder', label: 'وكيل بناء الأنظمة', icon: 'sparkle', perm: 'settings.manage', only: () => state.meta?.features?.builder !== false },
  { path: '/', label: 'لوحة القيادة', icon: 'home', perm: 'dashboard.view' },
  { path: '/reception', label: 'الاستقبال والسيارات', icon: 'car', perm: 'visits.manage', badge: 'open' },
  { path: '/pos', label: 'نقطة البيع — الكاشير', icon: 'pos', perm: 'invoices.issue' },
  { path: '/invoices', label: 'الفواتير', icon: 'receipt', perm: ['invoices.view_all', 'finance.view'] },
  { path: '/customers', label: 'العملاء والسيارات', icon: 'users', perm: 'customers.manage' },
  { path: '/appointments', label: 'المواعيد والحجوزات', icon: 'calendar', perm: ['visits.manage', 'appointments.view'] },
  { path: '/subscriptions', label: 'اشتراكات الغسيل والنقاط', icon: 'tag', perm: ['customers.manage', 'invoices.issue'], only: (u) => !u.depts?.length || u.depts.includes('wash') },
  { path: '/messages', label: 'رسائل العملاء', icon: 'chat', perm: 'customers.manage', badge: 'msgs' },
  { path: '/growth', label: 'تجربة العملاء والنمو', icon: 'crown', perm: ['customers.manage', 'reports.view'] },
  { path: '/retention', label: 'عودة الزبائن والولاء', icon: 'gift', perm: ['retention.view', 'marketing.approve'] },
  { path: '/studio', label: 'استوديو المحتوى', icon: 'video', perm: ['content.manage', 'marketing.approve'] },
  { path: '/shoot', label: 'مهام التصوير', icon: 'camera', perm: ['content.upload'] },
  { path: '/my', label: 'شغل القسم اليوم', icon: 'wrench', perm: 'invoices.create', only: (u) => ['worker', 'dept_manager'].includes(u.role) },
  { path: '/departments', label: 'أداء قسمي', icon: 'chart', perm: 'dept.view', only: (u) => u.role === 'dept_manager' && u.depts?.length },
  { group: 'الأقسام والإدارة' },
  { path: '/departments', label: 'أداء الأقسام', icon: 'chart', perm: 'reports.view' },
  { path: '/inventory', label: 'المخزون والمشتريات', icon: 'box', perm: 'inventory.view' },
  { path: '/finance', label: 'المحاسبة والأرباح', icon: 'wallet', perm: 'finance.view' },
  { path: '/hr', label: 'الموظفون والحضور', icon: 'badge', perm: 'hr.view' },
  { path: '/cameras', label: 'الكاميرات والرقابة', icon: 'camera', perm: 'cameras.view' },
  { path: '/ops', label: 'الأهداف والعمولات والنظام', icon: 'trend', perm: ['dashboard.view', 'payroll.manage', 'apikeys.manage', 'settings.manage'] },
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
  { re: /^\/appointments$/, page: 'appointments', title: 'المواعيد والحجوزات', perm: ['visits.manage', 'appointments.view'] },
  { re: /^\/subscriptions$/, page: 'subscriptions', title: 'اشتراكات الغسيل ونقاط الولاء', perm: ['customers.manage', 'invoices.issue'] },
  { re: /^\/messages$/, page: 'messages', title: 'رسائل العملاء (واتساب / SMS)', perm: 'customers.manage' },
  { re: /^\/growth$/, page: 'growth', title: 'تجربة العملاء والنمو', perm: ['customers.manage', 'reports.view'] },
  { re: /^\/studio$/, page: 'studio', title: 'استوديو المحتوى — ليان وسارة', perm: ['content.manage', 'marketing.approve'] },
  { re: /^\/studio\/post\/(\d+)$/, page: 'studio', title: 'استوديو المحتوى — ليان وسارة', perm: ['content.manage', 'marketing.approve'] },
  { re: /^\/shoot$/, page: 'shoot', title: 'مهام التصوير', perm: 'content.upload' },
  { re: /^\/retention$/, page: 'retention', title: 'إدارة عودة الزبائن والولاء', perm: ['retention.view', 'marketing.approve'] },
  { re: /^\/ops$/, page: 'ops', title: 'الأهداف والعمولات والربط وصحة النظام', perm: ['dashboard.view', 'reports.view', 'dept.view', 'payroll.manage', 'hr.manage', 'apikeys.manage', 'settings.manage', 'backup.manage'] },
  { re: /^\/vehicle\/(\d+)$/, page: 'vehicle', title: 'سجل السيارة', perm: 'customers.manage' },
  { re: /^\/customer\/(\d+)$/, page: 'customer', title: 'ملف العميل', perm: ['customers.manage', 'finance.view'] },
  { re: /^\/my$/, page: 'my', title: 'شغل القسم اليوم', perm: 'invoices.create' },
  { re: /^\/departments$/, page: 'departments', title: 'أداء القسم', perm: ['reports.view', 'dept.view'] },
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
      <div id="netbar" class="netbar" hidden></div>
      <section class="content" id="view"></section>
    </main>
    <nav class="bottom-nav">
      ${[
        can('dashboard.view') && { p: '/', l: 'الرئيسية', i: 'home' },
        can('visits.manage') && { p: '/reception', l: 'الاستقبال', i: 'car' },
        can('ai.use') && { p: '/office', l: 'المكتب الذكي', i: 'spark' },
        can('finance.view') ? { p: '/finance', l: 'الأرباح', i: 'wallet' } : can('invoices.create') && { p: '/my', l: 'شغل القسم', i: 'wrench' },
        !can('reports.view') && can('dept.view') && { p: '/departments', l: 'أداء قسمي', i: 'chart' },
        !can('visits.manage') && can('inventory.view') && { p: '/inventory', l: 'المخزون', i: 'box' },
      ].filter(Boolean).slice(0, 4).map((x) => html`<a href="#${x.p}" data-path="${x.p}">${icon(x.i)}<span>${x.l}</span></a>`)}
      <a href="javascript:void 0" data-act="menu">${icon('menu')}<span>المزيد</span></a>
    </nav>
  </div>`);

  const app = $('#app');
  on(app, 'click', '[data-act]', async (e, b) => {
    const a = b.dataset.act;
    if (a === 'menu') { $('#side').classList.toggle('open'); $('#backdrop').classList.toggle('on'); }
    if (a === 'logout') {
      if (offline.queue().length && !confirm('يوجد عمليات محفوظة على الجهاز لم تُرسل بعد. الخروج الآن يؤجل إرسالها حتى تدخل مرة أخرى. متابعة؟')) return;
      await api('/auth/logout', { method: 'POST' }).catch(() => {});
      try { Object.keys(localStorage).filter((k) => k.startsWith('rs-cache:')).forEach((k) => localStorage.removeItem(k)); } catch {}
      state.user = null; location.hash = '#/login';
    }
    if (a === 'sync') offline.flush();
    if (a === 'failed') {
      const f = offline.failed();
      const m = modal({ title: 'عمليات لم تُقبل عند المزامنة', size: 'wide', body: html`<div class="small muted mb">سُجلت هذه العمليات بدون إنترنت ثم رفضها النظام عند المزامنة (مثلاً نفدت الكمية). أعد إدخالها يدوياً إن لزم:</div>
        ${f.map((o) => html`<div class="alert mt-s"><div class="grow"><b>${o.kind === 'pos_sale' ? 'بيع من الكاشير' : 'دخول سيارة ' + (o.payload?.plate || '')}</b> <span class="xs muted">${o.at}</span>
          <div class="small">${o.kind === 'pos_sale' ? (o.payload?.lines || []).map((l) => (l.name || ('#' + (l.item_id || l.service_id))) + ' × ' + l.qty).join('، ') : ''}</div><div class="small c-bad">${o.error}</div></div></div>`)}`,
        footer: html`<button class="btn" data-clr>تمت مراجعتها — امسح القائمة</button><button class="btn ghost" data-close>إغلاق</button>` });
      on(m.el, 'click', '[data-clr]', () => { offline.dismissFailed(); m.close(); });
    }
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
  const netbar = () => {
    const el = $('#netbar'); if (!el) return;
    const q = offline.queue().length, f = offline.failed().length;
    el.hidden = !offline.on && !q && !f;
    el.className = 'netbar ' + (offline.on ? 'off' : f ? 'bad' : 'sync');
    el.innerHTML = String(html`${icon('wifi', 'sm')} <span class="grow">${offline.on ? 'لا يوجد اتصال بالإنترنت — يمكنك متابعة دخول السيارات والبيع من الكاشير، وستُرسل تلقائياً عند رجوع الاتصال' : offline.flushing ? 'جاري مزامنة العمليات…' : q ? 'رجع الاتصال' : ''}
      ${q ? html` · <b>${q}</b> عملية محفوظة على الجهاز` : ''}</span>
      ${q && !offline.on ? html`<button class="btn xs" data-act="sync">أرسل الآن</button>` : ''}${f ? html`<button class="btn xs danger" data-act="failed">${f} تحتاج مراجعة</button>` : ''}`);
  };
  offline.listeners.clear(); offline.listeners.add(netbar); netbar();
  refreshBadges();
  clearInterval(window.__badgeTimer);
  window.__badgeTimer = setInterval(refreshBadges, 60000);
}

async function refreshBadges() {
  if (can('customers.manage')) api('/messages?status=manual').then((m) => $$('[data-badge=msgs]').forEach((b) => { b.textContent = m.pending; b.hidden = !m.pending; })).catch(() => {});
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

function accountModal(tab = 'pw') {
  const u = state.user;
  const m = modal({
    title: 'حسابي',
    body: html`<div class="tabs mb"><a href="javascript:void 0" data-at="pw" class="${tab === 'pw' ? 'on' : ''}">كلمة المرور</a><a href="javascript:void 0" data-at="2fa" class="${tab === '2fa' ? 'on' : ''}">التحقق بخطوتين ${u.totp_enabled ? '✓' : ''}</a></div><div id="acc"></div>`,
  });
  const box = $('#acc', m.el);
  function pw() {
    box.innerHTML = String(html`<form class="form" id="pwf"><label class="field"><span>كلمة المرور الحالية</span><input class="input" type="password" name="current" required autocomplete="current-password"></label>
      <label class="field"><span>كلمة المرور الجديدة</span><input class="input" type="password" name="next" required minlength="8" autocomplete="new-password"><small>8 أحرف على الأقل</small></label>
      <button class="btn primary" data-savepw>حفظ</button></form>`);
  }
  async function twofa() {
    if (state.user.totp_enabled) {
      box.innerHTML = String(html`<div class="alert alert-info mb small"><span class="ic-box">${icon('shield', 'sm')}</span><div class="grow">التحقق بخطوتين مفعّل: عند الدخول يُطلب رمز من تطبيق المصادقة على موبايلك.</div></div>
        ${state.user.must_setup_2fa === false && (state.meta?.settings?.security?.require_2fa_roles || []).includes(state.user.role) ? html`<div class="small muted">إلزامي لدورك — لا يمكن إيقافه.</div>` : html`<form class="form" id="dis"><label class="field"><span>كلمة المرور</span><input class="input" type="password" name="password" autocomplete="current-password"></label>
        <label class="field"><span>رمز من التطبيق</span><input class="input ltr" name="code" inputmode="numeric" autocomplete="one-time-code"></label><button class="btn danger" data-dis>إيقاف التحقق بخطوتين</button></form>`}`);
      return;
    }
    let r;
    try { r = await api('/auth/2fa/setup', { method: 'POST' }); } catch (e) { box.textContent = e.message; return; }
    let qr = '';
    try { const q = window.qrcode(0, 'M'); q.addData(r.uri); q.make(); qr = q.createSvgTag({ cellSize: 4, margin: 2 }); } catch {}
    box.innerHTML = String(html`<ol class="small" style="padding-inline-start:18px;margin:0 0 10px">
        <li>حمّل تطبيق <b>Google Authenticator</b> أو <b>Microsoft Authenticator</b> على موبايلك.</li>
        <li>اضغط + ثم "مسح رمز QR" وامسح الرمز التالي:</li></ol>
      <div style="display:flex;justify-content:center;background:#fff;border-radius:12px;padding:8px;max-width:220px;margin:0 auto">${raw(qr)}</div>
      <div class="xs muted mt" style="text-align:center">أو أدخل المفتاح يدوياً: <code class="ltr" style="user-select:all">${r.secret}</code></div>
      <form class="form mt" id="en"><label class="field"><span>3. اكتب الرمز المكوّن من 6 أرقام الظاهر في التطبيق</span><input class="input ltr" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" style="font-size:20px;letter-spacing:6px;text-align:center"></label>
      <button class="btn primary" data-en>تفعيل</button></form>`);
  }
  const show = (t) => { $$('[data-at]', m.el).forEach((a) => a.classList.toggle('on', a.dataset.at === t)); t === 'pw' ? pw() : twofa(); };
  on(m.el, 'click', '[data-at]', (e, a) => show(a.dataset.at));
  on(m.el, 'submit', 'form', (e) => e.preventDefault());
  on(m.el, 'click', '[data-savepw]', async () => {
    const f = $('#pwf', m.el);
    try { await api('/auth/password', { method: 'POST', body: { current: f.current.value, next: f.next.value } }); toast('تم تغيير كلمة المرور'); m.close(); state.user.must_change_password = false; } catch (e) { errToast(e); }
  });
  on(m.el, 'click', '[data-en]', async () => {
    try {
      const r = await api('/auth/2fa/enable', { method: 'POST', body: { code: $('#en', m.el).code.value } });
      state.user.totp_enabled = true; state.user.must_setup_2fa = false;
      box.innerHTML = String(html`<div class="alert alert-info mb"><span class="ic-box">${icon('check', 'sm')}</span><div class="grow"><b>تم التفعيل.</b> احفظ رموز الاسترداد التالية في مكان آمن (ورقة أو مدير كلمات مرور). كل رمز يُستخدم مرة واحدة إذا ضاع موبايلك:</div></div>
        <pre class="ltr" style="background:var(--bg-2);padding:12px;border-radius:10px;font-size:15px;text-align:center;user-select:all">${r.recovery_codes.join('\n')}</pre>
        <div class="xs muted">لن تظهر هذه الرموز مرة أخرى.</div><button class="btn primary mt" data-close>حفظتها</button>`);
      if (location.hash === '#/setup-2fa') location.hash = '#/';
    } catch (e) { errToast(e); }
  });
  on(m.el, 'click', '[data-dis]', async () => {
    const f = $('#dis', m.el);
    try { await api('/auth/2fa/disable', { method: 'POST', body: { password: f.password.value, code: f.code.value } }); state.user.totp_enabled = false; toast('تم إيقاف التحقق بخطوتين'); show('2fa'); } catch (e) { errToast(e); }
  });
  show(tab);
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
        <a href="#/forgot" class="small" style="text-align:center">نسيت كلمة المرور؟</a>
        <div class="alert alert-warn small" id="demo-note" hidden>نسخة تجريبية للعرض — البيانات وهمية وترجع لوضعها الأصلي تلقائياً.</div>
      </form>
    </div>
  </div>`);
  fetch('/api/health').then((r) => r.json()).then((h) => { if (h.demo && $('#demo-note')) $('#demo-note').hidden = false; }).catch(() => {});
  $('#lf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = $('button', f);
    btn.disabled = true;
    try {
      let r = await api('/auth/login', { method: 'POST', body: { username: f.username.value.trim(), password: f.password.value } });
      if (r.need_otp) { btn.disabled = false; r = await otpStep(r.ticket); if (!r) return; }
      if (r.redirect) { $('#lerr').textContent = r.system === 'cafe' ? 'جاري تحويلك إلى نظام الكافيه…' : 'جاري تحويلك…'; location.href = r.redirect; return; }
      state.user = r.user;
      await loadMeta();
      location.hash = '#' + homePath();
      route(true);
      if (r.user.must_setup_2fa) setTimeout(() => { toast('المالك جعل التحقق بخطوتين إلزامياً لحسابك'); accountModal('2fa'); }, 400);
      else if (r.user.must_change_password) setTimeout(() => { toast('يرجى تغيير كلمة المرور الافتراضية'); accountModal(); }, 400);
    } catch (err) { $('#lerr').textContent = err.message; $('#lerr').className = 'small c-bad'; btn.disabled = false; }
  });
}

/** second step of the login: 6-digit code from the authenticator app (or a recovery code) */
function otpStep(ticket) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title: 'التحقق بخطوتين',
      body: html`<form id="of" class="form"><div class="small muted">افتح تطبيق المصادقة على موبايلك واكتب الرمز الظاهر لحساب الراشد.</div>
        <input class="input ltr" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="11" style="font-size:22px;letter-spacing:6px;text-align:center" placeholder="000000">
        <div class="xs muted">ضاع الموبايل؟ اكتب أحد رموز الاسترداد (مثل AB12C-34DEF).</div><div class="small c-bad" id="oerr"></div></form>`,
      footer: html`<button class="btn primary" data-ok>تأكيد</button><button class="btn ghost" data-close>إلغاء</button>`,
      onClose: () => !done && resolve(null),
    });
    const go = async () => {
      try { const r = await api('/auth/login/otp', { method: 'POST', body: { ticket, code: $('#of', m.el).code.value } }); done = true; m.close(); resolve(r); }
      catch (e) { $('#oerr', m.el).textContent = e.message; if (/انتهت/.test(e.message)) { done = true; m.close(); resolve(null); } }
    };
    on(m.el, 'click', '[data-ok]', go);
    $('#of', m.el).addEventListener('submit', (e) => { e.preventDefault(); go(); });
  });
}

/** forgotten password: code by message, or the one-time link the owner created (#/reset?t=…) */
function resetView(token) {
  $('#app').innerHTML = String(html`<div class="login"><div class="panel" style="margin:auto;max-width:420px">
    <form id="rf" class="form">
      <div><h2 style="margin:0 0 4px;font-size:22px">${token ? 'تعيين كلمة مرور جديدة' : 'استعادة كلمة المرور'}</h2>
        <div class="muted small">${token ? 'الرابط صالح لمرة واحدة.' : 'اكتب اسم المستخدم وسنرسل رمزاً لرقم الموبايل المسجل على حسابك.'}</div></div>
      ${token ? '' : html`<label class="field"><span>اسم المستخدم</span><input class="input" name="username" dir="ltr" autocomplete="username" required></label>
        <button type="button" class="btn" data-send>أرسل الرمز</button><div class="small muted" id="rmsg"></div>
        <label class="field"><span>الرمز (6 أرقام)</span><input class="input ltr" name="code" inputmode="numeric" maxlength="6"></label>`}
      <label class="field"><span>كلمة المرور الجديدة</span><input class="input" type="password" name="next" minlength="8" autocomplete="new-password" dir="ltr" required><small>8 أحرف على الأقل</small></label>
      <button class="btn primary lg block">حفظ كلمة المرور</button>
      <div class="small" id="rerr"></div><a href="#/login" class="small" style="text-align:center">رجوع لتسجيل الدخول</a>
    </form></div></div>`);
  const f = $('#rf');
  $('[data-send]', f)?.addEventListener('click', async () => {
    try { const r = await api('/auth/forgot', { method: 'POST', body: { username: f.username.value.trim() } }); $('#rmsg').textContent = r.message; } catch (e) { $('#rmsg').textContent = e.message; }
  });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const r = await api('/auth/reset', { method: 'POST', body: token ? { token, next: f.next.value } : { username: f.username.value.trim(), code: f.code.value, next: f.next.value } });
      $('#rerr').className = 'small c-good'; $('#rerr').textContent = 'تم تغيير كلمة المرور' + (r.totp ? ' — سيُطلب منك رمز التحقق بخطوتين عند الدخول' : '') + '. جاري تحويلك…';
      setTimeout(() => { location.hash = '#/login'; }, 1500);
    } catch (err) { $('#rerr').className = 'small c-bad'; $('#rerr').textContent = err.message; }
  });
}

let mounted = false;
let renderSeq = 0;
async function route(force) {
  const hash = location.hash.slice(1) || '/';
  const path = hash.split('?')[0];
  if (path === '/forgot' || path === '/reset') { mounted = false; return resetView(path === '/reset' ? new URLSearchParams(hash.split('?')[1] || '').get('t') : null); }
  if (path === '/login' || !state.user) {
    mounted = false;
    if (state.user && path === '/login') { location.hash = '#' + homePath(); return; }
    if (!state.user) { if (path !== '/login') history.replaceState(null, '', '#/login'); return loginView(); }
  }
  if (!mounted || force === true) { shell(); mounted = true; if (state.user.must_setup_2fa) setTimeout(() => accountModal('2fa'), 300); }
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
