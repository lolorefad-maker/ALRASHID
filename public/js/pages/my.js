// Worker / department manager view: today's jobs with start/finish buttons (works well on a phone at the bay)
import { api, html, icon, on, plate, money, deptChip, ftime, mins, errToast, empty, state } from '../lib.js';

export default async function (el, _, { setSub }) {
  async function load() {
    const rows = await api('/my/jobs');
    const active = rows.filter((r) => r.invoice_status === 'draft');
    setSub(`${active.length} مهمة مفتوحة · ${rows.length} مهمة اليوم`);
    el.innerHTML = String(html`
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
