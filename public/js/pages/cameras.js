import { barChart, money, rangePicker, bindRange, addDays, api, html, icon, $, on, plate, int, can, table, ftime, fdt, fdateShort, qs, setQs, modal, formData, toast, errToast, confirmBox, today, empty, esc, dept, state } from '../lib.js';

const mins = (m) => (m == null ? '—' : m < 60 ? `${Math.round(m)} د` : `${Math.floor(m / 60)} س ${Math.round(m % 60)} د`);
const DIR = { in: 'دخول', out: 'خروج', both: 'دخول وخروج (كاميرا واحدة)' };
const zoneName = (z) => (!z || z === 'gate' ? 'البوابة' : dept(z).name);

const RS = { auto: ['warn', 'بانتظار المراجعة'], explained: ['good', 'مبرر'], violation: ['bad', 'مخالفة'] };

export default async function (el, _, { setSub }) {
  let date = qs().date || today();
  let tab = qs().tab || 'station', gate = { from: addDays(today(), -6), to: today() };
  bindRange(el, (from, to) => { if (tab === 'gate') { gate = { from, to }; load(); } });
  async function load() {
    setQs({ date, tab });
    const TABS = [['station', 'الكاميرا الذكية (رؤية حاسوبية)', 'eye'], ['recon', 'المطابقة والمراجعة', 'shield'], can('reports.view') && ['gate', 'تقرير البوابة', 'chart'], ['wash', 'وقت المغسلة', 'clock'], ['events', 'كل القراءات', 'camera'], ['devices', 'الأجهزة والربط', 'link']].filter(Boolean);
    const head = html`<div class="tabs">${TABS.map(([k, l, i]) => html`<a href="javascript:void 0" data-tab="${k}" class="${tab === k ? 'on' : ''}">${icon(i, 'sm')} ${l}</a>`)}</div>
      ${!['devices', 'station', 'gate'].includes(tab) ? html`<div class="row mb wrap"><input type="date" class="input" style="width:170px" id="d" value="${date}"><span class="grow"></span>
        ${can('cameras.manage') ? html`<button class="btn sm" data-sim>${icon('camera', 'sm')} محاكاة قراءة كاميرا</button>` : ''}</div>` : ''}`;
    if (tab === 'station') { const m = await import('./station.js'); return m.stationTab(el, head, setSub); }
    if (tab === 'gate') {
      const g = await api(`/gate-report?from=${gate.from}&to=${gate.to}`), v = (x, s = '') => (x == null ? '—' : x + s);
      setSub(`${g.entered} سيارة دخلت`);
      const k = (l, val, sub = '') => html`<div><span>${l}</span><b class="num">${val}</b>${sub ? html`<div class="xs muted">${sub}</div>` : ''}</div>`;
      el.innerHTML = String(html`${head}<div class="row wrap mb">${rangePicker(gate.from, gate.to)}</div>
        <div class="fd-kpis mb">${k('دخلت', g.entered, g.unread ? `+ ${g.unread} لم تُقرأ لوحتها` : '')}${k('سجّلت الكاميرا خروجها', g.left, g.left_not_seen ? `${g.left_not_seen} أُغلقت بدون كاميرا خروج` : '')}${k('زبائن جدد', g.new_customers)}${k('زبائن عائدون', g.returning, v(g.returning_pct, '%'))}
          ${k('غادرت بدون خدمة', g.left_without_service.count, v(g.left_without_service.pct, '%'))}${k('متوسط الانتظار', g.wait.avg_minutes == null ? '—' : mins(g.wait.avg_minutes), `محسوب من ${g.wait.measured} سيارة`)}${k('ساعة الذروة', g.peak ? `${g.peak.hour % 12 || 12} ${g.peak.hour < 12 ? 'ص' : 'م'}` : '—', g.peak ? `${g.peak.cars_per_day} سيارة باليوم` : '')}${k('متوسط إنفاق الزبون (د.أ)', money(g.avg_spend_per_customer))}</div>
        <div class="grid g2"><div class="card"><div class="card-h"><h3>السيارات حسب الساعة</h3></div><div class="card-b">${barChart(g.hours.filter((h) => h.hour >= 6).map((h) => ({ label: String(h.hour % 12 || 12), value: h.cars })), { height: 170, highlight: g.peak ? g.peak.hour - 6 : null })}</div></div>
          <div class="card"><div class="card-h"><h3>من أين يأتي الزبائن</h3></div>${table([{ label: 'المصدر', render: (r) => r.name }, { label: 'الزبائن', n: true, render: (r) => r.customers }, { label: 'الإيراد', n: true, render: (r) => money(r.revenue) }], g.sources, { emptyText: 'لا يوجد مصدر مسجّل بعد' })}</div>
          <div class="card"><div class="card-h"><h3>فرص البيع بين الأقسام</h3><span class="xs muted">آخر 90 يوماً</span></div>${table([{ label: 'زبائن', render: (r) => r.from }, { label: 'لم يجربوا', render: (r) => r.to }, { label: 'العدد', n: true, render: (r) => html`<b>${r.customers}</b>` }, { label: 'جرّبوا القسمين', n: true, render: (r) => r.share_pct + '%' }], g.cross_sell)}</div>
          <div class="card"><div class="card-h"><h3>للمراجعة</h3></div><div class="card-b col small" style="gap:8px"><div class="muted">الفروقات تُراجع أولاً، ولا تُعتبر مخالفة قبل معرفة السبب.</div>
            <div class="row"><span class="grow">سيارات عليها خدمات وغادرت بدون إصدار فاتورة</span><b class="num">${g.served_not_billed.count}</b></div><div class="row"><span class="grow">فروقات كاميرا/فواتير بانتظار المراجعة</span><b class="num">${g.reconciliation.to_review}</b></div><div class="row"><span class="grow">مخالفات أكدها موظف</span><b class="num">${g.reconciliation.confirmed_violations}</b></div>
            <div class="row"><span class="grow">تسجيل على التابلت</span><b class="num">${g.checkin.count}</b></div><div class="row"><span class="grow">الوقت المعتاد للتسجيل</span><b class="num">${v(g.checkin.median_seconds, ' ث')}</b></div></div></div></div>`);
      return;
    }
    if (tab === 'recon') {
      const [r, hist] = await Promise.all([api('/cameras/reconcile?date=' + date), api('/cameras/history?days=14')]);
      setSub(`${r.cameraEntries} سيارة بالكاميرا · ${r.invoices} فاتورة · ${r.pending} بانتظار المراجعة`);
      const max = Math.max(1, ...hist.map((h) => Math.max(h.cameraEntries, h.invoices)));
      el.innerHTML = String(html`${head}
        <div class="grid g4">
          <div class="card kpi"><div class="lbl">${icon('camera', 'sm')} دخلت (حسب الكاميرا)</div><div class="val">${int(r.cameraEntries)}</div><div class="delta muted">من ${r.rawEvents} قراءة خام (حُذف التكرار خلال نفس الزيارة)</div></div>
          <div class="card kpi"><div class="lbl">${icon('receipt', 'sm')} فواتير صادرة</div><div class="val">${int(r.invoices)}</div></div>
          <div class="card kpi"><div class="lbl">${icon('alert', 'sm')} الفرق</div><div class="val ${r.gap > 0 ? 'c-warn' : 'c-good'}">${r.gap > 0 ? '+' : ''}${int(r.gap)}</div><div class="delta muted">${r.unmatched.length} لوحة بدون فاتورة${r.inService ? ` · ${r.inService} ما زالت قيد الخدمة` : ''}${r.noVisit ? ` · ${r.noVisit} دون أمر عمل` : ''}${r.leftUnbilled ? ` · ${r.leftUnbilled} خرجت دون فاتورة` : ''}${r.anonymous ? ` · ${r.anonymous} بدون قراءة لوحة` : ''}</div></div>
          <div class="card kpi"><div class="lbl">${icon('shield', 'sm')} مخالفات مؤكدة</div><div class="val ${r.violations ? 'c-bad' : ''}">${int(r.violations)}</div><div class="delta muted">${r.pending} بانتظار المراجعة</div></div>
        </div>
        <div class="alert alert-info mt"><span class="ic-box">${icon('info', 'sm')}</span><div class="small">كل سيارة تدخل ولا يصدر لها فاتورة تظهر هنا للمراجعة. <b>لا تُعتبر مخالفة إلا بعد مراجعة السبب</b> (سيارة موظف، استفسار وغادر، مراجعة كفالة...). كل قرار يُسجل باسم المراجع في سجل التدقيق.</div></div>
        <div class="card mt"><div class="card-h"><h3>سيارات بدون فاتورة — ${date}</h3></div>${table([
          { label: 'الوقت', render: (x) => ftime(x.at) }, { label: 'الصورة', render: (x) => (x.image_url ? html`<a href="${x.image_url}" target="_blank"><img src="${x.image_url}" style="width:72px;height:40px;object-fit:cover;border-radius:6px" alt=""></a>` : '') }, { label: 'اللوحة', render: (x) => html`${plate(x.plate)}${x.likely ? html`<div class="xs c-warn" style="margin-top:4px">غالباً خطأ قراءة: ${plate(x.likely.plate)} لها فاتورة ${x.likely.invoice}${can('cameras.review') ? html` <button class="btn xs" data-likely="${x.id}" data-p="${x.likely.plate}">اعتمد ${x.likely.plate}</button>` : ''}</div>` : ''}` },
          { label: 'الثقة', render: (x) => html`<span class="small muted">${x.confidence ? Math.round(x.confidence * 100) + '%' : '—'}</span>` },
          { label: 'حالة الزيارة', render: (x) => html`<span class="small">${x.in_service ? 'ما زالت داخل المركز (قيد الخدمة)' : x.visit_status === 'open' ? 'خرجت بدون فاتورة' : { cancelled: 'أُلغي أمر العمل', left_unbilled: 'خرجت بدون فاتورة', closed: 'أُغلقت' }[x.visit_status] || 'لا يوجد أمر عمل'}</span>` },
          { label: 'المراجعة', render: (x) => html`<span class="badge ${RS[x.review_status][0]}">${RS[x.review_status][1]}</span>${x.review_reason ? html`<div class="xs muted">${x.review_reason}</div>` : ''}` },
          { label: '', render: (x) => (can('cameras.review') ? html`<div class="row" style="gap:4px"><button class="btn xs ghost" data-fix="${x.id}" title="تصحيح قراءة اللوحة">${icon('edit', 'sm')}</button><button class="btn xs good" data-rev="explained" data-id="${x.id}">مبرر</button><button class="btn xs danger" data-rev="violation" data-id="${x.id}">مخالفة</button></div>` : '') },
        ], r.unmatched, { emptyText: 'مطابقة كاملة — كل سيارة دخلت لها فاتورة ✓' })}</div>
        <div class="card mt"><div class="card-h"><h3>آخر 14 يوم: الكاميرا مقابل الفواتير</h3><span class="grow"></span><div class="legend"><span><i class="dot" style="background:var(--c-electric)"></i>الكاميرا</span><span><i class="dot" style="background:var(--gold)"></i>الفواتير</span></div></div>
          <div class="card-b"><div class="chart"><svg viewBox="0 0 700 170" style="height:170px" preserveAspectRatio="none">${hist.map((h, i) => {
            const bw = 700 / hist.length, x = 700 - (i + 1) * bw;
            const h1 = (h.cameraEntries / max) * 130, h2 = (h.invoices / max) * 130;
            return `<rect x="${x + bw * 0.15}" y="${145 - h1}" width="${bw * 0.32}" height="${h1}" rx="3" fill="var(--c-electric)"><title>${h.date}: كاميرا ${h.cameraEntries}</title></rect><rect x="${x + bw * 0.5}" y="${145 - h2}" width="${bw * 0.32}" height="${h2}" rx="3" fill="var(--gold)"><title>${h.date}: فواتير ${h.invoices}</title></rect><text x="${x + bw / 2}" y="164" text-anchor="middle">${fdateShort(h.date)}</text>${h.gap > 0 ? `<text x="${x + bw / 2}" y="${140 - Math.max(h1, h2)}" text-anchor="middle" style="fill:var(--warn);font-weight:700">+${h.gap}</text>` : ''}`;
          }).join('')}</svg></div></div></div>`);
    } else if (tab === 'wash') {
      const r = await api(`/cameras/stays?date=${date}&dept=wash`), S = r.stats, cams = (await api('/cameras/devices')).filter((d) => d.zone === 'wash' && d.active);
      setSub(`${S.inside} داخل المغسلة الآن · ${S.finished} خرجت · متوسط ${mins(S.avg_minutes)}`);
      el.innerHTML = String(html`${head}
        ${!cams.length ? html`<div class="card pad mb"><b>${icon('alert', 'sm')} لا توجد كاميرا على المغسلة.</b> <span class="small muted">أضف كاميرا من "الأجهزة والربط" واختر الموقع: المغسلة — كاميرا واحدة فوق المدخل (دخول وخروج) أو كاميرتان (دخول / خروج).</span></div>` : ''}
        <div class="grid g4">
          <div class="card kpi"><div class="lbl">${icon('droplet', 'sm')} داخل المغسلة الآن</div><div class="val">${int(S.inside)}</div></div>
          <div class="card kpi"><div class="lbl">${icon('check', 'sm')} خرجت اليوم</div><div class="val">${int(S.finished)}</div>${S.estimated ? html`<div class="delta muted">${S.estimated} وقتها تقديري (لم تُلتقط عند الخروج)</div>` : ''}</div>
          <div class="card kpi"><div class="lbl">${icon('clock', 'sm')} متوسط البقاء</div><div class="val">${mins(S.avg_minutes)}</div><div class="delta muted">الأطول ${mins(S.max_minutes)}</div></div>
          <div class="card kpi"><div class="lbl">${icon('alert', 'sm')} أطول من المعتاد</div><div class="val ${S.over ? 'c-warn' : 'c-good'}">${int(S.over)}</div><div class="delta muted">أكثر من الوقت القياسي للخدمة بـ 25%</div></div>
        </div>
        <div class="card mt"><div class="card-h"><h3>داخل المغسلة الآن</h3><span class="grow"></span><span class="xs muted">يتحدث كل 30 ثانية</span></div>${r.inside.length ? table([
          { label: 'اللوحة', render: (x) => plate(x.plate) }, { label: 'العميل', render: (x) => x.customer || html`<span class="faint">${x.visit_id ? '—' : 'بدون أمر عمل'}</span>` },
          { label: 'دخلت', render: (x) => ftime(x.entered_at) },
          { label: 'مضى', render: (x) => html`<b class="${x.over ? 'c-bad' : ''}" data-live="${x.entered_at}">${mins(x.minutes)}</b>${x.standard ? html` <span class="xs muted">/ القياسي ${mins(x.standard)}</span>` : ''}` },
          { label: '', render: (x) => (x.invoice_id ? html`<a class="btn sm ghost" href="#/job/${x.invoice_id}">أمر العمل</a>` : '') },
        ], r.inside) : html`<div class="card-b muted small">لا توجد سيارات في المغسلة الآن.</div>`}</div>
        <div class="card mt"><div class="card-h"><h3>خرجت من المغسلة</h3></div>${table([
          { label: 'اللوحة', render: (x) => plate(x.plate) }, { label: 'العميل', render: (x) => x.customer || '—' },
          { label: 'دخلت', render: (x) => ftime(x.entered_at) }, { label: 'خرجت', render: (x) => html`${ftime(x.exited_at)}${x.exit_source === 'gate' ? html` <span class="badge" title="لم تلتقطها كاميرا المغسلة عند الخروج — أُغلق الوقت عند خروجها من البوابة">تقديري</span>` : ''}` },
          { label: 'المدة', render: (x) => html`<b class="${x.over ? 'c-bad' : ''}">${mins(x.minutes)}</b>` },
          { label: 'القياسي', render: (x) => mins(x.standard) },
          { label: '', render: (x) => (x.invoice_id ? html`<a class="btn sm ghost" href="#/job/${x.invoice_id}">أمر العمل</a>` : '') },
        ], r.done, { emptyText: 'لم تخرج أي سيارة من المغسلة بعد' })}</div>`);
      clearInterval(el._washTimer);
      if (date === today()) el._washTimer = setInterval(() => { if (!el.isConnected || tab !== 'wash') return clearInterval(el._washTimer); load(); }, 30000);
    } else if (tab === 'events') {
      const rows = await api('/cameras/events?date=' + date);
      setSub(`${rows.length} قراءة`);
      el.innerHTML = String(html`${head}<div class="card">${table([
        { label: 'الوقت', render: (x) => ftime(x.at) }, { label: 'الكاميرا', render: (x) => html`${x.device_name || ''}${x.zone && x.zone !== 'gate' ? html` <span class="badge">${zoneName(x.zone)}</span>` : ''}` },
        { label: 'الاتجاه', render: (x) => html`<span class="badge ${x.direction === 'in' ? 'info' : ''}">${DIR[x.direction] || x.direction}</span>` },
        { label: 'الصورة', render: (x) => (x.image_url ? html`<a href="${x.image_url}" target="_blank"><img src="${x.image_url}" style="width:72px;height:40px;object-fit:cover;border-radius:6px" alt=""></a>` : '') },
        { label: 'اللوحة', render: (x) => (x.plate ? plate(x.plate) : html`<span class="faint">غير مقروءة</span>`) },
        { label: 'المحرك', render: (x) => html`<span class="xs muted">${x.engine || '—'}</span>` },
        { label: 'الثقة', render: (x) => (x.confidence ? Math.round(x.confidence * 100) + '%' : '—') },
        { label: 'أمر العمل', render: (x) => (x.visit_id ? html`<span class="badge good">مرتبط</span>` : x.zone && x.zone !== 'gate' && x.plate ? html`<span class="xs muted">توقيت ${zoneName(x.zone)}</span>` : '') },
        { label: 'المراجعة', render: (x) => (x.review_status !== 'auto' ? html`<span class="badge ${RS[x.review_status][0]}">${RS[x.review_status][1]}</span>` : '') },
      ], rows)}</div>`);
    } else {
      const [rows, health] = await Promise.all([api('/cameras/devices'), api('/cameras/health')]);
      const HS = { ok: ['good', 'متصلة'], never: ['', 'لم تتصل بعد'], offline: ['bad', 'مفصولة'], silent: ['warn', 'صامتة — تأكد منها'] }, hs = (id) => HS[health.devices.find((d) => d.id === id)?.state] || ['', 'معطلة'];
      setSub(`${rows.length} جهاز`);
      el.innerHTML = String(html`${head}
        <div class="row mb"><span class="grow"></span>${can('cameras.manage') ? html`<button class="btn primary" data-new-dev>${icon('plus')} إضافة كاميرا</button>` : ''}</div>
        <div class="card">${table([
          { label: 'الكاميرا', render: (x) => html`<b>${x.name}</b><div class="xs muted">${x.location || ''}</div>` },
          { label: 'الموقع', render: (x) => html`<span class="badge ${x.zone && x.zone !== 'gate' ? 'info' : ''}">${zoneName(x.zone)}</span>` }, { label: 'الاتجاه', render: (x) => DIR[x.direction] || x.direction }, { label: 'المفتاح', render: (x) => html`<code class="small">${x.key_prefix}…</code>` },
          { label: 'آخر اتصال', render: (x) => html`<span class="small">${fdt(x.last_seen_at)}</span>` }, { label: 'قراءات اليوم', n: true, render: (x) => int(x.today) },
          { label: 'الحالة', render: (x) => html`<span class="badge ${hs(x.id)[0]}">${hs(x.id)[1]}</span>` },
        ], rows)}</div>
        <div class="card mt"><div class="card-h"><h3>سجل الاتصال والأعطال</h3></div>${table([{ label: 'الوقت', render: (x) => html`<span class="small">${fdt(x.at)}</span>` }, { label: 'الكاميرا', render: (x) => x.device || '—' }, { label: 'الحدث', render: (x) => html`<span class="badge ${{ error: 'bad', warn: 'warn', info: 'good' }[x.level] || ''}">${{ error: 'خطأ', warn: 'تنبيه', info: 'معلومة' }[x.level] || x.level}</span> ${x.message}` }], health.log, { emptyText: 'لا توجد أعطال مسجلة' })}</div>
        <div class="card pad mt"><h3 style="margin:0 0 8px;font-size:15px">${icon('link', 'sm')} ربط الكاميرات الذكية (ANPR)</h3>
          <div class="small mb"><b>كاميرات Hikvision / Dahua / Milesight:</b> ضع هذا العنوان في إعدادات الكاميرا (HTTP Listening / HTTP Push)، والنظام يفهم لغة الكاميرا نفسها:<pre class="small" style="background:var(--bg-2);padding:12px;border-radius:10px;overflow:auto;direction:ltr;text-align:left;margin:8px 0">${esc(location.origin)}/api/cameras/push/cam_xxxxxxxx</pre><span class="muted">المفتاح cam_… يظهر عند إضافة الكاميرا. الصيغ مبنية على الوثائق المنشورة ولم تُجرّب بعد على كاميرا حقيقية.</span></div>
          <div class="small muted">أي كاميرا قراءة لوحات أو جهاز NVR/Edge يدعم Webhook يمكنه إرسال القراءات مباشرة للنظام. عند كل قراءة دخول يتم فتح أمر عمل للسيارة تلقائياً وربطه بالكاميرا.</div>
          <pre class="small" style="background:var(--bg-2);padding:12px;border-radius:10px;overflow:auto;direction:ltr;text-align:left">POST ${esc(location.origin)}/api/cameras/ingest
X-Device-Key: cam_xxxxxxxx
Content-Type: application/json

{ "plate": "12-34567", "direction": "in", "at": "2026-12-09T15:30:00", "confidence": 0.96, "image_url": "https://..." }</pre>
          <div class="xs muted">يدعم إرسال دفعة: <code>{"events":[...]}</code>. كاميرات العد بدون قراءة لوحة ترسل <code>{"direction":"in"}</code> فقط وتُستخدم لمقارنة الأعداد.</div></div>`);
    }
  }
  on(el, 'click', '[data-tab]', (e, a) => { tab = a.dataset.tab; load(); });
  on(el, 'change', '#d', (e) => { date = e.target.value; load(); });
  on(el, 'click', '[data-rev]', async (e, b) => {
    const st = b.dataset.rev;
    const reason = await confirmBox(st === 'violation' ? 'تأكيد اعتبارها مخالفة (خدمة بدون فاتورة)؟ اكتب التفاصيل والإجراء المتخذ.' : 'اكتب سبب عدم وجود فاتورة.', { reason: true, danger: st === 'violation', ok: st === 'violation' ? 'تسجيل مخالفة' : 'حفظ', placeholder: st === 'violation' ? 'التفاصيل / الإجراء' : 'مثال: سيارة موظف، استفسار وغادر...' });
    if (!reason) return;
    try { await api(`/cameras/events/${b.dataset.id}/review`, { method: 'POST', body: { status: st, reason } }); toast('تم حفظ المراجعة'); load(); } catch (err) { errToast(err); }
  });
  on(el, 'click', '[data-fix]', async (e, b) => {
    const v = await confirmBox('اكتب رقم اللوحة الصحيح كما يظهر في الصورة (يدخل في قياس دقة القراءة):', { reason: true, ok: 'تصحيح', placeholder: '12-34567' });
    if (!v) return;
    try { await api(`/cameras/events/${b.dataset.fix}/correct`, { method: 'POST', body: { plate: v } }); toast('تم التصحيح'); load(); } catch (err) { errToast(err); }
  });
  on(el, 'click', '[data-likely]', async (e, b) => {
    try { await api(`/cameras/events/${b.dataset.likely}/correct`, { method: 'POST', body: { plate: b.dataset.p } }); toast('تم تصحيح القراءة ومطابقتها مع الفاتورة'); load(); } catch (err) { errToast(err); }
  });
  on(el, 'click', '[data-sim]', async () => {
    const m0 = { devices: await api('/cameras/devices') };
    const m = modal({
      title: 'محاكاة قراءة كاميرا (للتجربة)',
      body: html`<div class="form"><label class="field"><span>رقم اللوحة</span><input class="input plate" id="sp" placeholder="12-34567"></label><label class="field"><span>الكاميرا</span><select class="input" id="sd">${(m0.devices || []).filter((d) => d.active).map((d) => html`<option value="${d.id}">${d.name} — ${zoneName(d.zone)} (${DIR[d.direction]})</option>`)}</select></label><small class="muted">تُنشئ قراءة دخول وتفتح أمر عمل تلقائياً — مفيدة لتجربة النظام قبل تركيب الكاميرات.</small></div>`,
      footer: html`<button class="btn primary" data-go>إرسال القراءة</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    on(m.el, 'click', '[data-go]', async () => { try { const r = await api('/cameras/simulate', { method: 'POST', body: { plate: $('#sp', m.el).value, device_id: Number($('#sd', m.el).value) || undefined } }); m.close(); const A = { enter: 'دخلت المغسلة — بدأ العداد', exit: `خرجت — بقيت ${mins(r.stay?.minutes)}`, duplicate: 'قراءة مكررة لنفس اللحظة', already_inside: 'السيارة داخل القسم أصلاً', exit_without_entry: 'خروج بدون دخول مسجّل' }; toast(r.stay ? A[r.stay.action] || 'سُجلت القراءة' : 'تم تسجيل القراءة وفتح أمر عمل'); load(); } catch (err) { errToast(err); } });
  });
  on(el, 'click', '[data-new-dev]', () => {
    const m = modal({
      title: 'إضافة كاميرا',
      body: html`<form class="form cols2" id="df"><label class="field"><span>الاسم</span><input class="input" name="name" placeholder="كاميرا المدخل 2"></label><label class="field"><span>الموقع</span><input class="input" name="location"></label>
        <label class="field"><span>مكان الكاميرا</span><select class="input" name="zone" id="zn"><option value="gate">بوابة المركز (تفتح أمر عمل)</option>${(state.meta?.departments || []).map((d) => html`<option value="${d.code}">${d.name} (توقيت بقاء السيارة)</option>`)}</select></label>
        <label class="field"><span>الاتجاه</span><select class="input" name="direction" id="dr"><option value="in">دخول</option><option value="out">خروج</option><option value="both" disabled>دخول وخروج (كاميرا واحدة فوق القسم)</option></select></label>
        <small class="muted full">كاميرا القسم (مثل المغسلة) لا تفتح أوامر عمل ولا تُحسب كدخول للمركز — تسجل وقت دخول السيارة وخروجها من القسم وتحسب الدقائق.</small></form>`,
      footer: html`<button class="btn primary" data-save>إضافة</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    on(m.el, 'change', '#zn', () => { const st = $('#zn', m.el).value !== 'gate', o = $('#dr', m.el).querySelector('[value=both]'); o.disabled = !st; if (st) $('#dr', m.el).value = 'both'; else if ($('#dr', m.el).value === 'both') $('#dr', m.el).value = 'in'; });
    on(m.el, 'click', '[data-save]', async () => {
      try {
        const r = await api('/cameras/devices', { method: 'POST', body: formData($('#df', m.el)) });
        m.close();
        modal({ title: 'مفتاح الجهاز — يظهر مرة واحدة فقط', body: html`<div class="small muted mb">انسخ المفتاح وضعه في إعدادات الكاميرا (Header: X-Device-Key):</div><input class="input ltr" style="direction:ltr" readonly value="${r.key}" onclick="this.select()">`, footer: html`<button class="btn primary" data-close>تم</button>` });
        load();
      } catch (err) { errToast(err); }
    });
  });
  await load();
}
