// Linked systems: the group's other businesses (café, restaurants, shops…) — each one is a separate program with its own
// screens, data and staff. Al-Rashed is the hub: it keeps the registry, books each system's daily sales in its own revenue
// account, routes logins to the right system, and builds one group report across everything.
import { all, one, run, insert, round3, today, addDays, getSetting, parseJSON } from '../core/db.js';
import { dayKpis } from './analytics.js';

export const KINDS = {
  cafe: { label: 'كافيه', icon: 'coffee', color: '#7C3AED' },
  restaurant: { label: 'مطعم', icon: 'utensils', color: '#EA580C' },
  shop: { label: 'محل / متجر', icon: 'bag', color: '#0891B2' },
  erp: { label: 'شركة (ERP)', icon: 'building', color: '#0F9F8F' },
  other: { label: 'نظام آخر', icon: 'link', color: '#64748B' },
};

/** each linked system gets its own revenue account (4160 for the café, then 4161…4199) */
export function ensureLinkedAccount(code, name) {
  const key = code === 'cafe' ? 'rev_cafe_ext' : `rev_ext_${code}`;
  const ex = one('SELECT code FROM accounts WHERE system_key = ?', [key]);
  if (ex) { run('UPDATE accounts SET name = ? WHERE code = ?', [`إيرادات ${name} (نظام مرتبط)`, ex.code]); return ex.code; }
  let c = 4161;
  while (one('SELECT code FROM accounts WHERE code = ?', [String(c)])) c++;
  if (c > 4199) throw new Error('لا توجد أرقام حسابات متاحة للأنظمة المرتبطة');
  run('INSERT INTO accounts(code,name,type,system_key,dept) VALUES(?,?,?,?,?)', [String(c), `إيرادات ${name} (نظام مرتبط)`, 'income', key, code]);
  return String(c);
}

/** one-time upgrade: the café used to be a single setting — move it (and any system that already sent sales) into the registry */
export function migrateLinked() {
  const url = getSetting('links')?.cafe_url || '';
  const known = new Set(all('SELECT code FROM linked_systems').map((r) => r.code));
  const seen = all('SELECT system, branch_id, COUNT(*) n FROM external_sales GROUP BY system ORDER BY n DESC');
  if (!known.has('cafe') && (url || seen.some((s) => s.system === 'cafe'))) {
    const br = seen.find((s) => s.system === 'cafe')?.branch_id || 1;
    const key = one(`SELECT id FROM api_keys WHERE revoked = 0 AND name LIKE '%كافيه%' ORDER BY id DESC`);
    insert('linked_systems', { code: 'cafe', name: 'كافيه الراشد', kind: 'cafe', url, branch_id: br, api_key_id: key?.id || null, account_code: ensureLinkedAccount('cafe', 'كافيه الراشد'), color: KINDS.cafe.color });
    known.add('cafe');
  }
  for (const s of seen.filter((s) => !known.has(s.system)))
    insert('linked_systems', { code: s.system, name: s.system, kind: 'other', url: '', branch_id: s.branch_id, account_code: ensureLinkedAccount(s.system, s.system), color: KINDS.other.color });
}

export const linkedBy = (code) => one('SELECT * FROM linked_systems WHERE code = ?', [code]);
export const linkedForKey = (keyId) => (keyId ? one('SELECT * FROM linked_systems WHERE api_key_id = ? AND active = 1', [keyId]) : null);
export const peerUrls = () => all(`SELECT url FROM linked_systems WHERE active = 1 AND url != ''`).map((r) => r.url);

/** live health check: each system answers GET /api/v1/health (no login needed, no business data) */
export async function checkHealth(sys) {
  if (!sys.url) return { ok: false, reason: 'no-url' };
  const t0 = Date.now();
  try {
    const res = await fetch(sys.url.replace(/\/+$/, '') + '/api/v1/health', { signal: AbortSignal.timeout(4000) });
    const j = await res.json().catch(() => ({}));
    const h = res.ok ? { ok: true, ms: Date.now() - t0, system: j.system, name: j.name, version: j.version } : { ok: false, reason: `HTTP ${res.status}` };
    run(`UPDATE linked_systems SET health = ?, checked_at = datetime('now','localtime') WHERE id = ?`, [JSON.stringify(h), sys.id]);
    return h;
  } catch (e) {
    const h = { ok: false, reason: e.name === 'TimeoutError' ? 'timeout' : 'unreachable' };
    run(`UPDATE linked_systems SET health = ?, checked_at = datetime('now','localtime') WHERE id = ?`, [JSON.stringify(h), sys.id]);
    return h;
  }
}

const day = (code, d) => one(`SELECT COALESCE(SUM(orders),0) orders, COALESCE(SUM(gross),0) gross, COALESCE(SUM(gross - tax - cost),0) profit, MAX(received_at) last, MAX(payload) payload FROM external_sales WHERE system = ? AND date = ?`, [code, d]);
const pct = (a, b) => (b ? round3(((a - b) / b) * 100) : null);
const f = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const hoursSince = (ts) => (ts ? (Date.now() - new Date(ts.replace(' ', 'T')).getTime()) / 3600000 : null);

/** figures for one system on a date (sales, vs same weekday last week, last sync, its own agents' highlights) */
export function systemDay(sys, date = today()) {
  const d = day(sys.code, date), lw = day(sys.code, addDays(date, -7));
  const lastSync = one('SELECT MAX(received_at) t FROM external_sales WHERE system = ?', [sys.code]).t;
  const details = parseJSON(d.payload, {});
  const m30 = one(`SELECT COALESCE(SUM(gross),0) g, COALESCE(SUM(gross - tax - cost),0) p FROM external_sales WHERE system = ? AND date BETWEEN ? AND ?`, [sys.code, addDays(date, -29), date]);
  return {
    id: sys.id, code: sys.code, name: sys.name, kind: sys.kind, color: sys.color || KINDS[sys.kind]?.color, url: sys.url, branch_id: sys.branch_id, active: !!sys.active,
    account_code: sys.account_code, orders: d.orders, gross: round3(d.gross), profit: round3(d.profit), grossLW: round3(lw.gross), vsLastWeek: pct(d.gross, lw.gross),
    month: { gross: round3(m30.g), profit: round3(m30.p) }, lastSync, syncAgeHours: hoursSince(lastSync) == null ? null : round3(hoursSince(lastSync)),
    highlights: Array.isArray(details.highlights) ? details.highlights.slice(0, 5) : [], health: parseJSON(sys.health, null), checked_at: sys.checked_at,
  };
}

/** the group general manager: one report across Al-Rashed's branches and every linked system */
export function groupReport(date = today(), branchIds = null) {
  const branches = all('SELECT id, name, code FROM branches WHERE active = 1 ORDER BY id').filter((b) => !branchIds || branchIds.includes(b.id));
  const units = [];
  const isToday = date === today();
  // a day in progress is compared with the SAME TIME last week (not with last week's full day)
  const now = new Date(), hms = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:59`;
  for (const b of branches) {
    const k = dayKpis(date, b.id);
    let grossLW = k.grossLW, vs = k.vsLastWeek;
    if (isToday) {
      const lw = addDays(date, -7);
      grossLW = round3(one(`SELECT COALESCE(SUM(total),0) g FROM invoices WHERE status = 'issued' AND branch_id = ? AND issued_at BETWEEN ? AND ?`, [b.id, lw + ' 00:00:00', lw + ' ' + hms]).g);
      vs = pct(k.gross, grossLW);
    }
    units.push({ type: 'branch', id: b.id, name: b.name, gross: k.gross, grossLW, vsLastWeek: vs, orders: k.invoices, cars: k.cars, color: '#C9A227' });
  }
  // linked systems report whole-day totals → no fair comparison until the day is over
  const systems = all('SELECT * FROM linked_systems WHERE active = 1 ORDER BY id').filter((s) => !branchIds || branchIds.includes(s.branch_id))
    .map((s) => systemDay(s, date)).map((s) => (isToday ? { ...s, vsLastWeek: null } : s));
  for (const s of systems) units.push({ type: 'system', ...s });
  const total = round3(units.reduce((a, u) => a + u.gross, 0));
  const totalLW = isToday ? null : round3(units.reduce((a, u) => a + (u.grossLW || 0), 0));
  const findings = [];
  findings.push({ level: 'info', text: `المجموعة ${isToday ? 'اليوم' : `يوم ${date}`}: ${f(total)} د.أ من ${units.length} ${units.length === 1 ? 'وحدة' : 'وحدات'} (${branches.length} ${branches.length === 1 ? 'فرع' : 'فروع'} للمركز و${systems.length} ${systems.length === 1 ? 'نظام مرتبط' : 'أنظمة مرتبطة'})${totalLW ? ` — ${total >= totalLW ? '↑' : '↓'} ${f(Math.abs(pct(total, totalLW)))}% عن نفس اليوم الأسبوع الماضي` : isToday ? ' (اليوم ما زال جارياً)' : ''}.` });
  const ranked = units.filter((u) => u.gross > 0).sort((a, b) => b.gross - a.gross);
  if (ranked.length > 1) findings.push({ level: 'good', text: `الأعلى مبيعاً: ${ranked[0].name} (${f(ranked[0].gross)} د.أ، ${f((ranked[0].gross / total) * 100)}% من المجموعة).` });
  // branches are compared up to the same hour; a few early sales are noise → wait until midday for today
  const comparable = !isToday || now.getHours() >= 12;
  for (const u of units) {
    if (comparable && u.vsLastWeek != null && u.grossLW > 20 && u.vsLastWeek <= -15) findings.push({ level: 'warn', unit: u.name, text: `${u.name}: المبيعات أقل ${f(Math.abs(u.vsLastWeek))}% من ${isToday ? 'نفس الوقت' : 'نفس اليوم'} الأسبوع الماضي (${f(u.gross)} مقابل ${f(u.grossLW)} د.أ).` });
    if (comparable && u.vsLastWeek != null && u.grossLW > 20 && u.vsLastWeek >= 20) findings.push({ level: 'good', unit: u.name, text: `${u.name}: أعلى ${f(u.vsLastWeek)}% من ${isToday ? 'نفس الوقت' : 'نفس اليوم'} الأسبوع الماضي.` });
  }
  for (const s of systems) {
    if (s.syncAgeHours == null) findings.push({ level: 'warn', unit: s.name, text: `${s.name} مُسجّل لكنه لم يرسل أي بيانات بعد — تأكد من إدخال مفتاح الربط في إعداداته.` });
    else if (s.syncAgeHours > 26) findings.push({ level: 'alert', unit: s.name, text: `${s.name} لم يرسل بياناته منذ ${f(s.syncAgeHours / 24)} يوم — قد يكون النظام متوقفاً أو الإنترنت مقطوعاً عنده.` });
    for (const h of s.highlights.filter((h) => ['alert', 'warn'].includes(h.level)).slice(0, 2)) findings.push({ level: h.level, unit: s.name, agent: h.agent, text: `${s.name} — ${h.agent ? h.agent + ': ' : ''}${h.text}` });
  }
  return { date, total, totalLW, vsLastWeek: totalLW == null ? null : pct(total, totalLW), units, findings };
}
