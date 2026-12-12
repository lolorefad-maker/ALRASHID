// Excel import of products (cost / sale price / stock) + bulk price grid with smart repricing
import { api, html, icon, $, $$, on, money, qty, pct, deptChip, state, can, toast, errToast, confirmBox, empty, download } from '../lib.js';

const fileToB64 = (file) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(file); });

export function importTab(el, head, setSub) {
  setSub('أدخل كل المنتجات بأسعار التكلفة والبيع والكميات دفعة واحدة من ملف Excel');
  el.innerHTML = String(html`${head}<div id="pz"></div>`);
  const box = $('#pz', el);
  let file = null, preview = null;
  const render = () => {
    box.innerHTML = String(html`
      <div class="grid g3">
        <div class="card pad span2">
          <label class="drop" id="drop"><input type="file" id="f" accept=".xlsx,.csv" hidden>
            ${icon('upload', 'lg')}<div class="b mt-s">${file ? file.name : 'اسحب ملف Excel هنا أو اضغط للاختيار'}</div>
            <div class="small muted">ملفات ‎.xlsx أو ‎.csv — حتى 10 ميغابايت · العناوين بالعربي أو الإنجليزي</div></label>
          ${preview ? html`
            <div class="grid g4 mt">
              <div class="card pad"><div class="xs muted">صفوف الملف</div><b style="font-size:22px">${preview.summary.total}</b></div>
              <div class="card pad"><div class="xs muted">أصناف جديدة</div><b class="c-good" style="font-size:22px">${preview.summary.create}</b></div>
              <div class="card pad"><div class="xs muted">تحديث أصناف موجودة</div><b class="c-gold" style="font-size:22px">${preview.summary.update}</b></div>
              <div class="card pad"><div class="xs muted">صفوف فيها أخطاء</div><b class="${preview.summary.errors ? 'c-bad' : ''}" style="font-size:22px">${preview.summary.errors}</b></div>
            </div>
            <div class="row wrap mt">
              <label class="check"><input type="checkbox" id="up" checked> تحديث أسعار الأصناف الموجودة</label>
              <span class="muted small">الكميات للأصناف الموجودة:</span>
              <div class="seg" id="qm"><button data-v="ignore" class="on">تجاهل</button><button data-v="add">إضافة للمخزون</button><button data-v="set">استبدال (جرد)</button></div>
              <span class="grow"></span>
              <button class="btn gold" data-commit ${preview.summary.create + preview.summary.update ? '' : 'disabled'}>${icon('check')} تنفيذ الاستيراد (${preview.summary.create + preview.summary.update})</button>
            </div>
            <div class="card mt" style="max-height:520px;overflow:auto"><table class="tbl"><thead><tr><th>سطر</th><th>الإجراء</th><th>الصنف</th><th>القسم</th><th class="n">التكلفة</th><th class="n">سعر البيع</th><th class="n">الهامش</th><th class="n">الكمية</th><th>ملاحظات</th></tr></thead><tbody>
              ${preview.rows.map((r) => html`<tr style="${r.errors.length ? 'background:var(--bad-soft)' : ''}">
                <td class="num muted">${r.line}</td>
                <td>${r.errors.length ? html`<span class="badge bad">خطأ</span>` : r.action === 'create' ? html`<span class="badge good">جديد</span>` : html`<span class="badge gold">تحديث</span>`}</td>
                <td><b>${r.name || r.before?.name || ''}</b><div class="xs muted">${r.sku || ''}</div></td>
                <td>${r.dept ? deptChip(r.dept) : '—'}</td>
                <td class="n">${r.cost != null ? money(r.cost, 3) : '—'}${r.before && r.cost != null && r.before.cost !== r.cost ? html`<div class="xs faint">${money(r.before.cost, 3)}</div>` : ''}</td>
                <td class="n"><b>${r.price != null ? money(r.price, 3) : '—'}</b>${r.before && r.price != null && r.before.price !== r.price ? html`<div class="xs ${r.price > r.before.price ? 'c-good' : 'c-bad'}">كان ${money(r.before.price, 3)}</div>` : ''}</td>
                <td class="n">${r.margin != null ? html`<span class="badge ${r.margin < 10 ? 'bad' : r.margin > 40 ? 'good' : ''}">${pct(r.margin)}</span>` : ''}</td>
                <td class="n">${r.qty != null ? qty(r.qty) : ''}</td>
                <td class="xs">${r.errors.map((e) => html`<div class="c-bad">${e}</div>`)}${r.warnings.map((w) => html`<div class="c-warn">${w}</div>`)}</td></tr>`)}
            </tbody></table></div>` : ''}
        </div>
        <div class="col">
          <div class="card pad"><h3 style="margin:0 0 8px;font-size:15px">${icon('file', 'sm')} القالب الجاهز</h3>
            <div class="small muted">ملف Excel فيه الأعمدة الصحيحة وأمثلة وتعليمات. عبّئه وارفعه.</div>
            <button class="btn primary block mt" data-tpl>${icon('download', 'sm')} تنزيل القالب (Excel)</button>
            <button class="btn block mt-s" data-cur>${icon('download', 'sm')} تنزيل الأصناف الحالية للتعديل عليها</button></div>
          <div class="card pad small"><b>كيف يعمل؟</b>
            <ol class="muted" style="padding-inline-start:18px;margin:8px 0 0;line-height:1.9">
              <li>النظام يتعرف على الأعمدة تلقائياً (عربي/إنجليزي).</li>
              <li>يطابق الأصناف برمز SKU أو الاسم: الموجود يُحدّث والجديد يُنشأ.</li>
              <li>تشاهد معاينة كاملة مع الهامش والتحذيرات قبل أي تغيير.</li>
              <li>الكميات تدخل كرصيد افتتاحي وتظهر في المحاسبة كقيد مخزون.</li>
              <li>كل استيراد يُسجل في سجل التدقيق باسمك.</li>
            </ol></div>
        </div>
      </div>`);
  };
  async function analyse() {
    try {
      preview = await api('/products/import/preview', { method: 'POST', body: { file: await fileToB64(file), filename: file.name } });
      render();
    } catch (e) { preview = null; render(); errToast(e); }
  }
  on(box, 'click', '#drop', (e) => { if (e.target.id !== 'f') $('#f', box).click(); });
  on(box, 'change', '#f', (e) => { file = e.target.files[0]; if (file) analyse(); });
  box.addEventListener('dragover', (e) => { e.preventDefault(); $('#drop', box)?.classList.add('over'); });
  box.addEventListener('dragleave', () => $('#drop', box)?.classList.remove('over'));
  box.addEventListener('drop', (e) => { e.preventDefault(); file = e.dataTransfer.files[0]; if (file) analyse(); });
  on(box, 'click', '#qm button', (e, b) => $$('#qm button', box).forEach((x) => x.classList.toggle('on', x === b)));
  on(box, 'click', '[data-tpl]', () => download('/api/products/template.xlsx'));
  on(box, 'click', '[data-cur]', () => download('/api/products/export.xlsx'));
  on(box, 'click', '[data-commit]', async (e, b) => {
    const qm = $('#qm button.on', box).dataset.v;
    if (!(await confirmBox(`سيتم إنشاء ${preview.summary.create} صنف وتحديث ${preview.summary.update} صنف${qm !== 'ignore' ? ` و${qm === 'add' ? 'إضافة' : 'استبدال'} الكميات` : ''}. متابعة؟`, { ok: 'تنفيذ' }))) return;
    b.disabled = true;
    try {
      const r = await api('/products/import/commit', { method: 'POST', body: { file: await fileToB64(file), qty_mode: qm, update_prices: $('#up', box).checked } });
      toast(`تم: ${r.created} جديد، ${r.updated} محدّث${r.skipped ? `، ${r.skipped} متجاهل` : ''}`);
      file = null; preview = null; render();
    } catch (err) { errToast(err); b.disabled = false; }
  });
  render();
}

export async function pricesTab(el, head, setSub, deptF) {
  const items = await api('/items' + (deptF ? '?dept=' + deptF : ''));
  const showCost = can('costs.view');
  const dirty = new Map();
  setSub(`${items.length} صنف — عدّل مباشرة في الجدول ثم احفظ`);
  const margin = (c, p) => (c > 0 && p > 0 ? ((p / 1.16 - c) / (p / 1.16)) * 100 : null);
  el.innerHTML = String(html`${head}<div id="pz">
    <div class="card pad mb row wrap">
      <b class="small">إعادة تسعير ذكية:</b>
      <select class="input" id="rm" style="width:220px"><option value="pct">رفع/خفض السعر بنسبة %</option>${showCost ? html`<option value="margin">السعر = التكلفة + هامش % (+ الضريبة)</option>` : ''}</select>
      <input class="input" id="rv" style="width:90px" inputmode="decimal" placeholder="10">
      <select class="input" id="rr" style="width:150px"><option value="0">بدون تقريب</option><option value="0.05">تقريب لأقرب 5 قروش</option><option value="0.25">لأقرب ربع دينار</option><option value="0.5">لأقرب نصف دينار</option><option value="1">لأقرب دينار</option></select>
      <span class="muted small">على: ${deptF ? 'القسم المحدد' : 'كل الأصناف'} (أو المحدد بالمربعات)</span>
      <button class="btn" data-rp>${icon('eye', 'sm')} معاينة</button>
      <span class="grow"></span>
      <button class="btn gold" data-save disabled>${icon('check')} حفظ التعديلات <span id="dc"></span></button>
    </div>
    <div class="card"><div class="tbl-wrap"><table class="tbl grid-edit"><thead><tr><th><input type="checkbox" id="all"></th><th>الصنف</th><th>القسم</th><th class="n">المخزون</th>${showCost ? html`<th class="n">التكلفة</th>` : ''}<th class="n">سعر البيع</th>${showCost ? html`<th class="n">الهامش</th>` : ''}<th class="n">حد الطلب</th></tr></thead><tbody>
      ${items.length ? items.map((i) => html`<tr data-id="${i.id}"><td><input type="checkbox" class="sel" value="${i.id}" style="width:auto"></td>
        <td><b>${i.name}</b><div class="xs muted">${i.sku || ''}</div></td><td>${deptChip(i.dept)}</td>
        <td class="n">${qty(i.qty)} <span class="xs muted">${i.unit}</span></td>
        ${showCost ? html`<td class="n"><input data-f="cost" value="${i.cost}" inputmode="decimal"></td>` : ''}
        <td class="n"><input data-f="price" value="${i.price}" inputmode="decimal"></td>
        ${showCost ? html`<td class="n"><span class="badge mg">${pct(margin(i.cost, i.price))}</span></td>` : ''}
        <td class="n"><input data-f="reorder_level" value="${i.reorder_level}" inputmode="decimal"></td></tr>`) : html`<tr><td colspan="8">${empty('لا توجد أصناف')}</td></tr>`}
    </tbody></table></div></div></div>`);
  const box = $('#pz', el);
  const refreshBtn = () => { $('[data-save]', box).disabled = !dirty.size; $('#dc', box).textContent = dirty.size ? `(${dirty.size})` : ''; };
  on(box, 'input', 'input[data-f]', (e, inp) => {
    const tr = inp.closest('tr');
    const id = Number(tr.dataset.id);
    const ch = dirty.get(id) || { id };
    ch[inp.dataset.f] = inp.value;
    dirty.set(id, ch);
    tr.classList.add('dirty');
    const c = Number($('input[data-f=cost]', tr)?.value), p = Number($('input[data-f=price]', tr).value);
    const mg = $('.mg', tr); if (mg) mg.textContent = pct(margin(c, p));
    refreshBtn();
  });
  on(box, 'change', '#all', (e) => $$('.sel', box).forEach((c) => (c.checked = e.target.checked)));
  on(box, 'click', '[data-save]', async (e, b) => {
    b.disabled = true;
    try { const r = await api('/products/bulk', { method: 'PUT', body: { changes: [...dirty.values()] } }); toast(`تم حفظ ${r.updated} صنف`); dirty.clear(); $$('tr.dirty', box).forEach((t) => t.classList.remove('dirty')); refreshBtn(); }
    catch (err) { errToast(err); b.disabled = false; }
  });
  on(box, 'click', '[data-rp]', async () => {
    const body = { mode: $('#rm', box).value, value: Number($('#rv', box).value), round_to: Number($('#rr', box).value), dept: deptF || undefined, ids: $$('.sel:checked', box).map((c) => Number(c.value)) };
    if (!body.value && body.value !== 0) return toast('اكتب النسبة', 'err');
    try {
      const pv = await api('/products/reprice', { method: 'POST', body: { ...body, preview: true } });
      if (!pv.changes.length) return toast('لا توجد تغييرات');
      const ok = await confirmBox(html`<div class="small mb">سيتغير سعر ${pv.changes.length} صنف:</div><div style="max-height:300px;overflow:auto">${pv.changes.slice(0, 60).map((c) => html`<div class="row small"><span class="grow">${c.name}</span><span class="muted num">${money(c.old, 3)}</span> ← <b class="num">${money(c.price, 3)}</b></div>`)}${pv.changes.length > 60 ? html`<div class="xs muted">و${pv.changes.length - 60} غيرها…</div>` : ''}</div>`, { ok: 'تطبيق الأسعار الجديدة', title: 'معاينة إعادة التسعير' });
      if (!ok) return;
      const r = await api('/products/reprice', { method: 'POST', body });
      toast(`تم تحديث ${r.updated} سعر`);
      pricesTab(el, head, setSub, deptF);
    } catch (err) { errToast(err); }
  });
}
