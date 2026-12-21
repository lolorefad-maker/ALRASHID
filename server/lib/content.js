// Al-Rashed Content Studio — the marketing & content department run by two AI employees under Issa:
//   Lian (ليان) — marketing: weekly/monthly plans and campaigns built on real sales, margins, stock and slow days;
//                 Jordanian-dialect hooks and scripts, shot lists, captions, hashtags, best posting times,
//                 performance analysis (why a video worked or not), CAC / ROAS per campaign.
//   Sara (سارة) — production: reads the raw footage the staff upload, picks the best scenes, drops mistakes,
//                 repeats and dead air, builds an edit plan (cuts, hook first, transitions, synced Arabic
//                 captions, colour/sound fixes, plate & face blur, brand frame) that the studio renders,
//                 and takes edit commands in plain Arabic. Several versions per post.
// Hard rules (enforced here, not just in the prompts): nothing is published without the owner's approval;
// no paid campaign without approval; no price or discount that the system / management did not set;
// no duplicate posts; every step and its cost is logged; the team keeps a memory of what worked.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, all, one, val, run, insert, update, getSetting, setSetting, nowLocal, today, addDays, round3, parseJSON, DATA_DIR } from '../core/db.js';
import { complete, llmAvailable } from './llm.js';
import { weekOverWeek, profitability, stockForecast, trafficForecast } from './analytics.js';

export const MEDIA_DIR = path.join(DATA_DIR, 'content');
fs.mkdirSync(MEDIA_DIR, { recursive: true });

db.exec(`
CREATE TABLE IF NOT EXISTS content_campaigns (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL, name TEXT NOT NULL, goal TEXT, dept TEXT, areas TEXT, start_date TEXT, end_date TEXT,
  kpis TEXT, audience TEXT, brief TEXT, paid_budget REAL DEFAULT 0, paid_status TEXT DEFAULT 'none', paid_plan TEXT,
  status TEXT DEFAULT 'draft', channel TEXT, promo_code TEXT, created_by INTEGER, approved_by INTEGER, approved_at TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS content_posts (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL, campaign_id INTEGER, title TEXT NOT NULL, dept TEXT, format TEXT DEFAULT 'reel',
  platforms TEXT DEFAULT '["instagram","facebook"]', status TEXT NOT NULL DEFAULT 'idea', plan_date TEXT, plan_time TEXT,
  hook TEXT, hook_alts TEXT, script TEXT, shot_list TEXT, caption TEXT, hashtags TEXT, cta TEXT, offer TEXT,
  edit_plan TEXT, analysis TEXT, version INTEGER DEFAULT 0, final_asset_id INTEGER, cover_asset_id INTEGER,
  scheduled_at TEXT, published_at TEXT, publish_ref TEXT, external_url TEXT, publish_error TEXT,
  fingerprint TEXT, policy TEXT, assigned_to INTEGER, shoot_due TEXT,
  created_by INTEGER, submitted_by INTEGER, submitted_at TEXT, approved_by INTEGER, approved_at TEXT, decision_note TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime')), updated_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_cp_branch ON content_posts(branch_id, status, plan_date);
CREATE TABLE IF NOT EXISTS content_assets (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL, post_id INTEGER, kind TEXT NOT NULL DEFAULT 'raw', media TEXT NOT NULL,
  file TEXT NOT NULL, original_name TEXT, mime TEXT, size INTEGER, sha256 TEXT, duration REAL, width INTEGER, height INTEGER,
  dept TEXT, shot_ref TEXT, notes TEXT, licence TEXT, version INTEGER, analysis TEXT, status TEXT DEFAULT 'ready',
  uploaded_by INTEGER, created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_ca_post ON content_assets(post_id, kind);
CREATE TABLE IF NOT EXISTS content_events (
  id INTEGER PRIMARY KEY, post_id INTEGER, campaign_id INTEGER, branch_id INTEGER, actor TEXT, user_id INTEGER, action TEXT NOT NULL,
  note TEXT, data TEXT, cost REAL DEFAULT 0, tokens_in INTEGER DEFAULT 0, tokens_out INTEGER DEFAULT 0, model TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_ce_post ON content_events(post_id);
CREATE TABLE IF NOT EXISTS content_stats (
  id INTEGER PRIMARY KEY, post_id INTEGER NOT NULL, platform TEXT NOT NULL, captured_at TEXT DEFAULT (datetime('now','localtime')),
  reach INTEGER, views INTEGER, likes INTEGER, comments INTEGER, shares INTEGER, saves INTEGER, clicks INTEGER, messages INTEGER,
  leads INTEGER, avg_watch REAL, spend REAL DEFAULT 0, source TEXT DEFAULT 'manual', UNIQUE(post_id, platform)
);
CREATE TABLE IF NOT EXISTS content_memory (
  id INTEGER PRIMARY KEY, branch_id INTEGER, agent TEXT, kind TEXT NOT NULL, text TEXT NOT NULL, weight REAL DEFAULT 1, post_id INTEGER,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);
`);

export const STATUSES = {
  idea: 'فكرة', script: 'سكربت جاهز', shooting: 'بانتظار التصوير', editing: 'قيد المونتاج', review: 'مراجعة ليان',
  awaiting_approval: 'بانتظار موافقتك', changes: 'مطلوب تعديل', approved: 'معتمد', scheduled: 'مجدول', publishing: 'جارٍ النشر', ready_to_publish: 'جاهز للنشر الآن',
  published: 'منشور', rejected: 'مرفوض', archived: 'مؤرشف',
};
export const FORMATS = { reel: 'ريلز / فيديو قصير', story: 'ستوري', post: 'بوست صورة', carousel: 'كاروسيل صور' };
export const PLATFORMS = { instagram: 'إنستغرام', facebook: 'فيسبوك', tiktok: 'تيك توك', whatsapp_status: 'حالة واتساب' };
export const SIZES = { reel: [1080, 1920], story: [1080, 1920], post: [1080, 1350], carousel: [1080, 1350] };

const BRAND_DEFAULT = {
  name: 'الراشد', tagline: 'عناية فاخرة بسيارتك', area: 'عوجان — الرصيفة',
  colors: { bg: '#0B0B0D', gold: '#C9A227', gold2: '#E9CF7A', text: '#FFFFFF' },
  font: 'Cairo', logo_asset_id: null, watermark: true, frame: true, outro: true,
  outro_text: 'الراشد • عوجان — احجز من الرابط بالبايو',
  tone: 'لهجة أردنية قريبة ومحترمة، فخامة بدون مبالغة، جمل قصيرة، بدون وعود مش حقيقية ولا مقارنة بمنافسين بالاسم',
  banned: ['الأرخص بالأردن', 'الأفضل بالأردن', 'مضمون 100%', 'رقم 1', 'أرخص سعر'],
  base_hashtags: ['#الراشد', '#عوجان', '#الرصيفة', '#الزرقاء', '#الأردن'],
  default_platforms: ['instagram', 'facebook', 'tiktok'],
  posts_per_week: 5, video_seconds: 25,
};
const CONTENT_DEFAULT = {
  publish_mode: 'manual', // manual: at the scheduled time the team gets the file + caption and marks it published; meta: Graph API
  meta: { page_id: '', ig_user_id: '', token: '', api_version: 'v21.0' },
  // USD per 1M tokens (edit from the provider's price page) → production cost per post
  ai_prices: { in: 0.30, out: 2.50 }, usd_to_jod: 0.709, // Gemini 3.5 Flash-Lite list price (Dec 2026)
  dedupe_days: 45, approval_required: true, require_blur: true,
};
const merge = (a, b) => { const o = { ...a }; for (const [k, v] of Object.entries(b || {})) o[k] = v && typeof v === 'object' && !Array.isArray(v) && typeof a[k] === 'object' && a[k] && !Array.isArray(a[k]) ? merge(a[k], v) : v; return o; };
export const brandKit = () => merge(BRAND_DEFAULT, getSetting('brand_kit') || {});
export const contentSettings = () => merge(CONTENT_DEFAULT, getSetting('content') || {});
export const saveBrandKit = (b) => setSetting('brand_kit', merge(brandKit(), b));
export const saveContentSettings = (b) => setSetting('content', merge(contentSettings(), b));

// ---------------- logging & cost ----------------
export function logEvent({ post_id = null, campaign_id = null, branch_id = null, actor = 'user', user_id = null, action, note = null, data = null, usage = null, model = null, cost = 0 }) {
  const p = contentSettings().ai_prices;
  const ai = usage ? ((usage.in || 0) * p.in + (usage.out || 0) * p.out) / 1e6 * contentSettings().usd_to_jod : 0;
  return insert('content_events', {
    post_id, campaign_id, branch_id, actor, user_id, action, note: note ? String(note).slice(0, 1000) : null, data: data ? JSON.stringify(data).slice(0, 20000) : null,
    cost: round3((Number(cost) || 0) + ai), tokens_in: usage?.in || 0, tokens_out: usage?.out || 0, model,
  });
}
export const postCost = (id) => round3(val('SELECT COALESCE(SUM(cost),0) FROM content_events WHERE post_id = ?', [id]) || 0);

// ---------------- memory (what the team learned) ----------------
export function remember(branch, agent, kind, text, { post_id = null, weight = 1 } = {}) {
  if (!text) return;
  const t = String(text).slice(0, 400);
  if (one('SELECT id FROM content_memory WHERE branch_id = ? AND kind = ? AND text = ?', [branch, kind, t])) return;
  insert('content_memory', { branch_id: branch, agent, kind, text: t, post_id, weight });
}
export function memoryFor(branch, limit = 25) {
  return all(`SELECT agent, kind, text FROM content_memory WHERE branch_id = ? OR branch_id IS NULL ORDER BY weight DESC, id DESC LIMIT ?`, [branch, limit]);
}

// ---------------- data the plans are built on ----------------
const deptName = (code) => one('SELECT name FROM departments WHERE code = ?', [code])?.name || code;
export function marketContext(branch, day = today()) {
  const wow = weekOverWeek(day, branch).map((d) => ({ dept: d.code, name: d.name, this_week: round3(d.thisWeek), last_week: round3(d.lastWeek), change: d.change == null ? null : Math.round(d.change) }));
  const prof = profitability(`${addDays(day, -29)} 00:00:00`, `${day} 23:59:59`, branch);
  const byDept = {};
  for (const s of prof || []) {
    const k = s.dept; if (!k) continue;
    byDept[k] = byDept[k] || { rev: 0, profit: 0 };
    byDept[k].rev += s.revenue || 0; byDept[k].profit += s.profit ?? ((s.revenue || 0) - (s.cost || 0));
  }
  const margins = Object.entries(byDept).map(([k, v]) => ({ dept: k, name: deptName(k), revenue: round3(v.rev), margin_pct: v.rev ? Math.round((v.profit / v.rev) * 100) : null }));
  // slow weekdays over the last 8 weeks (cars per weekday) → content that fills them
  const wd = all(`SELECT strftime('%w', entered_at) d, COUNT(*) n FROM visits WHERE branch_id = ? AND date(entered_at) >= ? GROUP BY d`, [branch, addDays(day, -56)]);
  const DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  const avg = wd.length ? wd.reduce((a, x) => a + x.n, 0) / wd.length : 0;
  const slowDays = wd.filter((x) => x.n < avg * 0.85).map((x) => DAYS[Number(x.d)]);
  let overstock = [];
  try { overstock = stockForecast(14, branch).filter((x) => x.status === 'stale' && x.qty > 0).sort((a, b) => b.stockValue - a.stockValue).slice(0, 5).map((x) => x.name); } catch {}
  const offers = activeOffers(branch, day);
  const services = all(`SELECT s.name, s.dept, s.price FROM services s WHERE s.active = 1 AND s.price > 0 ORDER BY s.dept, s.price LIMIT 60`);
  return { day, weekly: wow, margins, slow_days: slowDays, overstock, offers, services };
}

/** the ONLY prices / discounts a post may mention: active offers & promo codes management created + list prices */
export function activeOffers(branch, day = today()) {
  const out = [];
  try {
    for (const p of all(`SELECT code, kind, value, note, ends_on FROM promo_codes WHERE active = 1 AND (branch_id IS NULL OR branch_id = ?) AND (starts_on IS NULL OR starts_on <= ?) AND (ends_on IS NULL OR ends_on >= ?) LIMIT 20`, [branch, day, day])) {
      const pct = /percent|pct|%/.test(p.kind || '');
      out.push({ ref: 'promo:' + p.code, text: `${pct ? p.value + '%' : p.value + ' د.أ'} خصم بكود ${p.code}${p.note ? ' — ' + p.note : ''}`, value: p.value, kind: pct ? 'percent' : 'amount', code: p.code, until: p.ends_on });
    }
  } catch {}
  try {
    for (const d of all(`SELECT id, title, payload FROM ai_decisions WHERE branch_id = ? AND status = 'approved' AND json_extract(payload, '$.type') = 'offer' AND date >= ? ORDER BY id DESC LIMIT 5`, [branch, addDays(day, -14)])) {
      const p = parseJSON(d.payload, {});
      if (p.expires && p.expires < day) continue;
      out.push({ ref: 'decision:' + d.id, text: d.title, value: p.discount ?? null, kind: 'percent', until: p.expires || null });
    }
  } catch {}
  return out;
}

// ---------------- best posting times ----------------
export function bestTimes(branch) {
  const rows = all(`SELECT p.published_at, (COALESCE(s.likes,0) + 2*COALESCE(s.comments,0) + 3*COALESCE(s.shares,0) + 2*COALESCE(s.saves,0)) * 1.0 / MAX(1, COALESCE(s.reach, s.views, 1)) er
                    FROM content_posts p JOIN content_stats s ON s.post_id = p.id WHERE p.branch_id = ? AND p.published_at IS NOT NULL`, [branch]);
  if (rows.length >= 8) {
    const by = {};
    for (const r of rows) { const d = new Date(r.published_at.replace(' ', 'T')); const k = `${d.getDay()}|${d.getHours()}`; (by[k] = by[k] || []).push(r.er); }
    const DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
    const top = Object.entries(by).map(([k, v]) => ({ k, er: v.reduce((a, b) => a + b, 0) / v.length, n: v.length })).filter((x) => x.n >= 2).sort((a, b) => b.er - a.er).slice(0, 5);
    if (top.length) return { source: 'data', posts: rows.length, slots: top.map((t) => { const [d, h] = t.k.split('|'); return { day: DAYS[d], hour: `${h}:00`, engagement: Math.round(t.er * 1000) / 10, posts: t.n }; }) };
  }
  // no history yet → common evening peaks for the Jordanian audience; replaced by our own numbers after ~8 posts with stats
  return { source: 'default', posts: rows.length, slots: [
    { day: 'كل الأيام', hour: '20:00', note: 'ذروة المساء' }, { day: 'الخميس', hour: '18:00', note: 'قبل العطلة' },
    { day: 'الجمعة', hour: '14:00', note: 'بعد صلاة الجمعة' }, { day: 'السبت', hour: '11:00', note: 'بداية الأسبوع' },
  ] };
}

// ---------------- policy (hard rules before approval / publish) ----------------
const PRICE_RE = /(\d+(?:[.,]\d+)?)\s*(%|٪|د\.?\s?أ|دينار|JD|JOD|قرش)|خصم|تخفيض|مجان[اًي]|ببلاش|عرض\s+خاص|بنص\s+السعر/gi;
export function fingerprint(p) {
  const norm = (s) => String(s || '').replace(/[#@\s\p{P}\p{S}\d]+/gu, '').slice(0, 400);
  return crypto.createHash('sha256').update(norm(p.hook) + '|' + norm(p.caption)).digest('hex').slice(0, 24);
}
export function policyCheck(p, { branch = p.branch_id } = {}) {
  const issues = [];
  const add = (level, code, text) => issues.push({ level, code, text });
  const text = [p.hook, p.caption, p.cta, ...(parseJSON(p.script, []) || []).map((s) => `${s.text || ''} ${s.voice || ''}`)].join(' \n ');
  const kit = brandKit();
  // 1) prices & discounts only from the system
  const offers = activeOffers(branch);
  const prices = new Set(all('SELECT price FROM services WHERE active = 1').map((s) => String(Number(s.price))));
  const offer = p.offer ? parseJSON(p.offer, null) : null;
  for (const m of text.matchAll(PRICE_RE)) {
    const num = m[1] ? String(Number(m[1].replace(',', '.'))) : null;
    const isPct = m[2] && /%|٪/.test(m[2]);
    const fromOffer = offer && offers.some((o) => o.ref === offer.ref) && (!num || String(Number(offer.value)) === num || !isPct);
    const listPrice = num && !isPct && prices.has(num);
    if (!fromOffer && !listPrice) { add('block', 'price', `ذكر سعر/خصم «${m[0].trim()}» غير مسجل بالنظام — يُعتمد فقط عرض أنشأته الإدارة أو سعر الخدمة الرسمي`); break; }
  }
  if (offer && !offers.some((o) => o.ref === offer.ref)) add('block', 'offer_expired', 'العرض المرتبط بالبوست غير فعّال أو انتهى — اختر عرضاً فعالاً أو احذف ذكر العرض');
  // 2) banned / unverifiable claims
  for (const b of kit.banned || []) if (b && text.includes(b)) add('block', 'claim', `عبارة ممنوعة حسب هوية الراشد: «${b}»`);
  if (/(تقييم|تقييمات|ريفيو)\s*[0-9٠-٩]|★{3,}|نجوم\s*خمس/.test(text)) add('block', 'reviews', 'لا نذكر تقييمات أو أرقام مراجعات غير موثقة');
  // 3) privacy: plates & faces blurred in videos/photos of customers' cars
  const fin = p.final_asset_id ? one('SELECT * FROM content_assets WHERE id = ?', [p.final_asset_id]) : null;
  const ep = parseJSON(p.edit_plan, null);
  if (contentSettings().require_blur && fin && ep && ep.blur?.plates === false) add('block', 'blur', 'تمويه اللوحات مطفأ في المونتاج — لا يُنشر فيديو بلوحات زبائن ظاهرة');
  if (fin && ep?.blur?.faces === false) add('warn', 'faces', 'تمويه الوجوه مطفأ — تأكد أن الظاهرين وافقوا على الظهور');
  // 4) duplicates
  const fp = fingerprint(p);
  const days = contentSettings().dedupe_days;
  const dup = one(`SELECT id, title, published_at FROM content_posts WHERE branch_id = ? AND id != ? AND fingerprint = ? AND status IN ('published','scheduled','approved','ready_to_publish') AND COALESCE(published_at, scheduled_at, approved_at) >= ?`,
    [branch, p.id || 0, fp, addDays(today(), -days)]);
  if (dup) add('block', 'duplicate', `نفس المحتوى منشور/مجدول مسبقاً (#${dup.id} ${dup.title}) خلال آخر ${days} يوم`);
  if (fin?.sha256) {
    const same = one(`SELECT p.id, p.title FROM content_posts p JOIN content_assets a ON a.id = p.final_asset_id WHERE p.branch_id = ? AND p.id != ? AND a.sha256 = ? AND p.status IN ('published','scheduled','approved','ready_to_publish')`, [branch, p.id || 0, fin.sha256]);
    if (same) add('block', 'duplicate_file', `نفس ملف الفيديو مستخدم في بوست آخر (#${same.id} ${same.title})`);
  }
  // 5) completeness
  if (!p.caption) add('block', 'caption', 'لا يوجد كابشن');
  if (['reel', 'story'].includes(p.format) && !fin) add('block', 'final', 'لا يوجد فيديو نهائي بعد — ارفع اللقطات وخلّي سارة تعمل المونتاج');
  if (['post', 'carousel'].includes(p.format) && !fin) add('block', 'final', 'لا توجد صورة نهائية');
  const tags = String(p.hashtags || '').split(/\s+/).filter((t) => t.startsWith('#'));
  if (tags.length > 15) add('warn', 'hashtags', `${tags.length} هاشتاق — الأفضل 5 إلى 12`);
  if ((p.caption || '').length > 2000) add('warn', 'caption_long', 'الكابشن طويل جداً');
  return { ok: !issues.some((i) => i.level === 'block'), issues, fingerprint: fp };
}

// ---------------- Lian: plans & campaigns ----------------
const HOOKS = {
  wash: ['شوف الفرق بـ 30 ثانية 👀', 'سيارتك بتستاهل هالدلال', 'أوسخ سيارة دخلت عنا اليوم… وهيك طلعت', 'غسيل؟ لا… هاد علاج للسيارة', 'قبل وبعد يا جماعة الخير',
    'الشتا بيوسخ… وإحنا بنرجعها جديدة', 'سر اللمعة اللي بتدوم أسبوع', 'من جوا زي من برا ✨', 'الجنطات بتحكي عن صاحب السيارة', 'غسلة الويكند صارت عادة'],
  oil: ['آخر مرة غيرت الزيت إمتى؟ 🤔', 'هاد اللي بصير بمحركك إذا أجلت الزيت', 'غيار زيت وإنت بتشرب قهوتك', 'شو الفرق بين الزيوت؟ خلينا نحكيلك', 'لون الزيت بيفضح حال المحرك', 'الفلتر الصغير اللي بيحمي محركك'],
  tires: ['إطارك بحكيلك إشي… سامعه؟', 'هاي الإشارة يعني لازم تغير الكوشوك', 'ترصيص صح = راحة ووفر بنزين', 'ضغط الهوا الصح بالشتا كم؟'],
  electric: ['البطارية ما بتنذر… بتوقف فجأة', 'ضو المحرك ولع؟ لا تخاف، تعال نفحصها'],
  accessories: ['إضافة صغيرة بتغير شكل سيارتك', 'أكثر إكسسوار بيطلبوه الزباين هالأسبوع'],
  _: ['شو بصير جوا الراشد كل يوم؟', 'يوم كامل مع فريق الراشد', 'سؤال بيسألوه الناس كتير… والجواب عنّا'],
};
const SHOTS = {
  wash: [['لقطة واسعة للسيارة وهي داخلة', 3, 'من بعيد، ثابت'], ['قريب على الوسخ (جنط/باب)', 2, 'قريب جداً، إضاءة جانبية'], ['رش الرغوة بالتصوير البطيء', 3, 'من الجنب، 60fps إذا متاح'],
    ['مسح باليد بالمايكروفايبر', 2, 'قريب'], ['شطف بالماي', 2, 'عكس الضو'], ['تلميع الإطارات', 2, 'قريب'], ['لقطة نهائية لمعة البودي', 3, 'حركة بطيئة حول السيارة']],
  oil: [['السيارة على الرافعة', 2, 'من تحت'], ['تصريف الزيت القديم', 3, 'قريب على لون الزيت'], ['الفلتر القديم والجديد جنب بعض', 2, 'باليد'],
    ['صب الزيت الجديد', 3, 'قريب'], ['فحص المستوى بالعصاية', 2, 'قريب جداً'], ['ستيكر موعد الغيار الجاي', 2, 'على الزجاج']],
  tires: [['الكوشوك القديم وعلامة الاهتراء', 3, 'قريب جداً'], ['فك الإطار', 2, 'من الجنب'], ['جهاز الترصيص والأرقام', 3, 'على الشاشة'], ['تركيب الإطار الجديد', 3, ''], ['فحص الضغط', 2, 'قريب على العداد']],
  _: [['لقطة افتتاحية للمركز', 3, 'واسعة'], ['الفريق وهو شغال (بموافقتهم)', 3, ''], ['تفصيلة الخدمة', 3, 'قريب'], ['النتيجة النهائية', 3, '']],
};
const pick = (arr, i) => arr[i % arr.length];

/** deterministic plan (always available): built on the data, no invented prices */
function fallbackPlan({ branch, days, start, goal, dept, areas, perDay = 1, ctx }) {
  const kit = brandKit();
  const order = dept ? [dept] : (ctx.weekly.filter((d) => d.this_week > 0).sort((a, b) => (a.change ?? 0) - (b.change ?? 0)).map((d) => d.dept).concat(['wash', 'oil', 'tires'])).filter((v, i, a) => a.indexOf(v) === i);
  const formats = ['reel', 'reel', 'story', 'reel', 'post', 'reel', 'story'];
  const posts = [];
  for (let i = 0; i < days * perDay; i++) {
    const d = pick(order, i), date = addDays(start, Math.floor(i / perDay));
    const pool = [...(HOOKS[d] || []), ...HOOKS._];
    const used = new Set(posts.map((x) => x.hook));
    const hook = pool.find((h, k) => k >= i % pool.length && !used.has(h)) || pool.find((h) => !used.has(h)) || `${pick(pool, i)} (${i + 1})`;
    const shots = (SHOTS[d] || SHOTS._).map(([shot, sec, angle]) => ({ shot, seconds: sec, angle, who: `فريق ${deptName(d)}` }));
    const fmt = pick(formats, i);
    posts.push({
      plan_date: date, plan_time: i % 2 ? '18:00' : '20:00', dept: d, format: fmt, title: `${deptName(d)} — ${hook.slice(0, 30)}`,
      hook, hook_alts: [pick(HOOKS[d] || HOOKS._, i + 1), pick(HOOKS[d] || HOOKS._, i + 2)],
      script: shots.map((s, k) => ({ scene: k + 1, seconds: s.seconds, shot: s.shot, text: k === 0 ? hook : k === shots.length - 1 ? `${kit.name} • ${areas || kit.area}` : '', voice: '' })),
      shot_list: shots,
      caption: `${pick(CAPTIONS[d] || CAPTIONS._, i)}\n📍 ${kit.name} — ${areas || kit.area}. احجز دورك من الرابط بالبايو أو ابعتلنا واتساب.`, why: (() => { const w = ctx.weekly.find((x) => x.dept === d); return w?.change != null && w.change < 0 ? `مبيعات ${deptName(d)} نازلة ${Math.abs(w.change)}% عن الأسبوع الماضي` : `ضمن هدف الحملة: ${goal || deptName(d)}`; })(),
      hashtags: [...kit.base_hashtags, `#${deptName(d).replace(/\s+/g, '_')}`].join(' '),
      cta: 'احجز من الرابط بالبايو', platforms: kit.default_platforms,
    });
  }
  return {
    campaign: { name: goal ? goal.slice(0, 60) : `خطة ${days} أيام`, goal: goal || 'رفع عدد الزبائن', kpis: { new_customers: null, bookings: null }, audience: `أصحاب السيارات في ${areas || kit.area} ومحيطها (5–8 كم)`, paid: null },
    posts, notes: ['هذه خطة مبدئية من النظام (بدون الذكاء الاصطناعي) — مبنية على مبيعات الأقسام. فعّل الراشد AI لخطة مكتوبة بالكامل.'],
  };
}

const PLAN_SYSTEM = (kit, mem) => `أنتِ ليان، مديرة التسويق والمحتوى في ${kit.name} لخدمات السيارات (${kit.area}، الأردن). تعملين مع سارة (مونتاج وتصميم) تحت إشراف عيسى (المدير العام).
اللغة: لهجة أردنية عامية حقيقية في الهوك والكابشن والنص على الشاشة — مش فصحى. ${kit.tone}.
أمثلة: قولي «عنّا» مش «لدينا»، «بنستناك» مش «نسعد باستقبالكم»، «شو رأيك» مش «ما رأيك»، «هيك بتصير سيارتك» مش «هكذا تصبح»، «مرّ علينا» مش «تفضل بزيارتنا»، «بدك» مش «هل تريد».
قواعد صارمة:
- لا تذكري أي سعر أو خصم أو عرض إلا من قائمة "offers" المعطاة حرفياً (اربطي البوست بـ offer_ref). إذا ما في عروض: لا أرقام ولا خصومات أبداً.
- لا تقييمات أو أرقام مراجعات أو "الأفضل بالأردن" أو "رقم 1" أو مقارنة بالمنافسين بالاسم. لا وعود مش حقيقية.
- لا "مجاناً" ولا هدايا ولا باقات جديدة ولا شهادات زبائن مخترعة. إذا رأيتِ أن عرضاً سيساعد، اكتبيه في notes كاقتراح للمالك فقط.
- لا تذكري أسماء شركات سيارات (تويوتا، مرسيدس، كيا...). قولي «سيارتك».
- الحملات المدفوعة اقتراح فقط (paid) ويحتاج موافقة صاحب المشروع.
- كل بوست لازم فيه: هوك قصير (أقل من 60 حرف) يشد بأول ثانيتين، 2–3 hook_alts، script من 4 إلى 6 مشاهد مجموع ثوانيها 15–30، shot_list من 4 إلى 6 لقطات قابلة للتصوير بموبايل داخل المركز، كابشن 2–4 أسطر بالعامية (مش نفس الهوك)، CTA، و why = سبب الفكرة من الأرقام بجملة.
- كل بوست بفكرة وهوك مختلفين تماماً عن باقي البوستات — لا تكرار.
- لا تُظهري لوحات الزبائن أو وجوههم بدون موافقة.
- الهاشتاقات 6–12 تشمل المنطقة (#الرصيفة #عوجان).
ذاكرة الفريق (تعلمي منها): ${mem.map((m) => `[${m.kind}] ${m.text}`).join(' | ') || 'لا يوجد بعد'}
أجيبي بـ JSON فقط بالشكل:
{"campaign":{"name":"","goal":"","kpis":{"new_customers":0,"bookings":0,"reach":0},"audience":"","paid":{"suggest":true,"budget_jod":0,"days":0,"targeting":"","why":""}},
 "posts":[{"plan_date":"YYYY-MM-DD","plan_time":"HH:MM","dept":"wash","format":"reel|story|post|carousel","title":"","hook":"","hook_alts":["",""],
  "script":[{"scene":1,"seconds":3,"shot":"","text":"نص على الشاشة","voice":"تعليق صوتي إن وجد"}],
  "shot_list":[{"shot":"","seconds":3,"angle":"","who":"الموظف/القسم"}],"caption":"","hashtags":"#.. #..","cta":"","offer_ref":null,"platforms":["instagram","facebook","tiktok"],"why":"سبب اختيار الفكرة من الأرقام"}],
 "notes":["ملاحظات قصيرة للمالك"]}`;

/** model JSON that may come wrapped, with trailing text, or cut off: keep every complete post */
export function parseModelJSON(text) {
  const s = String(text || '').replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  const direct = parseJSON(s, null);
  if (direct) return direct;
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a >= 0 && b > a) { const j = parseJSON(s.slice(a, b + 1), null); if (j) return j; }
  // truncated: walk the "posts" array and keep the objects that closed
  const at = s.indexOf('"posts"');
  if (at < 0) return null;
  const arr = s.indexOf('[', at);
  const posts = [];
  let depth = 0, from = -1, inStr = false, esc = false;
  for (let i = arr + 1; i < s.length; i++) {
    const ch = s[i];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '{') { if (depth++ === 0) from = i; }
    else if (ch === '}') { if (--depth === 0 && from >= 0) { const o = parseJSON(s.slice(from, i + 1), null); if (o) posts.push(o); from = -1; } }
    else if (ch === ']' && depth === 0) break;
  }
  if (!posts.length) return null;
  const camp = parseJSON((s.match(/"campaign"\s*:\s*(\{[\s\S]*?\}\s*\})\s*,\s*"posts"/) || [])[1] || 'null', null);
  return { campaign: camp, posts, notes: [], _truncated: true };
}

// formal → Jordanian (safe, word-level)
const MSA = [[/لدينا/g, 'عنّا'], [/لدينا/g, 'عنّا'], [/نسعد باستقبالكم/g, 'بنستناكم'], [/نسعد بخدمتكم/g, 'بنستناكم'], [/نسعد بتقديم/g, 'بنقدّملكم'], [/جاهزون لخدمتكم/g, 'جاهزين نخدمكم'], [/جاهزون/g, 'جاهزين'],
  [/تفضلوا بزيارتنا/g, 'مرّوا علينا'], [/تفضل بزيارتنا/g, 'مرّ علينا'], [/قم بزيارتنا/g, 'مرّ علينا'], [/زورونا/g, 'مرّوا علينا'], [/هل تريد/g, 'بدك'], [/هل تعلم/g, 'بتعرف'], [/ما رأيك/g, 'شو رأيك'],
  [/هكذا/g, 'هيك'], [/الآن/g, 'هسا'], [/لماذا/g, 'ليش'], [/ماذا/g, 'شو'], [/كيف حالك/g, 'كيفك'], [/نحن/g, 'إحنا'], [/متوفر لدينا/g, 'متوفر عنّا'], [/يوجد/g, 'في'], [/هذا /g, 'هاد '], [/هذه /g, 'هاي ']];
const DIALECT_RE = /(شو|هاد|هاي|هيك|بدك|بدكم|عنّا|عنا|كتير|منيح|خلي|خليك|تعال|تعالوا|اشي|إشي|مش|زي|ليش|هسا|لسا|بتستاهل|بنرجع|بترجع|ولا يهمك|يا جماعة|دغري|شوف|جرّب|مرّ|مر علينا|بنستنا|احكي|بنحكيلك|قديش|وين|إمتى|امتى|اللي|بتلمع|بيلمع|بنخلي|منخلي|بتصير|بيصير|صار|رح |راح |بنعمل|منعمل|بنفحص|بنغير|إحنا|احنا)/;
const MAKES_RE = /(تويوتا|مرسيدس|بي ?إم|بي ?ام|هيونداي|كيا|نيسان|لكزس|هوندا|فورد|شفروليه|أودي|اودي|بورش|رنج روفر|لاند روفر|تيسلا|جيب|ميتسوبيشي|مازدا|فولكس|بيجو|رينو)/g;

function repairPost(p, { kit, ctx, dept, areas, i }) {
  const d = p.dept;
  const fix = (s) => { let x = String(s || ''); for (const [a, b] of MSA) x = x.replace(a, b); return x.replace(MAKES_RE, 'سيارتك').replace(/سيارتك سيارتك/g, 'سيارتك'); };
  for (const k of ['hook', 'caption', 'cta', 'title']) if (p[k]) p[k] = fix(p[k]);
  p.hook_alts = (Array.isArray(p.hook_alts) ? p.hook_alts : []).map(fix).filter(Boolean).slice(0, 3);
  if (p.hook && p.hook.length > 70) { p.hook_alts.unshift(p.hook); p.hook = p.hook_alts.find((h) => h.length <= 60) || p.hook.slice(0, 60).replace(/\s+\S*$/, '') + '…'; }
  // shots: at least 4, filmable, from the department's shot templates when the model gave too few
  let shots = (Array.isArray(p.shot_list) ? p.shot_list : []).filter((s) => s && s.shot).map((s) => ({ shot: fix(s.shot), seconds: Math.max(1, Math.min(8, Number(s.seconds) || 3)), angle: s.angle || '', who: s.who || `فريق ${deptName(d)}` }));
  for (const [shot, seconds, angle] of SHOTS[d] || SHOTS._) { if (shots.length >= 4) break; if (!shots.some((s) => s.shot === shot)) shots.push({ shot, seconds, angle, who: `فريق ${deptName(d)}` }); }
  for (const [shot, seconds, angle] of SHOTS._) { if (shots.length >= 4) break; if (!shots.some((s) => s.shot === shot)) shots.push({ shot, seconds, angle, who: `فريق ${deptName(d)}` }); }
  p.shot_list = shots.slice(0, 7);
  // script: 4–6 scenes, 15–30 s for videos
  let sc = (Array.isArray(p.script) ? p.script : []).filter((s) => s && (s.text || s.shot || s.voice)).map((s, k) => ({ scene: k + 1, seconds: Math.max(1, Math.min(8, Number(s.seconds) || 3)), shot: fix(s.shot || p.shot_list[k]?.shot || ''), text: fix(s.text || ''), voice: fix(s.voice || '') }));
  if (sc.length < 4) {
    const extra = p.shot_list.slice(sc.length).map((s) => ({ scene: 0, seconds: s.seconds, shot: s.shot, text: '', voice: '' }));
    sc = [...sc, ...extra].slice(0, Math.max(4, sc.length));
  }
  if (!sc[0].text) sc[0].text = p.hook;
  if (sc.length > 1 && !sc[sc.length - 1].text) sc[sc.length - 1].text = `${kit.name} • ${areas || kit.area}`;
  if (['reel', 'story'].includes(p.format)) {
    const total = sc.reduce((a, s) => a + s.seconds, 0);
    const want = total < 15 ? 18 : total > 30 ? 28 : total;
    if (want !== total) { const k = want / total; sc.forEach((s) => (s.seconds = Math.max(1, Math.round(s.seconds * k)))); }
  }
  p.script = sc.map((s, k) => ({ ...s, scene: k + 1 }));
  // caption: never just the hook again
  const capBody = String(p.caption || '').replace(p.hook, '').trim();
  if (capBody.length < 30) p.caption = `${fix(CAPTIONS[d]?.[i % CAPTIONS[d].length] || CAPTIONS._[i % CAPTIONS._.length])}\n📍 ${kit.name} — ${areas || kit.area}`;
  // hashtags: 6–12, always the area
  let tags = String(p.hashtags || '').split(/\s+/).filter((t) => t.startsWith('#')).map((t) => t.replace(MAKES_RE, '').replace(/#$/, '')).filter((t) => t.length > 1);
  for (const t of [...(kit.base_hashtags || []), '#الرصيفة', '#عوجان', `#${deptName(d).replace(/\s+/g, '_')}`, '#الأردن', '#سيارات']) { if (tags.length >= 8 && tags.some((x) => /الرصيفة|عوجان/.test(x))) break; if (!tags.includes(t)) tags.push(t); }
  p.hashtags = [...new Set(tags)].slice(0, 12).join(' ');
  if (!p.cta) p.cta = 'احجز من الرابط بالبايو أو ابعتلنا واتساب';
  if (!p.why) { const w = ctx.weekly.find((x) => x.dept === d); p.why = w?.change != null && w.change < 0 ? `مبيعات ${deptName(d)} نازلة ${Math.abs(w.change)}% عن الأسبوع الماضي` : `يدعم هدف الحملة: ${deptName(d)}`; }
  if (!p.title) p.title = `${deptName(d)} — ${String(p.hook).slice(0, 30)}`;
  return p;
}
const CAPTIONS = {
  wash: ['سيارتك بتستاهل تلمع من جوا ومن برا. غسيل كامل بإيدين بتعرف شغلها، وإنت مرتاح.', 'من الغبرة للّمعة بخطوات قليلة. شوف بعينك الفرق اللي بنعمله.', 'الشتا والغبار ما برحموا… بس إحنا بنرجعلك سيارتك زي ما بتحبها.'],
  oil: ['تغيير الزيت بوقته بيحمي المحرك وبيوفر عليك مصاريف كبيرة بعدين. احكيلنا عداد سيارتك وبنحكيلك الموعد الصح.', 'زيت + فلتر + فحص سريع… وإنت بتشرب قهوتك عنّا.'],
  tires: ['الكوشوك هو الإشي الوحيد اللي بيلمس الشارع. افحصه عنّا قبل ما يفاجئك.', 'ترصيص وضغط صح = قيادة أريح ووفر بالبنزين. مرّ علينا نفحصلك.'],
  electric: ['البطارية والكهربا ما بتنذر قبل ما توقف. فحص سريع عنّا بيريّحك.', 'أي ضو بالطبلون؟ لا تستنى… احكي معنا ونفحصها.'],
  accessories: ['إضافات صغيرة بتغير إحساسك بالسيارة. تعال شوف التشكيلة عنّا.', 'رتّب سيارتك من جوا بإكسسوارات عملية تركيبها عنّا.'],
  _: ['خدمة سيارتك كاملة بمكان واحد، وفريق بيعرف شغله.', 'مرّ علينا وشوف الشغل بعينك.'],
};

async function aiPlanChunk(branch, { kit, ctx, times, goal, dept, areas, start, days, perDay, avoid }) {
  const n = days * perDay;
  const ask = (extra = '') => complete({
    system: PLAN_SYSTEM(kit, memoryFor(branch)), json: true, maxTokens: 8192, quiet: true,
    messages: [{ role: 'user', content: `أعيدي بالضبط ${n} بوست في posts (${perDay} لكل يوم من ${start} لمدة ${days} أيام) — لا أقل.${extra}
الهدف: ${goal || 'رفع المبيعات وعدد الزبائن'}\nالقسم: ${dept ? deptName(dept) : 'حسب الأرقام'}\nالمنطقة: ${areas || kit.area}\nعدد الأيام: ${days} تبدأ ${start}، ${perDay} بوست يومياً.
هوكات مستخدمة قبل (لا تكرريها ولا تقلّديها): ${JSON.stringify(avoid.slice(-40))}
أفضل أوقات النشر (${times.source === 'data' ? 'من بياناتنا' : 'افتراضية'}): ${JSON.stringify(times.slots)}\nالأرقام: ${JSON.stringify({ weekly: ctx.weekly, margins: ctx.margins, slow_days: ctx.slow_days, overstock: ctx.overstock })}\noffers (المسموح ذكره فقط): ${JSON.stringify(ctx.offers)}\nأسعار الخدمات الرسمية: ${JSON.stringify(ctx.services.slice(0, 30))}` }],
  });
  let r = await ask(), j = parseModelJSON(r.text);
  const usage = { ...r.usage };
  if (!j?.posts?.length) { r = await ask('\nمهم: JSON صالح فقط، بدون أي نص قبله أو بعده.'); j = parseModelJSON(r.text); usage.in += r.usage?.in || 0; usage.out += r.usage?.out || 0; }
  return { plan: j?.posts?.length ? j : null, usage, model: r.model };
}

/** one AI pass that rewrites only the posts still in formal Arabic */
async function dialectPass(posts) {
  const bad = posts.map((p, i) => ({ i, p })).filter(({ p }) => !DIALECT_RE.test(`${p.hook} ${p.caption}`));
  if (!bad.length || !llmAvailable()) return { fixed: 0 };
  try {
    const r = await complete({
      system: 'حوّلي النصوص التالية من الفصحى إلى لهجة أردنية عامية طبيعية لإعلانات مركز سيارات. نفس المعنى بالضبط، بدون إضافة أسعار أو خصومات أو وعود أو أسماء شركات. الهوك أقل من 60 حرف. أعيدي JSON فقط: {"items":[{"i":0,"hook":"","caption":""}]}',
      json: true, maxTokens: 4000, quiet: true,
      messages: [{ role: 'user', content: JSON.stringify(bad.map(({ i, p }) => ({ i, hook: p.hook, caption: p.caption }))) }],
    });
    const j = parseModelJSON(r.text);
    let fixed = 0;
    for (const it of j?.items || []) { const p = posts[it.i]; if (!p || !it.hook || !it.caption) continue; if (/(خصم|مجان|هدية|كود|\d+\s*(%|دينار))/.test(it.hook + it.caption)) continue; p.hook = String(it.hook).slice(0, 80); p.caption = String(it.caption); fixed++; }
    return { fixed, usage: r.usage };
  } catch { return { fixed: 0 }; }
}

export async function lianPlan(branch, { days = 7, start = addDays(today(), 1), goal = '', dept = null, areas = '', perDay = 1, userId = null, withAI = true }) {
  days = Math.max(1, Math.min(31, Math.round(days)));
  perDay = Math.max(1, Math.min(3, Math.round(perDay)));
  const ctx = marketContext(branch);
  const kit = brandKit();
  const times = bestTimes(branch);
  let plan = null, model = null, aiError = null;
  const usage = { in: 0, out: 0 };
  const notes = [];
  if (withAI && llmAvailable()) {
    // a week per request: long plans never get cut off, and each week knows the hooks already used
    const posts = []; let campaign = null; const avoid = [];
    // ≤4 posts per request (a full post is ~700 tokens; 8k output never cuts off), missing days asked again once
    const CH = Math.max(1, Math.floor(4 / perDay));
    for (let d0 = 0; d0 < days; d0 += CH) {
      const span = Math.min(CH, days - d0);
      const s0 = addDays(start, d0);
      for (let attempt = 0; attempt < 2; attempt++) {
        const have = posts.filter((p) => p.plan_date >= s0 && p.plan_date <= addDays(s0, span - 1)).length;
        if (have >= span * perDay) break;
        try {
          const r = await aiPlanChunk(branch, { kit, ctx, times, goal, dept, areas, start: s0, days: span, perDay, avoid });
          usage.in += r.usage?.in || 0; usage.out += r.usage?.out || 0; model = r.model || model;
          if (!r.plan) { aiError = aiError || 'رد غير مكتمل'; continue; }
          campaign = campaign || r.plan.campaign;
          const taken = new Map();
          for (const p of r.plan.posts) {
            const k = Math.min(span - 1, Math.max(0, Math.round((Date.parse(p.plan_date) - Date.parse(s0)) / 864e5) || 0));
            let day = addDays(s0, k);
            const count = (d) => posts.filter((x) => x.plan_date === d).length + (taken.get(d) || 0);
            if (count(day) >= perDay) { const free = Array.from({ length: span }, (_, j) => addDays(s0, j)).find((d) => count(d) < perDay); if (!free) continue; day = free; }
            taken.set(day, (taken.get(day) || 0) + 1);
            posts.push({ ...p, plan_date: day }); if (p.hook) avoid.push(p.hook);
          }
          for (const x of r.plan.notes || []) if (!notes.includes(x)) notes.push(x);
        } catch (e) { aiError = aiError || e.message; }
      }
    }
    posts.sort((a, b) => String(a.plan_date).localeCompare(String(b.plan_date)));
    if (posts.length) plan = { campaign: campaign || {}, posts, notes };
  }
  const usedAI = !!plan;
  if (!plan) plan = fallbackPlan({ branch, days, start, goal, dept, areas, perDay, ctx });
  else if (plan.posts.length < days * perDay) {
    // the model returned fewer posts than asked: fill the empty days from the data-driven templates
    const fb = fallbackPlan({ branch, days, start, goal, dept, areas, perDay, ctx }).posts;
    const have = plan.posts.map((p) => p.plan_date);
    const missing = fb.filter((p) => have.filter((d) => d === p.plan_date).length < perDay);
    const added = missing.slice(0, days * perDay - plan.posts.length);
    plan.posts = [...plan.posts, ...added].sort((a, b) => String(a.plan_date).localeCompare(String(b.plan_date)));
    (plan.notes = plan.notes || []).push(`أكملتُ ${added.length} يوم من قوالب النظام — راجعيها.`);
  }
  // normalise + clamp everything the model returned
  const validDept = new Set(all('SELECT code FROM departments').map((d) => d.code));
  plan.posts = plan.posts.slice(0, days * perDay).map((p, i) => ({
    ...p,
    plan_date: /^\d{4}-\d{2}-\d{2}$/.test(p.plan_date || '') && p.plan_date >= start && p.plan_date <= addDays(start, days - 1) ? p.plan_date : addDays(start, Math.floor(i / perDay)),
    plan_time: /^([01]\d|2[0-3]):[0-5]\d$/.test(p.plan_time || '') ? p.plan_time : '20:00',
    dept: dept && !validDept.has(p.dept) ? dept : validDept.has(p.dept) ? p.dept : dept || 'wash',
    format: FORMATS[p.format] ? p.format : 'reel',
    platforms: (Array.isArray(p.platforms) ? p.platforms : kit.default_platforms).filter((x) => PLATFORMS[x]),
    offer: p.offer_ref ? ctx.offers.find((o) => o.ref === p.offer_ref) || null : null,
  }));
  if (dept) for (const p of plan.posts) if (p.dept !== dept) p.dept = dept; // a department campaign stays on its department
  // hard rule at the source: no discount / free / code talk unless the post is tied to an offer management created
  const PROMO = /[^.!؟\n]*(خصم|تخفيض|كود|كوبون|مجان|ببلاش|هدية|عرض خاص|\d+\s*(%|٪|د\.?\s?أ|دينار))[^.!؟\n]*[.!؟]?/g;
  let cleaned = 0;
  for (const p of plan.posts) {
    if (p.offer) continue;
    for (const k of ['caption', 'hook', 'cta']) if (p[k] && new RegExp(PROMO.source).test(p[k])) { p[k] = p[k].replace(PROMO, '').replace(/\n{3,}/g, '\n\n').trim(); cleaned++; }
    if (Array.isArray(p.hook_alts)) p.hook_alts = p.hook_alts.filter((h) => !new RegExp(PROMO.source).test(h));
    if (Array.isArray(p.script)) for (const sc of p.script) for (const k of ['text', 'voice']) if (sc[k] && new RegExp(PROMO.source).test(sc[k])) { sc[k] = sc[k].replace(new RegExp(PROMO.source, 'g'), '').trim(); cleaned++; }
    if (!p.hook) p.hook = p.hook_alts?.[0] || p.title;
    if (!p.cta) p.cta = 'احجز من الرابط بالبايو';
  }
  if (cleaned) (plan.notes = plan.notes || []).push(`حذفتُ ${cleaned} ذكر لخصم/كود/مجاني لأنه لا يوجد عرض معتمد من الإدارة — إذا بدك عرض، أنشئ كود الخصم أولاً من «تجربة العملاء والنمو».`);
  // every post complete and in dialect
  plan.posts.forEach((p, i) => repairPost(p, { kit, ctx, dept, areas, i }));
  if (usedAI) { const dp = await dialectPass(plan.posts); if (dp.usage) { usage.in += dp.usage.in || 0; usage.out += dp.usage.out || 0; } if (dp.fixed) plan.posts.forEach((p, i) => repairPost(p, { kit, ctx, dept, areas, i })); }
  // no two posts of the plan open with the same hook
  const seen = new Set();
  const nrm = (s) => String(s || '').replace(/[\s\p{P}\p{S}]+/gu, '');
  const fbHooks = [...(HOOKS[dept] || HOOKS.wash), ...HOOKS._];
  for (const p of plan.posts) {
    if (seen.has(nrm(p.hook))) p.hook = (p.hook_alts || []).find((h) => h && !seen.has(nrm(h))) || fbHooks.find((h) => !seen.has(nrm(h))) || p.hook;
    seen.add(nrm(p.hook));
    if (p.script?.[0]) p.script[0].text = p.hook;
  }
  return { plan, usedAI, aiError: usedAI ? null : aiError, usage: usedAI ? usage : null, model, context: ctx, times };
}

/** store a plan: campaign + posts in "script" (or "shooting") state with shoot tasks for the staff */
export function savePlan(branch, plan, { userId, areas = '', dept = null, start, days, channel = null }) {
  const c = plan.campaign || {};
  const end = plan.posts.reduce((m, p) => (p.plan_date > m ? p.plan_date : m), start);
  const paid = c.paid && c.paid.suggest ? { budget: Math.max(0, Number(c.paid.budget_jod) || 0), days: Number(c.paid.days) || null, targeting: c.paid.targeting || '', why: c.paid.why || '' } : null;
  const campaignId = insert('content_campaigns', {
    branch_id: branch, name: String(c.name || 'حملة').slice(0, 120), goal: c.goal || null, dept, areas, start_date: start, end_date: end,
    kpis: JSON.stringify(c.kpis || {}), audience: c.audience || null, brief: JSON.stringify({ notes: plan.notes || [] }),
    paid_budget: paid?.budget || 0, paid_status: paid?.budget ? 'suggested' : 'none', paid_plan: paid ? JSON.stringify(paid) : null,
    status: 'draft', channel, created_by: userId,
  });
  const ids = [];
  for (const p of plan.posts) {
    const id = insert('content_posts', {
      branch_id: branch, campaign_id: campaignId, title: String(p.title || p.hook || 'بوست').slice(0, 140), dept: p.dept, format: p.format,
      platforms: JSON.stringify(p.platforms || []), status: 'shooting', plan_date: p.plan_date, plan_time: p.plan_time,
      hook: p.hook || null, hook_alts: JSON.stringify(p.hook_alts || []), script: JSON.stringify(p.script || []), shot_list: JSON.stringify(p.shot_list || []),
      caption: p.caption || null, hashtags: p.hashtags || null, cta: p.cta || null, offer: p.offer ? JSON.stringify(p.offer) : null,
      shoot_due: addDays(p.plan_date, -1) < today() ? today() : addDays(p.plan_date, -1), created_by: userId,
    });
    run('UPDATE content_posts SET fingerprint = ? WHERE id = ?', [fingerprint(one('SELECT * FROM content_posts WHERE id = ?', [id])), id]);
    ids.push(id);
  }
  return { campaign_id: campaignId, post_ids: ids, end };
}

// ---------------- Sara: footage analysis & edit plan ----------------
const SARA_SYSTEM = (kit, mem) => `أنتِ سارة، مسؤولة المونتاج والتصميم في ${kit.name}. تستلمين لقطات خام صوّرها الموظفون بالموبايل داخل مركز السيارات.
لكل مجموعة إطارات (frames) من فيديو (مع وقت كل إطار بالثواني) قيّمي: الوضوح، الثبات، الإضاءة، هل اللقطة مكررة أو فيها خطأ (يد على الكاميرا، اهتزاز، تصوير أرض، إطار أسود)، وأقوى لحظة تصلح هوك.
حددي أماكن لوحات السيارات والوجوه في كل إطار كصناديق box_2d بصيغة [ymin,xmin,ymax,xmax] من 0 إلى 1000 (لا تقرئي أرقام اللوحات).
ذاكرة الفريق: ${mem.map((m) => m.text).join(' | ') || '—'}
أجيبي بـ JSON فقط:
{"assets":[{"asset_id":0,"summary":"","quality":0-10,"segments":[{"start":0,"end":0,"score":0-10,"label":"وصف قصير","issues":["shaky|blurry|dark|repeat|dead|hand|floor"],"hook":false}],
  "boxes":[{"t":0,"plates":[[ymin,xmin,ymax,xmax]],"faces":[[ymin,xmin,ymax,xmax]]}]}],
 "hook":{"asset_id":0,"start":0,"end":0,"why":""},"order":[{"asset_id":0,"start":0,"end":0}],"notes":[""]}`;

/** frames: [{asset_id, t, data(base64 jpeg)}] sampled in the browser (the video never leaves the server except as small frames) */
export async function saraAnalyze(post, frames, metrics = {}) {
  const kit = brandKit();
  const assets = all(`SELECT id, media, duration, notes, shot_ref FROM content_assets WHERE post_id = ? AND kind = 'raw' ORDER BY id`, [post.id]);
  const out = { assets: [], hook: null, order: [], notes: [], usedAI: false };
  // the deterministic part: browser metrics (sharpness, brightness, motion, audio level per second) → good segments
  for (const a of assets) {
    const m = metrics[a.id] || [];
    const segs = [];
    let cur = null;
    // thresholds relative to this clip: a night shot is darker overall, a phone video softer — cut only what stands out as bad
    const med = (k) => { const v = m.map((x) => x[k]).filter((x) => x != null).sort((p, q) => p - q); return v.length ? v[Math.floor(v.length / 2)] : 0; };
    const sharpCut = Math.min(0.18, med('sharp') * 0.45), darkCut = Math.min(0.12, med('bright') * 0.45);
    const shaky = (s) => (s.shake != null ? s.shake > Math.max(0.6, med('shake') * 2.2) : s.motion > 0.9); // old clients sent only the 1 s change
    for (const s of m) {
      const bad = s.sharp < sharpCut || s.bright < darkCut || s.bright > 0.97 || shaky(s);
      const issues = [s.sharp < sharpCut && 'blurry', s.bright < darkCut && 'dark', shaky(s) && 'shaky'].filter(Boolean);
      if (!bad) { if (!cur) cur = { start: s.t, end: s.t + 1, score: 0, n: 0, issues: [] }; cur.end = s.t + 1; cur.score += Math.min(10, s.sharp * 10 + (1 - Math.abs(s.bright - 0.55)) * 3 + Math.min(s.motion, 0.3) * 6); cur.n++; }
      else { if (cur) { segs.push(cur); cur = null; } if (issues.length) segs.push({ start: s.t, end: s.t + 1, score: 0, n: 1, issues, drop: true }); }
    }
    if (cur) segs.push(cur);
    let merged = segs.map((s) => ({ start: s.start, end: Math.min(s.end, a.duration || s.end), score: s.drop ? 0 : Math.round((s.score / Math.max(1, s.n)) * 10) / 10, issues: s.issues, label: s.drop ? 'لقطة ضعيفة' : 'لقطة صالحة' }));
    // never throw a whole clip away: if little is left, keep the least-bad seconds and say so
    const goodSecs = merged.filter((x) => !x.issues?.length).reduce((t, x) => t + x.end - x.start, 0);
    const need = Math.min(6, (a.duration || m.length) * 0.5);
    if (m.length && goodSecs < need) {
      const rescue = merged.filter((x) => x.issues?.length && !(x.issues.includes('dark') && m.find((q) => q.t === x.start)?.bright < 0.04))
        .map((x) => ({ x, q: m.find((q) => q.t === x.start) || {} })).sort((p, r) => (r.q.sharp || 0) - (p.q.sharp || 0) + ((p.q.shake ?? p.q.motion ?? 0) - (r.q.shake ?? r.q.motion ?? 0)));
      let add = need - goodSecs;
      for (const { x } of rescue) { if (add <= 0) break; x.label = 'لقطة مقبولة (أفضل المتوفر)'; x.warn = x.issues; x.issues = []; x.score = 4; add -= x.end - x.start; }
      // neighbours become one clip again
      merged = merged.sort((p, r) => p.start - r.start).reduce((acc, x) => { const last = acc[acc.length - 1]; if (last && !last.issues?.length && !x.issues?.length && Math.abs(last.end - x.start) < 0.01) { last.end = x.end; last.score = Math.max(last.score, x.score); } else acc.push({ ...x }); return acc; }, []);
      out.notes.push('الفيديو فيه اهتزاز أو إضاءة ضعيفة بأغلبه — اخترت أفضل الثواني المتوفرة. للنتيجة الأفضل: صوّر بثبات وبإضاءة جيدة.');
    }
    out.assets.push({ asset_id: a.id, summary: '', quality: merged.length ? Math.round(merged.filter((s) => !s.issues?.length).reduce((x, s) => x + s.score, 0) / Math.max(1, merged.filter((s) => !s.issues?.length).length)) : null, segments: merged, boxes: [] });
  }
  let usage = null, model = null;
  if (frames?.length && llmAvailable()) {
    try {
      const r = await complete({
        system: SARA_SYSTEM(kit, memoryFor(post.branch_id)), json: true, maxTokens: 8192, quiet: true,
        images: frames.slice(0, 40).map((f) => ({ mediaType: 'image/jpeg', data: f.data, label: `asset_id=${f.asset_id} t=${f.t}s` })),
        messages: [{ role: 'user', content: `البوست: ${post.title}\nالهوك المخطط: ${post.hook || '—'}\nالسكربت: ${post.script || '[]'}\nالأصول: ${JSON.stringify(assets.map((a) => ({ asset_id: a.id, duration: a.duration, note: a.notes, shot: a.shot_ref })))}` }],
      });
      usage = r.usage; model = r.model;
      const j = parseJSON(String(r.text).replace(/^```(json)?|```$/g, '').trim(), null);
      if (j?.assets) {
        out.usedAI = true;
        for (const ja of j.assets) {
          const local = out.assets.find((x) => x.asset_id === Number(ja.asset_id));
          if (!local) continue;
          local.summary = ja.summary || '';
          if (ja.quality != null) local.quality = Number(ja.quality);
          // AI segments override when the browser gave no metrics; otherwise they add labels / issues
          if (Array.isArray(ja.segments) && ja.segments.length) {
            const aiSegs = ja.segments.map((s) => ({ start: Number(s.start) || 0, end: Number(s.end) || 0, score: Number(s.score) || 0, label: s.label || '', issues: Array.isArray(s.issues) ? s.issues : [], hook: !!s.hook })).filter((s) => s.end > s.start);
            if ((metrics[local.asset_id] || []).length) {
              // measured per second in the browser → shake / blur / darkness come from the measurement;
              // the AI only cuts what it can see and a meter cannot: dead time, a hand on the lens, the floor, repeats
              const dur = Math.max(...local.segments.map((x) => x.end), ...aiSegs.map((x) => x.end), 0.1);
              local.cut = aiSegs.filter((x) => x.issues.some((i) => CONTENT_ISSUES.includes(i)))
                .filter((x) => x.end - x.start <= Math.max(2, dur * 0.5) && !(x.score >= 8 && x.issues.every((i) => i === 'repeat')))
                .map((x) => ({ start: x.start, end: x.end, issues: x.issues.filter((i) => CONTENT_ISSUES.includes(i)) }));
              for (const seg of local.segments) { const lab = aiSegs.find((x) => x.start < seg.end && x.end > seg.start); if (lab?.label && !seg.issues?.length) seg.label = lab.label; }
            } else {
              // no measurement: trust the AI, but a mild shake on a well-rated shot is not a reason to drop it
              local.segments = aiSegs.map((x) => ({ ...x, issues: x.score >= 6 ? x.issues.filter((i) => !['shaky', 'blurry', 'dark'].includes(i)) : x.issues }));
            }
          }
          local.boxes = (ja.boxes || []).map((b) => ({ t: Number(b.t) || 0, plates: (b.plates || []).filter((x) => x?.length === 4), faces: (b.faces || []).filter((x) => x?.length === 4) }));
        }
        out.hook = j.hook || null; out.order = j.order || []; out.notes = j.notes || [];
      }
    } catch (e) { out.notes.push('تعذر التحليل بالذكاء الاصطناعي: ' + e.message + ' — تم الاختيار من جودة الصورة فقط.'); }
  }
  return { analysis: out, usage, model };
}

const CONTENT_ISSUES = ['dead', 'hand', 'floor', 'repeat'];
const subtract = (seg, cuts = []) => cuts.reduce((parts, c) => parts.flatMap((p) => (c.end <= p.start || c.start >= p.end ? [p] : [{ ...p, end: c.start }, { ...p, start: c.end }].filter((x) => x.end - x.start >= 0.8))), [seg]);
/** EDL the studio renders: clips (best segments, hook first), captions synced to the script, brand, blur, audio */
export function buildEditPlan(post, analysis, { variant = 'main', seconds } = {}) {
  const kit = brandKit();
  let target = seconds || (variant === 'short' ? 15 : kit.video_seconds || 25);
  const [W, H] = SIZES[post.format] || SIZES.reel;
  const raw = all(`SELECT id, media, duration FROM content_assets WHERE post_id = ? AND kind = 'raw' ORDER BY id`, [post.id]);
  const segs = [];
  for (const a of analysis?.assets || []) {
    const asset = raw.find((r) => r.id === a.asset_id);
    if (!asset) continue;
    for (const s of a.segments || []) if (!(s.issues || []).some((i) => ['shaky', 'blurry', 'dark', 'repeat', 'dead', 'hand', 'floor'].includes(i)) && s.end - s.start >= 0.8) for (const part of subtract(s, a.cut)) segs.push({ asset_id: a.asset_id, media: asset.media, ...part });
  }
  // photos are usable as 2.5s stills; unanalysed videos fall back to their middle part
  for (const a of raw) {
    if (segs.some((s) => s.asset_id === a.id)) continue;
    if (a.media === 'image') segs.push({ asset_id: a.id, media: 'image', start: 0, end: 2.5, score: 5, label: 'صورة' });
    else if (a.duration) segs.push({ asset_id: a.id, media: 'video', start: Math.max(0, a.duration * 0.15), end: Math.min(a.duration, a.duration * 0.15 + 4), score: 4, label: 'مقطع' });
  }
  // the AI hook is used only if it falls on footage that passed the checks
  const hook = analysis?.hook && segs.find((s) => s.asset_id === Number(analysis.hook.asset_id) && s.start <= Number(analysis.hook.start) + 0.5 && s.end >= Math.min(Number(analysis.hook.end), Number(analysis.hook.start) + 3) - 0.5) ? { asset_id: Number(analysis.hook.asset_id), start: Number(analysis.hook.start), end: Math.min(Number(analysis.hook.end), Number(analysis.hook.start) + 3) } : null;
  // order: hook → the planned order (AI) or upload order, each clip trimmed to its best 1.5–4s
  const maxClip = variant === 'calm' ? 4.5 : variant === 'short' ? 2.2 : 3.2;
  const pool = (analysis?.order?.length ? analysis.order.map((o) => segs.find((s) => s.asset_id === Number(o.asset_id) && Math.abs(s.start - Number(o.start)) < 1.5) || null).filter(Boolean) : []).concat(segs.sort((a, b) => a.asset_id - b.asset_id || a.start - b.start));
  const clips = [];
  const used = new Set();
  let total = 0;
  // footage that passed the checks (outside the hook): every version takes an even share of each good stretch
  const hookLen = hook ? hook.end - hook.start : 0;
  const avail = segs.reduce((a, x) => a + (x.end - x.start), 0) - hookLen;
  if (!seconds && variant === 'short') target = Math.min(target, Math.max(6, (avail + hookLen) * 0.6));
  const scale = avail > 0 ? Math.min(1, Math.max(0, target - hookLen) / avail) : 1;
  if (hook) { clips.push({ asset_id: hook.asset_id, in: hook.start, out: hook.end, speed: 1, role: 'hook' }); total += hook.end - hook.start; }
  for (const s of pool) {
    const k = `${s.asset_id}:${Math.round(s.start)}`;
    if (used.has(k) || total >= target) continue;
    used.add(k);
    // a segment that overlaps the hook keeps its part after (or before) the hook
    let { start: s0, end: s1 } = s;
    if (hook && s.asset_id === hook.asset_id && s0 < hook.end && s1 > hook.start) { if (s1 - hook.end >= 0.8) s0 = hook.end; else if (hook.start - s0 >= 0.8) s1 = hook.start; else continue; }
    // take this stretch's share (centred), cut into equal clips no longer than maxClip
    const share = Math.max(Math.min(1.2, s1 - s0), (s1 - s0) * scale);
    const c0 = s0 + ((s1 - s0) - share) / 2;
    const pieces = Math.max(1, Math.ceil(share / maxClip - 0.01));
    const len = share / pieces;
    for (let q = 0; q < pieces && total < target - 0.4; q++) {
      const l = Math.min(len, target - total);
      if (l < 0.8) break;
      const from = c0 + q * len;
      clips.push({ asset_id: s.asset_id, in: round3(from), out: round3(from + l), speed: 1, role: 'body' });
      total += l;
    }
  }
  // captions: hook text first, then the script lines spread over the clips
  const script = parseJSON(post.script, []) || [];
  const lines = [post.hook, ...script.map((s) => s.text || s.voice).filter(Boolean)].filter((v, i, a) => v && a.indexOf(v) === i);
  const captions = [];
  let t = 0;
  clips.forEach((c, i) => { const d = (c.out - c.in) / c.speed; const text = i === 0 ? post.hook : lines[i] || ''; if (text) captions.push({ t0: round3(t), t1: round3(t + d), text, style: i === 0 ? 'hook' : 'caption' }); t += d; });
  const boxes = {};
  for (const a of analysis?.assets || []) if (a.boxes?.length) boxes[a.asset_id] = a.boxes;
  return {
    variant, size: [W, H], fps: 30, seconds: round3(t + (kit.outro ? 2 : 0)),
    clips, transition: variant === 'calm' ? 'fade' : 'cut', transition_ms: variant === 'calm' ? 350 : 0, zoom: variant !== 'calm',
    captions, caption_style: { size: 64, color: kit.colors.text, box: 'rgba(0,0,0,.55)', accent: kit.colors.gold, font: kit.font },
    color: { brightness: 1.05, contrast: 1.08, saturate: 1.12 },
    audio: { original: true, original_volume: 0.9, music_asset_id: null, music_volume: 0.35, duck: true, enhance: true },
    blur: { plates: true, faces: true, boxes, manual: [] },
    brand: { frame: kit.frame, logo: kit.watermark, logo_asset_id: kit.logo_asset_id, outro: kit.outro, outro_text: kit.outro_text, colors: kit.colors },
    cover: { at: clips[0] ? 0.5 : 0, title: post.hook || post.title },
  };
}

// ---- edit commands in plain Arabic (deterministic first, AI for the rest) ----
export function applyEditCommandLocal(plan, text) {
  const raw = String(text || '').trim();
  // normalise Arabic: diacritics, hamza forms, taa marbuta, alef maqsura, Arabic digits
  const t = ' ' + raw.replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/\s+/g, ' ').toLowerCase() + ' ';
  const has = (re) => re.test(t);
  const lastIdx = (re) => { let i = -1; for (const m of t.matchAll(new RegExp(re.source, 'g'))) i = m.index; return i; };
  const p = structuredClone(plan);
  p.color = { brightness: 1, contrast: 1, saturate: 1, warmth: 0, ...(p.color || {}) };
  p.audio = { original: true, original_volume: 0.9, music_volume: 0.35, ...(p.audio || {}) };
  p.caption_style = { size: 64, ...(p.caption_style || {}) };
  p.brand = { ...(p.brand || {}) };
  // captions travel with their clips; the hook text always opens the video
  const hookText = (p.captions || []).find((c) => c.style === 'hook')?.text || p.captions?.[0]?.text || '';
  p.clips.forEach((c, i) => { c._cap = p.captions?.[i]?.text || ''; });
  // ---- numbers: digits or words, seconds or minutes ----
  const WORDS = { 'واحد': 1, 'وحده': 1, 'ثنتين': 2, 'اثنين': 2, 'ثلاث': 3, 'ثلاثه': 3, 'اربع': 4, 'اربعه': 4, 'خمس': 5, 'خمسه': 5, 'ست': 6, 'سته': 6, 'سبع': 7, 'سبعه': 7, 'ثمان': 8, 'ثمانيه': 8, 'تسع': 9, 'تسعه': 9, 'عشر': 10, 'عشره': 10, 'خمستعش': 15, 'خمسطعش': 15, 'عشرين': 20, 'خمسه وعشرين': 25, 'ثلاثين': 30 };
  const num = (s) => (/^\d+(\.\d+)?$/.test(s) ? Number(s) : WORDS[s] ?? null);
  let secs = null;
  if (has(/ نص دقيقه /)) secs = 30;
  else { const m = t.match(/ (\d+(?:\.\d+)?|[\u0600-\u06FF]+(?: و[\u0600-\u06FF]+)?) ?(ث|ثانيه|ثواني|ثوان|sec|s|دقيقه|دقايق) /); if (m && num(m[1]) != null) secs = num(m[1]) * (/دقيق|دقايق/.test(m[2]) ? 60 : 1); else if (has(/ ثانيه وحده /)) secs = 1; }
  if (secs == null && has(/ دقيقه /)) secs = 60;
  // ---- which clip: ordinal (with or without ال), number, last ----
  const ORD = { 'اول': 1, 'اولي': 1, 'ثاني': 2, 'ثالث': 3, 'ثالثه': 3, 'رابع': 4, 'رابعه': 4, 'خامس': 5, 'خامسه': 5, 'سادس': 6, 'سادسه': 6, 'سابع': 7, 'سابعه': 7, 'اخر': -1, 'اخير': -1, 'اخيره': -1 };
  const which = () => {
    for (const tok of t.trim().split(' ')) {
      const withAl = /^(عال|بال|لل|وال|ال)/.test(tok);
      const w = tok.replace(/^(عال|بال|لل|وال|ال)/, '');
      if (w === 'ثانيه' && withAl) return 2; // «الثانية» = the second clip; «ثانية» alone = a second of time
      if (ORD[w] != null && w !== 'ثانيه') return ORD[w] === -1 ? p.clips.length : ORD[w];
    }
    const m = t.match(/(?:لقطه|مقطع|كليب)\s*(?:رقم\s*)?(\d+)/); return m ? Number(m[1]) : null;
  };
  const NEG = /(بدون|شيل|بلاش|الغي|احذف|امسح|وقف|لا بدي)/;
  const UP = /(ارفع|علي|زيد|اعلي|كثر|اكثر|اقوي)/, DOWN = /(وطي|خفف|اخفض|نزل|قلل|اوطي|اخف)/;
  let did = null;
  const total = () => p.clips.reduce((a, c) => a + (c.out - c.in) / (c.speed || 1), 0);
  if (has(/(تمويه|بلور|blur|غبش)/)) return { plan, did: null }; // plate blur is never changed from chat
  if (has(/(انتقال|ترانزشن|transition|fade| فيد )/) || has(/ قص مباشر /)) {
    if (has(NEG) || has(/ قص مباشر /)) { p.transition = 'cut'; p.transition_ms = 0; did = 'قص مباشر بدون انتقالات'; } else { p.transition = 'fade'; p.transition_ms = 350; did = 'انتقالات ناعمة'; }
  } else if (has(/(اطار|فريم|برواز)/)) {
    if (has(NEG)) { p.brand.frame = false; did = 'شلت الإطار الذهبي'; } else if (has(/(رجع|حط|ضيف|اظهر|بدي)/)) { p.brand.frame = true; did = 'رجعت الإطار الذهبي'; }
  } else if (has(/(موسيق|مزيكا|اغنيه|ميوزك)/)) {
    if (has(NEG)) { p.audio.music_asset_id = null; did = 'بدون موسيقى'; }
    else if (has(DOWN)) { p.audio.music_volume = round3(Math.max(0.05, p.audio.music_volume - 0.15)); did = 'خفضت الموسيقى'; }
    else if (has(UP)) { p.audio.music_volume = round3(Math.min(1, p.audio.music_volume + 0.15)); did = 'رفعت الموسيقى'; }
  } else if (has(/ (الصوت|صوت) /)) {
    if (has(/(اكتم|سكت|كتم)/) || has(NEG)) { p.audio.original = false; did = 'كتمت الصوت الأصلي'; }
    else if (has(DOWN)) { p.audio.original_volume = round3(Math.max(0.1, p.audio.original_volume - 0.2)); did = 'خفضت صوت الفيديو'; }
    else if (has(UP)) { p.audio.original = true; p.audio.original_volume = round3(Math.min(1.5, p.audio.original_volume + 0.2)); did = 'رفعت صوت الفيديو'; }
  } else if (has(/(شيل|احذف|امسح|بلاش|الغي)/) && which()) {
    const i = which() - 1; if (p.clips[i] && p.clips.length > 1) { p.clips.splice(i, 1); did = `حذفت اللقطة ${i + 1}`; }
  } else if (has(/(بطي|بطء|بطئ|سلو|slow)/)) {
    const i = (which() || 1) - 1; if (p.clips[i]) { p.clips[i].speed = 0.6; did = `اللقطة ${i + 1} صارت بطيئة`; }
  } else if (has(/قصر/) && which()) {
    const i = which() - 1; const c = p.clips[i];
    if (c) { const by = secs != null && secs < c.out - c.in ? secs : (c.out - c.in) * 0.35; c.out = round3(Math.max(c.in + 0.8, c.out - by)); did = `قصّرت اللقطة ${i + 1}`; }
  } else if (secs != null && !which()) {
    const before = total();
    if (secs >= before - 0.3) did = `الفيديو كله ≈ ${Math.round(before)} ثانية — ما في لقطات كافية ليصير ${secs} ثانية؛ صوّروا لقطات إضافية أو استخدمي النسخة الهادئة`;
    else {
      let tot = before;
      while (tot > secs + 0.05 && p.clips.length > 1) { const c = p.clips[p.clips.length - 1]; const cut = Math.min(tot - secs, (c.out - c.in) - 0.8); if (cut <= 0.05) { tot -= (c.out - c.in) / (c.speed || 1); p.clips.pop(); } else { c.out = round3(c.out - cut * (c.speed || 1)); tot -= cut; } }
      if (tot > secs + 0.05 && p.clips.length === 1) { const c = p.clips[0]; c.out = round3(c.in + Math.max(0.8, secs * (c.speed || 1))); }
      did = `صارت المدة ≈ ${Math.round(total())} ثانية`;
    }
  } else if (has(/(اسرع|سرع|ريتم سريع|ايقاع سريع)/)) {
    p.clips.forEach((c) => { c.out = round3(c.in + Math.max(0.8, (c.out - c.in) * 0.8)); }); p.transition = 'cut'; p.transition_ms = 0; did = 'إيقاع أسرع (قصّرت كل اللقطات 20%)';
  } else if (has(/(دافي|دافيه|ادفي|ادفا|دفا)/)) { p.color.warmth = round3(Math.min(0.5, (p.color.warmth || 0) + 0.15)); did = 'ألوان أدفى';
  } else if (has(/(ابرد|بارد|بارده)/) && has(/(لون|الوان)/)) { p.color.warmth = round3(Math.max(0, (p.color.warmth || 0) - 0.15)); p.color.saturate = round3(Math.max(0.6, p.color.saturate - 0.05)); did = 'ألوان أبرد';
  } else if (has(/(تباين|كونتراست|حده)/)) {
    if (has(DOWN)) { p.color.contrast = round3(Math.max(0.8, p.color.contrast - 0.08)); did = 'خففت التباين'; } else { p.color.contrast = round3(Math.min(1.5, p.color.contrast + 0.08)); did = 'زدت التباين'; }
  } else if (has(/(الوان|لون)/) && !has(/(الخط|الكتابه|النص)/)) {
    if (has(/(طبيعي|رجع)/)) { Object.assign(p.color, { brightness: 1, contrast: 1.05, saturate: 1.1, warmth: 0 }); did = 'رجعت الألوان طبيعية'; }
    else if (has(DOWN) || has(/باهت/)) { p.color.saturate = round3(Math.max(0.6, p.color.saturate - 0.12)); did = 'ألوان أهدى'; }
    else { p.color.saturate = round3(Math.min(1.6, p.color.saturate + 0.12)); did = 'ألوان أقوى'; }
  } else if (has(/(اضاءه|ضو|ضوء|نور|افتح|فاتح|اغمق|غامق|معتم|عتمه)/)) {
    const darker = has(/(اغمق|غامق|قويه|زايده)/) || (has(DOWN) && has(/(اضاءه|ضو|ضوء|نور)/));
    if (darker) { p.color.brightness = round3(Math.max(0.7, p.color.brightness - 0.1)); did = 'خففت الإضاءة'; } else { p.color.brightness = round3(Math.min(1.5, p.color.brightness + 0.1)); did = 'رفعت الإضاءة'; }
  } else if (has(/(الخط|الكتابه|النص|الترجمه|الكابشن)/) && has(/(كبر|صغر)/)) {
    if (lastIdx(/كبر/) > lastIdx(/صغر/)) { p.caption_style.size = Math.min(110, p.caption_style.size + 10); did = 'كبّرت الخط'; } else { p.caption_style.size = Math.max(36, p.caption_style.size - 8); did = 'صغّرت الخط'; }
  } else if (has(/(الهوك|البدايه|اول لقطه|اول مشهد)/) && has(/(غير|بدل|اقوي|ثاني)/) && p.clips.length > 1) {
    const i = p.clips.reduce((b, c, k) => (k && (c.out - c.in) > (p.clips[b].out - p.clips[b].in) ? k : b), 1);
    const [c] = p.clips.splice(i, 1);
    const oldFirst = p.clips[0]; oldFirst._cap = c._cap; oldFirst.role = 'body';
    p.clips.unshift({ ...c, role: 'hook' }); did = 'بدّلت لقطة البداية';
  }
  if (did) {
    let tt = 0;
    p.captions = p.clips.map((c, i) => { const d = (c.out - c.in) / (c.speed || 1); const text = i === 0 ? hookText || c._cap : c._cap === hookText ? '' : c._cap; const cap = { t0: round3(tt), t1: round3(tt + d), text, style: i === 0 ? 'hook' : 'caption' }; tt += d; return cap; }).filter((c) => c.text);
    p.clips.forEach((c, i) => { delete c._cap; c.role = i === 0 ? 'hook' : c.role === 'hook' ? 'body' : c.role; });
    p.seconds = round3(tt + (p.brand.outro ? 2 : 0));
    return { plan: p, did };
  }
  return { plan, did: null };
}

export async function applyEditCommand(post, plan, text) {
  const local = applyEditCommandLocal(plan, text);
  if (local.did) return { ...local, usage: null, model: null };
  const HELP = 'جرّب: «خليه 15 ثانية»، «شيل اللقطة الثالثة»، «كبر الخط»، «انتقالات ناعمة»، «فتّح الإضاءة»، «ألوان أدفى»، «بدون موسيقى»';
  if (!llmAvailable()) return { plan, did: null, error: 'لم أفهم الأمر — ' + HELP };
  let r;
  try {
    r = await complete({
    system: 'أنتِ سارة محررة الفيديو. حوّلي أمر صاحب المشروع إلى خطة مونتاج معدّلة. أعيدي JSON الخطة كاملة بنفس البنية فقط، مع حقل "did" يشرح التغيير بجملة قصيرة. لا تضيفي أصولاً غير موجودة، وحافظي على blur.plates=true.',
    json: true, maxTokens: 6000, quiet: true,
    messages: [{ role: 'user', content: `الأمر: ${text}\nالخطة الحالية: ${JSON.stringify(plan)}` }],
    });
  } catch (e) { return { plan, did: null, error: `الذكاء الاصطناعي غير متاح الآن (${e.message}) — الأوامر المباشرة تشتغل بدونه: ${HELP}` }; }
  const j = parseJSON(String(r.text).replace(/^```(json)?|```$/g, '').trim(), null);
  if (!j?.clips) return { plan, did: null, error: 'تعذر تطبيق الأمر — ' + HELP, usage: r.usage, model: r.model };
  const { did, ...np } = j;
  np.blur = { ...plan.blur, ...(np.blur || {}), plates: plan.blur?.plates !== false ? true : np.blur?.plates, boxes: plan.blur?.boxes || {} };
  const ok = new Set(all(`SELECT id FROM content_assets WHERE post_id = ?`, [post.id]).map((a) => a.id));
  np.clips = (np.clips || []).filter((c) => ok.has(Number(c.asset_id)) && c.out > c.in);
  if (!np.clips.length) return { plan, did: null, error: 'تعذر تطبيق الأمر (الخطة الناتجة بدون لقطات) — ' + HELP, usage: r.usage, model: r.model };
  return { plan: np, did: did || 'تم التعديل', usage: r.usage, model: r.model };
}

// ---------------- Lian: performance analysis ----------------
export function performance(branch, { from = addDays(today(), -90), to = today() } = {}) {
  const posts = all(`SELECT p.*, (SELECT COALESCE(SUM(cost),0) FROM content_events e WHERE e.post_id = p.id) cost FROM content_posts p
                     WHERE p.branch_id = ? AND p.status = 'published' AND date(p.published_at) BETWEEN ? AND ? ORDER BY p.published_at DESC`, [branch, from, to]);
  const stats = all(`SELECT s.* FROM content_stats s JOIN content_posts p ON p.id = s.post_id WHERE p.branch_id = ?`, [branch]);
  const rows = posts.map((p) => {
    const ss = stats.filter((s) => s.post_id === p.id);
    const sum = (k) => ss.reduce((a, s) => a + (Number(s[k]) || 0), 0);
    const reach = sum('reach') || sum('views');
    const eng = sum('likes') + 2 * sum('comments') + 3 * sum('shares') + 2 * sum('saves');
    return { id: p.id, title: p.title, dept: p.dept, format: p.format, hook: p.hook, published_at: p.published_at, hour: Number((p.published_at || '').slice(11, 13)) || null,
      seconds: parseJSON(p.edit_plan, {})?.seconds || null, reach, views: sum('views'), engagement: eng, er: reach ? Math.round((eng / reach) * 1000) / 10 : null,
      messages: sum('messages'), leads: sum('leads'), spend: sum('spend'), cost: round3(p.cost), has_stats: ss.length > 0, campaign_id: p.campaign_id };
  });
  const withStats = rows.filter((r) => r.has_stats && r.reach);
  const med = (arr) => { const a = [...arr].sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : null; };
  const mReach = med(withStats.map((r) => r.reach)), mEr = med(withStats.map((r) => r.er));
  for (const r of withStats) {
    const why = [];
    const good = r.reach >= (mReach || 0) * 1.3 || (r.er || 0) >= (mEr || 0) * 1.3;
    const bad = r.reach <= (mReach || 0) * 0.7 && (r.er || 0) <= (mEr || 0) * 0.9;
    r.verdict = good ? 'ناجح' : bad ? 'ضعيف' : 'عادي';
    if (r.seconds && r.seconds > 35) why.push('أطول من 35 ثانية');
    if (r.seconds && r.seconds <= 20 && good) why.push('قصير ومركّز');
    if (r.hour != null && (r.hour < 11 || r.hour > 23)) why.push(`نُشر الساعة ${r.hour}:00 (خارج الذروة)`);
    if (r.hour != null && r.hour >= 19 && r.hour <= 22 && good) why.push('نُشر وقت الذروة المسائية');
    if (r.er != null && mEr && r.er > mEr * 1.3) why.push(`تفاعل ${r.er}% أعلى من المعتاد (${mEr}%)`);
    if (r.reach && mReach && r.reach < mReach * 0.7) why.push(`وصول ${r.reach} أقل من المعتاد (${mReach})`);
    if (r.messages > 0) why.push(`جاب ${r.messages} رسالة/استفسار`);
    r.why = why;
  }
  // by format / dept / hour
  const group = (key) => Object.values(withStats.reduce((o, r) => { const k = r[key] ?? '—'; (o[k] = o[k] || { key: k, posts: 0, reach: 0, eng: 0 }); o[k].posts++; o[k].reach += r.reach; o[k].eng += r.engagement; return o; }, {})).map((g) => ({ ...g, er: g.reach ? Math.round((g.eng / g.reach) * 1000) / 10 : null }));
  return { from, to, posts: rows, median: { reach: mReach, er: mEr }, by_format: group('format'), by_dept: group('dept'), by_hour: group('hour'), best_times: bestTimes(branch) };
}

/** campaign results: CAC & ROAS from real customers (source channel during the campaign window / promo code) */
export function campaignResults(c) {
  const from = c.start_date, to = addDays(c.end_date || c.start_date, 14);
  const ch = c.channel ? [c.channel] : ['instagram', 'facebook', 'tiktok'];
  const newCust = all(`SELECT c.id FROM customers c WHERE c.source IN (${ch.map(() => '?').join(',')}) AND (SELECT MIN(date(issued_at)) FROM invoices i WHERE i.customer_id = c.id AND i.status = 'issued') BETWEEN ? AND ?`, [...ch, from, to]).map((r) => r.id);
  let revenue = 0;
  if (newCust.length) revenue = val(`SELECT COALESCE(SUM(total),0) FROM invoices WHERE status = 'issued' AND customer_id IN (${newCust.join(',')}) AND date(issued_at) BETWEEN ? AND ?`, [from, to]) || 0;
  let promoUses = 0, promoRevenue = 0;
  if (c.promo_code) {
    try {
      const pr = one(`SELECT COUNT(*) n, COALESCE(SUM(i.total),0) rev FROM invoices i WHERE i.status = 'issued' AND i.promo_code = ? AND date(i.issued_at) BETWEEN ? AND ?`, [c.promo_code, from, to]);
      promoUses = pr?.n || 0; promoRevenue = pr?.rev || 0;
    } catch {}
  }
  const posts = all('SELECT id FROM content_posts WHERE campaign_id = ?', [c.id]).map((p) => p.id);
  const production = posts.length ? val(`SELECT COALESCE(SUM(cost),0) FROM content_events WHERE post_id IN (${posts.join(',')}) OR campaign_id = ?`, [c.id]) : val('SELECT COALESCE(SUM(cost),0) FROM content_events WHERE campaign_id = ?', [c.id]);
  const adSpend = val(`SELECT COALESCE(SUM(s.spend),0) FROM content_stats s WHERE s.post_id IN (${posts.length ? posts.join(',') : 0})`) || 0;
  const spent = round3((production || 0) + adSpend + (c.paid_status === 'approved' ? 0 : 0));
  const rev = round3(revenue + promoRevenue);
  return {
    window: { from, to }, new_customers: newCust.length, revenue: rev, promo_uses: promoUses, production_cost: round3(production || 0), ad_spend: round3(adSpend),
    cac: newCust.length && spent ? round3(spent / newCust.length) : null, roas: spent ? round3(rev / spent) : null,
    note: 'الزبون يُنسب للحملة إذا سجّل الاستقبال أن مصدره نفس قناة الحملة وكانت أول فاتورة له خلال فترة الحملة (+14 يوم)، أو استخدم كود الحملة.',
  };
}

// ---------------- pipeline summary (Issa / Lian / Sara office reports) ----------------
export function pipeline(branch, day = today()) {
  const by = Object.fromEntries(all(`SELECT status, COUNT(*) n FROM content_posts WHERE branch_id = ? GROUP BY status`, [branch]).map((r) => [r.status, r.n]));
  const overdueShoots = val(`SELECT COUNT(*) FROM content_posts WHERE branch_id = ? AND status = 'shooting' AND shoot_due < ?`, [branch, day]) || 0;
  const todayShoots = all(`SELECT id, title, dept FROM content_posts WHERE branch_id = ? AND status = 'shooting' AND shoot_due <= ? ORDER BY plan_date LIMIT 10`, [branch, day]);
  const next = all(`SELECT id, title, scheduled_at FROM content_posts WHERE branch_id = ? AND status = 'scheduled' ORDER BY scheduled_at LIMIT 5`, [branch]);
  const week = val(`SELECT COUNT(*) FROM content_posts WHERE branch_id = ? AND status = 'published' AND date(published_at) >= ?`, [branch, addDays(day, -6)]) || 0;
  const monthCost = round3(val(`SELECT COALESCE(SUM(cost),0) FROM content_events WHERE branch_id = ? AND date(created_at) >= ?`, [branch, day.slice(0, 8) + '01']) || 0);
  const paidWaiting = val(`SELECT COUNT(*) FROM content_campaigns WHERE branch_id = ? AND paid_status = 'suggested'`, [branch]) || 0;
  return { by, overdue_shoots: overdueShoots, today_shoots: todayShoots, next_scheduled: next, published_7d: week, month_cost: monthCost, paid_waiting: paidWaiting, awaiting: by.awaiting_approval || 0 };
}
