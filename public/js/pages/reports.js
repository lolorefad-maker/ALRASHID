// Unlimited export, audit log, backups
import { api, html, icon, $, on, int, can, table, fdt, qs, setQs, today, addDays, rangePicker, bindRange, download, toast, errToast, modal, debounce, esc, state, formData } from '../lib.js';
import { reloadMeta } from '../app.js';

const ACT = { create: ['good', 'إنشاء'], update: ['info', 'تعديل'], delete: ['bad', 'حذف'], void: ['bad', 'إلغاء فاتورة'], issue: ['good', 'إصدار'], login: ['', 'دخول'], login_failed: ['warn', 'دخول فاشل'], adjust: ['warn', 'تسوية مخزون'], payment: ['good', 'دفعة'], export: ['', 'تصدير'], review: ['info', 'مراجعة'], approve: ['good', 'اعتماد'], receive: ['good', 'استلام'], backup: ['', 'نسخ احتياطي'], ai_decision: ['gold', 'قرار ذكي'], einvoice: ['info', 'جوفوترة'], attendance: ['', 'حضور'], cancel: ['warn', 'إلغاء'], simulate: ['', 'محاكاة'], revoke: ['warn', 'إلغاء مفتاح'], download: ['', 'تنزيل'], seed: ['', 'تهيئة'], return: ['warn', 'مرتجع'] };

export default async function (el, _, { setSub }) {
  const TABS = [can('export.data') && ['export', 'تصدير البيانات', 'download'], can('audit.view') && ['audit', 'سجل التدقيق', 'shield'], can('backup.manage') && ['backup', 'النسخ الاحتياطي', 'database']].filter(Boolean);
  let tab = qs().tab || TABS[0][0];
  let from = qs().from || addDays(today(), -6), to = qs().to || today();
  let af = { action: '', q: '' };
  async function load() {
    setQs({ tab, from, to });
    const head = html`<div class="tabs">${TABS.map(([k, l, i]) => html`<a href="javascript:void 0" data-tab="${k}" class="${tab === k ? 'on' : ''}">${icon(i, 'sm')} ${l}</a>`)}</div>`;
    if (tab === 'export') {
      const rows = await api('/export');
      setSub('تصدير كامل لكل البيانات بدون قيود — Excel (CSV) أو JSON');
      el.innerHTML = String(html`${head}
        <div class="card pad mb row wrap"><div class="grow"><b>نطاق التاريخ (للجداول المؤرخة)</b><div class="xs muted">اتركه أو اختر الفترة. الجداول غير المؤرخة تُصدّر كاملة.</div></div>${rangePicker(from, to)}<label class="check"><input type="checkbox" id="allTime"> كل الفترات</label></div>
        <div class="alert alert-good mb"><span class="ic-box">${icon('database', 'sm')}</span><div class="grow small"><b>تصدير شامل:</b> ملف JSON واحد يحتوي جميع الجداول والسجلات — بياناتك ملكك ويمكن نقلها لأي نظام آخر.</div><button class="btn sm primary" data-all>${icon('download', 'sm')} تصدير كل شيء</button></div>
        <div class="grid g3">${rows.map((r) => html`<div class="card pad row"><div class="grow"><b>${r.label}</b><div class="xs muted">${int(r.count)} سجل ${r.dated ? '· حسب التاريخ' : ''}</div></div>
          <button class="btn xs" data-x="${r.key}" data-fmt="csv">Excel</button><button class="btn xs ghost" data-x="${r.key}" data-fmt="json">JSON</button></div>`)}</div>`);
    } else if (tab === 'audit') {
      const p = new URLSearchParams({ from, to, ...Object.fromEntries(Object.entries(af).filter(([, v]) => v)) });
      const rows = await api('/audit?' + p);
      setSub(`${rows.length} عملية مسجلة — لا يمكن تعديل أو حذف السجل`);
      el.innerHTML = String(html`${head}<div class="card pad mb row wrap">${rangePicker(from, to)}
        <select class="input" style="width:170px" id="aa"><option value="">كل العمليات</option>${Object.entries(ACT).map(([k, v]) => html`<option value="${k}" ${af.action === k ? 'selected' : ''}>${v[1]}</option>`)}</select>
        <input class="input" style="width:220px" id="aq" value="${af.q}" placeholder="بحث في الوصف أو السبب"></div>
        <div class="card">${table([
          { label: 'الوقت', render: (r) => html`<span class="small num">${fdt(r.at)}</span>` },
          { label: 'المستخدم', render: (r) => html`<b class="small">${r.user_name || '—'}</b>` },
          { label: 'العملية', render: (r) => html`<span class="badge ${(ACT[r.action] || [''])[0]}">${(ACT[r.action] || [r.action, r.action])[1]}</span>` },
          { label: 'الوصف', render: (r) => html`<span class="small">${r.summary || ''}</span>${r.reason ? html`<div class="xs c-warn">السبب: ${r.reason}</div>` : ''}` },
          { label: 'IP', render: (r) => html`<span class="xs faint ltr">${r.ip || ''}</span>` },
          { label: '', render: (r, i) => (r.before || r.after ? html`<button class="btn xs ghost" data-diff="${r.id}">التفاصيل</button>` : '') },
        ], rows)}</div>`);
      el._audit = rows;
    } else {
      const [rows, off] = await Promise.all([api('/backups'), api('/backups/offsite')]);
      const B = state.meta?.settings?.backup || {};
      setSub('نسخ احتياطي تلقائي يومي مع الاحتفاظ بآخر 30 نسخة');
      el.innerHTML = String(html`${head}
        <div class="card pad mb">
          <div class="row wrap mb"><h3 style="margin:0;font-size:15px" class="grow">${icon('shield', 'sm')} النسخة الخارجية (خارج هذا الجهاز)</h3>
            <span class="badge ${off.healthy ? 'good' : 'bad'}" id="offBadge">${off.healthy ? 'تعمل' : 'غير آمنة'}</span></div>
          ${off.warning ? html`<div class="alert alert-warn mb small"><span class="ic-box">${icon('alert', 'sm')}</span><div class="grow">${off.warning}</div></div>` : ''}
          ${off.last ? html`<div class="small muted mb">آخر محاولة: ${fdt(off.last.at)} — ${off.last.name} ${off.last.encrypted ? '(مشفرة)' : '(غير مشفرة)'} ·
            ${Object.entries(off.last.targets).map(([k, t]) => html`<span class="badge ${t.ok ? 'good' : 'bad'}" title="${t.error || ''}">${k === 's3' ? 'التخزين السحابي' : 'المجلد'} ${t.ok ? '✓' : '✗ ' + (t.error || '')}</span> `)}</div>` : ''}
          ${can('settings.manage') ? html`<form class="form cols2" id="offf">
            <label class="field full"><span>مجلد متزامن مع السحابة (Google Drive / OneDrive / قرص شبكة)</span><input class="input ltr" name="offsite_folder" value="${B.offsite_folder || ''}" placeholder="C:\Users\...\Google Drive\Al-Rashed backups"><small>كل نسخة تُنسخ لهذا المجلد مشفرة، وبرنامج Google Drive / OneDrive يرفعها تلقائياً</small></label>
            <label class="field"><span>تخزين S3 (Cloudflare R2 / Backblaze / AWS) — العنوان</span><input class="input ltr" name="s3_endpoint" value="${B.s3_endpoint || ''}" placeholder="https://<account>.r2.cloudflarestorage.com"></label>
            <label class="field"><span>اسم الحاوية (Bucket)</span><input class="input ltr" name="s3_bucket" value="${B.s3_bucket || ''}"></label>
            <label class="field"><span>المنطقة</span><input class="input ltr" name="s3_region" value="${B.s3_region || 'auto'}"></label>
            <label class="field"><span>Access Key ID</span><input class="input ltr" name="s3_access_key" value="${B.s3_access_key || ''}" autocomplete="off"></label>
            <label class="field"><span>Secret Access Key</span><input class="input ltr" type="password" name="s3_secret_key" placeholder="${B.s3_secret_key_set ? B.s3_secret_key + ' (محفوظ)' : ''}" autocomplete="new-password"></label>
            <label class="field"><span>كلمة سر تشفير النسخ</span><input class="input ltr" type="password" name="encrypt_key" placeholder="${B.encrypt_key_set ? 'محفوظة — اتركها فارغة للإبقاء عليها' : 'اكتب كلمة سر قوية واحفظها في مكان آمن'}" autocomplete="new-password"><small class="c-warn">بدونها لا يمكن استعادة النسخ المشفرة — احفظها خارج النظام</small></label>
          </form>
          <div class="row mt"><button class="btn primary" data-offsave>حفظ</button><button class="btn" data-offtest ${off.configured ? '' : 'disabled'}>${icon('upload', 'sm')} أرسل نسخة الآن وتأكد</button></div>` : ''}
          <div class="xs muted mt">الاستعادة من نسخة مشفرة: <code>node scripts/restore-backup.mjs ملف.db.enc restored.db</code> مع متغير BACKUP_KEY.</div>
        </div>
        <div class="alert alert-info mb"><span class="ic-box">${icon('shield', 'sm')}</span><div class="grow small">يتم أخذ نسخة كاملة من قاعدة البيانات تلقائياً كل 24 ساعة. ننصح بتنزيل نسخة أسبوعياً وحفظها خارج الجهاز (Google Drive / iCloud). كلمات المرور مشفرة (scrypt) ولا تُحفظ نصاً.</div><button class="btn sm primary" data-backup>${icon('plus', 'sm')} نسخة الآن</button></div>
        <div class="card">${table([
          { label: 'الملف', render: (r) => html`<span class="num small">${r.name}</span>` }, { label: 'النوع', render: (r) => html`<span class="badge ${r.name.includes('manual') ? 'info' : ''}">${r.name.includes('manual') ? 'يدوية' : 'تلقائية'}</span>` },
          { label: 'الوقت', render: (r) => fdt(r.at) }, { label: 'الحجم', n: true, render: (r) => (r.size / 1024 / 1024).toFixed(2) + ' MB' },
          { label: '', render: (r) => html`<button class="btn xs" data-dl="${r.name}">${icon('download', 'sm')} تنزيل</button>` },
        ], rows)}</div>
        <div class="card pad mt small muted"><b>الاستعادة:</b> أوقف الخادم، ثم استبدل الملف <code>data/alrashed.db</code> بالنسخة المطلوبة وأعد التشغيل.</div>`);
    }
  }
  on(el, 'click', '[data-tab]', (e, a) => { tab = a.dataset.tab; load(); });
  bindRange(el, (f, t) => { from = f; to = t; load(); });
  on(el, 'click', '[data-x]', (e, b) => {
    const all = $('#allTime', el)?.checked;
    download(`/api/export/${b.dataset.x}?format=${b.dataset.fmt}${all ? '' : `&from=${from}&to=${to}`}`);
  });
  on(el, 'click', '[data-all]', () => download('/api/export/all.json'));
  on(el, 'change', '#aa', (e) => { af.action = e.target.value; load(); });
  on(el, 'input', '#aq', debounce((e) => { af.q = e.target.value; load().then(() => { const i = $('#aq', el); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 400));
  on(el, 'click', '[data-diff]', (e, b) => {
    const r = el._audit.find((x) => x.id == b.dataset.diff);
    modal({ title: r.summary || 'تفاصيل', size: 'wide', body: html`<div class="grid g2"><div><b class="small">قبل</b><pre style="direction:ltr;text-align:left;white-space:pre-wrap;font-size:11.5px;background:var(--bad-soft);padding:10px;border-radius:10px">${JSON.stringify(r.before, null, 2) || '—'}</pre></div>
      <div><b class="small">بعد</b><pre style="direction:ltr;text-align:left;white-space:pre-wrap;font-size:11.5px;background:var(--good-soft);padding:10px;border-radius:10px">${JSON.stringify(r.after, null, 2) || '—'}</pre></div></div>` });
  });
  on(el, 'click', '[data-offsave]', async () => {
    const v = formData($('#offf', el));
    for (const k of ['s3_secret_key', 'encrypt_key']) if (!v[k]) delete v[k];
    try { await api('/settings/backup', { method: 'PUT', body: { value: v } }); await reloadMeta(); toast('تم الحفظ'); load(); } catch (err) { errToast(err); }
  });
  on(el, 'click', '[data-offtest]', async (e, b) => {
    b.disabled = true;
    try { const r = await api('/backups/offsite', { method: 'POST' }); r.ok ? toast('وصلت النسخة للمكان الخارجي ✓') : errToast(new Error('فشل: ' + Object.values(r.targets).map((t) => t.error).filter(Boolean).join(' · '))); load(); } catch (err) { errToast(err); b.disabled = false; }
  });
  on(el, 'click', '[data-backup]', async () => { try { const r = await api('/backups', { method: 'POST' }); toast('تم إنشاء النسخة ' + r.name); load(); } catch (err) { errToast(err); } });
  on(el, 'click', '[data-dl]', (e, b) => download('/api/backups/' + encodeURIComponent(b.dataset.dl)));
  await load();
}
