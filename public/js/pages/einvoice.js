import { api, html, icon, $, on, money, state, can, table, fdt, PAY, toast, errToast, today, addDays, rangePicker, bindRange, qs, setQs, modal, esc } from '../lib.js';

const ES = { submitted: ['good', 'مقبولة في جوفوترة'], rejected: ['bad', 'مرفوضة'], error: ['bad', 'خطأ اتصال'], credited: ['info', 'إشعار دائن'], credit_rejected: ['bad', 'إشعار دائن مرفوض'], demo: ['', 'بيانات عرض — لا تُرسل'] };

export default async function (el, _, { setSub }) {
  let from = qs().from || addDays(today(), -6), to = qs().to || today();
  async function load() {
    setQs({ from, to });
    const cfg = state.meta.branch.einvoice;
    const [rows, pf] = await Promise.all([api(`/einvoice/list?from=${from}&to=${to}`), api('/einvoice/preflight')]);
    const pending = rows.filter((r) => r.status === 'issued' && !['submitted', 'demo'].includes(r.einv_status));
    setSub(`${rows.length} فاتورة · ${pending.length} لم تُرسل`);
    el.innerHTML = String(html`
      <div class="grid g3 mb">
        <div class="card pad span2">
          <div class="row"><span class="ic-box">${icon('file', 'sm')}</span><h3 style="margin:0;font-size:15px" class="grow">الربط مع نظام الفوترة الوطني الأردني (جوفوترة JoFotara)</h3>
            <span class="badge ${cfg.enabled ? 'good' : 'warn'}">${cfg.enabled ? (cfg.mode === 'auto' ? 'مفعّل — إرسال تلقائي' : 'مفعّل — إرسال يدوي') : 'غير مفعّل'}</span></div>
          <div class="small muted mt-s">النظام يولّد لكل فاتورة ملف XML بصيغة UBL 2.1 المعتمدة من دائرة ضريبة الدخل والمبيعات (نوع الفاتورة، الرقم الضريبي، تسلسل مصدر الدخل، عداد ICV، الضريبة 16% لكل بند)، ويرسله عبر واجهة جوفوترة ويحفظ رمز QR المعتمد لطباعته على الفاتورة. الفواتير الملغاة تُرسل كإشعار دائن (381) مرتبط بالفاتورة الأصلية.</div>
          <div class="row wrap mt small">
            <span class="badge ${state.meta.branch.tax_number ? 'good' : 'bad'}">الرقم الضريبي: ${state.meta.branch.tax_number || 'غير مدخل'}</span>
            <span class="badge ${cfg.income_source_sequence ? 'good' : 'bad'}">تسلسل مصدر الدخل: ${cfg.income_source_sequence || 'غير مدخل'}</span>
            <span class="badge ${cfg.client_id_set ? 'good' : 'bad'}">Client ID / Secret: ${cfg.client_id_set ? 'مضبوط' : 'غير مضبوط'}</span>
            ${can('settings.manage') ? html`<a class="btn xs" href="#/settings?tab=einvoice">${icon('settings', 'sm')} الإعدادات</a>` : ''}
          </div>
        </div>
        <div class="card pad"><div class="xs muted">بانتظار الإرسال</div><div class="b" style="font-size:28px">${pending.length}</div>
          ${pending.length && cfg.enabled ? html`<button class="btn primary block mt-s" data-bulk>${icon('upload', 'sm')} إرسال الكل</button>` : ''}</div>
      </div>
      ${pf.demo || pf.demoMode ? html`<div class="alert alert-warn mb"><span class="ic-box">${icon('alert', 'sm')}</span><div class="small"><b>نسخة عرض:</b> ${pf.demo} فاتورة وهمية معزولة عن جوفوترة ولا يمكن إرسالها. قبل التشغيل الفعلي ابدأ بقاعدة بيانات نظيفة (بدون بيانات العرض) وجرّب الإصدار والإلغاء مع المحاسب في بيئة اختبار جوفوترة.</div></div>` : ''}
      <div class="card pad mb"><div class="row mb"><h3 style="margin:0;font-size:15px" class="grow">${icon('shield', 'sm')} جاهزية التشغيل الفعلي</h3><span class="badge ${pf.ready ? 'good' : 'warn'}">${pf.ready ? 'جاهز' : 'غير جاهز'}</span></div>
        <div class="col small" style="gap:6px">${pf.checks.map((c) => html`<div class="row"><span class="${c.ok ? 'c-good' : 'c-bad'}">${icon(c.ok ? 'check' : 'x', 'sm')}</span><span class="grow">${c.label}</span>${c.fix ? html`<span class="xs muted">${c.fix}</span>` : ''}</div>`)}</div>
        <div class="xs muted mt">خطوات التشغيل: (1) أكمل كل البنود أعلاه. (2) فعّل الإرسال "يدوي" وأرسل فاتورة واحدة صغيرة وتأكد أنها ظهرت في بوابة جوفوترة. (3) بعدها حوّل الوضع إلى "تلقائي". النظام لا يرسل أي فاتورة قبل التفعيل.</div></div>
      <div class="card pad mb">${rangePicker(from, to)}</div>
      <div class="card">${table([
        { label: 'الفاتورة', render: (r) => html`<a href="#/job/${r.id}" class="num b">${r.number}</a>` }, { label: 'التاريخ', render: (r) => html`<span class="small muted">${fdt(r.issued_at)}</span>` },
        { label: 'العميل', render: (r) => r.customer_name || html`<span class="faint">نقدي</span>` }, { label: 'الدفع', render: (r) => PAY[r.payment_method] },
        { label: 'الضريبة', n: true, render: (r) => money(r.tax, 3) }, { label: 'الإجمالي', n: true, render: (r) => html`<b>${money(r.total, 3)}</b>` },
        { label: 'الحالة', render: (r) => (r.status === 'void' ? html`<span class="badge bad">ملغاة</span> ` : '') + (r.einv_status ? html`<span class="badge ${ES[r.einv_status]?.[0]}">${ES[r.einv_status]?.[1] || r.einv_status}</span>` : html`<span class="badge">لم تُرسل</span>`) },
        { label: '', render: (r) => html`<div class="row" style="gap:4px"><a class="btn xs" target="_blank" href="/api/einvoice/${r.id}/xml?branch=${state.meta.branch.id}">XML</a>
          ${r.status === 'issued' && !['submitted', 'demo'].includes(r.einv_status) && cfg.enabled ? html`<button class="btn xs primary" data-send="${r.id}">إرسال</button>` : ''}
          ${r.status === 'void' && r.einv_status === 'submitted' && cfg.enabled ? html`<button class="btn xs" data-credit="${r.id}">إشعار دائن</button>` : ''}
          ${r.einv_status && r.einv_status !== 'demo' ? html`<button class="btn xs ghost" data-resp="${r.id}">الرد</button>` : ''}</div>` },
      ], rows)}</div>`);
    el._pending = pending;
  }
  bindRange(el, (f, t) => { from = f; to = t; load(); });
  on(el, 'click', '[data-send]', async (e, b) => {
    b.disabled = true;
    try { const r = await api(`/einvoice/${b.dataset.send}/submit`, { method: 'POST' }); toast(r.ok ? 'قُبلت الفاتورة في جوفوترة' : 'رفضت جوفوترة الفاتورة — راجع الرد', r.ok ? 'ok' : 'err'); load(); } catch (err) { errToast(err); b.disabled = false; }
  });
  on(el, 'click', '[data-credit]', async (e, b) => { try { const r = await api(`/einvoice/${b.dataset.credit}/credit-note`, { method: 'POST' }); toast(r.ok ? 'تم إرسال إشعار الدائن' : 'رُفض إشعار الدائن', r.ok ? 'ok' : 'err'); load(); } catch (err) { errToast(err); } });
  on(el, 'click', '[data-bulk]', async (e, b) => {
    b.disabled = true;
    let ok = 0, bad = 0;
    for (const r of el._pending) { try { const x = await api(`/einvoice/${r.id}/submit`, { method: 'POST' }); x.ok ? ok++ : bad++; } catch { bad++; } }
    toast(`تم: ${ok} مقبولة، ${bad} فشلت`, bad ? 'err' : 'ok'); load();
  });
  on(el, 'click', '[data-resp]', async (e, b) => {
    const r = await api(`/einvoice/${b.dataset.resp}/response`);
    modal({ title: 'رد جوفوترة', size: 'wide', body: html`<pre style="direction:ltr;text-align:left;white-space:pre-wrap;font-size:12px;background:var(--bg-2);padding:12px;border-radius:10px">${JSON.stringify(r.einv_response, null, 2)}</pre>` });
  });
  await load();
}
