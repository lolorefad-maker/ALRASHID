// Appointments: today's list (reception), booking by staff, link for online booking, arrival → job card
import { api, html, raw, icon, $, on, can, table, ftime, qs, setQs, today, addDays, dayName, fdate, modal, formData, toast, errToast, confirmBox, state, plate, dept, deptChip, esc } from '../lib.js';

const ST = { booked: ['warn', 'محجوز (أونلاين)'], confirmed: ['info', 'مؤكد'], arrived: ['good', 'وصل'], cancelled: ['', 'ملغى'], no_show: ['bad', 'لم يحضر'] };

export default async function (el, _, { setSub }) {
  let date = qs().date || today();
  async function load() {
    setQs({ date });
    const rows = await api('/appointments?date=' + date);
    const mng = can('visits.manage'); // others only look
    const active = rows.filter((r) => ['booked', 'confirmed'].includes(r.status));
    setSub(`${rows.length} موعد · ${active.length} بانتظار الوصول`);
    const br = state.meta.branch;
    const bookUrl = `${location.origin}/book/${encodeURIComponent(br?.code || '')}`;
    el.innerHTML = String(html`
      <div class="row mb wrap">
        <button class="btn sm ghost" data-d="-1">${icon('chevron', 'sm')}</button>
        <input type="date" class="input" style="width:170px" id="d" value="${date}">
        <button class="btn sm ghost" data-d="1" style="transform:scaleX(-1)">${icon('chevron', 'sm')}</button>
        <b class="small">${dayName(date)} ${fdate(date)}</b>
        <span class="grow"></span>
        ${state.meta.settings.booking?.online ? html`<button class="btn sm" data-link>${icon('link', 'sm')} رابط الحجز للعملاء</button>` : ''}
        ${mng ? html`<button class="btn primary" data-new>${icon('plus')} موعد جديد</button>` : ''}
      </div>
      <div class="card">${table([
        { label: 'الوقت', render: (r) => html`<b class="num">${r.start_at.slice(11, 16)}</b>` },
        { label: 'العميل', render: (r) => html`<b>${r.name}</b><div class="xs muted ltr">${r.phone}</div>` },
        { label: 'السيارة', render: (r) => (r.plate ? plate(r.plate) : html`<span class="faint">—</span>`) },
        { label: 'القسم / الخدمة', render: (r) => html`${deptChip(r.dept)} <span class="small">${r.service_name || ''}</span>` },
        { label: 'المصدر', render: (r) => html`<span class="xs muted">${r.source === 'online' ? 'حجز إلكتروني' : r.created_by_name || 'موظف'}</span>` },
        { label: 'الحالة', render: (r) => html`<span class="badge ${ST[r.status]?.[0]}">${ST[r.status]?.[1] || r.status}</span>` },
        { label: '', render: (r) => (!mng ? '' : ['booked', 'confirmed'].includes(r.status) ? html`<div class="row" style="gap:4px;flex-wrap:nowrap">
            <button class="btn xs good" data-arrive="${r.id}">${icon('car', 'sm')} وصل</button>
            ${r.status === 'booked' ? html`<button class="btn xs" data-st="confirmed" data-id="${r.id}">تأكيد</button>` : ''}
            <button class="btn xs ghost" data-st="no_show" data-id="${r.id}">لم يحضر</button>
            <button class="btn xs ghost" data-st="cancelled" data-id="${r.id}">إلغاء</button></div>` : r.visit_id ? html`<a class="btn xs ghost" href="#/reception">الاستقبال</a>` : '') },
      ], rows, { emptyText: 'لا توجد مواعيد في هذا اليوم' })}</div>`);
    el._bookUrl = bookUrl;
  }
  on(el, 'change', '#d', (e) => { date = e.target.value; load(); });
  on(el, 'click', '[data-d]', (e, b) => { date = addDays(date, Number(b.dataset.d)); load(); });
  on(el, 'click', '[data-link]', () => {
    const url = el._bookUrl;
    let qr = '';
    try { const q = window.qrcode(0, 'M'); q.addData(url); q.make(); qr = q.createSvgTag({ cellSize: 5, margin: 2 }); } catch {}
    modal({ title: 'رابط الحجز الإلكتروني', body: html`<div class="small muted mb">ضعه في واتساب الأعمال، إنستغرام، جوجل ماب، أو اطبع رمز QR وعلّقه عند الكاشير. العميل يختار القسم والوقت المتاح ويصله تأكيد.</div>
      <input class="input ltr" readonly value="${url}" onclick="this.select()"><div style="display:flex;justify-content:center;background:#fff;border-radius:12px;padding:10px;margin-top:12px">${raw(qr)}</div>` });
  });
  on(el, 'click', '[data-st]', async (e, b) => {
    const st = b.dataset.st;
    if (st !== 'confirmed' && !(await confirmBox(st === 'cancelled' ? 'إلغاء هذا الموعد؟' : 'تسجيل أن العميل لم يحضر؟'))) return;
    try { await api('/appointments/' + b.dataset.id, { method: 'PUT', body: { status: st } }); load(); } catch (err) { errToast(err); }
  });
  on(el, 'click', '[data-arrive]', async (e, b) => {
    const rows = await api('/appointments?date=' + date);
    const a = rows.find((x) => x.id == b.dataset.arrive);
    let p = a.plate;
    if (!p) { p = await confirmBox('اكتب رقم لوحة السيارة:', { reason: true, ok: 'تسجيل الوصول', placeholder: '12-34567' }); if (!p) return; }
    try { const r = await api(`/appointments/${a.id}/arrive`, { method: 'POST', body: { plate: p } }); toast('تم تسجيل الوصول وفتح أمر العمل'); location.hash = '#/job/' + r.invoice_id; } catch (err) { errToast(err); }
  });
  on(el, 'click', '[data-new]', async () => {
    const services = await api('/services');
    const depts = state.meta.departments;
    const m = modal({
      title: 'موعد جديد',
      body: html`<form class="form cols2" id="af">
        <label class="field"><span>اسم العميل</span><input class="input" name="name" required></label>
        <label class="field"><span>الموبايل</span><input class="input ltr" name="phone" placeholder="07XXXXXXXX" required></label>
        <label class="field"><span>رقم اللوحة</span><input class="input plate" name="plate" placeholder="12-34567"></label>
        <label class="field"><span>القسم</span><select class="input" name="dept" id="adept">${depts.map((d) => html`<option value="${d.code}">${d.name}</option>`)}</select></label>
        <label class="field"><span>الخدمة (اختياري)</span><select class="input" name="service_id" id="asvc"></select></label>
        <label class="field"><span>التاريخ</span><input class="input" type="date" name="date" id="adate" value="${date < today() ? today() : date}" min="${today()}"></label>
        <label class="field full"><span>الوقت المتاح</span><div id="aslots" class="row wrap" style="gap:6px"></div><input type="hidden" name="time"></label>
        <label class="field full"><span>ملاحظات</span><input class="input" name="notes"></label></form>`,
      footer: html`<button class="btn primary" data-save>حفظ الموعد</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    const f = $('#af', m.el);
    const fill = async () => {
      const d = f.dept.value;
      f.service_id.innerHTML = String(html`<option value="">—</option>${services.filter((s) => s.dept === d).map((s) => html`<option value="${s.id}">${s.name} (${s.price} د.أ)</option>`)}`);
      const sl = await api(`/appointments/slots?date=${f.date.value}&dept=${d}`);
      f.time.value = '';
      $('#aslots', m.el).innerHTML = sl.length ? String(html`${sl.map((s) => html`<button type="button" class="btn xs ${s.free ? '' : 'ghost'}" data-slot="${s.time}" ${s.free ? '' : 'disabled'} title="${s.free} متاح">${s.time}</button>`)}`) : '<span class="small muted">لا توجد أوقات متاحة في هذا اليوم</span>';
    };
    on(m.el, 'change', '#adept, #adate', fill);
    on(m.el, 'click', '[data-slot]', (e, b) => { f.time.value = b.dataset.slot; m.el.querySelectorAll('[data-slot]').forEach((x) => x.classList.toggle('primary', x === b)); });
    on(m.el, 'click', '[data-save]', async () => {
      const v = formData(f);
      if (!v.time) return toast('اختر الوقت', 'err');
      try { await api('/appointments', { method: 'POST', body: v }); m.close(); toast('تم حفظ الموعد وإرسال التأكيد للعميل'); date = v.date; load(); } catch (err) { errToast(err); }
    });
    fill();
  });
  await load();
}
