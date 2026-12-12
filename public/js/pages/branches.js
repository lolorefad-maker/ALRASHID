// Group view: every branch the user can access, compared side by side
import { api, html, raw, icon, on, money, int, pct, delta, state, setBranch, rangePicker, bindRange, qs, setQs, today, addDays, fdate, fdateShort, deptChip, dept, empty } from '../lib.js';

export default async function (el, _, { setSub }) {
  let from = qs().from || addDays(today(), -29), to = qs().to || today();
  async function load() {
    setQs({ from, to });
    const d = await api(`/branches/overview?from=${from}&to=${to}`);
    setSub(`${d.branches.length} فروع · ${fdate(from)} — ${fdate(to)}`);
    const ranked = [...d.branches].sort((a, b) => b.period.net - a.period.net);
    const maxG = Math.max(1, ...d.branches.map((b) => b.period.gross));
    const days = d.branches[0]?.series.length || 0;
    const maxDay = Math.max(1, ...d.branches.flatMap((b) => b.series.map((s) => s.total)));
    el.innerHTML = String(html`
      <div class="card pad mb">${rangePicker(from, to)}</div>
      <div class="grid g4">
        <div class="card kpi hero"><div class="lbl">إيرادات اليوم — كل الفروع</div><div class="val">${money(d.total.todayGross)}<small>د.أ</small></div><div class="delta" style="color:#93A3BD">${int(d.total.todayCars)} سيارة · ${int(d.total.openNow)} داخل المراكز الآن</div></div>
        <div class="card kpi"><div class="lbl">إيرادات الفترة</div><div class="val">${money(d.total.periodGross)}<small>د.أ</small></div></div>
        <div class="card kpi"><div class="lbl">صافي ربح المجموعة</div><div class="val ${d.total.periodNet < 0 ? 'c-bad' : 'c-good'}">${money(d.total.periodNet)}<small>د.أ</small></div><div class="delta muted">هامش ${pct(d.total.periodRevenue ? (d.total.periodNet / d.total.periodRevenue) * 100 : null)}</div></div>
        <div class="card kpi"><div class="lbl">ذمم على العملاء</div><div class="val c-warn">${money(d.total.receivables)}<small>د.أ</small></div></div>
      </div>

      <div class="grid g3 mt">${d.branches.map((b) => html`<div class="card pad branch-card col" style="--bc:${b.color};gap:10px">
        <div class="row"><div class="grow"><b style="font-size:16px">${b.name}</b><div class="xs muted">${b.code}</div></div>
          <button class="btn sm" data-open="${b.id}">${icon('arrow', 'sm')} فتح الفرع</button></div>
        <div class="grid g2" style="gap:8px">
          <div><div class="xs muted">اليوم</div><b class="num" style="font-size:20px">${money(b.today.gross)}</b> <small class="muted">د.أ</small><div class="xs">${delta(b.today.vsYesterday)} <span class="muted">عن أمس</span></div></div>
          <div><div class="xs muted">صافي الفترة</div><b class="num ${b.period.net < 0 ? 'c-bad' : 'c-good'}" style="font-size:20px">${money(b.period.net)}</b><div class="xs muted">هامش ${pct(b.period.margin)}</div></div>
        </div>
        <div class="row small muted wrap">${b.cafe ? html`<span class="badge" style="background:#7C3AED18;color:#7C3AED">${icon('coffee', 'sm')} كافيتيريا ${money(b.cafe)}</span>` : ''}<span>${icon('car', 'sm')} ${int(b.today.cars)} سيارة اليوم</span><span>· ${int(b.openNow)} داخل الآن</span><span>· كاش متوقع ${money(b.today.cashExpected)}</span></div>
        <div class="col" style="gap:5px">${b.period.depts.filter((x) => x.gross > 0).map((x) => html`<div class="row xs"><span style="width:86px">${deptChip(x.code)}</span><div class="bar grow"><i style="width:${(x.gross / maxG) * 100}%;background:${dept(x.code).color}"></i></div><span class="num" style="width:74px;text-align:end">${money(x.gross, 0)}</span></div>`)}</div>
        <div class="row wrap" style="gap:6px">
          ${b.alerts.stock ? html`<span class="badge bad">${icon('box', 'sm')} ${b.alerts.stock} صنف حرج</span>` : ''}
          ${b.alerts.camera ? html`<span class="badge warn">${icon('camera', 'sm')} ${b.alerts.camera} فرق كاميرا</span>` : ''}
          ${b.alerts.cash ? html`<span class="badge bad">${icon('cash', 'sm')} فرق صندوق</span>` : ''}
          ${!b.alerts.stock && !b.alerts.camera && !b.alerts.cash ? html`<span class="badge good">${icon('check', 'sm')} لا تنبيهات</span>` : ''}
        </div>
      </div>`)}</div>

      <div class="grid g3 mt">
        <div class="card span2"><div class="card-h"><h3>الإيراد اليومي لكل فرع</h3><span class="grow"></span><div class="legend">${d.branches.map((b) => html`<span><i class="dot" style="background:${b.color}"></i>${b.short_name || b.name}</span>`)}</div></div>
          <div class="card-b">${days > 1 ? lines(d.branches, maxDay) : empty('لا توجد بيانات')}</div></div>
        <div class="card"><div class="card-h"><h3>ترتيب الفروع حسب صافي الربح</h3></div><div class="card-b col">
          ${ranked.map((b, i) => html`<div class="row"><span class="rank" style="${i === 0 ? 'background:var(--gold);color:#1B1405' : ''}">${i + 1}</span><div class="grow"><b class="small">${b.name}</b><div class="bar mt-s"><i style="width:${Math.max(2, (Math.max(0, b.period.net) / Math.max(1, ranked[0].period.net)) * 100)}%;background:${b.color}"></i></div></div><b class="num small ${b.period.net < 0 ? 'c-bad' : ''}">${money(b.period.net, 0)}</b></div>`)}
          <div class="xs muted">كل فرع معزول تماماً: موظفوه، عملاؤه، مخزونه، فواتيره وكاميراته لا تظهر لموظفي الفروع الأخرى. أنت فقط ترى الصورة الكاملة.</div>
        </div></div>
      </div>`);
  }
  const lines = (branches, max) => {
    const W = 700, H = 200;
    const n = branches[0].series.length;
    const path = (b) => b.series.map((s, i) => `${i ? 'L' : 'M'}${(W - (i / (n - 1)) * W).toFixed(1)} ${(H - 18 - (s.total / max) * (H - 30)).toFixed(1)}`).join(' ');
    const labels = branches[0].series.map((s, i) => (i % Math.ceil(n / 8) === 0 ? `<text x="${W - (i / (n - 1)) * W}" y="${H - 2}" text-anchor="middle">${fdateShort(s.date)}</text>` : '')).join('');
    return html`<div class="chart">${raw(`<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="height:${H}px">${[0.25, 0.5, 0.75, 1].map((g) => `<line x1="0" x2="${W}" y1="${H - 18 - (H - 30) * g}" y2="${H - 18 - (H - 30) * g}" stroke="var(--line)" stroke-dasharray="3 4"/>`).join('')}${branches.map((b) => `<path d="${path(b)}" fill="none" stroke="${b.color}" stroke-width="2.4" vector-effect="non-scaling-stroke"/>`).join('')}${labels}</svg>`)}</div>`;
  };
  on(el, 'click', '[data-open]', (e, b) => { setBranch(b.dataset.open); location.hash = '#/'; location.reload(); });
  bindRange(el, (f, t) => { from = f; to = t; load(); });
  await load();
}
