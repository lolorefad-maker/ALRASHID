import { api, html, icon, on, plate, money, fdate, fdt, PAY, table, bindRows, can, empty } from '../lib.js';
import { customerForm, waLink } from './customers.js';

export default async function (el, [id], { setTitle, setSub }) {
  let c;
  on(el, 'click', '[data-edit]', () => customerForm(c, load));
  async function load() {
    c = await api('/customers/' + id);
    setTitle(c.name);
    setSub(`${c.type === 'company' ? 'شركة' : 'فرد'} · ${c.invoices.filter((i) => i.status === 'issued').length} فاتورة`);
    const spent = c.invoices.filter((i) => i.status === 'issued').reduce((a, i) => a + i.total, 0);
    el.innerHTML = String(html`
      <div class="grid g4">
        <div class="card kpi"><div class="lbl">الهاتف</div><div class="val ltr" style="font-size:20px">${c.phone || '—'}</div>
          ${c.phone ? html`<a class="btn xs good mt-s" target="_blank" rel="noopener" href="${waLink(c.phone, `مرحباً ${c.name}`)}">${icon('phone', 'sm')} واتساب</a>` : ''}</div>
        <div class="card kpi"><div class="lbl">إجمالي الإنفاق</div><div class="val">${money(spent)}<small>د.أ</small></div></div>
        <div class="card kpi"><div class="lbl">الرصيد المستحق (ذمم)</div><div class="val ${c.balance > 0 ? 'c-warn' : ''}">${money(c.balance)}<small>د.أ</small></div>${c.credit_limit ? html`<div class="delta muted">السقف ${money(c.credit_limit)}</div>` : ''}</div>
        <div class="card kpi"><div class="lbl">السيارات</div><div class="val">${c.vehicles.length}</div><button class="btn xs mt-s" data-edit>${icon('edit', 'sm')} تعديل البيانات</button></div>
      </div>
      <div class="card mt"><div class="card-h"><h3>السيارات</h3></div><div class="card-b row wrap">
        ${c.vehicles.map((v) => html`<a class="card pad row" href="#/vehicle/${v.id}" style="min-width:240px">${plate(v.plate)}<div><b>${v.make || ''} ${v.model || ''}</b><div class="xs muted">${v.color || ''}</div></div></a>`)}
        ${!c.vehicles.length ? html`<span class="muted small">لا يوجد</span>` : ''}</div></div>
      <div class="grid g2 mt">
        <div class="card"><div class="card-h"><h3>الفواتير</h3></div>${table([
          { label: 'الرقم', render: (r) => html`<b class="num">${r.number}</b>` },
          { label: 'التاريخ', render: (r) => html`<span class="small muted">${fdt(r.issued_at)}</span>` },
          { label: 'الدفع', render: (r) => PAY[r.payment_method] },
          { label: 'الحالة', render: (r) => (r.status === 'void' ? html`<span class="badge bad">ملغاة</span>` : r.total - r.paid > 0.0005 ? html`<span class="badge warn">متبقي ${money(r.total - r.paid)}</span>` : html`<span class="badge good">مدفوعة</span>`) },
          { label: 'المبلغ', n: true, render: (r) => money(r.total) },
        ], c.invoices, { onRow: true, rowClass: (r) => (r.status === 'void' ? 'void' : '') })}</div>
        <div class="card"><div class="card-h"><h3>الدفعات</h3></div>${table([
          { label: 'التاريخ', render: (r) => html`<span class="small muted">${fdt(r.received_at)}</span>` },
          { label: 'الطريقة', render: (r) => PAY[r.method] || r.method },
          { label: 'ملاحظة', render: (r) => html`<span class="small">${r.note || ''}</span>` },
          { label: 'المبلغ', n: true, render: (r) => html`<b class="${r.amount < 0 ? 'c-bad' : ''}">${money(r.amount)}</b>` },
        ], c.payments)}</div>
      </div>`);
    bindRows(el.querySelector('.grid.g2 .card'), c.invoices, (r) => (location.hash = '#/job/' + r.id));
  }
  await load();
}
