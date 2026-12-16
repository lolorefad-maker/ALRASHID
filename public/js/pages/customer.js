import { api, html, icon, on, plate, money, fdate, fdt, PAY, table, bindRows, can, empty, toast, errToast, state } from '../lib.js';
import { customerForm, waLink } from './customers.js';

export default async function (el, [id], { setTitle, setSub }) {
  let c;
  on(el, 'click', '[data-edit]', () => customerForm(c, load));
  on(el, 'change', '[data-nomsg]', async (e) => { try { await api('/customers/' + id, { method: 'PUT', body: { no_messages: e.target.checked } }); toast(e.target.checked ? 'لن تصله رسائل' : 'تم تفعيل الرسائل'); } catch (err) { errToast(err); } });
  on(el, 'click', '[data-copyportal]', (e, b) => { navigator.clipboard?.writeText(b.dataset.copyportal).then(() => toast('نُسخ الرابط')).catch(() => prompt('الرابط', b.dataset.copyportal)); });
  on(el, 'click', '[data-sendportal]', async () => { try { await api(`/customers/${id}/portal-send`, { method: 'POST' }); toast('أُضيفت الرسالة لصندوق الرسائل'); } catch (err) { errToast(err); } });
  on(el, 'click', '[data-refby]', async () => { const code = prompt('كود دعوة الصديق (مثل R12345A)'); if (!code) return; try { const r = await api(`/customers/${id}/referral`, { method: 'POST', body: { code } }); toast('مدعو من ' + r.referred_by.name); load(); } catch (err) { errToast(err); } });
  async function load() {
    c = await api('/customers/' + id);
    const loy = await api(`/customers/${id}/loyalty`).catch(() => null);
    const gr = await api(`/customers/${id}/growth`).catch(() => null);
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
      ${loy ? html`<div class="grid g2 mt">
        <div class="card pad"><div class="row"><h3 style="margin:0;font-size:15px" class="grow">${icon('gift', 'sm')} نقاط الولاء</h3><b class="num" style="font-size:22px">${loy.balance}</b><small class="muted">نقطة ≈ ${money(loy.value)} د.أ</small></div>
          ${loy.moves.length ? html`<div class="col mt small" style="gap:4px">${loy.moves.slice(0, 6).map((m) => html`<div class="row"><span class="grow muted">${fdt(m.created_at)} · ${{ earn: 'ربح', redeem: 'استبدال', reverse: 'إلغاء', feedback: 'تقييم الزيارة', referral: 'دعوة صديق', referral_friend: 'هدية الدعوة' }[m.kind] || m.kind} ${m.number || ''}</span><b class="num ${m.points < 0 ? 'c-bad' : 'c-good'}">${m.points > 0 ? '+' : ''}${m.points}</b></div>`)}</div>` : html`<div class="small muted mt">لا توجد حركات بعد</div>`}</div>
        <div class="card pad"><h3 style="margin:0 0 8px;font-size:15px">${icon('calendar', 'sm')} الاشتراكات والرسائل</h3>
          ${loy.subscriptions.length ? loy.subscriptions.slice(0, 4).map((x) => html`<div class="row small"><span class="grow">${plate(x.plate)} ${x.plan_name}</span><span class="muted">${x.status === 'active' ? `حتى ${fdate(x.end_date)} · ${x.washes_total == null ? 'غير محدود' : `${x.washes_used}/${x.washes_total}`}` : x.status === 'expired' ? 'منتهي' : 'ملغى'}</span></div>`) : html`<div class="small muted">لا توجد اشتراكات</div>`}
          <label class="check mt"><input type="checkbox" data-nomsg ${c.no_messages ? 'checked' : ''}> العميل لا يريد رسائل (واتساب / SMS)</label></div>
      </div>` : ''}
      ${gr ? html`<div class="card pad mt"><div class="row wrap" style="gap:10px"><h3 style="margin:0;font-size:15px" class="grow">${icon('gift', 'sm')} ادعُ صديق والصفحة الشخصية</h3>
        <span class="small">كود دعوته: <b class="ltr" style="font-family:monospace">${gr.ref_code}</b></span>
        ${gr.referred_by ? html`<span class="badge">مدعو من ${gr.referred_by.name}</span>` : html`<button class="btn xs" data-refby>${icon('plus', 'sm')} كود الدعوة</button>`}
        <button class="btn xs" data-copyportal="${gr.portal}">${icon('copy', 'sm')} نسخ رابط صفحته</button>
        ${c.phone ? html`<button class="btn xs good" data-sendportal>${icon('send', 'sm')} أرسل له صفحته</button>` : ''}</div>
        ${gr.feedback.length ? html`<div class="small mt muted">آخر تقييماته: ${gr.feedback.map((f) => html`<span class="badge" title="${f.comment || ''}">${'★'.repeat(f.score)} ${f.number}</span> `)}</div>` : ''}</div>` : ''}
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
