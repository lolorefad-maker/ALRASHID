import { api, html, icon, $, on, plate, money, int, table, bindRows, fdate, qs, setQs, debounce, modal, formData, toast, errToast, state, can, empty } from '../lib.js';

export const waLink = (phone, text) => {
  let p = String(phone || '').replace(/\D/g, '');
  if (p.startsWith('0')) p = '962' + p.slice(1);
  return `https://wa.me/${p}?text=${encodeURIComponent(text)}`;
};

export default async function (el, _, { setSub }) {
  let tab = qs().tab || 'customers';
  let q = qs().q || '';
  async function load() {
    setQs({ tab, q });
    let body;
    if (tab === 'customers') {
      const rows = await api('/customers' + (q ? '?q=' + encodeURIComponent(q) : ''));
      setSub(`${rows.length} عميل`);
      body = html`<div class="card">${table([
        { label: 'العميل', render: (r) => html`<b>${r.name}</b>${r.type === 'company' ? html` <span class="badge info">شركة</span>` : ''}` },
        { label: 'الهاتف', render: (r) => html`<span class="ltr">${r.phone || '—'}</span>` },
        { label: 'السيارات', n: true, key: 'vehicles' },
        { label: 'الزيارات', n: true, key: 'visits' },
        { label: 'إجمالي الإنفاق', n: true, render: (r) => money(r.spent) },
        { label: 'الرصيد (ذمم)', n: true, render: (r) => (r.balance > 0.0005 ? html`<b class="c-warn">${money(r.balance)}</b>` : html`<span class="faint">—</span>`) },
        { label: 'آخر زيارة', render: (r) => html`<span class="small muted">${fdate(r.last_visit)}</span>` },
      ], rows, { onRow: true })}</div>`;
      el.innerHTML = String(shell(body));
      bindRows(el, rows, (r) => (location.hash = '#/customer/' + r.id));
    } else if (tab === 'vehicles') {
      const rows = await api('/vehicles' + (q ? '?q=' + encodeURIComponent(q) : ''));
      setSub(`${rows.length} سيارة`);
      body = html`<div class="card">${table([
        { label: 'اللوحة', render: (r) => plate(r.plate) },
        { label: 'السيارة', render: (r) => html`<b>${r.make || ''} ${r.model || ''}</b> <span class="muted small">${r.year || ''} ${r.color || ''}</span>` },
        { label: 'النوع', render: (r) => state.meta.sizeClasses[r.size_class] || '' },
        { label: 'العميل', render: (r) => r.customer_name || '—' },
        { label: 'الزيارات', n: true, key: 'visits' },
        { label: 'آخر زيارة', render: (r) => html`<span class="small muted">${fdate(r.last_visit)}</span>` },
      ], rows, { onRow: true })}</div>`;
      el.innerHTML = String(shell(body));
      bindRows(el, rows, (r) => (location.hash = '#/vehicle/' + r.id));
    } else {
      const rows = await api('/reminders/oil?days=14');
      const biz = state.meta.settings.business;
      setSub(`${rows.length} سيارة موعد تغيير زيتها خلال 14 يوم أو متأخر`);
      body = html`<div class="card">${table([
        { label: 'اللوحة', render: (r) => plate(r.plate) },
        { label: 'السيارة', render: (r) => `${r.make || ''} ${r.model || ''}` },
        { label: 'العميل', render: (r) => html`<b>${r.customer_name || '—'}</b> <span class="ltr muted small">${r.phone || ''}</span>` },
        { label: 'آخر تغيير', render: (r) => html`<span class="small">${fdate(r.last_change)} — ${r.oil_type || ''}</span>` },
        { label: 'الموعد', render: (r) => html`<span class="badge ${r.overdue ? 'bad' : 'warn'}">${r.overdue ? 'متأخر · ' : ''}${fdate(r.due_date)}${r.due_km ? ` / ${int(r.due_km)} كم` : ''}</span>` },
        { label: '', render: (r) => (r.phone ? html`<a class="btn xs good" target="_blank" rel="noopener" href="${waLink(r.phone, `مرحباً ${r.customer_name || ''} 👋\nنذكّرك أن موعد تغيير زيت سيارتك (${r.plate}) ${r.overdue ? 'قد حان' : 'يقترب'} بتاريخ ${r.due_date}.\nبانتظارك في ${biz.name} 🚗 ${biz.phone || ''}`)}">${icon('phone', 'sm')} واتساب</a>` : '') },
      ], rows, { emptyText: 'لا توجد مواعيد قريبة' })}</div>`;
      el.innerHTML = String(shell(body));
    }
  }
  const shell = (body) => html`
    <div class="tabs">${[['customers', 'العملاء', 'users'], ['vehicles', 'السيارات', 'car'], ['reminders', 'تذكير تغيير الزيت', 'oil']].map(([k, l, i]) => html`<a href="javascript:void 0" data-tab="${k}" class="${tab === k ? 'on' : ''}">${icon(i, 'sm')} ${l}</a>`)}</div>
    ${tab !== 'reminders' ? html`<div class="row mb"><input class="input" style="max-width:320px" id="cq" value="${q}" placeholder="${tab === 'vehicles' ? 'رقم اللوحة' : 'الاسم أو الهاتف'}"><span class="grow"></span>
      ${tab === 'customers' ? html`<button class="btn primary" data-new>${icon('plus')} عميل جديد</button>` : ''}</div>` : ''}
    ${body}`;
  on(el, 'click', '[data-tab]', (e, a) => { tab = a.dataset.tab; q = ''; load(); });
  on(el, 'input', '#cq', debounce((e) => { q = e.target.value; load().then(() => { const i = $('#cq', el); i?.focus(); i?.setSelectionRange(i.value.length, i.value.length); }); }, 350));
  on(el, 'click', '[data-new]', () => customerForm({}, load));
  await load();
}

export function customerForm(c, done) {
  const m = modal({
    title: c.id ? 'تعديل العميل' : 'عميل جديد',
    body: html`<form class="form cols2" id="cf">
      <label class="field"><span>الاسم</span><input class="input" name="name" value="${c.name || ''}" required></label>
      <label class="field"><span>الهاتف</span><input class="input" name="phone" value="${c.phone || ''}" dir="ltr"></label>
      <label class="field"><span>النوع</span><select class="input" name="type"><option value="individual">فرد</option><option value="company" ${c.type === 'company' ? 'selected' : ''}>شركة</option></select></label>
      <label class="field"><span>المدينة</span><input class="input" name="city" value="${c.city || ''}"></label>
      <label class="field"><span>الرقم الضريبي (للشركات)</span><input class="input" name="tax_number" value="${c.tax_number || ''}" dir="ltr"></label>
      <label class="field"><span>الرقم الوطني</span><input class="input" name="national_id" value="${c.national_id || ''}" dir="ltr"></label>
      <label class="field"><span>سقف الذمم (د.أ)</span><input class="input" name="credit_limit" value="${c.credit_limit || 0}" inputmode="decimal"></label>
      <label class="field full"><span>ملاحظات</span><textarea class="input" name="notes">${c.notes || ''}</textarea></label>
    </form>`,
    footer: html`<button class="btn primary" data-save>حفظ</button><button class="btn ghost" data-close>إلغاء</button>`,
  });
  on(m.el, 'click', '[data-save]', async () => {
    try {
      const d = formData($('#cf', m.el));
      if (c.id) await api('/customers/' + c.id, { method: 'PUT', body: d }); else await api('/customers', { method: 'POST', body: d });
      toast('تم الحفظ'); m.close(); done?.();
    } catch (e) { errToast(e); }
  });
}
