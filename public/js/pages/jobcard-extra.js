// Job card add-ons: promo code, digital vehicle inspection (traffic lights + photos + recommended work), customer tracking link
import { api, html, icon, $, $$, on, modal, toast, errToast, money, esc } from '../lib.js';

export function promoModal(inv, reload) {
  const m = modal({
    title: 'كود خصم',
    body: html`<form class="form" id="pc"><label class="field"><span>اكتب الكود</span><input class="input ltr" name="code" value="${inv.promo_code || ''}" placeholder="WINTER25" autocomplete="off" style="font-family:monospace;font-size:18px;letter-spacing:.1em"></label>
      <small class="muted">يُحسب الخصم من إعدادات الكود (نسبة أو مبلغ، حد أدنى، صلاحية، عدد استخدامات). امسح الحقل واحفظ لإزالة الكود.</small></form>`,
    footer: html`<button class="btn primary" data-go>تطبيق</button><button class="btn ghost" data-close>إلغاء</button>`,
  });
  const go = async () => {
    try {
      const r = await api(`/invoices/${inv.id}/promo`, { method: 'POST', body: { code: $('#pc', m.el).code.value } });
      m.close(); toast(r.removed ? 'أُزيل الكود' : `تم الخصم ${money(r.discount, 3)} د.أ`); reload();
    } catch (err) { errToast(err); }
  };
  on(m.el, 'click', '[data-go]', go);
  on(m.el, 'submit', '#pc', (e) => { e.preventDefault(); go(); });
  setTimeout(() => $('#pc', m.el)?.code.focus(), 50);
}

export async function trackModal(inv) {
  try {
    const { url } = await api(`/invoices/${inv.id}/track-link`);
    const m = modal({
      title: 'رابط تتبع السيارة',
      body: html`<p class="small">العميل يتابع حالة سيارته مباشرة (بالدور / شغالين / جاهزة)، يشوف تقرير الفحص ويوافق على الإصلاحات، ويقيّم الزيارة بعد الدفع.</p>
        <div class="row"><input class="input ltr grow" readonly value="${url}" id="tu"><button class="btn" data-copy>${icon('copy', 'sm')}</button></div>`,
      footer: html`${inv.customer_phone ? html`<button class="btn primary" data-send>${icon('send', 'sm')} أرسل للعميل</button>` : ''}<a class="btn" href="${url}" target="_blank" rel="noopener">فتح</a><button class="btn ghost" data-close>إغلاق</button>`,
    });
    on(m.el, 'click', '[data-copy]', () => { navigator.clipboard?.writeText(url).then(() => toast('نُسخ')).catch(() => $('#tu', m.el).select()); });
    on(m.el, 'click', '[data-send]', async () => { try { await api(`/invoices/${inv.id}/track-send`, { method: 'POST' }); m.close(); toast('أُضيفت لصندوق الرسائل'); } catch (err) { errToast(err); } });
  } catch (err) { errToast(err); }
}

const ST = [['ok', 'سليم', 'good'], ['watch', 'متابعة', 'gold'], ['urgent', 'عاجل', 'danger']];
/** shrink a phone photo to ~1024px JPEG so it fits the record */
function shrink(file) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1024 / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      let q = 0.72, out = c.toDataURL('image/jpeg', q);
      while (out.length > 440000 && q > 0.35) { q -= 0.1; out = c.toDataURL('image/jpeg', q); }
      URL.revokeObjectURL(img.src); res(out);
    };
    img.onerror = rej;
    img.src = URL.createObjectURL(file);
  });
}

export async function inspectionModal(inv, reload) {
  let data = await api(`/invoices/${inv.id}/inspection`).catch((e) => { errToast(e); return null; });
  if (!data) return;
  const services = await api('/services').catch(() => []);
  const m = modal({ title: 'الفحص الرقمي للسيارة', size: 'wide', body: html`<div id="ib"></div>`, footer: html`<div id="if" class="row grow"></div>`, onClose: reload });
  const body = $('#ib', m.el), foot = $('#if', m.el);
  function render() {
    const i = data.inspection;
    if (!i) {
      body.innerHTML = String(html`<div class="empty">${icon('gauge')}<div>فحص شامل من ${data.checklist.length} بند: إطارات، سوائل، بطارية، أضواء، طلاء وزجاج — مع صور، وتقرير يوصل للعميل ويقدر يوافق على الإصلاح من جواله.</div></div>`);
      foot.innerHTML = String(html`<button class="btn primary grow" data-start>${icon('play', 'sm')} ابدأ الفحص</button>`);
      return;
    }
    const s = i.summary;
    body.innerHTML = String(html`
      <div class="row wrap mb" style="gap:6px"><span class="badge good">${s.ok} سليم</span><span class="badge warn">${s.watch} متابعة</span><span class="badge bad">${s.urgent} عاجل</span><span class="badge">${s.unchecked} لم يُفحص</span>
        <span class="grow"></span>${s.recommended ? html`<span class="small">مقترح: <b>${money(s.recommended, 3)}</b> · موافق عليه: <b class="c-good">${money(s.approved, 3)}</b> د.أ</span>` : ''}
        ${i.status === 'sent' ? html`<span class="badge info">أُرسل للعميل</span>` : ''}</div>
      <div class="col" style="gap:10px">${i.items.map((x) => html`<div class="card pad" style="padding:12px">
        <div class="row wrap" style="gap:6px"><b class="grow">${x.area}</b>
          ${x.decision ? html`<span class="badge ${x.decision === 'approved' ? 'good' : ''}">${x.decision === 'approved' ? 'العميل وافق ✓ — أُضيف لأمر العمل' : 'العميل رفض'}</span>` : ST.map(([k, l, c]) => html`<button class="btn xs ${x.status === k ? c : 'ghost'}" data-st="${k}" data-id="${x.id}">${l}</button>`)}</div>
        ${x.status !== 'unchecked' && !x.decision ? html`<div class="row wrap mt-s" style="gap:6px">
          <input class="input grow" style="min-width:160px" data-note="${x.id}" value="${x.note || ''}" placeholder="ملاحظة للعميل (مثلاً: عمق النقشة 2 ملم)">
          <label class="btn xs">${icon('camera', 'sm')} ${x.photo ? 'تغيير الصورة' : 'صورة'}<input type="file" accept="image/*" capture="environment" hidden data-photo="${x.id}"></label>
          ${x.status !== 'ok' ? html`<select class="input" style="width:200px" data-svc="${x.id}"><option value="">الإصلاح المقترح (اختياري)</option>${services.filter((sv) => !x.dept || sv.dept === x.dept).map((sv) => html`<option value="${sv.id}" ${sv.id === x.service_id ? 'selected' : ''}>${sv.name}${sv.size_class ? ' · ' + sv.size_class : ''} — ${money(sv.price)}</option>`)}</select>
          <input class="input" style="width:100px" data-price="${x.id}" inputmode="decimal" value="${x.price ?? ''}" placeholder="السعر">` : ''}</div>` : ''}
        ${x.note && x.decision ? html`<div class="small muted mt-s">${x.note}</div>` : ''}
        ${x.photo ? html`<img src="${x.photo}" alt="" style="max-height:140px;border-radius:10px;margin-top:8px">` : ''}
      </div>`)}</div>
      <div class="row mt"><input class="input grow" id="newarea" placeholder="بند إضافي (مثلاً: صوت من التعليق الأمامي)"><button class="btn" data-addarea>${icon('plus', 'sm')} إضافة</button></div>
      <label class="field mt"><span>ملاحظة عامة للعميل</span><textarea class="input" id="inotes" rows="2">${i.notes || ''}</textarea></label>`);
    foot.innerHTML = String(html`<button class="btn primary grow" data-send>${icon('send', 'sm')} ${i.status === 'sent' ? 'إعادة إرسال التقرير' : 'أرسل التقرير للعميل'}</button><button class="btn ghost" data-close>إغلاق</button>`);
  }
  const put = async (id, body) => { try { data.inspection = (await api('/inspection-items/' + id, { method: 'PUT', body })).inspection; render(); } catch (err) { errToast(err); } };
  on(m.el, 'click', '[data-start]', async () => { try { data.inspection = (await api(`/invoices/${inv.id}/inspection`, { method: 'POST', body: {} })).inspection; render(); } catch (err) { errToast(err); } });
  on(m.el, 'click', '[data-st]', (e, b) => put(b.dataset.id, { status: b.dataset.st }));
  on(m.el, 'change', '[data-note]', (e) => put(e.target.dataset.note, { note: e.target.value }));
  on(m.el, 'change', '[data-svc]', (e) => put(e.target.dataset.svc, { service_id: e.target.value ? Number(e.target.value) : null }));
  on(m.el, 'change', '[data-price]', (e) => put(e.target.dataset.price, { price: e.target.value }));
  on(m.el, 'change', '[data-photo]', async (e) => { const f = e.target.files?.[0]; if (!f) return; try { await put(e.target.dataset.photo, { photo: await shrink(f) }); toast('أُضيفت الصورة'); } catch (err) { errToast(err); } });
  on(m.el, 'click', '[data-addarea]', async () => { const a = $('#newarea', m.el).value.trim(); if (!a) return; try { data.inspection = (await api(`/invoices/${inv.id}/inspection/items`, { method: 'POST', body: { area: a } })).inspection; render(); } catch (err) { errToast(err); } });
  on(m.el, 'click', '[data-send]', async () => {
    try {
      const r = await api(`/invoices/${inv.id}/inspection/send`, { method: 'POST', body: { notes: $('#inotes', m.el)?.value } });
      data.inspection = r.inspection; render();
      toast(r.message?.id ? 'أُرسل التقرير لصندوق الرسائل' : `التقرير جاهز${r.message?.skipped ? ' — ' + r.message.skipped : ''}`);
    } catch (err) { errToast(err); }
  });
  render();
}
