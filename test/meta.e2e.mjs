// Meta integration against a local stand-in for graph.facebook.com (test/mock-meta.mjs on :4199).
// Server must run with META_GRAPH_BASE=http://localhost:4199 META_POLL_MS=300 (see .claude/launch.json "alrashed").
// Run: node test/mock-meta.mjs &  then  node test/meta.e2e.mjs   — reseed afterwards.
const BASE = process.env.BASE || 'http://localhost:4100', MOCK = 'http://localhost:4199';
let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ''); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function session(username) {
  const r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'Rashed@2026' }) });
  const j = await r.json(); if (!r.ok) throw new Error(j.error);
  const call = async (path, opts = {}) => {
    const isBuf = opts.raw instanceof Uint8Array;
    const res = await fetch(BASE + '/api' + path, { method: opts.method || 'GET', headers: { Authorization: 'Bearer ' + j.token, 'Content-Type': isBuf ? 'application/octet-stream' : 'application/json' }, body: isBuf ? opts.raw : opts.body ? JSON.stringify(opts.body) : undefined });
    const t = await res.text(); let data; try { data = JSON.parse(t); } catch { data = t; }
    return { status: res.status, data };
  };
  return call;
}
const mock = { mode: (m) => fetch(MOCK + '/mode', { method: 'POST', body: JSON.stringify(m) }), log: async () => (await fetch(MOCK + '/log')).json() };
const admin = await session('admin');
const TAG = [...String(Date.now()).slice(-7)].map((d) => 'أبتثجحخدذر'[Number(d)]).join('');
const WORD = ['', 'الصباح', 'الظهر', 'العصر', 'المساء', 'الليل', 'الفجر'];
const fakeMp4 = (n, seed) => { const b = new Uint8Array(n); b.set([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]); for (let i = 12; i < n; i++) b[i] = (i * seed * 31 + seed) & 255; return b; };
const fakeWebm = (n, seed) => { const b = new Uint8Array(n); b.set([0x1a, 0x45, 0xdf, 0xa3]); for (let i = 4; i < n; i++) b[i] = (i * seed * 17) & 255; return b; };
const fakeJpg = (seed) => { const b = new Uint8Array(3000); b.set([0xff, 0xd8, 0xff, 0xe0]); for (let i = 4; i < 3000; i++) b[i] = (i * seed) & 255; return b; };
async function upload(bytes, meta) {
  const init = await admin('/content/upload/init', { method: 'POST', body: { ...meta, size: bytes.length } });
  if (init.status !== 200) return init;
  for (let off = 0; off < bytes.length; off += 50000) { const r = await admin(`/content/upload/${init.data.upload_id}/chunk?offset=${off}`, { method: 'POST', raw: bytes.slice(off, off + 50000) }); if (r.status !== 200) return r; }
  return admin(`/content/upload/${init.data.upload_id}/done`, { method: 'POST', body: { duration: 8 } });
}
let seed = (Date.now() % 50) + 3;
async function approvedPost(i, { platforms = ['facebook', 'instagram'], webm = false } = {}) {
  const start = new Date(Date.now() + 86400000 * (3 + i)).toISOString().slice(0, 10);
  const pl = await admin('/content/plan', { method: 'POST', body: { goal: 'اختبار ميتا ' + TAG + i, days: 1, dept: 'wash', areas: 'عوجان ' + TAG + i, start, ai: false, save: true } });
  const id = pl.data.post_ids[0];
  await admin('/content/posts/' + id, { method: 'PUT', body: { platforms, hook: `هوك اختبار ${TAG} ${WORD[i]}`, caption: `كابشن اختبار ${TAG} ${WORD[i]}` } });
  const raw = await upload(fakeMp4(60000, ++seed), { kind: 'raw', post_id: id, name: 'r.mp4', mime: 'video/mp4' });
  await admin(`/content/posts/${id}/analyze`, { method: 'POST', body: { metrics: { [raw.data.id]: Array.from({ length: 8 }, (_, t) => ({ t, sharp: 0.6, bright: 0.5, motion: 0.2 })) }, frames: [], durations: { [raw.data.id]: 8 } } });
  const fin = webm ? await upload(fakeWebm(70000, ++seed), { kind: 'final', post_id: id, name: 'f.webm', mime: 'video/webm', version: 1 }) : await upload(fakeMp4(70000, ++seed), { kind: 'final', post_id: id, name: 'f.mp4', mime: 'video/mp4', version: 1 });
  await upload(fakeJpg(++seed), { kind: 'cover', post_id: id, name: 'c.jpg', mime: 'image/jpeg', version: 1 });
  const sub = await admin(`/content/posts/${id}/submit`, { method: 'POST', body: {} });
  const now = new Date(Date.now() - 60000); const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const ap = await admin(`/content/posts/${id}/decision`, { method: 'POST', body: { action: 'approve', schedule_at: local } });
  if (fin.status !== 200 || sub.status !== 200 || ap.status !== 200) console.log('   setup:', fin.data, sub.data, ap.data);
  return id;
}
async function waitStatus(id, want, secs = 100) {
  let p; for (let i = 0; i < secs / 2; i++) { p = (await admin('/content/posts/' + id)).data; if (want.includes(p.status)) return p; await sleep(2000); }
  return p;
}

console.log('1) publishing settings');
let r = await admin('/content/settings', { method: 'PUT', body: { publish_mode: 'meta', meta: { page_id: 'PAGE1', ig_user_id: 'IG1', token: 'TEST_TOKEN', api_version: 'v21.0' } } });
ok(r.status === 200, 'Meta mode, page and Instagram account saved');
await admin('/settings/messaging', { method: 'PUT', body: { value: { public_url: BASE } } });

console.log('2) Facebook + Instagram Reel, all good');
await mock.mode({});
const p1 = await approvedPost(1);
let post = await waitStatus(p1, ['published', 'ready_to_publish']);
let log = await mock.log();
ok(post.status === 'published', 'post published automatically at its time', post.publish_error);
const fb = log.find((e) => e.path.endsWith('/PAGE1/videos'));
ok(fb && fb.media?.head === 200 && fb.media?.get === 200 && fb.media.ftyp === 'ftyp' && fb.media.size === 70000, 'Facebook downloaded the exact approved MP4 (HEAD + GET)', fb?.media);
ok(fb && fb.body.description?.includes(TAG) && fb.auth === 'bearer', 'caption + hashtags and the token were sent');
const ig = log.find((e) => e.path.endsWith('/IG1/media'));
ok(ig && ig.body.media_type === 'REELS' && ig.media?.get === 200, 'Instagram container created as a Reel from the same file', ig?.body);
ok(log.some((e) => e.path.includes('/cont_')) && log.some((e) => e.path.endsWith('/IG1/media_publish')), 'waited for processing, then media_publish');
const refs = JSON.parse(post.publish_ref || '{}');
ok(refs.facebook && refs.instagram, 'both post ids saved on the post', refs);

console.log('3) Instagram fails after Facebook went out → retry does not repost Facebook');
await mock.mode({ fail_publish_once: true });
const p2 = await approvedPost(2);
post = await waitStatus(p2, ['published', 'ready_to_publish']);
ok(post.status === 'ready_to_publish' && /facebook/.test(post.publish_error || ''), 'failure shown to the owner, with what already went out', post.publish_error);
ok(JSON.parse(post.publish_ref || '{}').facebook, 'the Facebook id is kept');
r = await admin(`/content/posts/${p2}/retry-publish`, { method: 'POST', body: {} });
ok(r.status === 200, 'owner presses retry');
post = await waitStatus(p2, ['published'], 40);
log = await mock.log();
ok(post.status === 'published', 'published on retry', post.publish_error);
ok(log.filter((e) => e.path.endsWith('/PAGE1/videos')).length === 1, 'Facebook was posted exactly once');

console.log('4) Instagram rejects the file / never finishes');
await mock.mode({ ig_error: true });
const p3 = await approvedPost(3, { platforms: ['instagram'] });
post = await waitStatus(p3, ['published', 'ready_to_publish']);
ok(post.status === 'ready_to_publish' && /إنستغرام/.test(post.publish_error || ''), 'rejection reported, not marked published', post.publish_error);
await mock.mode({ ig_never_ready: true });
r = await admin(`/content/posts/${p3}/retry-publish`, { method: 'POST', body: {} });
post = await waitStatus(p3, ['ready_to_publish'], 60);
log = await mock.log();
ok(post.status === 'ready_to_publish' && !log.some((e) => e.path.endsWith('/media_publish')), 'never publishes an unfinished video', post.publish_error);

console.log('5) WebM final cannot go to Instagram');
await mock.mode({});
const p4 = await approvedPost(4, { platforms: ['instagram'], webm: true });
post = await waitStatus(p4, ['published', 'ready_to_publish']);
log = await mock.log();
ok(post.status === 'ready_to_publish' && /MP4/.test(post.publish_error || '') && !log.length, 'blocked before calling Meta, with a clear reason', post.publish_error);

console.log('6) bad token');
await admin('/content/settings', { method: 'PUT', body: { meta: { token: 'WRONG' } } });
const p5 = await approvedPost(5, { platforms: ['facebook'] });
post = await waitStatus(p5, ['published', 'ready_to_publish']);
ok(post.status === 'ready_to_publish' && /OAuth|token/i.test(post.publish_error || ''), 'expired/wrong token reported to the owner', post.publish_error);
await admin('/content/settings', { method: 'PUT', body: { publish_mode: 'manual', meta: { token: 'TEST_TOKEN' } } });

console.log('7) WhatsApp Business API');
await mock.mode({});
await admin('/settings/messaging', { method: 'PUT', body: { value: { enabled: true, provider: 'whatsapp_cloud', wa_phone_id: 'WAPHONE', wa_token: 'TEST_TOKEN', wa_templates: { manual: 'rashed_general' }, wa_lang: 'ar' } } });
async function msgStatus(id) { for (let i = 0; i < 20; i++) { const m = (await admin('/messages')).data.rows.find((x) => x.id === id); if (m && m.status !== 'queued') return m; await sleep(500); } }
r = await admin('/messages', { method: 'POST', body: { phone: '0791234567', body: 'أهلاً\nسيارتك جاهزة\n\n    شكراً' } });
let m = await msgStatus(r.data.id);
log = await mock.log();
const wa = log.find((e) => e.path.endsWith('/WAPHONE/messages'));
ok(m?.status === 'sent', 'message with a template is sent', m);
ok(wa && wa.body.to === '962791234567' && wa.body.type === 'template' && wa.body.template.name === 'rashed_general', 'sent as the approved template to 9627…', wa?.body);
ok(wa && !/\n/.test(wa.body.template.components[0].parameters[0].text), 'new lines removed (Meta rejects them in template variables)');
await admin('/settings/messaging', { method: 'PUT', body: { value: { wa_templates: {} } } });
await mock.mode({});
r = await admin('/messages', { method: 'POST', body: { phone: '0791234568', body: 'رسالة بدون قالب' } });
m = await msgStatus(r.data.id);
ok(m?.status === 'manual' && /قالب/.test(m.error || '') && !(await mock.log()).length, 'without a template it goes to the manual outbox instead of failing at Meta', m);
await admin('/settings/messaging', { method: 'PUT', body: { value: { provider: 'link', wa_phone_id: '', wa_token: '', public_url: '' } } });

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
