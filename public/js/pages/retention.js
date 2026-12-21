// Customer Retention & Loyalty (إدارة عودة الزبائن): KPIs, customer tiers, approval queue, reminders, channels / CAC, settings, duplicates
import { api, html, icon, $, $$, on, can, table, bindRows, fdt, fdate, money, int, pct, qs, setQs, today, addDays, modal, toast, errToast, confirmBox, formData, barChart, empty } from '../lib.js';

const TABS = [
  ['dash', 'المؤشرات', 'chart'], ['customers', 'العملاء والتصنيف', 'users'], ['approvals', 'بانتظار موافقتك', 'check'],
  ['reminders', 'التذكيرات الذكية', 'clock'], ['channels', 'مصادر الزبائن والإعلان', 'megaphone'], ['dups', 'ملفات مكررة', 'copy'], ['settings', 'الإعدادات', 'settings'],
];
const SEG_COLOR = { new: '#60a5fa', repeat: '#a78bfa', loyal: '#34d399', vip: 'var(--gold)', at_risk: '#f59e0b', lapsed: '#ef4444', complaint: '#f43f5e' };
const segBadge = (meta, s) => html`<span class="badge" style="border-color:${SEG_COLOR[s] || 'var(--line)'};color:${SEG_COLOR[s] || 'inherit'}">${meta.segments[s] || s}</span>`;
const STATUS = { queued: 'أُرسلت للموافقة', sent: 'أُرسلت', holdout: 'مجموعة مقارنة (لم تُرسل)', skipped: 'لم تُرسل', rejected: 'رُفضت', planned: 'مخطط' };

export default async function (el, _, { setSub }) {
  const tabs = TABS.filter(([k]) => (k === 'approvals' ? can('marketing.approve') || can('retention.view') : k === 'settings' ? can('retention.view') : k === 'dups' ? can('customers.manage') : can('retention.view')));
  let tab = qs().tab || (can('retention.view') ? 'dash' : 'approvals');
  let to = qs().to || today(), from = qs().from || addDays(to, -29);
  const meta = await api('/retention/meta');
  const head = () => html`<div class="tabs">${tabs.map(([k, l, i]) => html`<a href="javascript:void 0" data-tab="${k}" class="${tab === k ? 'on' : ''}">${icon(i, 'sm')} ${l}<span data-badge="${k}"></span></a>`)}</div>`;
  const range = () => html`<div class="row mb wrap"><input type="date" class="input" style="width:160px" id="rf" value="${from}"><input type="date" class="input" style="width:160px" id="rt" value="${to}"><span class="grow"></span></div>`;

  let root = el;
  async function load() {
    root = document.createElement('div'); el.replaceChildren(root);
    setQs({ tab, from: tab === 'dash' || tab === 'channels' ? from : '', to: tab === 'dash' || tab === 'channels' ? to : '' });
    root.innerHTML = String(html`${head()}<div class="muted small">…</div>`);
    try {
      if (tab === 'dash') return dash(await api(`/retention/dashboard?from=${from}&to=${to}`));
      if (tab === 'customers') return customers();
      if (tab === 'approvals') return approvals(await api('/retention/approvals'));
      if (tab === 'reminders') return reminders();
      if (tab === 'channels') return channels(await api(`/retention/dashboard?from=${from}&to=${to}`), await api('/retention/spend'));
      if (tab === 'dups') return dups(await api('/retention/duplicates'));
      if (tab === 'settings') return settingsTab(await api('/retention/settings'));
    } catch (e) { errToast(e); }
  }
  const kpi = (lbl, val, sub = '', cls = '') => html`<div class="card kpi ${cls}"><div class="lbl">${lbl}</div><div class="val">${val}</div><div class="delta muted">${sub}</div></div>`;

  function dash(d) {
    setSub(`${int(d.active)} زبون له زيارات · ${int(d.messages.waiting)} رسالة بانتظار موافقتك`);
    const r = d.reminders;
    const lift = r.rate != null && r.holdout_rate != null ? Math.round((r.rate - r.holdout_rate) * 10) / 10 : null;
    root.innerHTML = String(html`${head()}${range()}
      <div class="grid g4 mb">
        ${kpi(html`${icon('users', 'sm')} زبائن جدد`, int(d.new_customers), 'أول فاتورة خلال الفترة', 'hero')}
        ${kpi('زبائن عائدون', int(d.returning_customers), 'زاروا سابقاً ورجعوا بالفترة')}
        ${kpi('إيراد الزبائن العائدين', money(d.revenue_returning) + ' د.أ', d.revenue_returning_pct == null ? '' : pct(d.revenue_returning_pct) + ' من الإيراد')}
        ${kpi('معدل الانقطاع (Churn)', d.churn.rate == null ? '—' : pct(d.churn.rate), d.churn.base ? `${int(d.churn.churned)} من ${int(d.churn.base)} لم يرجعوا خلال 90 يوم` : 'يحتاج 3 أشهر بيانات', d.churn.rate > 30 ? 'c-bad' : '')}
      </div>
      <div class="grid g4 mb">
        ${[30, 60, 90].map((n) => kpi(`نسبة العودة خلال ${n} يوم`, d.retention[n].rate == null ? '—' : pct(d.retention[n].rate), d.retention[n].cohort ? `${int(d.retention[n].returned)} من ${int(d.retention[n].cohort)}` : 'لا بيانات كافية بعد'))}
        ${kpi('متوسط الفاتورة', money(d.avg_ticket) + ' د.أ', `متوسط الزيارات/زبون (سنة): ${d.visits_per_customer}`)}
      </div>
      <div class="grid g4 mb">
        ${kpi('قيمة الزبون المتوقعة CLV', money(d.clv_avg) + ' د.أ', 'إيراد 3 سنوات متوقع (مع احتمال الانقطاع)')}
        ${kpi('رسائل المتابعة', int(d.messages.total), `${int(d.messages.sent)} أُرسلت · ${int(d.messages.waiting)} بانتظار الموافقة`)}
        ${kpi('زيارات بعد التذكير', int(r.converted), r.sent ? `${pct(r.rate)} من ${int(r.sent)} تذكير · ${money(r.revenue)} د.أ` : 'لا تذكيرات مرسلة بعد')}
        ${kpi('أثر التذكيرات (مقارنة)', lift == null ? '—' : (lift > 0 ? '+' : '') + lift + ' نقطة', r.holdout ? `عادوا: مع تذكير ${pct(r.rate)} · بدون ${pct(r.holdout_rate)} (${int(r.holdout)} زبون)` : `${d.settings.holdout_pct}% مجموعة مقارنة لا تُراسل`, lift > 0 ? 'c-good' : '')}
      </div>
      <div class="grid g3 mb">
        <div class="card pad"><h3 class="mb" style="font-size:15px">تصنيف الزبائن</h3>${barChart(Object.entries(d.segments).map(([k, v]) => ({ label: meta.segments[k], value: v })), { height: 170, showValues: true })}</div>
        <div class="card pad"><h3 class="mb" style="font-size:15px">المكافآت</h3>
          <div class="col small" style="gap:8px"><div class="row"><span class="grow">نقاط مُستبدلة</span><b>${int(d.rewards.points_redeemed)}</b></div>
          <div class="row"><span class="grow">تكلفتها</span><b>${money(d.rewards.cost)} د.أ</b></div>
          <div class="row"><span class="grow">زبائن استبدلوا</span><b>${int(d.rewards.customers)}</b></div>
          <div class="row"><span class="grow">إنفاقهم بالفترة</span><b class="c-good">${money(d.rewards.revenue_from_them)} د.أ</b></div>
          <div class="row"><span class="grow">نقاط مكافآت (إحالة/تقييم/زيارات)</span><b>${int(d.rewards.bonus_points)}</b></div></div></div>
        <div class="card pad"><h3 class="mb" style="font-size:15px">موافقات الرسائل</h3>
          <div class="col small" style="gap:8px"><div class="row"><span class="grow">موافقون على التذكيرات</span><b class="c-good">${int(d.consent.yes)}</b></div>
          <div class="row"><span class="grow">رافضون</span><b>${int(d.consent.no)}</b></div><div class="row"><span class="grow">لم يُسألوا بعد</span><b class="${d.consent.unknown ? 'c-warn' : ''}">${int(d.consent.unknown)}</b></div>
          <div class="xs muted">لا تُرسل أي رسالة تذكير أو عرض لزبون لم يوافق. الاستقبال يسأل مرة واحدة عند أول زيارة.</div></div></div>
      </div>
      <div class="card pad"><h3 class="mb" style="font-size:15px">التذكيرات حسب النوع</h3>${table([
        { label: 'النوع', render: (x) => x.label }, { label: 'أُرسلت', n: 1, render: (x) => int(x.sent) }, { label: 'رجعوا', n: 1, render: (x) => int(x.converted) },
        { label: 'النسبة', n: 1, render: (x) => (x.sent ? pct((x.converted / x.sent) * 100) : '—') }], r.by_rule)}</div>`);
  }

  async function customers() {
    const q = qs();
    const seg = q.segment || '', sort = q.sort || 'spent', search = q.q || '';
    const res = await api(`/retention/customers?segment=${seg}&sort=${sort}&q=${encodeURIComponent(search)}`);
    setSub(`${int(res.total)} زبون`);
    root.innerHTML = String(html`${head()}
      <div class="row mb wrap"><label class="search" style="width:240px">${icon('search', 'sm')}<input id="cq" placeholder="اسم، رقم أو لوحة" value="${search}"></label>
        <select class="input" style="width:180px" id="cseg"><option value="">كل التصنيفات</option>${Object.entries(meta.segments).map(([k, v]) => html`<option value="${k}" ${k === seg ? 'selected' : ''}>${v}</option>`)}</select>
        <select class="input" style="width:170px" id="csort">${[['spent', 'الأعلى إنفاقاً'], ['clv', 'الأعلى قيمة متوقعة'], ['recent', 'الأحدث زيارة'], ['risk', 'الأطول غياباً']].map(([k, v]) => html`<option value="${k}" ${k === sort ? 'selected' : ''}>${v}</option>`)}</select></div>
      <div class="card">${table([
        { label: 'الزبون', render: (p) => html`<b>${p.name}</b><div class="xs muted ltr">${p.phone || ''}</div><div class="xs muted">${p.vehicles.map((v) => [v.make, v.model].filter(Boolean).join(' ') || v.plate).join('، ')}</div>` },
        { label: 'التصنيف', render: (p) => segBadge(meta, p.segment) },
        { label: 'الزيارات', n: 1, render: (p) => int(p.visits) },
        { label: 'الإنفاق', n: 1, render: (p) => money(p.spent) },
        { label: 'كل كم يوم', n: 1, render: (p) => (p.avg_gap_days ? Math.round(p.avg_gap_days) : '—') },
        { label: 'آخر زيارة', render: (p) => html`${p.last_visit ? fdate(p.last_visit) : '—'}<div class="xs muted">${p.days_since != null ? `قبل ${p.days_since} يوم` : ''}</div>` },
        { label: 'الزيارة المتوقعة', render: (p) => (p.next_visit ? fdate(p.next_visit) : '—') },
        { label: 'CLV', n: 1, render: (p) => money(p.clv) },
        { label: 'المصدر / الموافقة', render: (p) => html`<span class="xs">${meta.sources[p.source] || '—'}</span><div class="xs ${p.consent_reminders === 1 ? 'c-good' : 'muted'}">${p.no_messages ? 'أوقف الرسائل' : p.consent_reminders === 1 ? 'موافق ✓' : p.consent_reminders === 0 ? 'رافض' : 'لم يُسأل'}</div>` },
      ], res.rows, { onRow: true, emptyText: 'لا يوجد زبائن بهذا التصنيف' })}</div>`);
    bindRows(root, res.rows, (p) => profileModal(p.id));
    const go = () => { setQs({ segment: $('#cseg', el).value, sort: $('#csort', el).value, q: $('#cq', el).value.trim() }); load(); };
    $('#cseg', el).onchange = go; $('#csort', el).onchange = go;
    $('#cq', el).onkeydown = (e) => e.key === 'Enter' && go();
  }

  async function profileModal(id) {
    try {
      const p = await api('/retention/customers/' + id);
      const m = modal({
        title: p.name, size: 'wide',
        body: html`<div class="row wrap mb" style="gap:8px">${segBadge(meta, p.segment)}<span class="badge">${int(p.points)} نقطة</span><span class="badge">${meta.sources[p.source] || 'المصدر غير مسجل'}</span>
            <span class="badge ${p.consent_reminders === 1 ? 'good' : ''}">${p.no_messages ? 'أوقف الرسائل' : p.consent_reminders === 1 ? 'موافق على التذكيرات' : p.consent_reminders === 0 ? 'رفض التذكيرات' : 'لم يُسأل عن الرسائل'}${p.consent_at ? ` · ${fdate(p.consent_at)}` : ''}</span></div>
          <div class="grid g4 mb">${kpi('الزيارات', int(p.visits), `${int(p.invoices)} فاتورة`)}${kpi('الإنفاق', p.spent == null ? '—' : money(p.spent) + ' د.أ', p.profit == null ? '' : `ربح ${money(p.profit)}`)}${kpi('كل كم يوم', p.avg_gap_days ? Math.round(p.avg_gap_days) : '—', p.next_visit ? `المتوقعة ${fdate(p.next_visit)}` : '')}${kpi('القيمة المتوقعة', p.clv == null ? '—' : money(p.clv) + ' د.أ', '3 سنوات مع احتمال الانقطاع')}</div>
          <div class="grid g2">
            <div class="card pad"><h3 class="mb" style="font-size:14px">الخدمات حسب القسم</h3>${table([{ label: 'القسم', render: (s) => s.dept }, { label: 'المرات', n: 1, render: (s) => int(s.count) }, { label: 'آخر مرة', render: (s) => html`${fdate(s.last)}<div class="xs muted">${s.last_desc}</div>` }], p.services)}</div>
            <div class="card pad"><h3 class="mb" style="font-size:14px">المواعيد القادمة المتوقعة</h3>${table([{ label: 'النوع', render: (d) => meta.rules[d.rule] }, { label: 'الموعد', render: (d) => fdate(d.target || d.due) }, { label: 'السبب', render: (d) => html`<span class="xs">${d.why}</span>` }], p.due, { emptyText: 'لا شيء مستحق' })}
              <div class="xs muted mt">السيارات: ${p.vehicles.map((v) => `${[v.make, v.model].filter(Boolean).join(' ')} ${v.plate}${v.odometer ? ` (${int(v.odometer)} كم)` : ''}`).join(' · ') || '—'}</div></div>
          </div>
          <div class="card pad mt"><h3 class="mb" style="font-size:14px">سجل التواصل</h3>${table([{ label: 'النوع', render: (x) => meta.rules[x.rule] }, { label: 'الحالة', render: (x) => html`${STATUS[x.status] || x.status}${x.reason ? html`<div class="xs muted">${x.reason}</div>` : ''}` }, { label: 'التاريخ', render: (x) => fdt(x.created_at) }, { label: 'رجع؟', render: (x) => (x.converted_at ? html`<span class="c-good">✓ ${fdate(x.converted_at)}</span>` : '—') }], p.reminders, { emptyText: 'لا تواصل بعد' })}</div>`,
        footer: html`${can('customers.manage') ? html`<button class="btn" data-consent="1">${icon('check', 'sm')} موافق على الرسائل</button><button class="btn ghost" data-consent="0">لا يرغب بالرسائل</button>` : ''}<a class="btn ghost" href="#/customer/${p.id}" data-close>ملف العميل الكامل</a>`,
      });
      on(m.el, 'click', '[data-consent]', async (e, b) => {
        const yes = b.dataset.consent === '1';
        try { await api(`/customers/${id}/consent`, { method: 'POST', body: { consent_reminders: yes, consent_offers: yes } }); toast('تم تسجيل موافقة الزبون'); m.close(); } catch (err) { errToast(err); }
      });
    } catch (e) { errToast(e); }
  }

  function approvals(rows) {
    setSub(`${int(rows.length)} رسالة بانتظار موافقتك`);
    const approver = can('marketing.approve');
    root.innerHTML = String(html`${head()}
      <div class="alert alert-info mb small"><span class="ic-box">${icon('shield', 'sm')}</span><div class="grow">لا تخرج أي رسالة تذكير أو عرض لزبون قبل موافقتك. تقدر تعدّل النص قبل الإرسال أو ترفضه. ${approver ? '' : 'صلاحية الاعتماد لصاحب المشروع فقط.'}</div></div>
      ${rows.length && approver ? html`<div class="row mb wrap"><label class="row" style="gap:6px"><input type="checkbox" id="all" checked> تحديد الكل</label><span class="grow"></span>
        <button class="btn gold" data-bulk="approve">${icon('check', 'sm')} اعتماد المحدد</button><button class="btn ghost" data-bulk="reject">رفض المحدد</button></div>` : ''}
      <div class="col" style="gap:10px">${rows.length ? rows.map((m) => html`<div class="card pad">
        <div class="row wrap" style="gap:8px">${approver ? html`<input type="checkbox" data-id="${m.id}" checked>` : ''}<b>${m.customer_name || m.phone}</b>${m.segment ? segBadge(meta, m.segment) : ''}<span class="badge">${meta.rules[m.rule] || m.kind}</span><span class="grow"></span><span class="xs muted">${fdt(m.created_at)}</span></div>
        <div class="small mt" style="white-space:pre-wrap;line-height:1.8" data-body="${m.id}">${m.body}</div>
        ${approver ? html`<div class="row mt" style="gap:6px"><button class="btn xs gold" data-one="approve" data-mid="${m.id}">اعتماد وإرسال</button><button class="btn xs" data-edit="${m.id}">تعديل النص</button><button class="btn xs ghost" data-one="reject" data-mid="${m.id}">رفض</button></div>` : ''}
      </div>`) : empty('لا توجد رسائل بانتظار الموافقة', 'check')}</div>`);
    const send = async (ids, action, body) => {
      try { const r = await api('/retention/approvals', { method: 'POST', body: { ids, action, body } }); toast(`${action === 'approve' ? 'اعتُمدت' : 'رُفضت'} ${r.done} رسالة`); load(); } catch (e) { errToast(e); }
    };
    on(root, 'click', '[data-one]', (e, b) => send([Number(b.dataset.mid)], b.dataset.one));
    on(root, 'click', '[data-bulk]', (e, b) => { const ids = $$('[data-id]', el).filter((x) => x.checked).map((x) => Number(x.dataset.id)); if (ids.length) send(ids, b.dataset.bulk); });
    $('#all', el)?.addEventListener('change', (e) => $$('[data-id]', el).forEach((x) => (x.checked = e.target.checked)));
    on(root, 'click', '[data-edit]', (e, b) => {
      const id = Number(b.dataset.edit), cur = rows.find((x) => x.id === id).body;
      const mm = modal({ title: 'تعديل نص الرسالة', body: html`<textarea class="input" id="tb" rows="7">${cur}</textarea>`, footer: html`<button class="btn gold" data-ok>اعتماد وإرسال</button><button class="btn ghost" data-close>إلغاء</button>` });
      $('[data-ok]', mm.el).onclick = () => { mm.close(); send([id], 'approve', $('#tb', mm.el).value); };
    });
  }

  async function reminders() {
    const s = (await api('/retention/settings')).settings;
    root.innerHTML = String(html`${head()}
      <div class="grid g2 mb">${Object.entries(s.rules).map(([k, r]) => html`<div class="card pad"><div class="row"><b class="grow">${meta.rules[k]}</b><span class="badge ${r.enabled ? 'good' : ''}">${r.enabled ? 'فعّال' : 'متوقف'}</span></div>
        <div class="small muted mt">${k === 'oil' ? 'حسب موعد/عداد الزيت المسجل عند آخر تغيير' : k === 'winback' ? 'للزبائن المعرضين للانقطاع والمنقطعين — مرة واحدة لكل غياب' : r.personal ? `حسب معدّل الزبون الشخصي (بين ${r.min_days} و${r.max_days} يوم)، وإلا كل ${r.interval_days} يوم` : `كل ${r.interval_days} يوم من آخر خدمة`}</div>
        <div class="xs mt" style="white-space:pre-wrap;opacity:.8">${r.template}</div></div>`)}</div>
      <div class="card pad mb"><div class="row wrap" style="gap:8px"><div class="grow small">يعمل المحرك تلقائياً كل يوم الساعة 10:10: يحدّث التصنيفات، يجهّز التذكيرات المستحقة، ويضعها <b>بانتظار موافقتك</b>. يحترم الموافقة، ولا يراسل الزبون أكثر من مرة كل ${s.min_gap_days} أيام ولا أكثر من ${s.max_per_month} رسائل بالشهر، ويستثني ${s.holdout_pct}% كمجموعة مقارنة لقياس الأثر الحقيقي.</div>
        <button class="btn" data-run="dry">${icon('eye', 'sm')} معاينة ما سيُجهّز اليوم</button>${can('marketing.approve') || can('settings.manage') ? html`<button class="btn gold" data-run="real">${icon('send', 'sm')} تجهيز الآن للموافقة</button>` : ''}</div></div>
      <div id="out"></div>`);
    on(root, 'click', '[data-run]', async (e, b) => {
      try {
        const r = await api('/retention/run', { method: 'POST', body: { dry: b.dataset.run === 'dry' } });
        $('#out', el).innerHTML = String(html`<div class="card pad"><div class="row wrap mb" style="gap:14px"><b>مستحق: ${int(r.due)}</b><span class="c-good">للموافقة: ${int(r.queued)}</span><span>مقارنة: ${int(r.holdout)}</span>
          ${Object.entries(r.skipped || {}).map(([k, v]) => html`<span class="muted small">${k}: ${int(v)}</span>`)}</div>
          ${table([{ label: 'الزبون', render: (x) => x.name }, { label: 'النوع', render: (x) => meta.rules[x.rule] }, { label: 'السبب', render: (x) => html`<span class="xs">${x.why}</span>` },
            { label: 'النتيجة', render: (x) => (x.reason ? html`<span class="xs muted">${x.reason}</span>` : x.holdout ? 'مجموعة مقارنة' : html`<span class="c-good xs">تُجهّز للموافقة</span>`) }], r.items || [], { emptyText: 'لا يوجد شيء مستحق اليوم' })}</div>`);
        if (b.dataset.run === 'real') toast(`جُهّزت ${r.queued} رسالة بانتظار موافقتك`);
      } catch (err) { errToast(err); }
    });
  }

  function channels(d, spend) {
    setSub('ربط الإعلانات بالزبائن الفعليين');
    root.innerHTML = String(html`${head()}${range()}
      <div class="card mb">${table([
        { label: 'القناة', render: (s) => html`<b>${s.label}</b>` }, { label: 'زبائن جدد', n: 1, render: (s) => int(s.customers) },
        { label: 'إيرادهم', n: 1, render: (s) => money(s.revenue) }, { label: 'ربحهم', n: 1, render: (s) => money(s.profit) },
        { label: 'الإنفاق الإعلاني', n: 1, render: (s) => (s.spend ? money(s.spend) : '—') }, { label: 'تكلفة الزبون CAC', n: 1, render: (s) => (s.cac == null ? '—' : money(s.cac) + ' د.أ') },
        { label: 'العائد ROI', n: 1, render: (s) => (s.roi == null ? '—' : html`<span class="${s.roi >= 0 ? 'c-good' : 'c-bad'}">${pct(s.roi)}</span>`) },
      ], d.by_source, { emptyText: 'لا زبائن جدد بهذه الفترة' })}</div>
      <div class="card pad"><div class="row mb"><h3 class="grow" style="margin:0;font-size:15px">المصاريف الإعلانية</h3>${can('finance.manage') || can('settings.manage') ? html`<button class="btn primary" data-spend>${icon('plus', 'sm')} إضافة مصروف</button>` : ''}</div>
        ${table([{ label: 'القناة', render: (s) => meta.sources[s.channel] }, { label: 'الفترة', render: (s) => `${fdate(s.period_from)} ← ${fdate(s.period_to)}` }, { label: 'المبلغ', n: 1, render: (s) => money(s.amount) },
          { label: 'ملاحظة', render: (s) => s.note || '' }, { label: '', render: (s) => (can('finance.manage') || can('settings.manage') ? html`<button class="btn xs ghost" data-del="${s.id}">حذف</button>` : '') }], spend, { emptyText: 'سجّل مصاريف الإعلانات لحساب تكلفة الزبون لكل قناة' })}</div>`);
    on(root, 'click', '[data-spend]', () => {
      const m = modal({ title: 'مصروف إعلاني', body: html`<form class="form cols2" id="sf"><label class="field"><span>القناة</span><select class="input" name="channel">${Object.entries(meta.sources).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select></label>
        <label class="field"><span>المبلغ (د.أ)</span><input class="input" name="amount" inputmode="decimal" dir="ltr"></label><label class="field"><span>من</span><input type="date" class="input" name="period_from" value="${from}"></label>
        <label class="field"><span>إلى</span><input type="date" class="input" name="period_to" value="${to}"></label><label class="field full"><span>ملاحظة</span><input class="input" name="note" placeholder="مثال: حملة فيسبوك للمغسلة"></label></form>`,
        footer: html`<button class="btn gold" data-ok>حفظ</button><button class="btn ghost" data-close>إلغاء</button>` });
      $('[data-ok]', m.el).onclick = async () => { try { await api('/retention/spend', { method: 'POST', body: formData($('#sf', m.el)) }); m.close(); toast('تم الحفظ'); load(); } catch (e) { errToast(e); } };
    });
    on(root, 'click', '[data-del]', async (e, b) => { if (await confirmBox('حذف هذا المصروف؟', { danger: true })) { try { await api('/retention/spend/' + b.dataset.del, { method: 'DELETE' }); load(); } catch (err) { errToast(err); } } });
  }

  function dups(groups) {
    setSub(`${int(groups.length)} مجموعة مكررة محتملة`);
    root.innerHTML = String(html`${head()}
      <div class="alert alert-info mb small"><span class="ic-box">${icon('info', 'sm')}</span><div class="grow">ملفات بنفس رقم الهاتف بصيغ مختلفة، أو بنفس الاسم على نفس السيارة. الدمج ينقل كل الفواتير والسيارات والنقاط والرسائل إلى الملف المختار ويُسجَّل بسجل التدقيق.</div></div>
      <div class="col" style="gap:10px">${groups.length ? groups.map((g, gi) => html`<div class="card pad"><div class="col" style="gap:6px">${g.map((c, i) => html`<label class="row" style="gap:8px"><input type="radio" name="keep${gi}" value="${c.id}" ${i === 0 ? 'checked' : ''}><b>${c.name}</b><span class="ltr muted small">${c.phone || ''}</span><span class="xs muted">#${c.id} · ${fdate(c.created_at)}</span></label>`)}</div>
        <button class="btn sm mt" data-merge="${gi}">دمج في الملف المحدد</button></div>`) : empty('لا توجد ملفات مكررة', 'check')}</div>`);
    on(root, 'click', '[data-merge]', async (e, b) => {
      const gi = Number(b.dataset.merge), into = Number($(`[name=keep${gi}]:checked`, el).value);
      if (!(await confirmBox('دمج الملفات المكررة في الملف المحدد؟', { ok: 'دمج' }))) return;
      try { for (const c of groups[gi]) if (c.id !== into) await api(`/customers/${c.id}/merge`, { method: 'POST', body: { into } }); toast('تم الدمج'); load(); } catch (err) { errToast(err); }
    });
  }

  function settingsTab({ settings: s, loyalty: L }) {
    const editable = can('settings.manage');
    const ms = Array.isArray(L.milestones) ? L.milestones : [];
    root.innerHTML = String(html`${head()}<form id="rs" class="col" style="gap:14px">
      <div class="card pad form cols3"><h3 class="full" style="margin:0;font-size:15px">${icon('shield', 'sm')} الحماية ومنع الإزعاج</h3>
        <label class="field"><span>المحرك فعّال</span><select class="input" name="enabled"><option value="1" ${s.enabled ? 'selected' : ''}>نعم</option><option value="0" ${!s.enabled ? 'selected' : ''}>متوقف</option></select></label>
        <label class="field"><span>موافقتك قبل أي إرسال</span><select class="input" name="approval_required"><option value="1" ${s.approval_required ? 'selected' : ''}>نعم (موصى به)</option><option value="0" ${!s.approval_required ? 'selected' : ''}>إرسال مباشر</option></select></label>
        <label class="field"><span>فقط لمن وافق على الرسائل</span><select class="input" name="require_consent"><option value="1" ${s.require_consent ? 'selected' : ''}>نعم (موصى به)</option><option value="0" ${!s.require_consent ? 'selected' : ''}>لا</option></select></label>
        <label class="field"><span>أقل مدة بين رسالتين (يوم)</span><input class="input" name="min_gap_days" value="${s.min_gap_days}" inputmode="numeric"></label>
        <label class="field"><span>أقصى رسائل بالشهر للزبون</span><input class="input" name="max_per_month" value="${s.max_per_month}" inputmode="numeric"></label>
        <label class="field"><span>مجموعة المقارنة %</span><input class="input" name="holdout_pct" value="${s.holdout_pct}" inputmode="numeric"></label>
        <label class="field"><span>احتساب العودة خلال (يوم)</span><input class="input" name="attribution_days" value="${s.attribution_days}" inputmode="numeric"></label>
        <label class="field full"><span>عرض استرجاع الزبون المنقطع</span><input class="input" name="winback_offer" value="${s.winback_offer}"></label></div>
      <div class="card pad form cols3"><h3 class="full" style="margin:0;font-size:15px">${icon('users', 'sm')} قواعد التصنيف</h3>
        ${[['new_days', 'زبون جديد خلال (يوم)'], ['loyal_visits', 'زبون دائم: زيارات بالسنة ≥'], ['vip_spend', 'VIP: إنفاق سنوي ≥ (د.أ)'], ['vip_top_pct', 'أو أعلى % من الزبائن إنفاقاً'], ['at_risk_factor', 'معرض للانقطاع: غياب ≥ معدّله ×'], ['at_risk_min_days', 'وبحد أدنى (يوم)'], ['lapsed_days', 'منقطع بعد (يوم)'], ['complaint_days', 'شكوى مفتوحة خلال (يوم)']]
          .map(([k, l]) => html`<label class="field"><span>${l}</span><input class="input" name="seg.${k}" value="${s.segments[k]}" inputmode="decimal"></label>`)}</div>
      ${Object.entries(s.rules).map(([k, r]) => html`<div class="card pad form cols3"><h3 class="full" style="margin:0;font-size:15px">${meta.rules[k]}</h3>
        <label class="field"><span>فعّال</span><select class="input" name="rule.${k}.enabled"><option value="1" ${r.enabled ? 'selected' : ''}>نعم</option><option value="0" ${!r.enabled ? 'selected' : ''}>لا</option></select></label>
        <label class="field"><span>${k === 'winback' ? 'لا يُكرر قبل (يوم)' : 'الفترة الافتراضية (يوم)'}</span><input class="input" name="rule.${k}.interval_days" value="${r.interval_days}" inputmode="numeric"></label>
        ${k !== 'winback' ? html`<label class="field"><span>قبل الموعد بـ (يوم)</span><input class="input" name="rule.${k}.lead_days" value="${r.lead_days || 0}" inputmode="numeric"></label>` : html`<span></span>`}
        ${r.personal !== undefined && k !== 'oil' && k !== 'tires' && k !== 'winback' ? html`<label class="field"><span>حسب معدّل الزبون الشخصي</span><select class="input" name="rule.${k}.personal"><option value="1" ${r.personal ? 'selected' : ''}>نعم</option><option value="0" ${!r.personal ? 'selected' : ''}>لا</option></select></label>
          <label class="field"><span>أقل فترة (يوم)</span><input class="input" name="rule.${k}.min_days" value="${r.min_days || ''}" inputmode="numeric"></label><label class="field"><span>أعلى فترة (يوم)</span><input class="input" name="rule.${k}.max_days" value="${r.max_days || ''}" inputmode="numeric"></label>` : ''}
        <label class="field full"><span>نص الرسالة — {name} {car} {branch} {due} {book} {offer}</span><textarea class="input" rows="2" name="rule.${k}.template">${r.template}</textarea></label></div>`)}
      <div class="card pad form cols3"><h3 class="full" style="margin:0;font-size:15px">${icon('gift', 'sm')} الولاء والمكافآت (عضوية واحدة لكل الأقسام)</h3>
        <label class="field"><span>نقاط لكل دينار (افتراضي)</span><input class="input" name="loy.earn_per_jod" value="${L.earn_per_jod ?? 1}" inputmode="decimal"></label>
        <label class="field"><span>قيمة النقطة (د.أ)</span><input class="input" name="loy.point_value" value="${L.point_value ?? 0.01}" inputmode="decimal"></label>
        <label class="field"><span>صلاحية النقاط (شهر، 0 = دائمة)</span><input class="input" name="loy.expiry_months" value="${L.expiry_months ?? 0}" inputmode="numeric"></label>
        ${['wash', 'oil', 'tires', 'electric', 'accessories'].map((d) => html`<label class="field"><span>نقاط/دينار — ${{ wash: 'المغسلة', oil: 'الزيوت', tires: 'البناشر', electric: 'الكهرباء', accessories: 'الإكسسوارات' }[d]}</span><input class="input" name="loy.rate.${d}" value="${L.dept_rates?.[d] ?? ''}" placeholder="الافتراضي" inputmode="decimal"></label>`)}
        <div class="full small muted">مكافآت الزيارات: عند الزيارة رقم كذا يحصل الزبون على نقاط هدية (مرة واحدة)</div>
        ${[0, 1, 2].map((i) => html`<label class="field"><span>عند الزيارة رقم</span><input class="input" name="ms.${i}.visits" value="${ms[i]?.visits || ''}" inputmode="numeric"></label><label class="field"><span>نقاط هدية</span><input class="input" name="ms.${i}.points" value="${ms[i]?.points || ''}" inputmode="numeric"></label><span></span>`)}
        <div class="full small muted">الإحالات ونقاط التقييم تُضبط من «تجربة العملاء والنمو».</div></div>
      ${editable ? html`<div><button class="btn gold lg" type="button" data-save>${icon('check', 'sm')} حفظ الإعدادات</button></div>` : ''}
    </form>`);
    if (!editable) $$('#rs input,#rs select,#rs textarea', el).forEach((x) => (x.disabled = true));
    on(root, 'click', '[data-save]', async () => {
      const f = formData($('#rs', el));
      const bool = (v) => v === '1', n = (v) => (v === '' || v == null ? undefined : Number(v));
      const retention = { enabled: bool(f.enabled), approval_required: bool(f.approval_required), require_consent: bool(f.require_consent), min_gap_days: n(f.min_gap_days), max_per_month: n(f.max_per_month),
        holdout_pct: n(f.holdout_pct), attribution_days: n(f.attribution_days), winback_offer: f.winback_offer, segments: {}, rules: {} };
      for (const [k, v] of Object.entries(f)) {
        if (k.startsWith('seg.')) retention.segments[k.slice(4)] = n(v);
        if (k.startsWith('rule.')) { const [, rule, field] = k.split('.'); (retention.rules[rule] ||= {})[field] = field === 'template' ? v : field === 'enabled' || field === 'personal' ? bool(v) : n(v); }
      }
      const loyalty = { earn_per_jod: n(f['loy.earn_per_jod']), point_value: n(f['loy.point_value']), expiry_months: n(f['loy.expiry_months']) || 0, dept_rates: {},
        milestones: [0, 1, 2].map((i) => ({ visits: n(f[`ms.${i}.visits`]), points: n(f[`ms.${i}.points`]) })).filter((m) => m.visits && m.points) };
      for (const d of ['wash', 'oil', 'tires', 'electric', 'accessories']) if (n(f['loy.rate.' + d]) != null) loyalty.dept_rates[d] = n(f['loy.rate.' + d]);
      try { await api('/retention/settings', { method: 'PUT', body: { retention, loyalty } }); toast('تم حفظ الإعدادات'); } catch (e) { errToast(e); }
    });
  }

  on(el, 'click', '[data-tab]', (e, a) => { tab = a.dataset.tab; load(); });
  on(el, 'change', '#rf,#rt', () => { from = $('#rf', el).value; to = $('#rt', el).value; load(); });
  load();
  api('/retention/approvals').then((r) => { const b = $('[data-badge=approvals]', el); if (b && r.length) b.innerHTML = ` <span class="badge gold">${r.length}</span>`; }).catch(() => {});
}
