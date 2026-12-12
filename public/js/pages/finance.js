import { api, html, icon, $, on, money, pct, int, qty, mins, deptChip, dept, state, can, table, bindRows, fdt, fdate, PAY, qs, setQs, modal, formData, toast, errToast, confirmBox, today, addDays, rangePicker, bindRange, donut, download, empty } from '../lib.js';
import { waLink } from './customers.js';

export default async function (el, _, { setSub }) {
  const q = qs();
  let tab = q.tab || 'pl';
  let from = q.from || addDays(today(), -29), to = q.to || today();
  const TABS = [['pl', 'الأرباح والخسائر', 'chart'], ['profit', 'ربحية الخدمات والمنتجات', 'trend'], ['expenses', 'المصاريف', 'wallet'], ['receivables', 'الذمم', 'users'], ['cash', 'الصندوق', 'cash'], ['payments', 'الدفعات', 'receipt'], ['ledger', 'القيود والميزان', 'database'], ...(can('accounting.manage') ? [['connect', 'الربط مع أنظمة المحاسبة', 'link']] : [])];
  async function load() {
    setQs({ tab, from, to });
    const head = html`<div class="tabs">${TABS.map(([k, l, i]) => html`<a href="javascript:void 0" data-tab="${k}" class="${tab === k ? 'on' : ''}">${icon(i, 'sm')} ${l}</a>`)}</div>
      ${['pl', 'profit', 'expenses', 'payments', 'ledger', 'connect'].includes(tab) ? html`<div class="card pad mb row wrap">${rangePicker(from, to)}<span class="grow"></span>
        ${can('export.data') && !['ledger', 'connect'].includes(tab) ? html`<button class="btn sm" data-x="${{ pl: 'invoice_lines', profit: 'invoice_lines', expenses: 'expenses', payments: 'payments' }[tab]}">${icon('download', 'sm')} تصدير Excel</button>` : ''}</div>` : ''}`;
    if (tab === 'ledger' || tab === 'connect') {
      const m = await import('./ledger.js');
      return tab === 'ledger' ? m.ledgerTab(el, head, setSub, from, to) : m.connectTab(el, head, setSub, from, to);
    }
    if (tab === 'pl') {
      const p = await api(`/finance/pl?from=${from}&to=${to}`);
      setSub(`${fdate(from)} — ${fdate(to)} (${p.days} يوم)`);
      const t = p.total;
      const rowsDef = [
        ['الإيرادات (شامل الضريبة)', 'gross'], ['ضريبة المبيعات', (d) => d.gross - d.revenue, true], ['صافي الإيرادات', 'revenue', false, true],
        ['تكلفة المواد والقطع المباشرة', 'cost', true], ['مجمل الربح', 'grossProfit', false, true], ['رواتب القسم (محمّلة)', 'salaries', true], ['مصاريف القسم', 'expenses', true], ['صافي ربح القسم', 'net', false, true],
      ];
      const val = (d, k) => (typeof k === 'function' ? k(d) : d[k]);
      el.innerHTML = String(html`${head}
        <div class="grid g4">
          <div class="card kpi hero"><div class="lbl">صافي ربح المشروع</div><div class="val">${money(t.net)}<small>د.أ</small></div><div class="delta" style="color:#93A3BD">هامش ${pct(t.margin)} من صافي الإيراد</div></div>
          <div class="card kpi"><div class="lbl">صافي الإيرادات</div><div class="val">${money(t.revenue)}<small>د.أ</small></div><div class="delta muted">ضريبة محصلة ${money(t.tax)}</div></div>
          <div class="card kpi"><div class="lbl">التكاليف المباشرة + الرواتب</div><div class="val">${money(t.cost + t.deptSalaries + t.centralSalaries)}<small>د.أ</small></div></div>
          <div class="card kpi"><div class="lbl">المصاريف المركزية</div><div class="val">${money(t.centralExpenses)}<small>د.أ</small></div><div class="delta muted">خصومات ${money(p.discounts)} · إلغاءات ${p.voids.count} (${money(p.voids.total)})</div></div>
        </div>
        <div class="card mt"><div class="card-h"><h3>قائمة الدخل لكل قسم + المحاسبة المركزية</h3></div>
          <div class="tbl-wrap"><table class="tbl"><thead><tr><th></th>${p.depts.map((d) => html`<th class="n">${deptChip(d.code)}</th>`)}<th class="n">المركزي</th><th class="n">الإجمالي</th></tr></thead>
          <tbody>${rowsDef.map(([label, k, neg, bold]) => html`<tr style="${bold ? 'background:var(--card-2)' : ''}"><td class="${bold ? 'b' : 'muted'}">${label}</td>
            ${p.depts.map((d) => html`<td class="n ${bold ? 'b' : ''} ${k === 'net' && d.net < 0 ? 'c-bad' : ''}">${neg ? '(' : ''}${money(val(d, k))}${neg ? ')' : ''}</td>`)}
            <td class="n muted">${k === 'salaries' ? `(${money(t.centralSalaries)})` : k === 'expenses' ? `(${money(t.centralExpenses)})` : k === 'net' ? html`<b class="c-bad">(${money(t.centralSalaries + t.centralExpenses)})</b>` : '—'}</td>
            <td class="n b">${k === 'net' ? html`<span class="${t.net < 0 ? 'c-bad' : 'c-good'}">${money(t.net)}</span>` : k === 'salaries' ? `(${money(t.deptSalaries + t.centralSalaries)})` : k === 'expenses' ? `(${money(t.deptExpenses + t.centralExpenses)})` : money(val({ ...t, salaries: t.deptSalaries, expenses: t.deptExpenses }, k))}</td></tr>`)}
            <tr><td class="muted">هامش الربح</td>${p.depts.map((d) => html`<td class="n">${pct(d.margin)}</td>`)}<td></td><td class="n b">${pct(t.margin)}</td></tr>
          </tbody></table></div>
          <div class="card-b xs muted">الرواتب تُحمّل على الأقسام حسب قسم كل موظف (تناسبياً مع عدد الأيام)، ورواتب الإدارة والمصاريف العامة (إيجار، كهرباء، تسويق) تبقى في المحاسبة المركزية. الخصم على مستوى الفاتورة يوزع على الأقسام بالتناسب.</div>
        </div>
        <div class="grid g2 mt">
          <div class="card"><div class="card-h"><h3>توزيع صافي الإيراد</h3></div><div class="card-b row" style="gap:20px">${donut(p.depts.filter((d) => d.revenue > 0).map((d) => ({ label: d.name, value: d.revenue, color: d.color })), { center: money(t.revenue, 0) })}
            <div class="col small grow">${p.depts.map((d) => html`<div class="row"><span class="dot" style="background:${d.color}"></span><span class="grow">${d.name}</span><span class="num">${pct(t.revenue ? (d.revenue / t.revenue) * 100 : 0)}</span></div>`)}</div></div></div>
          <div class="card"><div class="card-h"><h3>المصاريف حسب البند</h3></div><div class="card-b">${table([{ label: 'البند', key: 'category' }, { label: 'القسم', render: (r) => (r.dept === 'central' ? 'مركزي' : deptChip(r.dept)) }, { label: 'المبلغ', n: true, render: (r) => money(r.amount) }], p.expensesByCategory.sort((a, b) => b.amount - a.amount))}</div></div>
        </div>`);
    } else if (tab === 'profit') {
      const rows = await api(`/finance/profitability?from=${from}&to=${to}`);
      setSub(`${rows.length} خدمة ومنتج`);
      el.innerHTML = String(html`${head}<div class="card">${table([
        { label: 'الخدمة / المنتج', render: (r) => html`<b>${r.name}</b> ${r.kind === 'item' ? html`<span class="badge">منتج</span>` : r.kind === 'labor' ? html`<span class="badge">أجرة</span>` : ''}` },
        { label: 'القسم', render: (r) => deptChip(r.dept) },
        { label: 'المرات', n: true, render: (r) => int(r.times) }, { label: 'الكمية', n: true, render: (r) => qty(r.qty) },
        { label: 'صافي الإيراد', n: true, render: (r) => money(r.revenue) }, { label: 'التكلفة', n: true, render: (r) => money(r.cost) },
        { label: 'الربح', n: true, render: (r) => html`<b class="${r.profit < 0 ? 'c-bad' : ''}">${money(r.profit)}</b>` },
        { label: 'الهامش', n: true, render: (r) => html`<span class="badge ${r.margin < 15 ? 'bad' : r.margin > 60 ? 'good' : ''}">${pct(r.margin)}</span>` },
        { label: 'متوسط المدة', n: true, render: (r) => (r.avg_min ? html`${mins(r.avg_min)} ${r.std_min ? html`<span class="xs faint">/ ${r.std_min}</span>` : ''}` : '—') },
        { label: 'ربح/دقيقة', n: true, render: (r) => (r.profit_per_min != null ? money(r.profit_per_min, 3) : '—') },
      ], rows)}</div><div class="xs muted mt">تكلفة الخدمة = المواد المستهلكة + تكلفة العمالة المحددة للخدمة. تكلفة المنتج = متوسط التكلفة المرجح وقت البيع.</div>`);
    } else if (tab === 'expenses') {
      const rows = await api(`/expenses?from=${from}&to=${to}`);
      setSub(`${rows.length} مصروف · ${money(rows.reduce((a, r) => a + r.amount, 0))} د.أ`);
      el.innerHTML = String(html`${head}<div class="row mb"><span class="grow"></span>${can('finance.manage') ? html`<button class="btn primary" data-new-exp>${icon('plus')} مصروف جديد</button>` : ''}</div>
        <div class="card">${table([
          { label: 'التاريخ', render: (r) => fdate(r.date) }, { label: 'البند', render: (r) => html`<b>${r.category}</b>` },
          { label: 'القسم', render: (r) => (r.dept ? deptChip(r.dept) : html`<span class="badge">مركزي</span>`) },
          { label: 'الوصف', render: (r) => html`<span class="small">${r.description || ''}</span>` }, { label: 'الدفع', render: (r) => PAY[r.method] || r.method },
          { label: 'بواسطة', render: (r) => html`<span class="small muted">${r.user_name || ''}</span>` },
          { label: 'المبلغ', n: true, render: (r) => html`<b>${money(r.amount)}</b>` },
          { label: '', render: (r) => (can('finance.manage') ? html`<button class="btn xs ghost" data-del-exp="${r.id}">${icon('trash', 'sm')}</button>` : '') },
        ], rows)}</div>`);
    } else if (tab === 'receivables') {
      const rows = await api('/finance/receivables');
      const tot = rows.reduce((a, r) => a + r.balance, 0);
      setSub(`${rows.length} عميل · ${money(tot)} د.أ مستحقة`);
      const biz = state.meta.settings.business;
      el.innerHTML = String(html`${head}<div class="grid g4 mb">
          <div class="card kpi"><div class="lbl">إجمالي الذمم</div><div class="val c-warn">${money(tot)}<small>د.أ</small></div></div>
          <div class="card kpi"><div class="lbl">حتى 30 يوم</div><div class="val">${money(rows.reduce((a, r) => a + r.d30, 0))}</div></div>
          <div class="card kpi"><div class="lbl">31–60 يوم</div><div class="val c-warn">${money(rows.reduce((a, r) => a + r.d60, 0))}</div></div>
          <div class="card kpi"><div class="lbl">أكثر من 60 يوم</div><div class="val c-bad">${money(rows.reduce((a, r) => a + r.d90, 0))}</div></div></div>
        <div class="card">${table([
          { label: 'العميل', render: (r) => html`<b>${r.name}</b>${r.overLimit ? html` <span class="badge bad">تجاوز السقف</span>` : ''}` },
          { label: 'الهاتف', render: (r) => html`<span class="ltr">${r.phone || ''}</span>` }, { label: 'الفواتير', n: true, key: 'invoices' },
          { label: 'أقدم فاتورة', render: (r) => fdate(r.oldest) }, { label: '≤30', n: true, render: (r) => money(r.d30) }, { label: '31–60', n: true, render: (r) => money(r.d60) }, { label: '+60', n: true, render: (r) => html`<span class="${r.d90 ? 'c-bad' : ''}">${money(r.d90)}</span>` },
          { label: 'الرصيد', n: true, render: (r) => html`<b class="c-warn">${money(r.balance)}</b>` },
          { label: '', render: (r) => (r.phone ? html`<a class="btn xs" target="_blank" rel="noopener" href="${waLink(r.phone, `مرحباً ${r.name}، نود تذكيركم بوجود رصيد مستحق بقيمة ${money(r.balance)} د.أ لدى ${biz.name}. شكراً لتعاملكم معنا.`)}">${icon('phone', 'sm')} تذكير</a>` : '') },
        ], rows, { onRow: true, emptyText: 'لا توجد ذمم مستحقة 👌' })}</div>`);
      bindRows(el, rows, (r) => (location.hash = '#/customer/' + r.id));
    } else if (tab === 'cash') {
      const [c, hist] = await Promise.all([api('/finance/cash?date=' + today()), api('/finance/closings')]);
      setSub('مطابقة النقد في الصندوق مع الفواتير');
      el.innerHTML = String(html`${head}
        <div class="grid g3">
          <div class="card pad span2">
            <h3 style="margin:0 0 12px;font-size:15px">إغلاق صندوق اليوم — ${fdate(c.date)}</h3>
            <div class="grid g3" style="gap:10px">
              <div class="card pad"><div class="xs muted">مقبوضات نقدية</div><b class="num" style="font-size:20px">${money(c.inflow)}</b></div>
              <div class="card pad"><div class="xs muted">مصاريف نقدية</div><b class="num" style="font-size:20px">(${money(c.outflow)})</b></div>
              <div class="card pad" style="border-color:var(--gold)"><div class="xs muted">المتوقع في الصندوق</div><b class="num" style="font-size:22px">${money(c.expected)}</b></div>
            </div>
            <div class="row small muted mt">${c.byMethod.map((m) => html`<span class="badge">${PAY[m.method]}: ${money(m.amount)} (${m.n})</span>`)}</div>
            ${can('finance.manage') || can('invoices.issue') ? html`<div class="row mt wrap"><input class="input" id="counted" style="max-width:200px" inputmode="decimal" placeholder="المبلغ المعدود فعلياً"><input class="input grow" id="cnote" placeholder="ملاحظة"><button class="btn primary" data-close-cash>${icon('check', 'sm')} إغلاق الصندوق</button></div>` : ''}
            ${c.closings.map((x) => html`<div class="alert mt-s alert-${Math.abs(x.difference) < 0.001 ? 'good' : x.status === 'needs_review' ? 'alert' : 'warn'}"><span class="ic-box">${icon('cash', 'sm')}</span><div class="small grow">${x.user_name} — ${fdt(x.created_at)}: المعدود ${money(x.counted_cash)} · المتوقع ${money(x.expected_cash)} · <b>الفرق ${money(x.difference)}</b></div></div>`)}
          </div>
          <div class="card pad"><h3 style="margin:0 0 8px;font-size:15px">كيف يعمل؟</h3><div class="small muted">النظام يحسب النقد المتوقع من الدفعات النقدية الفعلية ناقص المصاريف النقدية. أي فرق أكبر من ${state.meta.settings.alerts.cash_diff} د.أ يُرفع تلقائياً لمراجعة المدير والمحاسب الذكي (عمر).</div></div>
        </div>
        <div class="card mt"><div class="card-h"><h3>سجل الإغلاقات</h3></div>${table([
          { label: 'التاريخ', render: (r) => fdate(r.date) }, { label: 'بواسطة', key: 'user_name' },
          { label: 'المتوقع', n: true, render: (r) => money(r.expected_cash) }, { label: 'المعدود', n: true, render: (r) => money(r.counted_cash) },
          { label: 'الفرق', n: true, render: (r) => html`<b class="${r.difference < 0 ? 'c-bad' : r.difference > 0 ? 'c-warn' : 'c-good'}">${money(r.difference)}</b>` },
          { label: 'الحالة', render: (r) => html`<span class="badge ${r.status === 'needs_review' ? 'bad' : r.status === 'reviewed' ? 'info' : 'good'}">${{ needs_review: 'يحتاج مراجعة', reviewed: 'تمت المراجعة', ok: 'مطابق' }[r.status] || r.status}</span>` },
          { label: 'ملاحظة', render: (r) => html`<span class="small muted">${r.note || ''}</span>` },
          { label: '', render: (r) => (r.status === 'needs_review' && can('finance.manage') ? html`<button class="btn xs" data-review="${r.id}">مراجعة</button>` : '') },
        ], hist.slice(0, 60))}</div>`);
    } else {
      const rows = await api(`/payments?from=${from}&to=${to}`);
      setSub(`${rows.length} دفعة`);
      el.innerHTML = String(html`${head}<div class="card">${table([
        { label: 'التاريخ', render: (r) => html`<span class="small">${fdt(r.received_at)}</span>` },
        { label: 'الفاتورة', render: (r) => (r.invoice_id ? html`<a href="#/job/${r.invoice_id}" class="num">${r.number || '#' + r.invoice_id}</a>` : '') },
        { label: 'العميل', render: (r) => r.customer_name || '—' }, { label: 'الطريقة', render: (r) => html`<span class="badge">${PAY[r.method] || r.method}</span>` },
        { label: 'ملاحظة', render: (r) => html`<span class="small muted">${r.note || ''}</span>` }, { label: 'بواسطة', key: 'user_name' },
        { label: 'المبلغ', n: true, render: (r) => html`<b class="${r.amount < 0 ? 'c-bad' : ''}">${money(r.amount, 3)}</b>` },
      ], rows.slice(0, 1000))}</div>`);
    }
  }
  on(el, 'click', '[data-tab]', (e, a) => { tab = a.dataset.tab; load(); });
  bindRange(el, (f, t) => { from = f; to = t; load(); });
  on(el, 'click', '[data-x]', (e, b) => download(`/api/export/${b.dataset.x}?from=${from}&to=${to}`));
  on(el, 'click', '[data-new-exp]', () => {
    const m = modal({
      title: 'مصروف جديد',
      body: html`<form class="form cols2" id="xf">
        <label class="field"><span>البند</span><select class="input" name="category">${state.meta.settings.expense_categories.map((c) => html`<option>${c}</option>`)}</select></label>
        <label class="field"><span>المبلغ (د.أ)</span><input class="input" name="amount" inputmode="decimal" required></label>
        <label class="field"><span>القسم</span><select class="input" name="dept"><option value="">مركزي (عام)</option>${state.meta.departments.map((d) => html`<option value="${d.code}">${d.name}</option>`)}</select></label>
        <label class="field"><span>طريقة الدفع</span><select class="input" name="method"><option value="cash">نقداً من الصندوق</option><option value="card">بطاقة / تحويل</option><option value="cliq">كليك</option></select></label>
        <label class="field"><span>التاريخ</span><input class="input" type="date" name="date" value="${today()}"></label>
        <label class="field"><span>الوصف</span><input class="input" name="description"></label></form>`,
      footer: html`<button class="btn primary" data-save>حفظ</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    on(m.el, 'click', '[data-save]', async () => { try { await api('/expenses', { method: 'POST', body: formData($('#xf', m.el)) }); m.close(); toast('تم تسجيل المصروف'); load(); } catch (e) { errToast(e); } });
  });
  on(el, 'click', '[data-del-exp]', async (e, b) => {
    const reason = await confirmBox('حذف المصروف؟ يُسجل الحذف في سجل التدقيق.', { danger: true, reason: true, ok: 'حذف' });
    if (!reason) return;
    try { await api(`/expenses/${b.dataset.delExp}?reason=${encodeURIComponent(reason)}`, { method: 'DELETE' }); load(); } catch (err) { errToast(err); }
  });
  on(el, 'click', '[data-close-cash]', async () => {
    const v = $('#counted', el).value;
    if (v === '') return toast('أدخل المبلغ المعدود', 'err');
    try { const r = await api('/finance/closings', { method: 'POST', body: { counted_cash: Number(v), note: $('#cnote', el).value } }); toast(Math.abs(r.difference) < 0.001 ? 'الصندوق مطابق ✓' : `تم الإغلاق — الفرق ${money(r.difference)} د.أ`, Math.abs(r.difference) > 0.001 ? 'err' : 'ok'); load(); } catch (err) { errToast(err); }
  });
  on(el, 'click', '[data-review]', async (e, b) => {
    const note = await confirmBox('اكتب نتيجة المراجعة (سبب الفرق والإجراء المتخذ).', { reason: true, ok: 'حفظ المراجعة', placeholder: 'نتيجة المراجعة' });
    if (!note) return;
    try { await api(`/finance/closings/${b.dataset.review}/review`, { method: 'POST', body: { note } }); load(); } catch (err) { errToast(err); }
  });
  await load();
}
