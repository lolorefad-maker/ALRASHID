// Sara's chat editing commands — Jordanian phrasings → exact plan changes. No server needed: node test/edit-commands.unit.mjs
process.env.NO_SCHEDULER = '1';
const { applyEditCommandLocal } = await import('../server/lib/content.js');
const base = () => ({
  clips: [{ asset_id: 1, in: 0, out: 3, speed: 1, role: 'hook' }, { asset_id: 1, in: 3, out: 6.2, speed: 1, role: 'body' }, { asset_id: 2, in: 1, out: 4.2, speed: 1, role: 'body' }, { asset_id: 2, in: 5, out: 8.2, speed: 1, role: 'body' }, { asset_id: 3, in: 0, out: 3.2, speed: 1, role: 'body' }],
  captions: [{ t0: 0, t1: 3, text: 'HOOK', style: 'hook' }, { t0: 3, t1: 6.2, text: 'C2', style: 'caption' }, { t0: 6.2, t1: 9.4, text: 'C3', style: 'caption' }, { t0: 9.4, t1: 12.6, text: 'C4', style: 'caption' }, { t0: 12.6, t1: 15.8, text: 'C5', style: 'caption' }],
  color: { brightness: 1, contrast: 1.05, saturate: 1.1, warmth: 0 }, caption_style: { size: 64, color: '#fff' }, audio: { original: true, original_volume: 0.9, music_asset_id: 7, music_volume: 0.35 },
  transition: 'cut', transition_ms: 0, brand: { frame: true, logo: true, outro: true }, blur: { plates: true, faces: true }, seconds: 17.8,
});
const dur = (p) => p.clips.reduce((a, c) => a + (c.out - c.in) / c.speed, 0);
const caps = (p) => p.captions.map((c) => c.text).join(',');
let pass = 0, fail = 0;
const LOG = [];
const T = (cmd, check, label) => { const r = applyEditCommandLocal(base(), cmd); let ok = false; try { ok = !!r.did && check(r.plan, r.did); } catch {} LOG.push({ cmd, did: r.did, ok }); if (ok) pass++; else { fail++; console.log('  ✗', cmd, '→', r.did, label || '', JSON.stringify({ n: r.plan.clips.length, d: dur(r.plan).toFixed(1), caps: caps(r.plan), color: r.plan.color, tr: r.plan.transition, size: r.plan.caption_style.size, audio: r.plan.audio })); } };
const N = (cmd) => { const r = applyEditCommandLocal(base(), cmd); LOG.push({ cmd, did: r.did || 'يُترك للذكاء الاصطناعي (صحيح)', ok: !r.did }); if (!r.did) pass++; else { fail++; console.log('  ✗ should be left to the AI:', cmd, '→', r.did); } };

// length
for (const c of ['خليه 10 ثواني', 'خليه ١٠ ثواني', 'بدي ياه 10 ثانية', 'قصره ل 10 ثواني', 'مدة الفيديو 10 ثانية', 'خلي الفيديو عشر ثواني']) T(c, (p) => Math.abs(dur(p) - 10) < 0.6, 'length 10');
T('خليه نص دقيقة', (p, d) => dur(p) <= 16 && /كاف|كل|أطول/.test(d), 'cannot extend: says so');
T('خليه 15 ثانية', (p) => Math.abs(dur(p) - 15) < 0.6);
// remove
for (const [c, gone] of [['شيل اللقطة الثانية', 'C2'], ['احذف ثاني لقطة', 'C2'], ['امسح اللقطة 3', 'C3'], ['شيل المقطع رقم ٤', 'C4'], ['بلاش اللقطة الأخيرة', 'C5'], ['شيل آخر لقطة', 'C5'], ['احذف ثالث مقطع', 'C3']]) T(c, (p) => p.clips.length === 4 && !caps(p).includes(gone) && caps(p).startsWith('HOOK'), 'remove + captions follow their clips');
T('شيل اللقطة الأولى', (p) => p.clips.length === 4 && caps(p).startsWith('HOOK') && p.captions[0].style === 'hook', 'hook text stays first');
// shorten / slow / faster
T('قصر اللقطة الثانية', (p) => p.clips[1].out - p.clips[1].in < 3.2 && p.clips.length === 5);
T('قصّر ثاني لقطة ثانية وحدة', (p) => Math.abs(p.clips[1].out - p.clips[1].in - 2.2) < 0.01);
for (const c of ['خلي اللقطة الثالثة بطيئة', 'سلو موشن عالثالثة', 'بطّئ اللقطة الثالثة', 'بطئ ثالث لقطة']) T(c, (p) => p.clips[2].speed < 1 && p.clips[0].speed === 1);
for (const c of ['خليه أسرع', 'سرّع الإيقاع', 'بدي ياه اسرع شوي']) T(c, (p) => dur(p) < 15.8);
// light / colour
for (const c of ['خليه أفتح', 'ارفع الإضاءة', 'زيد الاضاءة', 'الفيديو معتم ضوّيه']) T(c, (p) => p.color.brightness > 1);
for (const c of ['خليه أغمق', 'خفف الإضاءة', 'نزل الاضاءة', 'الإضاءة قوية كثير']) T(c, (p) => p.color.brightness < 1);
for (const c of ['خلي الألوان أقوى', 'زيد الالوان', 'الوان اكثر حيوية']) T(c, (p) => p.color.saturate > 1.1);
for (const c of ['خلي الألوان أدفى', 'ألوان دافية']) T(c, (p) => p.color.warmth > 0);
T('زيد التباين', (p) => p.color.contrast > 1.05);
// text
for (const c of ['كبر الخط', 'الخط صغير كبره', 'خلي الكتابة أكبر']) T(c, (p) => p.caption_style.size > 64);
for (const c of ['صغر الخط', 'الكتابة كبيرة صغرها']) T(c, (p) => p.caption_style.size < 64);
// audio
for (const c of ['شيل الموسيقى', 'بدون موسيقى', 'بلاش مزيكا']) T(c, (p) => p.audio.music_asset_id == null);
for (const c of ['علي الموسيقى', 'ارفع صوت الموسيقى']) T(c, (p) => p.audio.music_volume > 0.35);
for (const c of ['وطي الموسيقى', 'خفف المزيكا']) T(c, (p) => p.audio.music_volume < 0.35);
for (const c of ['اكتم الصوت', 'شيل صوت الفيديو', 'بدون الصوت الأصلي']) T(c, (p) => p.audio.original === false);
T('ارفع الصوت', (p) => p.audio.original_volume > 0.9);
// transitions / frame / hook
for (const c of ['انتقالات ناعمة', 'حط ترانزشن', 'fade بين اللقطات']) T(c, (p) => p.transition === 'fade');
for (const c of ['بدون انتقالات', 'قص مباشر', 'شيل الانتقالات']) T(c, (p) => p.transition === 'cut' && !p.transition_ms);
for (const c of ['شيل الإطار', 'بدون فريم']) T(c, (p) => p.brand.frame === false);
T('رجع الإطار الذهبي', (p) => p.brand.frame === true);
T('غير الهوك', (p) => p.clips[0].role === 'hook' && p.clips[0].in !== 0 && caps(p).startsWith('HOOK'));
// blur can never be switched off from chat
N('شيل تمويه النمر');
N('اعمل الفيديو كوميدي أكثر');
if (process.env.CMD_DUMP) (await import('node:fs')).writeFileSync(process.env.CMD_DUMP, JSON.stringify(LOG, null, 1));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
