import { api, html, icon, $, on, plate, money, int, qty, deptChip, dept, state, can, fdate, fdt, PAY, modal, formData, toast, errToast, empty, donut } from '../lib.js';

export default async function (el, [id], { setTitle, setSub }) {
  let v;
  async function load() {
    v = await api('/vehicles/' + id);
    setTitle(`سجل السيارة ${v.plate}`);
    setSub(`${v.make || ''} ${v.model || ''} — ${v.stats.visits} زيارة · ${money(v.stats.spent)} د.أ`);
    const byDept = Object.entries(v.stats.byDept).map(([k, val]) => ({ label: dept(k).name, value: val, color: dept(k).color }));
    el.innerHTML = String(html`
    <div class="grid g3">
      <div class="card pad">
        <div class="row">${plate(v.plate)}<span class="grow"></span>${can('customers.manage') ? html`<button class="btn sm" data-edit>${icon('edit', 'sm')} تعديل</button>` : ''}</div>
        <div class="col mt small" style="gap:6px">
          <div class="row"><span class="muted grow">السيارة</span><b>${v.make || '—'} ${v.model || ''} ${v.year || ''}</b></div>
          <div class="row"><span class="muted grow">اللون / النوع</span><span>${v.color || '—'} · ${state.meta.sizeClasses[v.size_class] || ''}</span></div>
          <div class="row"><span class="muted grow">العداد</span><span class="num">${v.odometer ? int(v.odometer) + ' كم' : '—'}</span></div>
          <div class="row"><span class="muted grow">العميل</span>${v.customer_id ? html`<a href="#/customer/${v.customer_id}"><b>${v.customer_name}</b></a>` : '—'}</div>
          <div class="row"><span class="muted grow">الهاتف</span><span class="ltr">${v.customer_phone || '—'}</span></div>
        </div>
        ${can('visits.manage') ? html`<a class="btn gold block mt" href="#/reception?new=1&plate=${encodeURIComponent(v.plate)}">${icon('plus')} تسجيل دخول جديد</a>` : ''}
      </div>
      <div class="card pad">
        <h3 style="margin:0 0 12px;font-size:15px">الإنفاق حسب القسم</h3>
        ${byDept.length ? html`<div class="row" style="gap:16px">${donut(byDept, { center: money(v.stats.spent, 0) })}<div class="col small grow">${byDept.map((d) => html`<div class="row"><span class="dot" style="background:${d.color}"></span><span class="grow">${d.label}</span><b class="num">${money(d.value)}</b></div>`)}</div></div>` : empty('لا يوجد')}
      </div>
      <div class="card pad">
        <h3 style="margin:0 0 12px;font-size:15px">المتابعة</h3>
        ${v.nextOil ? html`<div class="alert alert-${v.nextOil.next_change_date < new Date().toISOString().slice(0, 10) ? 'alert' : 'info'}"><span class="ic-box">${icon('oil', 'sm')}</span><div class="small"><b>تغيير الزيت القادم</b><br>${fdate(v.nextOil.next_change_date)}${v.nextOil.next_change_km ? ` أو عند ${int(v.nextOil.next_change_km)} كم` : ''}<br><span class="muted">آخر تغيير ${fdate(v.nextOil.at)} — ${v.nextOil.oil_type || ''}</span></div></div>` : html`<div class="muted small">لا يوجد سجل زيت.</div>`}
        ${v.activeWarranties.length ? html`<div class="col mt-s" style="gap:6px">${v.activeWarranties.map((w) => html`<div class="alert alert-good"><span class="ic-box">${icon('shield', 'sm')}</span><div class="small"><b>${w.description}</b><br>كفالة حتى ${fdate(w.meta.warranty_until)} — فاتورة ${w.number}</div></div>`)}</div>` : ''}
      </div>
    </div>
    <div class="card mt">
      <div class="card-h"><h3>سجل الخدمات الموحد</h3><span class="sub">كل ما اشتراه العميل لهذه السيارة ومتى</span></div>
      <div class="card-b">
        ${v.history.length ? html`<div class="timeline">${v.history.map((h, i) => html`<div class="tl-item" data-n="${v.history.length - i}">
          <div class="row wrap"><b>${fdt(h.issued_at || h.entered_at)}</b>${h.status === 'void' ? html`<span class="badge bad">ملغاة</span>` : ''}<a class="badge" href="#/job/${h.id}">${h.number || 'مسودة'}</a>
            ${h.odometer ? html`<span class="badge">${int(h.odometer)} كم</span>` : ''}<span class="grow"></span><b class="num">${money(h.total)} د.أ</b> <span class="badge">${PAY[h.payment_method]}</span></div>
          <div class="col mt-s" style="gap:4px">${h.lines.map((l) => html`<div class="row small">${deptChip(l.dept)}<span class="grow">${l.description} ${l.qty !== 1 ? html`<span class="muted">× ${qty(l.qty)}</span>` : ''}
            ${l.meta.fault_type ? html`<span class="muted"> — عطل: ${l.meta.fault_type}</span>` : ''}${l.meta.tire_size ? html`<span class="muted"> — ${l.meta.tire_size}</span>` : ''}${l.worker ? html`<span class="faint"> · ${l.worker}</span>` : ''}</span><span class="num muted">${money(l.line_total)}</span></div>`)}</div>
        </div>`)}</div>` : empty('لا توجد زيارات بعد', 'car')}
      </div>
    </div>`);
  }
  on(el, 'click', '[data-edit]', () => {
      const m = modal({
        title: 'تعديل بيانات السيارة',
        body: html`<form class="form cols2" id="vf">
          <label class="field"><span>اللوحة</span><input class="input" name="plate" value="${v.plate}" dir="ltr"></label>
          <label class="field"><span>النوع</span><select class="input" name="size_class">${Object.entries(state.meta.sizeClasses).map(([k, l]) => html`<option value="${k}" ${k === v.size_class ? 'selected' : ''}>${l}</option>`)}</select></label>
          <label class="field"><span>الشركة</span><input class="input" name="make" value="${v.make || ''}"></label>
          <label class="field"><span>الموديل</span><input class="input" name="model" value="${v.model || ''}"></label>
          <label class="field"><span>سنة الصنع</span><input class="input" name="year" value="${v.year || ''}"></label>
          <label class="field"><span>اللون</span><input class="input" name="color" value="${v.color || ''}"></label>
          <label class="field full"><span>ملاحظات</span><input class="input" name="notes" value="${v.notes || ''}"></label></form>`,
        footer: html`<button class="btn primary" data-save>حفظ</button><button class="btn ghost" data-close>إلغاء</button>`,
      });
      on(m.el, 'click', '[data-save]', async () => { try { await api('/vehicles/' + id, { method: 'PUT', body: formData($('#vf', m.el)) }); m.close(); toast('تم الحفظ'); load(); } catch (e) { errToast(e); } });
  });
  await load();
}
