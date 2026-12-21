import { api, html, icon, $, on, plate, ago, money, deptChip, state, toast, errToast, modal, debounce, qs, setQs, ftime, empty, fdate, formData, int } from '../lib.js';

export default async function (el, _, { setSub, isCurrent }) {
  const q = qs();
  async function load() {
    const visits = await api('/visits/open');
    if (!isCurrent()) return;
    const inside = visits.filter((v) => v.status === 'open');
    const done = visits.filter((v) => v.status !== 'open');
    setSub(`${inside.length} سيارة داخل المركز الآن`);
    el.innerHTML = String(html`
      <div class="row wrap mb">
        <button class="btn gold lg" data-act="new">${icon('plus')} تسجيل دخول سيارة</button>
        <span class="grow"></span>
        <button class="btn sm" data-act="refresh">${icon('refresh', 'sm')} تحديث</button>
      </div>
      ${inside.length ? html`<div class="grid g3">${inside.map(card)}</div>` : html`<div class="card">${empty('لا توجد سيارات داخل المركز حالياً', 'car')}</div>`}
      ${done.length ? html`<div class="card mt">
        <div class="card-h"><h3>خرجت / تم إصدار فاتورتها اليوم</h3><span class="badge">${done.length}</span></div>
        <div class="card-b" style="padding:6px 0"><div class="tbl-wrap"><table class="tbl"><tbody>
          ${done.map((v) => html`<tr class="click" data-job="${v.invoice_id}"><td>${plate(v.plate)}</td><td>${v.make || ''} ${v.model || ''}</td><td class="muted">${v.customer_name || '—'}</td>
            <td>${v.depts.map(deptChip)}</td><td class="muted small">${ftime(v.entered_at)}</td><td class="n b">${money(v.total)}</td></tr>`)}
        </tbody></table></div></div></div>` : ''}`);
  }
  const card = (v) => html`<div class="card car-card" data-job="${v.invoice_id}">
    <div class="row">${plate(v.plate)}<span class="grow"></span>${v.inProgress ? html`<span class="badge good"><i class="pulse"></i> قيد العمل</span>` : v.lines.length ? html`<span class="badge warn">بانتظار الدفع</span>` : html`<span class="badge">بانتظار الخدمة</span>`}</div>
    <div><b>${v.make || 'سيارة'} ${v.model || ''}</b> <span class="muted small">${v.color || ''}</span><div class="small muted">${v.customer_name || 'عميل غير محدد'}${v.customer_phone ? ' · ' + v.customer_phone : ''}</div></div>
    <div class="row wrap" style="gap:6px">${v.depts.length ? v.depts.map(deptChip) : html`<span class="xs faint">لم تضف خدمات بعد</span>`}</div>
    <div class="row small"><span class="muted">${icon('clock', 'sm')}</span><span class="muted">${ago(v.entered_at)}${v.source === 'camera' ? ' · كاميرا' : ''}</span><span class="grow"></span><b class="num">${money(v.total)} د.أ</b></div>
  </div>`;

  on(el, 'click', '[data-job]', (e, t) => (location.hash = '#/job/' + t.dataset.job));
  on(el, 'click', '[data-act=refresh]', load);
  on(el, 'click', '[data-act=new]', () => entryModal());
  await load();
  if (q.new) { setQs({ new: '', plate: '' }); entryModal(q.plate || ''); }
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
