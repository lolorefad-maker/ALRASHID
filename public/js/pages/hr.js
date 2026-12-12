import { api, html, icon, $, on, money, int, mins, deptChip, state, can, table, bindRows, ftime, fdate, qs, setQs, modal, formData, toast, errToast, confirmBox, today, addDays } from '../lib.js';

const ST = { present: ['good', 'حاضر'], late: ['warn', 'متأخر'], absent: ['bad', 'غائب'], leave: ['info', 'إجازة'] };
const deptOpts = (sel) => html`${[...state.meta.departments, { code: 'admin', name: 'الإدارة' }].map((d) => html`<option value="${d.code}" ${d.code === sel ? 'selected' : ''}>${d.name}</option>`)}`;

export default async function (el, _, { setSub }) {
  let tab = qs().tab || 'attendance';
  let date = qs().date || today();
  let month = qs().month || today().slice(0, 7);
  const TABS = [['attendance', 'الحضور اليومي', 'clock'], ['summary', 'ملخص الشهر', 'calendar'], ['employees', 'الموظفون', 'users'], ['performance', 'الإنتاجية', 'trend'], ...(can('payroll.manage') ? [['payroll', 'الرواتب', 'wallet']] : [])];
  async function load() {
    setQs({ tab, date, month });
    const head = html`<div class="tabs">${TABS.map(([k, l, i]) => html`<a href="javascript:void 0" data-tab="${k}" class="${tab === k ? 'on' : ''}">${icon(i, 'sm')} ${l}</a>`)}</div>`;
    if (tab === 'attendance') {
      const rows = await api('/attendance?date=' + date);
      const present = rows.filter((r) => ['present', 'late'].includes(r.status)).length;
      setSub(`${present} من ${rows.length} حاضر`);
      el.innerHTML = String(html`${head}<div class="row mb"><input type="date" class="input" style="width:170px" id="d" value="${date}"><span class="grow"></span></div>
        <div class="card">${table([
          { label: 'الموظف', render: (r) => html`<b>${r.name}</b><div class="xs muted">${r.position || ''}</div>` },
          { label: 'القسم', render: (r) => (r.dept === 'admin' ? html`<span class="badge">الإدارة</span>` : deptChip(r.dept)) },
          { label: 'الحالة', render: (r) => (r.status ? html`<span class="badge ${ST[r.status][0]}">${ST[r.status][1]}</span>` : html`<span class="faint">لم يسجل</span>`) },
          { label: 'دخول', render: (r) => ftime(r.check_in) }, { label: 'خروج', render: (r) => ftime(r.check_out) },
          { label: '', render: (r) => (can('hr.manage') ? html`<div class="row" style="gap:4px">
            ${!r.check_in ? html`<button class="btn xs good" data-att="in" data-e="${r.employee_id}">تسجيل دخول</button>` : !r.check_out ? html`<button class="btn xs" data-att="out" data-e="${r.employee_id}">تسجيل خروج</button>` : ''}
            <button class="btn xs ghost" data-att="absent" data-e="${r.employee_id}">غائب</button><button class="btn xs ghost" data-att="leave" data-e="${r.employee_id}">إجازة</button></div>` : '') },
        ], rows)}</div>`);
    } else if (tab === 'summary') {
      const rows = await api('/attendance/summary?month=' + month);
      setSub('ملخص الحضور الشهري');
      el.innerHTML = String(html`${head}<div class="row mb"><input type="month" class="input" style="width:170px" id="m" value="${month}"></div><div class="card">${table([
        { label: 'الموظف', render: (r) => html`<b>${r.name}</b>` }, { label: 'القسم', render: (r) => (r.dept === 'admin' ? 'الإدارة' : deptChip(r.dept)) },
        { label: 'حضور', n: true, render: (r) => int(r.present) }, { label: 'تأخير', n: true, render: (r) => html`<span class="${r.late > 3 ? 'c-warn b' : ''}">${int(r.late)}</span>` },
        { label: 'غياب', n: true, render: (r) => html`<span class="${r.absent ? 'c-bad b' : ''}">${int(r.absent)}</span>` }, { label: 'إجازة', n: true, render: (r) => int(r.leave) },
        { label: 'ساعات العمل', n: true, render: (r) => int(r.hours) },
      ], rows)}</div>`);
    } else if (tab === 'employees') {
      const rows = await api('/employees?all=1');
      setSub(`${rows.filter((r) => r.active).length} موظف فعّال`);
      el.innerHTML = String(html`${head}<div class="row mb"><span class="grow"></span>${can('hr.manage') ? html`<button class="btn primary" data-new>${icon('plus')} موظف جديد</button>` : ''}</div><div class="card">${table([
        { label: 'الموظف', render: (r) => html`<b>${r.name}</b>${!r.active ? html` <span class="badge">غير فعّال</span>` : ''}` },
        { label: 'القسم', render: (r) => (r.dept === 'admin' ? html`<span class="badge">الإدارة</span>` : deptChip(r.dept)) },
        { label: 'المسمى', key: 'position' }, { label: 'الهاتف', render: (r) => html`<span class="ltr">${r.phone || ''}</span>` },
        { label: 'تاريخ التعيين', render: (r) => fdate(r.hire_date) },
        ...(can('payroll.manage') ? [{ label: 'الراتب', n: true, render: (r) => money(r.base_salary) }] : []),
      ], rows, { onRow: true })}</div>`);
      bindRows(el, rows, (r) => can('hr.manage') && empModal(r));
    } else if (tab === 'performance') {
      const rows = await api(`/employees/performance?from=${addDays(today(), -29)}&to=${today()}`);
      const show = rows.filter((r) => r.dept !== 'admin');
      setSub('آخر 30 يوم');
      el.innerHTML = String(html`${head}<div class="card">${table([
        { label: 'الموظف', render: (r) => html`<b>${r.name}</b>` }, { label: 'القسم', render: (r) => deptChip(r.dept) },
        { label: 'عدد الخدمات', n: true, render: (r) => int(r.jobs) }, { label: 'الإيراد المحقق', n: true, render: (r) => money(r.gross) },
        { label: 'متوسط المدة', n: true, render: (r) => mins(r.avg_min) }, { label: 'وقت العمل الكلي', n: true, render: (r) => mins(r.total_min) },
        { label: 'السرعة مقابل القياسي', n: true, render: (r) => (r.speed_ratio ? html`<span class="badge ${r.speed_ratio > 1.25 ? 'bad' : r.speed_ratio < 0.95 ? 'good' : ''}">${Math.round(r.speed_ratio * 100)}%</span>` : '—') },
        ...(can('payroll.manage') ? [{ label: 'الإيراد ÷ الراتب', n: true, render: (r) => (r.base_salary ? html`<b>${(r.gross / r.base_salary).toFixed(1)}×</b>` : '—') }] : []),
      ], show)}</div><div class="xs muted mt">السرعة 100% = مطابق للوقت القياسي للخدمة. أقل من 100% أسرع، وأكثر من 125% يحتاج متابعة.</div>`);
    } else {
      const rows = await api('/payroll?month=' + month);
      setSub(`رواتب ${month} · الصافي ${money(rows.reduce((a, r) => a + r.net, 0))} د.أ`);
      el.innerHTML = String(html`${head}<div class="row mb"><input type="month" class="input" style="width:170px" id="m" value="${month}"><span class="grow"></span><button class="btn primary" data-gen>${icon('refresh', 'sm')} توليد رواتب الشهر</button></div><div class="card">${table([
        { label: 'الموظف', render: (r) => html`<b>${r.name}</b><div class="xs muted">${r.position || ''}</div>` },
        { label: 'الأساسي', n: true, render: (r) => money(r.base) }, { label: 'مكافأة', n: true, render: (r) => money(r.bonus) }, { label: 'إضافي', n: true, render: (r) => money(r.overtime) },
        { label: 'خصومات', n: true, render: (r) => money(r.deductions) }, { label: 'سلف', n: true, render: (r) => money(r.advances) },
        { label: 'الصافي', n: true, render: (r) => html`<b>${money(r.net)}</b>` },
        { label: 'الحالة', render: (r) => (r.status === 'paid' ? html`<span class="badge good">مدفوع</span>` : html`<span class="badge warn">مسودة</span>`) },
        { label: '', render: (r) => (r.status !== 'paid' ? html`<div class="row" style="gap:4px"><button class="btn xs" data-pe="${r.id}">تعديل</button><button class="btn xs good" data-pay="${r.id}">صرف</button></div>` : '') },
      ], rows, { emptyText: 'لا توجد رواتب لهذا الشهر — اضغط "توليد رواتب الشهر"' })}</div>`);
      el._payroll = rows;
    }
  }
  function empModal(e = {}) {
    const m = modal({
      title: e.id ? e.name : 'موظف جديد',
      body: html`<form class="form cols2" id="ef">
        <label class="field"><span>الاسم</span><input class="input" name="name" value="${e.name || ''}"></label>
        <label class="field"><span>الهاتف</span><input class="input" name="phone" value="${e.phone || ''}" dir="ltr"></label>
        <label class="field"><span>القسم</span><select class="input" name="dept">${deptOpts(e.dept)}</select></label>
        <label class="field"><span>المسمى الوظيفي</span><input class="input" name="position" value="${e.position || ''}"></label>
        ${can('payroll.manage') ? html`<label class="field"><span>الراتب الشهري (د.أ)</span><input class="input" name="base_salary" value="${e.base_salary || ''}" inputmode="decimal"></label>` : ''}
        <label class="field"><span>تاريخ التعيين</span><input class="input" type="date" name="hire_date" value="${e.hire_date || ''}"></label>
        <label class="field"><span>الرقم الوطني</span><input class="input" name="national_id" value="${e.national_id || ''}" dir="ltr"></label>
        ${e.id ? html`<label class="check"><input type="checkbox" name="active" ${e.active ? 'checked' : ''}> فعّال</label>` : ''}
      </form>`,
      footer: html`<button class="btn primary" data-save>حفظ</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    on(m.el, 'click', '[data-save]', async () => {
      try { const f = formData($('#ef', m.el)); if (e.id) await api('/employees/' + e.id, { method: 'PUT', body: f }); else await api('/employees', { method: 'POST', body: f }); m.close(); toast('تم الحفظ'); load(); } catch (err) { errToast(err); }
    });
  }
  on(el, 'click', '[data-tab]', (e, a) => { tab = a.dataset.tab; load(); });
  on(el, 'change', '#d', (e) => { date = e.target.value; load(); });
  on(el, 'change', '#m', (e) => { month = e.target.value; load(); });
  on(el, 'click', '[data-new]', () => empModal());
  on(el, 'click', '[data-att]', async (e, b) => {
    const a = b.dataset.att;
    try { await api('/attendance', { method: 'POST', body: { employee_id: Number(b.dataset.e), date, ...(a === 'in' || a === 'out' ? { action: a, open_time: state.meta.settings.hours.open } : { status: a }) } }); load(); } catch (err) { errToast(err); }
  });
  on(el, 'click', '[data-gen]', async () => { try { const r = await api('/payroll/generate', { method: 'POST', body: { month } }); toast(`تم توليد ${r.created} راتب`); load(); } catch (err) { errToast(err); } });
  on(el, 'click', '[data-pay]', async (e, b) => {
    if (!(await confirmBox('صرف الراتب وتسجيله كمصروف نقدي؟', { ok: 'صرف' }))) return;
    try { await api(`/payroll/${b.dataset.pay}/pay`, { method: 'POST', body: {} }); toast('تم الصرف'); load(); } catch (err) { errToast(err); }
  });
  on(el, 'click', '[data-pe]', (e, b) => {
    const p = el._payroll.find((x) => x.id == b.dataset.pe);
    const m = modal({
      title: `راتب ${p.name} — ${p.month}`,
      body: html`<form class="form cols2" id="pf">${['base:الأساسي', 'bonus:مكافأة', 'overtime:عمل إضافي', 'deductions:خصومات', 'advances:سلف'].map((x) => { const [k, l] = x.split(':'); return html`<label class="field"><span>${l}</span><input class="input" name="${k}" value="${p[k]}" inputmode="decimal"></label>`; })}
        <label class="field full"><span>ملاحظات</span><input class="input" name="notes" value="${p.notes || ''}"></label></form>`,
      footer: html`<button class="btn primary" data-save>حفظ</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    on(m.el, 'click', '[data-save]', async () => { try { await api('/payroll/' + p.id, { method: 'PUT', body: formData($('#pf', m.el)) }); m.close(); load(); } catch (err) { errToast(err); } });
  });
  await load();
}
