// Worker / department manager view: today's jobs with start/finish buttons (works well on a phone at the bay)
import { api, html, icon, on, plate, money, deptChip, ftime, mins, errToast, empty, state, can } from '../lib.js';

export default async function (el, _, { setSub }) {
  async function load() {
    const [rows, cars] = await Promise.all([api('/my/jobs'), can('invoices.create') && state.user.role === 'dept_manager' && state.user.depts?.length ? api('/my/cars') : Promise.resolve(null)]);
    const active = rows.filter((r) => r.invoice_status === 'draft');
    const myDepts = (state.user.depts || []).map((d) => state.meta.departments.find((x) => x.code === d)?.name).filter(Boolean).join('، ');
    setSub(`${myDepts ? myDepts + ' — ' : ''}${active.length} مهمة مفتوحة · ${rows.length} مهمة اليوم`);
    el.innerHTML = String(html`
      ${cars ? html`<div class="card mb"><div class="card-h"><h3>${icon('car', 'sm')} السيارات داخل المركز الآن</h3><span class="grow"></span><span class="badge">${cars.length}</span></div>
        <div class="card-b">${cars.length ? html`<div class="grid g4">${cars.map((c) => html`<a class="card pad col" style="gap:6px;text-decoration:none;color:inherit" href="#/job/${c.invoice_id}">
          <div class="row">${plate(c.plate || '—')}<span class="grow"></span>${c.my_open ? html`<span class="badge warn">${c.my_open} قيد العمل</span>` : c.my_lines ? html`<span class="badge good">عليها شغل لقسمك</span>` : ''}</div>
          <div class="small"><b>${c.make || ''} ${c.model || ''}</b> <span class="muted">${c.color || ''}</span></div>
          <div class="xs muted">دخلت ${ftime(c.entered_at)} · ${c.my_lines ? 'فتح أمر العمل' : 'إضافة شغل القسم'} ←</div></a>`)}</div>` : empty('لا توجد سيارات داخل المركز الآن', 'car')}</div></div>` : ''}
      <h3 class="mb" style="font-size:15px">${icon('wrench', 'sm')} مهام القسم اليوم</h3>
      ${rows.length ? html`<div class="grid g3">${rows.map((l) => html`<div class="card pad col" style="gap:8px">
        <div class="row">${plate(l.plate || '—')}<span class="grow"></span>${deptChip(l.dept)}</div>
        <b>${l.description}</b>
        <div class="small muted">${l.worker_name || 'بدون عامل'} · ${money(l.line_total)} د.أ${l.duration_min != null ? ' · ' + mins(l.duration_min) : ''}</div>
        <div class="row">
          ${l.invoice_status !== 'draft' ? html`<span class="badge good">تم وأُصدرت الفاتورة</span>` :
            l.kind !== 'service' ? html`<span class="badge">منتج</span>` :
            l.finished_at ? html`<span class="badge good">انتهى ${ftime(l.finished_at)}</span>` :
            l.started_at ? html`<span class="badge warn"><i class="pulse"></i> بدأ ${ftime(l.started_at)}</span><span class="grow"></span><button class="btn good" data-a="finish" data-inv="${l.invoice_id}" data-l="${l.id}">${icon('check', 'sm')} إنهاء</button>` :
            html`<span class="grow"></span><button class="btn primary" data-a="start" data-inv="${l.invoice_id}" data-l="${l.id}">${icon('play', 'sm')} بدء العمل</button>`}
          <a class="btn sm ghost" href="#/job/${l.invoice_id}">فتح</a>
        </div></div>`)}</div>` : html`<div class="card">${empty('لا توجد مهام اليوم بعد', 'wrench')}</div>`}`);
  }
  on(el, 'click', '[data-a]', async (e, b) => {
    try { await api(`/invoices/${b.dataset.inv}/lines/${b.dataset.l}/${b.dataset.a}`, { method: 'POST' }); load(); } catch (err) { errToast(err); }
  });
  await load();
}
