// Point of sale / cashier: cafeteria + counter sales. Barcode scanner (USB/Bluetooth), phone camera scan, or tap a product.
import { api, html, icon, $, $$, on, money, qty, deptChip, dept, state, can, toast, errToast, modal, PAY, listenScanner, cameraScan, cameraScanSupported, DEPT_ICON, ftime, empty, esc, isMeasured, askQty, picImg, carPic } from '../lib.js';
import { printReceipt } from './jobcard.js';
import { unknownCode, matches } from '../item-codes.js';

const CAT_AR = { grease: 'شحوم', weights: 'رصاص ترصيص', drink: 'مشروبات', hot_drink: 'ساخن', snack: 'سناكات', food: 'مأكولات', accessory: 'إكسسوارات', oil: 'زيوت', filter: 'فلاتر', part: 'قطع', battery: 'بطاريات', tire: 'إطارات', consumable: 'استهلاكي', cafe_supply: 'مستلزمات', other: 'أخرى' };

export default async function (el, _, { setSub }) {
  const cat = await api('/pos/catalog');
  const all = [...cat.services.map((s) => ({ ...s, key: 's' + s.id })), ...cat.items.map((i) => ({ ...i, key: 'i' + i.id }))];
  let filter = cat.depts.includes('cafe') ? 'cafe' : cat.depts[0] || '';
  let search = '';
  let cart = []; // {key, type, id, name, price, qty, stock, unit}
  let size = 'sedan'; // car size for services priced by size (wash)
  const SIZES = state.meta.sizeClasses || {};
  // main wash types first: outside → inside only → both → VIP, then extras, then products
  const ORDER = [/غسيل خارجي/, /داخلي فقط/, /داخلي وخارجي/, /VIP/];
  const rank = (p) => (p.type === 'service' ? (ORDER.findIndex((re) => re.test(p.name)) + 1 || 5) : 9);
  let discount = 0;
  let last = null;

  function render() {
    const list = all.filter((p) => (!filter || p.dept === filter) && (!p.size_class || p.size_class === size) && (!search || p.name.includes(search) || (p.barcode || '').includes(search) || (p.sku || '').toLowerCase().includes(search.toLowerCase()) || (p.attrs?.part_no || '').toLowerCase().includes(search.toLowerCase())))
      .sort((a, b) => (a.dept === b.dept ? rank(a) - rank(b) : 0));
    const sized = all.some((p) => p.size_class && (!filter || p.dept === filter));
    const subtotal = cart.reduce((a, l) => a + l.price * l.qty, 0);
    const total = Math.max(0, subtotal - discount);
    el.innerHTML = String(html`
    <div class="pos">
      <div class="col" style="gap:12px;min-width:0">
        <div class="card pad row wrap" style="gap:8px">
          <label class="search grow" style="width:auto;height:46px">${icon('barcode')}<input id="code" data-scan placeholder="امسح باركود أو QR، أو اكتب اسم الصنف…" autocomplete="off" value="${search}" style="font-size:15px"></label>
          ${cameraScanSupported() ? html`<button class="btn lg" data-cam title="مسح بالكاميرا">${icon('camera')}</button>` : ''}
        </div>
        <div class="seg" style="align-self:flex-start">${[{ code: '', name: 'الكل' }, ...cat.depts.map(dept)].map((d) => html`<button data-f="${d.code}" class="${filter === d.code ? 'on' : ''}">${d.code ? icon(DEPT_ICON[d.code] || 'box', 'sm') : ''} ${d.name}</button>`)}</div>
        ${sized ? html`<div class="card pad"><b class="small">حجم السيارة</b><div class="size-pics mt-s">${Object.entries(SIZES).map(([k, v]) => html`<button type="button" data-size="${k}" class="${k === size ? 'on' : ''}"><img src="${carPic(k)}" alt="">${v}</button>`)}</div></div>` : ''}
        <div class="pos-grid">${list.length ? list.map((p) => html`<button class="pos-tile" data-add="${p.key}" style="--dc:${dept(p.dept).color}" ${p.type === 'item' && p.qty <= 0 ? 'data-out' : ''}>
          ${picImg(p, 84)}
          <b>${p.name}</b>
          <span class="row" style="gap:6px;justify-content:space-between;width:100%"><span class="num b">${p.type === 'item' && !(p.price > 0) ? html`<span class="badge warn">بدون سعر</span>` : money(p.price, 3)}${p.price > 0 && p.type === 'item' && isMeasured(p.unit) ? html`<small class="muted"> / ${p.unit}</small>` : ''}</span>${p.type === 'item' ? html`<span class="xs ${p.qty <= 0 ? 'c-bad' : 'muted'}">${p.qty <= 0 ? 'نفد' : qty(p.qty)}</span>` : html`<span class="xs muted">${p.dept === 'cafe' ? 'تحضير' : p.est_minutes ? p.est_minutes + ' دقيقة' : 'خدمة'}</span>`}</span>
        </button>`) : html`<div class="card" style="grid-column:1/-1">${empty('لا توجد أصناف — أضفها من المخزون أو باستيراد Excel')}</div>`}</div>
      </div>
      ${cart.length ? html`<button type="button" class="pos-cartbar" data-gocart><span class="badge gold">${cart.length}</span><b class="grow">عرض الفاتورة والدفع</b><b class="num">${money(total, 3)} د.أ</b>${icon('receipt', 'sm')}</button>` : ''}
      <div class="card pos-cart">
        <div class="card-h"><h3>${icon('receipt', 'sm')} الفاتورة</h3><span class="grow"></span>${cart.length ? html`<button class="btn xs ghost" data-clear>${icon('trash', 'sm')} تفريغ</button>` : ''}</div>
        <div class="card-b cart-lines">${cart.length ? cart.map((l, i) => html`<div class="cart-line">
          <div class="grow" style="min-width:0"><b class="ellipsis" style="display:block">${l.name}</b><span class="xs muted num">${money(l.price, 3)} × ${qty(l.qty)}${l.measured ? ' ' + l.unit : ''}</span></div>
          <div class="row" style="gap:4px"><button class="btn xs icon" data-dec="${i}">${icon('minus', 'sm')}</button>${l.measured ? html`<button class="btn xs num" data-edit="${i}" title="تعديل الكمية">${qty(l.qty)} ${l.unit}</button>` : html`<b class="num" style="min-width:22px;text-align:center">${qty(l.qty)}</b>`}<button class="btn xs icon" data-inc="${i}">${icon('plus', 'sm')}</button></div>
          <b class="num" style="width:64px;text-align:end">${money(l.price * l.qty, 3)}</b></div>`) : html`<div class="empty" style="padding:30px 10px">${icon('barcode')}<div>امسح باركود أو اضغط على صنف</div></div>`}</div>
        <div class="card-b col" style="gap:6px;border-top:1px solid var(--line)">
          <div class="row"><span class="grow muted">المجموع</span><span class="num">${money(subtotal, 3)}</span></div>
          ${can('invoices.discount') ? html`<div class="row"><span class="grow muted">خصم</span><input class="input" id="disc" style="width:90px;height:32px;text-align:end" inputmode="decimal" value="${discount || ''}" placeholder="0" data-scan></div>` : ''}
          <div class="row"><b class="grow" style="font-size:16px">الإجمالي</b><b class="num" style="font-size:28px">${money(total, 3)}</b><small class="muted">د.أ</small></div>
          <div class="seg pay-seg">${['cash', 'card', 'cliq'].map((m) => html`<button data-pay="${m}">${icon(m === 'cash' ? 'cash' : m === 'card' ? 'wallet' : 'phone', 'sm')} ${PAY[m]}</button>`)}</div>
          <div class="xs muted">${last ? html`آخر فاتورة: <b class="num">${last.number}</b> — ${money(last.total, 3)} د.أ <a href="javascript:void 0" data-reprint>طباعة</a>` : 'اختر طريقة الدفع لإصدار الفاتورة'}</div>
        </div>
      </div>
    </div>`);
    const c = $('#code', el);
    if (document.activeElement === document.body || !document.activeElement || document.activeElement.id === 'code') { c.focus(); c.setSelectionRange(c.value.length, c.value.length); }
  }

  // items sold by kilo/litre ask for the amount (¼, كيلو وربع, by money…); everything else adds 1
  async function add(p, n) {
    if (!p) return;
    if (p.type === 'item' && !(p.price > 0)) return askPrice(p);
    const measured = p.type === 'item' && isMeasured(p.unit);
    if (n == null) { n = measured ? await askQty({ name: p.name, unit: p.unit, price: p.price }) : 1; if (!n) return; }
    if (p.type === 'item' && p.qty <= 0) toast(`${p.name}: المخزون صفر — سيتم رفض البيع عند الإصدار`, 'err');
    const ex = cart.find((l) => l.key === p.key);
    if (ex) ex.qty = Math.round((ex.qty + n) * 1000) / 1000; else cart.push({ key: p.key, type: p.type, id: p.id, name: p.size_class ? `${p.name} — ${SIZES[p.size_class] || p.size_class}` : p.name, price: p.price, qty: n, unit: p.unit, measured });
    render();
  }
  // a product that arrived without a selling price: whoever manages the stock sets it here once, others are told whom to ask
  function askPrice(p) {
    if (!can('inventory.manage')) return toast(`${p.name}: بدون سعر بيع — اطلب من المدير تحديد السعر`, 'err');
    const m = modal({ title: 'تحديد سعر البيع', body: html`<form class="form" id="pf"><b>${p.name}</b><label class="field"><span>سعر البيع شامل الضريبة (د.أ)</span><input class="input" name="price" inputmode="decimal" dir="ltr" data-scan required></label>
      <div class="small muted">يُحفظ السعر على الصنف لكل المبيعات القادمة.</div></form>`, footer: html`<button class="btn primary" data-save>حفظ وإضافة للفاتورة</button><button class="btn ghost" data-close>إلغاء</button>` });
    const save = async () => {
      const price = Number(m.el.querySelector('[name=price]').value.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[٫,]/g, '.'));
      if (!(price > 0)) return toast('اكتب سعراً صحيحاً', 'err');
      try { await api('/items/' + p.id, { method: 'PUT', body: { price } }); p.price = price; const mine = all.find((x) => x.key === p.key); if (mine) mine.price = price; m.close(); add(p); } catch (e) { errToast(e); }
    };
    on(m.el, 'click', '[data-save]', save); on(m.el, 'submit', '#pf', (e) => { e.preventDefault(); save(); });
    m.el.querySelector('[name=price]').focus();
  }
  async function byCode(code) {
    const c = String(code).trim();
    if (!c) return;
    const local = all.find((p) => p.barcode === c || p.code === c || (p.sku && p.sku.toLowerCase() === c.toLowerCase()));
    if (local) { search = ''; add(local); return; }
    try {
      const it = await api('/barcode/' + encodeURIComponent(c));
      search = '';
      add({ ...it, key: 'i' + it.id, type: 'item' });
    } catch (e) {
      if (e.status !== 404) return errToast(e);
      unknownCode(c, { create: offerCreate, linked: (it) => { const i = all.findIndex((p) => p.key === 'i' + it.id), x = { ...it, key: 'i' + it.id, type: 'item' }; if (i < 0) all.push(x); else Object.assign(all[i], x); add(x); } }).catch(errToast);
    }
  }
  function offerCreate(code) {
    const m = modal({
      title: 'صنف جديد بهذا الباركود',
      body: html`<form class="form cols2" id="nf"><label class="field full"><span>الباركود</span><input class="input" name="barcode" value="${code}" dir="ltr" readonly></label>
        <label class="field full"><span>اسم الصنف</span><input class="input" name="name" required></label>
        <label class="field"><span>القسم</span><select class="input" name="dept">${cat.depts.map((d) => html`<option value="${d}" ${d === filter ? 'selected' : ''}>${dept(d).name}</option>`)}</select></label>
        <label class="field"><span>الفئة</span><select class="input" name="category">${Object.entries(CAT_AR).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select></label>
        ${can('costs.view') ? html`<label class="field"><span>التكلفة</span><input class="input" name="cost" inputmode="decimal"></label>` : ''}
        <label class="field"><span>سعر البيع</span><input class="input" name="price" inputmode="decimal" required></label>
        <label class="field"><span>الكمية الموجودة</span><input class="input" name="qty" inputmode="decimal"></label></form>`,
      footer: html`<button class="btn primary" data-save>حفظ وإضافة للفاتورة</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    on(m.el, 'click', '[data-save]', async () => {
      const f = Object.fromEntries([...m.el.querySelectorAll('[name]')].map((i) => [i.name, i.value]));
      if (!f.name || !f.price) return toast('الاسم والسعر مطلوبان', 'err');
      try {
        const r = await api('/items', { method: 'POST', body: { ...f, unit: 'قطعة' } });
        const it = await api('/barcode/' + encodeURIComponent(code));
        all.push({ ...it, key: 'i' + r.id, type: 'item' });
        m.close(); add({ ...it, key: 'i' + r.id, type: 'item' });
      } catch (e) { errToast(e); }
    });
  }
  async function pay(method) {
    if (!cart.length) return toast('السلة فارغة', 'err');
    try {
      const total = cart.reduce((a, l) => a + l.price * l.qty, 0) - (discount || 0);
      const inv = await api('/pos/sale', { method: 'POST', body: { payment_method: method, discount: discount || undefined, lines: cart.map((l) => (l.type === 'service' ? { service_id: l.id, qty: l.qty, name: l.name } : { item_id: l.id, qty: l.qty, name: l.name })) } });
      if (inv.offline) {
        // no internet: the sale waits on this device; the tax invoice is issued when it syncs
        for (const l of cart) { const p = all.find((x) => x.key === l.key); if (p && p.type === 'item') p.qty -= l.qty; }
        printReceipt({ offline: true, number: 'مؤقت-' + inv.op_id.slice(0, 6).toUpperCase(), total, payment_method: method, issued_at: new Date().toISOString(), lines: cart.map((l) => ({ description: l.name, qty: l.qty, unit_price: l.price, line_total: l.price * l.qty })), discount: discount || 0, tax: 0 });
        cart = []; discount = 0;
        toast(`بدون إنترنت — حُفظ البيع على الجهاز (${money(total, 3)} د.أ) وستصدر الفاتورة عند رجوع الاتصال`);
        render();
        return;
      }
      last = inv;
      for (const l of cart) { const p = all.find((x) => x.key === l.key); if (p && p.type === 'item') p.qty -= l.qty; }
      cart = []; discount = 0;
      toast(`تم — فاتورة ${inv.number} بقيمة ${money(inv.total, 3)} د.أ`);
      render(); loadToday();
      printReceipt(inv);
    } catch (e) { errToast(e); }
  }
  async function loadToday() {
    try { const t = await api('/pos/today'); setSub(`مبيعات نقطة البيع اليوم: ${t.count === 1 ? 'فاتورة واحدة' : t.count === 2 ? 'فاتورتان' : t.count <= 10 ? t.count + ' فواتير' : t.count + ' فاتورة'} · ${money(t.total)} د.أ — ${state.meta.branch?.name || ''}`); } catch {}
  }

  on(el, 'click', '[data-add]', (e, b) => add(all.find((p) => p.key === b.dataset.add)));
  const step = (l) => (l.measured ? 0.25 : 1);
  on(el, 'click', '[data-inc]', (e, b) => { const l = cart[b.dataset.inc]; l.qty = Math.round((l.qty + step(l)) * 1000) / 1000; render(); });
  on(el, 'click', '[data-dec]', (e, b) => { const l = cart[b.dataset.dec]; l.qty = Math.round((l.qty - step(l)) * 1000) / 1000; if (l.qty <= 0.0001) cart.splice(b.dataset.dec, 1); render(); });
  on(el, 'click', '[data-edit]', async (e, b) => { const l = cart[b.dataset.edit]; const n = await askQty({ name: l.name, unit: l.unit, price: l.price, initial: l.qty }); if (n) { l.qty = n; render(); } });
  on(el, 'click', '[data-gocart]', () => el.querySelector('.pos-cart')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  on(el, 'click', '[data-clear]', () => { cart = []; discount = 0; render(); });
  on(el, 'click', '[data-f]', (e, b) => { filter = b.dataset.f; render(); });
  on(el, 'click', '[data-size]', (e, b) => { size = b.dataset.size; render(); });
  on(el, 'click', '[data-pay]', (e, b) => pay(b.dataset.pay));
  on(el, 'click', '[data-reprint]', () => last && printReceipt(last));
  on(el, 'click', '[data-cam]', async () => { const c = await cameraScan(); if (c) byCode(c); });
  on(el, 'change', '#disc', (e) => { discount = Math.max(0, Number(e.target.value) || 0); render(); });
  el.addEventListener('keydown', (e) => {
    if (e.target.id !== 'code') return;
    if (e.key === 'Enter') {
      e.preventDefault();
      const v = e.target.value.trim();
      e.target.value = '';
      const code = v.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)), exact = all.some((p) => p.barcode === code || p.code === code || p.sku?.toLowerCase() === code.toLowerCase()), hit = v ? all.filter((p) => matches(p, v)) : [];
      // a scanned code (any characters) goes to the product; typed words that match products stay a search
      if (exact || (!hit.length && code.length >= 4 && !/[؀-ۿ\s]/.test(code))) { search = ''; byCode(code); }
      else { if (hit.length === 1) { search = ''; add(hit[0]); } else { search = v; render(); } }
    }
  });
  el.addEventListener('input', (e) => { if (e.target.id === 'code' && e.target.value.length > 1 && !/^\d+$/.test(e.target.value)) { search = e.target.value; const pos = e.target.selectionStart; render(); const c = $('#code', el); c.setSelectionRange(pos, pos); } else if (e.target.id === 'code' && !e.target.value) { search = ''; render(); } });
  // global scanner capture (works even if the focus is elsewhere on the page)
  const stop = listenScanner((code) => byCode(code));
  const obs = new MutationObserver(() => { if (!document.body.contains(el)) { stop(); obs.disconnect(); } });
  obs.observe(document.body, { childList: true, subtree: true });
  render();
  loadToday();
}
