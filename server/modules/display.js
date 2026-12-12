// Waiting-room screen (TV in the customer lounge): cars inside now and where each one is — no login, a secret key per branch.
// Plates are partly hidden on the public screen (12-***67) so passers-by cannot read the full number.
import crypto from 'node:crypto';
import { all, one, getSetting, setSetting, nowLocal, today } from '../core/db.js';
import { notFound } from '../core/http.js';
import { perm, audit } from '../core/auth.js';
import { minutesBetween } from '../lib/util.js';

const keyFor = (branch) => (getSetting('display')?.keys || {})[branch] || null;
export const maskPlate = (p) => { const [code, num] = String(p || '').split('-'); return num ? `${code}-${'*'.repeat(Math.max(0, num.length - 2))}${num.slice(-2)}` : String(p || '').replace(/.(?=.{2})/g, '*'); };

export function screenData(branch) {
  const now = nowLocal();
  const b = one('SELECT name FROM branches WHERE id = ?', [branch]);
  const cars = all(`SELECT v.id, v.plate, v.entered_at, i.id invoice_id FROM visits v LEFT JOIN invoices i ON i.visit_id = v.id AND i.status != 'void'
                    WHERE v.branch_id = ? AND v.exited_at IS NULL AND v.status IN ('open','invoiced') AND date(v.entered_at) = ? ORDER BY v.entered_at`, [branch, today()]);
  const depts = Object.fromEntries(all('SELECT code, name FROM departments').map((d) => [d.code, d.name]));
  const out = cars.map((c) => {
    const stay = one(`SELECT dept, entered_at FROM station_stays WHERE visit_id = ? AND exited_at IS NULL ORDER BY id DESC`, [c.id]);
    const lines = c.invoice_id ? all(`SELECT dept, started_at, finished_at FROM invoice_lines WHERE invoice_id = ? AND kind = 'service'`, [c.invoice_id]) : [];
    let stage, detail = null, tone;
    if (stay) { stage = `في ${depts[stay.dept] || stay.dept}`; detail = Math.round(minutesBetween(stay.entered_at, now)); tone = 'work'; }
    else if (lines.length && lines.every((l) => l.finished_at)) { stage = 'جاهزة للاستلام'; tone = 'ready'; }
    else if (lines.some((l) => l.started_at && !l.finished_at)) { const l = lines.find((x) => x.started_at && !x.finished_at); stage = `قيد العمل — ${depts[l.dept] || l.dept}`; detail = Math.round(minutesBetween(l.started_at, now)); tone = 'work'; }
    else { stage = 'بالانتظار'; tone = 'wait'; }
    return { plate: maskPlate(c.plate), since: c.entered_at.slice(11, 16), waited: Math.round(minutesBetween(c.entered_at, now)), stage, minutes: detail, tone };
  });
  const order = { ready: 0, work: 1, wait: 2 };
  out.sort((a, b2) => order[a.tone] - order[b2.tone]);
  return { branch: b?.name, at: now.slice(11, 16), cars: out, notice: getSetting('privacy')?.notice || '' };
}

export default (r) => {
  r.get('/api/display', perm('settings.manage'), (ctx) => ({ key: keyFor(ctx.branch), path: keyFor(ctx.branch) ? `/screen?k=${keyFor(ctx.branch)}` : null }));
  // new key = old screen links stop working
  r.post('/api/display', perm('settings.manage'), (ctx) => {
    const d = getSetting('display') || {};
    const key = crypto.randomBytes(16).toString('base64url');
    setSetting('display', { ...d, keys: { ...(d.keys || {}), [ctx.branch]: key } });
    audit(ctx, 'update', 'settings', 'display', { summary: 'رابط جديد لشاشة صالة الانتظار' });
    return { key, path: `/screen?k=${key}` };
  });
  r.get('/api/public/screen', (ctx) => {
    const k = String(ctx.query.k || '');
    const h = (x) => crypto.createHash('sha256').update(String(x)).digest();
    const entry = k.length > 10 && Object.entries(getSetting('display')?.keys || {}).find(([, v]) => v && crypto.timingSafeEqual(h(v), h(k)));
    if (!entry) throw notFound('رابط الشاشة غير صالح');
    return screenData(Number(entry[0]));
  });
};
