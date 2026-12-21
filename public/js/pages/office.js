// The virtual AI office (Al-Rashed AI Group)
import { api, html, raw, icon, $, $$, on, can, toast, errToast, fdate, dayName, empty, esc, today, addDays, state } from '../lib.js';

// light formatting for AI text: **bold**, bullets, line breaks (escaped first)
const fmt = (t) => raw(esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/^\s*[*-]\s+/gm, '• ').replace(/^#+\s*/gm, '').replace(/\*/g, ''));
const SUGGEST = {
  issa: ['لخص لي أداء اليوم بثلاث نقاط', 'أي قسم يحتاج تدخل مني؟', 'كيف أزيد الربح الأسبوع القادم؟'],
  omar: ['هل في فروقات بالصندوق اليوم؟', 'أي قسم أعلى ربح صافي؟', 'شو أكبر مصروف هالشهر؟'],
  youssef: ['متى وقت الذروة اليوم؟', 'بحتاج عامل إضافي؟', 'كم مدة الخدمة بالمتوسط؟'],
  ahmad: ['شو الأصناف اللي رح تخلص؟', 'في بضاعة راكدة؟', 'جهزلي طلب شراء مقترح'],
  layan: ['ليان بدي حملة لمدة أسبوع لزيادة زبائن المغسلة بالرصيفة وعوجان', 'شو وضع خطة المحتوى؟', 'أي فيديو نجح أكثر وليش؟'],
  sara: ['شو الفيديوهات اللي قيد المونتاج؟', 'مين ما رفع لقطات التصوير؟', 'اقترح فكرة تصميم لعرض الأسبوع'],
  rana: ['مين الزبائن المعرضين للانقطاع؟', 'جهزيلي رسائل للزبائن اللي غابوا', 'شو نسبة رجوع الزبائن الجدد؟'],
  khaled: ['أي خدمة أربح وحدة؟', 'وين أستثمر وقت العمال؟', 'أي منتج هامشه ضعيف؟'],
  noor: ['شو الخدمة الجديدة اللي بتنصحني فيها؟', 'شو أنواع السيارات الأكثر عندنا؟', 'كيف سلوك العملاء الدائمين؟'],
  zaid: ['في سيارات دخلت بدون فاتورة؟', 'في خصومات أو إلغاءات غير طبيعية؟', 'شو لازم أراجع اليوم؟'],
};

const TOOL_AR = { calculate: 'حساب دقيق', get_day_kpis: 'مؤشرات اليوم', profit_and_loss: 'الأرباح والخسائر', dept_revenue: 'مبيعات الأقسام', service_profitability: 'ربحية الخدمات', daily_series: 'الاتجاه اليومي', week_over_week: 'مقارنة الأسابيع', traffic_forecast: 'توقع الحركة', worker_stats: 'إنتاجية العمال', stock_forecast: 'توقع المخزون', expected_cash: 'النقد المتوقع', camera_reconciliation: 'مطابقة الكاميرات', anomalies: 'العمليات غير الطبيعية', discount_by_user: 'الخصومات', customer_insights: 'تحليل العملاء', get_liquidity: 'السيولة', agent_report: 'تقرير زميل', propose_decision: 'تسجيل قرار للاعتماد', branch_comparison: 'مقارنة الفروع', query_database: 'بحث في السجلات', consult_agent: 'استشارة زميل' };
const stepsLine = (steps, agents) => {
  if (!steps?.length) return '';
  const names = [];
  for (const s of steps) { const who = s.tool === 'consult_agent' ? null : s.agent; const label = TOOL_AR[s.tool] || s.tool; const txt = who && agents && s.agent !== steps[0].agent ? `${agents.find((a) => a.id === who)?.name || ''}: ${label}` : label; if (!names.includes(txt)) names.push(txt); }
  return html`<div class="xs muted" style="margin-top:6px;border-top:1px dashed var(--line);padding-top:6px">${icon('search', 'sm')} اعتمد على: ${names.join(' · ')}</div>`;
};

const LV = { alert: 'var(--bad)', warn: 'var(--warn)', info: 'var(--info)', good: 'var(--good)' };

export default async function (el, _, { setSub }) {
  let sel = 'issa';
  let date = today();
  let data;
  async function load() {
    data = await api('/ai/office?date=' + date);
    setSub(`${dayName(date)} ${fdate(date)} — 9 موظفين افتراضيين يعملون من بياناتك الحقيقية`);
    render();
  }
  function render() {
    const { agents, reports, timeline, decisions } = data;
    const a = agents.find((x) => x.id === sel);
    const r = reports[sel];
    const issues = (id) => reports[id].findings.filter((f) => f.level === 'alert' || f.level === 'warn').length;
    el.innerHTML = String(html`
    <div class="row wrap mb"><div class="seg">${[0, -1, -2].map((d) => html`<button data-date="${addDays(today(), d)}" class="${date === addDays(today(), d) ? 'on' : ''}">${d === 0 ? 'اليوم' : d === -1 ? 'أمس' : 'قبل يومين'}</button>`)}</div><span class="grow"></span>
      <span class="badge gold">${icon('spark', 'sm')} ${data.llm ? `${data.brand} متصل — اسأل أي موظف` : 'التقارير تعمل من البيانات · فعّل الراشد AI للمحادثة'}</span></div>
    <div class="grid g3">
      <div class="span2 col" style="gap:16px">
        <div class="card pad">
          <div class="row mb"><h3 style="margin:0;font-size:15px" class="grow">AL-RASHED AI GROUP</h3><span class="badge">اضغط على أي موظف لترى تقريره</span></div>
          <div class="office">${agents.map((x) => html`<div class="desk ${x.id === sel ? 'on' : ''}" data-agent="${x.id}" style="--pc:${x.color}">
            <span class="status"></span>${issues(x.id) ? html`<span class="bubble">${issues(x.id)}</span>` : ''}
            <div class="table"><span class="screen"></span><span class="paper"></span></div><div class="person"></div>
            <div class="tag"><b>${x.name}</b><small>${x.role}</small></div></div>`)}</div>
        </div>
        <div class="card">
          <div class="card-h"><span class="ic-box" style="background:${a.color}22;color:${a.color}">${icon(a.icon === 'calc' ? 'calc' : a.icon, 'sm')}</span><div><h3>${a.name} — ${a.title}</h3><div class="sub">${a.duty}</div></div><span class="grow"></span><span class="badge">${r.summary}</span></div>
          <div class="card-b">
            ${r.findings.map((f) => html`<div class="finding"><span class="dot" style="background:${LV[f.level]}"></span><div class="grow">${f.text}
              ${f.action === 'purchase' && can('purchases.manage') ? html`<div class="mt-s"><a class="btn xs" href="#/inventory?tab=forecast">${icon('cart', 'sm')} مراجعة الطلب المقترح</a></div>` : ''}
              ${f.action === 'lapsed' ? html`<div class="mt-s"><a class="btn xs" href="#/customers">${icon('users', 'sm')} قائمة العملاء</a></div>` : ''}</div></div>`)}
            ${sel === 'youssef' && r.forecast?.hours ? html`<div class="mt"><div class="xs muted mb">متوسط عدد السيارات المتوقع لكل ساعة اليوم</div>${hourBars(r.forecast)}</div>` : ''}
            ${sel === 'sara' || sel === 'layan' ? designs(reports.sara.designs) : ''}
            ${insightBox(a)}
            <div class="mt">${chatBox(a)}</div>
          </div>
        </div>
      </div>
      <div class="col" style="gap:16px">
        ${decisionsCard()}
        <div class="card"><div class="card-h"><h3>محاكاة يوم العمل</h3></div><div class="card-b"><div class="timeline">${timeline.map((t, i) => html`<div class="tl-item" data-n="${i + 1}">
          <div class="row"><b class="num">${t.time}</b><span class="muted small">— ${t.title}</span></div><div class="small mt-s">${t.text || '—'}</div></div>`)}</div></div></div>
        <div class="card pad"><h3 style="margin:0 0 10px;font-size:15px">الهيكل التنظيمي</h3>
          <div class="col small" style="gap:8px;text-align:center">
            <div class="card pad" style="padding:10px;border-color:var(--gold)"><b>أنت — صاحب المشروع</b><div class="xs muted">الاستراتيجية والقرارات والميزانية</div></div>
            <div class="grid g2" style="gap:8px"><div class="card pad" style="padding:10px"><b>عيسى</b><div class="xs muted">المدير الذكي: التحليل والرقابة</div></div><div class="card pad" style="padding:10px"><b>مدير التكنولوجيا</b><div class="xs muted">التطوير والربط</div></div></div>
            <div class="grid g3" style="gap:6px">${agents.filter((x) => x.id !== 'issa').map((x) => html`<div class="card" style="padding:6px;font-size:11.5px"><span class="dot" style="background:${x.color}"></span> ${x.role}</div>`)}</div>
          </div></div>
      </div>
    </div>`);
    loadChat();
    if (data.llm && !data.insights?.[sel]) loadInsight(sel);
  }
  const hourBars = (fc) => {
    const max = Math.max(1, ...fc.hours.map((h) => h.avg));
    return raw(`<div class="row" style="align-items:flex-end;gap:3px;height:90px">${fc.hours.map((h) => `<div title="${h.h}:00 — ${h.avg}" style="flex:1;display:flex;flex-direction:column;align-items:center;gap:3px"><div style="width:100%;height:${(h.avg / max) * 70}px;border-radius:4px;background:${h.h >= fc.peak.from && h.h < fc.peak.to ? 'var(--warn)' : 'var(--c-wash)'}"></div><span class="xs muted">${h.h}</span></div>`).join('')}</div>`);
  };
  const designs = (list) => (list?.length ? html`<div class="hr"></div><b class="small">تصاميم جاهزة للنشر (سارة)</b><div class="grid g2 mt-s">${list.map((d) => html`<div class="col" style="gap:8px">
      <div class="poster">${raw(d.svg)}</div>
      <div class="xs muted" style="white-space:pre-wrap">${d.caption || ''}</div>
      <div class="row"><a class="btn xs" href="/api/ai/design/${d.dept}?branch=${state.meta.branch?.id || ''}" download>${icon('download', 'sm')} تنزيل التصميم</a><button class="btn xs ghost" data-copy="${d.caption || ''}">${icon('file', 'sm')} نسخ النص</button></div></div>`)}</div>` : '');
  const decisionsCard = () => { const { agents, decisions } = data; return html`<div class="card" data-decisions><div class="card-h"><h3>القرارات المقترحة</h3><span class="grow"></span><span class="badge">${decisions.filter((d) => d.status === 'proposed').length} بانتظارك</span></div>
          <div class="card-b col" style="gap:10px">${decisions.length ? decisions.map((d) => html`<div class="alert ${d.status === 'proposed' ? 'alert-info' : d.status === 'approved' ? 'alert-good' : ''}" style="flex-direction:column;gap:6px">
            <div class="row" style="width:100%"><b class="grow small">${d.title}</b><span class="badge">${agents.find((x) => x.id === d.agent)?.name || ''}</span></div>
            <div class="xs muted">${d.detail}</div>
            ${d.payload?.owner ? html`<div class="xs">المسؤول: <b>${d.payload.owner}</b> · الموعد: <b class="num">${d.payload.due}</b>${d.payload.result ? html` · النتيجة: ${d.payload.result.purchase_id ? html`<a href="#/inventory?tab=purchases">طلب شراء #${d.payload.result.purchase_id} (مسودة للمراجعة)</a>` : d.payload.result.note || { approve: 'معتمد', reject: 'مرفوض', done: 'منجز' }[d.payload.result.action]}` : ''}</div>` : ''}
            ${d.status === 'proposed' && can('ai.decide') ? html`<div class="row"><button class="btn xs good" data-dec="approve" data-id="${d.id}">${icon('check', 'sm')} اعتماد</button><button class="btn xs ghost" data-dec="reject" data-id="${d.id}">رفض</button></div>`
              : html`<span class="badge ${d.status === 'approved' ? 'good' : d.status === 'rejected' ? '' : 'info'}">${{ approved: 'معتمد', rejected: 'مرفوض', done: 'منجز', proposed: 'مقترح' }[d.status]}</span>`}
          </div>`) : empty('لا توجد قرارات اليوم')}</div></div>`; };
  const insightBox = (a) => {
    const ins = data.insights?.[a.id];
    if (!data.llm && !ins) return '';
    return html`<div class="alert alert-info mt" style="flex-direction:column;align-items:stretch;gap:6px">
      <div class="row"><b class="small grow">${icon('spark', 'sm')} رأي ${a.name} — ${data.brand || 'الراشد AI'}</b>${data.llm ? html`<button class="btn xs ghost" data-insight-refresh title="تحديث">${icon('refresh', 'sm')}</button>` : ''}</div>
      <div class="small" id="insight" style="white-space:pre-wrap">${ins ? fmt(ins.content) : html`<span class="spin" style="width:14px;height:14px;display:inline-block;border-width:2px"></span> ${a.name} يكتب رأيه في تقرير اليوم…`}</div></div>`;
  };
  async function loadInsight(id, refresh = false) {
    const box = $('#insight', el);
    if (box && refresh) box.innerHTML = String(html`<span class="spin" style="width:14px;height:14px;display:inline-block;border-width:2px"></span> جارٍ التحديث…`);
    try {
      const r = await api('/ai/insight/' + id, { method: 'POST', body: { date, refresh } });
      (data.insights ||= {})[id] = r;
      if (sel === id) { const b = $('#insight', el); if (b) b.innerHTML = String(fmt(r.content)); }
    } catch (e) { const b = $('#insight', el); if (b && sel === id) b.innerHTML = String(html`<span class="muted">${e.message}</span>`); }
  }
  const chatBox = (a) => html`<div class="hr"></div><b class="small">اسأل ${a.name} (${a.title})</b>${data.llm ? html`<div class="xs muted">يرجع لكل سجلات النظام بنفسه، يحسب بدقة، يستشير زملاءه، ويسجّل القرارات لاعتمادك — اسأله أصعب الأسئلة.</div>` : ''}
    <div class="chat mt-s" id="chat"></div>
    ${data.llm ? html`<form class="row mt-s" id="askf"><input class="input" id="askq" placeholder="اكتب سؤالك لـ${a.name}…" autocomplete="off"><button class="btn primary">${icon('send', 'sm')}</button></form>
      <div class="row wrap mt-s" style="gap:6px">${(SUGGEST[a.id] || SUGGEST.issa).map((s) => html`<button class="btn xs" data-suggest="${s}">${s}</button>`)}</div>`
      : html`<div class="alert alert-info mt-s"><span class="ic-box">${icon('key', 'sm')}</span><div class="small">للمحادثة الحرة مع الموظفين الأذكياء فعّل الراشد AI من <a href="#/settings?tab=ai"><b>الإعدادات ← الذكاء الاصطناعي</b></a>. كل التقارير أعلاه تعمل بدون مفتاح.</div></div>`}`;
  async function loadChat() {
    const box = $('#chat', el);
    if (!box) return;
    try {
      const msgs = await api('/ai/chat?agent=' + sel);
      box.innerHTML = String(html`${msgs.map((m) => html`<div class="msg ${m.role}">${m.role === 'assistant' ? fmt(m.content) : m.content}</div>`)}`);
      box.scrollTop = box.scrollHeight;
    } catch {}
  }
  async function ask(q) {
    const box = $('#chat', el);
    const who = data.agents.find((x) => x.id === sel);
    box.insertAdjacentHTML('beforeend', String(html`<div class="msg user">${q}</div><div class="msg assistant" id="typing"><span class="spin" style="width:16px;height:16px;display:inline-block;border-width:2px"></span> ${who.name} يجمع الأرقام من النظام ويحللها…</div>`));
    box.scrollTop = box.scrollHeight;
    try {
      const r = await api('/ai/ask', { method: 'POST', body: { question: q, agent: who.id } });
      const consulted = [...new Set(r.steps.filter((s) => s.agent !== who.id).map((s) => data.agents.find((a) => a.id === s.agent)?.name).filter(Boolean))];
      const t = $('#typing', el); if (t) t.outerHTML = String(html`<div class="msg assistant">${fmt(r.answer)}${consulted.length ? html`<div class="xs muted" style="margin-top:6px">${icon('users', 'sm')} استشار: ${consulted.join('، ')}</div>` : ''}${stepsLine(r.steps, data.agents)}${r.proposals?.length ? html`<div class="xs" style="margin-top:6px"><b class="c-gold">${icon('check', 'sm')} سجّل ${r.proposals.length === 1 ? 'قراراً' : r.proposals.length + ' قرارات'} في "القرارات المقترحة" بانتظار اعتمادك</b></div>` : ''}</div>`);
      if (r.proposals?.length) { toast('تم تسجيل القرارات في "القرارات المقترحة" بانتظار اعتمادك'); const fresh = await api('/ai/office?date=' + date); data.decisions = fresh.decisions; const box = el.querySelector('[data-decisions]'); if (box) box.outerHTML = String(decisionsCard()); }
    } catch (e) { $('#typing', el)?.remove(); errToast(e); }
    box.scrollTop = box.scrollHeight;
  }
  on(el, 'click', '[data-agent]', (e, d) => { sel = d.dataset.agent; render(); });
  on(el, 'click', '[data-date]', (e, b) => { date = b.dataset.date; load(); });
  on(el, 'click', '[data-copy]', async (e, b) => { try { await navigator.clipboard.writeText(b.dataset.copy); toast('تم نسخ النص'); } catch { toast('تعذر النسخ', 'err'); } });
  on(el, 'click', '[data-insight-refresh]', () => loadInsight(sel, true));
  on(el, 'click', '[data-suggest]', (e, b) => ask(b.dataset.suggest));
  el.addEventListener('submit', (e) => { if (e.target.id === 'askf') { e.preventDefault(); const q = $('#askq', el).value.trim(); if (q) { $('#askq', el).value = ''; ask(q); } } });
  on(el, 'click', '[data-dec]', async (e, b) => {
    try {
      const r = await api(`/ai/decisions/${b.dataset.id}/${b.dataset.dec}`, { method: 'POST', body: {} });
      toast(r.purchaseId ? 'تم الاعتماد وإنشاء طلب الشراء' : 'تم');
      load();
    } catch (err) { errToast(err); }
  });
  await load();
}
