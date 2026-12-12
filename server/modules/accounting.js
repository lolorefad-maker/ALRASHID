// Accounting: general ledger, trial balance, account statements, and connectors to external accounting systems
// (Odoo live sync over JSON-RPC; import files for Odoo, QuickBooks Online and Xero).
import { all, one, run, getSetting, setSetting, nowLocal, today, addDays } from '../core/db.js';
import { bad, notFound, num, str, send } from '../core/http.js';
import { perm, audit } from '../core/auth.js';
import { dateRange } from '../lib/util.js';
import { postPending, trialBalance, accountStatement, journal } from '../lib/ledger.js';
import { toCSV } from './admin.js';

const SYNC_DEFAULT = { provider: 'odoo', url: '', db: '', username: '', api_key: '', journal_code: 'MISC', auto_post: true, enabled: false };
const syncCfg = () => ({ ...SYNC_DEFAULT, ...(getSetting('accounting_sync') || {}) });
const maskCfg = (c) => ({ ...c, api_key: c.api_key ? '••••' + String(c.api_key).slice(-4) : '', api_key_set: !!c.api_key });

// ---------------- Odoo (external API, JSON-RPC) ----------------
async function odooRpc(cfg, service, method, args) {
  const res = await fetch(cfg.url.replace(/\/+$/, '') + '/jsonrpc', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(30000),
    body: JSON.stringify({ jsonrpc: '2.0', method: 'call', params: { service, method, args }, id: Date.now() }),
  });
  const j = await res.json().catch(() => null);
  if (!j) throw new Error(`Odoo: رد غير صالح (${res.status})`);
  if (j.error) throw new Error('Odoo: ' + (j.error.data?.message || j.error.message));
  return j.result;
}
async function odooLogin(cfg) {
  if (!cfg.url || !cfg.db || !cfg.username || !cfg.api_key) throw bad('أكمل بيانات الربط مع Odoo (الرابط، قاعدة البيانات، المستخدم، مفتاح API)');
  const uid = await odooRpc(cfg, 'common', 'login', [cfg.db, cfg.username, cfg.api_key]);
  if (!uid) throw bad('Odoo رفض تسجيل الدخول — تحقق من المستخدم ومفتاح API');
  const kw = (model, m, a, k = {}) => odooRpc(cfg, 'object', 'execute_kw', [cfg.db, uid, cfg.api_key, model, m, a, k]);
  return { uid, kw };
}

async function syncOdoo(branchId, limit = 200) {
  const cfg = syncCfg();
  const { kw } = await odooLogin(cfg);
  const journals = await kw('account.journal', 'search_read', [[['code', '=', cfg.journal_code]]], { fields: ['id', 'name'], limit: 1 });
  if (!journals.length) throw bad(`لا يوجد دفتر يومية في Odoo بالرمز ${cfg.journal_code}`);
  const entries = journal(branchId, '2000-01-01', '2999-12-31', { status: 'pending', limit }).reverse();
  if (!entries.length) return { synced: 0, failed: 0 };
  const codes = [...new Set(entries.flatMap((e) => e.lines.map((l) => l.external_code || l.account_code)))];
  const accs = await kw('account.account', 'search_read', [[['code', 'in', codes]]], { fields: ['id', 'code'] });
  const accId = Object.fromEntries(accs.map((a) => [a.code, a.id]));
  const missing = codes.filter((c) => !accId[c]);
  if (missing.length) throw bad(`حسابات غير موجودة في دليل حسابات Odoo: ${missing.join('، ')} — عدّل الربط في "دليل الحسابات"`);
  let synced = 0, failed = 0;
  for (const e of entries) {
    try {
      const moveId = await kw('account.move', 'create', [{
        move_type: 'entry', journal_id: journals[0].id, date: e.date, ref: `ALRASHED/${e.branch_code}/${e.ref_type}/${e.ref_id}`,
        line_ids: e.lines.map((l) => [0, 0, { account_id: accId[l.external_code || l.account_code], name: (l.label || e.memo || '').slice(0, 250), debit: l.debit, credit: l.credit }]),
      }]);
      if (cfg.auto_post) await kw('account.move', 'action_post', [[moveId]]);
      run(`UPDATE journal_entries SET sync_status='synced', sync_ref=?, sync_error=NULL, synced_at=? WHERE id=?`, [String(moveId), nowLocal(), e.id]);
      synced++;
    } catch (err) {
      run(`UPDATE journal_entries SET sync_status='error', sync_error=? WHERE id=?`, [String(err.message).slice(0, 500), e.id]);
      failed++;
    }
  }
  return { synced, failed };
}

// ---------------- import files for other systems ----------------
const dmy = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const mdy = (d) => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;
function exportFile(format, entries) {
  const rows = [];
  for (const e of entries.slice().reverse()) {
    const ref = `ALR-${e.branch_code}-${e.id}`;
    e.lines.forEach((l, i) => {
      const acc = l.external_code || l.account_code;
      if (format === 'odoo') rows.push({ Reference: i ? '' : ref, Date: i ? '' : e.date, Journal: i ? '' : syncCfg().journal_code, 'Journal Items/Account': acc, 'Journal Items/Label': l.label || e.memo, 'Journal Items/Debit': l.debit, 'Journal Items/Credit': l.credit });
      else if (format === 'quickbooks') rows.push({ JournalNo: ref, JournalDate: mdy(e.date), AccountName: l.external_code || l.account_name, Debits: l.debit || '', Credits: l.credit || '', Description: l.label || e.memo, Name: '', Location: e.branch_code, Class: l.dept || '' });
      else if (format === 'xero') rows.push({ '*Narration': e.memo, '*Date': dmy(e.date), Description: l.label || e.memo, '*AccountCode': acc, '*TaxRate': 'Tax Exempt', '*Amount': l.debit ? l.debit : -l.credit, TrackingName1: 'Branch', TrackingOption1: e.branch_code });
      else rows.push({ entry: e.id, date: e.date, branch: e.branch_code, source: `${e.ref_type}#${e.ref_id}`, memo: e.memo, account: l.account_code, account_name: l.account_name, external_code: l.external_code || '', debit: l.debit, credit: l.credit, department: l.dept || '', label: l.label || '' });
    });
  }
  return toCSV(rows);
}

export default (r) => {
  r.post('/api/accounting/post', perm('accounting.manage', 'finance.view'), (ctx) => ({ posted: postPending(ctx.branch) }));

  r.get('/api/accounting/trial', perm('accounting.manage', 'finance.view'), (ctx) => {
    postPending(ctx.branch);
    const { from, to } = dateRange(ctx.query, 30);
    const rows = trialBalance(ctx.branch, from, to);
    const totals = rows.reduce((a, x) => ({ debit: a.debit + x.debit, credit: a.credit + x.credit }), { debit: 0, credit: 0 });
    const pending = one(`SELECT COUNT(*) n FROM journal_entries WHERE branch_id = ? AND sync_status != 'synced'`, [ctx.branch]).n;
    const errors = one(`SELECT COUNT(*) n FROM journal_entries WHERE branch_id = ? AND sync_status = 'error'`, [ctx.branch]).n;
    return { from, to, rows, totals, balanced: Math.abs(totals.debit - totals.credit) < 0.01, pending, errors };
  });

  r.get('/api/accounting/journal', perm('accounting.manage', 'finance.view'), (ctx) => {
    postPending(ctx.branch);
    const { from, to } = dateRange(ctx.query, 7);
    return journal(ctx.branch, from, to, { status: ctx.query.status, limit: 1000 });
  });

  r.get('/api/accounting/account/:code', perm('accounting.manage', 'finance.view'), (ctx) => {
    const acc = one('SELECT * FROM accounts WHERE code = ?', [ctx.params.code]);
    if (!acc) throw notFound();
    const { from, to } = dateRange(ctx.query, 30);
    return { account: acc, ...accountStatement(ctx.branch, acc.code, from, to) };
  });

  r.get('/api/accounting/accounts', perm('accounting.manage', 'finance.view'), () => all('SELECT * FROM accounts ORDER BY code'));
  r.put('/api/accounting/accounts/:code', perm('accounting.manage'), (ctx) => {
    const acc = one('SELECT * FROM accounts WHERE code = ?', [ctx.params.code]);
    if (!acc) throw notFound();
    run('UPDATE accounts SET external_code = ?, name = COALESCE(?, name) WHERE code = ?', [str(ctx.body.external_code, 40), str(ctx.body.name, 120), acc.code]);
    audit(ctx, 'update', 'account', acc.code, { summary: `ربط الحساب ${acc.code} ${acc.name} ← ${ctx.body.external_code || '(نفس الرمز)'}` });
    return { ok: true };
  });

  r.get('/api/accounting/export/:format', perm('accounting.manage', 'export.data'), (ctx) => {
    const format = ['odoo', 'quickbooks', 'xero', 'generic'].includes(ctx.params.format) ? ctx.params.format : 'generic';
    postPending(ctx.branch);
    const { from, to } = dateRange(ctx.query, 30);
    const entries = journal(ctx.branch, from, to, { limit: 100000 });
    audit(ctx, 'export', 'journal', null, { summary: `تصدير القيود (${format}) ${from} → ${to}: ${entries.length} قيد` });
    send(ctx.res, 200, exportFile(format, entries), { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="alrashed-journal-${format}-${from}-${to}.csv"` });
  });

  r.get('/api/accounting/integration', perm('accounting.manage'), () => maskCfg(syncCfg()));
  r.put('/api/accounting/integration', perm('accounting.manage'), (ctx) => {
    const cur = syncCfg();
    const b = ctx.body || {};
    const next = { ...cur, provider: 'odoo', url: str(b.url, 200) ?? cur.url, db: str(b.db, 80) ?? cur.db, username: str(b.username, 120) ?? cur.username,
      journal_code: str(b.journal_code, 20) || cur.journal_code, auto_post: b.auto_post !== undefined ? !!b.auto_post : cur.auto_post, enabled: b.enabled !== undefined ? !!b.enabled : cur.enabled };
    if (b.api_key && !String(b.api_key).startsWith('••••')) next.api_key = String(b.api_key);
    if (next.url && !/^https:\/\//.test(next.url) && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(next.url)) throw bad('رابط Odoo يجب أن يبدأ بـ https://');
    setSetting('accounting_sync', next);
    audit(ctx, 'update', 'settings', 'accounting_sync', { summary: 'تعديل إعدادات الربط مع Odoo' });
    return maskCfg(next);
  });
  r.post('/api/accounting/odoo/test', perm('accounting.manage'), async () => {
    const cfg = syncCfg();
    const { uid, kw } = await odooLogin(cfg);
    const version = await odooRpc(cfg, 'common', 'version', []);
    const journals = await kw('account.journal', 'search_read', [[['code', '=', cfg.journal_code]]], { fields: ['name'], limit: 1 });
    return { ok: true, uid, version: version?.server_version, journal: journals[0]?.name || null };
  });
  r.post('/api/accounting/odoo/sync', perm('accounting.manage'), async (ctx) => {
    if (!syncCfg().enabled) throw bad('فعّل الربط مع Odoo أولاً');
    postPending(ctx.branch);
    const res = await syncOdoo(ctx.branch, Math.min(1000, num(ctx.body?.limit, 200)));
    audit(ctx, 'sync', 'journal', null, { summary: `ترحيل القيود إلى Odoo: ${res.synced} نجح، ${res.failed} فشل` });
    return res;
  });
  r.post('/api/accounting/retry', perm('accounting.manage'), (ctx) => {
    run(`UPDATE journal_entries SET sync_status='pending', sync_error=NULL WHERE branch_id = ? AND sync_status='error'`, [ctx.branch]);
    return { ok: true };
  });
};
