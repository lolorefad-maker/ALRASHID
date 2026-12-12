// Wash subscriptions (packages) and loyalty points overview
import { api, html, icon, $, on, can, table, fdate, qs, setQs, modal, formData, toast, errToast, confirmBox, state, plate, money, jod, int, PAY } from '../lib.js';

const ST = { active: ['good', 'فعّال'], expired: ['', 'منتهي'], cancelled: ['bad', 'ملغى'] };

export default async function (el, _, { setSub }) {
  let tab = qs().tab || 'subs';
  async function load() {
    setQs({ tab });
    const [plans, subs] = await Promise.all([api('/sub-plans?all=1'), api('/subscriptions' + (tab === 'subs' ? '?status=active' : ''))]);
    const active = subs.filter((s) => s.status === 'active');
    setSub(`${active.length} اشتراك فعّال · ${plans.filter((p) => p.active).length} باقة`);
    const L = state.meta.settings.loyalty || {};
    el.innerHTML = String(html`
      <div class="tabs"><a href="javascript:void 0" data-tab="subs" class="${tab === 'subs' ? 'on' : ''}">الاشتراكات الفعّالة</a><a href="javascript:void 0" data-tab="all" class="${tab === 'all' ? 'on' : ''}">كل الاشتراكات</a><a href="javascript:void 0" data-tab="plans" class="${tab === 'plans' ? 'on' : ''}">الباقات</a></div>
      <div class="row mb wrap"><div class="small muted grow">${L.enabled ? html`${icon('gift', 'sm')} نقاط الولاء: ${L.earn_per_jod} نقطة لكل دينار · النقطة = ${L.point_value} د.أ · أقل استبدال ${L.min_redeem} نقطة` : 'نقاط الولاء متوقفة'}</div>
        ${can('invoices.issue') ? html`<button class="btn primary" data-sell ${plans.some((p) => p.active) ? '' : 'disabled'}>${icon('plus')} بيع اشتراك</button>` : ''}</div>
      ${tab === 'plans' ? html`
        ${can('settings.manage') ? html`<div class="row mb"><span class="grow"></span><button class="btn" data-plan>${icon('plus', 'sm')} باقة جديدة</button></div>` : ''}
        <div class="card">${table([
          { label: 'الباقة', render: (p) => html`<b>${p.name}</b>` }, { label: 'السعر', n: true, render: (p) => jod(p.price) },
          { label: 'المدة', render: (p) => `${p.days} يوم` }, { label: 'الغسلات', render: (p) => (p.washes == null ? 'غير محدود' : int(p.washes)) },
          { label: 'مشتركون الآن', n: true, render: (p) => int(p.active_subs) },
          { label: 'الحالة', render: (p) => html`<span class="badge ${p.active ? 'good' : ''}">${p.active ? 'متاحة' : 'متوقفة'}</span>` },
          { label: '', render: (p) => (can('settings.manage') ? html`<button class="btn xs ghost" data-toggle="${p.id}" data-on="${p.active ? 0 : 1}">${p.active ? 'إيقاف' : 'تفعيل'}</button>` : '') },
        ], plans, { emptyText: 'لا توجد باقات — أضف باقة مثل "غسيل شهري 4 غسلات"' })}</div>` : html`
        <div class="card">${table([
          { label: 'السيارة', render: (s) => plate(s.plate) }, { label: 'العميل', render: (s) => html`${s.customer_name || '—'}<div class="xs muted ltr">${s.phone || ''}</div>` },
          { label: 'الباقة', key: 'plan_name' }, { label: 'من', render: (s) => fdate(s.start_date) }, { label: 'إلى', render: (s) => fdate(s.end_date) },
          { label: 'المستخدم', render: (s) => (s.washes_total == null ? `${s.washes_used} (غير محدود)` : html`<b>${s.washes_used}</b> / ${s.washes_total}`) },
          { label: 'الفاتورة', render: (s) => html`<span class="num small">${s.invoice_number || ''}</span>` },
          { label: 'الحالة', render: (s) => html`<span class="badge ${ST[s.status]?.[0]}">${ST[s.status]?.[1] || s.status}</span>` },
          { label: '', render: (s) => (s.status === 'active' && can('invoices.void') ? html`<button class="btn xs ghost" data-cancel="${s.id}">إلغاء</button>` : '') },
        ], subs, { emptyText: 'لا توجد اشتراكات' })}</div>`}`);
  }
  on(el, 'click', '[data-tab]', (e, a) => { tab = a.dataset.tab; load(); });
  on(el, 'click', '[data-toggle]', async (e, b) => { try { await api('/sub-plans/' + b.dataset.toggle, { method: 'PUT', body: { active: b.dataset.on === '1' } }); load(); } catch (err) { errToast(err); } });
  on(el, 'click', '[data-cancel]', async (e, b) => {
    const reason = await confirmBox('سبب إلغاء الاشتراك؟ (المبلغ لا يُسترد تلقائياً — ألغِ فاتورته إن أردت إرجاع المبلغ)', { reason: true, danger: true });
    if (!reason) return;
    try { await api(`/subscriptions/${b.dataset.cancel}/cancel`, { method: 'POST', body: { reason } }); load(); } catch (err) { errToast(err); }
  });
  on(el, 'click', '[data-plan]', () => {
    const m = modal({
      title: 'باقة اشتراك جديدة',
      body: html`<form class="form cols2" id="pf"><label class="field full"><span>الاسم</span><input class="input" name="name" placeholder="غسيل شهري — 4 غسلات"></label>
        <label class="field"><span>السعر (د.أ شامل الضريبة)</span><input class="input" type="number" step="0.001" name="price"></label>
        <label class="field"><span>المدة بالأيام</span><input class="input" type="number" name="days" value="30"></label>
        <label class="field"><span>عدد الغسلات (فارغ = غير محدود)</span><input class="input" type="number" name="washes" value="4"></label>
        <label class="field"><span>القسم</span><select class="input" name="dept">${state.meta.departments.map((d) => html`<option value="${d.code}" ${d.code === 'wash' ? 'selected' : ''}>${d.name}</option>`)}</select></label></form>`,
      footer: html`<button class="btn primary" data-save>حفظ</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    on(m.el, 'click', '[data-save]', async () => { try { await api('/sub-plans', { method: 'POST', body: formData($('#pf', m.el)) }); m.close(); toast('تمت إضافة الباقة'); tab = 'plans'; load(); } catch (err) { errToast(err); } });
  });
  on(el, 'click', '[data-sell]', async () => {
    const plans = (await api('/sub-plans')).filter((p) => p.active);
    const m = modal({
      title: 'بيع اشتراك',
      body: html`<form class="form cols2" id="sf">
        <label class="field full"><span>الباقة</span><select class="input" name="plan_id">${plans.map((p) => html`<option value="${p.id}">${p.name} — ${money(p.price)} د.أ (${p.days} يوم${p.washes ? `، ${p.washes} غسلات` : ''})</option>`)}</select></label>
        <label class="field"><span>رقم اللوحة</span><input class="input plate" name="plate" placeholder="12-34567"></label>
        <label class="field"><span>طريقة الدفع</span><select class="input" name="payment_method">${['cash', 'card', 'cliq'].map((k) => html`<option value="${k}">${PAY[k]}</option>`)}</select></label>
        <label class="field"><span>اسم العميل</span><input class="input" name="cname"></label>
        <label class="field"><span>موبايل العميل</span><input class="input ltr" name="cphone" placeholder="07XXXXXXXX"></label></form>
        <div class="xs muted">تصدر فاتورة ضريبية بالمبلغ الآن، وتُخصم كل غسلة لاحقاً من الاشتراك على أمر العمل.</div>`,
      footer: html`<button class="btn primary" data-go>بيع وإصدار الفاتورة</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    on(m.el, 'click', '[data-go]', async (e, b) => {
      const v = formData($('#sf', m.el));
      b.disabled = true;
      try {
        const r = await api('/subscriptions/sell', { method: 'POST', body: { plan_id: v.plan_id, plate: v.plate, payment_method: v.payment_method, customer: v.cname || v.cphone ? { name: v.cname, phone: v.cphone } : undefined } });
        m.close(); toast(`تم البيع — فاتورة ${r.invoice.number}، الاشتراك من ${r.subscription.start_date} إلى ${r.subscription.end_date}`); tab = 'subs'; load();
      } catch (err) { errToast(err); b.disabled = false; }
    });
  });
  await load();
}
