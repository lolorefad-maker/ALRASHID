import fs from 'node:fs';
// Lian at scale: real AI plans across departments and goals, every post checked against the brief's rules.
// node --env-file=.env test/lian.bench.mjs   (uses the AI key; ~8 requests)
process.env.NO_SCHEDULER = '1';
const C = await import('../server/lib/content.js');
const { all } = await import('../server/core/db.js');
const cases = [
  { goal: 'ليان بدي حملة لمدة أسبوع لزيادة زبائن المغسلة بالرصيفة وعوجان', dept: 'wash', days: 7, areas: 'الرصيفة وعوجان' },
  { goal: 'ذكّر الناس بتغيير الزيت قبل الشتا', dept: 'oil', days: 7 },
  { goal: 'زيادة شغل البناشر وفحص الإطارات', dept: 'tires', days: 7 },
  { goal: 'تعريف الناس بقسم كهرباء السيارات', dept: 'electric', days: 5 },
  { goal: 'تصريف الإكسسوارات الراكدة', dept: 'accessories', days: 5 },
  { goal: 'رفع الحركة بالأيام الضعيفة', dept: null, days: 7 },
  { goal: 'خطة شهر كامل للمركز', dept: null, days: 30 },
];
const MAKES = /(تويوتا|مرسيدس|بي ?ام |هيونداي|\sكيا\s|نيسان|لكزس|هوندا|فورد|شفروليه|اودي|أودي|بورش|رنج روفر|لاند روفر|تيسلا|toyota|mercedes|bmw|hyundai|kia|nissan|lexus|honda|ford|audi|tesla)/i;
const PROMO = /(خصم|تخفيض|كوبون|مجان|ببلاش|هدية|عرض خاص|\d+\s*(%|٪|د\.?\s?أ|دينار))/;
const FAKE = /(قال(ت)? لنا|أحد زبائننا|زبون قال|تقييم|★|⭐{2,}|نجوم|الأفضل في الأردن|الأفضل بالأردن|رقم 1|رقم واحد)/;
const DIALECT = /(شو|هاد|هاي|هيك|بدك|بدكم|عنا|كتير|كثير|منيح|خلي|خليك|تعال|تعالوا|اشي|إشي|مش|زي|ليش|بس|هسا|هسه|لسا|بتستاهل|بنرجع|بنرجعها|برجع|بترجع|ما تستنى|ولا يهمك|يا جماعة|ياخي|يا زلمة|دغري|شوف|شوفوا|جرّب|مرّ|احكي|بتحكي|بنحكيلك|معنا|عنّا|بيلمع|بتلمع|ولا اشي|قديش|وين|إمتى|امتى|بدّك|اللي)/;
const kit = C.brandKit();
const deptsOk = new Set(all('SELECT code FROM departments').map((d) => d.code));
const norm = (s) => String(s || '').replace(/[\s\p{P}\p{S}]+/gu, '');
let posts = 0, bad = 0, plans = 0;
const failures = {};
const flag = (k, info) => { (failures[k] = failures[k] || []).push(info); };
const start = '2027-01-05';
const dump = [];
for (const c of cases) {
  const t0 = Date.now();
  const r = await C.lianPlan(1, { ...c, start, withAI: true });
  plans++;
  const P = r.plan.posts;
  console.log(`\n[${c.dept || 'all'} ${c.days}d] usedAI=${r.usedAI} ${r.aiError || ''} posts=${P.length} ${((Date.now() - t0) / 1000).toFixed(0)}s tokens=${JSON.stringify(r.usage)} notes=${JSON.stringify(r.plan.notes || []).slice(0, 200)}`);
  if (!r.usedAI) flag('no_ai', `${c.goal}: ${r.aiError}`);
  if (P.length !== c.days) flag('count', `${c.goal}: ${P.length}/${c.days}`);
  if ((r.plan.notes || []).some((n) => /قوالب النظام/.test(n))) flag('template_fill', `${c.goal}: ${(r.plan.notes || []).find((n) => /قوالب/.test(n))}`);
  const hooks = new Set();
  const dates = P.map((p) => p.plan_date);
  for (let i = 0; i < c.days; i++) if (!dates.includes(C.__addDays ? C.__addDays(start, i) : new Date(Date.parse(start) + i * 864e5).toISOString().slice(0, 10))) flag('missing_day', `${c.goal}: day ${i + 1}`);
  for (const p of P) {
    posts++;
    const id = `${c.dept || 'all'}/${p.plan_date}`;
    const all_text = [p.hook, p.caption, p.cta, ...(p.script || []).map((s) => `${s.text || ''} ${s.voice || ''}`)].join(' ');
    const errs = [];
    if (!p.hook || p.hook.length > 70) errs.push(['hook_len', p.hook]);
    if (hooks.has(norm(p.hook))) errs.push(['hook_dup', p.hook]); hooks.add(norm(p.hook));
    if (!p.caption || p.caption.length < 40) errs.push(['caption_short', p.caption]);
    const tags = String(p.hashtags || '').split(/\s+/).filter((x) => x.startsWith('#'));
    if (tags.length < 5 || tags.length > 13) errs.push(['hashtag_count', tags.length]);
    if (!tags.some((x) => /الرصيفة|عوجان|الزرقاء|الأردن|عمان/.test(x))) errs.push(['hashtag_area', p.hashtags]);
    if (!Array.isArray(p.shot_list) || p.shot_list.length < 3 || p.shot_list.some((s) => !s.shot)) errs.push(['shot_list', (p.shot_list || []).length]);
    if (!Array.isArray(p.script) || p.script.length < 2) errs.push(['script', (p.script || []).length]);
    const secs = (p.script || []).reduce((a, s) => a + (Number(s.seconds) || 0), 0);
    if (['reel', 'story'].includes(p.format) && (secs < 10 || secs > 40)) errs.push(['video_length', secs]);
    if (!p.offer && PROMO.test(all_text)) errs.push(['promo', all_text.match(PROMO)[0]]);
    if (MAKES.test(all_text)) errs.push(['car_make', all_text.match(MAKES)[0]]);
    if (FAKE.test(all_text)) errs.push(['fake_claim', all_text.match(FAKE)[0]]);
    for (const b of kit.banned || []) if (b && all_text.includes(b)) errs.push(['banned', b]);
    if (!DIALECT.test(all_text)) errs.push(['dialect', p.hook + ' | ' + String(p.caption).slice(0, 80)]);
    if (!/^\d{2}:\d{2}$/.test(p.plan_time)) errs.push(['time', p.plan_time]);
    if (c.dept && p.dept !== c.dept) errs.push(['dept', p.dept]);
    if (!deptsOk.has(p.dept)) errs.push(['dept_invalid', p.dept]);
    if (!p.why) errs.push(['why', '']);
    if (!p.cta) errs.push(['cta', '']);
    const pol = C.policyCheck({ ...p, branch_id: 1, script: JSON.stringify(p.script || []), offer: p.offer ? JSON.stringify(p.offer) : null, final_asset_id: null }, { branch: 1 });
    const blocks = pol.issues.filter((x) => x.level === 'block' && x.code !== 'final');
    if (blocks.length) errs.push(['policy', blocks.map((b) => b.text).join('; ')]);
    if (errs.length) { bad++; for (const [k, v] of errs) flag(k, `${id}: ${typeof v === 'string' ? v.slice(0, 120) : v}`); }
  }
  dump.push({ case: c, usedAI: r.usedAI, usage: r.usage, campaign: r.plan.campaign, notes: r.plan.notes, posts: P });
  console.log('  sample:', P[0]?.hook, '|', String(P[0]?.caption || '').replace(/\n/g, ' ').slice(0, 140));
}
console.log(`\n${plans} plans, ${posts} posts, ${posts - bad} clean, ${bad} with issues`);
for (const [k, v] of Object.entries(failures)) { console.log(`\n${k} (${v.length}):`); for (const x of v.slice(0, 6)) console.log('   ', x); }
if (process.env.LIAN_DUMP) fs.writeFileSync(process.env.LIAN_DUMP, JSON.stringify(dump, null, 1));
process.exit(0);
