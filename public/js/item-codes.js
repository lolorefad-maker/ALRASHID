// Codes of the products: what to do with an unknown code, and stickers (barcode + QR) for every product.
import { api, html, icon, $, $$, on, money, qty, can, toast, errToast, modal, empty, dept } from './lib.js';
import { barsSvg } from './barcode.js';

const digits = (s) => String(s || '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).toLowerCase();
export const matches = (i, q) => digits(q).split(/\s+/).filter(Boolean).every((w) => digits([i.name, i.sku, i.barcode, i.code, i.attrs?.part_no, i.attrs?.brand].join(' ')).includes(w));

/** a scanned code nobody knows: tie it to a product already in the system, or make a new product with it */
export async function unknownCode(code, { create, linked }) {
  if (!can('inventory.manage')) return toast(`الكود ${code} غير معرّف — اطلب من المدير ربطه بصنف`, 'err');
  const items = await api('/items');
  const m = modal({ title: 'كود جديد على النظام', body: html`<div class="col" style="gap:12px"><div class="small">الكود <b class="ltr">${code}</b> غير مرتبط بأي صنف.</div>
      <button class="btn block" data-new>${icon('plus')} إنشاء صنف جديد بهذا الكود</button>
      <label class="field"><span>أو اربطه بصنف موجود — ابحث بالاسم أو المقاس أو رقم القطعة</span><input class="input" id="lq" data-scan autocomplete="off" placeholder="مثال: 205/55R16"></label><div class="col" id="ll" style="max-height:300px;overflow:auto;gap:6px"></div></div>`, footer: html`<button class="btn ghost" data-close>إلغاء</button>` });
  const draw = () => { const q = $('#lq', m.el).value.trim(), l = q ? items.filter((i) => matches(i, q)).slice(0, 30) : []; $('#ll', m.el).innerHTML = String(q ? (l.length ? html`${l.map((i) => html`<button type="button" class="btn block" data-link="${i.id}" style="justify-content:flex-start;height:auto;padding:10px 12px;text-align:start;white-space:normal"><span class="grow">${i.name}<br><span class="xs muted">${dept(i.dept).name} · متوفر ${qty(i.qty)}${i.barcode ? html` · له باركود <span class="ltr">${i.barcode}</span> وسيتبدل` : ''}</span></span></button>`)}` : empty('لا يوجد صنف مطابق')) : ''); };
  $('#lq', m.el).addEventListener('input', draw);
  on(m.el, 'click', '[data-new]', () => { m.close(); create(code); });
  on(m.el, 'click', '[data-link]', async (e, b) => { b.disabled = true; try { await api('/items/' + b.dataset.link, { method: 'PUT', body: { barcode: code } }); const it = await api('/barcode/' + encodeURIComponent(code)); m.close(); toast(`تم ربط الكود بالصنف: ${it.name}`); linked?.(it); } catch (err) { errToast(err); b.disabled = false; } });
}

function sticker(i, price) {
  let qr = ''; if (window.qrcode) { const q = window.qrcode(0, 'M'); q.addData(i.code); q.make(); qr = q.createSvgTag({ cellSize: 2, margin: 1, scalable: true }); }
  return `<div class="lb"><div class="lb-n">${String(html`${i.name}`)}</div><div class="lb-m"><div class="lb-q">${qr}</div><div class="lb-b">${barsSvg(i.code)}<span>${String(html`${i.code}`)}</span>${price && i.price > 0 ? `<b>${money(i.price, 2)} د.أ</b>` : ''}</div></div></div>`;
}
/** stickers for one product or for a whole list */
export function labelsModal(items) {
  const one = items.length === 1;
  const m = modal({ title: one ? 'ملصق الصنف' : 'ملصقات الأصناف (باركود + QR)', size: 'wide', body: html`<div class="col" style="gap:12px">
      <div class="row wrap" style="gap:10px"><label class="field"><span>نوع الورق</span><select class="input" id="lp"><option value="roll">طابعة ملصقات 50×30 مم</option><option value="a4">ورق A4 — 24 ملصقاً بالصفحة</option></select></label>
        <label class="field"><span>عدد الملصقات</span><select class="input" id="lc"><option value="1">ملصق واحد لكل صنف</option><option value="qty">بعدد القطع المتوفرة</option></select></label><label class="check" style="align-self:end;height:42px"><input type="checkbox" id="lpr" checked> إظهار سعر البيع إن وُجد</label></div>
      ${one ? html`<div id="lv" class="lb-view"></div>` : html`<label class="search" style="width:auto">${icon('search', 'sm')}<input id="ls" placeholder="ابحث بالاسم أو المقاس أو رقم القطعة" data-scan></label><label class="check"><input type="checkbox" id="la"> تحديد كل الظاهر</label><div id="ll" style="max-height:320px;overflow:auto"></div>`}
      <div class="small muted" id="ln"></div></div>`, footer: html`<button class="btn gold" data-print>${icon('receipt', 'sm')} طباعة</button><button class="btn ghost" data-close>إغلاق</button>` });
  const picked = new Set(one ? [items[0].id] : []);
  const shown = () => items.filter((i) => matches(i, $('#ls', m.el)?.value || ''));
  const list = () => items.filter((i) => picked.has(i.id)).flatMap((i) => Array($('#lc', m.el).value === 'qty' ? Math.max(1, Math.min(200, Math.ceil(i.qty))) : 1).fill(i));
  const count = () => { const n = list().length; $('#ln', m.el).textContent = n ? `سيُطبع ${n} ملصق` : 'اختر الأصناف'; $('[data-print]', m.el).disabled = !n; if (one) $('#lv', m.el).innerHTML = sticker(items[0], $('#lpr', m.el).checked); };
  const draw = () => { if (!one) $('#ll', m.el).innerHTML = String(html`${shown().map((i) => html`<label class="check" style="padding:7px 0"><input type="checkbox" data-l="${i.id}" ${picked.has(i.id) ? 'checked' : ''}><span class="grow small">${i.name}</span><span class="xs muted ltr">${i.code}</span></label>`)}`); count(); };
  m.el.addEventListener('input', (e) => { if (e.target.id === 'ls') draw(); });
  m.el.addEventListener('change', (e) => { const t = e.target; if (t.dataset.l) t.checked ? picked.add(Number(t.dataset.l)) : picked.delete(Number(t.dataset.l)); if (t.id === 'la') { shown().forEach((i) => (t.checked ? picked.add(i.id) : picked.delete(i.id))); return draw(); } count(); });
  on(m.el, 'click', '[data-print]', () => {
    const L = list(), a4 = $('#lp', m.el).value === 'a4', pr = $('#lpr', m.el).checked;
    if (L.length > 1500) return toast('أكثر من 1500 ملصق دفعة واحدة — اختر أصنافاً أقل', 'err');
    const root = document.getElementById('print-root'), st = document.createElement('style');
    st.textContent = a4 ? '@media print{@page{size:A4;margin:8mm 5mm}#print-root{width:200mm!important}}' : '@media print{@page{size:50mm 30mm;margin:0}#print-root{width:50mm!important}}';
    document.head.appendChild(st); root.innerHTML = `<div class="lbs ${a4 ? 'a4' : 'roll'}" dir="rtl">${L.map((i) => sticker(i, pr)).join('')}</div>`;
    const done = () => { st.remove(); root.innerHTML = ''; removeEventListener('afterprint', done); }; addEventListener('afterprint', done);
    window.print();
  });
  draw(); return m;
}
