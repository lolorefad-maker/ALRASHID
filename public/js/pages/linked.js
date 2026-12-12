// The group hub: every business of the owner on one page — Al-Rashed's branches + every linked system (café, restaurants,
// shops…), today's sales side by side, the group manager's report, and adding / testing / switching off a linked system.
import { api, html, icon, on, money, int, pct, delta, state, can, toast, errToast, modal, confirmBox, ago, fdate, today, addDays, qs, setQs, empty, esc } from '../lib.js';

const ST = { ok: ['good', 'يعمل'], down: ['bad', 'لا يستجيب'], none: ['', 'بدون رابط'], unknown: ['', 'لم يُفحص'] };
const LV = { alert: 'bad', warn: 'warn', good: 'good', info: '' };

export default async function (el, _, { setSub }) {
  let date = qs().date || today();
  async function load(check = false) {
    setQs({ date });
    const [g, L] = await Promise.all([api(`/linked/group?date=${date}`), api(`/linked?date=${date}${check ? '&check=1' : ''}`)]);
    const K = L.kinds;
    setSub(`${g.units.length} وحدات · ${money(g.total)} د.أ ${date === today() ? 'اليوم' : fdate(date)}`);
    const max = Math.max(1, ...g.units.map((u) => u.gross));
    const status = (s) => (!s.url ? 'none' : !s.health ? 'unknown' : s.health.ok ? 'ok' : 'down');
    el.innerHTML = String(html`
      <div class="row mb wrap" style="gap:8px">
        <input type="date" class="input" style="width:170px" id="d" value="${date}">
        <span class="grow"></span>
        <button class="btn" id="check">${icon('refresh', 'sm')} فحص الاتصال</button>
        ${can('settings.manage') ? html`<button class="btn primary" id="add">${icon('plus')} ربط نظام جديد</button>` : ''}
      </div>

      <div class="grid g4">
        <div class="card kpi hero"><div class="lbl">مبيعات المجموعة</div><div class="val">${money(g.total)}<small>د.أ</small></div>
          <div class="delta" style="color:#93A3BD">${g.vsLastWeek != null ? html`${delta(g.vsLastWeek)} عن نفس اليوم الأسبوع الماضي` : date === today() ? 'اليوم ما زال جارياً' : 'كل الفروع والأنظمة'}</div></div>
        <div class="card kpi"><div class="lbl">${icon('building', 'sm')} فروع المركز</div><div class="val">${money(g.units.filter((u) => u.type === 'branch').reduce((a, u) => a + u.gross, 0))}<small>د.أ</small></div><div class="delta muted">${g.units.filter((u) => u.type === 'branch').length} فروع</div></div>
        <div class="card kpi"><div class="lbl">${icon('link', 'sm')} الأنظمة المرتبطة</div><div class="val">${money(g.units.filter((u) => u.type === 'system').reduce((a, u) => a + u.gross, 0))}<small>د.أ</small></div><div class="delta muted">${L.systems.filter((s) => s.active).length} أنظمة فعّالة</div></div>
        <div class="card kpi"><div class="lbl">${icon('alert', 'sm')} تنبيهات المجموعة</div><div class="val ${g.findings.some((f) => f.level === 'alert') ? 'c-bad' : g.findings.some((f) => f.level === 'warn') ? 'c-warn' : 'c-good'}">${int(g.findings.filter((f) => ['alert', 'warn'].includes(f.level)).length)}</div><div class="delta muted">من المدير العام للمجموعة</div></div>
      </div>

      <div class="grid g2 mt">
        <div class="card"><div class="card-h"><h3>${icon('chart', 'sm')} كل وحدة ${date === today() ? 'اليوم' : ''}</h3></div><div class="card-b col" style="gap:10px">
          ${g.units.map((u) => html`<div class="row" style="gap:10px">
            <span class="ic-box" style="background:${u.color}22;color:${u.color}">${icon(u.type === 'branch' ? 'car' : K[u.kind]?.icon || 'link', 'sm')}</span>
            <div style="width:170px"><b class="small">${u.name}</b><div class="xs muted">${u.type === 'branch' ? `${int(u.cars)} سيارة · ${int(u.orders)} فاتورة` : `${int(u.orders)} طلب`}</div></div>
            <div class="bar grow"><i style="width:${(u.gross / max) * 100}%;background:${u.color}"></i></div>
            <div style="width:110px;text-align:end"><b class="num">${money(u.gross)}</b><div class="xs">${u.vsLastWeek != null ? delta(u.vsLastWeek) : html`<span class="muted">—</span>`}</div></div>
          </div>`)}
        </div></div>
        <div class="card"><div class="card-h"><h3>${icon('crown', 'sm')} تقرير المدير العام للمجموعة</h3></div><div class="card-b col" style="gap:8px">
          ${g.findings.map((f) => html`<div class="alert ${f.level === 'alert' ? 'alert-bad' : f.level === 'warn' ? 'alert-warn' : f.level === 'good' ? 'alert-good' : 'alert-info'}" style="margin:0"><div class="small">${f.text}</div></div>`)}
        </div></div>
      </div>

      <div class="card mt"><div class="card-h"><h3>${icon('link', 'sm')} الأنظمة المرتبطة</h3><span class="grow"></span><span class="xs muted">كل نظام برنامج مستقل بشاشاته وموظفيه — يرسل مبيعاته اليومية هنا</span></div>
        ${L.systems.length ? html`<div class="grid g3 card-b">${L.systems.map((s) => html`<div class="card pad col" style="gap:10px;border-inline-start:4px solid ${s.color};${s.active ? '' : 'opacity:.55'}">
          <div class="row" style="gap:10px">
            <span class="ic-box" style="background:${s.color}22;color:${s.color}">${icon(K[s.kind]?.icon || 'link')}</span>
            <div class="grow"><b>${s.name}</b><div class="xs muted">${K[s.kind]?.label || ''} · حساب ${s.account_code || '—'} · ${state.meta.branches?.find((b) => b.id === s.branch_id)?.name || ''}</div></div>
            <span class="badge ${s.active ? ST[status(s)][0] : ''}">${s.active ? ST[status(s)][1] + (s.health?.ok ? ` · ${s.health.ms}ms` : '') : 'موقوف'}</span>
          </div>
          <div class="grid g2" style="gap:8px">
            <div><div class="xs muted">اليوم</div><b class="num" style="font-size:20px">${money(s.gross)}</b> <small class="muted">د.أ</small><div class="xs muted">${int(s.orders)} طلب${can('costs.view') ? ` · ربح ${money(s.profit)}` : ''}</div></div>
            <div><div class="xs muted">آخر 30 يوم</div><b class="num" style="font-size:20px">${money(s.month.gross)}</b><div class="xs muted">${s.lastSync ? 'آخر مزامنة ' + ago(s.lastSync) : html`<span class="c-warn">لم يرسل بيانات بعد</span>`}</div></div>
          </div>
          ${s.highlights.length ? html`<div class="col" style="gap:4px">${s.highlights.slice(0, 3).map((h) => html`<div class="xs"><span class="badge ${LV[h.level]}" style="font-size:10px">${h.agent || ''}</span> ${h.text}</div>`)}</div>` : ''}
          <div class="row wrap" style="gap:6px">
            ${s.url ? html`<a class="btn sm" href="${s.url}" target="_blank" rel="noopener">${icon('arrow', 'sm')} فتح النظام</a>` : ''}
            ${can('settings.manage') ? html`<button class="btn sm ghost" data-edit="${s.id}">${icon('edit', 'sm')} تعديل</button>
              <button class="btn sm ghost" data-rotate="${s.id}">${icon('key', 'sm')} مفتاح جديد</button>
              <button class="btn sm ghost" data-active="${s.id}" data-on="${s.active ? 0 : 1}">${s.active ? 'إيقاف الربط' : 'تفعيل'}</button>` : ''}
          </div>
        </div>`)}</div>` : html`<div class="card-b">${empty('لا توجد أنظمة مرتبطة بعد — اضغط "ربط نظام جديد"', 'link')}</div>`}
      </div>
      <div class="alert alert-info mt"><span class="ic-box">${icon('info', 'sm')}</span><div class="small">
        <b>كيف يعمل الربط:</b> كل نظام (كافيه، مطعم، محل…) يعمل لوحده بشاشاته وموظفيه، ويرسل ملخص مبيعاته اليومي وملاحظات وكلائه الأذكياء إلى هنا. هنا تُسجَّل مبيعاته في حسابه المحاسبي الخاص وتظهر في تقرير المجموعة.
        <b>شاشة الدخول واحدة:</b> أي موظف يكتب اسمه وكلمة السر في أي نظام يُنقل تلقائياً إلى نظامه.</div></div>`);
  }

  function keyBox(r, name) {
    modal({
      title: `مفتاح ربط ${name}`,
      body: html`<div class="col" style="gap:10px">
        <div class="alert alert-warn" style="margin:0"><div class="small">يظهر المفتاح <b>مرة واحدة فقط</b>. انسخه الآن.</div></div>
        <label class="field"><span>رابط نظام الراشد</span><input class="input" readonly value="${r.hub_url || location.origin}" dir="ltr"></label>
        <label class="field"><span>مفتاح الربط</span><input class="input" readonly value="${r.key}" dir="ltr" id="kk"></label>
        <label class="field"><span>رقم الفرع</span><input class="input" readonly value="${r.branch_id ?? ''}" dir="ltr"></label>
        <button class="btn primary" id="cp">${icon('copy', 'sm')} نسخ المفتاح</button>
        <div class="small muted">في النظام الآخر: <b>الإعدادات ← الربط مع الراشد</b> ← الصق الرابط والمفتاح ورقم الفرع ← حفظ. من تلك اللحظة تصل مبيعاته هنا تلقائياً.</div></div>`,
      onMount: (m) => on(m.el, 'click', '#cp', () => { navigator.clipboard?.writeText(r.key); toast('تم النسخ'); }),
    });
  }

  function editor(s = null) {
    const K = { cafe: 'كافيه', restaurant: 'مطعم', shop: 'محل / متجر', other: 'نظام آخر' };
    const m = modal({
      title: s ? `تعديل ${s.name}` : 'ربط نظام جديد',
      body: html`<form class="form" id="lf">
        <label class="field"><span>اسم النظام</span><input class="input" name="name" required value="${s?.name || ''}" placeholder="مثال: مطعم الراشد — عبدون"></label>
        <label class="field"><span>النوع</span><select class="input" name="kind">${Object.entries(K).map(([k, v]) => html`<option value="${k}" ${s?.kind === k ? 'selected' : ''}>${v}</option>`)}</select></label>
        <label class="field"><span>رابط النظام (اختياري — للفحص وزر الفتح والدخول الموحّد)</span><input class="input" name="url" dir="ltr" value="${s?.url || ''}" placeholder="https://resto.example.com"></label>
        ${s ? '' : html`<label class="field"><span>تُسجَّل مبيعاته في دفاتر فرع</span><select class="input" name="branch_id">${(state.meta.branches || []).map((b) => html`<option value="${b.id}">${b.name}</option>`)}</select></label>`}
      </form>`,
      footer: html`<button class="btn primary" id="save">${s ? 'حفظ' : 'إنشاء الربط'}</button>`,
      onMount: (mm) => on(mm.el, 'click', '#save', async () => {
        const f = Object.fromEntries(new FormData(mm.el.querySelector('#lf')));
        try {
          if (s) { await api(`/linked/${s.id}`, { method: 'PUT', body: f }); toast('تم الحفظ'); m.close(); }
          else { const r = await api('/linked', { method: 'POST', body: f }); m.close(); keyBox(r, f.name); }
          load();
        } catch (err) { errToast(err); }
      }),
    });
  }

  on(el, 'change', '#d', (e) => { date = e.target.value || today(); load(); });
  on(el, 'click', '#check', async (e, b) => { b.disabled = true; await load(true).catch(errToast); toast('تم فحص الاتصال بكل الأنظمة'); });
  on(el, 'click', '#add', () => editor());
  on(el, 'click', '[data-edit]', async (e, b) => { const L = await api('/linked'); editor(L.systems.find((x) => x.id === Number(b.dataset.edit))); });
  on(el, 'click', '[data-rotate]', async (e, b) => {
    if (!(await confirmBox('سيتوقف المفتاح الحالي فوراً ويجب لصق المفتاح الجديد في إعدادات النظام الآخر. متابعة؟', { ok: 'مفتاح جديد', danger: true }))) return;
    try { const r = await api(`/linked/${b.dataset.rotate}/rotate`, { method: 'POST' }); keyBox({ ...r, hub_url: location.origin }, 'جديد'); } catch (err) { errToast(err); }
  });
  on(el, 'click', '[data-active]', async (e, b) => {
    const onv = b.dataset.on === '1';
    if (!onv && !(await confirmBox('إيقاف الربط يوقف استقبال مبيعات هذا النظام فوراً (البيانات السابقة تبقى في الدفاتر). متابعة؟', { ok: 'إيقاف', danger: true }))) return;
    try { await api(`/linked/${b.dataset.active}/active`, { method: 'POST', body: { active: onv } }); load(); } catch (err) { errToast(err); }
  });
  await load(true);
}
