import { api, html, icon, on, money, int, pct, mins, qty, state, canDept, can, table, lineChart, barChart, qs, setQs, today, addDays, rangePicker, bindRange, fdateShort, DEPT_ICON, empty } from '../lib.js';

export default async function (el, _, { setSub }) {
  const q = qs();
  const depts = state.meta.departments.filter((d) => canDept(d.code));
  let code = q.dept && depts.some((d) => d.code === q.dept) ? q.dept : depts[0]?.code;
  let from = q.from || addDays(today(), -29), to = q.to || today();
  async function load() {
    setQs({ dept: code, from, to });
    const d = await api(`/departments/${code}/stats?from=${from}&to=${to}`);
    const dep = state.meta.departments.find((x) => x.code === code);
    setSub(`${dep.name} — ${from} إلى ${to}`);
    const cost = can('costs.view');
    el.innerHTML = String(html`
      <div class="tabs">${depts.map((x) => html`<a href="javascript:void 0" data-d="${x.code}" class="${x.code === code ? 'on' : ''}">${icon(DEPT_ICON[x.code], 'sm')} ${x.name}</a>`)}</div>
      <div class="card pad mb">${rangePicker(from, to)}</div>
      <div class="grid g4">
        <div class="card kpi" style="border-top:3px solid ${dep.color}"><div class="lbl">الإيرادات (شامل الضريبة)</div><div class="val">${money(d.pl.gross)}<small>د.أ</small></div><div class="delta muted">${int(d.pl.invoices)} فاتورة</div></div>
        ${cost ? html`<div class="card kpi"><div class="lbl">صافي ربح القسم</div><div class="val ${d.pl.net < 0 ? 'c-bad' : 'c-good'}">${money(d.pl.net)}<small>د.أ</small></div><div class="delta muted">هامش ${pct(d.pl.margin)}</div></div>
        <div class="card kpi"><div class="lbl">التكاليف</div><div class="val" style="font-size:20px">${money(d.pl.cost + d.pl.salaries + d.pl.expenses)}<small>د.أ</small></div><div class="delta muted xs">مواد ${money(d.pl.cost)} · رواتب ${money(d.pl.salaries)} · مصاريف ${money(d.pl.expenses)}</div></div>` : ''}
        <div class="card kpi"><div class="lbl">متوسط مدة الخدمة</div><div class="val">${mins(d.avgDur)}</div></div>
      </div>
      <div class="grid g3 mt">
        <div class="card span2"><div class="card-h"><h3>الإيراد اليومي</h3></div><div class="card-b">${lineChart(d.series.map((s) => ({ label: s.date, value: s.value })).reverse(), { color: dep.color, height: 170 })}</div></div>
        <div class="card"><div class="card-h"><h3>المخزون الخاص بالقسم</h3><span class="grow"></span><a class="btn xs" href="#/inventory?dept=${code}">المخزون</a></div>
          <div class="card-b col" style="gap:8px">${d.stock.sort((a, b) => (a.daysLeft ?? 999) - (b.daysLeft ?? 999)).slice(0, 7).map((s) => html`<div class="row small"><span class="dot" style="background:${{ out: 'var(--bad)', critical: 'var(--bad)', low: 'var(--warn)', stale: 'var(--faint)', ok: 'var(--good)' }[s.status]}"></span><span class="grow ellipsis">${s.name}</span><span class="num muted">${qty(s.qty)} ${s.unit}</span>${s.daysLeft != null ? html`<span class="badge ${s.daysLeft < 4 ? 'bad' : ''}">${Math.round(s.daysLeft)} يوم</span>` : ''}</div>`)}</div></div>
      </div>
      <div class="grid g2 mt">
        <div class="card"><div class="card-h"><h3>أداء العمال</h3></div>${table([
          { label: 'العامل', render: (r) => html`<b>${r.name}</b><div class="xs muted">${r.position || ''}</div>` },
          { label: 'الخدمات', n: true, render: (r) => int(r.jobs) },
          { label: 'الإيراد', n: true, render: (r) => money(r.gross || 0) },
          { label: 'متوسط المدة', n: true, render: (r) => mins(r.avg_min) },
          { label: 'السرعة مقابل القياسي', n: true, render: (r) => (r.speed_ratio ? html`<span class="badge ${r.speed_ratio > 1.25 ? 'bad' : r.speed_ratio < 0.95 ? 'good' : ''}">${Math.round(r.speed_ratio * 100)}%</span>` : '—') },
        ], d.workers)}</div>
        <div class="card"><div class="card-h"><h3>ربحية الخدمات والمنتجات</h3></div>${table([
          { label: 'الخدمة / المنتج', render: (r) => html`<b>${r.name}</b> ${r.kind === 'item' ? html`<span class="badge">منتج</span>` : ''}` },
          { label: 'العدد', n: true, render: (r) => qty(r.qty) },
          { label: 'الإيراد', n: true, render: (r) => money(r.revenue) },
          ...(cost ? [{ label: 'الربح', n: true, render: (r) => html`<b class="${r.profit < 0 ? 'c-bad' : ''}">${money(r.profit)}</b>` }, { label: 'الهامش', n: true, render: (r) => pct(r.margin) }] : []),
        ], d.prof)}</div>
      </div>
      ${d.faults.length ? html`<div class="card mt"><div class="card-h"><h3>أنواع الأعطال الأكثر تكراراً</h3></div><div class="card-b">${barChart(d.faults.map((f) => ({ label: f.fault || 'غير محدد', value: f.n, color: dep.color })), { height: 160, showValues: true })}</div></div>` : ''}`);
  }
  on(el, 'click', '[data-d]', (e, a) => { code = a.dataset.d; load(); });
  bindRange(el, (f, t) => { from = f; to = t; load(); });
  if (!code) { el.innerHTML = String(empty('لا توجد أقسام مسموحة')); return; }
  await load();
}
