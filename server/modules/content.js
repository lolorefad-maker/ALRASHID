// Al-Rashed Content Studio routes: shoot tasks & uploads (staff), Lian's plans/campaigns, Sara's analysis/edit plans,
// owner approval (mobile friendly), schedule & publish (manual or Meta Graph API), per-post stats, cost & edit log, memory.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { all, one, val, run, insert, update, nowLocal, today, addDays, getSetting, setSetting, round3, parseJSON } from '../core/db.js';
import { bad, notFound, forbidden, num, str, send } from '../core/http.js';
import { perm, audit, can, canBranch } from '../core/auth.js';
import { publicUrl } from '../lib/messaging.js';
import { addJob } from '../lib/scheduler.js';
import { llmAvailable, complete } from '../lib/llm.js';
import {
  MEDIA_DIR, STATUSES, FORMATS, PLATFORMS, SIZES, brandKit, contentSettings, saveBrandKit, saveContentSettings, logEvent, postCost, remember, memoryFor,
  marketContext, activeOffers, bestTimes, policyCheck, fingerprint, lianPlan, savePlan, saraAnalyze, buildEditPlan, applyEditCommand,
  performance, campaignResults, pipeline,
} from '../lib/content.js';

const MIME_OK = {
  'image/jpeg': ['image', '.jpg'], 'image/png': ['image', '.png'], 'image/webp': ['image', '.webp'],
  'video/mp4': ['video', '.mp4'], 'video/quicktime': ['video', '.mov'], 'video/webm': ['video', '.webm'], 'video/3gpp': ['video', '.3gp'],
  'audio/mpeg': ['audio', '.mp3'], 'audio/mp4': ['audio', '.m4a'], 'audio/x-m4a': ['audio', '.m4a'], 'audio/wav': ['audio', '.wav'], 'audio/ogg': ['audio', '.ogg'],
};
const KINDS = ['raw', 'final', 'cover', 'music', 'logo', 'brand'];
const MAX_FILE = 600 * 1024 * 1024, CHUNK = 12 * 1024 * 1024;
const uploads = new Map(); // upload id → { file, size, got, meta, user, branch, at }

const secret = () => { let s = getSetting('content_secret'); if (!s) { s = crypto.randomBytes(24).toString('hex'); setSetting('content_secret', s); } return s; };
export const mediaToken = (id) => `${id}.${crypto.createHmac('sha256', secret()).update('media:' + id).digest('base64url').slice(0, 32)}`;
const tokenId = (t) => { const [id, sig] = String(t).split('.'); return sig && mediaToken(Number(id)) === t ? Number(id) : null; };

const POST_FIELDS = ['title', 'dept', 'format', 'plan_date', 'plan_time', 'hook', 'caption', 'hashtags', 'cta', 'campaign_id'];
const getPost = (id, ctx) => {
  const p = one('SELECT * FROM content_posts WHERE id = ?', [id]);
  if (!p || (ctx.branch && p.branch_id !== ctx.branch)) throw notFound('البوست غير موجود');
  return p;
};
const touch = (id, patch) => update('content_posts', id, { ...patch, updated_at: nowLocal() });
const view = (p) => ({
  ...p, platforms: parseJSON(p.platforms, []), hook_alts: parseJSON(p.hook_alts, []), script: parseJSON(p.script, []), shot_list: parseJSON(p.shot_list, []),
  offer: parseJSON(p.offer, null), edit_plan: parseJSON(p.edit_plan, null), analysis: parseJSON(p.analysis, null), policy: parseJSON(p.policy, null),
  status_label: STATUSES[p.status] || p.status,
});
const assetView = (a) => a && ({ ...a, analysis: parseJSON(a.analysis, null), url: `/api/content/assets/${a.id}/file` });

function streamFile(ctx, file, mime) {
  const { req, res } = ctx;
  const st = fs.statSync(file);
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  const head = { 'Content-Type': mime || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' };
  if (range) {
    const start = range[1] ? Number(range[1]) : Math.max(0, st.size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
    if (start >= st.size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
    res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
    fs.createReadStream(file, { start, end }).pipe(res);
  } else {
    res.writeHead(200, { ...head, 'Content-Length': st.size });
    fs.createReadStream(file).pipe(res);
  }
}

// ---------------- publishing ----------------
// META_GRAPH_BASE lets tests point at a local mock; ignored in production
export const graphBase = () => (process.env.NODE_ENV !== 'production' && process.env.META_GRAPH_BASE) || 'https://graph.facebook.com';
async function graph(cfg, pathq, params) {
  const r = await fetch(`${graphBase()}/${cfg.meta.api_version || 'v21.0'}/${pathq}`, {
    method: params ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.meta.token },
    body: params ? JSON.stringify(params) : undefined, signal: AbortSignal.timeout(60000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error?.message || 'HTTP ' + r.status);
  return j;
}
async function publishMeta(p, cfg, refs = {}) {
  const asset = one('SELECT * FROM content_assets WHERE id = ?', [p.final_asset_id]);
  if (!asset) throw new Error('لا يوجد ملف نهائي');
  if (/^https?:\/\/(localhost|127\.|\[::1\])/.test(publicUrl()) && !process.env.META_GRAPH_BASE) throw new Error('رابط النظام العام غير مضبوط (public_url) — ميتا لا تستطيع تحميل الفيديو من localhost');
  const url = publicUrl('/api/public/content/' + mediaToken(asset.id));
  const caption = [p.caption, p.hashtags].filter(Boolean).join('\n\n');
  const plats = parseJSON(p.platforms, []);
  if (plats.includes('instagram') && cfg.meta.ig_user_id && asset.media === 'video' && !/mp4|quicktime/.test(asset.mime || '')) throw new Error('إنستغرام يقبل فيديو MP4 فقط — أعد التصدير من متصفح Chrome أو Edge');
  // a platform already published in an earlier attempt is never posted again
  if (plats.includes('facebook') && cfg.meta.page_id && !refs.facebook) {
    const r = asset.media === 'video' ? await graph(cfg, `${cfg.meta.page_id}/videos`, { file_url: url, description: caption }) : await graph(cfg, `${cfg.meta.page_id}/photos`, { url, caption });
    refs.facebook = r.post_id || r.id;
  }
  if (plats.includes('instagram') && cfg.meta.ig_user_id && !refs.instagram) {
    const body = asset.media === 'video' ? { media_type: p.format === 'story' ? 'STORIES' : 'REELS', video_url: url, caption } : { ...(p.format === 'story' ? { media_type: 'STORIES' } : {}), image_url: url, caption };
    const c = await graph(cfg, `${cfg.meta.ig_user_id}/media`, body);
    let ready = false;
    for (let i = 0; i < 40; i++) { // a video container needs processing first (up to ~3 minutes)
      const s = await graph(cfg, `${c.id}?fields=status_code,status`);
      if (s.status_code === 'FINISHED') { ready = true; break; }
      if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new Error('إنستغرام رفض الملف' + (s.status ? ': ' + s.status : ''));
      await new Promise((r) => setTimeout(r, Number(process.env.META_POLL_MS) || 5000));
    }
    if (!ready) throw new Error('إنستغرام لم ينتهِ من معالجة الفيديو — سيُعاد المحاولة يدوياً');
    refs.instagram = (await graph(cfg, `${cfg.meta.ig_user_id}/media_publish`, { creation_id: c.id })).id;
  }
  return refs;
}

let publishing = false;
export async function runPublisher(now = new Date()) {
  if (publishing) return 0;
  publishing = true;
  let n = 0;
  try {
    const cfg = contentSettings();
    const stamp = nowLocal(now);
    for (const p of all(`SELECT * FROM content_posts WHERE status = 'scheduled' AND scheduled_at <= ? AND approved_by IS NOT NULL ORDER BY scheduled_at LIMIT 10`, [stamp])) {
      // claim it atomically: a post can never be published twice
      const next = cfg.publish_mode === 'meta' && cfg.meta.token ? 'publishing' : 'ready_to_publish';
      if (!run(`UPDATE content_posts SET status = ?, updated_at = ? WHERE id = ? AND status = 'scheduled'`, [next, stamp, p.id]).changes) continue;
      const pol = policyCheck(p);
      if (pol.issues.some((i) => i.code === 'duplicate' || i.code === 'duplicate_file')) {
        touch(p.id, { status: 'changes', publish_error: 'أوقف النشر: محتوى مكرر' });
        logEvent({ post_id: p.id, branch_id: p.branch_id, actor: 'system', action: 'publish_blocked', note: 'محتوى مكرر' });
        continue;
      }
      if (next === 'ready_to_publish') {
        logEvent({ post_id: p.id, branch_id: p.branch_id, actor: 'system', action: 'ready', note: 'حان موعد النشر — جاهز للنشر اليدوي' });
        n++; continue;
      }
      const refs = parseJSON(p.publish_ref, {}) || {};
      try {
        await publishMeta(p, cfg, refs);
        touch(p.id, { status: 'published', published_at: nowLocal(), publish_ref: JSON.stringify(refs), publish_error: null });
        logEvent({ post_id: p.id, branch_id: p.branch_id, actor: 'system', action: 'published', note: 'نُشر تلقائياً', data: refs });
        n++;
      } catch (e) {
        touch(p.id, { status: 'ready_to_publish', publish_ref: JSON.stringify(refs), publish_error: String(e.message).slice(0, 300) + (Object.keys(refs).length ? ' (نُشر على: ' + Object.keys(refs).join('، ') + ')' : '') });
        logEvent({ post_id: p.id, branch_id: p.branch_id, actor: 'system', action: 'publish_failed', note: e.message });
      }
    }
  } finally { publishing = false; }
  return n;
}
// not awaited: an Instagram video can take minutes to process and must not hold the other jobs
addJob('content_publish', 'minute', (now) => { runPublisher(now).catch((e) => console.warn('[content]', e.message)); return 'started'; });

// ---------------- reports ----------------
export function contentReport(branch, period = 'week') {
  const to = today(), from = addDays(to, period === 'month' ? -29 : period === 'day' ? 0 : -6);
  const perf = performance(branch, { from, to });
  const pipe = pipeline(branch);
  const lines = [];
  const pub = perf.posts.length;
  lines.push(`نُشر ${pub} بوست من ${from} إلى ${to}.`);
  const best = perf.posts.filter((p) => p.verdict === 'ناجح').slice(0, 3), worst = perf.posts.filter((p) => p.verdict === 'ضعيف').slice(0, 3);
  if (best.length) lines.push('الأنجح: ' + best.map((p) => `«${p.title}» (${p.reach} وصول، تفاعل ${p.er}%${p.why.length ? ' — ' + p.why.join('، ') : ''})`).join(' | '));
  if (worst.length) lines.push('الأضعف: ' + worst.map((p) => `«${p.title}» (${p.why.join('، ') || 'وصول أقل من المعتاد'})`).join(' | '));
  if (pub && !perf.posts.some((p) => p.has_stats)) lines.push('لم تُدخل أرقام الأداء بعد — أدخلها من تبويب «الأداء» حتى أقدر أحلل.');
  if (pipe.awaiting) lines.push(`${pipe.awaiting} بوست بانتظار موافقتك.`);
  if (pipe.overdue_shoots) lines.push(`${pipe.overdue_shoots} تصوير متأخر عن موعده.`);
  const cost = round3(val(`SELECT COALESCE(SUM(cost),0) FROM content_events WHERE branch_id = ? AND date(created_at) BETWEEN ? AND ?`, [branch, from, to]) || 0);
  lines.push(`تكلفة الإنتاج المسجلة: ${cost} د.أ.`);
  const camps = all(`SELECT * FROM content_campaigns WHERE branch_id = ? AND start_date <= ? AND COALESCE(end_date, start_date) >= ?`, [branch, to, from]);
  for (const c of camps) { const r = campaignResults(c); lines.push(`حملة «${c.name}»: ${r.new_customers} زبون جديد من القناة، إيراد ${r.revenue} د.أ${r.cac != null ? `، CAC ${r.cac} د.أ` : ''}${r.roas != null ? `، ROAS ${r.roas}x` : ''}.`); }
  return { period, from, to, text: lines.join('\n'), performance: perf, pipeline: pipe, campaigns: camps.map((c) => ({ id: c.id, name: c.name, ...campaignResults(c) })) };
}

export default function contentRoutes(r) {
  const MANAGE = perm('content.manage', 'marketing.approve');

  r.get('/api/content/meta', perm('content.manage', 'marketing.approve', 'content.upload'), (ctx) => {
    const cfg = contentSettings();
    return {
      statuses: STATUSES, formats: FORMATS, platforms: PLATFORMS, sizes: SIZES, brand: brandKit(),
      settings: { ...cfg, meta: { ...cfg.meta, token: cfg.meta.token ? '••••' + cfg.meta.token.slice(-4) : '' } },
      ai: llmAvailable(), best_times: bestTimes(ctx.branch), pipeline: pipeline(ctx.branch),
      departments: all('SELECT code, name FROM departments WHERE active = 1 ORDER BY sort'), offers: activeOffers(ctx.branch),
      can: { manage: can(ctx.user, 'content.manage'), approve: can(ctx.user, 'marketing.approve'), settings: can(ctx.user, 'settings.manage') },
    };
  });

  // ---- posts ----
  r.get('/api/content/posts', MANAGE, (ctx) => {
    const q = ctx.query, w = ['p.branch_id = ?'], a = [ctx.branch];
    if (q.status) { const s = String(q.status).split(',').filter((x) => STATUSES[x]); if (s.length) { w.push(`p.status IN (${s.map(() => '?').join(',')})`); a.push(...s); } }
    if (q.campaign) { w.push('p.campaign_id = ?'); a.push(Number(q.campaign)); }
    if (q.from) { w.push('COALESCE(date(p.scheduled_at), p.plan_date) >= ?'); a.push(q.from); }
    if (q.to) { w.push('COALESCE(date(p.scheduled_at), p.plan_date) <= ?'); a.push(q.to); }
    return all(`SELECT p.id, p.title, p.dept, p.format, p.status, p.plan_date, p.plan_time, p.scheduled_at, p.published_at, p.hook, p.campaign_id, p.version, p.final_asset_id, p.cover_asset_id, p.external_url, p.publish_error,
                c.name campaign_name, (SELECT COUNT(*) FROM content_assets x WHERE x.post_id = p.id AND x.kind = 'raw') raw_count,
                (SELECT COALESCE(SUM(cost),0) FROM content_events e WHERE e.post_id = p.id) cost
                FROM content_posts p LEFT JOIN content_campaigns c ON c.id = p.campaign_id WHERE ${w.join(' AND ')}
                ORDER BY COALESCE(p.scheduled_at, p.plan_date || ' ' || COALESCE(p.plan_time,'')) LIMIT 500`, a).map((p) => ({ ...p, status_label: STATUSES[p.status], cost: round3(p.cost) }));
  });
  r.get('/api/content/posts/:id', MANAGE, (ctx) => {
    const p = getPost(ctx.params.id, ctx);
    return {
      ...view(p), cost: postCost(p.id), policy_now: policyCheck(p),
      assets: all('SELECT * FROM content_assets WHERE post_id = ? ORDER BY kind, id', [p.id]).map(assetView),
      events: all(`SELECT e.*, u.name user_name FROM content_events e LEFT JOIN users u ON u.id = e.user_id WHERE e.post_id = ? ORDER BY e.id DESC LIMIT 200`, [p.id]),
      stats: all('SELECT * FROM content_stats WHERE post_id = ?', [p.id]),
      campaign: p.campaign_id ? one('SELECT id, name, goal FROM content_campaigns WHERE id = ?', [p.campaign_id]) : null,
      media_link: p.final_asset_id && ['approved', 'scheduled', 'ready_to_publish', 'published'].includes(p.status) ? publicUrl('/api/public/content/' + mediaToken(p.final_asset_id)) : null,
    };
  });
  r.post('/api/content/posts', perm('content.manage'), (ctx) => {
    const b = ctx.body;
    if (!str(b.title, 140)) throw bad('عنوان البوست مطلوب');
    const id = insert('content_posts', {
      branch_id: ctx.branch, title: str(b.title, 140), dept: str(b.dept, 20), format: FORMATS[b.format] ? b.format : 'reel', status: b.shoot === false ? 'idea' : 'shooting',
      platforms: JSON.stringify((b.platforms || brandKit().default_platforms).filter((x) => PLATFORMS[x])), plan_date: b.plan_date || addDays(today(), 2), plan_time: b.plan_time || '20:00',
      hook: str(b.hook, 300), caption: str(b.caption, 2200), hashtags: str(b.hashtags, 500), shot_list: JSON.stringify(b.shot_list || []), script: JSON.stringify(b.script || []),
      shoot_due: b.shoot_due || today(), campaign_id: b.campaign_id || null, created_by: ctx.user.id,
    });
    logEvent({ post_id: id, branch_id: ctx.branch, user_id: ctx.user.id, action: 'created', note: str(b.title, 140) });
    return { id };
  });
  r.put('/api/content/posts/:id', perm('content.manage'), (ctx) => {
    const p = getPost(ctx.params.id, ctx);
    if (p.status === 'published') throw bad('البوست منشور — لا يمكن تعديله');
    const b = ctx.body, patch = {};
    for (const k of POST_FIELDS) if (b[k] !== undefined) patch[k] = typeof b[k] === 'string' ? b[k].slice(0, k === 'caption' ? 2200 : 500) : b[k];
    if (b.format && !FORMATS[b.format]) throw bad('صيغة غير معروفة');
    for (const k of ['script', 'shot_list', 'hook_alts']) if (b[k] !== undefined) patch[k] = JSON.stringify(b[k] || []);
    if (b.platforms) patch.platforms = JSON.stringify(b.platforms.filter((x) => PLATFORMS[x]));
    if (b.offer_ref !== undefined) patch.offer = b.offer_ref ? JSON.stringify(activeOffers(ctx.branch).find((o) => o.ref === b.offer_ref) || null) : null;
    if (b.status && ['idea', 'shooting', 'editing', 'review', 'archived'].includes(b.status)) patch.status = b.status;
    // any change to an approved post needs a new approval
    const changed = ['hook', 'caption', 'hashtags', 'cta', 'offer', 'format', 'platforms'].some((k) => patch[k] !== undefined && patch[k] !== p[k]);
    if (changed && ['approved', 'scheduled', 'ready_to_publish', 'awaiting_approval'].includes(p.status)) Object.assign(patch, { status: 'review', approved_by: null, approved_at: null, scheduled_at: null });
    touch(p.id, patch);
    const np = one('SELECT * FROM content_posts WHERE id = ?', [p.id]);
    run('UPDATE content_posts SET fingerprint = ? WHERE id = ?', [fingerprint(np), p.id]);
    logEvent({ post_id: p.id, branch_id: p.branch_id, user_id: ctx.user.id, action: 'edited', note: Object.keys(patch).join('، '), data: { before: Object.fromEntries(Object.keys(patch).map((k) => [k, p[k]])) } });
    return view(one('SELECT * FROM content_posts WHERE id = ?', [p.id]));
  });
  r.delete('/api/content/posts/:id', perm('content.manage'), (ctx) => {
    const p = getPost(ctx.params.id, ctx);
    if (['published', 'scheduled'].includes(p.status)) throw bad('لا يمكن حذف بوست منشور أو مجدول — ألغِ الجدولة أولاً');
    touch(p.id, { status: 'archived' });
    logEvent({ post_id: p.id, branch_id: p.branch_id, user_id: ctx.user.id, action: 'archived' });
    return { ok: true };
  });

  // ---- Lian: plans & campaigns ----
  r.post('/api/content/plan', perm('content.manage'), async (ctx) => {
    const b = ctx.body;
    const start = /^\d{4}-\d{2}-\d{2}$/.test(b.start || '') ? b.start : addDays(today(), 1);
    const res = await lianPlan(ctx.branch, { days: num(b.days, 7), start, goal: str(b.goal, 300) || '', dept: str(b.dept, 20), areas: str(b.areas, 120) || '', perDay: num(b.per_day, 1), userId: ctx.user.id, withAI: b.ai !== false });
    if (!b.save) {
      logEvent({ branch_id: ctx.branch, actor: 'lian', user_id: ctx.user.id, action: 'plan_preview', note: b.goal, usage: res.usage, model: res.model });
      return res;
    }
    const saved = savePlan(ctx.branch, res.plan, { userId: ctx.user.id, areas: b.areas || '', dept: b.dept || null, start, days: b.days, channel: b.channel || null });
    logEvent({ campaign_id: saved.campaign_id, branch_id: ctx.branch, actor: 'lian', user_id: ctx.user.id, action: 'plan_saved', note: `${saved.post_ids.length} بوست`, usage: res.usage, model: res.model });
    audit(ctx, 'create', 'content_campaign', saved.campaign_id, { summary: `خطة محتوى: ${res.plan.campaign?.name || ''} (${saved.post_ids.length} بوست)` });
    return { ...res, ...saved };
  });
  r.get('/api/content/campaigns', MANAGE, (ctx) => all('SELECT * FROM content_campaigns WHERE branch_id = ? ORDER BY id DESC LIMIT 100', [ctx.branch]).map((c) => ({
    ...c, kpis: parseJSON(c.kpis, {}), paid_plan: parseJSON(c.paid_plan, null), brief: parseJSON(c.brief, {}), results: campaignResults(c),
    posts: val('SELECT COUNT(*) FROM content_posts WHERE campaign_id = ?', [c.id]), published: val(`SELECT COUNT(*) FROM content_posts WHERE campaign_id = ? AND status = 'published'`, [c.id]),
  })));
  r.put('/api/content/campaigns/:id', perm('content.manage'), (ctx) => {
    const c = one('SELECT * FROM content_campaigns WHERE id = ? AND branch_id = ?', [ctx.params.id, ctx.branch]);
    if (!c) throw notFound();
    const b = ctx.body, patch = {};
    for (const k of ['name', 'goal', 'areas', 'audience', 'channel', 'promo_code', 'status']) if (b[k] !== undefined) patch[k] = str(b[k], 300);
    if (b.paid_budget !== undefined) { patch.paid_budget = Math.max(0, num(b.paid_budget)); patch.paid_status = patch.paid_budget ? 'suggested' : 'none'; }
    update('content_campaigns', c.id, patch);
    return { ok: true };
  });
  // paid campaigns: the system never spends — the owner approves the plan, the team runs it in Ads Manager, spend is entered back
  r.post('/api/content/campaigns/:id/paid', perm('marketing.approve'), (ctx) => {
    const c = one('SELECT * FROM content_campaigns WHERE id = ? AND branch_id = ?', [ctx.params.id, ctx.branch]);
    if (!c) throw notFound();
    const action = ctx.body.action;
    if (!['approve', 'reject'].includes(action)) throw bad('إجراء غير معروف');
    update('content_campaigns', c.id, { paid_status: action === 'approve' ? 'approved' : 'rejected', approved_by: ctx.user.id, approved_at: nowLocal(), ...(ctx.body.budget != null ? { paid_budget: Math.max(0, num(ctx.body.budget)) } : {}) });
    audit(ctx, action, 'content_paid', c.id, { summary: `${action === 'approve' ? 'اعتماد' : 'رفض'} ميزانية إعلان ${ctx.body.budget ?? c.paid_budget} د.أ — ${c.name}` });
    logEvent({ campaign_id: c.id, branch_id: c.branch_id, user_id: ctx.user.id, action: 'paid_' + action, note: String(ctx.body.budget ?? c.paid_budget) });
    return { ok: true };
  });
  r.post('/api/content/campaigns/:id/approve', perm('marketing.approve'), (ctx) => {
    const c = one('SELECT * FROM content_campaigns WHERE id = ? AND branch_id = ?', [ctx.params.id, ctx.branch]);
    if (!c) throw notFound();
    update('content_campaigns', c.id, { status: 'active', approved_by: ctx.user.id, approved_at: nowLocal() });
    audit(ctx, 'approve', 'content_campaign', c.id, { summary: `اعتماد خطة الحملة «${c.name}» (التصوير يبدأ؛ كل بوست يحتاج موافقة قبل النشر)` });
    return { ok: true };
  });

  // ---- staff: shoot tasks (mobile) ----
  r.get('/api/content/shoot', perm('content.upload', 'content.manage'), (ctx) => {
    const posts = all(`SELECT id, title, dept, format, hook, shot_list, script, shoot_due, plan_date, status FROM content_posts
                       WHERE branch_id = ? AND status IN ('shooting','editing','changes') AND shoot_due <= ? ORDER BY shoot_due, plan_date LIMIT 30`, [ctx.branch, addDays(today(), 3)]);
    const mine = all(`SELECT id, post_id, media, original_name, shot_ref, created_at, size FROM content_assets WHERE uploaded_by = ? AND kind = 'raw' AND created_at >= ? ORDER BY id DESC LIMIT 50`, [ctx.user.id, addDays(today(), -2)]);
    return { posts: posts.map((p) => ({ ...p, shot_list: parseJSON(p.shot_list, []), script: parseJSON(p.script, []), uploaded: all('SELECT shot_ref, COUNT(*) n FROM content_assets WHERE post_id = ? AND kind = \'raw\' GROUP BY shot_ref', [p.id]) })), mine };
  });

  // ---- chunked uploads (phones send big videos in 12 MB pieces) ----
  r.post('/api/content/upload/init', perm('content.upload', 'content.manage'), (ctx) => {
    const b = ctx.body;
    const kind = KINDS.includes(b.kind) ? b.kind : 'raw';
    if (kind !== 'raw' && !can(ctx.user, 'content.manage')) throw forbidden('رفع الملفات النهائية والموسيقى والشعار لفريق التسويق فقط');
    const t = MIME_OK[b.mime];
    if (!t) throw bad('نوع الملف غير مدعوم — صور JPG/PNG أو فيديو MP4/MOV/WEBM أو صوت MP3/M4A/WAV');
    if (kind === 'music' && t[0] !== 'audio') throw bad('ملف الموسيقى يجب أن يكون صوتاً');
    if (kind === 'music' && !str(b.licence, 200)) throw bad('حدد مصدر ترخيص الموسيقى (مكتبة مرخصة / مشتراة) — لا نستخدم موسيقى بدون ترخيص');
    const size = Math.round(num(b.size));
    if (!(size > 0) || size > MAX_FILE) throw bad('حجم الملف غير مسموح (الحد 600 ميجا)');
    if (b.post_id) getPost(b.post_id, ctx);
    const id = crypto.randomBytes(12).toString('hex');
    const file = path.join(MEDIA_DIR, `${Date.now()}_${id}${t[1]}`);
    fs.writeFileSync(file, '');
    uploads.set(id, { file, size, got: 0, media: t[0], user: ctx.user.id, branch: ctx.branch, at: Date.now(), hash: crypto.createHash('sha256'),
      meta: { kind, mime: b.mime, post_id: b.post_id || null, original_name: str(b.name, 160), dept: str(b.dept, 20), shot_ref: str(b.shot_ref, 160), notes: str(b.notes, 500), licence: str(b.licence, 200), version: b.version ? Math.round(num(b.version)) : null } });
    return { upload_id: id, chunk: CHUNK };
  });
  r.post('/api/content/upload/:uid/chunk', perm('content.upload', 'content.manage'), (ctx) => {
    const u = uploads.get(ctx.params.uid);
    if (!u || u.user !== ctx.user.id) throw notFound('جلسة الرفع غير موجودة');
    const off = Math.round(num(ctx.query.offset, -1));
    // the phone resent a piece we already have (its reply was lost on a weak network): accept and move on
    if (off >= 0 && off < u.got && off + (ctx.rawBody?.length || 0) <= u.got) { u.at = Date.now(); return { received: u.got }; }
    if (off !== u.got) throw bad(`ترتيب الأجزاء غير صحيح (المتوقع ${u.got})`, { expected: u.got });
    const buf = ctx.rawBody || Buffer.alloc(0);
    if (!buf.length || buf.length > CHUNK || u.got + buf.length > u.size) throw bad('جزء غير صالح');
    fs.appendFileSync(u.file, buf);
    u.hash.update(buf); u.got += buf.length; u.at = Date.now();
    return { received: u.got };
  });
  // where an interrupted upload stands, so the phone can continue from there
  r.get('/api/content/upload/:uid', perm('content.upload', 'content.manage'), (ctx) => {
    const u = uploads.get(ctx.params.uid);
    if (!u || u.user !== ctx.user.id) throw notFound('جلسة الرفع انتهت — ابدأ الرفع من جديد');
    return { received: u.got, size: u.size };
  });
  r.post('/api/content/upload/:uid/done', perm('content.upload', 'content.manage'), (ctx) => {
    const u = uploads.get(ctx.params.uid);
    if (!u || u.user !== ctx.user.id) throw notFound('جلسة الرفع غير موجودة');
    if (u.got !== u.size) throw bad('الملف لم يكتمل');
    uploads.delete(ctx.params.uid);
    // magic bytes: the declared type must match the content
    const head = Buffer.alloc(16); const fd = fs.openSync(u.file, 'r'); fs.readSync(fd, head, 0, 16, 0); fs.closeSync(fd);
    const hex = head.toString('hex'), asc = head.toString('latin1');
    const okMagic = u.media === 'image' ? /^ffd8ff|^89504e47|^52494646/.test(hex) : u.media === 'video' ? asc.slice(4, 8) === 'ftyp' || hex.startsWith('1a45dfa3') : /^494433|^fff|^52494646|^4f676753/.test(hex) || asc.slice(4, 8) === 'ftyp';
    if (!okMagic) { fs.rmSync(u.file, { force: true }); throw bad('محتوى الملف لا يطابق نوعه'); }
    const b = ctx.body;
    const sha = u.hash.digest('hex');
    const id = insert('content_assets', {
      branch_id: u.branch, post_id: u.meta.post_id, kind: u.meta.kind, media: u.media, file: path.basename(u.file), original_name: u.meta.original_name, mime: u.meta.mime, size: u.size, sha256: sha,
      duration: b.duration ? round3(num(b.duration)) : null, width: b.width ? Math.round(num(b.width)) : null, height: b.height ? Math.round(num(b.height)) : null,
      dept: u.meta.dept, shot_ref: u.meta.shot_ref, notes: u.meta.notes, licence: u.meta.licence, version: u.meta.version, uploaded_by: ctx.user.id,
    });
    if (u.meta.post_id) {
      const p = one('SELECT * FROM content_posts WHERE id = ?', [u.meta.post_id]);
      if (u.meta.kind === 'raw' && ['idea', 'script', 'shooting'].includes(p.status)) touch(p.id, { status: 'editing' });
      if (u.meta.kind === 'final') {
        const patch = { final_asset_id: id, version: u.meta.version || (p.version || 0) + 1 };
        if (!['approved', 'scheduled', 'published'].includes(p.status)) patch.status = 'review';
        else Object.assign(patch, { status: 'review', approved_by: null, approved_at: null, scheduled_at: null }); // a new cut needs a new approval
        touch(p.id, patch);
      }
      if (u.meta.kind === 'cover') touch(p.id, { cover_asset_id: id });
      logEvent({ post_id: p.id, branch_id: p.branch_id, actor: u.meta.kind === 'final' ? 'sara' : 'user', user_id: ctx.user.id, action: 'upload_' + u.meta.kind, note: `${u.meta.original_name || ''} ${(u.size / 1048576).toFixed(1)}MB` });
    }
    return assetView(one('SELECT * FROM content_assets WHERE id = ?', [id]));
  });
  addJob('content_uploads_gc', 'minute', () => { for (const [k, u] of uploads) if (Date.now() - u.at > 3600e3) { fs.rmSync(u.file, { force: true }); uploads.delete(k); } });

  r.get('/api/content/assets', MANAGE, (ctx) => {
    const k = KINDS.includes(ctx.query.kind) ? ctx.query.kind : null;
    return all(`SELECT a.*, u.name uploader, p.title post_title FROM content_assets a LEFT JOIN users u ON u.id = a.uploaded_by LEFT JOIN content_posts p ON p.id = a.post_id
                WHERE a.branch_id = ? ${k ? 'AND a.kind = ?' : ''} ${ctx.query.post ? 'AND a.post_id = ' + Number(ctx.query.post) : ''} ORDER BY a.id DESC LIMIT 300`, k ? [ctx.branch, k] : [ctx.branch]).map(assetView);
  });
  r.get('/api/content/assets/:id/file', perm('content.upload', 'content.manage', 'marketing.approve'), (ctx) => {
    const a = one('SELECT * FROM content_assets WHERE id = ?', [ctx.params.id]);
    // <video>/<img> requests carry no branch header → check the user may see that branch instead
    if (!a || !canBranch(ctx.user, a.branch_id)) throw notFound();
    if (!can(ctx.user, 'content.manage') && !can(ctx.user, 'marketing.approve') && a.uploaded_by !== ctx.user.id && !['logo', 'music'].includes(a.kind)) throw forbidden();
    const file = path.join(MEDIA_DIR, a.file);
    if (!fs.existsSync(file)) throw notFound('الملف غير موجود');
    streamFile(ctx, file, a.mime);
  });
  r.put('/api/content/assets/:id', perm('content.manage'), (ctx) => {
    const a = one('SELECT * FROM content_assets WHERE id = ? AND branch_id = ?', [ctx.params.id, ctx.branch]);
    if (!a) throw notFound();
    const b = ctx.body, patch = {};
    for (const k of ['notes', 'shot_ref', 'licence', 'dept']) if (b[k] !== undefined) patch[k] = str(b[k], 300);
    if (b.post_id !== undefined) { if (b.post_id) getPost(b.post_id, ctx); patch.post_id = b.post_id || null; }
    if (b.duration) patch.duration = round3(num(b.duration));
    update('content_assets', a.id, patch);
    return { ok: true };
  });
  r.delete('/api/content/assets/:id', perm('content.upload', 'content.manage'), (ctx) => {
    const a = one('SELECT * FROM content_assets WHERE id = ? AND branch_id = ?', [ctx.params.id, ctx.branch]);
    if (!a) throw notFound();
    if (!can(ctx.user, 'content.manage') && !(a.uploaded_by === ctx.user.id && a.kind === 'raw')) throw forbidden();
    if (one(`SELECT id FROM content_posts WHERE (final_asset_id = ? OR cover_asset_id = ?) AND status IN ('approved','scheduled','ready_to_publish','published')`, [a.id, a.id])) throw bad('الملف مستخدم في بوست معتمد/منشور');
    fs.rmSync(path.join(MEDIA_DIR, a.file), { force: true });
    run('DELETE FROM content_assets WHERE id = ?', [a.id]);
    if (a.post_id) logEvent({ post_id: a.post_id, branch_id: a.branch_id, user_id: ctx.user.id, action: 'asset_deleted', note: a.original_name });
    return { ok: true };
  });
  // the final file for Meta's servers (they fetch by URL): only approved content, unguessable signed link
  r.get('/api/public/content/:token', (ctx) => {
    const id = tokenId(ctx.params.token);
    const a = id && one('SELECT * FROM content_assets WHERE id = ?', [id]);
    if (!a || !one(`SELECT id FROM content_posts WHERE final_asset_id = ? AND approved_by IS NOT NULL AND status IN ('approved','scheduled','publishing','ready_to_publish','published')`, [a.id])) throw notFound();
    streamFile(ctx, path.join(MEDIA_DIR, a.file), a.mime);
  });

  // ---- Sara: analysis, edit plans, commands ----
  r.post('/api/content/posts/:id/analyze', perm('content.manage'), async (ctx) => {
    const p = getPost(ctx.params.id, ctx);
    const frames = (ctx.body.frames || []).filter((f) => f && typeof f.data === 'string' && f.data.length < 160000 && /^[A-Za-z0-9+/=]+$/.test(f.data)).slice(0, 40);
    for (const [id, d] of Object.entries(ctx.body.durations || {})) run('UPDATE content_assets SET duration = ? WHERE id = ? AND post_id = ?', [round3(num(d)), Number(id), p.id]);
    const { analysis, usage, model } = await saraAnalyze(p, frames, ctx.body.metrics || {});
    const fresh = one('SELECT * FROM content_posts WHERE id = ?', [p.id]);
    const versions = ['main', 'calm', 'short'].map((v) => buildEditPlan(fresh, analysis, { variant: v }));
    if (!versions[0].clips.length) throw bad('لا توجد لقطات صالحة — ارفع لقطات أوضح وأثبت');
    for (const a of analysis.assets) run('UPDATE content_assets SET analysis = ? WHERE id = ?', [JSON.stringify(a), a.asset_id]);
    touch(p.id, { analysis: JSON.stringify(analysis), edit_plan: JSON.stringify(versions[0]), status: ['shooting', 'idea', 'script', 'changes'].includes(p.status) ? 'editing' : p.status });
    logEvent({ post_id: p.id, branch_id: p.branch_id, actor: 'sara', user_id: ctx.user.id, action: 'analyzed', note: `${analysis.assets.length} ملف، ${versions[0].clips.length} لقطة مختارة${analysis.usedAI ? ' (AI)' : ''}`, usage, model });
    return { analysis, versions };
  });
  r.put('/api/content/posts/:id/edit-plan', perm('content.manage'), (ctx) => {
    const p = getPost(ctx.params.id, ctx);
    const plan = ctx.body.plan;
    if (!plan?.clips?.length) throw bad('خطة المونتاج فارغة');
    if (contentSettings().require_blur && plan.blur?.plates === false && !can(ctx.user, 'marketing.approve')) throw forbidden('إطفاء تمويه اللوحات يحتاج صاحب المشروع');
    touch(p.id, { edit_plan: JSON.stringify(plan) });
    logEvent({ post_id: p.id, branch_id: p.branch_id, actor: 'user', user_id: ctx.user.id, action: 'edit_plan', note: ctx.body.note || `نسخة ${plan.variant || ''}` });
    return { ok: true };
  });
  r.post('/api/content/posts/:id/edit-command', perm('content.manage', 'marketing.approve'), async (ctx) => {
    const p = getPost(ctx.params.id, ctx);
    const text = str(ctx.body.text, 400);
    if (!text) throw bad('اكتب التعديل المطلوب');
    const plan = parseJSON(p.edit_plan, null);
    if (!plan) throw bad('لا توجد خطة مونتاج بعد — خلّي سارة تحلل اللقطات أولاً');
    const r2 = await applyEditCommand(p, plan, text);
    if (!r2.did) return { ok: false, error: r2.error || 'لم أفهم الأمر' };
    touch(p.id, { edit_plan: JSON.stringify(r2.plan) });
    logEvent({ post_id: p.id, branch_id: p.branch_id, actor: 'sara', user_id: ctx.user.id, action: 'edit_command', note: `${text} → ${r2.did}`, usage: r2.usage, model: r2.model });
    // remember lasting preferences ("دايماً", "كل مرة", "من هلأ")
    if (/(دايماً|دائماً|دايما|كل مرة|من هلأ|من الآن|بعد هيك)/.test(text)) remember(p.branch_id, 'sara', 'edit_pref', text, { post_id: p.id, weight: 2 });
    return { ok: true, did: r2.did, plan: r2.plan };
  });

  // ---- Lian: copy review (caption, hashtags, CTA) ----
  r.post('/api/content/posts/:id/lian-review', perm('content.manage'), async (ctx) => {
    const p = getPost(ctx.params.id, ctx);
    const kit = brandKit();
    const offers = activeOffers(p.branch_id);
    if (!llmAvailable()) { const pol = policyCheck(p); return { caption: p.caption, hashtags: p.hashtags, notes: ['الراشد AI غير مفعّل — راجعت القواعد فقط'], policy: pol }; }
    const r2 = await complete({
      json: true, maxTokens: 2000, quiet: true,
      system: `أنتِ ليان (تسويق ${kit.name}). راجعي الكابشن والهاشتاقات قبل عرضها على صاحب المشروع. ${kit.tone}. ممنوع أي سعر/خصم غير موجود في offers حرفياً، ممنوع: ${kit.banned.join('، ')}. 6–12 هاشتاق تشمل ${kit.base_hashtags.join(' ')}. أجيبي JSON: {"caption":"","hashtags":"","cta":"","notes":[""]}`,
      messages: [{ role: 'user', content: `العنوان: ${p.title}\nالهوك: ${p.hook}\nالكابشن الحالي: ${p.caption}\nالهاشتاقات: ${p.hashtags}\noffers: ${JSON.stringify(offers)}\nالعرض المرتبط: ${p.offer || 'لا يوجد'}\nذاكرة: ${memoryFor(p.branch_id, 10).map((m) => m.text).join(' | ')}` }],
    });
    const j = parseJSON(String(r2.text).replace(/^```(json)?|```$/g, '').trim(), {}) || {};
    logEvent({ post_id: p.id, branch_id: p.branch_id, actor: 'lian', user_id: ctx.user.id, action: 'copy_review', note: (j.notes || []).join(' | '), usage: r2.usage, model: r2.model });
    const draft = { ...p, caption: j.caption || p.caption, hashtags: j.hashtags || p.hashtags };
    return { caption: draft.caption, hashtags: draft.hashtags, cta: j.cta || p.cta, notes: j.notes || [], policy: policyCheck(draft) };
  });

  // ---- approval flow ----
  r.post('/api/content/posts/:id/submit', perm('content.manage'), (ctx) => {
    const p = getPost(ctx.params.id, ctx);
    if (!['review', 'editing', 'changes'].includes(p.status)) throw bad('البوست ليس في مرحلة المراجعة');
    const pol = policyCheck(p);
    touch(p.id, { policy: JSON.stringify(pol), fingerprint: pol.fingerprint });
    if (!pol.ok) throw bad('لا يمكن إرساله للموافقة: ' + pol.issues.filter((i) => i.level === 'block').map((i) => i.text).join(' • '), { policy: pol });
    touch(p.id, { status: 'awaiting_approval', submitted_by: ctx.user.id, submitted_at: nowLocal() });
    logEvent({ post_id: p.id, branch_id: p.branch_id, actor: 'lian', user_id: ctx.user.id, action: 'submitted', note: pol.issues.map((i) => i.text).join(' • ') || 'كل الفحوصات سليمة' });
    return { ok: true, policy: pol };
  });
  r.get('/api/content/approvals', perm('marketing.approve', 'content.manage'), (ctx) => all(`SELECT * FROM content_posts WHERE branch_id = ? AND status = 'awaiting_approval' ORDER BY plan_date, id`, [ctx.branch]).map((p) => ({
    ...view(p), cost: postCost(p.id), policy_now: policyCheck(p), final: assetView(p.final_asset_id ? one('SELECT * FROM content_assets WHERE id = ?', [p.final_asset_id]) : null),
    cover: assetView(p.cover_asset_id ? one('SELECT * FROM content_assets WHERE id = ?', [p.cover_asset_id]) : null),
  })));
  r.post('/api/content/posts/:id/decision', perm('marketing.approve'), (ctx) => {
    const p = getPost(ctx.params.id, ctx);
    const { action } = ctx.body;
    const note = str(ctx.body.note, 600);
    if (!['approve', 'reject', 'changes'].includes(action)) throw bad('إجراء غير معروف');
    if (p.status !== 'awaiting_approval') throw bad('البوست ليس بانتظار الموافقة');
    if (action === 'approve') {
      const pol = policyCheck(p);
      if (!pol.ok) throw bad('لا يمكن الاعتماد: ' + pol.issues.filter((i) => i.level === 'block').map((i) => i.text).join(' • '));
      let at = ctx.body.schedule_at ? String(ctx.body.schedule_at).replace('T', ' ').slice(0, 16) : `${p.plan_date || today()} ${p.plan_time || '20:00'}`;
      if (at.length === 16) at += ':00';
      if (at < nowLocal()) at = nowLocal();
      touch(p.id, { status: 'scheduled', scheduled_at: at, approved_by: ctx.user.id, approved_at: nowLocal(), decision_note: note, policy: JSON.stringify(pol), fingerprint: pol.fingerprint });
      if (note) remember(p.branch_id, 'owner', 'owner_feedback', `موافقة مع ملاحظة: ${note}`, { post_id: p.id });
    } else {
      touch(p.id, { status: action === 'reject' ? 'rejected' : 'changes', decision_note: note, approved_by: null, approved_at: null });
      if (note) remember(p.branch_id, 'owner', 'owner_feedback', `${action === 'reject' ? 'رفض' : 'طلب تعديل'} «${p.title}»: ${note}`, { post_id: p.id, weight: 2 });
    }
    logEvent({ post_id: p.id, branch_id: p.branch_id, actor: 'owner', user_id: ctx.user.id, action: 'decision_' + action, note });
    audit(ctx, action, 'content_post', p.id, { summary: `${{ approve: 'اعتماد ونشر مجدول', reject: 'رفض', changes: 'طلب تعديل' }[action]}: ${p.title}`, reason: note });
    return { ok: true };
  });
  r.post('/api/content/posts/:id/unschedule', perm('marketing.approve', 'content.manage'), (ctx) => {
    const p = getPost(ctx.params.id, ctx);
    if (!['scheduled', 'ready_to_publish'].includes(p.status)) throw bad('البوست غير مجدول');
    touch(p.id, { status: 'review', scheduled_at: null, approved_by: null, approved_at: null });
    logEvent({ post_id: p.id, branch_id: p.branch_id, user_id: ctx.user.id, action: 'unscheduled' });
    return { ok: true };
  });
  // after a failed automatic publish: try again now (platforms that already went out are skipped)
  r.post('/api/content/posts/:id/retry-publish', perm('marketing.approve'), (ctx) => {
    const p = getPost(ctx.params.id, ctx);
    if (p.status !== 'ready_to_publish' || !p.approved_by) throw bad('البوست ليس بانتظار النشر');
    const cfg = contentSettings();
    if (cfg.publish_mode !== 'meta' || !cfg.meta.token) throw bad('النشر التلقائي غير مفعّل — انشره يدوياً ثم اضغط «تم النشر»');
    touch(p.id, { status: 'scheduled', scheduled_at: nowLocal(), publish_error: null });
    logEvent({ post_id: p.id, branch_id: p.branch_id, user_id: ctx.user.id, action: 'retry_publish' });
    setImmediate(() => runPublisher().catch(() => {}));
    return { ok: true };
  });
  r.post('/api/content/posts/:id/published', perm('content.manage'), (ctx) => {
    const p = getPost(ctx.params.id, ctx);
    if (!p.approved_by) throw bad('لا يُنشر أي بوست بدون موافقة صاحب المشروع');
    if (!['ready_to_publish', 'scheduled'].includes(p.status)) throw bad('البوست ليس جاهزاً للنشر');
    const url = str(ctx.body.url, 500);
    if (url && !/^https:\/\//.test(url)) throw bad('الرابط غير صالح');
    if (!run(`UPDATE content_posts SET status = 'published', published_at = ?, external_url = ?, updated_at = ? WHERE id = ? AND status IN ('ready_to_publish','scheduled')`, [nowLocal(), url, nowLocal(), p.id]).changes) throw bad('تم تسجيله مسبقاً');
    logEvent({ post_id: p.id, branch_id: p.branch_id, user_id: ctx.user.id, action: 'published', note: url || 'نشر يدوي' });
    return { ok: true };
  });

  // ---- stats & analysis ----
  r.post('/api/content/posts/:id/stats', perm('content.manage'), (ctx) => {
    const p = getPost(ctx.params.id, ctx);
    const b = ctx.body;
    if (!PLATFORMS[b.platform]) throw bad('المنصة مطلوبة');
    const n = (k) => (b[k] === '' || b[k] == null ? null : Math.max(0, Math.round(num(b[k]))));
    run(`INSERT INTO content_stats (post_id, platform, reach, views, likes, comments, shares, saves, clicks, messages, leads, avg_watch, spend, source, captured_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'manual',?) ON CONFLICT(post_id, platform) DO UPDATE SET reach=excluded.reach, views=excluded.views, likes=excluded.likes, comments=excluded.comments,
         shares=excluded.shares, saves=excluded.saves, clicks=excluded.clicks, messages=excluded.messages, leads=excluded.leads, avg_watch=excluded.avg_watch, spend=excluded.spend, captured_at=excluded.captured_at`,
      [p.id, b.platform, n('reach'), n('views'), n('likes'), n('comments'), n('shares'), n('saves'), n('clicks'), n('messages'), n('leads'), b.avg_watch ? round3(num(b.avg_watch)) : null, round3(Math.max(0, num(b.spend))), nowLocal()]);
    logEvent({ post_id: p.id, branch_id: p.branch_id, user_id: ctx.user.id, action: 'stats', note: b.platform });
    // learning: a clear winner / loser goes into the team memory
    const perf = performance(p.branch_id, { from: addDays(today(), -180) }).posts.find((x) => x.id === p.id);
    if (perf?.verdict === 'ناجح') remember(p.branch_id, 'lian', 'hook_win', `هوك ناجح (${perf.format}، ${p.dept}): «${p.hook}» — ${perf.why.join('، ')}`, { post_id: p.id, weight: 2 });
    if (perf?.verdict === 'ضعيف') remember(p.branch_id, 'lian', 'hook_lose', `هوك ضعيف (${perf.format}، ${p.dept}): «${p.hook}» — ${perf.why.join('، ')}`, { post_id: p.id });
    return { ok: true, verdict: perf?.verdict, why: perf?.why };
  });
  r.get('/api/content/performance', MANAGE, (ctx) => performance(ctx.branch, { from: ctx.query.from || addDays(today(), -90), to: ctx.query.to || today() }));
  r.get('/api/content/report', MANAGE, (ctx) => contentReport(ctx.branch, ['day', 'week', 'month'].includes(ctx.query.period) ? ctx.query.period : 'week'));
  r.get('/api/content/costs', MANAGE, (ctx) => {
    const from = ctx.query.from || today().slice(0, 8) + '01', to = ctx.query.to || today();
    return {
      from, to,
      total: round3(val(`SELECT COALESCE(SUM(cost),0) FROM content_events WHERE branch_id = ? AND date(created_at) BETWEEN ? AND ?`, [ctx.branch, from, to]) || 0),
      by_action: all(`SELECT action, actor, COUNT(*) n, ROUND(SUM(cost),3) cost, SUM(tokens_in) tin, SUM(tokens_out) tout FROM content_events WHERE branch_id = ? AND date(created_at) BETWEEN ? AND ? GROUP BY action, actor ORDER BY cost DESC`, [ctx.branch, from, to]),
      log: all(`SELECT e.*, u.name user_name, p.title post_title FROM content_events e LEFT JOIN users u ON u.id = e.user_id LEFT JOIN content_posts p ON p.id = e.post_id WHERE e.branch_id = ? AND date(e.created_at) BETWEEN ? AND ? ORDER BY e.id DESC LIMIT 300`, [ctx.branch, from, to]),
    };
  });
  r.post('/api/content/costs', perm('content.manage'), (ctx) => {
    const b = ctx.body;
    const amount = round3(num(b.amount));
    if (!(amount > 0)) throw bad('المبلغ مطلوب');
    if (b.post_id) getPost(b.post_id, ctx);
    logEvent({ post_id: b.post_id || null, campaign_id: b.campaign_id || null, branch_id: ctx.branch, user_id: ctx.user.id, action: 'manual_cost', note: str(b.note, 200) || 'تكلفة', cost: amount });
    return { ok: true };
  });

  // ---- brand kit, settings, memory ----
  r.get('/api/content/brand', perm('content.manage', 'content.upload', 'marketing.approve'), () => brandKit());
  r.put('/api/content/brand', perm('marketing.approve', 'settings.manage'), (ctx) => {
    const b = ctx.body, kit = {};
    for (const k of ['name', 'tagline', 'area', 'tone', 'outro_text', 'font']) if (b[k] !== undefined) kit[k] = str(b[k], 400);
    for (const k of ['watermark', 'frame', 'outro']) if (b[k] !== undefined) kit[k] = !!b[k];
    if (b.colors) kit.colors = Object.fromEntries(Object.entries(b.colors).filter(([, v]) => /^#[0-9a-f]{6}$/i.test(v)));
    for (const k of ['banned', 'base_hashtags', 'default_platforms']) if (Array.isArray(b[k])) kit[k] = b[k].map((x) => String(x).trim()).filter(Boolean).slice(0, 30);
    if (b.logo_asset_id !== undefined) kit.logo_asset_id = b.logo_asset_id ? Number(b.logo_asset_id) : null;
    if (b.video_seconds) kit.video_seconds = Math.max(8, Math.min(90, Math.round(num(b.video_seconds))));
    if (b.posts_per_week) kit.posts_per_week = Math.max(1, Math.min(21, Math.round(num(b.posts_per_week))));
    saveBrandKit(kit);
    audit(ctx, 'update', 'brand_kit', null, { summary: 'تحديث هوية المحتوى' });
    return brandKit();
  });
  r.put('/api/content/settings', perm('settings.manage'), (ctx) => {
    const b = ctx.body, s = {};
    if (b.publish_mode) s.publish_mode = b.publish_mode === 'meta' ? 'meta' : 'manual';
    if (b.meta) { s.meta = {}; for (const k of ['page_id', 'ig_user_id', 'api_version']) if (b.meta[k] !== undefined) s.meta[k] = str(b.meta[k], 80) || ''; if (b.meta.token && !String(b.meta.token).startsWith('••')) s.meta.token = String(b.meta.token).trim(); }
    if (b.ai_prices) s.ai_prices = { in: Math.max(0, num(b.ai_prices.in)), out: Math.max(0, num(b.ai_prices.out)) };
    if (b.usd_to_jod) s.usd_to_jod = num(b.usd_to_jod, 0.709);
    if (b.dedupe_days) s.dedupe_days = Math.max(7, Math.min(365, Math.round(num(b.dedupe_days))));
    if (b.require_blur !== undefined) s.require_blur = !!b.require_blur;
    saveContentSettings(s);
    audit(ctx, 'update', 'content_settings', null, { summary: `إعدادات النشر (${s.publish_mode || contentSettings().publish_mode})` });
    return { ok: true };
  });
  r.get('/api/content/memory', MANAGE, (ctx) => all('SELECT * FROM content_memory WHERE branch_id = ? ORDER BY id DESC LIMIT 200', [ctx.branch]));
  r.post('/api/content/memory', perm('content.manage'), (ctx) => {
    const t = str(ctx.body.text, 400);
    if (!t) throw bad('اكتب الملاحظة');
    remember(ctx.branch, 'owner', 'owner_rule', t, { weight: 3 });
    return { ok: true };
  });
  r.delete('/api/content/memory/:id', perm('content.manage'), (ctx) => { run('DELETE FROM content_memory WHERE id = ? AND branch_id = ?', [ctx.params.id, ctx.branch]); return { ok: true }; });
  r.get('/api/content/context', MANAGE, (ctx) => ({ ...marketContext(ctx.branch), best_times: bestTimes(ctx.branch) }));
}
