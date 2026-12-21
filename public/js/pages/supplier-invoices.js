// Supplier invoices from an Excel file: check first, then one press → products, stock, real cost and books
import { api, html, icon, $, on, money, int, toast, errToast, modal, download } from '../lib.js';

const b64 = (file) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = no; r.readAsDataURL(file); });

export function importModal(done) {
  const m = modal({ title: 'استيراد فواتير مورد', size: 'wide', body: html`<div id="si"></div>`, footer: html`<button class="btn gold lg" data-ok disabled>${icon('check')} إدخال الفواتير</button><button class="btn ghost" data-close>إلغاء</button>` });
  let data = null, list = null;
  const draw = () => {
    const s = list?.summary;
    $('#si', m.el).innerHTML = String(html`
      <label class="btn block"><input type="file" id="sf" accept=".xlsx" hidden>${icon('upload')} ${list ? 'اختيار ملف آخر' : 'اختر ملف الفواتير (Excel)'}</label>
      ${!list ? html`<p class="small muted">يمكن أن يحتوي الملف عدة فواتير. نفحص المجاميع والضريبة قبل الإدخال، والفاتورة المدخلة سابقاً لا تتكرر. <button class="btn sm ghost" data-tpl>تنزيل القالب</button></p>` : html`
        <div class="row wrap mt" style="gap:8px"><span class="badge good">${int(s.new)} فاتورة جديدة</span>${s.duplicates ? html`<span class="badge">${int(s.duplicates)} مدخلة سابقاً</span>` : ''}${s.bad ? html`<span class="badge bad">${int(s.bad)} فيها أخطاء</span>` : ''}<span class="badge info">${int(s.new_items)} صنف جديد</span><span class="grow"></span><b class="num">${money(s.total, 3)} د.أ</b></div>
        <div class="col mt" style="max-height:340px;overflow:auto">${list.invoices.map((v) => html`<details class="card pad"><summary class="row wrap"><b class="ltr">${v.no}</b><span class="small muted">${v.supplier} · ${v.date} · ${v.lines.length} صنف</span>${v.duplicate ? html`<span class="badge">مدخلة سابقاً</span>` : v.errors.length ? html`<span class="badge bad">خطأ</span>` : html`<span class="badge good">المجاميع مطابقة</span>`}<span class="grow"></span><b class="num">${money(v.total, 3)}</b></summary>
          ${v.errors.map((e) => html`<div class="small c-bad">${e}</div>`)}${v.lines.map((l) => html`<div class="row small"><span class="grow">${l.name}</span><span class="num muted">${l.qty} × </span><b class="num">${money(l.sum, 3)}</b></div>`)}</details>`)}</div>
        <label class="field mt"><span>كيف دُفعت هذه الفواتير؟</span><select class="input" id="sp"><option value="">— اختر —</option><option value="cash">نقداً</option><option value="card">بطاقة</option><option value="cliq">كليك</option><option value="credit">على الحساب (لم تُدفع بعد)</option></select></label>
        <div class="small muted mt-s">تكلفة الصنف تشمل ضريبة الشراء. الأصناف الجديدة تدخل بدون سعر بيع، وتحدده أنت من تبويب «الأسعار».</div>`}`);
    ready();
  };
  const ready = () => { $('[data-ok]', m.el).disabled = !(list?.summary.new && !list.summary.bad && $('#sp', m.el)?.value); };
  on(m.el, 'change', '#sf', async (e, i) => { const f = i.files[0]; if (!f) return; try { data = await b64(f); list = await api('/purchases/import/preview', { method: 'POST', body: { file: data } }); } catch (err) { list = null; errToast(err); } draw(); });
  on(m.el, 'change', '#sp', ready);
  on(m.el, 'click', '[data-tpl]', () => download('/api/purchases/import/template.xlsx'));
  on(m.el, 'click', '[data-ok]', async (e, b) => {
    b.disabled = true;
    try { const r = await api('/purchases/import/commit', { method: 'POST', body: { file: data, paid: $('#sp', m.el).value } }); m.close(); toast(`تم إدخال ${r.new} فاتورة. ${r.no_price} صنف يحتاج سعر بيع`); done(); }
    catch (err) { errToast(err); ready(); }
  });
  draw();
}
