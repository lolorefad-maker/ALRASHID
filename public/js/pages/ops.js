// Operations: department targets, worker commissions, outbound webhooks, system health
import { api, html, icon, $, on, can, table, fdt, money, int, pct, qs, setQs, today, addDays, modal, toast, errToast, confirmBox, empty, esc } from '../lib.js';

const TABS = [
  ['targets', 'الأهداف', 'trend', () => can('dashboard.view') || can('reports.view') || can('dept.view')],
  ['commissions', 'عمولات العمال', 'cash', () => can('payroll.manage') || can('hr.manage')],
  ['webhooks', 'الربط الخارجي', 'hub', () => can('apikeys.manage') || can('settings.manage')],
  ['health', 'صحة النظام', 'gauge', () => can('settings.manage') || can('backup.manage')],
];
const bar = (p, color = 'var(--gold)') => html`<div style="height:8px;border-radius:8px;background:var(--line);overflow:hidden;min-width:90px"><div style="height:100%;width:${Math.min(100, Math.max(0, p || 0))}%;background:${color};transition:width .6s"></div></div>`;

export default async function (el, _, { setSub }) {
  const tabs = TABS.filter((t) => t[3]());
  let tab = tabs.some((t) => t[0] === qs().tab) ? qs().tab : tabs[0]?.[0];
  let from = qs().from || addDays(today(), -29), to = qs().to || today(), date = qs().date || today();
  const head = () => html`<div class="tabs">${tabs.map(([k, l, i]) => html`<a href="javascript:void 0" data-tab="${k}" class="${tab === k ? 'on' : ''}">${icon(i, 'sm')} ${l}</a>`)}</div>`;

  async function load() {
    setQs({ tab });
    try {
      if (tab === 'targets') return targets(await api('/ops/targets?date=' + date));
      if (tab === 'commissions') return commissions(await api(`/ops/commissions?from=${from}&to=${to}`));
      if (tab === 'webhooks') return webhooks(await api('/webhooks'));
      if (tab === 'health') return health(await api('/ops/health'));
    } catch (e) { errToast(e); }
  }

  let T;
  function targets(r) {
    T = r;
    const t = r.total;
    setSub(`اليوم ${money(t.today)} من ${money(t.daily_target)} د.أ`);
    el.innerHTML = String(html`${head()}
      <div class="row mb wrap"><input type="date" class="input" style="width:170px" id="d" value="${date}"><span class="grow"></span>
        ${can('settings.manage') ? html`<button class="btn" data-settargets>${icon('edit', 'sm')} تعديل الأهداف</button>` : ''}</div>
      <div class="grid g3 mb">
        <div class="card kpi hero"><div class="lbl">${icon('trend', 'sm')} إنجاز اليوم</div><div class="val">${t.daily_target ? pct((t.today / t.daily_target) * 100) : '—'}</div><div class="delta">${money(t.today)} / ${money(t.daily_target)} د.أ</div></div>
        <div class="card kpi"><div class="lbl">الشهر حتى الآن</div><div class="val">${money(t.month)}<small>د.أ</small></div><div class="delta muted">الهدف ${money(t.month_target)}</div></div>
        <div class="card kpi"><div class="lbl">توقع نهاية الشهر</div><div class="val ${t.month_target && t.forecast >= t.month_target ? 'c-good' : t.month_target ? 'c-warn' : ''}">${money(t.forecast)}<small>د.أ</small></div><div class="delta muted">على وتيرة البيع الحالية</div></div>
      </div>
      ${!t.daily_target ? html`<div class="alert alert-info mb small"><span class="ic-box">${icon('info', 'sm')}</span><div>لم تُحدد أهداف بعد — اضغط "تعديل الأهداف" وحدد هدف مبيعات يومي لكل قسم.</div></div>` : ''}
      <div class="card">${table([
        { label: 'القسم', render: (x) => html`<span class="dept-chip" style="--dc:${x.color}">${x.name}</span>` },
        { label: 'اليوم', render: (x) => html`<div class="row" style="gap:8px">${bar(x.today_pct, x.color)}<span class="num small">${money(x.today)} / ${money(x.daily_target)}</span></div>` },
        { label: 'الشهر', render: (x) => html`<div class="row" style="gap:8px">${bar(x.month_pct, x.color)}<span class="num small">${x.month_pct == null ? '—' : pct(x.month_pct)}</span></div>` },
        { label: 'التوقع', n: 1, render: (x) => html`<span class="num">${money(x.forecast)}</span> ${x.on_track == null ? '' : x.on_track ? html`<span class="badge good">على المسار</span>` : html`<span class="badge warn">متأخر</span>`}` },
      ], r.rows)}</div>`);
  }

  let C;
  function commissions(r) {
    C = r;
    setSub(`إجمالي العمولات ${money(r.total)} د.أ`);
    el.innerHTML = String(html`${head()}
      <div class="row mb wrap"><input type="date" class="input" style="width:160px" id="f" value="${from}"><input type="date" class="input" style="width:160px" id="t" value="${to}"><span class="grow"></span>
        ${can('payroll.manage') ? html`<button class="btn" data-setrates>${icon('edit', 'sm')} نسب العمولة</button>` : ''}</div>
      <div class="alert alert-info mb small"><span class="ic-box">${icon('info', 'sm')}</span><div>العمولة = نسبة القسم × قيمة الخدمات والأجور المسجّلة باسم العامل على الفواتير الصادرة (الفواتير الملغاة لا تُحسب). ${Object.keys(r.rates).length ? 'النسب: ' + Object.entries(r.rates).map(([d, p]) => `${d} ${p}%`).join(' · ') : 'لم تُحدد نسب بعد.'}</div></div>
      <div class="card">${table([
        { label: 'العامل', render: (w) => html`<b>${w.name}</b><div class="xs muted">${w.lines.map((l) => `${l.dept}: ${l.jobs} شغلة × ${l.pct}%`).join(' · ')}</div>` },
        { label: 'الشغلات', n: 1, render: (w) => int(w.jobs) },
        { label: 'المبيعات', n: 1, render: (w) => money(w.sales) },
        { label: 'العمولة', n: 1, render: (w) => html`<b class="num">${money(w.commission, 3)}</b>` },
      ], r.rows, { emptyText: 'لا يوجد شغل مسجّل باسم عمال في هذه الفترة', foot: html`<td colspan="3"><b>الإجمالي</b></td><td class="n"><b>${money(r.total, 3)}</b></td>` })}</div>`);
  }

  function webhooks(r) {
    setSub(`${r.rows.length} ربط`);
    el.innerHTML = String(html`${head()}
      <div class="row mb"><span class="grow small muted">أرسل أحداث النظام لحظياً لأي نظام آخر (محاسبة، CRM، أدوات تسويق، Zapier/Make). كل طلب موقّع بـ HMAC-SHA256 في الترويسة <span class="ltr">X-Rashed-Signature</span> ويُعاد تلقائياً عند الفشل.</span>
        <button class="btn primary" data-newhook>${icon('plus', 'sm')} ربط جديد</button></div>
      <div class="card mb">${table([
        { label: 'الاسم', render: (w) => html`<b>${w.name}</b><div class="xs muted ltr">${w.url}</div>` },
        { label: 'الأحداث', render: (w) => html`${w.events.map((e) => html`<span class="badge">${r.events[e] || e}</span> `)}` },
        { label: 'التسليم', render: (w) => html`<span class="c-good">${w.sent} ناجح</span>${w.failing ? html` · <span class="c-bad">${w.failing} متعثر</span>` : ''}` },
        { label: '', render: (w) => html`<div class="row" style="gap:4px"><button class="btn xs" data-test="${w.id}">اختبار</button><button class="btn xs" data-hon="${w.id}" data-on="${w.active ? 0 : 1}">${w.active ? 'إيقاف' : 'تفعيل'}</button><button class="btn xs danger" data-hdel="${w.id}">${icon('trash', 'sm')}</button></div>` },
      ], r.rows, { emptyText: 'لا يوجد ربط بعد' })}</div>
      <div class="card"><div class="pad"><h3 style="margin:0;font-size:15px">آخر عمليات التسليم</h3></div>${table([
        { label: 'الوقت', render: (d) => fdt(d.created_at) },
        { label: 'الحدث', render: (d) => r.events[d.event] || d.event },
        { label: 'الحالة', render: (d) => html`<span class="badge ${d.status === 'sent' ? 'good' : d.status === 'failed' ? 'bad' : 'warn'}">${{ sent: 'وصل', failed: 'فشل', retry: 'إعادة', pending: 'قيد الإرسال' }[d.status] || d.status}</span> ${d.code ? html`<span class="xs muted">${d.code}</span>` : ''}${d.error ? html`<div class="xs c-bad">${d.error}</div>` : ''}` },
        { label: 'محاولات', n: 1, render: (d) => d.attempts },
      ], r.deliveries, { emptyText: 'لا توجد عمليات بعد' })}</div>`);
  }

  function health(h) {
    setSub(h.ok ? 'كل الأنظمة تعمل' : 'يوجد ما يحتاج انتباهك');
    el.innerHTML = String(html`${head()}
      <div class="grid g4 mb">
        <div class="card kpi ${h.ok ? 'hero' : ''}"><div class="lbl">${icon('gauge', 'sm')} الحالة</div><div class="val">${h.ok ? 'سليم' : 'تنبيه'}</div><div class="delta">${h.demo ? 'وضع العرض' : 'تشغيل حقيقي'}</div></div>
        <div class="card kpi"><div class="lbl">مدة التشغيل</div><div class="val">${h.uptime_min < 60 ? h.uptime_min + ' د' : Math.round(h.uptime_min / 60) + ' س'}</div><div class="delta muted">Node ${h.node}</div></div>
        <div class="card kpi"><div class="lbl">الذاكرة</div><div class="val">${h.memory_mb}<small>MB</small></div></div>
        <div class="card kpi"><div class="lbl">البيانات</div><div class="val" style="font-size:18px">${int(h.counts.invoices)} فاتورة</div><div class="delta muted">${int(h.counts.customers)} عميل · ${int(h.counts.vehicles)} سيارة · ${h.counts.users} مستخدم</div></div>
      </div>
      <div class="card">${h.checks.map((c) => html`<div class="row pad" style="border-bottom:1px solid var(--line)"><span class="badge ${c.ok ? 'good' : 'bad'}">${c.ok ? '✓' : '!'}</span><b class="grow">${c.label}</b><span class="small muted">${c.detail}</span></div>`)}</div>`);
  }

  on(el, 'click', '[data-tab]', (e, a) => { tab = a.dataset.tab; load(); });
  on(el, 'change', '#d', (e) => { date = e.target.value; load(); });
  on(el, 'change', '#f', (e) => { from = e.target.value; load(); });
  on(el, 'change', '#t', (e) => { to = e.target.value; load(); });
  const ratesModal = (title, rows, key, url, hint) => {
    const m = modal({
      title,
      body: html`<form class="form cols2" id="rf">${rows.map((x) => html`<label class="field"><span>${x.name}</span><input class="input" name="${x.dept}" inputmode="decimal" value="${x[key] || ''}" placeholder="0"></label>`)}</form><small class="muted">${hint}</small>`,
      footer: html`<button class="btn primary" data-go>حفظ</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    on(m.el, 'click', '[data-go]', async () => {
      const body = Object.fromEntries([...$('#rf', m.el).elements].map((i) => [i.name, i.value]));
      try { await api(url, { method: 'PUT', body }); m.close(); toast('تم الحفظ'); load(); } catch (err) { errToast(err); }
    });
  };
  on(el, 'click', '[data-settargets]', () => ratesModal('الهدف اليومي لكل قسم (د.أ)', T.rows, 'daily_target', '/ops/targets', 'هدف الشهر = الهدف اليومي × أيام الشهر.'));
  on(el, 'click', '[data-setrates]', async () => {
    const depts = (await api('/ops/targets')).rows.map((x) => ({ dept: x.dept, name: x.name, pct: C.rates[x.dept] }));
    ratesModal('نسبة عمولة العامل لكل قسم (%)', depts, 'pct', '/ops/commissions', 'من 0 إلى 50%. تُحسب على الخدمات والأجور فقط (ليس المنتجات).');
  });
  on(el, 'click', '[data-newhook]', async () => {
    const { events } = await api('/webhooks');
    const m = modal({
      title: 'ربط خارجي جديد (Webhook)',
      body: html`<form class="form" id="wf"><label class="field"><span>الاسم</span><input class="input" name="name" placeholder="مثلاً: نظام المحاسبة"></label>
        <label class="field"><span>الرابط (https)</span><input class="input ltr" name="url" placeholder="https://example.com/hooks/rashed"></label>
        <div class="field"><span>الأحداث</span>${Object.entries(events).filter(([k]) => k !== 'ping').map(([k, v]) => html`<label class="row small"><input type="checkbox" value="${k}" checked> ${v} <span class="xs muted ltr">${k}</span></label>`)}</div></form>`,
      footer: html`<button class="btn primary" data-go>إنشاء</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    on(m.el, 'click', '[data-go]', async () => {
      const f = $('#wf', m.el);
      try {
        const r = await api('/webhooks', { method: 'POST', body: { name: f.name.value, url: f.url.value, events: [...f.querySelectorAll('input[type=checkbox]:checked')].map((c) => c.value) } });
        m.close();
        modal({ title: 'احفظ مفتاح التوقيع', body: html`<p class="small">هذا المفتاح يظهر مرة واحدة فقط. استخدمه في النظام الآخر للتحقق من التوقيع:</p><pre class="ltr" style="user-select:all;white-space:pre-wrap;word-break:break-all;background:var(--bg2,#f4f6fa);padding:10px;border-radius:8px">${r.secret}</pre>
          <p class="xs muted ltr">signature = "sha256=" + HMAC_SHA256(secret, timestamp + "." + body)</p>`, footer: html`<button class="btn primary" data-close>تم</button>` });
        load();
      } catch (err) { errToast(err); }
    });
  });
  on(el, 'click', '[data-test]', async (e, b) => { b.disabled = true; try { const d = await api(`/webhooks/${b.dataset.test}/test`, { method: 'POST' }); toast(d.status === 'sent' ? `وصل ✓ (HTTP ${d.code})` : `لم يصل: ${d.error}`, d.status === 'sent' ? 'ok' : 'err'); load(); } catch (err) { errToast(err); } });
  on(el, 'click', '[data-hon]', async (e, b) => { try { await api('/webhooks/' + b.dataset.hon, { method: 'PUT', body: { active: b.dataset.on === '1' } }); load(); } catch (err) { errToast(err); } });
  on(el, 'click', '[data-hdel]', async (e, b) => { if (!(await confirmBox('حذف هذا الربط وسجل تسليماته؟', { danger: true, ok: 'حذف' }))) return; try { await api('/webhooks/' + b.dataset.hdel, { method: 'DELETE' }); load(); } catch (err) { errToast(err); } });
  if (!tab) { el.innerHTML = String(empty('لا تملك صلاحية على هذه الصفحة')); return; }
  await load();
}
