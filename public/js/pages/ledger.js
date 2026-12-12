// General ledger (trial balance, journal, account statements) + connectors to external accounting systems
import { api, html, icon, $, $$, on, money, fdate, deptChip, can, toast, errToast, modal, formData, table, download, empty } from '../lib.js';

const TYPE = { asset: 'أصول', liability: 'خصوم', equity: 'حقوق ملكية', income: 'إيرادات', expense: 'مصاريف' };
const SRC = { invoice: 'فاتورة مبيعات', invoice_void: 'إلغاء فاتورة', payment: 'تحصيل ذمة', expense: 'مصروف', purchase: 'مشتريات', stock: 'مخزون', expense_reversal: 'عكس مصروف' };
const SYNC = { pending: ['', 'بانتظار الترحيل'], synced: ['good', 'مُرحّل'], error: ['bad', 'خطأ'] };

export async function ledgerTab(el, head, setSub, from, to) {
  const [tb, jr] = await Promise.all([api(`/accounting/trial?from=${from}&to=${to}`), api(`/accounting/journal?from=${to}&to=${to}`)]);
  setSub(`ميزان المراجعة ${fdate(from)} — ${fdate(to)} · ${tb.balanced ? 'متوازن ✓' : 'غير متوازن!'}`);
  const rows = tb.rows.filter((r) => r.opening || r.debit || r.credit);
  el.innerHTML = String(html`${head}<div id="lz">
    <div class="grid g4 mb">
      <div class="card kpi"><div class="lbl">إجمالي المدين</div><div class="val">${money(tb.totals.debit)}</div></div>
      <div class="card kpi"><div class="lbl">إجمالي الدائن</div><div class="val">${money(tb.totals.credit)}</div></div>
      <div class="card kpi"><div class="lbl">التوازن</div><div class="val ${tb.balanced ? 'c-good' : 'c-bad'}">${tb.balanced ? 'متوازن ✓' : 'فرق!'}</div><div class="delta muted">قيد مزدوج تلقائي لكل عملية</div></div>
      <div class="card kpi"><div class="lbl">بانتظار الترحيل للنظام الخارجي</div><div class="val ${tb.errors ? 'c-bad' : ''}">${tb.pending}</div><div class="delta muted">${tb.errors ? `${tb.errors} بخطأ` : ''}</div></div>
    </div>
    <div class="grid g3">
      <div class="card span2"><div class="card-h"><h3>ميزان المراجعة</h3><span class="grow"></span><span class="xs muted">اضغط على حساب لكشف الحساب</span></div>
        ${table([
          { label: 'الحساب', render: (r) => html`<b class="num">${r.code}</b> ${r.name}` }, { label: 'النوع', render: (r) => html`<span class="badge">${TYPE[r.type]}</span>` },
          { label: 'رصيد افتتاحي', n: true, render: (r) => money(r.opening) }, { label: 'مدين', n: true, render: (r) => money(r.debit) }, { label: 'دائن', n: true, render: (r) => money(r.credit) },
          { label: 'الرصيد', n: true, render: (r) => html`<b class="${r.closing < 0 ? 'c-bad' : ''}">${money(r.closing)}</b>` },
        ], rows, { onRow: true, foot: html`<td colspan="3" class="b">الإجمالي</td><td class="n b">${money(tb.totals.debit)}</td><td class="n b">${money(tb.totals.credit)}</td><td></td>` })}</div>
      <div class="card"><div class="card-h"><h3>قيود ${fdate(to)}</h3><span class="badge">${jr.length}</span></div>
        <div class="card-b col" style="gap:8px;max-height:640px;overflow:auto">${jr.length ? jr.slice(0, 80).map((e) => html`<div class="alert" style="flex-direction:column;gap:4px;padding:10px">
          <div class="row" style="width:100%"><span class="badge">${SRC[e.ref_type] || e.ref_type}</span><span class="badge ${SYNC[e.sync_status]?.[0]}">${SYNC[e.sync_status]?.[1]}</span><span class="grow"></span><b class="num small">${money(e.total)}</b></div>
          <div class="xs muted">${e.memo}</div>
          ${e.lines.map((l) => html`<div class="row xs"><span class="num" style="width:40px">${l.account_code}</span><span class="grow ellipsis">${l.account_name}</span><span class="num" style="width:62px;text-align:end">${l.debit ? money(l.debit) : ''}</span><span class="num muted" style="width:62px;text-align:end">${l.credit ? money(l.credit) : ''}</span></div>`)}
          ${e.sync_error ? html`<div class="xs c-bad">${e.sync_error}</div>` : ''}</div>`) : empty('لا قيود في هذا اليوم')}</div></div>
    </div></div>`);
  on($('#lz', el), 'click', 'tr[data-row]', async (e, tr) => {
    const acc = rows[Number(tr.dataset.row)];
    const st = await api(`/accounting/account/${acc.code}?from=${from}&to=${to}`);
    modal({ title: `كشف حساب ${acc.code} — ${acc.name}`, size: 'xwide', body: html`<div class="row mb"><span class="muted">رصيد أول المدة</span><b class="num">${money(st.opening)}</b><span class="grow"></span><span class="muted">الرصيد الختامي</span><b class="num">${money(st.closing)}</b></div>
      ${table([{ label: 'التاريخ', render: (r) => fdate(r.date) }, { label: 'البيان', render: (r) => html`<span class="small">${r.label || r.memo}</span>` }, { label: 'القسم', render: (r) => (r.dept ? deptChip(r.dept) : '') },
        { label: 'مدين', n: true, render: (r) => (r.debit ? money(r.debit) : '') }, { label: 'دائن', n: true, render: (r) => (r.credit ? money(r.credit) : '') }, { label: 'الرصيد', n: true, render: (r) => html`<b>${money(r.balance)}</b>` }], st.rows.slice(-400))}` });
  });
}

export async function connectTab(el, head, setSub, from, to) {
  const [cfg, accounts] = await Promise.all([api('/accounting/integration'), api('/accounting/accounts')]);
  setSub('القيود تُنشأ تلقائياً من كل فاتورة ومصروف ومشتريات — وتُرحّل لنظام المحاسبة الذي تختاره');
  el.innerHTML = String(html`${head}<div id="cz">
    <div class="grid g3">
      <div class="card pad span2">
        <div class="row"><span class="ic-box" style="background:#714B6722;color:#714B67">${icon('link', 'sm')}</span><h3 style="margin:0;font-size:15px" class="grow">Odoo — ربط مباشر</h3>
          <span class="badge ${cfg.enabled ? 'good' : ''}">${cfg.enabled ? 'مفعّل' : 'غير مفعّل'}</span></div>
        <div class="small muted mt-s">يرحّل كل قيد كقيد يومية (Journal Entry) في Odoo عبر الواجهة البرمجية الرسمية (JSON-RPC)، ويحفظ رقم القيد في Odoo لمنع التكرار.</div>
        <form class="form cols2 mt" id="of">
          <label class="field full"><span>رابط Odoo</span><input class="input" name="url" value="${cfg.url}" dir="ltr" placeholder="https://yourcompany.odoo.com"></label>
          <label class="field"><span>قاعدة البيانات</span><input class="input" name="db" value="${cfg.db}" dir="ltr"></label>
          <label class="field"><span>المستخدم (البريد)</span><input class="input" name="username" value="${cfg.username}" dir="ltr" autocomplete="off"></label>
          <label class="field"><span>مفتاح API</span><input class="input" type="password" name="api_key" value="${cfg.api_key}" dir="ltr" autocomplete="new-password"></label>
          <label class="field"><span>رمز دفتر اليومية</span><input class="input" name="journal_code" value="${cfg.journal_code}" dir="ltr"></label>
          <label class="check"><input type="checkbox" name="auto_post" ${cfg.auto_post ? 'checked' : ''}> ترحيل القيود (Post) مباشرة</label>
          <label class="check"><input type="checkbox" name="enabled" ${cfg.enabled ? 'checked' : ''}> تفعيل الربط</label>
          <div class="full row wrap"><button class="btn primary" type="submit">حفظ</button><button class="btn" type="button" data-test>${icon('refresh', 'sm')} اختبار الاتصال</button>
            <button class="btn gold" type="button" data-sync ${cfg.enabled ? '' : 'disabled'}>${icon('upload', 'sm')} ترحيل القيود الآن</button><button class="btn ghost" type="button" data-retry>إعادة محاولة القيود الفاشلة</button></div>
        </form>
      </div>
      <div class="card pad"><h3 style="margin:0 0 8px;font-size:15px">${icon('download', 'sm')} ملفات استيراد جاهزة</h3>
        <div class="small muted">للفترة المختارة في الأعلى (${fdate(from)} — ${fdate(to)}):</div>
        <div class="col mt">
          <button class="btn block" data-x="quickbooks">QuickBooks Online — Journal Entries</button>
          <button class="btn block" data-x="xero">Xero — Manual Journals</button>
          <button class="btn block" data-x="odoo">Odoo — استيراد قيود (CSV)</button>
          <button class="btn block" data-x="generic">ملف عام (أي نظام محاسبة / المحاسب القانوني)</button>
        </div>
        <div class="xs muted mt">الفرع يظهر كـ Location/Tracking، والقسم كـ Class لتحليل الربحية في النظام الخارجي.</div></div>
    </div>
    <div class="card mt"><div class="card-h"><h3>دليل الحسابات والربط</h3><span class="sub">إذا كان رقم الحساب في نظامك مختلفاً، اكتبه في عمود "رمز الحساب في النظام الخارجي"</span></div>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>الرمز</th><th>الحساب</th><th>النوع</th><th>رمز الحساب في النظام الخارجي</th></tr></thead><tbody>
        ${accounts.map((a) => html`<tr><td class="num b">${a.code}</td><td>${a.name}</td><td><span class="badge">${TYPE[a.type]}</span></td>
          <td><input class="input" style="max-width:180px;height:32px" data-ext="${a.code}" value="${a.external_code || ''}" placeholder="${a.code}" dir="ltr"></td></tr>`)}
      </tbody></table></div></div></div>`);
  const box = $('#cz', el);
  box.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('/accounting/integration', { method: 'PUT', body: formData($('#of', box)) }); toast('تم الحفظ'); connectTab(el, head, setSub, from, to); } catch (err) { errToast(err); }
  });
  on(box, 'click', '[data-test]', async (e, b) => {
    b.disabled = true;
    try { await api('/accounting/integration', { method: 'PUT', body: formData($('#of', box)) }); const r = await api('/accounting/odoo/test', { method: 'POST' }); toast(`متصل بـ Odoo ${r.version || ''} ✓ ${r.journal ? '— الدفتر: ' + r.journal : '— لم يُعثر على الدفتر'}`, r.journal ? 'ok' : 'err'); }
    catch (err) { errToast(err); } b.disabled = false;
  });
  on(box, 'click', '[data-sync]', async (e, b) => {
    b.disabled = true;
    try { const r = await api('/accounting/odoo/sync', { method: 'POST', body: { limit: 500 } }); toast(`تم ترحيل ${r.synced} قيد${r.failed ? `، فشل ${r.failed}` : ''}`, r.failed ? 'err' : 'ok'); } catch (err) { errToast(err); }
    b.disabled = false;
  });
  on(box, 'click', '[data-retry]', async () => { await api('/accounting/retry', { method: 'POST' }); toast('ستُعاد محاولة القيود الفاشلة في الترحيل القادم'); });
  on(box, 'click', '[data-x]', (e, b) => download(`/api/accounting/export/${b.dataset.x}?from=${from}&to=${to}`));
  on(box, 'change', '[data-ext]', async (e, inp) => {
    try { await api(`/accounting/accounts/${inp.dataset.ext}`, { method: 'PUT', body: { external_code: inp.value.trim() } }); toast('تم حفظ الربط'); } catch (err) { errToast(err); }
  });
}
