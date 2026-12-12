// System-builder agent: the owner describes a business → the agent explains its plan (engine, catalogue, staff, agents,
// what is not supported) → the owner edits it → one click builds a real separate system, linked to the group.
import { api, html, icon, on, money, toast, errToast, empty, esc, confirmBox } from '../lib.js';

const EXAMPLES = [
  'عندي محل اكسسوارات سيارات اسمه "الراشد للإكسسوارات" فيه شاشات وحساسات وكاميرات وبنركّبها كمان، 2 كاشير',
  'بدي مطعم مشاوي ومنسف اسمه "مطعم الراشد - الفرع الثاني" فيه صالة وتوصيل وطلبات طلبات وكريم',
  'محل موبايلات صغير اسمه "الراشد موبايل" بيع إكسسوارات وصيانة',
  'كافيه جديد اسمه "كوفي الراشد" جنب المغسلة',
  'شركة توزيع مواد غذائية اسمها "شركة النخبة للتوزيع" عنا 18 موظف و4 مندوبين ومستودعين، بنبيع آجل للسوبرماركتات وبدنا محاسبة ورواتب',
];

export default async function (el, _, { setSub }) {
  let P = null, result = null, building = false;
  const load = () => api('/builder');
  let B = await load();

  function render() {
    setSub(`${B.systems.length} أنظمة بناها الوكيل`);
    const bp = P?.blueprint;
    el.innerHTML = String(html`
      <div class="card pad mb" style="background:linear-gradient(135deg,#0B1220,#1E293B);color:#fff;border:0">
        <div class="row" style="gap:12px;align-items:flex-start">
          <div class="logo-mark" style="width:46px;height:46px;flex:none">${icon('sparkle')}</div>
          <div class="grow"><b style="font-size:17px">مهندس الأنظمة</b>
            <div class="small" style="color:#A9B6CC;margin-top:4px">اوصف مشروعك بكلامك — نوعه، اسمه، شو بتبيع، كم موظف. أنا بختار المحرك المناسب وبجهّز الأصناف والمستخدمين والوكلاء الأذكياء، وبوضحلك شو مش مدعوم. بعد موافقتك ببني نظام حقيقي منفصل (قاعدة بيانات وشاشة دخول خاصة) ومربوط تلقائياً بالراشد.</div></div>
        </div>
        <textarea id="txt" class="input mt" rows="3" style="width:100%;background:#0F172A;color:#fff;border-color:#334155" placeholder="مثال: عندي محل اكسسوارات سيارات اسمه ... وبدي ...">${P?.text || ''}</textarea>
        <div class="row wrap mt" style="gap:6px">${EXAMPLES.map((x, i) => html`<button class="btn sm" data-ex="${i}" style="background:#1E293B;color:#CBD5E1;border-color:#334155">${x.slice(0, 34)}…</button>`)}
          <span class="grow"></span><button class="btn primary" id="plan">${icon('sparkle')} حلّل وخطّط</button></div>
      </div>

      ${bp && P.study ? html`
      <div class="card mb"><div class="card-h"><h3>${icon('search', 'sm')} الخطوة 1 — دراسة الاحتياجات</h3><span class="badge ${P.study.coverage >= 85 ? 'good' : P.study.coverage >= 60 ? 'warn' : 'bad'}">التغطية ${P.study.coverage}%</span></div>
        <div class="card-b col small" style="gap:6px">${P.study.needs.map((n) => html`<div class="row" style="gap:8px;align-items:flex-start">
          <span class="badge ${n.ok ? 'good' : 'bad'}" style="min-width:26px;justify-content:center">${n.ok ? '✓' : '✗'}</span>
          <div class="grow"><b>${n.need}</b>${n.why ? html` <span class="muted">— ${n.why}</span>` : ''}<div class="muted">${n.ok ? n.by : 'غير موجود في أي محرك بعد — سأوضحه ولن أدّعيه'}</div></div></div>`)}</div></div>
      <div class="card mb"><div class="card-h"><h3>${icon('settings', 'sm')} الخطوة 2 — المعمارية</h3></div><div class="card-b col small" style="gap:8px">
        <div><b>${P.study.architecture.engine}</b><div class="muted">${P.study.architecture.reason}</div></div>
        <div><b>الشاشات:</b> <span class="row wrap" style="gap:5px;display:inline-flex">${P.study.architecture.screens.map((x) => html`<span class="badge">${x}</span>`)}</span></div>
        <div><b>المستخدمون والصلاحيات:</b> <span class="row wrap" style="gap:5px;display:inline-flex">${P.study.architecture.roles.map((x) => html`<span class="badge info">${x}</span>`)}</span></div>
        <div><b>البيانات:</b> ${P.study.architecture.data}</div>
        <div><b>الربط:</b> ${P.study.architecture.integration.join(' · ')}</div>
      </div></div>` : ''}
      ${bp ? html`
      <div class="grid g2 mb">
        <div class="card"><div class="card-h"><h3>${icon('spark', 'sm')} الخطوة 3 — الخطة من وصفك</h3></div><div class="card-b col small" style="gap:8px">
          ${P.reasoning.map((r, i) => html`<div class="row" style="gap:8px;align-items:flex-start"><span class="badge dark">${i + 1}</span><span>${r}</span></div>`)}
          ${P.notYet.length ? html`<div class="badge warn" style="height:auto;padding:6px 10px;white-space:normal">غير مدعوم بعد: ${P.notYet.join('، ')}</div>` : ''}
        </div></div>
        <div class="card"><div class="card-h"><h3>${icon('badge', 'sm')} ما سيحصل عليه</h3></div><div class="card-b small">
          <div class="row wrap" style="gap:6px">${P.features.map((f) => html`<span class="badge good">${f}</span>`)}</div>
          <div class="mt muted">الوكلاء الأذكياء:</div><div class="row wrap mt" style="gap:6px">${P.agents.map((a) => html`<span class="badge info">${a}</span>`)}</div>
        </div></div>
      </div>
      <div class="card pad mb form cols2" id="bpf">
        <h3 class="full" style="margin:0;font-size:15px">الخطوة 4 — راجع وعدّل، ثم ابنِ</h3>
        <label class="field"><span>اسم المشروع</span><input class="input" name="name" value="${bp.name}"></label>
        <label class="field"><span>المحرك</span><select class="input" name="engine">${Object.entries(B.engines).map(([k, e]) => html`<option value="${k}" ${k === bp.engine ? 'selected' : ''}>${e.label}</option>`)}</select></label>
        ${bp.engine === 'erp' ? html`<label class="field"><span>عدد الموظفين (على الرواتب)</span><input class="input" type="number" min="4" max="120" name="employees" value="${bp.staff.employees}"></label><label class="field"><span>مندوبو المبيعات</span><input class="input" type="number" min="1" max="12" name="cashiers" value="${bp.staff.sales}"></label>` : html`<label class="field"><span>عدد الكاشير</span><input class="input" type="number" min="1" max="8" name="cashiers" value="${bp.staff.cashiers}"></label>`}
        ${bp.staff.baristas != null && bp.engine === 'cafe' ? html`<label class="field"><span>عدد الباريستا</span><input class="input" type="number" min="1" max="10" name="baristas" value="${bp.staff.baristas}"></label>` : ''}
        <label class="field"><span>بيانات تجريبية (أيام) — ليشتغل الوكلاء من أول يوم</span><input class="input" type="number" min="0" max="${bp.engine === 'erp' ? 365 : 90}" name="demo_days" value="${bp.demo_days}"></label>
        ${bp.catalog ? html`<div class="full col" style="gap:10px">${bp.catalog.map((c, ci) => html`
          <div><b class="small">${c.category}</b>
            ${c.items.map((it, ii) => html`<div class="row mt" style="gap:6px">
              <input class="input grow" data-c="${ci}" data-i="${ii}" data-k="name" value="${it.name}">
              <input class="input num" style="width:90px" type="number" step="0.01" data-c="${ci}" data-i="${ii}" data-k="price" value="${it.price}" title="السعر">
              ${it.recipe ? html`<span class="badge info" style="width:90px;justify-content:center" title="${it.recipe.map((r) => r.join(' ')).join('، ')}">وصفة${it.opts?.length ? ' + خيارات' : ''}</span>` : it.type === 'service' ? html`<span class="badge" style="width:90px;justify-content:center">خدمة</span>` : html`<input class="input num" style="width:90px" type="number" step="0.01" data-c="${ci}" data-i="${ii}" data-k="cost" value="${it.cost}" title="التكلفة">`}
              <button class="btn sm ghost" data-del="${ci}:${ii}" title="حذف">${icon('trash', 'sm')}</button></div>`)}
            <button class="btn sm mt" data-add="${ci}">${icon('plus', 'sm')} صنف</button></div>`)}</div>` : html`<div class="full small muted">الأصناف والطاولات والمستخدمين تأتي من قالب ${B.engines[bp.engine].label} الكامل — تعدّلها من داخل النظام بعد البناء.</div>`}
        <div class="full row"><span class="grow"></span><button class="btn primary lg" id="build" ${building ? 'disabled' : ''}>${building ? 'جاري البناء… (حتى دقيقتين)' : html`${icon('bolt')} ابنِ النظام واربطه بالراشد`}</button></div>
      </div>` : ''}

      ${result ? html`<div class="card pad mb" style="border:2px solid var(--good)">
        <h3 style="margin:0 0 8px">✓ تم بناء ${result.name} — ${result.url}</h3>
        <div class="col small" style="gap:4px">${result.steps.map((s) => html`<div>${icon('badge', 'sm')} ${s.t}</div>`)}</div>
        <div class="mt small"><b>حسابات الدخول</b> (كلمة السر لكل الحسابات — تظهر مرة واحدة، انسخها الآن): <code class="num">${result.password}</code></div>
        <div class="row wrap mt" style="gap:6px">${result.users.map((u) => html`<span class="badge">${u.username} · ${u.role}</span>`)}</div>
        <div class="small muted mt">من شاشة دخول الراشد الموحدة يكتب أي موظف اسمه وكلمة السر فيُحوَّل تلقائياً لنظامه.</div>
        <a class="btn primary mt" href="${result.url}" target="_blank" rel="noopener">${icon('send', 'sm')} افتح النظام</a>
      </div>` : ''}

      <div class="card"><div class="card-h"><h3>الأنظمة التي بناها الوكيل</h3></div>
        ${B.systems.length ? html`<div class="col">${B.systems.map((s) => html`<div class="row pad" style="gap:10px;border-top:1px solid var(--line)">
          <span class="badge ${s.health?.ok ? 'good' : 'bad'}">${s.health?.ok ? 'يعمل' : 'متوقف'}</span>
          <div class="grow"><b>${s.name}</b><div class="small muted">${s.engine_label} · ${s.template_label || ''} · ${s.url} · المالك: ${s.owner_username || '—'}</div></div>
          ${s.health?.ok ? html`<a class="btn sm" href="${s.url}" target="_blank" rel="noopener">فتح</a><button class="btn sm" data-act="stop" data-id="${s.id}">إيقاف</button>` : html`<button class="btn sm primary" data-act="start" data-id="${s.id}">تشغيل</button>`}
          <button class="btn sm ghost" data-rm="${s.id}" data-name="${s.name}" title="حذف">${icon('trash', 'sm')}</button>
        </div>`)}</div>` : html`<div class="card-b">${empty('لم يُبنَ أي نظام بعد — اوصف مشروعك فوق', 'sparkle')}</div>`}
      </div>`);
  }

  function readForm() {
    const f = el.querySelector('#bpf'); if (!f) return;
    const bp = P.blueprint, g = (n) => f.querySelector(`[name=${n}]`).value;
    bp.name = g('name').trim(); bp.engine = g('engine'); bp.staff.cashiers = Number(g('cashiers')) || 1; if (f.querySelector('[name=employees]')) { bp.staff.employees = Number(g('employees')) || 12; bp.staff.sales = bp.staff.cashiers; } if (f.querySelector('[name=baristas]')) bp.staff.baristas = Number(g('baristas')) || 1; bp.demo_days = Number(g('demo_days')) || 0;
    f.querySelectorAll('[data-k]').forEach((x) => { const it = bp.catalog[x.dataset.c].items[x.dataset.i]; it[x.dataset.k] = x.dataset.k === 'name' ? x.value : Number(x.value); });
  }

  on(el, 'click', '[data-ex]', (e, b) => { el.querySelector('#txt').value = EXAMPLES[b.dataset.ex]; });
  on(el, 'click', '#plan', async (e, b) => {
    const text = el.querySelector('#txt').value; b.disabled = true;
    try { P = { ...(await api('/builder/plan', { method: 'POST', body: { text } })), text }; result = null; render(); } catch (x) { errToast(x); b.disabled = false; }
  });
  on(el, 'change', '#bpf [name=engine]', () => { readForm(); toast('تغيير المحرك: اضغط "حلّل وخطّط" مجدداً إن أردت قالباً مختلفاً'); });
  on(el, 'click', '[data-del]', (e, b) => { readForm(); const [c, i] = b.dataset.del.split(':').map(Number); P.blueprint.catalog[c].items.splice(i, 1); render(); });
  on(el, 'click', '[data-add]', (e, b) => { readForm(); P.blueprint.catalog[b.dataset.add].items.push({ name: 'صنف جديد', price: 5, cost: 3, pop: 1 }); render(); });
  on(el, 'click', '#build', async () => {
    readForm(); building = true; render();
    try { result = await api('/builder/build', { method: 'POST', body: { blueprint: P.blueprint } }); P = null; toast(`تم بناء ${result.name} وربطه بالمجموعة`); }
    catch (x) { errToast(x); }
    building = false; B = await load(); render();
  });
  on(el, 'click', '[data-rm]', async (e, b) => {
    const name = b.dataset.name;
    const typed = await confirmBox(`سيُوقف "${name}" ويُلغى مفتاح ربطه وتُحذف مبيعاته من دفاتر المجموعة. بياناته الخاصة تبقى محفوظة في مجلده. للتأكيد اكتب اسم النظام كما هو:`, { title: 'حذف نظام مبني', ok: 'احذف', danger: true, reason: true, placeholder: name });
    if (typed === false || typed == null) return;
    try { const r = await api(`/builder/${b.dataset.rm}/remove`, { method: 'POST', body: { confirm: typed } }); toast(`حُذف ${name} — أُزيلت ${r.days} يوم مبيعات من دفاتر المجموعة`); B = await load(); render(); } catch (x) { errToast(x); }
  });
  on(el, 'click', '[data-act]', async (e, b) => {
    b.disabled = true;
    try { await api(`/builder/${b.dataset.id}/${b.dataset.act}`, { method: 'POST' }); await new Promise((r) => setTimeout(r, 1500)); B = await load(); render(); } catch (x) { errToast(x); b.disabled = false; }
  });
  render();
}
