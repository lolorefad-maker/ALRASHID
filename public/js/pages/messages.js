// Customer messages outbox: what was sent automatically, what waits for a tap (link mode), failures
import { api, html, icon, $, on, can, table, ftime, qs, setQs, today, modal, toast, errToast, esc } from '../lib.js';

const ST = { sent: ['good', 'أُرسلت'], manual: ['warn', 'بانتظار الإرسال'], queued: ['info', 'قيد الإرسال'], failed: ['bad', 'فشلت'] };

export default async function (el, _, { setSub }) {
  let date = qs().date || today();
  let status = qs().status || '';
  async function load() {
    setQs({ date, status });
    const r = await api(`/messages?date=${date}${status ? '&status=' + status : ''}`);
    setSub(`${r.rows.length} رسالة${r.pending ? ` · ${r.pending} بانتظار الإرسال` : ''} · طريقة الإرسال: ${r.provider === 'link' ? 'واتساب بضغطة (بدون حساب)' : r.provider === 'whatsapp_cloud' ? 'WhatsApp Business API' : 'SMS'}`);
    el.innerHTML = String(html`
      ${r.provider === 'link' ? html`<div class="alert alert-info mb small"><span class="ic-box">${icon('chat', 'sm')}</span><div class="grow">الرسائل تُجهَّز تلقائياً (سيارة جاهزة، رابط الفاتورة، تذكير الزيت، المواعيد…) وتُرسل من واتساب الكاشير بضغطة "إرسال". للإرسال التلقائي الكامل اربط حساب WhatsApp Business أو SMS من الإعدادات ← الرسائل.</div></div>` : ''}
      <div class="row mb wrap"><input type="date" class="input" style="width:170px" id="d" value="${date}">
        <select class="input" id="st" style="width:180px"><option value="">كل الحالات</option>${Object.entries(ST).map(([k, v]) => html`<option value="${k}" ${status === k ? 'selected' : ''}>${v[1]}</option>`)}</select>
        <span class="grow"></span><button class="btn primary" data-new>${icon('chat', 'sm')} رسالة لعميل</button></div>
      <div class="card">${table([
        { label: 'الوقت', render: (m) => ftime(m.created_at) },
        { label: 'إلى', render: (m) => html`<b>${m.customer_name || ''}</b><div class="xs muted ltr">+${m.phone}</div>` },
        { label: 'النوع', render: (m) => html`<span class="badge">${r.kinds[m.kind] || m.kind}</span>` },
        { label: 'النص', render: (m) => html`<div class="small" style="max-width:420px;white-space:pre-wrap">${m.body}</div>` },
        { label: 'الحالة', render: (m) => html`<span class="badge ${ST[m.status]?.[0]}" title="${m.error || ''}">${ST[m.status]?.[1] || m.status}</span>${m.error ? html`<div class="xs c-bad">${m.error}</div>` : ''}` },
        { label: '', render: (m) => (m.link ? html`<a class="btn xs good" href="${m.link}" target="_blank" rel="noopener" data-sent="${m.id}">${icon('chat', 'sm')} إرسال</a>` : m.status === 'failed' ? html`<button class="btn xs" data-retry="${m.id}">إعادة المحاولة</button>` : '') },
      ], r.rows, { emptyText: 'لا توجد رسائل في هذا اليوم' })}</div>`);
  }
  on(el, 'change', '#d', (e) => { date = e.target.value; load(); });
  on(el, 'change', '#st', (e) => { status = e.target.value; load(); });
  // the link opens WhatsApp with the text ready; we mark it as sent
  on(el, 'click', '[data-sent]', async (e, a) => { try { await api(`/messages/${a.dataset.sent}/sent`, { method: 'POST' }); setTimeout(load, 400); } catch (err) { errToast(err); } });
  on(el, 'click', '[data-retry]', async (e, b) => { try { const m = await api(`/messages/${b.dataset.retry}/retry`, { method: 'POST' }); toast(m.status === 'sent' ? 'أُرسلت' : 'فشلت مرة أخرى: ' + (m.error || ''), m.status === 'sent' ? 'ok' : 'err'); load(); } catch (err) { errToast(err); } });
  on(el, 'click', '[data-new]', () => {
    const m = modal({
      title: 'رسالة لعميل',
      body: html`<form class="form" id="mf"><label class="field"><span>رقم الموبايل</span><input class="input ltr" name="phone" placeholder="07XXXXXXXX"></label>
        <label class="field"><span>النص</span><textarea class="input" name="body" rows="4"></textarea></label></form>`,
      footer: html`<button class="btn primary" data-go>إرسال</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    on(m.el, 'click', '[data-go]', async () => {
      const f = $('#mf', m.el);
      try { await api('/messages', { method: 'POST', body: { phone: f.phone.value, body: f.body.value } }); m.close(); toast('تمت إضافة الرسالة'); load(); } catch (err) { errToast(err); }
    });
  });
  await load();
}
