// Shoot tasks (مهام التصوير) — for every employee on the phone: what to film today (shot by shot) and one-tap upload
import { api, html, icon, $, on, fdate, fdt, toast, errToast, empty, state } from '../lib.js';
import { uploadFile } from '../studio-render.js';

export default async function (el, _, { setSub }) {
  async function load() {
    let d;
    try { d = await api('/content/shoot'); } catch (e) { return errToast(e); }
    const depts = state.meta?.departments || [];
    setSub(`${d.posts.length} مهمة تصوير`);
    el.innerHTML = String(html`
      <div class="card pad mb small" style="line-height:1.9">${icon('info', 'sm')} صوّر <b>عمودي</b> (الموبايل واقف)، ثابت، بإضاءة جيدة، 5–10 ثواني لكل لقطة. لا تصوّر وجوه الزبائن بدون إذنهم — لوحات السيارات تُموَّه تلقائياً.</div>
      ${d.posts.length ? '' : empty('لا توجد مهام تصوير الآن 👌', 'camera')}
      ${d.posts.map((p) => html`<div class="card pad mb" data-post="${p.id}">
        <div class="row"><b>${p.title}</b><span class="grow"></span><span class="badge">${fdate(p.shoot_due)}</span></div>
        ${p.hook ? html`<div class="small" style="color:var(--gold);margin:4px 0">الفكرة: «${p.hook}»</div>` : ''}
        ${(p.shot_list.length ? p.shot_list : [{ shot: 'لقطات للخدمة من البداية للنهاية', seconds: 10 }]).map((s, i) => {
          const n = p.uploaded.find((u) => u.shot_ref === s.shot)?.n || 0;
          return html`<div class="row" style="padding:8px 0;border-top:1px dashed var(--line);gap:8px">
            <span style="font-size:20px">${n ? '✅' : '🎬'}</span>
            <div class="grow"><b class="small">${i + 1}. ${s.shot}</b><div class="xs muted">${s.seconds ? s.seconds + ' ث' : ''}${s.angle ? ' · ' + s.angle : ''}${s.who ? ' · ' + s.who : ''}${n ? ` · رُفع ${n}` : ''}</div></div>
            <label class="btn sm primary">${icon('camera', 'sm')} صوّر<input type="file" hidden accept="video/*,image/*" capture="environment" data-shot="${s.shot}"></label>
            <label class="btn sm ghost">${icon('upload', 'sm')}<input type="file" hidden accept="video/*,image/*" multiple data-shot="${s.shot}"></label>
          </div>`; })}
        <div data-prog></div></div>`)}
      <div class="card pad mb"><h3 class="mb" style="font-size:15px">${icon('upload', 'sm')} رفع لقطة حرة (شغل حلو صار عندك؟)</h3>
        <div class="grid g2"><select class="input" id="fd">${depts.map((x) => html`<option value="${x.code}">${x.name}</option>`)}</select><input class="input" id="fn" placeholder="ملاحظة: شو باللقطة؟"></div>
        <label class="btn primary" style="margin-top:8px">${icon('camera', 'sm')} صوّر / اختر ملفات<input type="file" hidden accept="video/*,image/*" multiple id="free"></label><div id="freeProg"></div></div>
      ${d.mine.length ? html`<div class="card pad"><h3 class="mb" style="font-size:14px">رفعاتي آخر يومين</h3>${d.mine.map((a) => html`<div class="xs" style="padding:3px 0">✓ ${a.original_name || a.media} ${a.shot_ref ? '— ' + a.shot_ref : ''} · ${fdt(a.created_at)} · ${(a.size / 1048576).toFixed(1)}MB</div>`)}</div>` : ''}`);
  }
  async function send(files, meta, box) {
    for (const f of files) {
      const row = document.createElement('div'); row.className = 'small'; box.appendChild(row);
      const bar = (x) => (row.innerHTML = String(html`<div class="row" style="gap:8px"><span class="grow">${f.name}</span><b>${Math.round(x * 100)}%</b></div><div style="height:6px;background:var(--line);border-radius:4px"><div style="height:6px;width:${Math.round(x * 100)}%;background:var(--gold);border-radius:4px"></div></div>`));
      bar(0);
      try { await uploadFile(f, meta, bar); row.innerHTML = `✅ ${f.name}`; }
      catch (e) { row.innerHTML = `❌ ${f.name}: ${e.message}`; row.style.color = 'var(--bad)'; }
    }
  }
  on(el, 'change', 'input[data-shot]', async (e, inp) => {
    const card = inp.closest('[data-post]');
    await send([...inp.files], { kind: 'raw', post_id: Number(card.dataset.post), shot_ref: inp.dataset.shot }, $('[data-prog]', card));
    toast('وصلت اللقطات لسارة 👌'); load();
  });
  on(el, 'change', '#free', async (e, inp) => {
    await send([...inp.files], { kind: 'raw', dept: $('#fd', el).value, notes: $('#fn', el).value }, $('#freeProg', el));
    toast('تم الرفع'); load();
  });
  load();
}
