// Customer experience & growth: ratings (CSAT/NPS + recovery), promo codes, referrals, campaigns
import { api, html, icon, $, on, can, table, fdt, fdate, money, int, pct, qs, setQs, today, addDays, modal, toast, errToast, confirmBox, formData, barChart, empty } from '../lib.js';

const TABS = [['ratings', 'تقييمات العملاء', 'crown'], ['promos', 'أكواد الخصم', 'tag'], ['referrals', 'ادعُ صديق', 'gift'], ['campaigns', 'الحملات', 'send']];
const stars = (n) => html`<span style="color:var(--gold);letter-spacing:1px">${'★'.repeat(n)}</span><span style="color:var(--line)">${'★'.repeat(5 - n)}</span>`;

export default async function (el, _, { setSub }) {
  let tab = qs().tab || 'ratings';
  let from = qs().from || addDays(today(), -29), to = qs().to || today();
  const head = () => html`<div class="tabs">${TABS.map(([k, l, i]) => html`<a href="javascript:void 0" data-tab="${k}" class="${tab === k ? 'on' : ''}">${icon(i, 'sm')} ${l}</a>`)}</div>`;

  async function load() {
    setQs({ tab, from: tab === 'ratings' ? from : '', to: tab === 'ratings' ? to : '' });
    try {
      if (tab === 'ratings') return ratings(await api(`/feedback?from=${from}&to=${to}`));
      if (tab === 'promos') return promos(await api('/promos'));
      if (tab === 'referrals') return referrals(await api('/referrals'));
      if (tab === 'campaigns') return campaigns(await api('/campaigns'));
    } catch (e) { errToast(e); }
  }

  function ratings(r) {
    const s = r.stats;
    setSub(`${s.count} تقييم${s.open_issues ? ` · ${s.open_issues} يحتاج متابعة` : ''}`);
    el.innerHTML = String(html`${head()}
      <div class="row mb wrap"><input type="date" class="input" style="width:160px" id="f" value="${from}"><input type="date" class="input" style="width:160px" id="t" value="${to}">
        <span class="grow"></span>${can('settings.manage') ? html`<button class="btn" data-set>${icon('settings', 'sm')} إعدادات التقييم والإحالات</button>` : ''}</div>
      <div class="grid g4 mb">
        <div class="card kpi hero"><div class="lbl">${icon('crown', 'sm')} متوسط التقييم</div><div class="val">${s.avg ?? '—'}<small>/ 5</small></div><div class="delta">${s.count} تقييم</div></div>
        <div class="card kpi"><div class="lbl">رضا العملاء CSAT</div><div class="val">${s.csat == null ? '—' : pct(s.csat)}</div><div class="delta muted">4 و5 نجوم</div></div>
        <div class="card kpi"><div class="lbl">مؤشر التوصية NPS</div><div class="val ${s.nps > 30 ? 'c-good' : s.nps < 0 ? 'c-bad' : ''}">${s.nps ?? '—'}</div><div class="delta muted">من −100 إلى +100</div></div>
        <div class="card kpi"><div class="lbl">نسبة الاستجابة</div><div class="val">${s.response_rate == null ? '—' : pct(s.response_rate)}</div><div class="delta muted">من الفواتير لعملاء معروفين</div></div>
      </div>
      ${!r.settings.google_url ? html`<div class="alert alert-info mb small"><span class="ic-box">${icon('info', 'sm')}</span><div class="grow">أضف رابط مراجعات Google من الإعدادات ليظهر لكل عميل بعد التقييم (اختياري وبدون مقابل — حسب سياسة Google لا يجوز ربط النقاط أو الخصومات بمراجعات Google ولا إظهار الرابط للراضين فقط).</div></div>` : ''}
      <div class="grid g3 mb">
        <div class="card pad"><h3 class="mb" style="font-size:15px">توزيع النجوم</h3>${barChart([5, 4, 3, 2, 1].map((n) => ({ label: n + '★', value: s.dist[n - 1] })), { height: 150, showValues: true })}</div>
        <div class="card pad span2"><h3 class="mb" style="font-size:15px">حسب القسم</h3>${r.by_dept.length ? table([{ label: 'القسم', render: (d) => d.dept }, { label: 'التقييمات', n: 1, render: (d) => int(d.n) }, { label: 'المتوسط', n: 1, render: (d) => html`${d.avg} ${stars(Math.round(d.avg))}` }], r.by_dept) : empty('لا توجد بيانات بعد')}</div>
      </div>
      <div class="card">${table([
        { label: 'الوقت', render: (f) => fdt(f.created_at) },
        { label: 'العميل', render: (f) => html`<b>${f.customer_name || '—'}</b><div class="xs muted">${f.number || ''} ${f.plate ? '· ' + f.plate : ''}</div>` },
        { label: 'التقييم', render: (f) => stars(f.score) },
        { label: 'الملاحظة', render: (f) => html`<div class="small" style="max-width:380px">${JSON.parse(f.tags || '[]').map((t) => html`<span class="badge">${t}</span> `)}${f.comment || ''}</div>` },
        { label: 'المتابعة', render: (f) => (f.score <= r.settings.low_score ? (f.resolved_at ? html`<span class="badge good" title="${f.resolution}">تمت المعالجة</span><div class="xs muted">${f.resolution}</div>` : html`<button class="btn xs danger" data-fix="${f.id}">${icon('phone', 'sm')} عالج</button>`) : '') },
      ], r.rows, { emptyText: 'لا توجد تقييمات في هذه الفترة — رابط التقييم يُرسل مع رابط الفاتورة تلقائياً' })}</div>`);
  }

  function promos(rows) {
    setSub(`${rows.filter((p) => p.active).length} كود فعّال`);
    el.innerHTML = String(html`${head()}
      <div class="row mb"><span class="grow small muted">الكاشير يكتب الكود على أمر العمل؛ يُحسب الخصم تلقائياً ويُعدّ الاستخدام عند إصدار الفاتورة ويُرجع عند إلغائها.</span>
        ${can('settings.manage') || can('invoices.discount') ? html`<button class="btn primary" data-newpromo>${icon('plus', 'sm')} كود جديد</button>` : ''}</div>
      <div class="card">${table([
        { label: 'الكود', render: (p) => html`<b class="ltr" style="font-family:monospace;font-size:15px">${p.code}</b><div class="xs muted">${p.note || ''}</div>` },
        { label: 'الخصم', render: (p) => (p.kind === 'percent' ? `${p.value}%${p.max_discount ? ` (حد ${p.max_discount} د.أ)` : ''}` : `${money(p.value)} د.أ`) },
        { label: 'الحد الأدنى', n: 1, render: (p) => (p.min_total ? money(p.min_total) : '—') },
        { label: 'الاستخدام', n: 1, render: (p) => html`${int(p.used)}${p.max_uses ? ` / ${p.max_uses}` : ''}` },
        { label: 'الصلاحية', render: (p) => html`<span class="small">${p.starts_on ? fdate(p.starts_on) : 'الآن'} ← ${p.ends_on ? fdate(p.ends_on) : 'مفتوح'}</span>` },
        { label: '', render: (p) => html`<button class="btn xs ${p.active ? '' : 'good'}" data-toggle="${p.id}" data-on="${p.active ? 0 : 1}">${p.active ? 'إيقاف' : 'تفعيل'}</button>` },
      ], rows, { emptyText: 'لا توجد أكواد بعد' })}</div>`);
  }

  function referrals(r) {
    setSub(`${r.invited} عميل مدعو · ${r.converted} زاروا`);
    el.innerHTML = String(html`${head()}
      <div class="grid g3 mb">
        <div class="card kpi hero"><div class="lbl">${icon('gift', 'sm')} عملاء جاؤوا بدعوة</div><div class="val">${int(r.invited)}</div></div>
        <div class="card kpi"><div class="lbl">أكملوا أول زيارة</div><div class="val">${int(r.converted)}</div><div class="delta muted">${r.invited ? pct((r.converted / r.invited) * 100) : '—'} تحويل</div></div>
        <div class="card kpi"><div class="lbl">المكافأة</div><div class="val" style="font-size:18px">${r.settings.enabled ? html`${r.settings.referrer_points} للداعي · ${r.settings.friend_points} للصديق` : 'متوقفة'}</div><div class="delta muted">نقاط بعد أول فاتورة مدفوعة للصديق</div></div>
      </div>
      <div class="alert alert-info mb small"><span class="ic-box">${icon('info', 'sm')}</span><div class="grow">لكل عميل كود دعوة خاص يظهر في ملفه وفي صفحته الشخصية. عند تسجيل عميل جديد اكتب كود صديقه من ملف العميل ← "كود الدعوة".</div></div>
      <div class="card">${table([
        { label: 'العميل', render: (c) => html`<a href="#/customer/${c.id}"><b>${c.name}</b></a><div class="xs muted ltr">${c.phone || ''}</div>` },
        { label: 'الكود', render: (c) => html`<span class="ltr" style="font-family:monospace">${c.ref_code}</span>` },
        { label: 'أصدقاء', n: 1, render: (c) => int(c.friends) },
        { label: 'نقاط مكتسبة', n: 1, render: (c) => int(c.earned) },
      ], r.top, { emptyText: 'لا توجد دعوات بعد' })}</div>`);
  }

  function campaigns(r) {
    setSub(`${r.rows.length} حملة`);
    el.innerHTML = String(html`${head()}
      <div class="grid g3">
        <form class="card pad form" id="cf"><h3 style="margin:0;font-size:15px">${icon('send', 'sm')} حملة جديدة</h3>
          <label class="field"><span>اسم الحملة</span><input class="input" name="name" placeholder="مثلاً: رجعتك بتفرق — عرض الشتاء"></label>
          <label class="field"><span>الشريحة</span><select class="input" name="segment">${Object.entries(r.segments).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select></label>
          <label class="field"><span>انقطعوا منذ (يوم) / خلال (يوم)</span><input class="input" name="days" inputmode="numeric" value="60"></label>
          <label class="field"><span>النص — {name} {points} {branch}</span><textarea class="input" name="body" rows="5">مرحباً {name}، اشتقنالك في {branch}! رصيدك {points} نقطة بانتظارك. احجز من الرابط أو تعال مباشرة.</textarea></label>
          <div class="row"><button type="button" class="btn" data-prev>${icon('search', 'sm')} معاينة الجمهور</button><button class="btn primary grow" data-go>إطلاق الحملة</button></div>
          <div id="pv" class="small"></div>
          <small class="muted">تُحترم رغبة العملاء الذين طلبوا عدم مراسلتهم. الرسائل تمر عبر صندوق الرسائل (واتساب بضغطة أو API حسب الإعدادات).</small>
        </form>
        <div class="card span2">${table([
          { label: 'التاريخ', render: (c) => fdt(c.created_at) },
          { label: 'الحملة', render: (c) => html`<b>${c.name}</b><div class="xs muted">${r.segments[c.segment] || c.segment}</div>` },
          { label: 'الجمهور', n: 1, render: (c) => int(c.audience) },
          { label: 'أُرسلت للصندوق', n: 1, render: (c) => html`<b>${int(c.queued)}</b>${c.skipped ? html`<div class="xs muted">${c.skipped} تخطّي</div>` : ''}` },
        ], r.rows, { emptyText: 'لا توجد حملات بعد' })}</div>
      </div>`);
  }

  const campaignBody = () => { const f = formData($('#cf', el)); return { name: f.name, segment: f.segment, body: f.body, params: { days: f.days, top: 50, min_points: 100 } }; };
  on(el, 'click', '[data-tab]', (e, a) => { tab = a.dataset.tab; load(); });
  on(el, 'change', '#f', (e) => { from = e.target.value; load(); });
  on(el, 'change', '#t', (e) => { to = e.target.value; load(); });
  on(el, 'click', '[data-prev]', async () => {
    try { const p = await api('/campaigns/preview', { method: 'POST', body: campaignBody() }); $('#pv', el).innerHTML = String(html`<div class="alert alert-info mt"><div><b>${p.audience} عميل</b>${p.sample.map((s) => html`<div class="xs muted mt">— ${s.text}</div>`)}</div></div>`); } catch (e) { errToast(e); }
  });
  on(el, 'submit', '#cf', async (e) => {
    e.preventDefault();
    const b = campaignBody();
    const p = await api('/campaigns/preview', { method: 'POST', body: b }).catch(errToast);
    if (!p || !(await confirmBox(`إرسال "${b.name}" إلى ${p.audience} عميل؟`, { ok: 'إطلاق' }))) return;
    try { const c = await api('/campaigns', { method: 'POST', body: b }); toast(`أُضيفت ${c.queued} رسالة إلى صندوق الرسائل`); load(); } catch (err) { errToast(err); }
  });
  on(el, 'click', '[data-fix]', async (e, b) => {
    const r = await confirmBox('شو صار مع العميل؟ (اتصلنا، اعتذرنا، تعويض…)', { title: 'معالجة تقييم منخفض', reason: true, ok: 'حفظ', placeholder: 'مثلاً: اتصلت فيه وأعدنا الغسيل مجاناً' });
    if (!r) return;
    try { await api(`/feedback/${b.dataset.fix}/resolve`, { method: 'POST', body: { resolution: r } }); toast('تم الحفظ'); load(); } catch (err) { errToast(err); }
  });
  on(el, 'click', '[data-toggle]', async (e, b) => { try { await api('/promos/' + b.dataset.toggle, { method: 'PUT', body: { active: b.dataset.on === '1' } }); load(); } catch (err) { errToast(err); } });
  on(el, 'click', '[data-newpromo]', () => {
    const m = modal({
      title: 'كود خصم جديد',
      body: html`<form class="form cols2" id="pf">
        <label class="field"><span>الكود (اتركه فارغاً للتوليد)</span><input class="input ltr" name="code" placeholder="WINTER25"></label>
        <label class="field"><span>النوع</span><select class="input" name="kind"><option value="percent">نسبة %</option><option value="fixed">مبلغ ثابت د.أ</option></select></label>
        <label class="field"><span>القيمة</span><input class="input" name="value" inputmode="decimal" placeholder="10"></label>
        <label class="field"><span>حد أعلى للخصم (د.أ)</span><input class="input" name="max_discount" inputmode="decimal"></label>
        <label class="field"><span>حد أدنى للفاتورة (د.أ)</span><input class="input" name="min_total" inputmode="decimal"></label>
        <label class="field"><span>عدد مرات الاستخدام</span><input class="input" name="max_uses" inputmode="numeric" placeholder="غير محدود"></label>
        <label class="field"><span>يبدأ</span><input class="input" type="date" name="starts_on"></label>
        <label class="field"><span>ينتهي</span><input class="input" type="date" name="ends_on"></label>
        <label class="field span2"><span>ملاحظة</span><input class="input" name="note" placeholder="مثلاً: لمتابعي إنستغرام"></label></form>`,
      footer: html`<button class="btn primary" data-go>حفظ</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    on(m.el, 'click', '[data-go]', async () => { try { const p = await api('/promos', { method: 'POST', body: formData($('#pf', m.el)) }); m.close(); toast('الكود: ' + p.code); load(); } catch (err) { errToast(err); } });
  });
  on(el, 'click', '[data-set]', async () => {
    const [fb, rf] = await Promise.all([api(`/feedback?from=${today()}&to=${today()}`), api('/referrals')]);
    const s = fb.settings, rs = rf.settings;
    const m = modal({
      title: 'إعدادات التقييم والإحالات',
      body: html`<form class="form" id="sf">
        <label class="row"><input type="checkbox" name="fb_enabled" ${s.enabled ? 'checked' : ''}> رابط تقييم الزيارة مع كل فاتورة</label>
        <div class="form cols2"><label class="field"><span>نقاط ولاء على تعبئة الاستبيان الداخلي</span><input class="input" name="fb_points" inputmode="numeric" value="${s.points}"></label>
        <label class="field"><span>تنبيه متابعة عند تقييم أقل من أو يساوي</span><select class="input" name="low">${[1, 2, 3, 4].map((n) => html`<option ${n === s.low_score ? 'selected' : ''}>${n}</option>`)}</select></label></div>
        <label class="field"><span>رابط كتابة مراجعة على Google (من ملفك التجاري)</span><input class="input ltr" name="google" value="${s.google_url}" placeholder="https://g.page/r/.../review"></label>
        <div class="alert alert-warn small"><span class="ic-box">${icon('alert', 'sm')}</span><div>النقاط مقابل استبيان الراشد الداخلي فقط وتُمنح لأي تقييم. رابط Google يظهر للجميع بلا مقابل — سياسة Google تمنع المكافأة على المراجعات وتمنع إظهارها للراضين فقط، ومخالفتها قد تحذف مراجعاتك أو ملفك التجاري.</div></div>
        <label class="row"><input type="checkbox" name="rf_enabled" ${rs.enabled ? 'checked' : ''}> برنامج ادعُ صديق</label>
        <div class="form cols2"><label class="field"><span>نقاط الداعي</span><input class="input" name="rp" inputmode="numeric" value="${rs.referrer_points}"></label>
        <label class="field"><span>نقاط الصديق (أول زيارة)</span><input class="input" name="fp" inputmode="numeric" value="${rs.friend_points}"></label></div></form>`,
      footer: html`<button class="btn primary" data-go>حفظ</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    on(m.el, 'click', '[data-go]', async () => {
      const f = $('#sf', m.el);
      try {
        await api('/growth/settings', { method: 'PUT', body: { feedback: { enabled: f.fb_enabled.checked, points: f.fb_points.value, google_url: f.google.value, low_score: f.low.value }, referral: { enabled: f.rf_enabled.checked, referrer_points: f.rp.value, friend_points: f.fp.value } } });
        m.close(); toast('تم الحفظ'); load();
      } catch (err) { errToast(err); }
    });
  });
  await load();
}
