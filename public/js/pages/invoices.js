import { api, html, icon, $, on, plate, money, deptChip, state, can, table, bindRows, fdt, PAY, qs, setQs, today, addDays, rangePicker, bindRange, debounce, download, ftime, empty } from '../lib.js';
import { onLive } from '../live.js';

export default async function (el, _, { setSub }) {
  const q = qs();
  let f = { from: q.from || addDays(today(), -6), to: q.to || today(), status: q.status || '', method: q.method || '', dept: q.dept || '', q: q.q || '', unpaid: q.unpaid || '' };
  async function load() {
    setQs(f);
    const params = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
    const [rows, cams] = await Promise.all([api('/invoices?' + params), api(`/invoices?status=draft&source=camera&from=${addDays(today(), -3)}&to=${today()}`)]);
    const issued = rows.filter((r) => r.status === 'issued');
    const total = issued.reduce((a, r) => a + r.total, 0);
    const unpaid = issued.reduce((a, r) => a + (r.total - r.paid), 0);
    setSub(`${issued.length} فاتورة صادرة · ${money(total)} د.أ`);
    el.innerHTML = String(html`
      <div class="card pad mb"><div class="row wrap">
        ${rangePicker(f.from, f.to)}
        <select class="input" style="width:140px" data-f="status"><option value="">الصادرة والملغاة</option><option value="issued" ${f.status === 'issued' ? 'selected' : ''}>صادرة</option><option value="void" ${f.status === 'void' ? 'selected' : ''}>ملغاة</option><option value="draft" ${f.status === 'draft' ? 'selected' : ''}>مسودات</option></select>
        <select class="input" style="width:130px" data-f="method"><option value="">كل طرق الدفع</option>${Object.entries(PAY).map(([k, v]) => html`<option value="${k}" ${f.method === k ? 'selected' : ''}>${v}</option>`)}</select>
        <select class="input" style="width:140px" data-f="dept"><option value="">كل الأقسام</option>${state.meta.departments.map((d) => html`<option value="${d.code}" ${f.dept === d.code ? 'selected' : ''}>${d.name}</option>`)}</select>
        <label class="check"><input type="checkbox" data-f="unpaid" ${f.unpaid ? 'checked' : ''}> غير مسددة فقط</label>
        <input class="input" style="width:200px" data-f="q" value="${f.q}" placeholder="رقم / لوحة / عميل">
        <span class="grow"></span>
        ${can('export.data') ? html`<button class="btn sm" data-export>${icon('download', 'sm')} Excel</button>` : ''}
      </div></div>
      <div class="grid g4 mb">
        <div class="card kpi"><div class="lbl">إجمالي المبيعات</div><div class="val">${money(total)}<small>د.أ</small></div></div>
        <div class="card kpi"><div class="lbl">عدد الفواتير</div><div class="val">${issued.length}</div></div>
        <div class="card kpi"><div class="lbl">غير مسدد (ذمم)</div><div class="val c-warn">${money(unpaid)}<small>د.أ</small></div></div>
        <div class="card kpi"><div class="lbl">ملغاة</div><div class="val ${rows.some((r) => r.status === 'void') ? 'c-bad' : ''}">${rows.filter((r) => r.status === 'void').length}</div></div>
      </div>
      <div class="card mb"><div class="card-h"><h3>${icon('camera', 'sm')} سيارات الكاميرا — فواتير مفتوحة</h3><span class="badge">${cams.length}</span><span class="grow"></span><span class="xs muted">كل سيارة تدخل تفتح فاتورتها هنا تلقائياً</span></div>
        <div class="card-b">${cams.length ? html`<div class="cam-inv">${cams.slice(0, 40).map((r) => html`<a class="cam-i" href="#/job/${r.id}">${r.image_url ? html`<img src="${r.image_url}" alt="" loading="lazy">` : html`<span class="noimg">${icon('car')}</span>`}
          <span class="col" style="gap:4px;min-width:0"><span>${plate(r.plate)}</span><b class="small"><bdi>${[r.make, r.model].filter(Boolean).join(' ') || 'سيارة'}</bdi></b><span class="xs muted">${r.customer_name || 'زبون غير محدد'} · ${ftime(r.entered_at || r.created_at)}${r.exited_at ? ' · غادرت' : ''}</span>
          <span class="row" style="gap:6px"><b class="num small">${money(r.total, 3)}</b><span class="badge ${r.n_lines ? 'warn' : ''}">${r.n_lines ? `${r.n_lines} بند` : 'بدون خدمات بعد'}</span></span></span><span class="btn xs">${icon('edit', 'sm')} تعديل</span></a>`)}</div>` : empty('لا توجد سيارات بانتظار الفوترة', 'car')}</div></div>
      <div class="card">${table([
        { label: 'رقم الفاتورة', render: (r) => html`<b class="num">${r.number || 'مسودة #' + r.id}</b>` },
        { label: 'اللوحة', render: (r) => (r.plate ? plate(r.plate) : '—') },
        { label: 'العميل', render: (r) => r.customer_name || html`<span class="faint">نقدي</span>` },
        { label: 'الأقسام', render: (r) => (r.depts || '').split(',').filter(Boolean).map(deptChip) },
        { label: 'التاريخ', render: (r) => html`<span class="small muted">${fdt(r.issued_at || r.created_at)}</span>` },
        { label: 'الدفع', render: (r) => html`<span class="badge">${PAY[r.payment_method]}</span>` },
        { label: 'الحالة', render: (r) => r.status === 'void' ? html`<span class="badge bad">ملغاة</span>` : r.status === 'draft' ? html`<span class="badge warn">مسودة</span>` : r.total - r.paid > 0.0005 ? html`<span class="badge warn">متبقي ${money(r.total - r.paid)}</span>` : html`<span class="badge good">مدفوعة</span>` },
        { label: 'الإجمالي', n: true, render: (r) => html`<b>${money(r.total, 3)}</b>` },
        { label: '', render: (r) => r.status === 'void' ? '' : html`<a class="btn xs" href="#/job/${r.id}">${icon('edit', 'sm')} ${r.status === 'draft' || can('invoices.void') ? 'تعديل' : 'فتح'}</a>` },
      ], rows, { onRow: true, rowClass: (r) => (r.status === 'void' ? 'void' : '') })}</div>`);
    bindRows(el, rows, (r) => (location.hash = '#/job/' + r.id));
  }
  bindRange(el, (from, to) => { f = { ...f, from, to }; load(); });
  on(el, 'change', 'select[data-f],input[type=checkbox][data-f]', (e, s) => { f[s.dataset.f] = s.type === 'checkbox' ? (s.checked ? '1' : '') : s.value; load(); });
  on(el, 'input', 'input[data-f=q]', debounce((e) => { f.q = e.target.value; load().then(() => { const i = $('input[data-f=q]', el); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 400));
  on(el, 'click', '[data-export]', () => download(`/api/export/invoices?from=${f.from}&to=${f.to}`));
  await load();
  onLive(debounce((m) => { if (m?.t === 'changed' && el.isConnected && !el.contains(document.activeElement?.closest?.('input,select'))) load(); }, 400), el);
}
