// Customer retention & loyalty engine (Customer Retention Manager).
//  - one profile per customer (phone = identity), every number pulled from issued invoices: visits, spend, profit,
//    average gap between visits, last visit per department, last odometer, next oil change, predicted next visit, CLV
//  - automatic segments: new / repeat / loyal / vip / at_risk / lapsed / complaint (thresholds editable)
//  - smart reminders per service rule (wash, oil, tires, interior cleaning, win-back) using the customer's own rhythm
//    when known; consent, quiet period, monthly cap, de-duplication and admin approval before anything is sent
//  - a random hold-out group is never messaged, so the lift of reminders can be measured honestly
import { db, all, one, insert, run, getSetting, nowLocal, today, addDays, round3 } from '../core/db.js';
import { queueMessage, intlPhone, publicUrl } from './messaging.js';
import { portalToken } from '../modules/growth.js';

db.exec(`
CREATE TABLE IF NOT EXISTS retention_reminders (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL, customer_id INTEGER NOT NULL, vehicle_id INTEGER, rule TEXT NOT NULL, due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'planned', holdout INTEGER DEFAULT 0, message_id INTEGER, reason TEXT, body TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime')), sent_at TEXT, converted_invoice_id INTEGER, converted_at TEXT,
  UNIQUE(customer_id, rule, due_date)
);
CREATE INDEX IF NOT EXISTS ix_rr_branch ON retention_reminders(branch_id, created_at);
CREATE TABLE IF NOT EXISTS marketing_spend (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL, channel TEXT NOT NULL, period_from TEXT NOT NULL, period_to TEXT NOT NULL, amount REAL NOT NULL,
  note TEXT, created_by INTEGER, created_at TEXT DEFAULT (datetime('now','localtime'))
);
`);
for (const [t, c, def] of [
  ['customers', 'source', 'TEXT'], ['customers', 'source_detail', 'TEXT'], ['customers', 'consent_reminders', 'INTEGER'], ['customers', 'consent_offers', 'INTEGER'],
  ['customers', 'consent_at', 'TEXT'], ['customers', 'consent_by', 'INTEGER'], ['customers', 'consent_channel', 'TEXT'], ['customers', 'segment', 'TEXT'],
  ['customers', 'segment_at', 'TEXT'], ['customers', 'merged_into', 'INTEGER'], ['messages', 'approved_by', 'INTEGER'], ['messages', 'approved_at', 'TEXT'],
]) if (!db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`);

export const SOURCES = {
  facebook: 'فيسبوك', instagram: 'إنستغرام', google_maps: 'خرائط جوجل', tiktok: 'تيك توك', friend: 'توصية صديق',
  influencer: 'مؤثر / صانع محتوى', walk_by: 'المرور من أمام المركز', other: 'مصدر آخر',
};
export const SEGMENTS = {
  new: 'زبون جديد', repeat: 'زبون متكرر', loyal: 'زبون دائم', vip: 'زبون VIP', at_risk: 'معرّض للانقطاع', lapsed: 'زبون منقطع', complaint: 'لديه شكوى',
};
export const RULE_KINDS = { wash: 'تذكير الغسيل', oil: 'تذكير تغيير الزيت', tires: 'فحص الإطارات', interior: 'التنظيف الداخلي (دراي كلين)', winback: 'استرجاع زبون منقطع' };

const DEFAULTS = {
  enabled: true, require_consent: true, approval_required: true, holdout_pct: 10, min_gap_days: 7, max_per_month: 3, attribution_days: 14,
  segments: { new_days: 60, loyal_visits: 5, vip_spend: 300, vip_top_pct: 5, at_risk_factor: 1.6, at_risk_min_days: 45, lapsed_days: 120, complaint_days: 30 },
  clv_years: 3, clv_keep_rate: 0.6, // CLV = yearly revenue × (1 + keep + keep² …) — a share of customers is lost every year
  rules: {
    wash: { enabled: true, dept: 'wash', keywords: 'غسيل', personal: true, interval_days: 14, min_days: 7, max_days: 45, lead_days: 0,
      template: 'مرحبا {name} 👋 صار وقت غسيل سيارتك {car} 🚗✨ — بنستناك في {branch}. احجز دورك: {book}' },
    oil: { enabled: true, dept: 'oil', keywords: '', personal: false, interval_days: 90, lead_days: 3,
      template: 'مرحبا {name}، موعد تغيير زيت سيارتك {car} قرب ({due}). حافظ على محركك — نستناك في {branch}. احجز: {book}' },
    tires: { enabled: true, dept: 'tires', keywords: '', personal: false, interval_days: 180, lead_days: 0,
      template: 'مرحبا {name}، صار لسيارتك {car} 6 شهور بدون فحص إطارات. فحص الضغط والترصيص بيحميك وبيوفر عليك — نستناك في {branch}.' },
    interior: { enabled: true, dept: 'wash', keywords: 'فرش|بخار|دراي|داخلي|كنب|سجاد', personal: true, interval_days: 60, min_days: 30, max_days: 120, lead_days: 0,
      template: 'مرحبا {name}، صار وقت تنظيف داخلي عميق لسيارتك {car} (فرش وسجاد بالبخار) — نستناك في {branch}.' },
    winback: { enabled: true, dept: '', keywords: '', personal: false, interval_days: 60, lead_days: 0,
      template: 'مرحبا {name}، اشتقنالك في {branch} 💛 صار زمان من آخر زيارة. {offer}' },
  },
  winback_offer: 'عند زيارتك الجاية خصم 10% على أي خدمة.',
};
const merge = (a, b) => { const o = { ...a }; for (const [k, v] of Object.entries(b || {})) o[k] = v && typeof v === 'object' && !Array.isArray(v) && typeof a[k] === 'object' ? merge(a[k], v) : v; return o; };
export const settings = () => merge(DEFAULTS, getSetting('retention') || {});
const days = (a, b) => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86400000);

// ---------------- profiles ----------------
/** metrics for every customer of the branch (or one customer) straight from issued invoices */
export function profiles(branch, customerId = null, day = today()) {
  const where = customerId ? 'c.id = ?' : 'c.branch_id = ? AND c.merged_into IS NULL';
  const rows = all(
    `SELECT c.id, c.name, c.phone, c.created_at, c.source, c.consent_reminders, c.consent_offers, c.no_messages, c.segment,
            COUNT(DISTINCT date(i.issued_at)) visits, COUNT(i.id) invoices, COALESCE(SUM(i.total),0) spent, COALESCE(SUM(i.total - i.tax - i.cost_total),0) profit,
            MIN(i.issued_at) first_visit, MAX(i.issued_at) last_visit,
            COUNT(DISTINCT CASE WHEN i.issued_at >= date(?, '-365 days') THEN date(i.issued_at) END) visits_12m,
            COALESCE(SUM(CASE WHEN i.issued_at >= date(?, '-365 days') THEN i.total END),0) spent_12m
     FROM customers c LEFT JOIN invoices i ON i.customer_id = c.id AND i.status = 'issued'
     WHERE ${where} GROUP BY c.id`, [day, day, customerId || branch]);
  if (!rows.length) return [];
  const cfg = settings();
  const ids = rows.map((r) => r.id);
  const inList = `(${ids.map(() => '?').join(',')})`;
  // last visit per department and per rule keywords
  const deptLast = {};
  for (const x of all(`SELECT i.customer_id cid, l.dept, l.description, i.issued_at at FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
                       WHERE i.status = 'issued' AND l.kind = 'service' AND i.customer_id IN ${inList} ORDER BY i.issued_at`, ids)) {
    const d = (deptLast[x.cid] ||= {});
    (d[x.dept] ||= []).push({ at: x.at, desc: x.description });
  }
  const complaints = new Set(all(`SELECT DISTINCT customer_id FROM feedback WHERE customer_id IN ${inList} AND score <= ? AND resolved_at IS NULL AND created_at >= date(?, ?)`,
    [...ids, Number(getSetting('feedback')?.low_score ?? 3), day, `-${cfg.segments.complaint_days} days`]).map((x) => x.customer_id));
  const vehicles = {};
  for (const v of all(`SELECT id, customer_id, plate, make, model, year, odometer FROM vehicles WHERE customer_id IN ${inList}`, ids)) (vehicles[v.customer_id] ||= []).push(v);
  const spends = rows.filter((r) => r.spent_12m > 0).map((r) => r.spent_12m).sort((a, b) => b - a);
  const vipCut = spends.length ? spends[Math.max(0, Math.ceil(spends.length * cfg.segments.vip_top_pct / 100) - 1)] : Infinity;
  return rows.map((r) => {
    const gap = r.visits > 1 ? round3(days(r.first_visit, r.last_visit) / (r.visits - 1)) : null;
    const since = r.last_visit ? days(r.last_visit, day) : null;
    const avgTicket = r.invoices ? round3(r.spent / r.invoices) : 0;
    const perYear = r.visits > 1 && gap ? Math.min(26, 365 / Math.max(gap, 7)) : Math.max(1, r.visits_12m);
    const keep = Math.max(0, Math.min(0.95, num(cfg.clv_keep_rate, 0.6)));
    const yearsW = Array.from({ length: Math.max(1, Math.round(cfg.clv_years)) }, (_, i) => keep ** i).reduce((a, b) => a + b, 0);
    const clv = round3(avgTicket * perYear * yearsW);
    const margin = r.spent > 0 ? r.profit / r.spent : 0;
    const p = {
      ...r, spent: round3(r.spent), profit: round3(r.profit), avg_ticket: avgTicket, avg_gap_days: gap, days_since: since,
      next_visit: r.last_visit && gap ? addDays(r.last_visit.slice(0, 10), Math.round(gap)) : null, clv, clv_profit: round3(clv * margin),
      depts: Object.fromEntries(Object.entries(deptLast[r.id] || {}).map(([k, v]) => [k, { last: v[v.length - 1].at, count: v.length }])),
      lines: deptLast[r.id] || {}, vehicles: vehicles[r.id] || [], complaint: complaints.has(r.id),
    };
    p.segment = classify(p, cfg, vipCut);
    return p;
  });
}

export function classify(p, cfg = settings(), vipCut = Infinity) {
  const s = cfg.segments;
  if (p.complaint) return 'complaint';
  if (!p.visits) return 'new';
  if (p.days_since >= s.lapsed_days) return 'lapsed';
  const riskAfter = p.avg_gap_days ? Math.max(s.at_risk_min_days, p.avg_gap_days * s.at_risk_factor) : s.new_days;
  if (p.days_since >= riskAfter) return 'at_risk';
  if (p.spent_12m >= s.vip_spend || (p.spent_12m > 0 && p.spent_12m >= vipCut && p.visits >= 3)) return 'vip';
  if (p.visits_12m >= s.loyal_visits) return 'loyal';
  if (p.visits >= 2) return 'repeat';
  return 'new';
}

/** store segments on the customer rows (used by lists, campaigns and the agent) */
export function refreshSegments(branch, day = today()) {
  const ps = profiles(branch, null, day);
  const stmt = db.prepare('UPDATE customers SET segment = ?, segment_at = ? WHERE id = ? AND COALESCE(segment, \'\') != ?');
  let changed = 0;
  for (const p of ps) changed += stmt.run(p.segment, nowLocal(), p.id, p.segment).changes;
  return { customers: ps.length, changed };
}

// ---------------- reminders ----------------
const holdoutFor = (customerId, pct) => pct > 0 && ((customerId * 2654435761) >>> 0) % 100 < pct; // stable per customer
function lastMatching(p, rule) {
  const list = rule.dept ? p.lines[rule.dept] || [] : Object.values(p.lines).flat();
  const re = rule.keywords ? new RegExp(rule.keywords) : null;
  const hits = list.filter((x) => !re || re.test(x.desc)).sort((a, b) => a.at.localeCompare(b.at));
  return hits;
}
function oilDue(customerId) {
  return one(`SELECT json_extract(l.meta,'$.next_change_date') due, json_extract(l.meta,'$.next_change_km') km, i.vehicle_id, i.issued_at FROM invoice_lines l
              JOIN invoices i ON i.id = l.invoice_id WHERE i.customer_id = ? AND i.status='issued' AND l.dept='oil' ORDER BY i.issued_at DESC LIMIT 1`, [customerId]);
}
/** when each rule is due for one customer profile (null = not due / not applicable) */
export function dueDates(p, cfg = settings(), day = today()) {
  const out = [];
  for (const [key, rule] of Object.entries(cfg.rules)) {
    if (!rule.enabled) continue;
    if (key === 'winback') {
      if ((p.segment === 'at_risk' || p.segment === 'lapsed') && p.last_visit) out.push({ rule: key, due: day, why: `آخر زيارة قبل ${p.days_since} يوم` });
      continue;
    }
    if (key === 'oil') {
      const o = oilDue(p.id);
      if (!o) continue;
      const due = o.due || addDays(o.issued_at.slice(0, 10), rule.interval_days);
      out.push({ rule: key, due: addDays(due, -rule.lead_days), target: due, vehicle_id: o.vehicle_id, why: o.due ? `موعد الزيت المسجل ${due}${o.km ? ` أو ${o.km} كم` : ''}` : `${rule.interval_days} يوم من آخر تغيير` });
      continue;
    }
    const hits = lastMatching(p, rule);
    if (!hits.length) continue;
    let interval = rule.interval_days, why = `كل ${interval} يوم`;
    if (rule.personal && hits.length >= 3) {
      const gaps = hits.slice(1).map((h, i) => days(hits[i].at, h.at)).filter((g) => g > 0);
      if (gaps.length) {
        const med = gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
        interval = Math.min(rule.max_days || 999, Math.max(rule.min_days || 1, med));
        why = `معدّله الشخصي كل ${interval} يوم`;
      }
    }
    const last = hits[hits.length - 1].at.slice(0, 10);
    out.push({ rule: key, due: addDays(last, interval - (rule.lead_days || 0)), target: addDays(last, interval), why: `${why} — آخر مرة ${last}` });
  }
  return out;
}

const fill = (tpl, v) => String(tpl).replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '');
/** messages actually sent / waiting for this customer recently (anti-spam) */
function recentContacts(customerId, day) {
  return all(`SELECT created_at FROM messages WHERE customer_id = ? AND kind IN ('retention','campaign','oil_reminder') AND status NOT IN ('failed','rejected') AND created_at >= date(?, '-31 days')`, [customerId, day]);
}

/**
 * The daily run: refresh segments, find due reminders, apply consent / spam limits / hold-out, and queue the messages
 * (waiting for admin approval when approval_required). dry=true only reports. Returns a summary.
 */
export function runRetention(branch, { day = today(), dry = false, userId = null } = {}) {
  const cfg = settings();
  if (!cfg.enabled && !dry) return { disabled: true };
  if (!dry) refreshSegments(branch, day);
  const b = one('SELECT name, short_name FROM branches WHERE id = ?', [branch]) || {};
  const book = (getSetting('messaging')?.public_url || process.env.PUBLIC_URL || '').replace(/\/+$/, '') + '/book';
  const out = { due: 0, queued: 0, holdout: 0, skipped: {}, items: [] };
  const skip = (why) => { out.skipped[why] = (out.skipped[why] || 0) + 1; };
  for (const p of profiles(branch, null, day)) {
    if (!p.visits) continue;
    for (const d of dueDates(p, cfg, day)) {
      if (d.due > day) continue;
      // too old to be useful (missed for long): only the win-back rule handles those
      if (d.rule !== 'winback' && d.target && days(d.target, day) > 30) continue;
      const dueKey = d.rule === 'winback' ? addDays(p.last_visit.slice(0, 10), 1) : (d.target || d.due);
      // one reminder per customer + rule + due date; one held back (no consent, too soon…) is checked again on later days
      const prev = one('SELECT id, status FROM retention_reminders WHERE customer_id = ? AND rule = ? AND due_date = ?', [p.id, d.rule, dueKey]);
      if (prev && prev.status !== 'skipped') continue;
      if (prev && !dry) run('DELETE FROM retention_reminders WHERE id = ?', [prev.id]);
      out.due++;
      const consentField = d.rule === 'winback' ? 'consent_offers' : 'consent_reminders';
      let reason = null;
      if (p.no_messages) reason = 'العميل طلب عدم مراسلته';
      else if (cfg.require_consent && p[consentField] !== 1) reason = 'لا توجد موافقة مسجلة على الرسائل';
      else if (!intlPhone(p.phone)) reason = 'لا يوجد رقم موبايل صالح';
      else if (p.segment === 'complaint') reason = 'لديه شكوى مفتوحة — تواصل شخصي أولاً';
      else {
        const recent = recentContacts(p.id, day);
        if (recent.some((m) => m.created_at.slice(0, 10) >= addDays(day, -cfg.min_gap_days))) reason = `تواصلنا معه خلال آخر ${cfg.min_gap_days} أيام`;
        else if (recent.length >= cfg.max_per_month) reason = `وصل الحد الشهري (${cfg.max_per_month} رسائل)`;
      }
      const car = p.vehicles.find((v) => v.id === d.vehicle_id) || p.vehicles[0];
      const body = fill(cfg.rules[d.rule].template, {
        name: (p.name || '').split(' ')[0] || 'عميلنا', car: car ? [car.make, car.model].filter(Boolean).join(' ') || car.plate : '', branch: b.short_name || b.name || 'الراشد',
        due: d.target || '', book, offer: cfg.winback_offer,
      }) + (cfg.stop_link !== false && !dry ? `
لإيقاف رسائل المركز: ${publicUrl('/stop/' + portalToken(p.id))}` : '');
      const holdout = !reason && holdoutFor(p.id, num(cfg.holdout_pct));
      const item = { customer_id: p.id, name: p.name, rule: d.rule, due_date: dueKey, why: d.why, segment: p.segment, holdout, reason, body };
      out.items.push(item);
      if (dry) { if (reason) skip(reason); else if (holdout) out.holdout++; else out.queued++; continue; }
      const rid = insert('retention_reminders', { branch_id: branch, customer_id: p.id, vehicle_id: car?.id || null, rule: d.rule, due_date: dueKey,
        status: reason ? 'skipped' : holdout ? 'holdout' : 'queued', holdout: holdout ? 1 : 0, reason, body });
      if (reason) { skip(reason); continue; }
      if (holdout) { out.holdout++; continue; }
      const m = queueMessage({ branch_id: branch, customer_id: p.id, phone: p.phone, kind: 'retention', body, ref_type: 'retention', ref_id: rid, created_by: userId,
        approval: cfg.approval_required });
      if (m.id) { run('UPDATE retention_reminders SET message_id = ? WHERE id = ?', [m.id, rid]); out.queued++; }
      else { run(`UPDATE retention_reminders SET status = 'skipped', reason = ? WHERE id = ?`, [m.skipped, rid]); skip(m.skipped); }
    }
  }
  return out;
}
const num = (x, d = 0) => (Number.isFinite(Number(x)) ? Number(x) : d);

/** mark reminders whose customer came back within the attribution window (sent and hold-out alike) */
export function markConversions(branch, day = today()) {
  const win = settings().attribution_days;
  let n = 0;
  for (const r of all(`SELECT r.*, COALESCE(m.sent_at, r.created_at) base FROM retention_reminders r LEFT JOIN messages m ON m.id = r.message_id
                       WHERE r.branch_id = ? AND r.converted_at IS NULL AND r.status IN ('queued','sent','holdout') AND r.created_at >= date(?, '-60 days')`, [branch, day])) {
    const inv = one(`SELECT id, issued_at FROM invoices WHERE customer_id = ? AND status = 'issued' AND issued_at > ? AND issued_at <= datetime(?, ?) ORDER BY issued_at LIMIT 1`,
      [r.customer_id, r.base, r.base, `+${win} days`]);
    if (inv) { run('UPDATE retention_reminders SET converted_invoice_id = ?, converted_at = ? WHERE id = ?', [inv.id, inv.issued_at, r.id]); n++; }
  }
  return n;
}

// ---------------- dashboard ----------------
export function dashboard(branch, from, to, day = today()) {
  const cfg = settings();
  const ps = profiles(branch, null, day);
  const known = ps.filter((p) => p.visits > 0);
  const inPeriod = (s) => s && s.slice(0, 10) >= from && s.slice(0, 10) <= to;
  const newC = known.filter((p) => inPeriod(p.first_visit));
  const periodInv = all(`SELECT customer_id, total, issued_at FROM invoices WHERE branch_id = ? AND status = 'issued' AND date(issued_at) BETWEEN ? AND ?`, [branch, from, to]);
  const firstOf = Object.fromEntries(known.map((p) => [p.id, p.first_visit]));
  const returningIds = new Set(periodInv.filter((i) => i.customer_id && firstOf[i.customer_id] && firstOf[i.customer_id].slice(0, 10) < from).map((i) => i.customer_id));
  const revReturning = periodInv.filter((i) => returningIds.has(i.customer_id)).reduce((a, i) => a + i.total, 0);
  const revAll = periodInv.reduce((a, i) => a + i.total, 0);
  // N-day retention: customers whose first visit is at least N days old (last 12 months) and who came back within N days
  const retention = {};
  for (const n of [30, 60, 90]) {
    const cohort = known.filter((p) => p.first_visit.slice(0, 10) <= addDays(day, -n) && p.first_visit.slice(0, 10) >= addDays(day, -365 - n));
    const back = cohort.filter((p) => one(`SELECT 1 x FROM invoices WHERE customer_id = ? AND status='issued' AND date(issued_at) > date(?) AND date(issued_at) <= date(?, ?) LIMIT 1`,
      [p.id, p.first_visit, p.first_visit, `+${n} days`]));
    retention[n] = { cohort: cohort.length, returned: back.length, rate: cohort.length ? round3((back.length / cohort.length) * 100) : null };
  }
  // churn: active 90–180 days ago, no visit in the last 90 days
  const prevActive = all(`SELECT DISTINCT customer_id FROM invoices WHERE branch_id = ? AND status='issued' AND customer_id IS NOT NULL AND date(issued_at) BETWEEN date(?, '-180 days') AND date(?, '-91 days')`, [branch, day, day]).map((x) => x.customer_id);
  const stillActive = new Set(all(`SELECT DISTINCT customer_id FROM invoices WHERE branch_id = ? AND status='issued' AND date(issued_at) > date(?, '-91 days')`, [branch, day]).map((x) => x.customer_id));
  const churned = prevActive.filter((id) => !stillActive.has(id)).length;
  // reminders vs hold-out
  const rr = all(`SELECT r.rule, r.status, r.holdout, r.converted_at, r.converted_invoice_id, i.total FROM retention_reminders r LEFT JOIN invoices i ON i.id = r.converted_invoice_id
                  WHERE r.branch_id = ? AND date(r.created_at) BETWEEN ? AND ?`, [branch, from, to]);
  const sentR = rr.filter((r) => !r.holdout && r.status === 'sent'), holdR = rr.filter((r) => r.holdout);
  const rate = (a) => (a.length ? round3((a.filter((r) => r.converted_at).length / a.length) * 100) : null);
  const msgs = one(`SELECT COUNT(*) n, SUM(CASE WHEN status='sent' THEN 1 ELSE 0 END) sent, SUM(CASE WHEN status='pending_approval' THEN 1 ELSE 0 END) waiting
                    FROM messages WHERE branch_id = ? AND kind IN ('retention','campaign','oil_reminder') AND date(created_at) BETWEEN ? AND ?`, [branch, from, to]);
  // rewards: redeemed points value + free subscription washes vs revenue of the customers who redeemed
  const pv = num(getSetting('loyalty')?.point_value, 0.01);
  const red = one(`SELECT COALESCE(-SUM(points),0) pts, COUNT(DISTINCT customer_id) n FROM loyalty_moves WHERE branch_id = ? AND kind = 'redeem' AND date(created_at) BETWEEN ? AND ?`, [branch, from, to]);
  const redCust = all(`SELECT DISTINCT customer_id FROM loyalty_moves WHERE branch_id = ? AND kind = 'redeem' AND date(created_at) BETWEEN ? AND ?`, [branch, from, to]).map((x) => x.customer_id);
  const redRev = redCust.length ? periodInv.filter((i) => redCust.includes(i.customer_id)).reduce((a, i) => a + i.total, 0) : 0;
  const bonus = one(`SELECT COALESCE(SUM(points),0) p FROM loyalty_moves WHERE branch_id = ? AND kind IN ('bonus','referral','feedback','milestone') AND date(created_at) BETWEEN ? AND ?`, [branch, from, to]).p;
  // acquisition by source + CAC
  const spend = all(`SELECT channel, SUM(amount) amount FROM marketing_spend WHERE branch_id = ? AND period_to >= ? AND period_from <= ? GROUP BY channel`, [branch, from, to]);
  const spendBy = Object.fromEntries(spend.map((s) => [s.channel, s.amount]));
  const bySource = Object.keys({ ...SOURCES, unknown: 1 }).map((k) => {
    const cs = newC.filter((p) => (p.source || 'unknown') === k);
    const rev = cs.reduce((a, p) => a + p.spent, 0), prof = cs.reduce((a, p) => a + p.profit, 0);
    return { source: k, label: SOURCES[k] || 'غير مسجل', customers: cs.length, revenue: round3(rev), profit: round3(prof), spend: round3(spendBy[k] || 0),
      cac: cs.length && spendBy[k] ? round3(spendBy[k] / cs.length) : null, roi: spendBy[k] ? round3(((prof - spendBy[k]) / spendBy[k]) * 100) : null };
  }).filter((s) => s.customers || s.spend);
  const seg = Object.fromEntries(Object.keys(SEGMENTS).map((k) => [k, ps.filter((p) => p.segment === k && (k === 'new' ? p.visits > 0 : true)).length]));
  const consent = { yes: ps.filter((p) => p.consent_reminders === 1).length, no: ps.filter((p) => p.consent_reminders === 0 || p.no_messages).length };
  consent.unknown = ps.length - consent.yes - consent.no;
  return {
    period: { from, to }, customers: ps.length, active: known.length,
    new_customers: newC.length, returning_customers: returningIds.size,
    retention, churn: { base: prevActive.length, churned, rate: prevActive.length ? round3((churned / prevActive.length) * 100) : null },
    avg_ticket: periodInv.length ? round3(revAll / periodInv.length) : 0,
    visits_per_customer: known.length ? round3(known.reduce((a, p) => a + p.visits_12m, 0) / Math.max(1, known.filter((p) => p.visits_12m).length)) : 0,
    clv_avg: known.length ? round3(known.reduce((a, p) => a + p.clv, 0) / known.length) : 0,
    revenue: round3(revAll), revenue_returning: round3(revReturning), revenue_returning_pct: revAll ? round3((revReturning / revAll) * 100) : null,
    messages: { total: msgs.n || 0, sent: msgs.sent || 0, waiting: msgs.waiting || 0 },
    reminders: { sent: sentR.length, converted: sentR.filter((r) => r.converted_at).length, rate: rate(sentR), revenue: round3(sentR.reduce((a, r) => a + (r.total || 0), 0)),
      holdout: holdR.length, holdout_converted: holdR.filter((r) => r.converted_at).length, holdout_rate: rate(holdR),
      by_rule: Object.keys(RULE_KINDS).map((k) => ({ rule: k, label: RULE_KINDS[k], sent: sentR.filter((r) => r.rule === k).length, converted: sentR.filter((r) => r.rule === k && r.converted_at).length })) },
    rewards: { points_redeemed: red.pts, cost: round3(red.pts * pv), customers: red.n, revenue_from_them: round3(redRev), bonus_points: bonus },
    segments: seg, consent, by_source: bySource, settings: { holdout_pct: cfg.holdout_pct, attribution_days: cfg.attribution_days },
  };
}

/** the agent / owner asks for a targeted follow-up: messages are prepared for approval only, with the same consent + anti-spam rules */
export function prepareSegmentMessages(branch, { segment, body, limit = 50, userId = null, day = today() }) {
  const cfg = settings();
  if (!SEGMENTS[segment]) return { error: 'تصنيف غير معروف' };
  if (!body || String(body).length < 10) return { error: 'نص الرسالة مطلوب' };
  const ps = profiles(branch, null, day).filter((p) => p.segment === segment).sort((a, b) => b.profit - a.profit);
  const out = { audience: ps.length, prepared: 0, skipped: {} };
  for (const p of ps) {
    if (out.prepared >= Math.min(200, limit)) break;
    let reason = null;
    if (p.no_messages) reason = 'أوقف الرسائل';
    else if (cfg.require_consent && p.consent_offers !== 1 && p.consent_reminders !== 1) reason = 'بدون موافقة';
    else if (!intlPhone(p.phone)) reason = 'بدون موبايل';
    else if (segment !== 'complaint' && p.complaint) reason = 'لديه شكوى مفتوحة';
    else if (recentContacts(p.id, day).some((m) => m.created_at.slice(0, 10) >= addDays(day, -cfg.min_gap_days))) reason = 'تواصلنا معه مؤخراً';
    if (reason) { out.skipped[reason] = (out.skipped[reason] || 0) + 1; continue; }
    const text = fill(body, { name: (p.name || '').split(' ')[0] || 'عميلنا', car: p.vehicles[0] ? [p.vehicles[0].make, p.vehicles[0].model].filter(Boolean).join(' ') : '', branch: 'الراشد' })
      + (cfg.stop_link !== false ? `\nلإيقاف رسائل المركز: ${publicUrl('/stop/' + portalToken(p.id))}` : '');
    const m = queueMessage({ branch_id: branch, customer_id: p.id, phone: p.phone, kind: 'retention', body: text, created_by: userId, approval: true });
    if (m.id) out.prepared++; else out.skipped[m.skipped] = (out.skipped[m.skipped] || 0) + 1;
  }
  return out;
}

/** the daily report of the Customer Retention Manager (deterministic, from the data) */
export function retentionReport(branch, day = today()) {
  const d = dashboard(branch, addDays(day, -29), day, day);
  const ps = profiles(branch, null, day).filter((p) => p.visits > 0);
  const findings = [];
  const add = (level, text, extra = {}) => findings.push({ level, text, ...extra });
  const risk = ps.filter((p) => p.segment === 'at_risk').sort((a, b) => b.profit - a.profit);
  const lapsed = ps.filter((p) => p.segment === 'lapsed').sort((a, b) => b.profit - a.profit);
  const complaints = ps.filter((p) => p.segment === 'complaint');
  const waiting = d.messages.waiting;
  if (complaints.length) add('alert', `${complaints.length} زبون لديه شكوى مفتوحة (${complaints.slice(0, 3).map((p) => p.name).join('، ')}) — يحتاج اتصالاً شخصياً من الإدارة قبل أي رسالة تسويقية.`, { action: 'complaints' });
  if (risk.length) add('warn', `${risk.length} زبون معرّض للانقطاع (تأخر أكثر من معدّله المعتاد). الأعلى ربحية: ${risk.slice(0, 3).map((p) => `${p.name} (${Math.round(p.profit)} د.أ ربح، غائب ${p.days_since} يوم)`).join('، ')}.`, { action: 'at_risk', count: risk.length });
  if (lapsed.length) add('info', `${lapsed.length} زبون منقطع (أكثر من ${settings().segments.lapsed_days} يوم) — خسارة محتملة ≈ ${Math.round(lapsed.reduce((a, p) => a + p.clv, 0) / 3)} د.أ سنوياً.`, { action: 'lapsed' });
  if (waiting) add('warn', `${waiting} رسالة متابعة جاهزة بانتظار موافقتك في «عودة الزبائن ← بانتظار موافقتك».`, { action: 'approvals' });
  if (d.consent.unknown > d.consent.yes) add('info', `${d.consent.unknown} زبون لم يُسأل بعد عن موافقته على الرسائل — بدون موافقة لا نقدر نذكّرهم. اطلب من الاستقبال سؤالهم بالزيارة الجاية.`);
  if (d.retention[30].rate != null) add(d.retention[30].rate >= 40 ? 'good' : 'info', `نسبة عودة الزبون الجديد خلال 30 يوم: ${d.retention[30].rate}% (${d.retention[30].returned} من ${d.retention[30].cohort}).`);
  if (d.churn.rate != null) add(d.churn.rate > 30 ? 'warn' : 'good', `معدل الانقطاع: ${d.churn.rate}% من الزبائن النشطين قبل 3–6 أشهر لم يرجعوا.`);
  const r = d.reminders;
  if (r.sent >= 10 && r.holdout >= 5) add(r.rate > r.holdout_rate ? 'good' : 'warn', `التذكيرات: رجع ${r.rate}% ممن وصلهم تذكير مقابل ${r.holdout_rate}% من مجموعة المقارنة — ${r.rate > r.holdout_rate ? 'التذكيرات تجيب زبائن فعلاً' : 'لا أثر واضح بعد، سأراجع النصوص والتوقيت'}.`);
  // personalised suggestions: what each valuable customer is due for
  const upsell = [];
  for (const p of ps.filter((x) => x.segment === 'vip' || x.segment === 'loyal').slice(0, 200)) {
    const due = dueDates(p, settings(), day).filter((x) => x.rule !== 'winback' && x.due <= addDays(day, 7) && x.due >= addDays(day, -7));
    if (due.length) upsell.push({ customer: p.name, due: due.map((x) => RULE_KINDS[x.rule]).join(' + ') });
  }
  if (upsell.length) add('info', `${upsell.length} زبون دائم/VIP مستحق خدمة هذا الأسبوع، مثل: ${upsell.slice(0, 3).map((u) => `${u.customer} (${u.due})`).join('، ')}.`);
  if (!findings.length) add('good', 'قاعدة الزبائن مستقرة — لا زبائن معرضين للانقطاع ولا شكاوى مفتوحة.');
  const offer = risk.length ? { segment: 'at_risk', text: risk[0].profit / Math.max(1, risk[0].spent) > 0.4 ? 'خصم 10% على الزيارة الجاية' : 'نقاط مضاعفة على الزيارة الجاية (أوفر من الخصم لهامش هالزبون)' } : null;
  return { summary: risk.length || complaints.length ? `${risk.length} معرّض للانقطاع · ${complaints.length} شكوى` : 'الزبائن مستقرون', findings, kpis: d, offer, upsell: upsell.slice(0, 20) };
}
