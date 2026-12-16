import { api, html, esc, icon, jod, money, int, pct, delta, fdate, dayName, ftime, plate, stackedBars, barChart, donut, state, PAY, can, today, dept, fdateShort } from '../lib.js';

export default async function (el, _, { setSub }) {
  const d = await api('/dashboard');
  setSub(`${dayName(d.date)} ${fdate(d.date)} — يتحدث تلقائياً كل دقيقة`);
  const depts = state.meta.departments;
  const maxDept = Math.max(1, ...d.depts.map((x) => x.gross));
  const keys = depts.map((x) => ({ key: x.code, label: x.name, color: x.color }));
  const nowH = new Date().getHours();

  // "remind me later" hides the backup warning for 7 days on this device
  const snoozed = Number(localStorage.getItem('bk_snooze') || 0) > Date.now();
  const off = can('backup.manage') && !snoozed ? await api('/backups/offsite').catch(() => null) : null;
  el.innerHTML = String(html`
  ${off && !off.healthy ? html`<div class="alert ${off.demo ? 'alert-info' : 'alert-warn'} mb" data-bkwarn style="display:flex"><span class="ic-box">${icon('alert', 'sm')}</span>
    <div class="grow small">${off.demo
      ? html`<b>نسخة تجريبية:</b> البيانات هنا تجريبية وتُعاد عند كل تشغيل، فما في داعي للنسخ الاحتياطي الآن. عند التشغيل الحقيقي فعّل نسخة خارجية حتى ما تضيع البيانات لو تعطل الجهاز.`
      : html`<b>النسخ الاحتياطي غير آمن:</b> ${off.warning}. الحل: اربط مجلد Google Drive / OneDrive أو حساب تخزين سحابي (R2/S3) — النظام يرفع نسخة مشفرة تلقائياً كل يوم.`}
      <div class="row mt" style="gap:8px"><a class="btn xs primary" href="#/reports?tab=backup">إعداد النسخة الخارجية</a><button class="btn xs ghost" data-bksnooze>ذكّرني بعد أسبوع</button></div></div></div>` : ''}
  <div class="grid g4">
    <div class="card kpi hero">
      <div class="lbl">${icon('wallet', 'sm')} إيرادات اليوم</div>
      <div class="val">${money(d.gross)}<small>د.أ</small></div>
      <div class="delta">${delta(d.vsYesterday)} <span style="color:#93A3BD">عن أمس</span></div>
      <div class="delta">${delta(d.vsLastWeek)} <span style="color:#93A3BD">عن نفس اليوم الأسبوع الماضي</span></div>
    </div>
    ${can('costs.view') ? html`<div class="card kpi">
      <div class="lbl"><span class="ic-box">${icon('trend', 'sm')}</span> صافي الربح التقديري</div>
      <div class="val ${d.net < 0 ? 'c-bad' : ''}">${money(d.net)}<small>د.أ</small></div>
      <div class="delta muted">هامش ${pct(d.margin)} بعد الرواتب والمصاريف</div>
    </div>` : ''}
    <div class="card kpi">
      <div class="lbl"><span class="ic-box">${icon('car', 'sm')}</span> السيارات اليوم</div>
      <div class="val">${int(d.cars)}<small>سيارة</small></div>
      <div class="delta muted">${d.openNow} داخل المركز الآن · أمس ${int(d.carsY)}</div>
    </div>
    <div class="card kpi">
      <div class="lbl"><span class="ic-box">${icon('receipt', 'sm')}</span> الفواتير</div>
      <div class="val">${int(d.invoices)}<small>فاتورة</small></div>
      <div class="delta muted">متوسط الفاتورة ${money(d.avgTicket)} د.أ</div>
    </div>
  </div>

  ${d.targets ? html`<div class="card pad mt"><div class="row wrap" style="gap:18px">
    <b class="small">${icon('trend', 'sm')} هدف اليوم</b>
    ${[['wash', 'زيارات اكتمل فيها الغسيل'], ['other', 'زيارات خدمات أخرى']].map(([k, lb]) => { const t = d.targets[k]; const p = Math.min(100, Math.round((t.done / Math.max(1, t.target)) * 100)); return html`<div class="grow" style="min-width:200px"><div class="row small"><span class="grow">${lb}</span><b class="num">${t.done} / ${t.target}</b></div><div style="height:8px;background:var(--bg-2);border-radius:6px;margin-top:4px;overflow:hidden"><div style="height:100%;width:${p}%;background:${p >= 100 ? 'var(--good)' : 'var(--gold)'}"></div></div></div>`; })}
    <div class="xs muted">${d.targets.both} زيارة في الهدفين معاً (غسيل + خدمة أخرى) · ${d.targets.visits} زيارة مكتملة · ${d.targets.waiting} ما زالت داخل المركز (لا تُعد فقداً للإيراد)</div>
  </div></div>` : ''}
  <div class="dept-strip mt">
    ${d.depts.map((x) => html`<a class="card dept-card" style="--dc:${x.color}" href="#/departments?dept=${x.code}">
      <div class="nm"><span class="dot" style="background:${x.color}"></span>${x.name}</div>
      <div class="v">${money(x.gross)} <small class="muted" style="font-size:12px">د.أ</small></div>
      <div class="mt-s">${raw2(x.gross, maxDept, x.color)}</div>
      <div class="xs muted mt-s">${x.invoices} فاتورة${can('costs.view') ? html` · صافي <b class="${x.net < 0 ? 'c-bad' : 'c-good'}">${money(x.net)}</b>` : ''}</div>
    </a>`)}
  </div>

  ${(d.linked || []).map((x) => html`<a class="card pad row mt" href="#/linked" style="border-inline-start:4px solid ${x.color};gap:14px">
    <span class="ic-box" style="background:${x.color}22;color:${x.color}">${icon({ cafe: 'coffee', restaurant: 'utensils', shop: 'bag' }[x.kind] || 'link')}</span>
    <div class="grow"><b>${x.name} — نظام مرتبط</b><div class="xs muted">${x.lastSync ? 'آخر مزامنة ' + ftime(x.lastSync) : 'لم يرسل بيانات بعد'}${x.highlights[0] ? ' · ' + x.highlights[0].text.slice(0, 70) : ''}</div></div>
    <div class="text-end"><b class="num" style="font-size:20px">${money(x.gross)}</b> <small class="muted">د.أ</small><div class="xs muted">${int(x.orders)} طلب اليوم</div></div></a>`)}

  <div class="grid g3 mt">
    <div class="card span2">
      <div class="card-h"><h3>الإيرادات آخر 14 يوم حسب القسم</h3><span class="grow"></span>
        <div class="legend">${depts.map((x) => html`<span><i class="dot" style="background:${x.color}"></i>${x.name}</span>`)}</div></div>
      <div class="card-b">${stackedBars(d.series.map((s) => ({ label: fdateShort(s.date), values: s.byDept })).reverse(), keys, { height: 220 })}</div>
    </div>
    <div class="card">
      <div class="card-h"><h3>تنبيهات تحتاج انتباهك</h3></div>
      <div class="card-b col">
        ${d.alerts.length ? d.alerts.map((a) => html`<a class="alert alert-${a.level}" href="${a.link}"><span class="ic-box">${icon(a.icon === 'cash' ? 'cash' : a.icon, 'sm')}</span><div class="small">${a.text}</div></a>`) : html`<div class="alert alert-good"><span class="ic-box">${icon('check', 'sm')}</span><div class="small">كل شيء تحت السيطرة اليوم.</div></div>`}
      </div>
    </div>
  </div>

  <div class="grid g3 mt">
    <div class="card">
      <div class="card-h"><h3>حركة السيارات اليوم</h3><span class="grow"></span><span class="badge">الذروة المتوقعة ${d.forecast.peak.from}:00–${d.forecast.peak.to}:00</span></div>
      <div class="card-b">
        ${barChart(d.forecast.hours.map((h) => ({ label: String(h.h), value: d.hourly.find((x) => x.h === h.h)?.n || 0, color: h.h === nowH ? 'var(--gold)' : 'var(--c-electric)' })), { height: 150, showValues: true })}
        <div class="xs muted mt-s">التوقع لنفس اليوم بناءً على آخر ${d.forecast.basedOnDays} أسابيع: ≈${int(d.forecast.expectedCars)} سيارة</div>
      </div>
    </div>
    <div class="card">
      <div class="card-h"><h3>الصندوق وطرق الدفع</h3></div>
      <div class="card-b">
        <div class="row" style="gap:18px">
          ${donut(d.cash.byMethod.filter((m) => m.amount > 0).map((m) => ({ label: PAY[m.method], value: m.amount, color: { cash: '#059669', card: '#2563EB', cliq: '#9333EA', credit: '#D97706' }[m.method] })), { center: money(d.cash.byMethod.reduce((a, m) => a + m.amount, 0), 0) })}
          <div class="col grow small">
            ${d.cash.byMethod.map((m) => html`<div class="row"><span class="dot" style="background:${{ cash: '#059669', card: '#2563EB', cliq: '#9333EA', credit: '#D97706' }[m.method]}"></span><span class="grow">${PAY[m.method]}</span><b class="num">${money(m.amount)}</b></div>`)}
            <div class="hr" style="margin:4px 0"></div>
            <div class="row"><span class="grow muted">النقد المتوقع بالصندوق</span><b class="num">${money(d.cash.expected)}</b></div>
            <div class="row"><span class="grow muted">ذمم على العملاء</span><b class="num c-warn">${money(d.receivables)}</b></div>
          </div>
        </div>
      </div>
    </div>
    <div class="card">
      <div class="card-h"><h3>الكاميرات مقابل الفواتير</h3><span class="grow"></span><a class="btn xs" href="#/cameras">التفاصيل</a></div>
      <div class="card-b">
        <div class="grid g3" style="gap:8px;text-align:center">
          <div class="card pad" style="padding:12px"><div class="xs muted">الكاميرات</div><div class="b" style="font-size:22px">${int(d.camera.entries)}</div></div>
          <div class="card pad" style="padding:12px"><div class="xs muted">الفواتير</div><div class="b" style="font-size:22px">${int(d.camera.invoices)}</div></div>
          <div class="card pad" style="padding:12px;${d.camera.pending ? 'border-color:var(--warn)' : ''}"><div class="xs muted">للمراجعة</div><div class="b ${d.camera.pending ? 'c-warn' : 'c-good'}" style="font-size:22px">${int(d.camera.pending)}</div></div>
        </div>
        <div class="xs muted mt">أي فرق يُراجع ويُبرَّر قبل اعتباره مخالفة.</div>
      </div>
    </div>
  </div>

  <div class="card mt">
    <div class="card-h"><h3>آخر الفواتير</h3><span class="grow"></span>${can('invoices.view_all') ? html`<a class="btn xs" href="#/invoices">كل الفواتير</a>` : ''}</div>
    <div class="card-b" style="padding:6px 0 4px">
      <div class="tbl-wrap"><table class="tbl"><tbody>
        ${d.lastInvoices.map((i) => html`<tr class="click" onclick="location.hash='#/job/${i.id}'"><td>${plate(i.plate)}</td><td class="num muted">${i.number}</td><td class="muted">${ftime(i.issued_at)}</td><td><span class="badge">${PAY[i.payment_method]}</span></td><td class="n b">${money(i.total)} د.أ</td></tr>`)}
      </tbody></table></div>
    </div>
  </div>`);

  el.querySelector('[data-bksnooze]')?.addEventListener('click', () => { localStorage.setItem('bk_snooze', String(Date.now() + 7 * 864e5)); el.querySelector('[data-bkwarn]')?.remove(); });
  clearInterval(window.__dashTimer);
  window.__dashTimer = setInterval(() => { if (location.hash === '' || location.hash === '#/') import('../app.js').then((m) => m.rerender()); else clearInterval(window.__dashTimer); }, 60000);
}

function raw2(v, max, color) {
  return html`<div class="bar"><i style="width:${Math.max(2, (v / max) * 100)}%;background:${color}"></i></div>`;
}
