// Al-Rashed Content Studio (استوديو المحتوى): Lian (marketing) + Sara (production) under Issa.
// Overview · calendar · production board · awaiting approval · scheduled & published · campaigns · library · performance · costs · brand kit
import { api, html, raw, icon, $, $$, on, can, table, bindRows, fdt, fdate, money, int, pct, qs, setQs, today, addDays, modal, toast, errToast, confirmBox, formData, empty, esc, state } from '../lib.js';
import { uploadFile, sampleFootage, render, renderCover } from '../studio-render.js';

const TABS = [
  ['home', 'اللوحة', 'chart'], ['calendar', 'التقويم', 'calendar'], ['board', 'قيد الإنتاج', 'video'], ['approvals', 'بانتظار موافقتك', 'check'],
  ['published', 'مجدول ومنشور', 'send'], ['campaigns', 'الحملات', 'megaphone'], ['library', 'المكتبة', 'file'], ['performance', 'الأداء والتعلّم', 'trend'],
  ['costs', 'السجل والتكلفة', 'wallet'], ['brand', 'الهوية والنشر', 'palette'],
];
const ST_COLOR = { idea: '#94a3b8', script: '#a78bfa', shooting: '#60a5fa', editing: '#38bdf8', review: '#f59e0b', awaiting_approval: 'var(--gold)', changes: '#fb923c',
  approved: '#34d399', scheduled: '#10b981', publishing: '#10b981', ready_to_publish: '#ef4444', published: '#22c55e', rejected: '#f43f5e', archived: '#64748b' };
const badge = (meta, s) => html`<span class="badge" style="border-color:${ST_COLOR[s] || 'var(--line)'};color:${ST_COLOR[s] || 'inherit'}">${meta.statuses[s] || s}</span>`;
const fileUrl = (id) => `/api/content/assets/${id}/file`;
const deptName = (meta, c) => meta.departments.find((d) => d.code === c)?.name || c || '—';

export default async function (el, params, { setSub }) {
  let meta = await api('/content/meta');
  const tabs = TABS.filter(([k]) => (k === 'approvals' ? meta.can.approve || meta.can.manage : k === 'brand' ? meta.can.manage || meta.can.approve : meta.can.manage || meta.can.approve));
  let tab = qs().tab || (meta.can.approve && meta.pipeline.awaiting ? 'approvals' : 'home');
  let calStart = qs().week || weekStart(today());
  let root = el;
  const head = () => html`<div class="tabs">${tabs.map(([k, l, i]) => html`<a href="javascript:void 0" data-tab="${k}" class="${tab === k ? 'on' : ''}">${icon(i, 'sm')} ${l}${k === 'approvals' && meta.pipeline.awaiting ? html` <b class="badge" style="background:var(--gold);color:#000">${meta.pipeline.awaiting}</b>` : ''}</a>`)}</div>`;
  const kpi = (lbl, val, sub = '', cls = '') => html`<div class="card kpi ${cls}"><div class="lbl">${lbl}</div><div class="val">${val}</div><div class="delta muted">${sub}</div></div>`;

  on(el, 'click', '[data-tab]', (e, a) => { tab = a.dataset.tab; load(); });
  if (params?.[0]) setTimeout(() => openPost(Number(params[0])), 50);

  async function load() {
    root = document.createElement('div'); el.replaceChildren(root);
    setQs({ tab, week: tab === 'calendar' ? calStart : '' });
    root.innerHTML = String(html`${head()}<div class="muted small">…</div>`);
    try {
      meta = await api('/content/meta');
      const p = meta.pipeline;
      setSub(`${int(p.awaiting)} بانتظار موافقتك · ${int(p.by.shooting || 0)} بانتظار التصوير · ${int(p.by.editing || 0)} قيد المونتاج · ${int(p.published_7d)} منشور هذا الأسبوع`);
      const fn = { home, calendar, board, approvals, published, campaigns, library, performance, costs, brand }[tab];
      await fn();
    } catch (e) { errToast(e); }
  }
  const paint = (body) => { root.innerHTML = String(html`${head()}${body}`); };

  // ---------------- overview ----------------
  async function home() {
    const [rep, posts] = await Promise.all([api('/content/report?period=week'), api(`/content/posts?from=${today()}&to=${addDays(today(), 7)}`)]);
    const p = meta.pipeline, by = p.by;
    paint(html`
      <div class="row mb wrap">
        ${meta.can.manage ? html`<button class="btn primary" data-act="plan">${icon('spark', 'sm')} اطلب من ليان خطة / حملة</button><button class="btn" data-act="new">${icon('plus', 'sm')} بوست يدوي</button>` : ''}
        <a class="btn ghost" href="#/shoot">${icon('camera', 'sm')} مهام التصوير للموظفين</a>
        <span class="grow"></span>${meta.ai ? html`<span class="badge" style="color:#34d399;border-color:#34d399">الراشد AI مفعّل</span>` : html`<span class="badge">الذكاء الاصطناعي غير مفعّل — الخطط من القوالب</span>`}
      </div>
      <div class="grid g4 mb">
        ${kpi(html`${icon('check', 'sm')} بانتظار موافقتك`, int(p.awaiting), 'لا يُنشر شيء قبل موافقتك', 'hero')}
        ${kpi('بانتظار التصوير', int(by.shooting || 0), p.overdue_shoots ? `${p.overdue_shoots} متأخر` : 'في الموعد')}
        ${kpi('قيد المونتاج / المراجعة', int((by.editing || 0) + (by.review || 0) + (by.changes || 0)), by.changes ? `${by.changes} مطلوب تعديله` : '')}
        ${kpi('مجدول / منشور (7 أيام)', `${int(by.scheduled || 0)} / ${int(p.published_7d)}`, by.ready_to_publish ? `${by.ready_to_publish} حان موعده — انشره الآن` : '')}
      </div>
      <div class="grid g2 mb">
        <div class="card pad"><h3 class="mb" style="font-size:15px">${icon('chat', 'sm')} تقرير ليان الأسبوعي</h3><div style="white-space:pre-line;line-height:1.9">${rep.text}</div></div>
        <div class="card pad"><h3 class="mb" style="font-size:15px">${icon('calendar', 'sm')} الأيام السبعة القادمة</h3>
          ${posts.length ? table([{ label: 'الموعد', render: (r) => `${fdate(r.scheduled_at || r.plan_date)} ${(r.scheduled_at || '').slice(11, 16) || r.plan_time || ''}` }, { label: 'البوست', key: 'title' }, { label: 'الحالة', render: (r) => badge(meta, r.status) }], posts.slice(0, 12), { onRow: true }) : empty('لا بوستات مخططة — اطلب خطة من ليان')}
        </div>
      </div>
      <div class="grid g2 mb">
        <div class="card pad"><h3 class="mb" style="font-size:15px">${icon('clock', 'sm')} أفضل أوقات النشر ${meta.best_times.source === 'data' ? '(من بياناتنا)' : '(افتراضية حتى تتجمع بياناتنا)'}</h3>
          ${meta.best_times.slots.map((s) => html`<div class="row" style="padding:4px 0"><b>${s.day}</b><span class="grow"></span><span>${s.hour}</span><span class="muted small" style="margin-inline-start:8px">${s.note || (s.engagement != null ? `تفاعل ${s.engagement}%` : '')}</span></div>`)}</div>
        <div class="card pad"><h3 class="mb" style="font-size:15px">${icon('shield', 'sm')} الحمايات المفعّلة</h3>
          <ul style="margin:0;padding-inline-start:18px;line-height:1.9">
            <li>لا نشر بدون موافقة المالك، وأي تعديل بعد الموافقة يرجّع البوست للموافقة</li><li>لا حملة ممولة بدون موافقة — النظام لا يصرف أي مبلغ</li>
            <li>لا أسعار أو خصومات إلا من عروض وأكواد الإدارة وأسعار الخدمات الرسمية</li><li>تمويه لوحات السيارات والوجوه في كل فيديو</li>
            <li>منع تكرار نفس المحتوى أو نفس الملف خلال ${meta.settings.dedupe_days} يوم</li><li>كل خطوة وتكلفتها مسجلة في السجل</li></ul></div>
      </div>`);
    bindRows(root, posts.slice(0, 12), (r) => openPost(r.id));
    on(root, 'click', '[data-act=plan]', () => planModal());
    on(root, 'click', '[data-act=new]', () => newPostModal());
  }

  // ---------------- calendar ----------------
  async function calendar() {
    const end = addDays(calStart, 13);
    const posts = await api(`/content/posts?from=${calStart}&to=${end}`);
    const days = Array.from({ length: 14 }, (_, i) => addDays(calStart, i));
    const DN = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
    paint(html`<div class="row mb wrap"><button class="btn sm" data-wk="-7">${icon('chevron', 'sm')} السابق</button><b>${fdate(calStart)} — ${fdate(end)}</b><button class="btn sm" data-wk="7">التالي</button><button class="btn sm ghost" data-wk="0">اليوم</button>
      <span class="grow"></span>${meta.can.manage ? html`<button class="btn primary sm" data-act="plan">${icon('spark', 'sm')} خطة من ليان</button>` : ''}</div>
      <div class="cal" style="display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:8px">
        ${days.map((d) => { const list = posts.filter((p) => (p.scheduled_at || p.plan_date || '').slice(0, 10) === d); return html`<div class="card" style="padding:8px;min-height:120px;${d === today() ? 'outline:2px solid var(--gold)' : ''}">
          <div class="small muted">${DN[new Date(d + 'T12:00').getDay()]} ${d.slice(8)}/${d.slice(5, 7)}</div>
          ${list.map((p) => html`<a href="javascript:void 0" data-post="${p.id}" style="display:block;margin-top:6px;padding:6px;border-radius:8px;border-inline-start:3px solid ${ST_COLOR[p.status]};background:var(--bg2,rgba(127,127,127,.08));font-size:12px;line-height:1.4">
            <b>${(p.scheduled_at || '').slice(11, 16) || p.plan_time || ''}</b> ${p.title}<div class="muted">${meta.formats[p.format] || p.format} · ${meta.statuses[p.status]}</div></a>`)}</div>`; })}
      </div>
      <style>@media (max-width:760px){.cal{grid-template-columns:repeat(2,minmax(0,1fr))!important}}</style>`);
    on(root, 'click', '[data-wk]', (e, b) => { const n = Number(b.dataset.wk); calStart = n ? addDays(calStart, n) : weekStart(today()); load(); });
    on(root, 'click', '[data-post]', (e, a) => openPost(Number(a.dataset.post)));
    on(root, 'click', '[data-act=plan]', () => planModal());
  }

  // ---------------- production board ----------------
  async function board() {
    const posts = await api('/content/posts?status=idea,script,shooting,editing,review,changes');
    const COLS = ['shooting', 'editing', 'review', 'changes'];
    paint(html`<div class="row mb wrap">${meta.can.manage ? html`<button class="btn primary sm" data-act="plan">${icon('spark', 'sm')} خطة من ليان</button><button class="btn sm" data-act="new">${icon('plus', 'sm')} بوست يدوي</button>` : ''}</div>
      <div class="grid g4">${COLS.map((c) => html`<div class="card pad"><h3 style="font-size:14px" class="mb">${badge(meta, c)} <span class="muted">${posts.filter((p) => p.status === c || (c === 'shooting' && ['idea', 'script'].includes(p.status))).length}</span></h3>
        ${posts.filter((p) => p.status === c || (c === 'shooting' && ['idea', 'script'].includes(p.status))).map((p) => html`<a href="javascript:void 0" data-post="${p.id}" class="card" style="display:block;padding:10px;margin-bottom:8px">
          <b style="font-size:13px">${p.title}</b><div class="xs muted">${deptName(meta, p.dept)} · ${meta.formats[p.format]} · ${fdate(p.plan_date)}</div>
          <div class="xs muted">${p.raw_count} لقطة خام${p.final_asset_id ? ' · ✓ نسخة نهائية' : ''}${p.cost ? ` · ${money(p.cost, 3)} د.أ` : ''}</div></a>`)}
        </div>`)}</div>`);
    on(root, 'click', '[data-post]', (e, a) => openPost(Number(a.dataset.post)));
    on(root, 'click', '[data-act=plan]', () => planModal());
    on(root, 'click', '[data-act=new]', () => newPostModal());
  }

  // ---------------- approvals (mobile friendly) ----------------
  async function approvals() {
    const list = await api('/content/approvals');
    paint(html`${list.length ? '' : empty('لا يوجد شيء بانتظار موافقتك 👌', 'check')}
      <div class="grid g3">${list.map((p) => html`<div class="card pad" data-id="${p.id}">
        <div class="row mb"><b>${p.title}</b><span class="grow"></span>${badge(meta, p.status)}</div>
        ${p.final ? (p.final.media === 'video' ? html`<video src="${p.final.url}" ${p.cover ? raw(`poster="${p.cover.url}"`) : ''} controls playsinline preload="metadata" style="width:100%;max-height:520px;border-radius:12px;background:#000"></video>` : html`<img src="${p.final.url}" style="width:100%;border-radius:12px">`) : html`<div class="muted">لا يوجد ملف</div>`}
        <div class="small mt" style="white-space:pre-line;margin-top:8px">${p.caption || ''}</div>
        <div class="xs muted" style="margin-top:4px">${p.hashtags || ''}</div>
        <div class="xs" style="margin-top:6px">${(p.platforms || []).map((x) => meta.platforms[x]).join(' · ')} · موعد مقترح: <b>${fdate(p.plan_date)} ${p.plan_time || ''}</b> · تكلفة الإنتاج ${money(p.cost, 3)} د.أ</div>
        ${p.offer ? html`<div class="xs" style="margin-top:4px">العرض: ${p.offer.text}</div>` : ''}
        ${p.policy_now.issues.length ? html`<div style="margin-top:8px">${p.policy_now.issues.map((i) => html`<div class="xs" style="color:${i.level === 'block' ? 'var(--bad)' : 'var(--warn)'}">• ${i.text}</div>`)}</div>` : html`<div class="xs" style="color:var(--good);margin-top:8px">✓ الفحوصات سليمة: لا أسعار غير معتمدة، لا تكرار، التمويه مفعّل</div>`}
        ${meta.can.approve ? html`<div class="row wrap" style="margin-top:10px;gap:6px">
          <input type="datetime-local" class="input" data-when style="flex:1 1 180px" value="${(p.plan_date || today())}T${p.plan_time || '20:00'}">
          <button class="btn primary" data-dec="approve" ${p.policy_now.ok ? '' : 'disabled'}>${icon('check', 'sm')} موافقة وجدولة</button>
          <button class="btn" data-dec="changes">${icon('edit', 'sm')} اطلب تعديل</button><button class="btn ghost danger" data-dec="reject">رفض</button>
          <button class="btn ghost sm" data-open="${p.id}">التفاصيل</button></div>` : html`<div class="xs muted" style="margin-top:8px">الموافقة لصاحب المشروع فقط</div>`}
      </div>`)}</div>`);
    on(root, 'click', '[data-open]', (e, b) => openPost(Number(b.dataset.open)));
    on(root, 'click', '[data-dec]', async (e, b) => {
      const card = b.closest('[data-id]'), id = card.dataset.id, action = b.dataset.dec;
      let note = null;
      if (action !== 'approve') { note = await confirmBox(action === 'reject' ? 'سبب الرفض (تتعلم منه ليان وسارة):' : 'شو التعديل المطلوب؟ (يوصل لسارة وليان ويُحفظ بذاكرتهم)', { reason: true, ok: action === 'reject' ? 'رفض' : 'إرسال', danger: action === 'reject' }); if (note === null) return; }
      try {
        await api(`/content/posts/${id}/decision`, { method: 'POST', body: { action, note: typeof note === 'string' ? note : null, schedule_at: $('[data-when]', card)?.value } });
        toast(action === 'approve' ? 'تمت الموافقة والجدولة' : 'تم'); load();
      } catch (er) { errToast(er); }
    });
  }

  // ---------------- scheduled & published ----------------
  async function published() {
    const list = await api('/content/posts?status=scheduled,publishing,ready_to_publish,published');
    const order = { ready_to_publish: 0, publishing: 1, scheduled: 2, published: 3 };
    list.sort((a, b) => order[a.status] - order[b.status] || String(b.published_at || a.scheduled_at).localeCompare(String(a.published_at || b.scheduled_at)));
    paint(html`<div class="small muted mb">${meta.settings.publish_mode === 'meta' ? 'النشر التلقائي عبر ميتا مفعّل لفيسبوك وإنستغرام؛ تيك توك وحالة واتساب يدوياً.' : 'وضع النشر اليدوي: عند الموعد يظهر البوست هنا باللون الأحمر — نزّل الملف وانسخ الكابشن وانشره، ثم اضغط «نشرتُه».'}</div>
      ${table([
        { label: 'الموعد', render: (r) => fdt(r.published_at || r.scheduled_at) }, { label: 'البوست', key: 'title' }, { label: 'الحالة', render: (r) => html`${badge(meta, r.status)}${r.publish_error ? html`<div class="xs" style="color:var(--bad)">${r.publish_error}</div>` : ''}` },
        { label: 'الرابط', render: (r) => (r.external_url ? html`<a href="${r.external_url}" target="_blank" rel="noopener">فتح</a>` : '—') },
        { label: '', render: (r) => html`<button class="btn sm" data-open="${r.id}">${r.status === 'published' ? 'الأداء' : 'تفاصيل'}</button>${['ready_to_publish', 'scheduled'].includes(r.status) && meta.can.manage ? html` <button class="btn sm primary" data-pub="${r.id}">نشرتُه</button>` : ''}` },
      ], list, { emptyText: 'لا بوستات مجدولة بعد' })}`);
    on(root, 'click', '[data-open]', (e, b) => openPost(Number(b.dataset.open)));
    on(root, 'click', '[data-pub]', async (e, b) => {
      const url = await confirmBox('رابط البوست بعد النشر (اختياري، يبدأ بـ https):', { reason: true, placeholder: 'https://…', ok: 'تسجيل كمنشور' });
      if (url === null) return;
      try { await api(`/content/posts/${b.dataset.pub}/published`, { method: 'POST', body: { url: url || null } }); toast('سُجّل كمنشور'); load(); } catch (er) { errToast(er); }
    });
  }

  // ---------------- campaigns ----------------
  async function campaigns() {
    const list = await api('/content/campaigns');
    paint(html`<div class="row mb">${meta.can.manage ? html`<button class="btn primary sm" data-act="plan">${icon('spark', 'sm')} حملة جديدة من ليان</button>` : ''}</div>
      ${list.length ? '' : empty('لا حملات بعد')}
      <div class="grid g2">${list.map((c) => html`<div class="card pad" data-c="${c.id}">
        <div class="row"><b>${c.name}</b><span class="grow"></span><span class="badge">${{ draft: 'مسودة', active: 'معتمدة', done: 'منتهية' }[c.status] || c.status}</span></div>
        <div class="small muted">${c.goal || ''}</div>
        <div class="xs muted">${fdate(c.start_date)} → ${fdate(c.end_date)} · ${c.posts} بوست (${c.published} منشور)${c.areas ? ' · ' + c.areas : ''}${c.audience ? ' · ' + c.audience : ''}</div>
        <div class="grid g4" style="margin-top:8px">
          ${kpi('زبائن جدد', int(c.results.new_customers), 'من قناة الحملة')}${kpi('الإيراد', money(c.results.revenue), 'د.أ')}
          ${kpi('CAC', c.results.cac == null ? '—' : money(c.results.cac), 'تكلفة الزبون')}${kpi('ROAS', c.results.roas == null ? '—' : c.results.roas + 'x', 'العائد/الصرف')}
        </div>
        ${c.paid_plan ? html`<div class="card" style="padding:8px;margin-top:8px"><b class="small">إعلان ممول مقترح:</b> <span class="small">${money(c.paid_budget)} د.أ · ${c.paid_plan.days || '—'} أيام · ${c.paid_plan.targeting || ''}</span>
          <div class="xs muted">${c.paid_plan.why || ''}</div><div class="xs">الحالة: <b>${{ suggested: 'بانتظار قرارك', approved: 'معتمد — نفّذه من Ads Manager وأدخل الصرف', rejected: 'مرفوض', none: '—' }[c.paid_status]}</b></div>
          ${meta.can.approve && c.paid_status === 'suggested' ? html`<div class="row" style="margin-top:6px;gap:6px"><button class="btn sm primary" data-paid="approve">اعتماد الميزانية</button><button class="btn sm ghost" data-paid="reject">رفض</button></div>` : ''}</div>` : ''}
        <div class="row wrap" style="margin-top:8px;gap:6px">
          ${meta.can.approve && c.status === 'draft' ? html`<button class="btn sm primary" data-capprove>اعتماد خطة الحملة</button>` : ''}
          <button class="btn sm" data-posts="${c.id}">البوستات</button>${meta.can.manage ? html`<button class="btn sm ghost" data-cedit>القناة / كود الخصم</button>` : ''}</div>
        <div class="xs muted" style="margin-top:6px">${c.results.note}</div>
      </div>`)}</div>`);
    on(root, 'click', '[data-act=plan]', () => planModal());
    on(root, 'click', '[data-paid]', async (e, b) => { try { await api(`/content/campaigns/${b.closest('[data-c]').dataset.c}/paid`, { method: 'POST', body: { action: b.dataset.paid } }); toast('تم'); load(); } catch (er) { errToast(er); } });
    on(root, 'click', '[data-capprove]', async (e, b) => { try { await api(`/content/campaigns/${b.closest('[data-c]').dataset.c}/approve`, { method: 'POST', body: {} }); toast('اعتمدت الخطة — كل بوست سيعرض عليك قبل نشره'); load(); } catch (er) { errToast(er); } });
    on(root, 'click', '[data-posts]', async (e, b) => {
      const posts = await api(`/content/posts?campaign=${b.dataset.posts}`);
      const m = modal({ title: 'بوستات الحملة', size: 'wide', body: table([{ label: 'التاريخ', render: (r) => `${fdate(r.plan_date)} ${r.plan_time || ''}` }, { label: 'البوست', key: 'title' }, { label: 'الحالة', render: (r) => badge(meta, r.status) }], posts, { onRow: true }) });
      bindRows(m.el, posts, (r) => { m.close(); openPost(r.id); });
    });
    on(root, 'click', '[data-cedit]', (e, b) => {
      const c = list.find((x) => x.id === Number(b.closest('[data-c]').dataset.c));
      const m = modal({ title: 'قناة الحملة وكود الخصم', body: html`<form class="grid g2"><label>القناة الرئيسية<select class="input" name="channel"><option value="">كل السوشال</option>${Object.entries({ instagram: 'إنستغرام', facebook: 'فيسبوك', tiktok: 'تيك توك', google_maps: 'خرائط جوجل' }).map(([k, v]) => html`<option value="${k}" ${c.channel === k ? 'selected' : ''}>${v}</option>`)}</select></label>
        <label>كود خصم الحملة (من صفحة النمو)<input class="input" name="promo_code" value="${c.promo_code || ''}"></label><label>الميزانية الممولة المقترحة (د.أ)<input class="input" type="number" min="0" name="paid_budget" value="${c.paid_budget || 0}"></label></form>
        <div class="xs muted">الكود يُنشأ ويُعتمد من «تجربة العملاء والنمو ← أكواد الخصم» — ليان لا تخترع خصومات.</div>`,
        footer: html`<button class="btn primary" data-save>حفظ</button>` });
      on(m.el, 'click', '[data-save]', async () => { try { await api(`/content/campaigns/${c.id}`, { method: 'PUT', body: formData($('form', m.el)) }); m.close(); load(); } catch (er) { errToast(er); } });
    });
  }

  // ---------------- library ----------------
  async function library() {
    const kind = qs().kind || 'raw';
    const list = await api('/content/assets?kind=' + kind);
    const KN = { raw: 'لقطات خام', final: 'نسخ نهائية', cover: 'أغلفة', music: 'موسيقى مرخصة', logo: 'شعار وهوية' };
    paint(html`<div class="row mb wrap">${Object.entries(KN).map(([k, v]) => html`<a class="btn sm ${k === kind ? 'primary' : 'ghost'}" data-kind="${k}">${v}</a>`)}<span class="grow"></span>
      ${meta.can.manage ? html`<label class="btn sm">${icon('upload', 'sm')} رفع ${KN[kind]}<input type="file" hidden data-up multiple accept="${kind === 'music' ? 'audio/*' : kind === 'logo' ? 'image/png,image/webp,image/jpeg' : 'video/*,image/*'}"></label>` : ''}</div>
      <div class="xs muted mb">${kind === 'music' ? 'الموسيقى: فقط ملفات لديكم ترخيص لاستخدامها (مكتبة مرخصة أو مشتراة)، ويُسجّل مصدر الترخيص مع كل ملف.' : kind === 'logo' ? 'ارفع الشعار PNG بخلفية شفافة ثم اختره من «الهوية والنشر».' : ''}</div>
      <div id="upl"></div>
      ${list.length ? html`<div class="grid g4">${list.map((a) => html`<div class="card" style="padding:8px">
        ${a.media === 'video' ? html`<video src="${a.url}#t=0.5" preload="metadata" controls playsinline style="width:100%;aspect-ratio:9/16;object-fit:cover;border-radius:8px;background:#000"></video>` : a.media === 'image' ? html`<img src="${a.url}" loading="lazy" style="width:100%;aspect-ratio:1;object-fit:cover;border-radius:8px">` : html`<audio src="${a.url}" controls style="width:100%"></audio>`}
        <div class="xs" style="margin-top:4px"><b>${a.original_name || '#' + a.id}</b></div>
        <div class="xs muted">${a.post_title ? '📌 ' + a.post_title + ' · ' : ''}${a.uploader || ''} · ${fdt(a.created_at)} · ${(a.size / 1048576).toFixed(1)}MB${a.duration ? ` · ${Math.round(a.duration)}ث` : ''}</div>
        ${a.licence ? html`<div class="xs muted">الترخيص: ${a.licence}</div>` : ''}${a.shot_ref ? html`<div class="xs muted">اللقطة: ${a.shot_ref}</div>` : ''}
        ${meta.can.manage ? html`<button class="btn ghost sm danger" data-del="${a.id}">${icon('trash', 'sm')}</button>` : ''}</div>`)}</div>` : empty('لا ملفات')}`);
    on(root, 'click', '[data-kind]', (e, b) => { setQs({ kind: b.dataset.kind }); load(); });
    on(root, 'click', '[data-del]', async (e, b) => { if (!(await confirmBox('حذف الملف نهائياً؟', { danger: true, ok: 'حذف' }))) return; try { await api('/content/assets/' + b.dataset.del, { method: 'DELETE' }); load(); } catch (er) { errToast(er); } });
    on(root, 'change', '[data-up]', async (e, inp) => {
      let licence = null;
      if (kind === 'music') { licence = await confirmBox('مصدر ترخيص الموسيقى (مثلاً: Meta Sound Collection / مشتراة من …):', { reason: true, ok: 'رفع' }); if (!licence) return; }
      await uploadMany([...inp.files], { kind, licence }, $('#upl', root));
      load();
    });
  }

  // ---------------- performance & memory ----------------
  async function performance() {
    const [p, mem] = await Promise.all([api('/content/performance'), api('/content/memory')]);
    const gr = (g, label) => html`<div class="card pad"><h3 class="mb" style="font-size:14px">${label}</h3>${g.length ? table([{ label: '', render: (r) => r.key === '—' ? '—' : label.includes('ساعة') ? r.key + ':00' : meta.formats[r.key] || deptName(meta, r.key) }, { label: 'بوستات', key: 'posts', n: 1 }, { label: 'وصول', render: (r) => int(r.reach), n: 1 }, { label: 'تفاعل', render: (r) => (r.er == null ? '—' : r.er + '%'), n: 1 }], g) : html`<div class="muted small">بحاجة لأرقام</div>`}</div>`;
    paint(html`<div class="small muted mb">أدخل أرقام كل بوست بعد 48 ساعة من نشره (من Insights) — ليان تقارنه بمتوسط بوستاتنا وتشرح ليش نجح أو ضعف، والدروس تُحفظ بذاكرة الفريق.</div>
      ${table([
        { label: 'البوست', render: (r) => html`<b>${r.title}</b><div class="xs muted">${fdt(r.published_at)} · ${meta.formats[r.format] || ''}</div>` },
        { label: 'وصول', render: (r) => (r.has_stats ? int(r.reach) : '—'), n: 1 }, { label: 'تفاعل', render: (r) => (r.er == null ? '—' : r.er + '%'), n: 1 }, { label: 'رسائل', render: (r) => int(r.messages), n: 1 },
        { label: 'الحكم', render: (r) => (r.verdict ? html`<b style="color:${r.verdict === 'ناجح' ? 'var(--good)' : r.verdict === 'ضعيف' ? 'var(--bad)' : 'inherit'}">${r.verdict}</b><div class="xs muted">${(r.why || []).join('، ')}</div>` : html`<span class="muted xs">أدخل الأرقام</span>`) },
        { label: '', render: (r) => html`<button class="btn sm" data-stats="${r.id}">الأرقام</button>` },
      ], p.posts, { emptyText: 'لا بوستات منشورة بعد' })}
      <div class="grid g3 mb" style="margin-top:12px">${gr(p.by_format, 'حسب الصيغة')}${gr(p.by_dept, 'حسب القسم')}${gr(p.by_hour, 'حسب ساعة النشر')}</div>
      <div class="card pad"><div class="row mb"><h3 style="font-size:14px">${icon('spark', 'sm')} ذاكرة الفريق (تُستخدم في كل خطة ومونتاج)</h3><span class="grow"></span>${meta.can.manage ? html`<button class="btn sm" data-addmem>${icon('plus', 'sm')} قاعدة جديدة</button>` : ''}</div>
        ${mem.length ? mem.map((m) => html`<div class="row" style="padding:5px 0;border-bottom:1px dashed var(--line)"><span class="badge">${{ hook_win: 'نجح', hook_lose: 'ضعف', owner_feedback: 'ملاحظتك', owner_rule: 'قاعدة', edit_pref: 'تفضيل مونتاج' }[m.kind] || m.kind}</span><span class="small grow" style="margin-inline-start:8px">${m.text}</span>${meta.can.manage ? html`<button class="btn ghost sm" data-delmem="${m.id}">${icon('x', 'sm')}</button>` : ''}</div>`) : html`<div class="muted small">تتعبى تلقائياً من ملاحظاتك عند الرفض/التعديل ومن نتائج البوستات.</div>`}</div>`);
    on(root, 'click', '[data-stats]', (e, b) => statsModal(Number(b.dataset.stats)));
    on(root, 'click', '[data-delmem]', async (e, b) => { await api('/content/memory/' + b.dataset.delmem, { method: 'DELETE' }); load(); });
    on(root, 'click', '[data-addmem]', async () => { const t = await confirmBox('قاعدة دائمة لليان وسارة (مثال: «ما نحط موسيقى صاخبة»، «دايماً اذكر عوجان بالكابشن»):', { reason: true, ok: 'حفظ' }); if (t) { await api('/content/memory', { method: 'POST', body: { text: t } }); load(); } });
  }

  // ---------------- costs & log ----------------
  async function costs() {
    const c = await api('/content/costs');
    paint(html`<div class="grid g3 mb">${kpi('تكلفة الإنتاج هذا الشهر', money(c.total, 3) + ' د.أ', 'ذكاء اصطناعي + تكاليف مسجلة', 'hero')}${kpi('عمليات مسجلة', int(c.log.length), '')}
      ${meta.can.manage ? html`<div class="card pad"><button class="btn" data-addcost>${icon('plus', 'sm')} تسجيل تكلفة (تصوير، مؤثر، أداة…)</button></div>` : ''}</div>
      <div class="card pad mb"><h3 class="mb" style="font-size:14px">حسب العملية</h3>${table([{ label: 'العملية', key: 'action' }, { label: 'من', key: 'actor' }, { label: 'العدد', key: 'n', n: 1 }, { label: 'التوكنز', render: (r) => int((r.tin || 0) + (r.tout || 0)), n: 1 }, { label: 'التكلفة', render: (r) => money(r.cost, 3), n: 1 }], c.by_action)}</div>
      ${table([{ label: 'الوقت', render: (r) => fdt(r.created_at) }, { label: 'البوست', render: (r) => r.post_title || '—' }, { label: 'من', render: (r) => ({ lian: 'ليان', sara: 'سارة', owner: 'المالك', system: 'النظام' }[r.actor] || r.user_name || r.actor) }, { label: 'العملية', key: 'action' }, { label: 'التفاصيل', render: (r) => r.note || '' }, { label: 'التكلفة', render: (r) => money(r.cost, 3), n: 1 }], c.log)}`);
    on(root, 'click', '[data-addcost]', () => {
      const m = modal({ title: 'تسجيل تكلفة', body: html`<form class="grid g2"><label>المبلغ (د.أ)<input class="input" name="amount" type="number" step="0.001" min="0" required></label><label>الوصف<input class="input" name="note" placeholder="مثلاً: صانع محتوى، اشتراك أداة"></label></form>`, footer: html`<button class="btn primary" data-save>حفظ</button>` });
      on(m.el, 'click', '[data-save]', async () => { try { await api('/content/costs', { method: 'POST', body: formData($('form', m.el)) }); m.close(); load(); } catch (er) { errToast(er); } });
    });
  }

  // ---------------- brand kit & publishing ----------------
  async function brand() {
    const b = meta.brand, s = meta.settings;
    const logos = await api('/content/assets?kind=logo');
    const canEdit = meta.can.approve || meta.can.settings;
    paint(html`<div class="grid g2">
      <form class="card pad" id="bk"><h3 class="mb" style="font-size:15px">${icon('palette', 'sm')} هوية المحتوى (أسود وذهبي)</h3>
        <div class="grid g2"><label>اسم العلامة<input class="input" name="name" value="${b.name}"></label><label>المنطقة<input class="input" name="area" value="${b.area}"></label>
        <label>الذهبي<input class="input" type="color" name="gold" value="${b.colors.gold}"></label><label>الخلفية<input class="input" type="color" name="bg" value="${b.colors.bg}"></label>
        <label>مدة الفيديو (ثانية)<input class="input" type="number" name="video_seconds" min="8" max="90" value="${b.video_seconds}"></label><label>بوستات أسبوعياً<input class="input" type="number" name="posts_per_week" min="1" max="21" value="${b.posts_per_week}"></label></div>
        <label>الشعار<select class="input" name="logo_asset_id"><option value="">— بدون (يُكتب الاسم) —</option>${logos.map((l) => html`<option value="${l.id}" ${b.logo_asset_id === l.id ? 'selected' : ''}>${l.original_name || '#' + l.id}</option>`)}</select></label>
        <label>نص الخاتمة<input class="input" name="outro_text" value="${b.outro_text}"></label>
        <label>نبرة الكتابة<textarea class="input" name="tone" rows="2">${b.tone}</textarea></label>
        <label>عبارات ممنوعة (سطر لكل عبارة)<textarea class="input" name="banned" rows="3">${b.banned.join('\n')}</textarea></label>
        <label>هاشتاقات ثابتة<input class="input" name="base_hashtags" value="${b.base_hashtags.join(' ')}"></label>
        <div class="row wrap"><label><input type="checkbox" name="frame" ${b.frame ? 'checked' : ''}> إطار ذهبي</label><label><input type="checkbox" name="watermark" ${b.watermark ? 'checked' : ''}> شعار على الفيديو</label><label><input type="checkbox" name="outro" ${b.outro ? 'checked' : ''}> خاتمة</label></div>
        ${canEdit ? html`<button class="btn primary" type="submit">حفظ الهوية</button>` : html`<div class="xs muted">التعديل لصاحب المشروع</div>`}</form>
      <form class="card pad" id="pub"><h3 class="mb" style="font-size:15px">${icon('send', 'sm')} النشر والربط</h3>
        <label>طريقة النشر<select class="input" name="publish_mode"><option value="manual" ${s.publish_mode === 'manual' ? 'selected' : ''}>يدوي (الفريق ينشر عند الموعد)</option><option value="meta" ${s.publish_mode === 'meta' ? 'selected' : ''}>تلقائي عبر Meta Graph API (فيسبوك + إنستغرام)</option></select></label>
        <div class="grid g2"><label>Facebook Page ID<input class="input" name="page_id" value="${s.meta.page_id}"></label><label>Instagram Business ID<input class="input" name="ig_user_id" value="${s.meta.ig_user_id}"></label></div>
        <label>Page Access Token<input class="input" name="token" value="${s.meta.token}" autocomplete="off"></label>
        <div class="xs muted mb">الربط التلقائي يحتاج حساب Meta Business، صفحة فيسبوك مربوطة بحساب إنستغرام Business، وتطبيق ميتا بصلاحيات النشر. الملف يُرسل لميتا عبر رابط موقّع ولا يُتاح إلا للمحتوى المعتمد. تيك توك وحالة واتساب يدوياً.</div>
        <div class="grid g2"><label>سعر الإدخال $/مليون توكن<input class="input" type="number" step="0.01" name="ai_in" value="${s.ai_prices.in}"></label><label>سعر الإخراج $/مليون توكن<input class="input" type="number" step="0.01" name="ai_out" value="${s.ai_prices.out}"></label>
        <label>منع التكرار خلال (يوم)<input class="input" type="number" name="dedupe_days" value="${s.dedupe_days}"></label><label><input type="checkbox" name="require_blur" ${s.require_blur ? 'checked' : ''}> إلزام تمويه اللوحات</label></div>
        ${meta.can.settings ? html`<button class="btn primary" type="submit">حفظ إعدادات النشر</button>` : html`<div class="xs muted">إعدادات النشر لمدير النظام</div>`}</form></div>`);
    on(root, 'submit', '#bk', async (e) => {
      e.preventDefault(); const f = formData(e.target);
      try { await api('/content/brand', { method: 'PUT', body: { ...f, colors: { gold: f.gold, bg: f.bg }, banned: f.banned.split('\n'), base_hashtags: f.base_hashtags.split(/\s+/), logo_asset_id: f.logo_asset_id || null } }); toast('حُفظت الهوية'); load(); } catch (er) { errToast(er); }
    });
    on(root, 'submit', '#pub', async (e) => {
      e.preventDefault(); const f = formData(e.target);
      try { await api('/content/settings', { method: 'PUT', body: { publish_mode: f.publish_mode, meta: { page_id: f.page_id, ig_user_id: f.ig_user_id, token: f.token }, ai_prices: { in: f.ai_in, out: f.ai_out }, dedupe_days: f.dedupe_days, require_blur: f.require_blur } }); toast('حُفظت'); load(); } catch (er) { errToast(er); }
    });
  }

  // ---------------- uploads ----------------
  async function uploadMany(files, meta2, box) {
    for (const f of files) {
      const row = document.createElement('div'); row.className = 'small'; row.textContent = `${f.name} … 0%`; box?.appendChild(row);
      try { await uploadFile(f, meta2, (p) => (row.textContent = `${f.name} … ${Math.round(p * 100)}%`)); row.textContent = `✓ ${f.name}`; }
      catch (e) { row.textContent = `✗ ${f.name}: ${e.message}`; row.style.color = 'var(--bad)'; }
    }
  }

  // ---------------- Lian: plan / campaign ----------------
  function planModal() {
    const m = modal({
      title: 'ليان — خطة محتوى / حملة', size: 'xwide',
      body: html`<form class="grid g3" id="pf">
        <label style="grid-column:1/-1">شو بدك؟<input class="input" name="goal" placeholder="مثال: حملة لمدة أسبوع لزيادة زبائن المغسلة بالرصيفة وعوجان" required></label>
        <label>المدة (أيام)<input class="input" type="number" name="days" value="7" min="1" max="31"></label><label>تبدأ<input class="input" type="date" name="start" value="${addDays(today(), 1)}"></label>
        <label>بوست يومياً<select class="input" name="per_day"><option>1</option><option>2</option><option>3</option></select></label>
        <label>القسم<select class="input" name="dept"><option value="">حسب الأرقام</option>${meta.departments.map((d) => html`<option value="${d.code}">${d.name}</option>`)}</select></label>
        <label>المناطق<input class="input" name="areas" value="${meta.brand.area}"></label>
        <label>القناة<select class="input" name="channel"><option value="">كل السوشال</option><option value="instagram">إنستغرام</option><option value="facebook">فيسبوك</option><option value="tiktok">تيك توك</option></select></label>
      </form><div class="xs muted">ليان تبني الخطة على مبيعات الأقسام والهامش والأيام الضعيفة والمخزون الراكد، وتستخدم فقط العروض المعتمدة: ${meta.offers.length ? meta.offers.map((o) => o.text).join('، ') : 'لا يوجد عروض فعالة — لن تذكر أي خصم'}.</div><div id="pv"></div>`,
      footer: html`<button class="btn" data-prev>${icon('eye', 'sm')} معاينة الخطة</button><button class="btn primary" data-save>${icon('check', 'sm')} اعتمد الخطة وأرسل مهام التصوير</button>`,
    });
    const body = () => { const f = formData($('#pf', m.el)); return { ...f, days: Number(f.days), per_day: Number(f.per_day), dept: f.dept || null, channel: f.channel || null }; };
    on(m.el, 'click', '[data-prev]', async (e, b) => {
      const f = body(); if (!f.goal) return toast('اكتب الهدف', 'err');
      b.disabled = true; $('#pv', m.el).innerHTML = '<div class="muted">ليان تكتب الخطة…</div>';
      try {
        const r = await api('/content/plan', { method: 'POST', body: f });
        $('#pv', m.el).innerHTML = String(planPreview(r));
      } catch (er) { $('#pv', m.el).innerHTML = ''; errToast(er); } finally { b.disabled = false; }
    });
    on(m.el, 'click', '[data-save]', async (e, b) => {
      const f = body(); if (!f.goal) return toast('اكتب الهدف', 'err');
      b.disabled = true; b.textContent = 'جارٍ الإنشاء…';
      try { const r = await api('/content/plan', { method: 'POST', body: { ...f, save: true } }); m.close(); toast(`أُنشئت الحملة: ${r.post_ids.length} بوست — مهام التصوير وصلت للموظفين`); tab = 'campaigns'; load(); }
      catch (er) { errToast(er); b.disabled = false; }
    });
  }
  const planPreview = (r) => html`<div class="card pad" style="margin-top:10px">
    <div class="row"><b>${r.plan.campaign?.name || ''}</b><span class="grow"></span><span class="badge">${r.usedAI ? 'كتبتها ليان بالذكاء الاصطناعي' : 'من قوالب النظام'}</span></div>
    ${r.aiError ? html`<div class="xs" style="color:var(--warn)">تعذر الذكاء الاصطناعي (${r.aiError}) — استخدمت القوالب</div>` : ''}
    <div class="small muted">${r.plan.campaign?.audience || ''}</div>
    ${r.plan.campaign?.paid?.suggest ? html`<div class="small">💰 اقتراح إعلان ممول: ${r.plan.campaign.paid.budget_jod} د.أ / ${r.plan.campaign.paid.days} أيام — ${r.plan.campaign.paid.targeting} <b>(يحتاج موافقتك)</b></div>` : ''}
    ${(r.plan.notes || []).map((n) => html`<div class="xs muted">• ${n}</div>`)}
    ${r.plan.posts.map((p) => html`<div style="border-top:1px dashed var(--line);padding:8px 0"><b>${fdate(p.plan_date)} ${p.plan_time}</b> · ${meta.formats[p.format]} · ${deptName(meta, p.dept)}
      <div><b style="color:var(--gold)">«${p.hook}»</b></div><div class="xs muted">${(p.shot_list || []).map((s) => s.shot).join(' ← ')}</div><div class="xs" style="white-space:pre-line">${p.caption}</div><div class="xs muted">${p.hashtags}${p.why ? ' · ' + p.why : ''}</div></div>`)}</div>`;

  function newPostModal() {
    const m = modal({ title: 'بوست جديد', body: html`<form class="grid g2"><label style="grid-column:1/-1">العنوان<input class="input" name="title" required></label>
      <label>القسم<select class="input" name="dept">${meta.departments.map((d) => html`<option value="${d.code}">${d.name}</option>`)}</select></label>
      <label>الصيغة<select class="input" name="format">${Object.entries(meta.formats).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select></label>
      <label>التاريخ<input class="input" type="date" name="plan_date" value="${addDays(today(), 2)}"></label><label>الوقت<input class="input" type="time" name="plan_time" value="20:00"></label>
      <label style="grid-column:1/-1">الهوك<input class="input" name="hook"></label></form>`, footer: html`<button class="btn primary" data-save>إنشاء</button>` });
    on(m.el, 'click', '[data-save]', async () => { try { const r = await api('/content/posts', { method: 'POST', body: formData($('form', m.el)) }); m.close(); openPost(r.id); } catch (er) { errToast(er); } });
  }

  function statsModal(id) {
    const m = modal({ title: 'أرقام البوست', body: html`<form class="grid g3"><label>المنصة<select class="input" name="platform">${Object.entries(meta.platforms).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select></label>
      ${[['reach', 'الوصول'], ['views', 'المشاهدات'], ['likes', 'إعجاب'], ['comments', 'تعليقات'], ['shares', 'مشاركات'], ['saves', 'حفظ'], ['clicks', 'نقرات'], ['messages', 'رسائل'], ['leads', 'حجوزات/عملاء'], ['avg_watch', 'متوسط المشاهدة (ث)'], ['spend', 'صرف إعلاني (د.أ)']].map(([k, l]) => html`<label>${l}<input class="input" type="number" min="0" step="any" name="${k}"></label>`)}</form>`,
      footer: html`<button class="btn primary" data-save>حفظ</button>` });
    on(m.el, 'click', '[data-save]', async () => { try { const r = await api(`/content/posts/${id}/stats`, { method: 'POST', body: formData($('form', m.el)) }); m.close(); toast(r.verdict ? `ليان: ${r.verdict}${r.why?.length ? ' — ' + r.why.join('، ') : ''}` : 'حُفظت'); load(); } catch (er) { errToast(er); } });
  }

  // ---------------- one post: brief → shoot → Sara → Lian → approval ----------------
  async function openPost(id) {
    let p = await api('/content/posts/' + id);
    let versions = null;
    const m = modal({ title: p.title, size: 'xwide', body: html`<div id="pb">…</div>`, onClose: () => load() });
    const box = $('#pb', m.el);
    const assetsMap = () => Object.fromEntries(p.assets.map((a) => [a.id, { url: a.url, media: a.media }]));
    const raws = () => p.assets.filter((a) => a.kind === 'raw');
    const final = () => p.assets.find((a) => a.id === p.final_asset_id);
    const ep = () => p.edit_plan;
    const editable = meta.can.manage && p.status !== 'published';

    function paintPost() {
      const pol = p.policy_now;
      box.innerHTML = String(html`
        <div class="row wrap mb">${badge(meta, p.status)}<span class="small muted">${p.campaign ? 'حملة: ' + p.campaign.name + ' · ' : ''}${deptName(meta, p.dept)} · ${meta.formats[p.format]} · ${fdate(p.plan_date)} ${p.plan_time || ''} · تكلفة الإنتاج ${money(p.cost, 3)} د.أ</span>
          ${p.decision_note ? html`<span class="badge" style="color:var(--warn)">ملاحظتك: ${p.decision_note}</span>` : ''}</div>
        <div class="grid g2">
          <div>
            <form id="pf" class="card pad"><h3 class="mb" style="font-size:14px">${icon('chat', 'sm')} ليان — السكربت والنص</h3>
              <label>العنوان<input class="input" name="title" value="${p.title}" ${editable ? '' : 'disabled'}></label>
              <label>الهوك (أول ثانيتين)<input class="input" name="hook" value="${p.hook || ''}" ${editable ? '' : 'disabled'}></label>
              ${p.hook_alts?.length ? html`<div class="xs muted">بدائل: ${p.hook_alts.map((h) => html`<a href="javascript:void 0" data-alt="${h}">«${h}»</a> `)}</div>` : ''}
              <div class="grid g2"><label>التاريخ<input class="input" type="date" name="plan_date" value="${p.plan_date || ''}" ${editable ? '' : 'disabled'}></label><label>الوقت<input class="input" type="time" name="plan_time" value="${p.plan_time || ''}" ${editable ? '' : 'disabled'}></label></div>
              <label>الكابشن<textarea class="input" name="caption" rows="5" ${editable ? '' : 'disabled'}>${p.caption || ''}</textarea></label>
              <label>الهاشتاقات<input class="input" name="hashtags" value="${p.hashtags || ''}" ${editable ? '' : 'disabled'}></label>
              <label>العرض المرتبط (من الإدارة فقط)<select class="input" name="offer_ref" ${editable ? '' : 'disabled'}><option value="">بدون عرض / بدون أسعار</option>${meta.offers.map((o) => html`<option value="${o.ref}" ${p.offer?.ref === o.ref ? 'selected' : ''}>${o.text}</option>`)}</select></label>
              <div class="row wrap">${Object.entries(meta.platforms).map(([k, v]) => html`<label class="small"><input type="checkbox" name="pl_${k}" ${p.platforms.includes(k) ? 'checked' : ''} ${editable ? '' : 'disabled'}> ${v}</label>`)}</div>
              ${editable ? html`<div class="row wrap" style="gap:6px;margin-top:8px"><button class="btn sm primary" type="submit">حفظ</button><button class="btn sm" type="button" data-lian>${icon('spark', 'sm')} ليان: راجعي النص</button></div>` : ''}
              <div id="lianOut"></div>
            </form>
            <div class="card pad" style="margin-top:10px"><h3 class="mb" style="font-size:14px">${icon('camera', 'sm')} السكربت وقائمة اللقطات</h3>
              ${p.script?.length ? table([{ label: '#', key: 'scene' }, { label: 'ث', key: 'seconds', n: 1 }, { label: 'اللقطة', key: 'shot' }, { label: 'على الشاشة', render: (r) => r.text || '' }], p.script) : html`<div class="muted small">لا يوجد سكربت</div>`}
              ${p.shot_list?.length ? html`<div class="xs muted" style="margin-top:6px">${p.shot_list.map((s, i) => `${i + 1}) ${s.shot} (${s.seconds || ''}ث${s.angle ? '، ' + s.angle : ''})`).join(' · ')}</div>` : ''}
            </div>
          </div>
          <div>
            <div class="card pad"><div class="row mb"><h3 style="font-size:14px">${icon('video', 'sm')} اللقطات الخام (${raws().length})</h3><span class="grow"></span>
              ${editable ? html`<label class="btn sm">${icon('upload', 'sm')} رفع<input type="file" hidden data-raw multiple accept="video/*,image/*"></label>` : ''}</div><div id="upl"></div>
              <div style="display:flex;gap:6px;overflow-x:auto">${raws().map((a) => html`<div style="flex:0 0 96px;position:relative">${a.media === 'video' ? html`<video src="${a.url}#t=0.5" preload="metadata" muted style="width:96px;height:150px;object-fit:cover;border-radius:8px;background:#000"></video>` : html`<img src="${a.url}" style="width:96px;height:150px;object-fit:cover;border-radius:8px">`}
                <div class="xs muted">${a.duration ? Math.round(a.duration) + 'ث' : ''} ${a.analysis?.quality != null ? '· جودة ' + a.analysis.quality + '/10' : ''}</div></div>`)}</div>
              ${raws().length && editable ? html`<button class="btn primary sm" style="margin-top:8px" data-analyze>${icon('spark', 'sm')} سارة: حللي اللقطات واعملي المونتاج</button>` : ''}
              ${p.analysis?.notes?.length ? html`<div class="xs muted" style="margin-top:6px">${p.analysis.notes.join(' · ')}</div>` : ''}
            </div>
            ${ep() ? html`<div class="card pad" style="margin-top:10px"><div class="row mb"><h3 style="font-size:14px">${icon('wrench', 'sm')} خطة المونتاج (${Math.round(ep().seconds)} ث، ${ep().clips.length} لقطة)</h3><span class="grow"></span>
                ${versions ? html`<select class="input" style="width:auto" data-ver>${versions.map((v, i) => html`<option value="${i}" ${v.variant === ep().variant ? 'selected' : ''}>${{ main: 'النسخة الأساسية', calm: 'هادئة وفخمة', short: 'قصيرة 15ث' }[v.variant]}</option>`)}</select>` : ''}</div>
              ${table([{ label: '#', render: (r) => p.edit_plan.clips.indexOf(r) + 1 }, { label: 'الملف', render: (r) => '#' + r.asset_id }, { label: 'من', render: (r) => r.in.toFixed(1), n: 1 }, { label: 'إلى', render: (r) => r.out.toFixed(1), n: 1 }, { label: 'سرعة', render: (r) => (r.speed !== 1 ? r.speed + 'x' : ''), n: 1 }, { label: 'النص', render: (r) => (p.edit_plan.captions || [])[p.edit_plan.clips.indexOf(r)]?.text || '' }], ep().clips)}
              <div class="xs muted">تمويه: لوحات ${ep().blur.plates ? '✓' : '✗'} · وجوه ${ep().blur.faces ? '✓' : '✗'} · انتقال ${ep().transition === 'fade' ? 'ناعم' : 'قص'} · ألوان +${Math.round((ep().color.saturate - 1) * 100)}%</div>
              ${editable || meta.can.approve ? html`<div class="row" style="gap:6px;margin-top:8px"><input class="input" data-cmd placeholder="اكتب لسارة: «خليه 15 ثانية»، «شيل اللقطة الثالثة»، «كبر الخط»، «انتقالات ناعمة»…"><button class="btn sm" data-send>${icon('send', 'sm')}</button></div><div id="cmdOut" class="xs"></div>` : ''}
              <div class="grid g2" style="margin-top:8px"><label class="small">موسيقى مرخصة<select class="input" data-music><option value="">بدون موسيقى</option></select></label>
                <label class="small">الجودة<select class="input" data-q><option value="hd">1080p (أبطأ)</option><option value="fast">540p للمعاينة</option></select></label></div>
              ${editable ? html`<button class="btn primary" style="margin-top:8px" data-render>${icon('play', 'sm')} صدّري الفيديو النهائي</button><span class="xs muted"> — يُسجَّل بالزمن الحقيقي؛ خلّي الصفحة مفتوحة.</span>` : ''}
              <div id="rnd" style="margin-top:8px"></div>
            </div>` : ''}
            ${final() ? html`<div class="card pad" style="margin-top:10px"><h3 class="mb" style="font-size:14px">${icon('check', 'sm')} النسخة النهائية v${p.version}</h3>
              ${final().media === 'video' ? html`<video src="${final().url}" controls playsinline style="width:100%;max-height:480px;background:#000;border-radius:10px"></video>` : html`<img src="${final().url}" style="width:100%">`}
              <div class="row wrap" style="gap:6px;margin-top:6px"><a class="btn sm" href="${final().url}" download>${icon('download', 'sm')} تنزيل</a><button class="btn sm ghost" data-copy>${icon('copy', 'sm')} نسخ الكابشن</button>
                ${meta.can.manage && ['review', 'editing', 'changes'].includes(p.status) ? html`<button class="btn sm primary" data-submit>${icon('send', 'sm')} أرسل لموافقة المالك</button>` : ''}
                ${['scheduled', 'ready_to_publish'].includes(p.status) ? html`<button class="btn sm ghost" data-unsched>إلغاء الجدولة</button>` : ''}
                ${p.status === 'ready_to_publish' && p.publish_error && can('marketing.approve') ? html`<div class="xs" style="color:var(--bad);width:100%">تعذّر النشر التلقائي: ${p.publish_error}</div><button class="btn sm" data-retrypub>إعادة محاولة النشر التلقائي</button>` : ''}
                ${p.status === 'published' ? html`<button class="btn sm" data-stats>أرقام الأداء</button>` : ''}</div></div>` : ''}
            <div class="card pad" style="margin-top:10px"><h3 class="mb" style="font-size:14px">${icon('shield', 'sm')} فحوصات ما قبل النشر</h3>
              ${pol.issues.length ? pol.issues.map((i) => html`<div class="small" style="color:${i.level === 'block' ? 'var(--bad)' : 'var(--warn)'}">• ${i.text}</div>`) : html`<div class="small" style="color:var(--good)">✓ جاهز للموافقة</div>`}</div>
          </div>
        </div>
        <div class="card pad" style="margin-top:10px"><h3 class="mb" style="font-size:14px">${icon('clock', 'sm')} سجل التعديلات والتكلفة</h3>
          ${table([{ label: 'الوقت', render: (r) => fdt(r.created_at) }, { label: 'من', render: (r) => ({ lian: 'ليان', sara: 'سارة', owner: 'المالك', system: 'النظام' }[r.actor] || r.user_name || '') }, { label: 'العملية', key: 'action' }, { label: 'التفاصيل', render: (r) => r.note || '' }, { label: 'التكلفة', render: (r) => (r.cost ? (r.cost < 0.01 ? (r.cost * 1000).toFixed(2) + ' فلس' : money(r.cost, 3) + ' د.أ') : ''), n: 1 }], p.events)}</div>`);
      fillMusic();
    }
    async function fillMusic() {
      const sel = $('[data-music]', box); if (!sel) return;
      const music = await api('/content/assets?kind=music').catch(() => []);
      sel.innerHTML = String(html`<option value="">بدون موسيقى</option>${music.map((a) => html`<option value="${a.id}" ${ep()?.audio?.music_asset_id === a.id ? 'selected' : ''}>${a.original_name} (${a.licence || ''})</option>`)}`);
    }
    const reload = async () => { p = await api('/content/posts/' + id); paintPost(); };
    paintPost();

    on(box, 'click', '[data-alt]', (e, a) => { $('[name=hook]', box).value = a.dataset.alt; });
    on(box, 'submit', '#pf', async (e) => {
      e.preventDefault(); const f = formData(e.target);
      const platforms = Object.keys(meta.platforms).filter((k) => f['pl_' + k]);
      try { await api('/content/posts/' + id, { method: 'PUT', body: { title: f.title, hook: f.hook, plan_date: f.plan_date, plan_time: f.plan_time, caption: f.caption, hashtags: f.hashtags, offer_ref: f.offer_ref || null, platforms } }); toast('حُفظ'); reload(); } catch (er) { errToast(er); }
    });
    on(box, 'click', '[data-lian]', async (e, b) => {
      b.disabled = true; $('#lianOut', box).innerHTML = '<div class="xs muted">ليان تراجع…</div>';
      try {
        const r = await api(`/content/posts/${id}/lian-review`, { method: 'POST', body: {} });
        $('#lianOut', box).innerHTML = String(html`<div class="card" style="padding:8px;margin-top:8px"><div class="xs muted">اقتراح ليان:</div><div class="small" style="white-space:pre-line">${r.caption}</div><div class="xs muted">${r.hashtags}</div>
          ${(r.notes || []).map((n) => html`<div class="xs">• ${n}</div>`)}${r.policy.issues.map((i) => html`<div class="xs" style="color:var(--bad)">• ${i.text}</div>`)}<button class="btn sm" type="button" data-useL>استخدم الاقتراح</button></div>`);
        on($('#lianOut', box), 'click', '[data-useL]', () => { $('[name=caption]', box).value = r.caption; $('[name=hashtags]', box).value = r.hashtags; });
      } catch (er) { errToast(er); $('#lianOut', box).innerHTML = ''; } finally { b.disabled = false; }
    });
    on(box, 'change', '[data-raw]', async (e, inp) => { await uploadMany([...inp.files], { kind: 'raw', post_id: id, dept: p.dept }, $('#upl', box)); reload(); });
    on(box, 'click', '[data-analyze]', async (e, b) => {
      b.disabled = true;
      const out = document.createElement('div'); out.className = 'xs muted'; b.after(out);
      try {
        const sample = await sampleFootage(raws().map((a) => ({ id: a.id, media: a.media, url: a.url, duration: a.duration })), (x) => (out.textContent = `سارة تشاهد اللقطات… ${Math.round(x * 100)}%`));
        out.textContent = 'سارة تختار أفضل اللقطات وتحدد اللوحات والوجوه…';
        const r = await api(`/content/posts/${id}/analyze`, { method: 'POST', body: sample });
        versions = r.versions;
        toast(`جاهزة ${r.versions.length} نسخ مونتاج`);
        await reload();
      } catch (er) { errToast(er); out.textContent = ''; b.disabled = false; }
    });
    on(box, 'change', '[data-ver]', async (e, s) => { const plan = versions[Number(s.value)]; try { await api(`/content/posts/${id}/edit-plan`, { method: 'PUT', body: { plan, note: 'اختيار نسخة ' + plan.variant } }); reload(); } catch (er) { errToast(er); } });
    const sendCmd = async () => {
      const inp = $('[data-cmd]', box); const text = inp.value.trim(); if (!text) return;
      $('#cmdOut', box).textContent = 'سارة تعدّل…';
      try { const r = await api(`/content/posts/${id}/edit-command`, { method: 'POST', body: { text } }); if (!r.ok) { $('#cmdOut', box).textContent = r.error; return; } toast('سارة: ' + r.did); reload(); } catch (er) { errToast(er); $('#cmdOut', box).textContent = ''; }
    };
    on(box, 'click', '[data-send]', sendCmd);
    on(box, 'keydown', '[data-cmd]', (e) => { if (e.key === 'Enter') { e.preventDefault(); sendCmd(); } });
    on(box, 'change', '[data-music]', async (e, s) => { const plan = { ...ep(), audio: { ...ep().audio, music_asset_id: s.value ? Number(s.value) : null } }; await api(`/content/posts/${id}/edit-plan`, { method: 'PUT', body: { plan, note: 'موسيقى' } }); p.edit_plan = plan; });
    on(box, 'click', '[data-render]', async (e, b) => {
      b.disabled = true;
      const r = $('#rnd', box);
      const [W, H] = ep().size;
      r.innerHTML = `<canvas width="${Math.round(W / 4)}" height="${Math.round(H / 4)}" style="width:${Math.round(W / 6)}px;border-radius:10px;background:#000"></canvas><div class="xs" data-prog>يبدأ التصدير…</div><div class="xs muted">خلّي هاي الصفحة مفتوحة قدامك لحد ما يخلص التصدير</div>`;
      try {
        const kit = meta.brand;
        const logoUrl = kit.logo_asset_id ? '/api/content/assets/' + kit.logo_asset_id + '/file' : null;
        const musicUrl = ep().audio?.music_asset_id ? '/api/content/assets/' + ep().audio.music_asset_id + '/file' : null;
        const out = await render(ep(), assetsMap(), { brand: kit, logoUrl, musicUrl, preview: $('canvas', r), quality: $('[data-q]', box).value, onProgress: (x, l) => ($('[data-prog]', r).textContent = `${l} — ${Math.round(x * 100)}%`) });
        if (!out.platesChecked && !(await confirmBox('ما قدرنا نفحص لوحات السيارات بهاد الفيديو على هاد الجهاز. احضر الفيديو كامل وتأكد إنه ما في لوحة ظاهرة قبل ما ترسله للموافقة.', { title: 'اللوحات ما انفحصت', ok: 'احفظه وأنا براجعه' }))) { b.disabled = false; r.innerHTML = ''; return; }
        $('[data-prog]', r).textContent = 'رفع النسخة النهائية…';
        const ver = (p.version || 0) + 1;
        await uploadFile(new File([out.blob], `${p.title.slice(0, 30)}-v${ver}.${out.ext}`, { type: out.mime }), { kind: 'final', post_id: id, version: ver });
        const cover = await renderCover(ep(), assetsMap(), { brand: kit, logoUrl });
        if (cover) await uploadFile(new File([cover], `cover-v${ver}.jpg`, { type: 'image/jpeg' }), { kind: 'cover', post_id: id, version: ver });
        toast('جاهزة النسخة النهائية — راجعها وأرسلها للموافقة');
        reload();
      } catch (er) { errToast(er); b.disabled = false; }
    });
    on(box, 'click', '[data-copy]', () => { navigator.clipboard?.writeText([p.caption, p.hashtags].filter(Boolean).join('\n\n')); toast('نُسخ الكابشن'); });
    on(box, 'click', '[data-submit]', async () => { try { const r = await api(`/content/posts/${id}/submit`, { method: 'POST', body: {} }); toast('أُرسل لموافقة المالك'); reload(); } catch (er) { errToast(er); reload(); } });
    on(box, 'click', '[data-retrypub]', async () => { try { await api(`/content/posts/${id}/retry-publish`, { method: 'POST', body: {} }); toast('جارٍ النشر…'); setTimeout(reload, 4000); } catch (er) { errToast(er); } });
    on(box, 'click', '[data-unsched]', async () => { try { await api(`/content/posts/${id}/unschedule`, { method: 'POST', body: {} }); reload(); } catch (er) { errToast(er); } });
    on(box, 'click', '[data-stats]', () => statsModal(id));
  }

  load();
}

function weekStart(d) { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() - x.getDay()); return today(x); }
