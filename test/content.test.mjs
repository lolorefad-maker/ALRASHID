// Content Studio end-to-end (Lian → staff shoot → Sara → Lian → owner approval → schedule → publish → stats → learning).
// Run with the server up on demo data: `node test/content.test.mjs`  (≈ 1–2 minutes: waits for the publisher job)
const BASE = process.env.BASE || 'http://localhost:4100';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };
async function session(username, password = 'Rashed@2026') {
  const r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
  const j = await r.json();
  if (!r.ok) throw new Error(username + ': ' + j.error);
  const call = async (path, opts = {}) => {
    const isBuf = opts.raw instanceof Uint8Array;
    const res = await fetch(BASE + '/api' + path, { method: opts.method || 'GET', headers: { Authorization: 'Bearer ' + j.token, 'Content-Type': isBuf ? 'application/octet-stream' : 'application/json', ...(opts.headers || {}) }, body: isBuf ? opts.raw : opts.body ? JSON.stringify(opts.body) : undefined });
    const t = await res.text(); let data; try { data = JSON.parse(t); } catch { data = t; }
    return { status: res.status, data, headers: res.headers };
  };
  call.token = j.token;
  return call;
}
const admin = await session('admin'), manager = await session('manager'), cashier = await session('cashier');

// small fake media files with real magic bytes (the server never decodes them)
const fakeMp4 = (n = 30000, seed = 1) => { const b = new Uint8Array(n); b.set([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]); for (let i = 12; i < n; i++) b[i] = (i * seed * 31) & 255; return b; };
const fakeJpg = (n = 4000) => { const b = new Uint8Array(n); b.set([0xff, 0xd8, 0xff, 0xe0]); for (let i = 4; i < n; i++) b[i] = (i * 7) & 255; return b; };
async function upload(sess, bytes, meta) {
  const init = await sess('/content/upload/init', { method: 'POST', body: { ...meta, size: bytes.length } });
  if (init.status !== 200) return init;
  const CH = 12000; // several pieces to exercise the chunking
  for (let off = 0; off < bytes.length; off += CH) {
    const r = await sess(`/content/upload/${init.data.upload_id}/chunk?offset=${off}`, { method: 'POST', raw: bytes.slice(off, off + CH) });
    if (r.status !== 200) return r;
  }
  return sess(`/content/upload/${init.data.upload_id}/done`, { method: 'POST', body: { duration: meta.duration || null } });
}

console.log('1) Lian builds a week campaign from the data');
const start = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
const RUN = [...String(Date.now()).slice(-6)].map((d) => 'أبتثجحخدذرزس'[Number(d)]).join('');
const SEED = 7 + (Date.now() % 97);
const goal = 'حملة لمدة أسبوع لزيادة زبائن المغسلة بالرصيفة وعوجان';
let r = await admin('/content/plan', { method: 'POST', body: { goal, days: 7, dept: 'wash', areas: 'الرصيفة وعوجان ' + RUN, start, ai: false } });
ok(r.status === 200 && r.data.plan.posts.length === 7, 'preview: 7 posts (one per day)');
ok(r.data.plan.posts.every((p) => p.hook && p.shot_list.length && p.caption && p.hashtags.includes('#عوجان')), 'each post has hook, shot list, caption and area hashtags');
ok(!r.data.plan.posts.some((p) => /\d+\s*(%|د\.أ|دينار)|خصم/.test(p.caption + p.hook)), 'no invented prices or discounts in the plan');
r = await admin('/content/plan', { method: 'POST', body: { goal, days: 7, dept: 'wash', areas: 'الرصيفة وعوجان ' + RUN, start, ai: false, save: true, channel: 'instagram' } });
ok(r.status === 200 && r.data.campaign_id && r.data.post_ids.length === 7, 'plan saved as a campaign with 7 posts');
const campId = r.data.campaign_id, postId = r.data.post_ids[0];
ok((await cashier('/content/plan', { method: 'POST', body: { goal: 'x', days: 1 } })).status === 403, 'staff cannot create plans');

console.log('2) staff see the shoot task and upload from the phone');
const shoot = await cashier('/content/shoot');
const task = shoot.data.posts?.find((p) => p.id === postId);
ok(shoot.status === 200 && task && task.shot_list.length >= 3, 'cashier sees today’s shoot task with the shot list');
let up = await upload(cashier, fakeMp4(30000, 1), { kind: 'raw', post_id: postId, name: 'foam.mp4', mime: 'video/mp4', shot_ref: task.shot_list[0].shot, duration: 8 });
ok(up.status === 200 && up.data.media === 'video' && up.data.size === 30000, 'video uploaded in pieces and stored');
const raw1 = up.data.id;
up = await upload(cashier, fakeMp4(26000, 3), { kind: 'raw', post_id: postId, name: 'shine.mp4', mime: 'video/mp4', shot_ref: task.shot_list[1].shot, duration: 6 });
const raw2 = up.data.id;
up = await upload(cashier, fakeJpg(), { kind: 'raw', post_id: postId, name: 'after.jpg', mime: 'image/jpeg' });
ok(up.status === 200 && up.data.media === 'image', 'photo uploaded');
ok((await upload(cashier, fakeJpg(), { kind: 'raw', post_id: postId, name: 'x.mp4', mime: 'video/mp4' })).status === 400, 'file whose content does not match its type is refused');
ok((await upload(cashier, fakeMp4(), { kind: 'final', post_id: postId, name: 'f.mp4', mime: 'video/mp4' })).status === 403, 'staff cannot upload a "final" version');
ok((await upload(admin, fakeMp4(5000), { kind: 'music', name: 'm.mp3', mime: 'audio/mpeg' })).status === 400, 'music without a licence source is refused');
const file = await fetch(`${BASE}/api/content/assets/${raw1}/file`, { headers: { Authorization: 'Bearer ' + cashier.token, Range: 'bytes=0-99' } });
ok(file.status === 206 && (await file.arrayBuffer()).byteLength === 100, 'video streams with range requests (seeking)');
let post = (await admin('/content/posts/' + postId)).data;
ok(post.status === 'editing' && post.assets.filter((a) => a.kind === 'raw').length === 3, 'post moved to editing once footage arrived');

console.log('3) Sara: footage analysis → edit plans → commands');
const metrics = {
  [raw1]: Array.from({ length: 8 }, (_, t) => ({ t, sharp: t === 0 ? 0.05 : 0.6, bright: 0.5, motion: t === 7 ? 0.9 : 0.15 })),
  [raw2]: Array.from({ length: 6 }, (_, t) => ({ t, sharp: 0.55, bright: t < 2 ? 0.05 : 0.6, motion: 0.1 })),
};
r = await admin(`/content/posts/${postId}/analyze`, { method: 'POST', body: { metrics, frames: [], durations: { [raw1]: 8, [raw2]: 6 } } });
ok(r.status === 200 && r.data.versions.length === 3, 'three versions (main / calm / short)');
const main = r.data.versions[0];
const usesBlurry = main.clips.some((c) => c.asset_id === raw1 && c.in < 1);
const usesDark = main.clips.some((c) => c.asset_id === raw2 && c.in < 2);
ok(main.clips.length >= 2 && !usesBlurry && !usesDark, 'blurry / dark / shaky seconds are cut out');
ok(main.captions[0]?.style === 'hook' && main.captions[0].text === post.hook, 'the planned hook is the opening caption');
ok(main.blur.plates === true && main.brand.frame === true, 'plate blur and gold frame on by default');
ok(r.data.versions[2].seconds <= 17.5, 'short version ≈ 15 s');
r = await admin(`/content/posts/${postId}/edit-command`, { method: 'POST', body: { text: 'كبر الخط' } });
ok(r.data.ok && r.data.plan.caption_style.size === main.caption_style.size + 10, 'command «كبر الخط» applied');
r = await admin(`/content/posts/${postId}/edit-command`, { method: 'POST', body: { text: 'انتقالات ناعمة دايماً' } });
ok(r.data.ok && r.data.plan.transition === 'fade', 'command «انتقالات ناعمة» applied');
ok((await admin('/content/memory')).data.some((m) => m.kind === 'edit_pref'), '«دايماً» saved as a lasting editing preference');
const nClips = r.data.plan.clips.length;
r = await admin(`/content/posts/${postId}/edit-command`, { method: 'POST', body: { text: 'شيل اللقطة الأخيرة' } });
ok(r.data.ok && r.data.plan.clips.length === nClips - 1, 'command «شيل اللقطة الأخيرة» applied');
const plan = r.data.plan;
ok((await manager(`/content/posts/${postId}/edit-plan`, { method: 'PUT', body: { plan: { ...plan, blur: { ...plan.blur, plates: false } } } })).status === 403, 'only the owner may switch plate blur off');

console.log('4) final version → policy checks → approval');
up = await upload(admin, fakeMp4(40000, SEED), { kind: 'final', post_id: postId, name: 'final.mp4', mime: 'video/mp4', version: 1 });
ok(up.status === 200, 'rendered final uploaded');
await upload(admin, fakeJpg(), { kind: 'cover', post_id: postId, name: 'cover.jpg', mime: 'image/jpeg', version: 1 });
post = (await admin('/content/posts/' + postId)).data;
ok(post.status === 'review' && post.final_asset_id === up.data.id && post.cover_asset_id, 'post in review with final + cover');
await admin('/content/posts/' + postId, { method: 'PUT', body: { caption: post.caption + '\nخصم 30% هالأسبوع بس!' } });
r = await admin(`/content/posts/${postId}/submit`, { method: 'POST', body: {} });
ok(r.status === 400 && /خصم|سعر/.test(r.data.error), 'invented discount blocks submission');
await admin('/content/posts/' + postId, { method: 'PUT', body: { caption: post.caption } });
r = await admin(`/content/posts/${postId}/submit`, { method: 'POST', body: {} });
ok(r.status === 200, 'clean post submitted for approval'); if (r.status !== 200) console.log(r.data);
ok((await manager(`/content/posts/${postId}/decision`, { method: 'POST', body: { action: 'approve' } })).status === 403, 'manager cannot approve publishing');
const ap = (await admin('/content/approvals')).data.find((x) => x.id === postId);
ok(ap && ap.final?.url && ap.policy_now.ok, 'owner sees it in the approval queue with the video');
r = await admin(`/content/posts/${postId}/decision`, { method: 'POST', body: { action: 'changes', note: 'الهوك بدي ياه أقوى وأقصر' } });
ok(r.status === 200, 'owner asks for changes');
ok((await admin('/content/memory')).data.some((m) => m.kind === 'owner_feedback' && m.text.includes('أقوى')), 'the note is kept in the team memory');
await admin('/content/posts/' + postId, { method: 'PUT', body: { hook: 'شوف الفرق بـ 30 ثانية 👀✨' } });
ok((await admin(`/content/posts/${postId}/submit`, { method: 'POST', body: {} })).status === 200, 're-submitted after the edit');
const now = new Date(Date.now() - 60000); const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
r = await admin(`/content/posts/${postId}/decision`, { method: 'POST', body: { action: 'approve', schedule_at: local } });
ok(r.status === 200, 'owner approves and schedules');
post = (await admin('/content/posts/' + postId)).data;
ok(post.status === 'scheduled' && post.approved_by && post.media_link, 'scheduled; signed media link ready for Meta');
const pub = await fetch(post.media_link.replace(/^https?:\/\/[^/]+/, BASE));
ok(pub.status === 200, 'signed link serves the approved file');
ok((await fetch(BASE + '/api/public/content/' + raw1 + '.forged')).status === 404, 'a forged link is refused');

console.log('5) publish at the scheduled time, no duplicates');
let ready = false;
for (let i = 0; i < 16 && !ready; i++) { await new Promise((res) => setTimeout(res, 5000)); ready = (await admin('/content/posts/' + postId)).data.status === 'ready_to_publish'; }
ok(ready, 'the scheduler turned it into «جاهز للنشر الآن» at its time (manual mode)');
r = await admin(`/content/posts/${postId}/published`, { method: 'POST', body: { url: 'https://www.instagram.com/p/TEST123/' } });
ok(r.status === 200, 'marked published with its link');
ok((await admin(`/content/posts/${postId}/published`, { method: 'POST', body: {} })).status === 400, 'cannot be published twice');
// a copy of the same content cannot be scheduled again
const copyId = (await admin('/content/posts', { method: 'POST', body: { title: 'نسخة', format: 'reel' } })).data.id;
await admin('/content/posts/' + copyId, { method: 'PUT', body: { hook: post.hook, caption: post.caption } });
const pol = (await admin('/content/posts/' + copyId)).data.policy_now;
ok(pol.issues.some((i) => i.code === 'duplicate'), 'same hook + caption is flagged as a duplicate');
await admin('/content/posts/' + copyId, { method: 'DELETE' });

console.log('6) stats → why it worked → memory; costs & campaign results');
r = await admin(`/content/posts/${postId}/stats`, { method: 'POST', body: { platform: 'instagram', reach: 5400, views: 9100, likes: 410, comments: 38, shares: 52, saves: 61, messages: 9 } });
ok(r.status === 200, 'stats saved');
const perf = (await admin('/content/performance')).data;
ok(perf.posts.some((p) => p.id === postId && p.er > 0), 'performance shows reach and engagement rate');
const camp = (await admin('/content/campaigns')).data.find((c) => c.id === campId);
ok(camp && camp.results && 'cac' in camp.results && camp.published === 1, 'campaign shows results (new customers, revenue, CAC, ROAS)');
await admin(`/content/campaigns/${campId}`, { method: 'PUT', body: { paid_budget: 40 } });
ok((await manager(`/content/campaigns/${campId}/paid`, { method: 'POST', body: { action: 'approve' } })).status === 403, 'paid budget needs the owner');
ok((await admin(`/content/campaigns/${campId}/paid`, { method: 'POST', body: { action: 'reject' } })).status === 200, 'owner decides on the paid budget');
const costs = (await admin('/content/costs')).data;
ok(costs.log.some((e) => e.post_title && e.action === 'decision_approve'), 'every step is in the log');
const rep = (await admin('/content/report?period=week')).data;
ok(rep.text.includes('نُشر'), 'Lian’s weekly report');

console.log('7) virtual office');
const office = (await admin('/ai/office')).data;
ok(office.reports.layan.content && office.reports.sara.content, 'Lian and Sara report the studio pipeline daily');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
