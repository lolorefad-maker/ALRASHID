import { api, html, icon, $, on, plate, ago, money, deptChip, state, can, toast, errToast, modal, confirmBox, debounce, qs, setQs, ftime, empty, fdate, formData, int, mins, esc } from '../lib.js';
import { onLive, liveOn, maskPending, simulatedCar } from '../live.js';

const TONE = { unregistered: '', returning: 'info', registered: 'warn', waiting: 'warn', in_service: 'good', done: 'good', left: '', left_no_service: 'bad' };
const VIEWS = [['all', 'كل السيارات', (c) => !['left', 'left_no_service'].includes(c.stage)], ['confirm', 'بانتظار التأكيد', (c) => c.to_confirm], ['unreg', 'لم تكمل التسجيل', (c) => ['unregistered', 'returning'].includes(c.stage)],
  ['wait', 'بانتظار الخدمة', (c) => c.stage === 'waiting'], ['work', 'قيد الخدمة', (c) => c.stage === 'in_service'], ['done', 'صدرت فاتورتها', (c) => c.stage === 'done'], ['left', 'غادرت اليوم', (c) => ['left', 'left_no_service'].includes(c.stage)]];

export default async function (el, _, { setSub, isCurrent }) {
  const q = qs();
  let data = null, view = q.v || 'all', busy = false, again = false;
  async function load() {
    if (busy) { again = true; return; } busy = true;
    try { data = await api('/frontdesk'); if (isCurrent()) { render(); maskPending(data.cars); } }
    catch (e) { if (!data) throw e; } finally { busy = false; if (again) { again = false; load(); } }
  }
  function render() {
    const n = data.counts, list = data.cars.filter(VIEWS.find((v) => v[0] === view)[2]), bad = data.cameras.filter((c) => ['offline', 'silent'].includes(c.state));
    setSub(`${int(data.cars.filter((c) => !c.exited_at && c.stage !== 'left_no_service').length)} سيارة داخل المركز الآن${liveOn() ? ' · تحديث لحظي' : ''}`);
    el.innerHTML = String(html`
      <div class="row wrap mb">
        <button class="btn gold lg" data-act="new">${icon('plus')} تسجيل دخول سيارة</button><span class="grow"></span>
        ${can('cameras.manage') ? html`<button class="btn sm" data-act="sim">${icon('car', 'sm')} تجربة وصول سيارة</button>` : ''}
        <button class="btn sm" data-act="qr">${icon('users', 'sm')} كود QR للزبائن</button>
        ${can('settings.manage') ? html`<button class="btn sm" data-act="tablet">${icon('settings', 'sm')} تابلت الزبائن</button>` : ''}
        <button class="btn sm" data-act="refresh">${icon('refresh', 'sm')} تحديث</button>
      </div>
      ${bad.map((c) => html`<div class="alert alert-alert mb"><span class="ic-box">${icon('alert', 'sm')}</span><div class="grow small"><b>${c.state === 'offline' ? 'الكاميرا مفصولة' : 'الكاميرا صامتة'}: ${c.name}</b> — آخر إشارة قبل ${mins(c.quiet_minutes)}. سجّل السيارات يدوياً لحد ما ترجع.</div></div>`)}
      <div class="fd-kpis mb">${[['دخلت اليوم', n.entered], ['أكملت التسجيل', n.registered], ['لم تكمل التسجيل', n.unregistered], ['زبائن جدد', n.new], ['زبائن سابقون', n.returning], ['بانتظار الخدمة', n.waiting], ['متوسط الانتظار', n.avg_wait == null ? '—' : mins(n.avg_wait)], ['غادرت بدون خدمة', n.left_no_service]].map(([l, v]) => html`<div><span>${l}</span><b class="num">${v}</b></div>`)}</div>
      ${data.unread.length ? html`<div class="card mb"><div class="card-h"><h3>سيارات لم تُقرأ لوحتها</h3><span class="badge warn">${data.unread.length}</span></div><div class="card-b fd-unread">${data.unread.map((u) => html`<div class="fd-u">
          ${u.image_url ? html`<img src="${u.image_url}" alt="صورة السيارة" loading="lazy">` : html`<div class="noimg">${icon('camera')}</div>`}<div class="col" style="gap:6px"><span class="small muted">${ftime(u.at)} · ${u.device || ''}</span>
          <form class="row" data-unread="${u.id}" style="gap:6px"><input class="input" name="plate" value="${u.near || u.plate || ''}" placeholder="12-34567" dir="ltr" style="width:120px" aria-label="رقم اللوحة"><button class="btn sm primary">حفظ</button><button class="btn sm ghost" type="button" data-dismiss="${u.id}">تجاهل</button></form></div></div>`)}</div></div>` : ''}
      <div class="seg mb" role="tablist">${VIEWS.map(([k, l, f]) => html`<button data-v="${k}" class="${view === k ? 'on' : ''}">${l} <span class="num">${data.cars.filter(f).length}</span></button>`)}</div>
      ${list.length ? html`<div class="grid g3">${list.map(card)}</div>` : html`<div class="card">${empty('لا توجد سيارات في هذه القائمة', 'car')}</div>`}`);
  }
  const card = (c) => html`<div class="card car-card fd-card" data-car="${c.id}" tabindex="0" role="button">
    ${c.image_url ? html`<img class="fd-pic" src="${c.image_url}" alt="" loading="lazy">` : ''}
    <div class="row wrap">${plate(c.plate)}<span class="grow"></span><span class="badge ${TONE[c.stage]}">${c.stage === 'in_service' ? html`<i class="pulse"></i> ` : ''}${c.stage_name}</span></div>
    <div><b dir="auto">${[c.make, c.model].filter(Boolean).join(' ') || 'سيارة'}</b> <span class="muted small">${c.color || ''}</span>
      <div class="small muted">${c.checkin?.phone && !c.confirmed ? html`${c.checkin.name || 'زبون'} · <span class="ltr">${c.checkin.phone}</span>` : html`${c.customer || 'زبون غير محدد'}${c.phone ? html` · <span class="ltr">${c.phone}</span>` : ''}`}</div></div>
    <div class="row wrap" style="gap:6px"><span class="badge ${c.is_new ? 'info' : 'good'}">${c.is_new ? 'زبون جديد' : `زبون سابق · ${c.visits_before} زيارة`}</span>${c.conflict ? html`<span class="badge bad">رقم هاتف مختلف</span>` : ''}${c.depts.map((d) => deptChip(d.code))}</div>
    <div class="row small"><span class="muted">${icon('clock', 'sm')}</span><span class="muted">${ftime(c.entered_at)}${c.waited != null ? (c.waiting_now ? ` · ينتظر ${mins(c.waited)}` : ` · انتظر ${mins(c.waited)}`) : ''}${c.source === 'camera' ? ' · كاميرا' : c.source === 'kiosk' ? ' · تابلت' : ''}</span><span class="grow"></span><b class="num">${money(c.total)} د.أ</b></div>
    <div class="row" style="gap:8px">${c.to_confirm || c.stage === 'unregistered' ? html`<button class="btn sm ${c.stage === 'unregistered' ? '' : 'gold'} grow" data-confirm="${c.id}">${icon('check', 'sm')} ${c.stage === 'unregistered' ? 'تسجيل الزبون' : 'تأكيد وفتح أمر العمل'}</button>` : ''}
      ${c.invoice_id ? html`<a class="btn sm ${['registered', 'returning', 'unregistered'].includes(c.stage) ? '' : 'grow'}" href="#/job/${c.invoice_id}">${icon('receipt', 'sm')} ${c.invoice_status === 'draft' ? 'تعديل الفاتورة' : 'الفاتورة'}</a>` : ''}</div>
  </div>`;

  on(el, 'click', '[data-car]', (e, t) => { if (e.target.closest('button,a')) return; const c = data.cars.find((x) => x.id === Number(t.dataset.car)); if (c?.invoice_id) location.hash = '#/job/' + c.invoice_id; });
  on(el, 'keydown', '[data-car]', (e, t) => { if (e.key === 'Enter' && e.target === t) t.click(); });
  on(el, 'click', '[data-confirm]', (e, b) => confirmModal(data.cars.find((x) => x.id === Number(b.dataset.confirm)), data.sources, load));
  on(el, 'click', '[data-v]', (e, b) => { view = b.dataset.v; setQs({ v: view === 'all' ? '' : view }); render(); });
  on(el, 'submit', '[data-unread]', async (e, f) => { e.preventDefault(); try { const r = await api(`/frontdesk/events/${f.dataset.unread}/plate`, { method: 'POST', body: { plate: f.plate.value } }); toast('تم فتح الزيارة والفاتورة'); f.plate.blur(); if (r) load(); } catch (err) { errToast(err); } });
  on(el, 'click', '[data-dismiss]', async (e, b) => { try { await api(`/frontdesk/events/${b.dataset.dismiss}/dismiss`, { method: 'POST', body: {} }); load(); } catch (err) { errToast(err); } });
  on(el, 'click', '[data-act=refresh]', load);
  on(el, 'click', '[data-act=new]', () => entryModal());
  on(el, 'click', '[data-act=tablet]', tabletModal);
  on(el, 'click', '[data-act=qr]', qrModal);
  on(el, 'click', '[data-act=sim]', async (e, b) => {
    b.disabled = true;
    try { const c = await simulatedCar(); await api('/cameras/simulate', { method: 'POST', body: c }); toast(`تجربة: وصلت سيارة ${c.plate}`); load(); } catch (err) { errToast(err); } b.disabled = false;
  });
  await load();
  // typing a plate or reading a menu must not be interrupted by a refresh
  const soon = debounce(() => { if (el.isConnected && !el.contains(document.activeElement?.closest?.('input,select'))) load(); }, 150);
  onLive((m) => {
    if (m.t === 'arrival') toast(`${m.returning ? 'رجع زبون سابق' : 'وصلت سيارة جديدة'}: ${m.plate}`);
    else if (m.t === 'checkin') toast(`سجّل الزبون نفسه: ${m.plate}`);
    else if (m.t === 'unread') toast('سيارة دخلت ولم تُقرأ لوحتها — اكتب الرقم من الصورة', 'err');
    else if (m.t === 'camera') toast(m.state === 'ok' ? `رجعت الكاميرا ${m.name}` : `انقطعت الكاميرا ${m.name}`, m.state === 'ok' ? 'ok' : 'err');
    if (m.t !== 'closed') soon();
  }, el);
  const every = setInterval(() => { if (!el.isConnected || !isCurrent()) return clearInterval(every); if (!document.hidden) soon(); }, 30000); // waiting times + fallback without the live channel
  if (q.new) { setQs({ new: '', plate: '' }); entryModal(q.plate || ''); }
}

/** staff confirm: this car + this customer → work order */
async function confirmModal(c, sources, done) {
  const k = c.checkin || {}, v = { make: k.vehicle?.make || c.make, model: k.vehicle?.model || c.model, color: k.vehicle?.color || c.color, size: c.size_class || c.suggested?.body };
  const extra = await api('/frontdesk/' + c.id).catch(() => ({ people: [], history: [] }));
  const yes = (x) => (x === 1 ? 'موافق' : x === 0 ? 'لم يوافق' : 'لم يُسأل');
  const opt = (val, title, text) => html`<label class="check" style="align-items:flex-start"><input type="radio" name="decision" value="${val}" style="margin-top:4px"><span><b>${title}</b><br><span class="small muted">${text}</span></span></label>`;
  const m = modal({
    title: 'تأكيد السيارة والزبون', size: 'wide',
    body: html`<div class="grid g2"><div class="col" style="gap:10px">${c.image_url ? html`<img src="${c.image_url}" alt="صورة السيارة من الكاميرا" style="width:100%;border-radius:12px">` : ''}<div class="row wrap">${plate(c.plate)}<span class="small muted">دخلت ${ftime(c.entered_at)}${c.waited != null ? ` · ينتظر ${mins(c.waited)}` : ''}</span></div>
        ${extra.people.length ? html`<div class="small"><b>الأشخاص المرتبطون بالسيارة</b>${extra.people.map((p) => html`<div class="muted">${p.name} · <span class="ltr">${p.phone || ''}</span> ${p.role === 'owner' || p.is_owner ? '(المالك)' : ''}</div>`)}</div>` : ''}
        ${extra.history.length ? html`<div class="small"><b>آخر الزيارات</b>${extra.history.map((h) => html`<div class="muted">${fdate(h.issued_at)} — ${h.items || ''} — ${money(h.total)} د.أ</div>`)}</div>` : html`<div class="small muted">أول زيارة لهذه السيارة.</div>`}</div>
      <form class="form" id="cf" autocomplete="off">
        ${c.checkin ? html`<div class="alert alert-info"><span class="ic-box">${icon('users', 'sm')}</span><div class="small">${k.kind === 'known' ? `أكّد الزبون ${k.via === 'qr' ? 'من هاتفه' : 'على التابلت'} أن بياناته كما هي.` : html`سجّل نفسه ${k.via === 'qr' ? 'من هاتفه' : 'على التابلت'}${k.seconds ? ` خلال ${Math.round(k.seconds)} ثانية` : ''}. تذكيرات الصيانة: <b>${yes(k.consent_reminders)}</b> · العروض: <b>${yes(k.consent_offers)}</b>${k.source ? html` · عرفنا من: <b>${sources[k.source] || k.source}</b>` : ''}`}</div></div>` : ''}
        <label class="field"><span>رقم الهاتف</span><input class="input" name="phone" inputmode="tel" dir="ltr" value="${k.phone || c.phone || ''}" placeholder="07XXXXXXXX"></label>
        <label class="field"><span>الاسم</span><input class="input" name="name" value="${k.name || c.customer || ''}" placeholder="اختياري"></label>
        <div class="form cols2"><label class="field"><span>الشركة</span><input class="input" name="make" value="${v.make || ''}"></label><label class="field"><span>الموديل</span><input class="input" name="model" value="${v.model || ''}"></label>
          <label class="field"><span>اللون</span><input class="input" name="color" value="${v.color || ''}"></label><label class="field"><span>الحجم</span><select class="input" name="size_class">${Object.entries(state.meta.sizeClasses).map(([a, b]) => html`<option value="${a}" ${(v.size || 'sedan') === a ? 'selected' : ''}>${b}</option>`)}</select></label></div>
        <label class="field"><span>العداد (كم)</span><input class="input" name="odometer" inputmode="numeric" dir="ltr"></label>
        <div id="cfl" class="col" style="gap:10px" hidden><div class="alert alert-warn"><span class="ic-box">${icon('alert', 'sm')}</span><div class="small">السيارة مسجّلة باسم <b>${c.customer || ''}</b> <span class="ltr">${c.phone || ''}</span>، والرقم المكتوب مختلف. اختر السبب:</div></div>
          ${opt('another', 'شخص آخر أحضر السيارة', 'يُربط كشخص إضافي، والمالك يبقى كما هو')}${opt('same_person', 'نفس الزبون وغيّر رقمه', 'يستبدل الرقم القديم — بعد التحقق فقط')}${opt('new_owner', 'انتقلت ملكية السيارة', 'السيارة تصير باسم الزبون الجديد')}${opt('keep', 'تجاهل الرقم الجديد', 'نكمل على بيانات المالك المسجّلة')}
          <label class="check" id="ver" hidden><input type="checkbox" name="verified"> تحققت من الزبون بنفسي (اتصال أو إثبات)</label></div>
      </form></div>`,
    footer: html`<button class="btn gold lg" data-ok>${icon('check')} تأكيد وفتح أمر العمل</button><button class="btn ghost" data-close>إلغاء</button>`,
  });
  const f = $('#cf', m.el), digits = (x) => String(x || '').replace(/\D/g, '').replace(/^(00)?962/, '0');
  const diff = () => !!(c.owner_id && c.phone && f.phone.value.trim() && digits(f.phone.value) !== digits(c.phone));
  const show = () => { $('#cfl', m.el).hidden = !diff(); $('#ver', m.el).hidden = !['same_person', 'new_owner'].includes(f.decision?.value); };
  f.addEventListener('input', show); f.addEventListener('change', show); show();
  f.addEventListener('submit', (e) => { e.preventDefault(); $('[data-ok]', m.el).click(); });
  on(m.el, 'click', '[data-ok]', async (e, b) => {
    if (diff() && !f.decision.value) return toast('اختر سبب اختلاف رقم الهاتف', 'err');
    b.disabled = true;
    try {
      const r = await api(`/frontdesk/${c.id}/confirm`, { method: 'POST', body: { phone: f.phone.value.trim() || undefined, name: f.name.value.trim(), vehicle: { make: f.make.value, model: f.model.value, color: f.color.value, size_class: f.size_class.value }, odometer: f.odometer.value || undefined, decision: diff() ? f.decision.value : undefined, verified: f.verified.checked } });
      m.close(); toast(`تم التأكيد — أمر العمل ${r.work_order}`); done();
    } catch (err) { errToast(err); b.disabled = false; }
  });
}

/** the printed code: customers scan it with their own phone, choose their car, register and join the points */
async function qrModal() {
  const m = modal({ title: 'كود QR للزبائن ونقاط الولاء', body: html`<div id="qb"></div>`, footer: html`<button class="btn ghost" data-close>إغلاق</button>` });
  const draw = async () => {
    const d = (await api('/kiosks')).find((r) => r.kind === 'qr' && r.active), link = d && location.origin + d.path;
    $('#qb', m.el).innerHTML = String(html`<p class="muted small" style="margin-top:0">الزبون يصوّر الكود بهاتفه، يختار سيارته من السيارات الموجودة داخل المركز، يكتب معلوماته، ثم يؤكده الاستقبال وينضم لنقاط الولاء.</p>
      ${d ? html`<div class="col" style="align-items:center;gap:12px"><div id="qrs" style="background:#fff;border-radius:14px;line-height:0"></div>${/^(localhost|127\.)/.test(location.hostname) ? html`<div class="alert alert-warn"><div class="small">هذا كود تجربة يعمل على هذا الكمبيوتر فقط. اطبع الكود من عنوان النظام على الإنترنت.</div></div>` : ''}
        <div class="row wrap" style="justify-content:center"><a class="btn gold" target="_blank" rel="noopener" href="/poster.html${d.path.slice(5)}">${icon('receipt', 'sm')} فتح الملصق للطباعة</a><a class="btn" target="_blank" rel="noopener" href="${d.path}">فتح صفحة الزبون</a></div>
        ${can('settings.manage') ? html`<button class="btn sm ghost" data-new>إصدار كود جديد وإيقاف القديم</button>` : ''}</div>`
        : can('settings.manage') ? html`<button class="btn gold lg block" data-new>${icon('plus')} إنشاء الكود</button>` : html`<div class="muted">لم يُنشأ الكود بعد — اطلبه من المدير.</div>`}`);
    if (d && window.qrcode) { const c = window.qrcode(0, 'M'); c.addData(link); c.make(); $('#qrs', m.el).innerHTML = c.createSvgTag({ cellSize: 5, margin: 3 }); }
  };
  on(m.el, 'click', '[data-new]', async () => {
    if ($('#qrs', m.el) && !(await confirmBox('إصدار كود جديد؟ الملصقات المطبوعة بالكود القديم تتوقف عن العمل.', { danger: true, ok: 'إصدار كود جديد' }))) return;
    try { await api('/kiosks', { method: 'POST', body: { name: 'كود QR للزبائن', kind: 'qr' } }); draw(); } catch (err) { errToast(err); }
  });
  draw().catch(errToast);
}

/** link / cancel the customers' tablets */
async function tabletModal() {
  const m = modal({ title: 'تابلت تسجيل الزبائن', size: 'wide', body: html`<div id="tb"></div>`, footer: html`<button class="btn ghost" data-close>إغلاق</button>` });
  const draw = async (link) => {
    const rows = (await api('/kiosks')).filter((r) => r.kind !== 'qr'), k = state.meta.settings.kiosk || {};
    let qr = ''; if (link && window.qrcode) { const c = window.qrcode(0, 'M'); c.addData(link); c.make(); qr = c.createSvgTag({ cellSize: 5, margin: 3 }); }
    $('#tb', m.el).innerHTML = String(html`
      ${link ? html`<div class="alert alert-good mb"><div class="grow"><b>افتح هذا الرابط على التابلت الآن — يظهر مرة واحدة فقط</b>${/^(localhost|127\.)/.test(location.hostname) ? html`<div class="small muted">هذا رابط تجربة ويعمل على هذا الكمبيوتر فقط. للتابلت الحقيقي أنشئ الرابط من عنوان النظام على الإنترنت.</div>` : ''}<input class="input mt-s" dir="ltr" readonly value="${link}" onclick="this.select()"><div class="small muted mt-s">أو صوّر الرمز بكاميرا التابلت:</div><div id="qr" style="background:#fff;display:inline-block;border-radius:10px;margin-top:8px"></div></div></div>` : ''}
      <form class="row wrap mb" id="tf"><input class="input grow" name="name" placeholder="اسم التابلت — مثال: تابلت الصالة" required maxlength="60"><button class="btn primary">${icon('plus', 'sm')} ربط تابلت جديد</button></form>
      ${rows.length ? rows.map((r) => html`<div class="alert mb"><div class="grow"><b>${r.name}</b><div class="small muted">${r.active ? (r.last_seen_at ? 'آخر اتصال ' + ago(r.last_seen_at) : 'لم يُفتح بعد') : 'ملغي'}</div></div>${r.active ? html`<button class="btn sm danger" data-kill="${r.id}">إلغاء الربط</button>` : ''}</div>`) : html`<div class="muted small mb">لا يوجد تابلت مربوط بعد.</div>`}
      <form class="form cols2" id="ts"><label class="check full"><input type="checkbox" name="enabled" ${k.enabled !== false ? 'checked' : ''}> التسجيل الذاتي مفعّل</label>
        <label class="check full"><input type="checkbox" name="returning_one_tap" ${k.returning_one_tap !== false ? 'checked' : ''}> الزبون السابق يؤكد بضغطة واحدة</label>
        <label class="field"><span>إظهار السيارات التي دخلت خلال (دقيقة)</span><input class="input" name="window_minutes" inputmode="numeric" value="${k.window_minutes || 90}"></label>
        <label class="field"><span>رجوع الشاشة للبداية بعد (ثانية)</span><input class="input" name="idle_seconds" inputmode="numeric" value="${k.idle_seconds || 45}"></label><div class="full"><button class="btn">حفظ الإعدادات</button></div></form>
      <div class="small muted mt">لإغلاق التابلت على شاشة التسجيل فقط: فعّل «تثبيت الشاشة» من إعدادات أندرويد (أو Guided Access على الآيباد) بعد فتح الرابط.</div>`);
    if (qr) $('#qr', m.el).innerHTML = qr;
  };
  on(m.el, 'submit', '#tf', async (e, f) => { e.preventDefault(); try { const r = await api('/kiosks', { method: 'POST', body: { name: f.name.value || f.elements.name.value } }); draw(location.origin + r.path); } catch (err) { errToast(err); } });
  on(m.el, 'submit', '#ts', async (e, f) => {
    e.preventDefault(); const x = f.elements, num = (v, a, b, d) => Math.min(b, Math.max(a, Number(v) || d));
    try { const value = { enabled: x.enabled.checked, returning_one_tap: x.returning_one_tap.checked, window_minutes: num(x.window_minutes.value, 10, 600, 90), idle_seconds: num(x.idle_seconds.value, 15, 300, 45) }; await api('/settings/kiosk', { method: 'PUT', body: { value } }); state.meta.settings.kiosk = value; toast('تم الحفظ'); } catch (err) { errToast(err); }
  });
  on(m.el, 'click', '[data-kill]', async (e, b) => { if (!(await confirmBox('إلغاء ربط هذا التابلت؟ يتوقف فوراً ويحتاج رابطاً جديداً.', { danger: true, ok: 'إلغاء الربط' }))) return; try { await api('/kiosks/' + b.dataset.kill, { method: 'DELETE' }); draw(); } catch (err) { errToast(err); } });
  draw().catch(errToast);
}

export function entryModal(initialPlate = '') {
  const sizes = state.meta.sizeClasses;
  const m = modal({
    title: 'دخول سيارة إلى الراشد',
    size: 'wide',
    body: html`<form class="form" id="ef" autocomplete="off">
      <label class="field full"><span>رقم اللوحة</span><input class="input plate" name="plate" value="${initialPlate}" placeholder="12-34567" required inputmode="text"></label>
      <div id="lookup" class="full"></div>
      <div class="form cols3 full" id="newfields">
        <label class="field"><span>اسم العميل</span><input class="input" name="name" placeholder="اختياري"></label>
        <label class="field"><span>رقم الهاتف</span><input class="input" name="phone" inputmode="tel" dir="ltr" placeholder="07XXXXXXXX"></label>
        <label class="field"><span>نوع السيارة (الحجم)</span><select class="input" name="size_class">${Object.entries(sizes).map(([k, v]) => html`<option value="${k}" ${k === 'sedan' ? 'selected' : ''}>${v}</option>`)}</select></label>
        <label class="field"><span>الشركة المصنعة</span><input class="input" name="make" list="makes" placeholder="Toyota"></label>
        <label class="field"><span>الموديل</span><input class="input" name="model" placeholder="Corolla"></label>
        <label class="field"><span>اللون</span><input class="input" name="color"></label>
      </div>
      <div class="form cols3 full" id="mkt"></div>
      <label class="field"><span>عداد الكيلومترات</span><input class="input" name="odometer" inputmode="numeric" dir="ltr"></label>
      <label class="field"><span>ملاحظات الاستقبال</span><input class="input" name="notes" placeholder="مثال: خدش بالباب الخلفي"></label>
      <datalist id="makes">${['Toyota', 'Hyundai', 'Kia', 'Mercedes', 'BMW', 'Nissan', 'Mitsubishi', 'Ford', 'Volkswagen', 'Honda', 'Chevrolet', 'Lexus', 'Audi', 'Mazda', 'Tesla'].map((x) => html`<option value="${x}">`)}</datalist>
    </form>`,
    footer: html`<button class="btn gold lg" data-save>${icon('check')} تسجيل الدخول وفتح أمر العمل</button><button class="btn ghost" data-close>إلغاء</button>`,
  });
  const f = $('#ef', m.el);
  let found = null, sugg = null;
  // the camera's AI suggestion (make / model / colour / size): pre-fills empty fields, staff can edit before saving
  const suggBox = (sg) => html`<div class="alert alert-info mt-s"><span class="ic-box">${icon('camera', 'sm')}</span><div class="grow small">
    تعرّفت الكاميرا على السيارة: <b class="ltr">${sg.make} ${sg.model || ''}</b>${sg.color ? ' · ' + sg.color : ''}${sg.year_range ? html` · <span class="ltr">${sg.year_range}</span>` : ''}
    <span class="muted">(اقتراح الراشد AI — ثقة ${Math.round((sg.confidence || 0) * 100)}%) — تأكد وعدّل إذا لزم قبل الحفظ.</span></div></div>`;
  const fillFrom = (sg) => {
    for (const [k, v] of [['make', sg.make], ['model', sg.model], ['color', sg.color]]) if (v && !f[k].value) f[k].value = v;
    if (sg.body && f.size_class.querySelector(`option[value="${sg.body}"]`)) f.size_class.value = sg.body;
  };
  // asked once per customer: how they heard of us + permission for reminders / offers (recorded with time and user)
  const SRC = { facebook: 'فيسبوك', instagram: 'إنستغرام', google_maps: 'خرائط جوجل', tiktok: 'تيك توك', friend: 'توصية صديق', influencer: 'مؤثر / صانع محتوى', walk_by: 'المرور من أمام المركز', other: 'مصدر آخر' };
  const mkt = (needSource, needConsent) => {
    const box = $('#mkt', m.el);
    box.innerHTML = !needSource && !needConsent ? '' : String(html`
      ${needSource ? html`<label class="field"><span>كيف سمع عنّا؟</span><select class="input" name="source"><option value="">— اختر —</option>${Object.entries(SRC).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select></label>` : ''}
      ${needConsent ? html`<label class="field"><span>تذكيرات الصيانة والغسيل</span><select class="input" name="consent_reminders"><option value="">لم يُسأل</option><option value="1">موافق ✓</option><option value="0">لا يرغب</option></select></label>
        <label class="field"><span>العروض والخصومات</span><select class="input" name="consent_offers"><option value="">لم يُسأل</option><option value="1">موافق ✓</option><option value="0">لا يرغب</option></select></label>` : ''}`);
  };
  mkt(true, true);
  const look = debounce(async () => {
    const p = f.plate.value.trim();
    const box = $('#lookup', m.el);
    if (p.length < 4) { box.innerHTML = ''; found = null; $('#newfields', m.el).style.display = ''; return; }
    try {
      const r = await api('/vehicles/by-plate/' + encodeURIComponent(p));
      found = r.found ? r.vehicle : null;
      sugg = r.suggestion?.make && r.suggestion.source === 'ai' ? r.suggestion : null;
      if (found && !found.make && sugg) {
        // known car saved without its make (e.g. first seen by the camera): show the vehicle fields with the suggestion
        $('#newfields', m.el).style.display = '';
        for (const n of ['name', 'phone']) f[n].closest('.field').style.display = found.customer_id ? 'none' : '';
        fillFrom(sugg);
        box.innerHTML = String(html`<div class="alert alert-good"><span class="ic-box">${icon('check', 'sm')}</span><div class="grow small">سيارة معروفة — ${found.customer_name || 'بدون عميل'} <span class="ltr muted">${found.customer_phone || ''}</span></div></div>${suggBox(sugg)}`);
        return;
      }
      for (const n of ['name', 'phone']) f[n].closest('.field').style.display = '';
      if (found?.customer_id) mkt(!found.customer_source, found.consent_reminders == null && !found.no_messages); else mkt(true, true);
      if (found) {
        $('#newfields', m.el).style.display = 'none';
        box.innerHTML = String(html`<div class="alert alert-good"><span class="ic-box">${icon('check', 'sm')}</span><div class="grow">
          <b>${found.make || ''} ${found.model || ''} ${found.color ? '· ' + found.color : ''}</b> — ${found.customer_name || 'بدون عميل'} <span class="ltr muted">${found.customer_phone || ''}</span>
          <div class="small muted mt-s">${found.history.length ? html`آخر زيارة ${fdate(found.history[0].issued_at)}: ${[...new Set(found.history[0].lines.map((l) => l.description))].slice(0, 3).join('، ')} — ${money(found.history[0].total)} د.أ · ${int(found.history.length)} زيارات مسجلة` : 'لا توجد زيارات سابقة'}</div>
        </div><a class="btn xs" href="#/vehicle/${found.id}" data-close>السجل</a></div>`);
      } else {
        $('#newfields', m.el).style.display = '';
        box.innerHTML = String(html`<div class="alert alert-info"><span class="ic-box">${icon('plus', 'sm')}</span><div class="small">سيارة جديدة <b class="ltr">${r.plate}</b> — أدخل بياناتها (اختياري).</div></div>${sugg ? suggBox(sugg) : ''}`);
        if (sugg) fillFrom(sugg);
      }
    } catch (e) { errToast(e); }
  }, 300);
  f.plate.addEventListener('input', look);
  if (initialPlate) look();
  on(m.el, 'click', '[data-save]', async (e, b) => {
    const d = formData(f);
    if (!d.plate.trim()) return f.plate.focus();
    b.disabled = true;
    try {
      const r = await api('/visits', {
        method: 'POST',
        body: {
          plate: d.plate, odometer: d.odometer || null, notes: d.notes,
          customer: found?.customer_id ? undefined : d.name || d.phone ? { name: d.name, phone: d.phone } : undefined,
          vehicle: found && found.make ? {} : { make: d.make, model: d.model, color: d.color, size_class: d.size_class },
          marketing: { source: d.source || undefined, consent_reminders: d.consent_reminders === '' || d.consent_reminders == null ? undefined : d.consent_reminders === '1', consent_offers: d.consent_offers === '' || d.consent_offers == null ? undefined : d.consent_offers === '1' },
        },
      });
      m.close();
      if (r.offline) { toast(`بدون إنترنت — حُفظ دخول السيارة ${d.plate} على الجهاز وسيُفتح أمر العمل عند رجوع الاتصال`); return; }
      toast(r.existing ? (r.customer_linked ? 'السيارة داخل المركز (سجّلتها الكاميرا) — ربطنا العميل وفتحنا أمر العمل' : 'السيارة مسجلة داخل المركز مسبقاً — تم فتح أمر العمل') : 'تم تسجيل دخول السيارة');
      location.hash = '#/job/' + r.invoice_id;
    } catch (err) { errToast(err); b.disabled = false; }
  });
}
