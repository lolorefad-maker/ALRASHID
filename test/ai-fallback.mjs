// With a broken AI key the studio must keep working: Lian falls back to the data templates (and says so),
// Sara falls back to the measured footage, edit commands still work locally. node test/ai-fallback.mjs
process.env.NO_SCHEDULER = '1';
process.env.ALRASHED_AI_KEY = 'invalid-test-key';
for (const k of ['GOOGLE_AI_KEY', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY']) delete process.env[k];
const C = await import('../server/lib/content.js');
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log(`${c ? '✓' : '✗'} ${m}`); };
const t0 = Date.now();
const r = await C.lianPlan(1, { days: 7, dept: 'wash', goal: 'زيادة زبائن المغسلة', areas: 'الرصيفة وعوجان', start: '2027-02-01', withAI: true });
ok(!r.usedAI, `Lian: no AI used (aiError: ${String(r.aiError).slice(0, 80)})`);
ok(r.plan.posts.length === 7, `Lian: still 7 posts from templates (${r.plan.posts.length})`);
ok((r.plan.notes || []).some((n) => /بدون الذكاء/.test(n)), 'Lian: tells the owner it is a template plan');
ok(r.plan.posts.every((p) => p.hook && p.caption && p.shot_list?.length >= 4 && p.script?.length >= 4 && /#الرصيفة|#عوجان/.test(p.hashtags) && p.why), 'Lian: every template post complete (hook, caption, ≥4 shots, script, area tags, why)');
ok(new Set(r.plan.posts.map((p) => p.hook)).size === 7, 'Lian: 7 different hooks');
ok(Date.now() - t0 < 60000, `Lian: answered in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
const plan = { clips: [{ asset_id: 1, in: 0, out: 3 }, { asset_id: 1, in: 4, out: 7 }], captions: [{ t0: 0, t1: 3, text: 'هوك', style: 'hook' }, { t0: 3, t1: 6, text: 'ثاني', style: 'caption' }], brand: { frame: true } };
const e = await C.applyEditCommand({ id: 0, branch_id: 1 }, plan, 'خلي الألوان أدفى');
ok(e.did && e.plan.color.warmth > 0, `edit command without AI: «خلي الألوان أدفى» → ${e.did}`);
const e2 = await C.applyEditCommand({ id: 0, branch_id: 1 }, plan, 'اعمل الفيديو كوميدي أكثر');
ok(!e2.did && e2.error, `edit command the AI would handle → clear message: ${e2.error}`);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
