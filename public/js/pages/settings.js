import { api, html, icon, $, $$, on, money, state, can, table, bindRows, fdt, qs, setQs, modal, formData, toast, errToast, confirmBox, deptChip, esc, picImg, picOf, imageField, bindImageField } from '../lib.js';
import { reloadMeta } from '../app.js';

export default async function (el, _, { setSub }) {
  const TABS = [
    can('settings.manage') && ['business', 'المنشأة والضريبة', 'building'],
    can('settings.manage') && ['services', 'الخدمات والأسعار', 'tag'],
    can('users.manage') && ['users', 'المستخدمون والصلاحيات', 'users'],
    can('branches.manage') && ['branches', 'الفروع', 'building'],
    (can('einvoice.manage') || can('settings.manage')) && ['einvoice', 'جوفوترة (لهذا الفرع)', 'file'],
    can('settings.manage') && ['messaging', 'رسائل العملاء', 'chat'],
    can('settings.manage') && ['customers', 'المواعيد والولاء والشاشة', 'calendar'],
    can('settings.manage') && ['security', 'الأمان والخصوصية', 'shield'],
    (can('settings.manage') || can('apikeys.manage')) && ['ai', 'الذكاء الاصطناعي و API', 'spark'],
  ].filter(Boolean);
  let tab = qs().tab && TABS.some((t) => t[0] === qs().tab) ? qs().tab : TABS[0][0];
  async function save(key, value) {
    await api('/settings/' + key, { method: 'PUT', body: { value } });
    await reloadMeta();
    toast('تم الحفظ');
  }
  async function load() {
    setQs({ tab });
    const s = state.meta.settings;
    const head = html`<div class="tabs">${TABS.map(([k, l, i]) => html`<a href="javascript:void 0" data-tab="${k}" class="${tab === k ? 'on' : ''}">${icon(i, 'sm')} ${l}</a>`)}</div>`;
    if (tab === 'business') {
      setSub('بيانات المنشأة تظهر على الفواتير وفي جوفوترة');
      el.innerHTML = String(html`${head}<div class="grid g2">
        <form class="card pad form cols2" data-key="business"><h3 class="full" style="margin:0;font-size:15px">بيانات المنشأة</h3>
          ${[['name', 'الاسم التجاري'], ['name_en', 'الاسم بالإنجليزية'], ['logo_text', 'اسم الشعار المختصر'], ['tax_number', 'الرقم الضريبي'], ['commercial_reg', 'السجل التجاري'], ['phone', 'الهاتف'], ['city', 'المدينة'], ['city_code', 'رمز المحافظة (JO-AM)'], ['address', 'العنوان']].map(([k, l]) => html`<label class="field ${k === 'address' ? 'full' : ''}"><span>${l}</span><input class="input" name="${k}" value="${s.business[k] || ''}"></label>`)}
          <div class="full"><button class="btn primary">حفظ</button></div></form>
        <div class="col">
          <form class="card pad form cols2" data-key="tax"><h3 class="full" style="margin:0;font-size:15px">الضريبة</h3>
            <label class="field"><span>نسبة ضريبة المبيعات %</span><input class="input" name="rate" value="${s.tax.rate}" inputmode="decimal"></label>
            <label class="check" style="align-self:end"><input type="checkbox" name="prices_include_tax" ${s.tax.prices_include_tax ? 'checked' : ''}> الأسعار شاملة الضريبة</label>
            <div class="full"><button class="btn primary">حفظ</button></div></form>
          <form class="card pad form cols2" data-key="invoice"><h3 class="full" style="margin:0;font-size:15px">الفاتورة</h3>
            <label class="field"><span>بادئة الترقيم</span><input class="input" name="prefix" value="${s.invoice.prefix}" dir="ltr"></label>
            <label class="field"><span>الرقم التسلسلي القادم</span><input class="input" name="next_seq" value="${s.invoice.next_seq}" inputmode="numeric"></label>
            <label class="field full"><span>تذييل الفاتورة</span><input class="input" name="footer" value="${s.invoice.footer}"></label>
            <div class="full"><button class="btn primary">حفظ</button></div></form>
          <form class="card pad form cols3" data-key="alerts"><h3 class="full" style="margin:0;font-size:15px">حدود التنبيهات والرقابة</h3>
            <label class="field"><span>تنبيه خصم فوق %</span><input class="input" name="discount_pct" value="${s.alerts.discount_pct}"></label>
            <label class="field"><span>فرق صندوق فوق (د.أ)</span><input class="input" name="cash_diff" value="${s.alerts.cash_diff}"></label>
            <label class="field"><span>ساعة الفتح</span><input class="input" type="time" name="open" value="${s.hours.open}" data-k2="hours"></label>
            <div class="full"><button class="btn primary">حفظ</button></div></form>
          <form class="card pad form cols2" data-key="oil"><h3 class="full" style="margin:0;font-size:15px">تذكير تغيير الزيت الافتراضي</h3>
            <label class="field"><span>كل (كم)</span><input class="input" name="interval_km" value="${s.oil.interval_km}"></label><label class="field"><span>أو كل (يوم)</span><input class="input" name="interval_days" value="${s.oil.interval_days}"></label>
            <div class="full"><button class="btn primary">حفظ</button></div></form>
        </div></div>`);
    } else if (tab === 'messaging') {
      const M = s.messaging || {};
      const K = { car_ready: 'السيارة جاهزة (عند انتهاء كل الخدمات)', receipt: 'رابط الفاتورة بعد الدفع', oil_reminder: 'تذكير تغيير الزيت (يومياً 10 صباحاً)', appointment: 'تأكيد الموعد', appointment_reminder: 'تذكير قبل الموعد بساعتين', subscription: 'قرب انتهاء الاشتراك' };
      setSub('واتساب / SMS للعملاء');
      el.innerHTML = String(html`${head}<div class="grid g2">
        <form class="card pad form" data-key="messaging"><h3 style="margin:0;font-size:15px">${icon('chat', 'sm')} طريقة الإرسال</h3>
          <label class="check"><input type="checkbox" name="enabled" ${M.enabled ? 'checked' : ''}> تفعيل الرسائل للعملاء</label>
          <div class="field"><span>المزوّد</span><div class="col" style="gap:6px">
            <label class="check"><input type="radio" name="provider" value="link" ${M.provider === 'link' || !M.provider ? 'checked' : ''}> <b>واتساب بضغطة</b> — بدون أي حساب: الرسالة تجهز والكاشير يضغط "إرسال" فتفتح في واتساب جاهزة</label>
            <label class="check"><input type="radio" name="provider" value="whatsapp_cloud" ${M.provider === 'whatsapp_cloud' ? 'checked' : ''}> <b>WhatsApp Business API</b> (Meta) — إرسال تلقائي كامل من رقم المركز</label>
            <label class="check"><input type="radio" name="provider" value="sms_http" ${M.provider === 'sms_http' ? 'checked' : ''}> <b>SMS</b> عبر أي شركة رسائل لديها API</label></div></div>
          <label class="field"><span>رابط النظام العام (يظهر في رسائل الفواتير والحجز)</span><input class="input ltr" name="public_url" value="${M.public_url || ''}" placeholder="https://rashed.example.com"><small>بعد نشر النظام على الإنترنت</small></label>
          <h4 style="margin:6px 0 0;font-size:13px">WhatsApp Business API</h4>
          <label class="field"><span>Phone number ID</span><input class="input ltr" name="wa_phone_id" value="${M.wa_phone_id || ''}"></label>
          <label class="field"><span>Access token</span><input class="input ltr" type="password" name="wa_token" placeholder="${M.wa_token_set ? M.wa_token + ' (محفوظ)' : ''}" autocomplete="new-password"></label>
          <h4 style="margin:6px 0 0;font-size:13px">SMS</h4>
          <label class="field"><span>رابط الإرسال</span><input class="input ltr" name="sms_url" value="${M.sms_url || ''}" placeholder="https://sms.example.jo/send?to={to}&text={text}&sender={sender}"><small>GET مع {to} {text} {sender}، أو رابط يستقبل POST بصيغة JSON</small></label>
          <label class="field"><span>Token (اختياري)</span><input class="input ltr" type="password" name="sms_token" placeholder="${M.sms_token_set ? 'محفوظ' : ''}" autocomplete="new-password"></label>
          <label class="field"><span>اسم المرسل</span><input class="input ltr" name="sms_sender" value="${M.sms_sender || ''}"></label>
          <div><button class="btn primary">حفظ</button></div></form>
        <form class="card pad form" data-key="messaging-auto"><h3 style="margin:0;font-size:15px">الرسائل التلقائية</h3>
          ${Object.entries(K).map(([k, l]) => html`<label class="check"><input type="checkbox" data-auto="${k}" ${M.auto?.[k] !== false ? 'checked' : ''}> ${l}</label>`)}
          <div class="xs muted">العميل الذي يطلب عدم مراسلته يُعلَّم من ملفه ولا تصله أي رسالة.</div>
          <div><button class="btn primary">حفظ</button></div></form>
        <form class="card pad form" data-key="messaging-tpl"><h3 style="margin:0;font-size:15px">قوالب واتساب المعتمدة (WhatsApp Business API)</h3>
          <div class="xs muted">واتساب لا يسمح للمحل ببدء محادثة إلا بقالب وافقت عليه ميتا. اكتب اسم القالب كما هو في WhatsApp Manager. القالب فيه متغير واحد {{1}} يوضع فيه نص الرسالة كاملاً. رمز استعادة كلمة المرور يحتاج قالب من فئة Authentication. أي نوع بلا قالب يذهب لصندوق الإرسال اليدوي (ورمز الاستعادة لا يُرسل أبداً بدون قالب).</div>
          ${Object.entries({ ...K, retention: 'تذكيرات عودة الزبائن (رنا)', reset_code: 'رمز استعادة كلمة المرور' }).map(([k, l]) => html`<label class="field"><span>${l}</span><input class="input ltr" data-tpl="${k}" value="${M.wa_templates?.[k] || ''}" placeholder="template_name"></label>`)}
          <label class="field"><span>لغة القوالب</span><input class="input ltr" name="wa_lang" value="${M.wa_lang || 'ar'}"></label>
          <div><button class="btn primary">حفظ</button></div></form>
      </div>`);
    } else if (tab === 'customers') {
      const B = s.booking || {}, L = s.loyalty || {};
      const disp = await api('/display');
      const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
      setSub('الحجز الإلكتروني، نقاط الولاء، شاشة صالة الانتظار');
      el.innerHTML = String(html`${head}<div class="grid g2">
        <form class="card pad form cols2" data-key="booking"><h3 class="full" style="margin:0;font-size:15px">${icon('calendar', 'sm')} المواعيد</h3>
          <label class="check"><input type="checkbox" name="enabled" ${B.enabled ? 'checked' : ''}> تفعيل المواعيد</label>
          <label class="check"><input type="checkbox" name="online" ${B.online ? 'checked' : ''}> الحجز الإلكتروني للعملاء</label>
          <label class="field"><span>مدة الموعد (دقيقة)</span><input class="input" name="slot_minutes" value="${B.slot_minutes}" inputmode="numeric"></label>
          <label class="field"><span>الحجز حتى (يوم مقدماً)</span><input class="input" name="days_ahead" value="${B.days_ahead}" inputmode="numeric"></label>
          <div class="field full"><span>عدد السيارات في نفس الوقت لكل قسم (0 = لا يقبل مواعيد)</span><div class="row wrap">${state.meta.departments.map((d) => html`<label class="field" style="width:110px"><span class="xs">${d.name}</span><input class="input" data-cap="${d.code}" value="${B.capacity?.[d.code] ?? 1}" inputmode="numeric"></label>`)}</div></div>
          <div class="field full"><span>أيام العطلة</span><div class="row wrap">${DAYS.map((n, i) => html`<label class="check"><input type="checkbox" data-closed="${i}" ${(B.closed_days || []).includes(i) ? 'checked' : ''}> ${n}</label>`)}</div></div>
          <div class="full xs muted">ساعات العمل من إعدادات المنشأة (${s.hours.open} — ${s.hours.close}).</div>
          <div class="full"><button class="btn primary">حفظ</button></div></form>
        <div class="col">
          <form class="card pad form cols2" data-key="loyalty"><h3 class="full" style="margin:0;font-size:15px">${icon('gift', 'sm')} نقاط الولاء</h3>
            <label class="check full"><input type="checkbox" name="enabled" ${L.enabled ? 'checked' : ''}> تفعيل النقاط</label>
            <label class="field"><span>نقاط لكل دينار</span><input class="input" name="earn_per_jod" value="${L.earn_per_jod}" inputmode="decimal"></label>
            <label class="field"><span>قيمة النقطة (د.أ)</span><input class="input" name="point_value" value="${L.point_value}" inputmode="decimal"></label>
            <label class="field"><span>أقل عدد للاستبدال</span><input class="input" name="min_redeem" value="${L.min_redeem}" inputmode="numeric"></label>
            <div class="full xs muted">مثال: 1 نقطة/دينار وقيمة 0.01 = خصم 1% من المشتريات.</div>
            <div class="full"><button class="btn primary">حفظ</button></div></form>
          <div class="card pad"><h3 style="margin:0 0 8px;font-size:15px">${icon('tv', 'sm')} شاشة صالة الانتظار</h3>
            <div class="small muted mb">افتح الرابط على تلفزيون الصالة (Smart TV أو Chromecast): يظهر كل سيارة ومرحلتها (بالانتظار، في المغسلة منذ X دقيقة، جاهزة). أرقام اللوحات تظهر جزئياً.</div>
            ${disp.path ? html`<input class="input ltr" readonly value="${location.origin + disp.path}" onclick="this.select()"><div class="row mt"><a class="btn sm" href="${disp.path}" target="_blank">فتح الشاشة</a><button class="btn sm ghost" data-newscreen>رابط جديد (يُبطل القديم)</button></div>`
              : html`<button class="btn primary" data-newscreen>إنشاء رابط الشاشة</button>`}</div>
        </div></div>`);
    } else if (tab === 'security') {
      const S = s.security || {}, P = s.privacy || {};
      const users = await api('/users');
      setSub('التحقق بخطوتين، الاحتفاظ بصور الكاميرات');
      el.innerHTML = String(html`${head}<div class="grid g2">
        <form class="card pad form" data-key="security"><h3 style="margin:0;font-size:15px">${icon('shield', 'sm')} التحقق بخطوتين (2FA)</h3>
          <div class="small muted">رمز من تطبيق على الموبايل مع كلمة المرور — حتى لو سُرقت كلمة المرور لا يدخل أحد. فعّله لحسابك من "حسابي" (أيقونة المفتاح أسفل القائمة).</div>
          <div class="field"><span>إلزامي لهذه الأدوار</span><div class="row wrap">${Object.entries({ owner: 'المالك', manager: 'المدير العام', accountant: 'المحاسب', dept_manager: 'مدير قسم', cashier: 'كاشير', worker: 'عامل' }).map(([k, v]) => html`<label class="check"><input type="checkbox" data-role2fa="${k}" ${(S.require_2fa_roles || []).includes(k) ? 'checked' : ''}> ${v}</label>`)}</div>
            <small>من لم يفعّله يُطلب منه التفعيل عند دخوله ولا يستطيع استخدام النظام قبله.</small></div>
          <div class="small">${users.filter((u) => u.active).map((u) => html`<span class="badge ${u.totp_enabled ? 'good' : ''}" style="margin:2px">${u.name} ${u.totp_enabled ? '✓' : '✗'}</span>`)}</div>
          <div><button class="btn primary">حفظ</button></div></form>
        <form class="card pad form" data-key="privacy"><h3 style="margin:0;font-size:15px">${icon('camera', 'sm')} خصوصية الكاميرات</h3>
          <label class="field"><span>حذف صور اللوحات بعد (يوم)</span><input class="input" name="snapshot_days" value="${P.snapshot_days}" inputmode="numeric"><small>يتم الحذف تلقائياً كل ليلة الساعة 3</small></label>
          <label class="field"><span>حذف سجلات القراءات بعد (يوم)</span><input class="input" name="event_days" value="${P.event_days}" inputmode="numeric"></label>
          <label class="field"><span>نص اللافتة للعملاء</span><textarea class="input" name="notice" rows="3">${P.notice || ''}</textarea><small>يظهر في صفحة الحجز وشاشة الانتظار — اطبعه وعلّقه عند المدخل</small></label>
          <div class="row"><button class="btn primary">حفظ</button><button type="button" class="btn ghost" data-purge>احذف الصور القديمة الآن</button></div></form>
      </div>`);
    } else if (tab === 'services') {
      const rows = await api('/services?all=1');
      setSub(`${rows.length} خدمة — تغيير السعر يُسجل في سجل التدقيق`);
      el.innerHTML = String(html`${head}<div class="row mb"><span class="grow"></span><button class="btn primary" data-new-svc>${icon('plus')} خدمة جديدة</button></div>
        <div class="card">${table([
          { label: 'الخدمة', render: (r) => html`<div class="row" style="gap:10px">${picImg(r, 40)}<b>${r.name}</b>${!r.active ? html` <span class="badge">موقوفة</span>` : ''}</div>` }, { label: 'القسم', render: (r) => deptChip(r.dept) },
          { label: 'نوع السيارة', render: (r) => (r.size_class ? state.meta.sizeClasses[r.size_class] : html`<span class="faint">الكل</span>`) },
          { label: 'المدة القياسية', n: true, render: (r) => (r.est_minutes ? r.est_minutes + ' د' : '—') },
          { label: 'تكلفة العمالة', n: true, render: (r) => money(r.labor_cost, 3) }, { label: 'السعر', n: true, render: (r) => html`<b>${money(r.price, 3)}</b>` },
        ], rows, { onRow: true })}</div>`);
      bindRows(el, rows, svcModal);
    } else if (tab === 'users') {
      const [users, roles, emps] = await Promise.all([api('/users'), api('/roles'), api('/employees')]);
      setSub(`${users.length} مستخدم`);
      el.innerHTML = String(html`${head}<div class="row mb"><span class="grow"></span><button class="btn primary" data-new-user>${icon('plus')} مستخدم جديد</button></div>
        <div class="card">${table([
          { label: 'المستخدم', render: (r) => html`<b>${r.name}</b><div class="xs muted ltr">${r.username}</div>` }, { label: 'الدور', render: (r) => html`<span class="badge ${r.role === 'owner' ? 'gold' : ''}">${r.roleName}</span>${r.extra_perms?.length ? html` <span class="badge info" title="صلاحيات إضافية">+${r.extra_perms.length}</span>` : ''}` },
          { label: 'الفروع', render: (r) => (r.branches?.length ? r.branches.map((b) => html`<span class="badge">${state.meta.branches.find((x) => x.id === b)?.short_name || '#' + b}</span> `) : html`<span class="badge gold">كل الفروع</span>`) },
          { label: 'الأقسام', render: (r) => (r.depts.length ? r.depts.map(deptChip) : html`<span class="faint small">كل الأقسام</span>`) },
          { label: 'آخر دخول', render: (r) => html`<span class="small muted">${fdt(r.last_login_at)}</span>` },
          { label: 'خطوتين', render: (r) => (r.totp_enabled ? html`<span class="badge good">${icon('shield', 'sm')}</span>` : html`<span class="faint">—</span>`) },
          { label: 'الحالة', render: (r) => html`<span class="badge ${r.active ? 'good' : 'bad'}">${r.active ? 'فعّال' : 'معطّل'}</span>` },
        ], users, { onRow: true })}</div>
        <div class="card mt"><div class="card-h"><h3>مصفوفة الصلاحيات</h3><span class="sub">صلاحيات منفصلة للعمال والمدراء</span></div>
          <div class="tbl-wrap"><table class="tbl"><thead><tr><th>الصلاحية</th>${roles.roles.map((r) => html`<th style="text-align:center">${r.name}</th>`)}</tr></thead><tbody>
          ${Object.entries(roles.permissions).map(([p, l]) => html`<tr><td class="small">${l}</td>${roles.roles.map((r) => html`<td style="text-align:center">${r.perms.includes(p) ? html`<span class="c-good">${icon('check', 'sm')}</span>` : html`<span class="faint">—</span>`}</td>`)}</tr>`)}
          </tbody></table></div></div>`);
      el._u = { users, roles, emps };
      bindRows(el, users, (u) => userModal(u));
    } else if (tab === 'branches') {
      const list = await api('/branches');
      setSub(`${list.length} فرع — كل فرع معزول ببياناته وموظفيه وفواتيره`);
      el.innerHTML = String(html`${head}<div class="row mb"><span class="grow"></span><button class="btn primary" data-new-branch>${icon('plus')} فرع جديد</button></div>
        <div class="grid g3">${list.map((b) => html`<div class="card pad branch-card col" style="--bc:${b.color};gap:6px">
          <div class="row"><b class="grow">${b.name}</b><span class="badge ${b.active ? 'good' : ''}">${b.active ? 'فعّال' : 'موقوف'}</span></div>
          <div class="xs muted">${b.code} · فواتير ${b.invoice_prefix}-${new Date().getFullYear()}-… (التالي ${b.next_seq})</div>
          <div class="small">${b.address || ''} ${b.phone ? '· ' + b.phone : ''}</div>
          <div class="row wrap" style="gap:4px">${b.depts.map(deptChip)}</div>
          <div class="row xs"><span class="badge ${b.tax_number ? 'good' : 'warn'}">الرقم الضريبي ${b.tax_number || 'غير مدخل'}</span><span class="badge ${b.einvoice.enabled ? 'good' : ''}">جوفوترة ${b.einvoice.enabled ? 'مفعّلة' : 'غير مفعّلة'}</span></div>
          <button class="btn sm" data-edit-branch="${b.id}">${icon('edit', 'sm')} تعديل</button></div>`)}</div>`);
      el._branches = list;
    } else if (tab === 'einvoice') {
      const e = state.meta.branch.einvoice;
      setSub(`بيانات الربط من بوابة جوفوترة لفرع: ${state.meta.branch.name} — لكل فرع رقم ضريبي وتسلسل مصدر دخل خاص`);
      el.innerHTML = String(html`${head}<form class="card pad form cols2" data-key="branch-einvoice" style="max-width:820px">
        <label class="check full"><input type="checkbox" name="enabled" ${e.enabled ? 'checked' : ''}> تفعيل الفوترة الإلكترونية</label>
        <label class="field"><span>طريقة الإرسال</span><select class="input" name="mode"><option value="manual" ${e.mode === 'manual' ? 'selected' : ''}>يدوي (من صفحة الفوترة الإلكترونية)</option><option value="auto" ${e.mode === 'auto' ? 'selected' : ''}>تلقائي عند إصدار كل فاتورة</option></select></label>
        <label class="field"><span>نوع المكلف</span><select class="input" name="taxpayer_type"><option value="2" ${e.taxpayer_type === '2' ? 'selected' : ''}>مسجل في ضريبة المبيعات العامة</option><option value="1" ${e.taxpayer_type === '1' ? 'selected' : ''}>ضريبة دخل فقط (غير مسجل بالمبيعات)</option><option value="3" ${e.taxpayer_type === '3' ? 'selected' : ''}>ضريبة خاصة</option></select></label>
        <label class="field"><span>تسلسل مصدر الدخل</span><input class="input" name="income_source_sequence" value="${e.income_source_sequence}" dir="ltr"></label>
        <label class="field"><span>Client ID</span><input class="input" name="client_id" value="${e.client_id}" dir="ltr" autocomplete="off"></label>
        <label class="field"><span>Secret Key</span><input class="input" name="secret_key" type="password" value="${e.secret_key}" dir="ltr" autocomplete="new-password"></label>
        <label class="field full"><span>عنوان الخدمة (Endpoint)</span><input class="input" name="endpoint" value="${e.endpoint}" dir="ltr"></label>
        <div class="full alert alert-warn"><span class="ic-box">${icon('alert', 'sm')}</span><div class="small">قبل التفعيل الفعلي: أرسل فواتير تجريبية واحصل على قبولها من جوفوترة، وتأكد من الرقم الضريبي للفرع في تبويب الفروع. المفاتيح تُحفظ مشفرة العرض ولا تظهر كاملة بعد الحفظ.</div></div>
        <div class="full"><button class="btn primary">حفظ</button></div></form>`);
    } else {
      const keys = can('apikeys.manage') ? await api('/apikeys') : [];
      const ai = s.ai;
      setSub('الراشد AI — النموذج الذكي الخاص بالمركز + مفاتيح API لربط أي نظام');
      el.innerHTML = String(html`${head}<div class="grid g2">
        ${can('settings.manage') ? html`<form class="card pad form" data-key="ai"><h3 style="margin:0;font-size:15px">${icon('spark', 'sm')} الراشد AI</h3>
          <div class="small muted">النموذج الذكي الخاص بالراشد: يربط الموظفين الافتراضيين التسعة بالمحادثة الحرة ويكتب رأي كل واحد منهم في تقريره اليومي، ويقرأ لوحات السيارات من صور الكاميرا عند ضعف الثقة. كل التقارير تعمل حتى بدون تفعيله.</div>
          <label class="check"><input type="checkbox" name="enabled" ${ai.enabled !== false ? 'checked' : ''}> تفعيل الراشد AI</label>
          <label class="field"><span>مفتاح التفعيل ${ai.env_key ? html`<span class="badge good">مضبوط على الخادم</span>` : ai.api_key_set ? html`<span class="badge good">محفوظ</span>` : ''}</span><input class="input" type="password" name="api_key" value="${ai.api_key}" dir="ltr" placeholder="${ai.env_key ? 'مضبوط على الخادم — اتركه فارغاً' : ''}" autocomplete="new-password"></label>
          <label class="field"><span>مستوى النموذج</span><select class="input" name="tier">${[['fast', 'سريع — ردود خلال ثوانٍ (موصى به)'], ['smart', 'ذكي — تحليل أعمق وأبطأ'], ['pro', 'متقدم — أعلى دقة (حسب الاشتراك)']].map(([v, t]) => html`<option value="${v}" ${(ai.tier || 'fast') === v ? 'selected' : ''}>${t}</option>`)}</select></label>
          <div class="row" style="gap:8px"><button class="btn primary">حفظ</button><button type="button" class="btn ghost" data-ai-test>${icon('spark', 'sm')} اختبار الاتصال</button><span class="small" id="aiTest"></span></div></form>` : ''}
        ${can('apikeys.manage') ? html`<div class="card pad"><div class="row"><h3 style="margin:0;font-size:15px" class="grow">${icon('key', 'sm')} واجهة الربط البرمجية (API)</h3><button class="btn sm primary" data-new-key>${icon('plus', 'sm')} مفتاح جديد</button></div>
          <div class="small muted mt-s">لربط أي وكيل ذكاء اصطناعي أو نظام خارجي (تقارير، Power BI، أتمتة). الوثائق: <a href="/api/v1/openapi.json" target="_blank" class="ltr"><b>/api/v1/openapi.json</b></a></div>
          <pre class="small" style="background:var(--bg-2);padding:10px;border-radius:10px;direction:ltr;text-align:left;overflow:auto">curl -H "Authorization: Bearer rk_..." ${esc(location.origin)}/api/v1/summary</pre>
          ${table([{ label: 'الاسم', render: (k) => html`<b>${k.name}</b><div class="xs muted ltr">${k.prefix}…</div>` }, { label: 'الصلاحية', render: (k) => k.scopes.join(' + ') }, { label: 'آخر استخدام', render: (k) => html`<span class="small">${fdt(k.last_used_at)}</span>` },
            { label: '', render: (k) => (k.revoked ? html`<span class="badge bad">ملغى</span>` : html`<button class="btn xs danger" data-revoke="${k.id}">إلغاء</button>`) }], keys, { emptyText: 'لا توجد مفاتيح' })}</div>` : ''}
      </div>`);
    }
  }
  function svcModal(sv = {}) {
    const m = modal({
      title: sv.id ? sv.name : 'خدمة جديدة',
      body: html`<form class="form cols2" id="sf">
        <label class="field full"><span>اسم الخدمة</span><input class="input" name="name" value="${sv.name || ''}"></label>
        <label class="field"><span>القسم</span><select class="input" name="dept">${state.meta.departments.map((d) => html`<option value="${d.code}" ${d.code === sv.dept ? 'selected' : ''}>${d.name}</option>`)}</select></label>
        <label class="field"><span>نوع السيارة</span><select class="input" name="size_class"><option value="">كل الأنواع</option>${Object.entries(state.meta.sizeClasses).map(([k, v]) => html`<option value="${k}" ${k === sv.size_class ? 'selected' : ''}>${v}</option>`)}</select></label>
        <label class="field"><span>السعر (د.أ)</span><input class="input" name="price" value="${sv.price ?? ''}" inputmode="decimal"></label>
        <label class="field"><span>المدة القياسية (دقيقة)</span><input class="input" name="est_minutes" value="${sv.est_minutes ?? ''}" inputmode="numeric"></label>
        <label class="field"><span>تكلفة العمالة المباشرة (د.أ)</span><input class="input" name="labor_cost" value="${sv.labor_cost ?? 0}" inputmode="decimal"><small>اختياري — لحساب ربحية الخدمة بدقة</small></label>
        ${imageField(sv.image, picOf({ ...sv, image: null }))}
        ${sv.id ? html`<label class="check"><input type="checkbox" name="active" ${sv.active ? 'checked' : ''}> فعّالة</label>` : ''}</form>`,
      footer: html`<button class="btn primary" data-save>حفظ</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    bindImageField(m.el, picOf({ ...sv, image: null }));
    on(m.el, 'click', '[data-save]', async () => { try { const f = formData($('#sf', m.el)); if (sv.id) await api('/services/' + sv.id, { method: 'PUT', body: f }); else await api('/services', { method: 'POST', body: f }); m.close(); toast('تم الحفظ'); load(); } catch (e) { errToast(e); } });
  }
  function userModal(u = {}) {
    const { roles, emps } = el._u;
    const m = modal({
      title: u.id ? u.name : 'مستخدم جديد',
      body: html`<form class="form cols2" id="uf">
        <label class="field"><span>الاسم</span><input class="input" name="name" value="${u.name || ''}"></label>
        <label class="field"><span>اسم الدخول</span><input class="input" name="username" value="${u.username || ''}" dir="ltr" ${u.id ? 'disabled' : ''}></label>
        <label class="field"><span>الدور</span><select class="input" name="role">${roles.roles.filter((r) => r.code !== 'owner' || state.user.role === 'owner').map((r) => html`<option value="${r.code}" ${r.code === u.role ? 'selected' : ''}>${r.name}</option>`)}</select></label>
        <label class="field"><span>الموبايل (لاستعادة كلمة المرور)</span><input class="input ltr" name="phone" value="${u.phone || ''}" placeholder="07XXXXXXXX"></label>
        <label class="field"><span>مرتبط بالموظف</span><select class="input" name="employee_id"><option value="">—</option>${emps.map((e) => html`<option value="${e.id}" ${e.id === u.employee_id ? 'selected' : ''}>${e.name}</option>`)}</select></label>
        ${state.meta.branches.length > 1 ? html`<div class="field full"><span>الفروع المسموحة (اتركها فارغة = كل الفروع)</span><div class="row wrap">${state.meta.branches.map((b) => html`<label class="check"><input type="checkbox" data-br="${b.id}" ${u.branches?.includes(b.id) ? 'checked' : ''}> ${b.name}</label>`)}</div></div>` : ''}
        <div class="field full"><span>الأقسام المسموحة (اتركها فارغة = كل الأقسام)</span><div class="row wrap">${state.meta.allDepartments.map((d) => html`<label class="check"><input type="checkbox" data-dep="${d.code}" ${u.depts?.includes(d.code) ? 'checked' : ''}> ${d.name}</label>`)}</div></div>
        <label class="field"><span>${u.id ? 'كلمة مرور جديدة (اختياري)' : 'كلمة المرور'}</span><input class="input" type="password" name="password" autocomplete="new-password" dir="ltr"><small>8 أحرف على الأقل — يُطلب تغييرها عند أول دخول</small></label>
        ${u.id ? html`<label class="check" style="align-self:end"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}> الحساب فعّال</label>` : ''}
        <div class="field full"><span>صلاحيات إضافية لهذا المستخدم <small class="muted">(فوق صلاحيات دوره — لا تشمل إدارة المستخدمين والإعدادات والنسخ الاحتياطي)</small></span><div class="row wrap" id="xp" style="gap:6px 14px"></div></div></form>
        ${u.id ? html`<div class="row wrap mt"><button class="btn sm" data-rlink>${icon('key', 'sm')} رابط إعادة تعيين كلمة المرور</button>
          ${u.totp_enabled && state.user.role === 'owner' ? html`<button class="btn sm ghost" data-r2fa>إلغاء التحقق بخطوتين (فقد موبايله)</button>` : ''}</div><div id="rl"></div>` : ''}`,
      footer: html`<button class="btn primary" data-save>حفظ</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    // extra permissions = everything the granter has, minus what the chosen role already includes and owner-level powers
    const drawExtras = () => {
      const role = roles.roles.find((r) => r.code === $('[name=role]', m.el).value);
      const have = new Set(role?.perms || []);
      const boxes = [...m.el.querySelectorAll('[data-xp]')];
      const keep = new Set(boxes.filter((c) => c.checked).map((c) => c.dataset.xp));
      const opts = Object.entries(roles.permissions).filter(([p]) => !have.has(p) && !(roles.notGrantable || []).includes(p) && can(p));
      $('#xp', m.el).innerHTML = opts.length ? String(html`${opts.map(([p, label]) => html`<label class="check small"><input type="checkbox" data-xp="${p}" ${keep.has(p) || (!m.el._xpInit && u.extra_perms?.includes(p)) ? 'checked' : ''}> ${label}</label>`)}`) : '<span class="xs muted">هذا الدور عنده كل الصلاحيات المتاحة</span>';
      m.el._xpInit = true;
    };
    drawExtras();
    on(m.el, 'change', '[name=role]', drawExtras);
    on(m.el, 'click', '[data-rlink]', async () => {
      try {
        const r = await api(`/users/${u.id}/reset-link`, { method: 'POST' });
        const url = location.origin + r.path;
        $('#rl', m.el).innerHTML = String(html`<div class="small muted mt">أرسله للموظف — يعمل مرة واحدة خلال ${r.expires_hours} ساعة:</div><input class="input ltr" readonly value="${url}" onclick="this.select()">
          ${r.phone ? html`<a class="btn sm good mt" target="_blank" rel="noopener" href="https://wa.me/${r.phone}?text=${encodeURIComponent('رابط تعيين كلمة مرور جديدة لنظام الراشد (صالح 24 ساعة): ' + url)}">${icon('chat', 'sm')} إرسال عبر واتساب</a>` : ''}`);
      } catch (err) { errToast(err); }
    });
    on(m.el, 'click', '[data-r2fa]', async () => {
      const reason = await confirmBox(`إلغاء التحقق بخطوتين لـ ${u.name}؟ سيحتاج لتفعيله من جديد.`, { reason: true, danger: true });
      if (!reason) return;
      try { await api(`/users/${u.id}/reset-2fa`, { method: 'POST', body: { reason } }); toast('تم'); m.close(); load(); } catch (err) { errToast(err); }
    });
    on(m.el, 'click', '[data-save]', async () => {
      const f = formData($('#uf', m.el));
      f.depts = $$('[data-dep]', m.el).filter((c) => c.checked).map((c) => c.dataset.dep);
      if ($$('[data-br]', m.el).length) f.branches = $$('[data-br]', m.el).filter((c) => c.checked).map((c) => Number(c.dataset.br));
      f.employee_id = f.employee_id ? Number(f.employee_id) : null;
      f.extra_perms = [...m.el.querySelectorAll('[data-xp]')].filter((c) => c.checked).map((c) => c.dataset.xp);
      if (u.id && !f.password) delete f.password;
      try { if (u.id) await api('/users/' + u.id, { method: 'PUT', body: f }); else await api('/users', { method: 'POST', body: f }); m.close(); toast('تم الحفظ'); load(); } catch (e) { errToast(e); }
    });
  }
  on(el, 'click', '[data-tab]', (e, a) => { tab = a.dataset.tab; load(); });
  el.addEventListener('submit', async (e) => {
    const form = e.target.closest('form[data-key]');
    if (!form) return;
    e.preventDefault();
    const key = form.dataset.key;
    const f = formData(form);
    if (key === 'branch-einvoice') {
      try { await api('/branches/' + state.meta.branch.id, { method: 'PUT', body: { einvoice: f } }); await reloadMeta(); toast('تم حفظ إعدادات جوفوترة للفرع'); load(); } catch (err) { errToast(err); }
      return;
    }
    try {
      if (key === 'alerts') { const open = f.open; delete f.open; await api('/settings/hours', { method: 'PUT', body: { value: { open } } }); }
      if (key === 'tax') f.rate = Number(f.rate);
      if (key === 'invoice') f.next_seq = Number(f.next_seq);
      if (key === 'messaging') { for (const k of ['wa_token', 'sms_token']) if (!f[k]) delete f[k]; }
      if (key === 'messaging-tpl') { await save('messaging', { wa_lang: f.wa_lang || 'ar', wa_templates: Object.fromEntries($$('[data-tpl]', form).map((c) => [c.dataset.tpl, c.value.trim()]).filter(([, v]) => /^[a-z0-9_]{1,512}$/.test(v))) }); return load(); }
      if (key === 'messaging-auto') { await save('messaging', { auto: Object.fromEntries($$('[data-auto]', form).map((c) => [c.dataset.auto, c.checked])) }); return load(); }
      if (key === 'booking') { f.slot_minutes = Number(f.slot_minutes); f.days_ahead = Number(f.days_ahead); f.capacity = Object.fromEntries($$('[data-cap]', form).map((c) => [c.dataset.cap, Number(c.value) || 0])); f.closed_days = $$('[data-closed]', form).filter((c) => c.checked).map((c) => Number(c.dataset.closed)); }
      if (key === 'loyalty') { f.earn_per_jod = Number(f.earn_per_jod); f.point_value = Number(f.point_value); f.min_redeem = Number(f.min_redeem); }
      if (key === 'security') { f.require_2fa_roles = $$('[data-role2fa]', form).filter((c) => c.checked).map((c) => c.dataset.role2fa); if (f.require_2fa_roles.includes(state.user.role) && !state.user.totp_enabled && !(await confirmBox('فعّل التحقق بخطوتين لحسابك أولاً، وإلا سيطلب منك النظام تفعيله فوراً. متابعة؟'))) return; }
      if (key === 'privacy') { f.snapshot_days = Number(f.snapshot_days); f.event_days = Number(f.event_days); }
      await save(key, f);
      load();
    } catch (err) { errToast(err); }
  });
  on(el, 'click', '[data-new-svc]', () => svcModal());
  on(el, 'click', '[data-newscreen]', async () => { try { await api('/display', { method: 'POST' }); load(); } catch (err) { errToast(err); } });
  on(el, 'click', '[data-purge]', async () => { try { const r = await api('/cameras/purge', { method: 'POST' }); toast(`حُذفت ${r.files} صورة`); } catch (err) { errToast(err); } });
  on(el, 'click', '[data-new-branch]', () => branchModal());
  on(el, 'click', '[data-edit-branch]', (e, b) => branchModal(el._branches.find((x) => x.id == b.dataset.editBranch)));
  function branchModal(b = null) {
    const m = modal({
      title: b ? `تعديل ${b.name}` : 'فرع جديد', size: 'wide',
      body: html`<form class="form cols3" id="bf">
        <label class="field span2"><span>اسم الفرع</span><input class="input" name="name" value="${b?.name || ''}" placeholder="الراشد — الزرقاء"></label>
        <label class="field"><span>الاسم المختصر</span><input class="input" name="short_name" value="${b?.short_name || ''}"></label>
        <label class="field"><span>رمز الفرع (إنجليزي)</span><input class="input" name="code" value="${b?.code || ''}" dir="ltr" ${b ? 'disabled' : ''} placeholder="ZARQA"></label>
        <label class="field"><span>بادئة أرقام الفواتير</span><input class="input" name="invoice_prefix" value="${b?.invoice_prefix || ''}" dir="ltr" placeholder="RZ"><small>فريدة لكل فرع</small></label>
        <label class="field"><span>اللون</span><input class="input" type="color" name="color" value="${b?.color || '#C9A227'}" style="padding:4px"></label>
        <label class="field"><span>الهاتف</span><input class="input" name="phone" value="${b?.phone || ''}" dir="ltr"></label>
        <label class="field span2"><span>العنوان</span><input class="input" name="address" value="${b?.address || ''}"></label>
        <label class="field"><span>الرقم الضريبي للفرع</span><input class="input" name="tax_number" value="${b?.tax_number || ''}" dir="ltr"></label>
        <label class="field"><span>السجل التجاري</span><input class="input" name="commercial_reg" value="${b?.commercial_reg || ''}" dir="ltr"></label>
        <label class="field"><span>رمز المحافظة</span><input class="input" name="city_code" value="${b?.city_code || 'JO-AM'}" dir="ltr"></label>
        <div class="field full"><span>الأقسام في هذا الفرع</span><div class="row wrap">${state.meta.allDepartments.map((d) => html`<label class="check"><input type="checkbox" data-bd="${d.code}" ${!b || b.depts.includes(d.code) ? 'checked' : ''}> ${d.name}</label>`)}</div></div>
        ${!b ? html`<label class="field full"><span>نسخ قائمة الخدمات والأسعار والأصناف من فرع</span><select class="input" name="copy_from"><option value="">— فرع فارغ —</option>${state.meta.branches.map((x) => html`<option value="${x.id}" ${x.id === state.meta.branch.id ? 'selected' : ''}>${x.name}</option>`)}</select><small>تُنسخ الأسعار والأصناف بدون كميات — المخزون يبدأ من الصفر</small></label>`
          : html`<label class="check"><input type="checkbox" name="active" ${b.active ? 'checked' : ''}> الفرع فعّال</label>`}
      </form>`,
      footer: html`<button class="btn primary" data-save>حفظ</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    on(m.el, 'click', '[data-save]', async () => {
      const f = formData($('#bf', m.el));
      f.depts = $$('[data-bd]', m.el).filter((c) => c.checked).map((c) => c.dataset.bd);
      if (!f.depts.length) return toast('اختر قسماً واحداً على الأقل', 'err');
      try {
        if (b) await api('/branches/' + b.id, { method: 'PUT', body: f }); else await api('/branches', { method: 'POST', body: f });
        m.close(); toast('تم الحفظ'); await reloadMeta(); location.reload();
      } catch (err) { errToast(err); }
    });
  }
  on(el, 'click', '[data-new-user]', () => userModal());
  on(el, 'click', '[data-ai-test]', async (e, b) => {
    const out = $('#aiTest', el); b.disabled = true; out.textContent = 'جارٍ الاختبار…';
    try { const r = await api('/ai/test', { method: 'POST', body: {} }); out.innerHTML = String(html`<span class="c-good">✓ يعمل — رد خلال ${(r.ms / 1000).toFixed(1)} ث</span>`); out.title = r.answer; }
    catch (err) { out.innerHTML = String(html`<span class="c-bad">${err.message}</span>`); }
    b.disabled = false;
  });
  on(el, 'click', '[data-new-key]', async () => {
    const m = modal({
      title: 'مفتاح API جديد',
      body: html`<div class="form"><label class="field"><span>الاسم</span><input class="input" id="kn" placeholder="مثال: وكيل التقارير"></label><label class="check"><input type="checkbox" id="kw"> السماح بالكتابة (تسجيل دخول سيارات)</label></div>`,
      footer: html`<button class="btn primary" data-go>إنشاء</button><button class="btn ghost" data-close>إلغاء</button>`,
    });
    on(m.el, 'click', '[data-go]', async () => {
      try {
        const r = await api('/apikeys', { method: 'POST', body: { name: $('#kn', m.el).value, write: $('#kw', m.el).checked } });
        m.close();
        modal({ title: 'انسخ المفتاح — لن يظهر مرة أخرى', body: html`<input class="input" style="direction:ltr" readonly value="${r.key}" onclick="this.select()">`, footer: html`<button class="btn primary" data-close>تم</button>` });
        load();
      } catch (e) { errToast(e); }
    });
  });
  on(el, 'click', '[data-revoke]', async (e, b) => { if (await confirmBox('إلغاء المفتاح نهائياً؟', { danger: true })) { await api(`/apikeys/${b.dataset.revoke}/revoke`, { method: 'POST' }); load(); } });
  await load();
}
