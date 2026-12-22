// Job card / invoice: department-specific forms, worker timing, issuing, payment, void, print
import {
  api, html, raw, icon, $, $$, on, listenScanner, cameraScan, cameraScanSupported, plate, money, qty, deptChip, dept, state, can, canDept, toast, errToast, modal, confirmBox,
  ftime, fdt, mins, PAY, DEPT_ICON, formData, empty, esc, fdate, addDays, today, isMeasured, askQty, parseQty, picImg, carPic,
} from '../lib.js';

let cache = { services: null, items: null, employees: null };
async function catalogs(force) {
  if (!cache.services || force) {
    [cache.services, cache.items, cache.employees] = await Promise.all([api('/services'), api('/items'), api('/employees')]);
  }
  return cache;
}

export default async function (el, [id], { setTitle, setSub }) {
  let inv;
  async function load() {
    inv = await api('/invoices/' + id);
    render();
  }
  function render() {
    const draft = inv.status === 'draft';
    setTitle(draft ? 'أمر العمل' : inv.status === 'void' ? `فاتورة ملغاة ${inv.number}` : `فاتورة ${inv.number}`);
    setSub(`${inv.plate || ''} — دخلت ${fdt(inv.entered_at || inv.created_at)}`);
    const groups = [];
    for (const l of inv.lines) {
      let g = groups.find((x) => x.id === l.group_id && x.dept === l.dept);
      if (!g) groups.push((g = { id: l.group_id, dept: l.dept, lines: [] }));
      g.lines.push(l);
    }
    const showCost = can('costs.view');
    el.innerHTML = String(html`
    <div class="grid g3">
      <div class="span2 col" style="gap:16px">
        <div class="card pad">
          <div class="row wrap">
            ${plate(inv.plate || '—')}
            <div class="grow"><b>${inv.make || ''} ${inv.model || ''}</b> <span class="muted small">${inv.color || ''} ${inv.size_class ? '· ' + state.meta.sizeClasses[inv.size_class] : ''}</span>
              <div class="small muted">${inv.customer_name ? html`<a href="#/customer/${inv.customer_id}">${inv.customer_name}</a> <span class="ltr">${inv.customer_phone || ''}</span>` : 'عميل نقدي (غير محدد)'}${inv.visit_odometer ? ` · العداد ${qty(inv.visit_odometer)} كم` : ''}</div></div>
            ${draft && can('invoices.create') && !inv.dept_view ? html`<button class="btn sm" data-act="customer">${icon('users', 'sm')} ${inv.customer_id ? 'تغيير العميل' : 'تحديد العميل'}</button>` : ''}
            ${inv.vehicle_id && can('customers.manage') ? html`<a class="btn sm" href="#/vehicle/${inv.vehicle_id}">${icon('clock', 'sm')} سجل السيارة</a>` : ''}
          </div>
          ${inv.work_order || inv.replaces || inv.replaced_by ? html`<div class="row wrap small mt-s" style="gap:8px">${inv.work_order ? html`<span class="badge">أمر العمل <span class="ltr">${inv.work_order}</span></span>` : ''}
            ${draft && inv.work_order && inv.work_order_confirmed === false && can('visits.manage') ? html`<span class="badge warn">فتحتها الكاميرا — لم يؤكدها الاستقبال</span><a href="#/reception?v=confirm">تأكيد الزبون</a>` : ''}
            ${inv.replaces ? html`<span class="badge info">بديلة عن <a href="#/job/${inv.replaces.id}">${inv.replaces.number}</a></span>` : ''}${inv.replaced_by ? html`<span class="badge info">بديلتها <a href="#/job/${inv.replaced_by.id}">${inv.replaced_by.number || 'مسودة مفتوحة'}</a></span>` : ''}</div>` : ''}
          ${!inv.make && inv.plate && draft ? html`<div id="mmr"></div>` : ''}
        </div>

        ${inv.subscription ? html`<div class="alert alert-info"><span class="ic-box">${icon('gift', 'sm')}</span><div class="grow small"><b>السيارة مشتركة: ${inv.subscription.plan_name}</b> — حتى ${fdate(inv.subscription.end_date)}${inv.subscription.remaining != null ? ` · باقي ${inv.subscription.remaining} غسلة` : ' · غير محدود'}. اضغط "من الاشتراك" على خدمة الغسيل لتصبح مجانية.</div></div>` : ''}
        ${draft && can('invoices.create') ? html`<div class="card pad">
          <div class="row mb wrap"><h3 style="margin:0;font-size:15px;white-space:nowrap" class="grow">إضافة خدمة من قسم</h3>
            <label class="search" style="width:260px">${icon('barcode', 'sm')}<input id="jbc" data-scan placeholder="امسح باركود منتج لإضافته"></label>
            ${cameraScanSupported() ? html`<button class="btn icon" data-jcam title="مسح بالكاميرا">${icon('camera', 'sm')}</button>` : ''}</div>
          <div class="dept-pick">${state.meta.departments.filter((d) => canDept(d.code)).map((d) => html`<button data-add="${d.code}" style="--dc:${d.color}"><span class="ic-box">${icon(DEPT_ICON[d.code] || 'box', 'lg')}</span>${d.name}</button>`)}</div>
        </div>` : ''}

        ${inv.status === 'issued' && can('invoices.amend') && inv.einv_status !== 'submitted' ? html`<div class="card pad">
          <div class="row mb wrap"><h3 style="margin:0;font-size:15px" class="grow">${icon('plus', 'sm')} نسيت إشي؟ أضف على الفاتورة</h3><span class="xs muted">تُضاف البنود بنفس رقم الفاتورة، يُخصم المخزون، ويظهر الفرق للقبض — مع سبب يُسجل في سجل التدقيق</span></div>
          <div class="dept-pick">${state.meta.departments.filter((d) => canDept(d.code)).map((d) => html`<button data-amend="${d.code}" style="--dc:${d.color}"><span class="ic-box">${icon(DEPT_ICON[d.code] || 'box', 'lg')}</span>${d.name}</button>`)}</div>
        </div>` : ''}

        <div class="card">
          <div class="card-h"><h3>الخدمات والمنتجات</h3><span class="grow"></span><span class="badge">${inv.lines.length} بند</span></div>
          ${(inv.stays || []).filter((st) => !groups.some((g) => g.dept === st.dept)).map((st) => html`<div class="card-b small" style="padding-bottom:0">${icon('clock', 'sm')} ${st.inside ? html`السيارة <b>داخل ${dept(st.dept).name}</b> منذ <b>${Math.round(st.minutes)} دقيقة</b> (دخلت ${ftime(st.entered_at)})` : html`بقيت في ${dept(st.dept).name} <b>${Math.round(st.minutes)} دقيقة</b> (${ftime(st.entered_at)} ← ${ftime(st.exited_at)})${st.exit_source === 'gate' ? ' — تقديري' : ''}`} <span class="muted">— لم تُضف خدمة ${dept(st.dept).name} لأمر العمل بعد</span></div>`)}
          <div class="card-b">
            ${groups.length ? groups.map((g) => html`<div class="line-grp">
              <div class="line-grp-h">${deptChip(g.dept)}${(inv.stays || []).filter((st) => st.dept === g.dept).map((st) => html` <span class="badge ${st.inside ? 'info' : ''}" title="حسب كاميرا ${dept(g.dept).name}: دخلت ${ftime(st.entered_at)}${st.exited_at ? ` · خرجت ${ftime(st.exited_at)}` : ''}">${icon('clock', 'sm')} ${st.inside ? `داخل ${dept(g.dept).name} منذ ${Math.round(st.minutes)} دقيقة` : `بقيت في ${dept(g.dept).name} ${Math.round(st.minutes)} دقيقة${st.exit_source === 'gate' ? ' (تقديري)' : ''}`}</span>`)}<span class="grow"></span>${groupMeta(g)}</div>
              ${g.lines.map((l) => html`<div class="line">
                <div>
                  <div class="row wrap" style="gap:6px"><b>${l.description}</b>${l.kind === 'item' ? html`<span class="badge">منتج</span>` : l.kind === 'labor' ? html`<span class="badge">أجرة</span>` : ''}
                    ${l.meta?.warranty_until ? html`<span class="badge good">كفالة حتى ${fdate(l.meta.warranty_until)}</span>` : ''}
                    ${(inv.sub_lines || []).includes(l.id) ? html`<span class="badge good">${icon('gift', 'sm')} من الاشتراك</span>` : ''}</div>
                  <div class="small muted">${qty(l.qty)} ${l.item_unit || (l.kind === 'item' ? '' : '×')} × ${money(l.unit_price, 3)}${l.discount ? ` − خصم ${money(l.discount)}` : ''}
                    ${l.worker_name ? html` · ${icon('wrench', 'sm')} ${l.worker_name}` : ''}
                    ${l.started_at && !l.finished_at ? html` · <span class="c-good"><i class="pulse" style="display:inline-block"></i> بدأ ${ftime(l.started_at)}</span>` : ''}
                    ${l.duration_min != null ? html` · ${icon('clock', 'sm')} ${mins(l.duration_min)}` : ''}
                    ${showCost && l.cost_total ? html` · <span class="faint">تكلفة ${money(l.cost_total)}</span>` : ''}</div>
                  ${l.consumables?.length ? html`<div class="xs faint">مواد مستهلكة: ${l.consumables.map((c) => `${c.name} ${qty(c.qty)} ${c.unit}`).join('، ')}</div>` : ''}
                  ${metaLine(l)}
                </div>
                <div class="col" style="align-items:flex-end;gap:6px">
                  <b class="num">${money(l.line_total)}</b>
                  ${draft && canDept(l.dept) ? html`<div class="row" style="gap:4px">
                    ${l.kind === 'service' && (inv.sub_lines || []).includes(l.id) ? html`<button class="btn xs ghost" data-unsub="${l.id}" title="إرجاع الغسلة للاشتراك">إلغاء التغطية</button>`
                      : l.kind === 'service' && inv.subscription && l.dept === inv.subscription.dept ? html`<button class="btn xs good" data-sub="${l.id}">${icon('gift', 'sm')} من الاشتراك</button>` : ''}
                    ${l.kind === 'service' && !l.finished_at ? (l.started_at ? html`<button class="btn xs good" data-finish="${l.id}">${icon('check', 'sm')} إنهاء</button>` : html`<button class="btn xs" data-start="${l.id}">${icon('play', 'sm')} بدء</button>`) : ''}
                    <button class="btn xs ghost" data-edit="${l.id}" title="تعديل">${icon('edit', 'sm')}</button>
                    <button class="btn xs ghost" data-del="${l.id}" title="حذف">${icon('trash', 'sm')}</button></div>` : ''}
                </div>
              </div>`)}
            </div>`) : empty(draft ? 'اختر قسماً من الأعلى لإضافة الخدمات' : 'لا توجد بنود', 'receipt')}
          </div>
        </div>
      </div>

      <div class="col" style="gap:16px">
        ${inv.dept_view ? html`<div class="card pad" style="position:sticky;top:84px">
          <div class="row"><h3 style="margin:0;font-size:15px" class="grow">شغل قسمك على هذه السيارة</h3>${inv.status === 'issued' ? html`<span class="badge good">صادرة</span>` : inv.status === 'void' ? html`<span class="badge bad">ملغاة</span>` : html`<span class="badge warn">مفتوح</span>`}</div>
          <div class="col mt" style="gap:8px">
            <div class="row"><span class="grow muted">عدد البنود</span><b class="num">${inv.lines.length}</b></div>
            <div class="row"><b class="grow">قيمة شغل القسم</b><b class="num" style="font-size:22px">${money(inv.total, 3)}</b><small class="muted">د.أ</small></div>
            ${showCost && inv.cost_total != null && inv.lines.length ? html`<div class="row xs"><span class="grow muted">تكلفة المواد / الربح</span><span class="num muted">${money(inv.cost_total)} / <b class="c-good">${money(inv.total - inv.cost_total)}</b></span></div>` : ''}
            <div class="xs muted">${icon('info', 'sm')} أقسام السيارة الأخرى والإجمالي والدفع تظهر عند الكاشير فقط.</div>
          </div>
          ${draft && !inv.lines.length ? html`<a class="btn block mt" href="#/my">رجوع لشغل القسم</a>` : ''}
        </div>` : html`<div class="card pad" style="position:sticky;top:84px">
          <div class="row"><h3 style="margin:0;font-size:15px" class="grow">${draft ? 'ملخص الفاتورة' : 'الفاتورة'}</h3>
            ${inv.status === 'issued' ? html`<span class="badge good">صادرة</span>` : inv.status === 'void' ? html`<span class="badge bad">ملغاة</span>` : html`<span class="badge warn">مسودة</span>`}</div>
          <div class="col mt" style="gap:8px">
            <div class="row"><span class="grow muted">المجموع</span><span class="num">${money(inv.subtotal, 3)}</span></div>
            ${inv.discount ? html`<div class="row"><span class="grow muted">خصم</span><span class="num c-bad">− ${money(inv.discount, 3)}</span></div>` : ''}
            ${inv.points_discount ? html`<div class="row"><span class="grow muted">${icon('gift', 'sm')} نقاط الولاء (${inv.points_used} نقطة)</span><span class="num c-bad">− ${money(inv.points_discount, 3)}</span>${draft ? html`<button class="btn xs ghost" data-act="points0" title="إلغاء">${icon('x', 'sm')}</button>` : ''}</div>` : ''}
            ${inv.points_balance != null && state.meta.settings.loyalty?.enabled ? html`<div class="row xs"><span class="grow muted">رصيد نقاط العميل</span><b class="num">${inv.points_balance}</b>
              ${draft && !inv.points_used && inv.points_balance >= (state.meta.settings.loyalty.min_redeem || 100) ? html`<button class="btn xs" data-act="points">استبدال</button>` : ''}</div>` : ''}
            <div class="row"><span class="grow muted">ضريبة المبيعات ${state.meta.settings.tax.rate}% ${state.meta.settings.tax.prices_include_tax ? '(ضمن السعر)' : ''}</span><span class="num">${money(inv.tax, 3)}</span></div>
            <div class="hr" style="margin:4px 0"></div>
            <div class="row"><b class="grow" style="font-size:16px">الإجمالي</b><b class="num" style="font-size:24px">${money(inv.total, 3)}</b><small class="muted">د.أ</small></div>
            ${showCost && inv.cost_total != null ? html`<div class="row xs"><span class="grow muted">التكلفة المباشرة / الربح الإجمالي</span><span class="num muted">${money(inv.cost_total)} / <b class="c-good">${money(inv.total - inv.tax - inv.cost_total)}</b></span></div>` : ''}
            ${inv.status === 'issued' ? html`
              <div class="row"><span class="grow muted">طريقة الدفع</span><span class="badge">${PAY[inv.payment_method]}</span></div>
              <div class="row"><span class="grow muted">المدفوع</span><span class="num">${money(inv.paid, 3)}</span></div>
              ${inv.balance > 0.0005 ? html`<div class="row"><b class="grow c-warn">المتبقي (ذمم)</b><b class="num c-warn">${money(inv.balance, 3)}</b></div>` : ''}
              <div class="xs muted">صدرت ${fdt(inv.issued_at)} بواسطة ${inv.issued_by_name || '—'}</div>
              ${inv.einv_status ? html`<div class="xs">${icon('file', 'sm')} جوفوترة: <b>${{ submitted: 'مرسلة ✓', rejected: 'مرفوضة', error: 'خطأ', credited: 'إشعار دائن', demo: 'بيانات عرض — لا تُرسل' }[inv.einv_status] || inv.einv_status}</b></div>` : ''}` : ''}
            ${inv.status === 'void' ? html`<div class="alert alert-alert"><span class="ic-box">${icon('alert', 'sm')}</span><div class="small"><b>ملغاة</b> بواسطة ${inv.voided_by_name} — ${fdt(inv.voided_at)}<br>السبب: ${inv.void_reason}</div></div>` : ''}
          </div>
          <div class="col mt" style="gap:8px">
            ${draft && can('invoices.issue') && inv.lines.length ? html`<button class="btn gold lg block" data-act="issue">${icon('check')} إصدار الفاتورة والدفع</button>` : ''}
            ${draft && can('invoices.discount') && inv.lines.length ? html`<button class="btn block" data-act="discount">${icon('tag', 'sm')} خصم على الفاتورة</button>` : ''}
            ${draft && inv.lines.length && (can('invoices.issue') || can('invoices.create')) && !inv.dept_view ? html`<button class="btn block" data-x="promo">${icon('tag', 'sm')} ${inv.promo_code ? html`كود الخصم: <b class="ltr">${inv.promo_code}</b>` : 'كود خصم'}</button>` : ''}
            ${inv.status !== 'void' && can('invoices.create') ? html`<button class="btn block" data-x="inspect">${icon('gauge', 'sm')} الفحص الرقمي للسيارة</button>` : ''}
            ${draft && inv.visit_id && !inv.dept_view && (can('visits.manage') || can('invoices.create')) ? html`<button class="btn block" data-x="track">${icon('send', 'sm')} رابط تتبع السيارة للعميل</button>` : ''}
            ${inv.status === 'issued' && inv.balance > 0.0005 && (can('invoices.issue') || can('finance.manage')) ? html`<button class="btn good block" data-act="pay">${icon('cash', 'sm')} قبض دفعة</button>` : ''}
            ${inv.status !== 'draft' ? html`<button class="btn block" data-act="print">${icon('print', 'sm')} طباعة الفاتورة</button>` : ''}
            ${inv.visit_id && inv.status !== 'void' && !inv.exited_at && inv.customer_phone ? html`<button class="btn block" data-act="ready">${icon('chat', 'sm')} أبلغ العميل: السيارة جاهزة</button>` : ''}
            ${inv.status === 'issued' && inv.customer_phone ? html`<button class="btn block" data-act="receipt">${icon('chat', 'sm')} أرسل رابط الفاتورة للعميل</button>` : ''}
            ${inv.status === 'issued' && can('invoices.void') && inv.lines.some((l) => l.item_id && l.qty - (l.returned || 0) > 0) && inv.balance < 0.001 ? html`<button class="btn block" data-act="return">${icon('box', 'sm')} إرجاع قطعة / منتج</button>` : ''}
            ${inv.returns?.length ? html`<div class="alert alert-warn"><span class="ic-box">${icon('box', 'sm')}</span><div class="small"><b>مرتجعات:</b> ${inv.returns.map((r) => html`<div>${r.qty} × ${r.description} — ${money(r.amount, 3)} د.أ (${PAY[r.method] || r.method}) · ${r.user_name || ''} ${fdt(r.created_at)}<br><span class="xs muted">${r.reason}</span></div>`)}</div></div>` : ''}
            ${inv.amendments?.length ? html`<div class="alert alert-info"><span class="ic-box">${icon('plus', 'sm')}</span><div class="small"><b>تعديلات على الفاتورة:</b> ${inv.amendments.map((a) => html`<div>${a.lines.map((l) => `${l.qty} × ${l.description}`).join('، ')} — من ${money(a.total_before, 3)} إلى ${money(a.total_after, 3)} د.أ · ${a.user_name || ''} ${fdt(a.created_at)}<br><span class="xs muted">${a.reason}</span></div>`)}</div></div>` : ''}
            ${inv.status === 'issued' && can('invoices.void') && !inv.returns?.length ? html`<button class="btn block" data-act="revise">${icon('edit', 'sm')} تعديل الفاتورة</button>` : ''}
            ${inv.status === 'issued' && can('invoices.void') && !inv.returns?.length ? html`<button class="btn danger block" data-act="void">${icon('x', 'sm')} إلغاء الفاتورة</button>` : ''}
            ${draft && can('invoices.create') ? html`<button class="btn ghost block small" data-act="cancel">${icon('trash', 'sm')} إلغاء أمر العمل</button>` : ''}
            ${inv.status !== 'draft' && inv.visit_id && !inv.exited_at && can('visits.manage') ? html`<button class="btn block" data-act="exit">${icon('logout', 'sm')} تسجيل خروج السيارة</button>` : ''}
            ${draft && can('visits.manage') && !inv.lines.length ? '' : ''}
          </div>
        </div>`}
        ${inv.payments?.length ? html`<div class="card"><div class="card-h"><h3>الدفعات</h3></div><div class="card-b col small" style="gap:6px">
          ${inv.payments.map((p) => html`<div class="row"><span class="badge">${PAY[p.method] || p.method}</span><span class="grow muted">${fdt(p.received_at)} · ${p.user_name || ''}</span><b class="num ${p.amount < 0 ? 'c-bad' : ''}">${money(p.amount, 3)}</b></div>`)}
        </div></div>` : ''}
      </div>
    </div>`);
    if (!inv.make && inv.plate && draft) showSuggestion();
  }
  // the camera recognised the car (AI vision) but its make/model are not saved yet → one click to confirm
  async function showSuggestion() {
    const box = $('#mmr', el);
    if (!box) return;
    try {
      const { suggestion: sg } = await api('/cameras/vehicle/' + encodeURIComponent(inv.plate));
      if (!sg?.make || !$('#mmr', el)) return;
      box.innerHTML = String(html`<div class="alert alert-info mt"><span class="ic-box">${icon('camera', 'sm')}</span><div class="grow small">
        تعرّفت الكاميرا على السيارة: <b class="ltr">${sg.make} ${sg.model || ''}</b>${sg.color ? ' · ' + sg.color : ''}${sg.body ? ' · ' + (state.meta.sizeClasses[sg.body] || sg.body) : ''}
        <span class="muted">(اقتراح الراشد AI — ثقة ${Math.round((sg.confidence || 0) * 100)}%)</span></div>
        ${can('visits.manage') ? html`<button class="btn sm gold" data-mmr-ok>${icon('check', 'sm')} تأكيد</button>` : ''}</div>`);
      $('[data-mmr-ok]', box)?.addEventListener('click', async (e) => {
        e.currentTarget.disabled = true;
        try {
          await api('/visits', { method: 'POST', body: { plate: inv.plate, vehicle: { make: sg.make, model: sg.model, color: sg.color, size_class: sg.body || undefined } } });
          toast('تم حفظ نوع السيارة'); load();
        } catch (err) { errToast(err); e.currentTarget.disabled = false; }
      });
    } catch { /* no camera access or no suggestion: nothing to show */ }
  }

  const groupMeta = (g) => {
    const m = g.lines.find((l) => l.meta && Object.keys(l.meta).length)?.meta || {};
    const parts = [];
    if (m.size_class) parts.push(state.meta.sizeClasses[m.size_class]);
    if (m.tire_size) parts.push('مقاس ' + m.tire_size);
    if (m.fault_type) parts.push('العطل: ' + m.fault_type);
    const dur = g.lines.reduce((a, l) => a + (l.duration_min || 0), 0);
    if (dur) parts.push('المدة ' + mins(dur));
    return html`<span class="xs muted">${parts.join(' · ')}</span>`;
  };
  const metaLine = (l) => {
    const m = l.meta || {};
    const bits = [];
    if (m.odometer) bits.push(`العداد ${qty(m.odometer)} كم`);
    if (m.next_change_km) bits.push(`التغيير القادم عند ${qty(m.next_change_km)} كم`);
    if (m.next_change_date) bits.push(`أو بتاريخ ${fdate(m.next_change_date)}`);
    if (m.repair_notes) bits.push(m.repair_notes);
    return bits.length ? html`<div class="xs" style="color:var(--c-oil)">${bits.join(' — ')}</div>` : '';
  };

  // ---------- actions ----------
  on(el, 'click', '[data-x]', async (e, b) => {
    const x = await import('./jobcard-extra.js');
    if (b.dataset.x === 'promo') x.promoModal(inv, load);
    else if (b.dataset.x === 'inspect') x.inspectionModal(inv, load);
    else if (b.dataset.x === 'track') x.trackModal(inv);
  });
  on(el, 'click', '[data-add]', (e, b) => addModal(b.dataset.add));
  let amendReason = null;
  on(el, 'click', '[data-amend]', async (e, b) => {
    const r = await confirmBox(`إضافة بنود على الفاتورة ${inv.number} بعد إصدارها. ليش؟`, { title: 'تعديل فاتورة صادرة', ok: 'متابعة', reason: true, placeholder: 'مثلاً: نسينا نضيف فلتر الزيت' });
    if (!r) return;
    amendReason = r;
    addModal(b.dataset.amend);
  });
  async function addByBarcode(code) {
    try {
      const it = await api('/barcode/' + encodeURIComponent(code));
      const n = isMeasured(it.unit) ? await askQty({ name: it.name, unit: it.unit, price: it.price }) : 1;
      if (!n) return;
      const r = await api(`/invoices/${id}/lines`, { method: 'POST', body: { dept: it.dept, entries: [{ kind: 'item', item_id: it.id, qty: n }] } });
      inv = r.invoice; render(); toast(`أُضيف: ${it.name}`);
    } catch (e) { if (e.status === 404 && can('inventory.manage')) (await import('../item-codes.js')).unknownCode(code, { create: () => { location.hash = '#/inventory?tab=items&code=' + encodeURIComponent(code); }, linked: () => addByBarcode(code) }).catch(errToast); else errToast(e); }
  }
  el.addEventListener('keydown', (e) => { if (e.target.id === 'jbc' && e.key === 'Enter') { e.preventDefault(); const v = e.target.value.trim(); e.target.value = ''; if (v) addByBarcode(v); } });
  on(el, 'click', '[data-jcam]', async () => { const c = await cameraScan(); if (c) addByBarcode(c); });
  const stopScan = listenScanner((code) => { if (inv?.status === 'draft' && document.body.contains(el)) addByBarcode(code); });
  new MutationObserver((_, o) => { if (!document.body.contains(el)) { stopScan(); o.disconnect(); } }).observe(document.body, { childList: true, subtree: true });
  on(el, 'click', '[data-start],[data-finish]', async (e, b) => {
    const lid = b.dataset.start || b.dataset.finish;
    try { inv = await api(`/invoices/${id}/lines/${lid}/${b.dataset.start ? 'start' : 'finish'}`, { method: 'POST' }); render(); } catch (err) { errToast(err); }
  });
  on(el, 'click', '[data-del]', async (e, b) => {
    const l = inv.lines.find((x) => x.id == b.dataset.del);
    if (!(await confirmBox(`حذف "${l.description}" من أمر العمل؟ (يُسجل في سجل التدقيق)`, { danger: true, ok: 'حذف' }))) return;
    try { inv = await api(`/invoices/${id}/lines/${l.id}`, { method: 'DELETE' }); render(); } catch (err) { errToast(err); }
  });
  on(el, 'click', '[data-sub],[data-unsub]', async (e, b) => {
    try { inv = await api(`/subscriptions/${b.dataset.sub ? 'use' : 'unuse'}`, { method: 'POST', body: { invoice_id: id, line_id: Number(b.dataset.sub || b.dataset.unsub) } }); render(); } catch (err) { errToast(err); }
  });
  on(el, 'click', '[data-edit]', (e, b) => editLine(inv.lines.find((x) => x.id == b.dataset.edit)));
  on(el, 'click', '[data-act]', async (e, b) => {
    const a = b.dataset.act;
    if (a === 'issue') issueModal();
    if (a === 'discount') discountModal();
    if (a === 'pay') payModal();
    if (a === 'print') printReceipt(inv);
    if (a === 'customer') customerModal();
    if (a === 'ready' || a === 'receipt') {
      try { const r = await api(`/invoices/${id}/${a === 'ready' ? 'notify-ready' : 'send-receipt'}`, { method: 'POST' }); toast(state.meta.settings.messaging?.provider === 'link' ? 'الرسالة جاهزة في "رسائل العملاء" — اضغط إرسال' : 'تم إرسال الرسالة'); } catch (err) { errToast(err); }
    }
    if (a === 'points' || a === 'points0') {
      let pts = 0;
      if (a === 'points') {
        const L = state.meta.settings.loyalty;
        const max = Math.min(inv.points_balance, Math.floor((inv.subtotal - (inv.discount || 0)) / L.point_value));
        const v = await confirmBox(`رصيد العميل ${inv.points_balance} نقطة (النقطة = ${L.point_value} د.أ). كم نقطة يستبدل؟ (حتى ${max})`, { reason: true, ok: 'استبدال', placeholder: String(max), title: 'نقاط الولاء' });
        if (!v) return;
        pts = Number(String(v).replace(/[^\d]/g, '')) || 0;
      }
      try { inv = await api(`/invoices/${id}/points`, { method: 'POST', body: { points: pts } }); render(); } catch (err) { errToast(err); }
    }
    if (a === 'return') {
      const items = inv.lines.filter((l) => l.item_id && l.qty - (l.returned || 0) > 0);
      modal({
        title: 'إرجاع قطعة / منتج', body: html`<form class="form" id="retf">
          ${items.map((l) => html`<div class="row" style="gap:8px"><span class="grow small">${l.description} <span class="xs muted">(المتبقي ${qty(l.qty - (l.returned || 0))})</span></span>
            <input class="input num" style="width:90px" type="number" step="any" min="0" max="${l.qty - (l.returned || 0)}" name="q${l.id}" value="0"></div>`)}
          <label>طريقة الاسترداد<select class="input" name="method">${['cash', 'card', 'cliq'].map((m) => html`<option value="${m}">${PAY[m]}</option>`)}</select></label>
          <label>سبب الإرجاع<input class="input" name="reason" required minlength="3" placeholder="مثال: القطعة لا تناسب السيارة — سليمة"></label>
          <div class="xs muted">ترجع الكمية للمخزون، ويُسجل استرداد وقيد عكسي واحد لكل صنف باسمك في سجل التدقيق.</div>
          <button class="btn gold block">تأكيد الإرجاع</button></form>`,
        onMount: (m) => m.el.querySelector('#retf').addEventListener('submit', async (e) => {
          e.preventDefault();
          const f = new FormData(e.target);
          const lines = items.map((l) => ({ line_id: l.id, qty: Number(f.get('q' + l.id)) || 0 })).filter((x) => x.qty > 0);
          try { inv = await api(`/invoices/${id}/return`, { method: 'POST', body: { lines, method: f.get('method'), reason: f.get('reason') } }); m.close(); toast('تم الإرجاع والاسترداد'); render(); } catch (err) { errToast(err); }
        }),
      });
    }
    if (a === 'revise') {
      const reason = await confirmBox(`تُلغى الفاتورة ${inv.number} ويرجع مخزونها ودفعتها، وتُفتح نسخة عنها بنفس البنود لتعدّل الأسعار والكميات والخدمات ثم تصدرها برقم جديد. اكتب سبب التعديل:`, { title: 'تعديل فاتورة صادرة', reason: true, ok: 'فتح للتعديل', placeholder: 'مثال: السعر غلط' });
      if (!reason) return;
      try { const r = await api(`/invoices/${id}/revise`, { method: 'POST', body: { reason } }); toast('افتح البند وعدّله، ثم أصدر الفاتورة من جديد'); location.hash = '#/job/' + r.id; } catch (err) { errToast(err); }
      return;
    }
    if (a === 'void') {
      const reason = await confirmBox(`سيتم إلغاء الفاتورة ${inv.number} بقيمة ${money(inv.total, 3)} د.أ وإرجاع المنتجات للمخزون. لا يمكن التراجع، ويُسجل الإلغاء باسمك في سجل التدقيق.`, { title: 'إلغاء الفاتورة', danger: true, ok: 'تأكيد الإلغاء', reason: true, placeholder: 'سبب الإلغاء (إلزامي)' });
      if (!reason) return;
      try { inv = await api(`/invoices/${id}/void`, { method: 'POST', body: { reason } }); toast('تم إلغاء الفاتورة'); render(); } catch (err) { errToast(err); }
    }
    if (a === 'cancel') {
      const reason = inv.lines.length ? await confirmBox('إلغاء أمر العمل بالكامل؟', { danger: true, reason: true, placeholder: 'سبب الإلغاء', ok: 'إلغاء أمر العمل' }) : await confirmBox('إلغاء أمر العمل؟', { danger: true, ok: 'إلغاء' });
      if (!reason) return;
      try { await api(`/invoices/${id}?reason=${encodeURIComponent(reason === true ? '' : reason)}`, { method: 'DELETE' }); toast('تم إلغاء أمر العمل'); location.hash = '#/reception'; } catch (err) { errToast(err); }
    }
    if (a === 'exit') {
      try { await api(`/visits/${inv.visit_id}/exit`, { method: 'POST', body: {} }); toast('تم تسجيل خروج السيارة'); location.hash = '#/reception'; } catch (err) { errToast(err); }
    }
  });

  // ---------- department forms ----------
  async function addModal(code) {
    const { services, items, employees } = await catalogs();
    const d = dept(code);
    const workers = employees.filter((e) => e.dept === code);
    const svc = services.filter((s) => s.dept === code);
    const its = items.filter((i) => i.dept === code);
    const size = inv.size_class || 'sedan';
    const workerSel = html`<label class="field"><span>العامل / الفني</span><select class="input" name="worker_id"><option value="">—</option>${workers.map((w) => html`<option value="${w.id}">${w.name}</option>`)}</select></label>`;
    const durField = html`<label class="field"><span>مدة العمل (دقيقة)</span><input class="input" name="duration_min" inputmode="numeric" placeholder="أو استخدم زر بدء/إنهاء"></label>`;
    // items sold by kilo/litre (grease, balancing lead…): tap → type the amount ("كيلو وربع") → priced automatically
    const weighed = its.filter((i) => isMeasured(i.unit) && !['oil', 'consumable'].includes(i.category));
    const weighSec = weighed.length ? html`<div class="field"><span>مواد بالكيلو — اضغط على المادة واكتب الكمية (كيلو وربع، ربع كيلو، 250 غرام…)</span><div class="pick-list pics" id="weigh">${weighed.map((i) => html`<button type="button" data-weigh="${i.id}">${picImg(i, 64)}<b>${i.name}</b><small data-wl>${money(i.price, 3)} د.أ/${i.unit} · متوفر ${qty(i.qty)}</small></button>`)}</div></div>` : '';
    let body;
    if (code === 'wash') {
      const list = washSort(svc.filter((s) => !s.size_class || s.size_class === size));
      body = html`<div class="form">
        <div class="field"><span>حجم السيارة</span><div class="size-pics" data-size>${Object.entries(state.meta.sizeClasses).map(([k, v]) => html`<button type="button" data-v="${k}" class="${k === size ? 'on' : ''}"><img src="${carPic(k)}" alt="">${v}</button>`)}</div></div>
        <div class="field"><span>نوع الغسيل (اختر واحدة أو أكثر)</span><div class="pick-list pics" id="svcs">${svcButtons(list)}</div></div>
        <div class="form cols2">${workerSel}${durField}</div>
        <div class="field"><span>المواد المستهلكة</span><div class="form cols3" id="cons">${its.filter((i) => i.category === 'consumable').map((i) => html`<label class="field"><small class="row" style="gap:6px">${picImg(i, 28)}${i.name} (${i.unit})</small><input class="input" data-cons="${i.id}" inputmode="decimal" placeholder="0"></label>`)}</div><small>تُخصم تلقائياً من المخزون عند إصدار الفاتورة وتدخل في تكلفة الخدمة.</small></div>
      </div>`;
    } else if (code === 'tires') {
      body = html`<div class="form">
        <div class="field"><span>الإطارات (من المخزون)</span><div class="pick-list pics" data-single="tire">${its.filter((i) => i.category === 'tire').map((i) => html`<button type="button" data-item="${i.id}">${picImg(i, 64)}<b>${i.name}</b><span class="price">${money(i.price)} د.أ</span><small>متوفر ${qty(i.qty)}</small></button>`)}</div></div>
        <div class="form cols3"><label class="field"><span>عدد الإطارات</span><input class="input" name="tire_qty" value="4" inputmode="numeric"></label>
          <label class="field"><span>سعر البيع للإطار</span><input class="input" name="tire_price" inputmode="decimal" placeholder="حسب الصنف"></label>
          <label class="field"><span>المقاس</span><input class="input" name="tire_size" dir="ltr" placeholder="205/55R16"></label></div>
        <div class="field"><span>خدمات البناشر</span><div class="pick-list pics" id="svcs">${svcButtons(svc)}</div></div>
        ${weighSec}
        <div class="form cols2">${workerSel}${durField}</div>
      </div>`;
    } else if (code === 'oil') {
      body = html`<div class="form">
        <div class="field"><span>نوع الزيت</span><div class="pick-list pics" data-single="oil">${its.filter((i) => i.category === 'oil').map((i) => html`<button type="button" data-item="${i.id}">${picImg(i, 64)}<b>${i.name}</b><span class="price">${money(i.price)} د.أ/لتر</span><small>متوفر ${qty(i.qty)}</small></button>`)}</div></div>
        <div class="form cols3"><label class="field"><span>الكمية (لتر)</span><input class="input" name="oil_qty" value="${size === 'suv' || size === 'truck' ? 6 : 4}" inputmode="decimal"></label>
          <label class="field"><span>عداد الكيلومترات الحالي</span><input class="input" name="odometer" value="${inv.visit_odometer || inv.vehicle_odometer || ''}" inputmode="numeric" dir="ltr"></label>
          <label class="field"><span>موعد التغيير القادم</span><input class="input" type="date" name="next_change_date" placeholder="تلقائي"><small>يُحسب تلقائياً حسب نوع الزيت إذا ترك فارغاً</small></label></div>
        <div class="field"><span>الفلاتر</span><div class="pick-list pics" data-multi="filter">${its.filter((i) => i.category === 'filter').map((i) => html`<button type="button" data-item="${i.id}">${picImg(i, 64)}<b>${i.name}</b><span class="price">${money(i.price)} د.أ</span><small>متوفر ${qty(i.qty)}</small></button>`)}</div></div>
        <div class="field"><span>الخدمات</span><div class="pick-list pics" id="svcs">${svcButtons(svc, svc.find((s) => s.name.includes('غيار زيت') && !s.name.includes('جير'))?.id)}</div></div>
        ${weighSec}
        <div class="form cols2">${workerSel}${durField}</div>
      </div>`;
    } else if (code === 'electric') {
      body = html`<div class="form">
        <label class="field"><span>نوع العطل</span><select class="input" name="fault_type">${state.meta.settings.fault_types.map((f) => html`<option>${f}</option>`)}</select></label>
        <label class="field"><span>وصف العطل والإصلاح</span><input class="input" name="repair_notes" placeholder="مثال: تبديل ريليه المروحة"></label>
        <div class="field"><span>الخدمات / أجرة العمل</span><div class="pick-list pics" id="svcs">${svcButtons(svc)}</div></div>
        <div class="form cols2"><label class="field"><span>أجرة عمل إضافية (د.أ)</span><input class="input" name="labor" inputmode="decimal" placeholder="0"></label>${durField}</div>
        <div class="field"><span>القطع المستخدمة</span><div class="part-grid" id="parts">${its.filter((i) => i.category !== 'consumable').map((i) => html`<div class="part-tile" data-pt="${i.id}">${picImg(i, 76)}<b>${i.name}</b><span class="price">${money(i.price)} د.أ${isMeasured(i.unit) ? '/' + i.unit : ''}</span><small>متوفر ${qty(i.qty)}${i.warranty_months ? ` · كفالة ${i.warranty_months} شهر` : ''}</small>
          <div class="row qty-step"><button type="button" class="btn xs icon" data-pm="-">−</button><input class="input" data-part="${i.id}" placeholder="0" autocomplete="off"><button type="button" class="btn xs icon" data-pm="+">+</button></div></div>`)}</div><div hidden>${its.filter(() => false).map((i) => html`<div class="row part-row">${picImg(i, 44)}<span class="grow small">${i.name} <span class="muted">— ${money(i.price)} د.أ · متوفر ${qty(i.qty)}${i.warranty_months ? ` · كفالة ${i.warranty_months} شهر` : ''}</span></span><input class="input" style="width:80px" data-part="${i.id}" inputmode="decimal" placeholder="0"></div>`)}</div></div>
        <div class="form cols2">${workerSel}</div>
      </div>`;
    } else {
      body = html`<div class="form">
        <div class="field"><span>الإكسسوارات (من المخزون)</span><div class="part-grid" id="parts">${its.map((i) => html`<div class="part-tile" data-pt="${i.id}">${picImg(i, 76)}<b>${i.name}</b><span class="price">${money(i.price)} د.أ${isMeasured(i.unit) ? '/' + i.unit : ''}</span><small>متوفر ${qty(i.qty)}${i.warranty_months ? ` · كفالة ${i.warranty_months} شهر` : ''}</small>
          <div class="row qty-step"><button type="button" class="btn xs icon" data-pm="-">−</button><input class="input" data-part="${i.id}" placeholder="0" autocomplete="off"><button type="button" class="btn xs icon" data-pm="+">+</button></div></div>`)}</div><div hidden>${its.filter(() => false).map((i) => html`<div class="row part-row">${picImg(i, 44)}<span class="grow small">${i.name} <span class="muted">— ${money(i.price)} د.أ · متوفر ${qty(i.qty)}${i.warranty_months ? ` · كفالة ${i.warranty_months} شهر` : ''}</span></span><input class="input" style="width:80px" data-part="${i.id}" inputmode="decimal" placeholder="0"></div>`)}</div></div>
        <div class="field"><span>التركيب</span><div class="pick-list pics" id="svcs">${svcButtons(svc)}</div></div>
        <div class="form cols2">${workerSel}${durField}</div>
      </div>`;
    }
    const m = modal({ title: html`إضافة — ${d.name}`, size: 'wide', body, footer: html`<button class="btn primary" data-save>${icon('plus')} إضافة لأمر العمل</button><button class="btn ghost" data-close>إلغاء</button>` });
    // pickers
    on(m.el, 'click', '#svcs button', (e, b) => b.classList.toggle('on'));
    on(m.el, 'click', '[data-single] button', (e, b) => { $$('button', b.parentElement).forEach((x) => x !== b && x.classList.remove('on')); b.classList.toggle('on'); const it = its.find((i) => i.id == b.dataset.item); const sz = m.el.querySelector('[name=tire_size]'); if (sz && it?.attrs?.size) sz.value = it.attrs.size; });
    on(m.el, 'click', '[data-multi] button', (e, b) => b.classList.toggle('on'));
    // picture tiles: tap the picture = +1, −/+ buttons, or type ("كيلو وربع" for kilo items)
    const stepPart = (tile, d) => {
      const inp = tile.querySelector('[data-part]'); const n = Math.max(0, Math.round(((parseQty(inp.value) || 0) + d) * 1000) / 1000);
      inp.value = n ? String(n) : ''; tile.classList.toggle('on', n > 0);
    };
    on(m.el, 'click', '.part-tile', (e, t) => { if (e.target.closest('input')) return; const pm = e.target.closest('[data-pm]'); stepPart(t, pm?.dataset.pm === '-' ? -1 : 1); });
    on(m.el, 'input', '.part-tile [data-part]', (e, i) => i.closest('.part-tile').classList.toggle('on', parseQty(i.value) > 0));
    on(m.el, 'click', '[data-weigh]', async (e, b) => {
      const it = its.find((i) => i.id == b.dataset.weigh);
      const n = await askQty({ name: it.name, unit: it.unit, price: it.price, initial: b.dataset.q || null });
      if (n == null) return;
      b.dataset.q = n; b.classList.add('on');
      b.querySelector('[data-wl]').textContent = `${qty(n)} ${it.unit} = ${money(n * it.price, 3)} د.أ`;
    });
    on(m.el, 'click', '[data-size] button', (e, b) => {
      $$('[data-size] button', m.el).forEach((x) => x.classList.toggle('on', x === b)); // picture cards
      $('#svcs', m.el).innerHTML = String(svcButtons(washSort(svc.filter((s) => !s.size_class || s.size_class === b.dataset.v))));
    });
    on(m.el, 'click', '[data-save]', async (e, btn) => {
      const f = {};
      $$('[name]', m.el).forEach((i) => (f[i.name] = i.value));
      const worker_id = f.worker_id || null;
      const duration = f.duration_min ? Number(f.duration_min) : null;
      const chosenSvc = $$('#svcs button.on', m.el).map((b) => Number(b.dataset.svc));
      const entries = [];
      const svcEntries = (meta = {}) => chosenSvc.map((sid, i) => ({ kind: 'service', service_id: sid, worker_id, duration_min: i === 0 ? duration : null, meta, qty: 1 }));
      if (code === 'wash') {
        const sz = $('[data-size] button.on', m.el)?.dataset.v;
        const cons = $$('[data-cons]', m.el).filter((i) => Number(i.value) > 0).map((i) => ({ item_id: Number(i.dataset.cons), qty: Number(i.value) }));
        if (!chosenSvc.length) return toast('اختر خدمة غسيل', 'err');
        const ses = svcEntries({ size_class: sz });
        ses[0].consumables = cons;
        entries.push(...ses);
      } else if (code === 'tires') {
        const t = $('[data-single] button.on', m.el);
        const n = Number(f.tire_qty) || 0;
        if (t && n > 0) entries.push({ kind: 'item', item_id: Number(t.dataset.item), qty: n, unit_price: f.tire_price || undefined, worker_id, meta: { tire_size: f.tire_size } });
        chosenSvc.forEach((sid, i) => {
          const s = svc.find((x) => x.id === sid);
          const perTire = /تركيب|ترصيص/.test(s.name);
          entries.push({ kind: 'service', service_id: sid, qty: perTire && t && n ? n : 1, worker_id, duration_min: i === 0 ? duration : null, meta: { tire_size: f.tire_size } });
        });
      } else if (code === 'oil') {
        const o = $('[data-single] button.on', m.el);
        const meta = { odometer: f.odometer ? Number(f.odometer) : undefined, next_change_date: f.next_change_date || undefined };
        if (o) entries.push({ kind: 'item', item_id: Number(o.dataset.item), qty: parseQty(f.oil_qty) || 4, worker_id, meta });
        $$('[data-multi] button.on', m.el).forEach((b) => entries.push({ kind: 'item', item_id: Number(b.dataset.item), qty: 1, worker_id }));
        entries.push(...svcEntries());
      } else if (code === 'electric') {
        const meta = { fault_type: f.fault_type, repair_notes: f.repair_notes || undefined };
        entries.push(...svcEntries(meta));
        if (Number(f.labor) > 0) entries.push({ kind: 'labor', description: `أجرة عمل — ${f.fault_type}`, unit_price: Number(f.labor), qty: 1, worker_id, duration_min: chosenSvc.length ? null : duration, meta });
        $$('[data-part]', m.el).filter((i) => parseQty(i.value) > 0).forEach((i) => entries.push({ kind: 'item', item_id: Number(i.dataset.part), qty: parseQty(i.value), worker_id, meta: { fault_type: f.fault_type } }));
      } else {
        $$('[data-part]', m.el).filter((i) => parseQty(i.value) > 0).forEach((i) => entries.push({ kind: 'item', item_id: Number(i.dataset.part), qty: parseQty(i.value), worker_id }));
        entries.push(...svcEntries());
      }
      $$('[data-weigh].on', m.el).forEach((b) => Number(b.dataset.q) > 0 && entries.push({ kind: 'item', item_id: Number(b.dataset.weigh), qty: Number(b.dataset.q), worker_id }));
      if (!entries.length) return toast('لم يتم اختيار أي خدمة أو منتج', 'err');
      btn.disabled = true;
      try {
        if (inv.status === 'issued') {
          const r = await api(`/invoices/${id}/amend`, { method: 'POST', body: { dept: code, entries, reason: amendReason } });
          inv = r.invoice; m.close(); render();
          toast(r.due > 0.0005 ? `تمت الإضافة — متبقي ${money(r.due, 3)} د.أ للقبض` : 'تمت الإضافة على الفاتورة');
        } else { const r = await api(`/invoices/${id}/lines`, { method: 'POST', body: { dept: code, entries } }); inv = r.invoice; m.close(); render(); toast('تمت الإضافة'); }
      }
      catch (err) { errToast(err); btn.disabled = false; }
    });
  }
  // main wash types first (outside → inside only → both → VIP), then the extras
  const WASH_ORDER = [/غسيل خارجي/, /داخلي فقط/, /داخلي وخارجي/, /VIP/];
  const washSort = (list) => [...list].sort((a, b) => { const r = (x) => { const i = WASH_ORDER.findIndex((re) => re.test(x.name)); return i < 0 ? 9 : i; }; return r(a) - r(b) || a.price - b.price; });
  const svcButtons = (list, preselect) => html`${list.map((s) => html`<button type="button" data-svc="${s.id}" class="${s.id === preselect ? 'on' : ''}">${picImg(s, 64)}<b>${s.name}</b><span class="price">${money(s.price)} د.أ</span>${s.est_minutes ? html`<small>${s.est_minutes} دقيقة</small>` : ''}</button>`)}`;

  async function editLine(l) {
    const { employees } = await catalogs();
    const m = modal({
      title: 'تعديل البند',
      body: html`<form class="form cols2" id="lf">
        <label class="field full"><span>الوصف</span><input class="input" name="description" value="${l.description}"></label>
        <label class="field"><span>الكمية${l.item_unit ? ` (${l.item_unit})` : ''}</span><input class="input" name="qty" value="${l.qty}" autocomplete="off"></label>
        <label class="field"><span>سعر الوحدة</span><input class="input" name="unit_price" value="${l.unit_price}" inputmode="decimal"></label>
        ${can('invoices.discount') ? html`<label class="field"><span>خصم على البند (د.أ)</span><input class="input" name="discount" value="${l.discount || 0}" inputmode="decimal"></label>` : ''}
        <label class="field"><span>مدة العمل (دقيقة)</span><input class="input" name="duration_min" value="${l.duration_min ?? ''}" inputmode="numeric"></label>
        <label class="field full"><span>العامل</span><select class="input" name="worker_id"><option value="">—</option>${employees.filter((e) => e.dept === l.dept).map((w) => html`<option value="${w.id}" ${w.id === l.worker_id ? 'selected' : ''}>${w.name}</option>`)}</select></label>
      </form>`,
      footer: html`<button class="btn primary" data-save>حفظ</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    on(m.el, 'click', '[data-save]', async () => {
      const f = formData($('#lf', m.el));
      const q = parseQty(f.qty); if (!q) return toast('الكمية غير مفهومة', 'err'); f.qty = q;
      try { inv = await api(`/invoices/${id}/lines/${l.id}`, { method: 'PUT', body: { ...f, worker_id: f.worker_id ? Number(f.worker_id) : null } }); m.close(); render(); } catch (err) { errToast(err); }
    });
  }

  function discountModal() {
    const m = modal({
      title: 'خصم على الفاتورة',
      body: html`<div class="form"><label class="field"><span>قيمة الخصم (د.أ)</span><input class="input" id="disc" value="${inv.discount || ''}" inputmode="decimal"></label>
        <div class="seg">${[5, 10, 15, 20].map((p) => html`<button type="button" data-p="${p}">${p}%</button>`)}</div>
        <small class="muted">الخصومات فوق ${state.meta.settings.alerts.discount_pct}% تظهر في تقارير الرقابة.</small></div>`,
      footer: html`<button class="btn primary" data-save>تطبيق</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    on(m.el, 'click', '[data-p]', (e, b) => ($('#disc', m.el).value = (inv.subtotal * Number(b.dataset.p) / 100).toFixed(3)));
    on(m.el, 'click', '[data-save]', async () => {
      try { inv = await api(`/invoices/${id}`, { method: 'PUT', body: { discount: Number($('#disc', m.el).value) || 0 } }); m.close(); render(); } catch (err) { errToast(err); }
    });
  }

  function issueModal() {
    let method = 'cash';
    const m = modal({
      title: 'إصدار الفاتورة',
      body: html`<div class="col" style="gap:14px">
        <div class="row"><span class="grow muted">المطلوب</span><b class="num" style="font-size:28px">${money(inv.total, 3)}</b> <span class="muted">د.أ</span></div>
        <div class="field"><span>طريقة الدفع</span><div class="seg" data-pay>${Object.entries(PAY).map(([k, v]) => html`<button type="button" data-v="${k}" class="${k === 'cash' ? 'on' : ''}">${v}</button>`)}</div></div>
        <div id="cashbox" class="form cols2"><label class="field"><span>المبلغ المستلم</span><input class="input" id="recv" inputmode="decimal" placeholder="${money(inv.total, 3)}"></label><div class="field"><span>الباقي للعميل</span><div class="input" id="change" style="display:flex;align-items:center">—</div></div></div>
        <div id="creditbox" class="form cols2" hidden>
          ${inv.customer_id ? html`<label class="field"><span>دفعة مقدمة الآن (اختياري)</span><input class="input" id="paidnow" inputmode="decimal" placeholder="0"></label>` : html`<div class="alert alert-warn full"><span class="ic-box">${icon('alert', 'sm')}</span><div class="small">البيع الآجل يتطلب تحديد العميل أولاً.</div></div>`}
        </div>
        <small class="muted">عند الإصدار: تُخصم المنتجات والمواد من المخزون تلقائياً، ويُثبت رقم الفاتورة، ولا يمكن تعديلها إلا بالإلغاء.</small>
      </div>`,
      footer: html`<button class="btn gold lg" data-save>${icon('check')} إصدار</button><button class="btn ghost" data-close>رجوع</button>`,
    });
    on(m.el, 'click', '[data-pay] button', (e, b) => {
      method = b.dataset.v;
      $$('[data-pay] button', m.el).forEach((x) => x.classList.toggle('on', x === b));
      $('#cashbox', m.el).hidden = method !== 'cash';
      $('#creditbox', m.el).hidden = method !== 'credit';
    });
    $('#recv', m.el).addEventListener('input', (e) => { const v = Number(e.target.value); $('#change', m.el).textContent = v ? money(v - inv.total, 3) + ' د.أ' : '—'; });
    on(m.el, 'click', '[data-save]', async (e, b) => {
      b.disabled = true;
      try {
        inv = await api(`/invoices/${id}/issue`, { method: 'POST', body: { payment_method: method, paid_now: Number($('#paidnow', m.el)?.value) || 0 } });
        m.close(); render(); toast(`تم إصدار الفاتورة ${inv.number}`);
        printReceipt(inv, true);
      } catch (err) { errToast(err); b.disabled = false; }
    });
  }

  function payModal() {
    const m = modal({
      title: 'قبض دفعة على الفاتورة',
      body: html`<div class="form cols2"><label class="field"><span>المبلغ (المتبقي ${money(inv.balance, 3)})</span><input class="input" id="amt" value="${inv.balance}" inputmode="decimal"></label>
        <label class="field"><span>الطريقة</span><select class="input" id="pm">${['cash', 'card', 'cliq'].map((k) => html`<option value="${k}">${PAY[k]}</option>`)}</select></label></div>`,
      footer: html`<button class="btn good" data-save>قبض</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    on(m.el, 'click', '[data-save]', async () => {
      try { inv = await api(`/invoices/${id}/pay`, { method: 'POST', body: { amount: Number($('#amt', m.el).value), method: $('#pm', m.el).value } }); m.close(); render(); toast('تم القبض'); } catch (err) { errToast(err); }
    });
  }

  function customerModal() {
    const m = modal({
      title: 'تحديد العميل',
      body: html`<input class="input" id="cq" placeholder="ابحث بالاسم أو الهاتف"><div id="cres" class="col mt" style="gap:6px"></div>
        <div class="hr"></div><div class="muted small mb">أو أضف عميلاً جديداً:</div>
        <form class="form cols2" id="cn"><label class="field"><span>الاسم</span><input class="input" name="name"></label><label class="field"><span>الهاتف</span><input class="input" name="phone" dir="ltr"></label></form>`,
      footer: html`<button class="btn primary" data-new>إضافة وربط</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    const set = async (cid) => { try { inv = await api(`/invoices/${id}`, { method: 'PUT', body: { customer_id: cid } }); m.close(); render(); } catch (err) { errToast(err); } };
    $('#cq', m.el).addEventListener('input', async (e) => {
      const v = e.target.value.trim();
      if (v.length < 2) return;
      const r = await api('/search?q=' + encodeURIComponent(v));
      $('#cres', m.el).innerHTML = String(html`${r.customers.map((c) => html`<button class="btn block" style="justify-content:flex-start" data-cid="${c.id}">${c.name} <span class="muted ltr">${c.phone || ''}</span></button>`)}`);
    });
    on(m.el, 'click', '[data-cid]', (e, b) => set(Number(b.dataset.cid)));
    on(m.el, 'click', '[data-new]', async () => {
      const f = formData($('#cn', m.el));
      if (!f.name) return toast('اكتب اسم العميل', 'err');
      try { const r = await api('/customers', { method: 'POST', body: f }); await set(r.id); } catch (err) { errToast(err); }
    });
  }

  await load();
}

export function printReceipt(inv, ask = false) {
  const br = state.meta.branch || {};
  const biz = { ...state.meta.settings.business, name: br.name || state.meta.settings.business.name, phone: br.phone, address: br.address, tax_number: br.tax_number };
  const tax = state.meta.settings.tax;
  const root = document.getElementById('print-root');
  let qr = '';
  try {
    if (window.qrcode && !inv.offline) {
      const data = inv.einv_qr || `${biz.name}|${biz.tax_number || ''}|${inv.number}|${inv.issued_at}|${inv.total}|${inv.tax}`;
      const q = window.qrcode(0, 'M'); q.addData(unescape(encodeURIComponent(data))); q.make();
      qr = q.createSvgTag({ cellSize: 3, margin: 0 });
    }
  } catch {}
  root.innerHTML = String(html`<div class="receipt" dir="rtl">
    <h2>${biz.name}</h2>
    <div style="text-align:center">${biz.address || ''} ${biz.phone ? '— ' + biz.phone : ''}</div>
    ${biz.tax_number ? html`<div style="text-align:center">الرقم الضريبي: ${biz.tax_number}</div>` : ''}
    <div class="sep"></div>
    <div style="text-align:center;font-weight:700">${inv.offline ? 'إيصال مؤقت — ليس فاتورة ضريبية' : inv.status === 'void' ? 'فاتورة ملغاة' : 'فاتورة ضريبية مبسطة'}</div>
    ${inv.offline ? html`<div style="text-align:center;font-size:11px">سُجل بدون إنترنت. تصدر الفاتورة الضريبية عند رجوع الاتصال ويمكن طلبها من الكاشير.</div>` : ''}
    <table><tr><td>رقم الفاتورة</td><td style="text-align:left">${inv.number}</td></tr>
      <tr><td>التاريخ</td><td style="text-align:left">${(inv.issued_at || '').slice(0, 16)}</td></tr>
      <tr><td>اللوحة</td><td style="text-align:left">${inv.plate || ''}</td></tr>
      ${inv.customer_name ? html`<tr><td>العميل</td><td style="text-align:left">${inv.customer_name}</td></tr>` : ''}</table>
    <div class="sep"></div>
    <table>${inv.lines.map((l) => html`<tr><td>${l.description}<br><small>${qty(l.qty)} × ${money(l.unit_price, 3)}</small>${l.meta?.warranty_until ? html`<br><small>كفالة حتى ${l.meta.warranty_until}</small>` : ''}${l.meta?.next_change_km ? html`<br><small>التغيير القادم: ${qty(l.meta.next_change_km)} كم / ${l.meta.next_change_date || ''}</small>` : ''}</td><td style="text-align:left;white-space:nowrap">${money(l.line_total, 3)}</td></tr>`)}</table>
    <div class="sep"></div>
    <table>
      ${inv.discount ? html`<tr><td>خصم</td><td style="text-align:left">-${money(inv.discount, 3)}</td></tr>` : ''}
      ${inv.points_discount ? html`<tr><td>خصم نقاط الولاء (${inv.points_used})</td><td style="text-align:left">-${money(inv.points_discount, 3)}</td></tr>` : ''}
      ${inv.offline ? '' : html`<tr><td>ضريبة المبيعات ${tax.rate}%</td><td style="text-align:left">${money(inv.tax, 3)}</td></tr>`}
      <tr><td><b>الإجمالي</b></td><td style="text-align:left"><b>${money(inv.total, 3)} د.أ</b></td></tr>
      <tr><td>الدفع</td><td style="text-align:left">${PAY[inv.payment_method] || ''}</td></tr>
      ${inv.balance > 0.0005 ? html`<tr><td>المتبقي</td><td style="text-align:left">${money(inv.balance, 3)}</td></tr>` : ''}
    </table>
    ${qr ? html`<div class="qr">${raw(qr)}</div>` : ''}
    <div class="sep"></div><div style="text-align:center">${state.meta.settings.invoice.footer || ''}</div>
  </div>`);
  if (!ask) return setTimeout(() => window.print(), 60);
  confirmBox('هل تريد طباعة الفاتورة الآن؟', { ok: 'طباعة', title: 'تم الإصدار' }).then((ok) => ok && window.print());
}
