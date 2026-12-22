import { api, html, icon, $, $$, on, listenScanner, cameraScan, cameraScanSupported, money, qty, int, deptChip, state, can, canDept, table, bindRows, fdt, fdate, qs, setQs, modal, formData, toast, errToast, confirmBox, empty, today, addDays, picImg, picOf, imageField, bindImageField } from '../lib.js';

const STATUS = { out: ['bad', 'نفد'], critical: ['bad', 'حرج'], low: ['warn', 'منخفض'], stale: ['', 'راكد'], ok: ['good', 'جيد'] };
const MOVE = { sale: 'بيع', consume: 'استهلاك', purchase: 'شراء', adjust: 'تسوية', return: 'إرجاع', opening: 'افتتاحي' };

import { unknownCode, labelsModal, matches } from '../item-codes.js';

export default async function (el, _, { setSub }) {
  let tab = qs().tab || 'items';
  let deptF = qs().dept || '';
  let cats = null;
  let need = [];
  async function load() {
    setQs({ tab, dept: deptF });
    cats ||= await api('/inventory/categories');
    const head = html`
      <div class="tabs">${[['items', 'الأصناف', 'box'], ['forecast', 'توقع النفاد والراكد', 'trend'], ['purchases', 'طلبات الشراء', 'cart'], ['suppliers', 'الموردون', 'building'], ['moves', 'حركات المخزون', 'refresh'], ...(can('products.import') ? [['import', 'استيراد Excel', 'upload'], ['prices', 'تعديل الأسعار بالجملة', 'tag']] : [])].map(([k, l, i]) => html`<a href="javascript:void 0" data-tab="${k}" class="${tab === k ? 'on' : ''}">${icon(i, 'sm')} ${l}</a>`)}</div>
      ${['items', 'forecast', 'prices'].includes(tab) ? html`<div class="row wrap mb"><div class="seg">${[{ code: '', name: 'الكل' }, ...state.meta.departments.filter((d) => canDept(d.code))].map((d) => html`<button data-dept="${d.code}" class="${deptF === d.code ? 'on' : ''}">${d.name}</button>`)}</div><span class="grow"></span>
        ${tab === 'items' ? html`<label class="search" style="width:260px">${icon('barcode', 'sm')}<input id="findbc" data-scan placeholder="امسح باركود أو QR، أو اكتب الاسم"></label>${cameraScanSupported() ? html`<button class="btn icon" data-fcam title="مسح بالكاميرا" aria-label="مسح بالكاميرا">${icon('camera', 'sm')}</button>` : ''}<button class="btn" data-labels>${icon('barcode', 'sm')} ملصقات QR وباركود</button>` : ''}
        ${tab === 'items' && can('purchases.manage') ? html`<button class="btn" data-rcv>${icon('barcode', 'sm')} استلام بضاعة بالمسح</button>` : ''}
        ${tab === 'items' && can('inventory.manage') ? html`<a class="btn" href="/api/products/export.xlsx?branch=${state.meta.branch?.id || ''}">${icon('download', 'sm')} Excel</a> <button class="btn primary" data-new-item>${icon('plus')} صنف جديد</button>` : ''}</div>` : ''}`;
    if (tab === 'import' || tab === 'prices') {
      const m = await import('./products.js');
      return tab === 'import' ? m.importTab(el, head, setSub) : m.pricesTab(el, head, setSub, deptF);
    }
    if (tab === 'items') {
      const rows = await api('/items' + (deptF ? '?dept=' + deptF : ''));
      const value = rows.reduce((a, r) => a + (r.cost || 0) * r.qty, 0);
      setSub(`${rows.length} صنف${can('costs.view') ? ` · قيمة المخزون ${money(value)} د.أ` : ''}`);
      el.innerHTML = String(html`${head}<div class="card">${table([
        { label: 'الصنف', render: (r) => html`<div class="row" style="gap:10px">${picImg(r, 40)}<div><b>${r.name}</b><div class="xs muted">${r.sku || ''} ${r.attrs?.size ? '· ' + r.attrs.size : ''}</div></div></div>` },
        { label: 'القسم', render: (r) => deptChip(r.dept) },
        { label: 'الفئة', render: (r) => cats[r.category] || r.category },
        { label: 'الكمية', n: true, render: (r) => html`<b class="${r.qty <= r.reorder_level ? 'c-bad' : ''}">${qty(r.qty)}</b> <span class="muted xs">${r.unit}</span>` },
        { label: 'حد الطلب', n: true, render: (r) => qty(r.reorder_level) },
        ...(can('costs.view') ? [{ label: 'التكلفة', n: true, render: (r) => money(r.cost, 3) }] : []),
        { label: 'سعر البيع', n: true, render: (r) => (r.price ? money(r.price, 3) : r.category === 'consumable' ? html`<span class="faint">استهلاكي</span>` : html`<span class="badge warn">بدون سعر</span>`) },
        { label: 'كفالة', render: (r) => (r.warranty_months ? `${r.warranty_months} شهر` : '') },
        { label: '', render: (r) => (can('inventory.manage') && canDept(r.dept) ? html`<button class="btn xs" data-adjust="${r.id}">جرد / تسوية</button>` : '') },
      ], rows, { onRow: true })}</div>`);
      bindRows(el, rows, (r) => itemModal(r));
    } else if (tab === 'forecast') {
      const all = await api('/items/forecast');
      const rows = all.filter((r) => !deptF || r.dept === deptF).sort((a, b) => ['out', 'critical', 'low', 'stale', 'ok'].indexOf(a.status) - ['out', 'critical', 'low', 'stale', 'ok'].indexOf(b.status) || (a.daysLeft ?? 999) - (b.daysLeft ?? 999));
      need = rows.filter((r) => r.suggest > 0 && ['out', 'critical', 'low'].includes(r.status));
      const stale = rows.filter((r) => r.status === 'stale' && r.qty > 0);
      setSub(`${need.length} صنف يحتاج طلب · بضاعة راكدة بقيمة ${money(stale.reduce((a, r) => a + r.stockValue, 0))} د.أ`);
      el.innerHTML = String(html`${head}
        ${need.length && can('purchases.manage') ? html`<div class="alert alert-warn mb"><span class="ic-box">${icon('cart', 'sm')}</span><div class="grow small"><b>اقتراح أحمد (المشتريات):</b> طلب ${need.length} صنف بقيمة تقديرية ${money(need.reduce((a, r) => a + r.suggest * r.cost, 0))} د.أ لتغطية 3 أسابيع.</div><button class="btn sm primary" data-po>${icon('plus', 'sm')} إنشاء طلبات شراء</button></div>` : ''}
        <div class="card">${table([
          { label: 'الصنف', render: (r) => html`<b>${r.name}</b>` },
          { label: 'القسم', render: (r) => deptChip(r.dept) },
          { label: 'الحالة', render: (r) => html`<span class="badge ${STATUS[r.status][0]}">${STATUS[r.status][1]}</span>` },
          { label: 'المتوفر', n: true, render: (r) => html`${qty(r.qty)} <span class="xs muted">${r.unit}</span>` },
          { label: 'الاستهلاك/يوم', n: true, render: (r) => qty(r.perDay) },
          { label: 'ينفد خلال', n: true, render: (r) => (r.daysLeft != null ? html`<b class="${r.daysLeft < 4 ? 'c-bad' : r.daysLeft < 8 ? 'c-warn' : ''}">${Math.round(r.daysLeft)} يوم</b>` : '—') },
          { label: 'آخر بيع', render: (r) => html`<span class="small muted">${r.idleDays == null ? 'لم يُبع' : r.idleDays === 0 ? 'اليوم' : `منذ ${r.idleDays} يوم`}</span>` },
          ...(can('costs.view') ? [{ label: 'قيمة المخزون', n: true, render: (r) => money(r.stockValue) }] : []),
          { label: 'الكمية المقترحة', n: true, render: (r) => (r.suggest ? html`<b>${int(r.suggest)}</b>` : '') },
        ], rows)}</div>`);
    } else if (tab === 'purchases') {
      const rows = await api('/purchases');
      setSub(`${rows.filter((r) => r.status === 'draft').length} بانتظار الاعتماد · ${rows.filter((r) => r.status === 'approved').length} بانتظار الاستلام`);
      const ST = { draft: ['warn', 'بانتظار الاعتماد'], approved: ['info', 'معتمد — بانتظار الاستلام'], received: ['good', 'مستلم'], cancelled: ['', 'ملغى'] };
      el.innerHTML = String(html`${head}<div class="row mb"><span class="grow"></span>${can('purchases.manage') && can('purchases.approve') ? html`<button class="btn" data-import-po>${icon('upload')} استيراد فواتير مورد</button>` : ''}${can('purchases.manage') ? html`<button class="btn primary" data-new-po>${icon('plus')} طلب شراء</button>` : ''}</div>
        <div class="col">${rows.length ? rows.map((p) => html`<div class="card pad">
          <div class="row wrap"><b>${p.supplier_ref ? html`فاتورة مورد <span class="ltr">${p.supplier_ref}</span>` : `طلب #${p.id}`}</b><span class="badge ${ST[p.status][0]}">${ST[p.status][1]}</span>${p.source === 'ai' ? html`<span class="badge gold">${icon('spark', 'sm')} مقترح ذكي</span>` : ''}
            <span class="muted small">${p.supplier_name || 'بدون مورد'} · ${fdt(p.created_at)} · ${p.created_by_name || ''}</span><span class="grow"></span><b class="num">${money(p.total)} د.أ</b></div>
          ${p.tax != null ? html`<div class="small mt-s">قبل الضريبة <b class="num">${money(p.total - p.tax, 3)}</b> · الضريبة <b class="num">${money(p.tax, 3)}</b> · ${p.paid_method ? 'مدفوعة ' + ({ cash: 'نقداً', card: 'بطاقة', cliq: 'كليك' }[p.paid_method] || '') : 'على الحساب'}</div>` : ''}
          ${p.lines.length > 4 ? html`<details class="small muted mt-s"><summary>${p.lines.length} صنف</summary>${p.lines.map((l) => html`<div class="row"><span class="grow">${l.item_name}</span><span class="num">${qty(l.qty)} × ${can('costs.view') ? money(l.unit_cost, 3) : l.unit}</span></div>`)}</details>` : html`<div class="small muted mt-s">${p.lines.map((l) => `${l.item_name} × ${qty(l.qty)} ${l.unit}`).join(' · ')}</div>`}
          ${p.note ? html`<div class="xs faint mt-s">${p.note}</div>` : ''}
          <div class="row mt-s">${p.status === 'draft' && can('purchases.approve') ? html`<button class="btn sm good" data-po-act="approve" data-id="${p.id}">${icon('check', 'sm')} اعتماد</button>` : ''}
            ${['approved', 'draft'].includes(p.status) && can('purchases.manage') && (p.status === 'approved' || can('purchases.approve')) ? html`<button class="btn sm primary" data-po-act="receive" data-id="${p.id}">${icon('download', 'sm')} استلام وإدخال للمخزون</button>` : ''}
            ${['approved', 'draft'].includes(p.status) && can('purchases.manage') ? html`<button class="btn sm ghost" data-po-act="cancel" data-id="${p.id}">إلغاء</button>` : ''}</div>
        </div>`) : html`<div class="card">${empty('لا توجد طلبات شراء')}</div>`}</div>`);
    } else if (tab === 'suppliers') {
      const rows = await api('/suppliers');
      setSub(`${rows.length} مورد`);
      el.innerHTML = String(html`${head}<div class="row mb"><span class="grow"></span>${can('purchases.manage') ? html`<button class="btn primary" data-new-sup>${icon('plus')} مورد جديد</button>` : ''}</div><div class="card">${table([
        { label: 'المورد', render: (r) => html`<b>${r.name}</b>` }, { label: 'جهة الاتصال', key: 'contact' },
        { label: 'الهاتف', render: (r) => html`<span class="ltr">${r.phone || ''}</span>` }, { label: 'الطلبات', n: true, key: 'orders' },
        { label: 'إجمالي المشتريات', n: true, render: (r) => money(r.spent) },
      ], rows, { onRow: true })}</div>`);
      bindRows(el, rows, (r) => supplierModal(r));
    } else {
      const rows = await api(`/stock-moves?from=${addDays(today(), -13)}&to=${today()}`);
      setSub(`${rows.length} حركة آخر 14 يوم`);
      el.innerHTML = String(html`${head}<div class="card">${table([
        { label: 'التاريخ', render: (r) => html`<span class="small muted">${fdt(r.created_at)}</span>` },
        { label: 'الصنف', render: (r) => html`<b>${r.item_name}</b>` }, { label: 'القسم', render: (r) => deptChip(r.dept) },
        { label: 'النوع', render: (r) => html`<span class="badge ${r.type === 'adjust' ? 'warn' : r.type === 'purchase' ? 'good' : ''}">${MOVE[r.type] || r.type}</span>` },
        { label: 'الكمية', n: true, render: (r) => html`<b class="${r.qty < 0 ? 'c-bad' : 'c-good'}">${r.qty > 0 ? '+' : ''}${qty(r.qty)}</b> <span class="xs muted">${r.unit}</span>` },
        { label: 'المرجع', render: (r) => (r.ref_type === 'invoice' ? html`<a href="#/job/${r.ref_id}" class="small">فاتورة #${r.ref_id}</a>` : html`<span class="small muted">${r.note || r.ref_type || ''}</span>`) },
        { label: 'المستخدم', render: (r) => html`<span class="small">${r.user_name || ''}</span>` },
      ], rows.slice(0, 600))}</div>`);
    }
  }

  async function itemModal(it = {}, saved) {
    const sups = await api('/suppliers');
    const ro = !can('inventory.manage') || (it.dept && !canDept(it.dept));
    const m = modal({
      title: it.id ? it.name : 'صنف جديد', size: 'wide',
      body: html`<form class="form cols3" id="itf">
        <label class="field span2"><span>اسم الصنف</span><input class="input" name="name" value="${it.name || ''}" required></label>
        <label class="field"><span>الرمز (SKU)</span><input class="input" name="sku" value="${it.sku || ''}" dir="ltr"></label>
        <label class="field"><span>الباركود</span><div class="row" style="gap:6px"><input class="input" name="barcode" id="itbc" value="${it.barcode || ''}" dir="ltr" data-scan placeholder="امسح باركود أو QR">${cameraScanSupported() ? html`<button type="button" class="btn icon" data-itcam>${icon('camera', 'sm')}</button>` : ''}</div><small>${it.id && !it.barcode ? html`كود النظام: <b class="ltr">${it.code || ''}</b>` : 'إذا تركته فارغاً يعمل النظام كوداً للصنف'}</small></label>
        <label class="field"><span>القسم</span><select class="input" name="dept">${state.meta.departments.filter((d) => canDept(d.code)).map((d) => html`<option value="${d.code}" ${d.code === (it.dept || deptF) ? 'selected' : ''}>${d.name}</option>`)}</select></label>
        <label class="field"><span>الفئة</span><select class="input" name="category">${Object.entries(cats).map(([k, v]) => html`<option value="${k}" ${k === it.category ? 'selected' : ''}>${v}</option>`)}</select></label>
        ${imageField(it.image, picOf({ ...it, image: null }))}
        <label class="field"><span>الوحدة</span><input class="input" name="unit" value="${it.unit || 'قطعة'}" list="unit-opts"><datalist id="unit-opts"><option value="قطعة"><option value="كيلو"><option value="لتر"><option value="متر"><option value="علبة"><option value="إطار"></datalist><small>كيلو / لتر / متر = يُباع بالكسور: عند البيع يُسأل عن الكمية (كيلو وربع، ربع كيلو…)</small></label>
        ${can('costs.view') ? html`<label class="field"><span>التكلفة (د.أ)</span><input class="input" name="cost" value="${it.cost ?? ''}" inputmode="decimal"></label>` : ''}
        <label class="field"><span>سعر البيع (د.أ)</span><input class="input" name="price" value="${it.price ?? ''}" inputmode="decimal"><small>0 للمواد الاستهلاكية</small></label>
        <label class="field"><span>حد إعادة الطلب</span><input class="input" name="reorder_level" value="${it.reorder_level ?? ''}" inputmode="decimal"></label>
        ${!it.id ? html`<label class="field"><span>الرصيد الافتتاحي</span><input class="input" name="qty" inputmode="decimal" placeholder="0"></label>` : ''}
        <label class="field"><span>الكفالة (شهر)</span><input class="input" name="warranty_months" value="${it.warranty_months || 0}" inputmode="numeric"></label>
        <label class="field"><span>المورد</span><select class="input" name="supplier_id"><option value="">—</option>${sups.map((s) => html`<option value="${s.id}" ${s.id === it.supplier_id ? 'selected' : ''}>${s.name}</option>`)}</select></label>
        <label class="field"><span>المقاس (للإطارات)</span><input class="input" name="size" value="${it.attrs?.size || ''}" dir="ltr" placeholder="205/55R16"></label>
        <label class="field"><span>فترة التغيير كم (للزيوت)</span><input class="input" name="interval_km" value="${it.attrs?.interval_km || ''}" inputmode="numeric"></label>
        <label class="field"><span>فترة التغيير بالأيام</span><input class="input" name="interval_days" value="${it.attrs?.interval_days || ''}" inputmode="numeric"></label>
      </form>
      ${it.id ? html`<div class="hr"></div><b>آخر الحركات</b><div id="moves" class="mt-s">${empty('...')}</div>` : ''}`,
      footer: ro ? html`<button class="btn ghost" data-close>إغلاق</button>` : html`<button class="btn primary" data-save>حفظ</button>${it.id ? html`<button class="btn" data-lbl>${icon('barcode', 'sm')} ملصق QR وباركود</button>` : ''}<button class="btn ghost" data-close>إلغاء</button>`,
    });
    if (it.id) api('/items/' + it.id).then((d) => { $('#moves', m.el).innerHTML = String(table([{ label: 'التاريخ', render: (r) => fdt(r.created_at) }, { label: 'النوع', render: (r) => MOVE[r.type] || r.type }, { label: 'الكمية', n: true, render: (r) => qty(r.qty) }, { label: 'ملاحظة', render: (r) => r.note || (r.ref_type === 'invoice' ? 'فاتورة #' + r.ref_id : '') }, { label: 'المستخدم', key: 'user_name' }], d.moves.slice(0, 15))); });
    on(m.el, 'click', '[data-lbl]', async () => { try { const x = await api('/items/' + it.id); labelsModal([x]); } catch (e) { errToast(e); } });
    on(m.el, 'click', '[data-itcam]', async () => { const c = await cameraScan(); if (c) $('#itbc', m.el).value = c; });
    $('#itbc', m.el)?.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
    bindImageField(m.el, picOf({ ...it, image: null }));
    on(m.el, 'click', '[data-save]', async () => {
      const f = formData($('#itf', m.el));
      const attrs = { ...(it.attrs || {}) };
      ['size', 'interval_km', 'interval_days'].forEach((k) => { if (f[k]) attrs[k] = k === 'size' ? f[k] : Number(f[k]); else delete attrs[k]; delete f[k]; });
      f.attrs = attrs;
      try {
        if (it.id) await api('/items/' + it.id, { method: 'PUT', body: f }); else { const r = await api('/items', { method: 'POST', body: f }); if (saved) saved(await api('/items/' + r.id)); }
        m.close(); toast('تم الحفظ'); load();
      } catch (e) { errToast(e); }
    });
  }
  function adjustModal(it) {
    const m = modal({
      title: `جرد / تسوية — ${it.name}`,
      body: html`<div class="form"><div class="row"><span class="muted grow">الرصيد في النظام</span><b>${qty(it.qty)} ${it.unit}</b></div>
        <label class="field"><span>الكمية الفعلية بعد الجرد</span><input class="input" id="cnt" inputmode="decimal"></label>
        <label class="field"><span>السبب (إلزامي)</span><input class="input" id="rsn" placeholder="جرد شهري / تالف / هدية..."></label>
        <small class="muted">كل تسوية تُسجل في سجل التدقيق مع قيمتها وتظهر لمدير الرقابة.</small></div>`,
      footer: html`<button class="btn primary" data-save>حفظ التسوية</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    on(m.el, 'click', '[data-save]', async () => {
      try { await api(`/items/${it.id}/adjust`, { method: 'POST', body: { counted: $('#cnt', m.el).value, reason: $('#rsn', m.el).value } }); m.close(); toast('تمت التسوية'); load(); } catch (e) { errToast(e); }
    });
  }
  async function poModal() {
    const [items, sups] = await Promise.all([api('/items'), api('/suppliers')]);
    const m = modal({
      title: 'طلب شراء جديد', size: 'wide',
      body: html`<div class="form"><label class="field"><span>المورد</span><select class="input" id="sup"><option value="">—</option>${sups.map((s) => html`<option value="${s.id}">${s.name}</option>`)}</select></label>
        <div class="field"><span>الأصناف — امسح الصنف لتزيد كميته، أو ابحث واكتب الكمية</span><div class="row" style="gap:6px"><label class="search grow" style="width:auto">${icon('barcode', 'sm')}<input id="pobc" data-scan placeholder="امسح باركود أو QR، أو اكتب الاسم"></label>${cameraScanSupported() ? html`<button type="button" class="btn icon" data-pocam title="مسح بالكاميرا" aria-label="مسح بالكاميرا">${icon('camera', 'sm')}</button>` : ''}</div><div class="col" style="max-height:340px;overflow:auto">${items.map((i) => html`<div class="row small" data-poi="${i.id}"><span class="grow">${i.name} <span class="muted">(متوفر ${qty(i.qty)} ${i.unit})</span></span><input class="input" style="width:90px" data-q="${i.id}" inputmode="decimal" placeholder="0"></div>`)}</div></div>
        <label class="field"><span>ملاحظات</span><input class="input" id="note"></label></div>`,
      footer: html`<button class="btn primary" data-save>إنشاء الطلب</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    const filter = () => { const q = $('#pobc', m.el).value.trim(); $$('[data-poi]', m.el).forEach((r) => (r.style.display = !q || matches(items.find((i) => i.id === Number(r.dataset.poi)), q) ? '' : 'none')); };
    const plus = async (code) => {
      let it; try { it = await api('/barcode/' + encodeURIComponent(code)); } catch (e) { if (e.status !== 404) errToast(e); else if (!items.some((i) => matches(i, code))) toast(`الكود ${code} غير مرتبط بصنف — عرّفه من تبويب الأصناف`, 'err'); return; }
      const i = $(`[data-q="${it.id}"]`, m.el); if (!i) return; i.value = (Number(i.value) || 0) + 1; $('#pobc', m.el).value = ''; filter(); i.closest('[data-poi]').scrollIntoView({ block: 'nearest' }); toast(`${it.name}: ${i.value}`);
    };
    $('#pobc', m.el).addEventListener('input', filter);
    $('#pobc', m.el).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const v = e.target.value.trim(); if (v) plus(v); } });
    on(m.el, 'click', '[data-pocam]', async () => { const c = await cameraScan(); if (c) plus(c); });
    on(m.el, 'click', '[data-save]', async () => {
      const lines = $$('[data-q]', m.el).filter((i) => Number(i.value) > 0).map((i) => ({ item_id: Number(i.dataset.q), qty: Number(i.value) }));
      try { await api('/purchases', { method: 'POST', body: { supplier_id: Number($('#sup', m.el).value) || null, lines, note: $('#note', m.el).value } }); m.close(); toast('تم إنشاء الطلب'); load(); } catch (e) { errToast(e); }
    });
  }
  function supplierModal(s = {}) {
    const m = modal({
      title: s.id ? s.name : 'مورد جديد',
      body: html`<form class="form cols2" id="sf"><label class="field"><span>الاسم</span><input class="input" name="name" value="${s.name || ''}"></label><label class="field"><span>الهاتف</span><input class="input" name="phone" value="${s.phone || ''}" dir="ltr"></label>
        <label class="field"><span>جهة الاتصال</span><input class="input" name="contact" value="${s.contact || ''}"></label><label class="field"><span>ملاحظات</span><input class="input" name="notes" value="${s.notes || ''}"></label></form>`,
      footer: html`<button class="btn primary" data-save>حفظ</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    on(m.el, 'click', '[data-save]', async () => {
      try { const f = formData($('#sf', m.el)); if (s.id) await api('/suppliers/' + s.id, { method: 'PUT', body: f }); else await api('/suppliers', { method: 'POST', body: f }); m.close(); load(); } catch (e) { errToast(e); }
    });
  }

  on(el, 'click', '[data-po]', async (e, b) => {
    b.disabled = true;
    try {
      const bySup = {};
      need.forEach((r) => (bySup[r.supplier_id || 0] ||= []).push({ item_id: r.id, qty: r.suggest }));
      for (const [sid, lines] of Object.entries(bySup)) await api('/purchases', { method: 'POST', body: { supplier_id: Number(sid) || null, lines, source: 'ai', note: 'مقترح تلقائي حسب معدل الاستهلاك' } });
      toast('تم إنشاء طلبات الشراء — بانتظار الاعتماد'); tab = 'purchases'; load();
    } catch (err) { errToast(err); b.disabled = false; }
  });
  on(el, 'click', '[data-tab]', (e, a) => { tab = a.dataset.tab; load(); });
  el.addEventListener('keydown', async (e) => {
    if (e.target.id !== 'findbc' || e.key !== 'Enter') return;
    e.preventDefault();
    const code = e.target.value.trim(); e.target.value = '';
    if (code) openCode(code, true);
  });
  async function openCode(code, typed) {
    try { const it = await api('/barcode/' + encodeURIComponent(code)); itemModal({ ...it, attrs: it.attrs || {} }); }
    catch (e) {
      if (e.status !== 404) return errToast(e);
      if (typed) { const hit = (await api('/items')).filter((i) => matches(i, code)); if (hit.length === 1) return itemModal(hit[0]); if (hit.length) return pickModal(code, hit); if (/[؀-ۿ\s]/.test(code)) return toast('لا يوجد صنف مطابق', 'err'); }
      unknownCode(code, { create: (c) => itemModal({ barcode: c }), linked: (it) => { load(); itemModal(it); } }).catch(errToast);
    }
  }
  function pickModal(q, hit) {
    const m = modal({ title: `${hit.length} صنف مطابق: ${q}`, body: html`<div class="col" style="gap:6px;max-height:420px;overflow:auto">${hit.slice(0, 100).map((i) => html`<button class="btn block" data-pick="${i.id}" style="justify-content:flex-start;height:auto;padding:10px 12px;text-align:start;white-space:normal"><span class="grow">${i.name}</span><span class="num">${qty(i.qty)}</span></button>`)}</div>` });
    on(m.el, 'click', '[data-pick]', (e, b) => { m.close(); itemModal(hit.find((i) => i.id === Number(b.dataset.pick))); });
  }
  on(el, 'click', '[data-fcam]', async () => { const c = await cameraScan(); if (c) openCode(c); });
  on(el, 'click', '[data-labels]', async () => { try { labelsModal(await api('/items' + (deptF ? '?dept=' + deptF : ''))); } catch (e) { errToast(e); } });
  // the hand scanner works anywhere on this page, not only inside the box
  const stopScan = listenScanner((code) => { if (tab === 'items' && document.body.contains(el) && !document.querySelector('.overlay')) openCode(code); });
  new MutationObserver((_, o) => { if (!document.body.contains(el)) { stopScan(); o.disconnect(); } }).observe(document.body, { childList: true, subtree: true });
  on(el, 'click', '[data-rcv]', () => receiveModal());
  function receiveModal() {
    const lines = new Map();
    const m = modal({
      title: 'استلام بضاعة بالمسح', size: 'wide',
      body: html`<div class="col"><label class="search" style="width:auto;height:46px">${icon('barcode')}<input id="rbc" data-scan placeholder="امسح باركود أو QR لكل قطعة، أو اكتب الاسم ثم Enter"></label>${cameraScanSupported() ? html`<button class="btn block" data-rcam>${icon('camera', 'sm')} مسح بالكاميرا</button>` : ''}
        <div id="rhit" class="col" style="gap:6px;max-height:220px;overflow:auto"></div><div id="rlist">${empty('امسح أول صنف')}</div></div>`,
      footer: html`<button class="btn gold" data-go>${icon('check')} إنشاء طلب الاستلام</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    const draw = () => {
      $('#rlist', m.el).innerHTML = lines.size ? String(table([
        { label: 'الصنف', render: (r) => html`<b>${r.name}</b><div class="xs muted ltr">${r.barcode || ''}</div>` },
        { label: 'الكمية', n: true, render: (r) => html`<input class="input" style="width:80px;height:32px" data-rq="${r.id}" value="${r.qty}" inputmode="decimal">` },
        ...(can('costs.view') ? [{ label: 'تكلفة الوحدة', n: true, render: (r) => html`<input class="input" style="width:90px;height:32px" data-rc="${r.id}" value="${r.unit_cost ?? ''}" inputmode="decimal">` }] : []),
      ], [...lines.values()])) : String(empty('امسح أول صنف'));
    };
    const addCode = async (code) => {
      try {
        const it = await api('/barcode/' + encodeURIComponent(code));
        put(it);
      } catch (e) {
        if (e.status !== 404) return errToast(e);
        const hit = (all ||= await api('/items')).filter((i) => matches(i, code)); // typed name, size or part number
        if (hit.length === 1) return put(hit[0]);
        if (hit.length) { $('#rhit', m.el).innerHTML = String(html`${hit.slice(0, 40).map((i) => html`<button type="button" class="btn block" data-rh="${i.id}" style="justify-content:flex-start;height:auto;padding:9px 12px;white-space:normal;text-align:start">${i.name}</button>`)}`); return; }
        unknownCode(code, { create: (c) => itemModal({ barcode: c }, put), linked: put }).catch(errToast);
      }
    };
    let all = null;
    const put = (it) => { const ex = lines.get(it.id); if (ex) ex.qty++; else lines.set(it.id, { id: it.id, name: it.name, barcode: it.code || it.barcode, qty: 1, unit_cost: it.cost }); $('#rhit', m.el).innerHTML = ''; draw(); };
    on(m.el, 'click', '[data-rh]', (e, b) => put(all.find((i) => i.id === Number(b.dataset.rh))));
    on(m.el, 'click', '[data-rcam]', async () => { const c = await cameraScan(); if (c) addCode(c); });
    const stopR = listenScanner((code) => { if (!document.body.contains(m.el)) stopR(); else if ([...document.querySelectorAll('.overlay')].pop()?.contains(m.el)) addCode(code); });
    $('#rbc', m.el).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const v = e.target.value.trim(); e.target.value = ''; if (v) addCode(v); } });
    on(m.el, 'change', '[data-rq]', (e, i) => (lines.get(Number(i.dataset.rq)).qty = Number(i.value)));
    on(m.el, 'change', '[data-rc]', (e, i) => (lines.get(Number(i.dataset.rc)).unit_cost = Number(i.value)));
    on(m.el, 'click', '[data-go]', async () => {
      if (!lines.size) return toast('لم يتم مسح أي صنف', 'err');
      try { const r = await api('/pos/receive', { method: 'POST', body: { lines: [...lines.values()].map((l) => ({ item_id: l.id, qty: l.qty, unit_cost: l.unit_cost })) } }); m.close(); toast(`تم إنشاء طلب الاستلام #${r.id} — اعتمده واستلمه من تبويب طلبات الشراء`); tab = 'purchases'; load(); }
      catch (err) { errToast(err); }
    });
  }
  on(el, 'click', '[data-dept]', (e, b) => { deptF = b.dataset.dept; load(); });
  on(el, 'click', '[data-new-item]', () => itemModal());
  on(el, 'click', '[data-adjust]', async (e, b) => { const it = (await api('/items')).find((x) => x.id == b.dataset.adjust); adjustModal(it); });
  on(el, 'click', '[data-new-po]', poModal);
  on(el, 'click', '[data-import-po]', async () => (await import('./supplier-invoices.js')).importModal(load));
  on(el, 'click', '[data-new-sup]', () => supplierModal());
  on(el, 'click', '[data-po-act]', async (e, b) => {
    const a = b.dataset.poAct;
    if (a === 'cancel' && !(await confirmBox('إلغاء طلب الشراء؟', { danger: true }))) return;
    try { await api(`/purchases/${b.dataset.id}/${a}`, { method: 'POST', body: {} }); toast(a === 'receive' ? 'تم الاستلام وتحديث المخزون والتكلفة' : 'تم'); load(); } catch (err) { errToast(err); }
  });
  await load();
  const first = qs().code; if (first && can('inventory.manage')) { setQs({ tab, dept: deptF, code: '' }); itemModal({ barcode: first }); }
}
