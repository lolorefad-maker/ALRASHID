// Accounting: P&L (per department + central), profitability, expenses, receivables, cash closing
import { all, one, insert, update, run, round3, today, getSetting } from '../core/db.js';
import { bad, notFound, num, str, required } from '../core/http.js';
import { perm, audit, ownRow } from '../core/auth.js';
import { reverseRef } from '../lib/ledger.js';
import { dateRange } from '../lib/util.js';
import { profitAndLoss, profitability, expectedCash, dailySeries } from '../lib/analytics.js';

export default (r) => {
  r.get('/api/finance/pl', perm('finance.view'), (ctx) => {
    const { from, to } = dateRange(ctx.query, 30);
    return profitAndLoss(from, to, ctx.branch);
  });

  r.get('/api/finance/profitability', perm('finance.view'), (ctx) => {
    const { fromTs, toTs } = dateRange(ctx.query, 30);
    return profitability(fromTs, toTs, ctx.branch);
  });

  r.get('/api/finance/series', perm('finance.view', 'dashboard.view'), (ctx) => dailySeries(Math.min(365, num(ctx.query.days, 30)), undefined, ctx.branch));

  // ---- expenses ----
  r.get('/api/expenses', perm('finance.view'), (ctx) => {
    const { from, to } = dateRange(ctx.query, 30);
    return all(`SELECT e.*, u.name user_name FROM expenses e LEFT JOIN users u ON u.id = e.user_id WHERE e.branch_id = ? AND e.date BETWEEN ? AND ? ORDER BY e.date DESC, e.id DESC`, [ctx.branch, from, to]);
  });
  r.post('/api/expenses', perm('finance.manage'), (ctx) => {
    const b = ctx.body;
    required(b, ['category', 'amount']);
    if (!(num(b.amount) > 0)) throw bad('المبلغ غير صالح');
    const id = insert('expenses', { branch_id: ctx.branch,
      dept: b.dept || null, category: str(b.category, 60), amount: round3(num(b.amount)), method: b.method || 'cash',
      date: b.date || today(), description: str(b.description, 500), user_id: ctx.user.id,
    });
    audit(ctx, 'create', 'expense', id, { summary: `مصروف ${b.category}: ${round3(num(b.amount))} د.أ (${b.dept || 'مركزي'})`, after: b });
    return { id };
  });
  r.put('/api/expenses/:id', perm('finance.manage'), (ctx) => {
    const id = Number(ctx.params.id);
    const before = ownRow('expenses', id, ctx);
    if (one("SELECT id FROM journal_entries WHERE ref_type='expense' AND ref_id = ? AND sync_status='synced'", [id])) throw bad('هذا المصروف مُرحّل لنظام المحاسبة الخارجي — احذفه وأدخله من جديد');
    reverseRef('expense', id);
    const b = ctx.body;
    update('expenses', id, { dept: b.dept === '' ? null : b.dept, category: b.category, amount: b.amount != null ? round3(num(b.amount)) : undefined, method: b.method, date: b.date, description: b.description });
    audit(ctx, 'update', 'expense', id, { summary: `تعديل مصروف #${id}`, before, after: one('SELECT * FROM expenses WHERE id = ?', [id]) });
    return { ok: true };
  });
  r.delete('/api/expenses/:id', perm('finance.manage'), (ctx) => {
    const id = Number(ctx.params.id);
    const before = ownRow('expenses', id, ctx);
    const reason = str(ctx.query.reason || ctx.body?.reason, 300);
    if (!reason) throw bad('سبب الحذف مطلوب');
    reverseRef('expense', id);
    run('DELETE FROM expenses WHERE id = ?', [id]);
    audit(ctx, 'delete', 'expense', id, { summary: `حذف مصروف ${before.category} ${before.amount} د.أ`, before, reason });
    return { ok: true };
  });

  // ---- receivables (الذمم) ----
  r.get('/api/finance/receivables', perm('finance.view'), (ctx) => {
    const rows = all(
      `SELECT c.id, c.name, c.phone, c.credit_limit, COUNT(i.id) invoices, SUM(i.total - i.paid) balance, MIN(i.issued_at) oldest,
              SUM(CASE WHEN julianday('now','localtime') - julianday(i.issued_at) <= 30 THEN i.total - i.paid ELSE 0 END) d30,
              SUM(CASE WHEN julianday('now','localtime') - julianday(i.issued_at) > 30 AND julianday('now','localtime') - julianday(i.issued_at) <= 60 THEN i.total - i.paid ELSE 0 END) d60,
              SUM(CASE WHEN julianday('now','localtime') - julianday(i.issued_at) > 60 THEN i.total - i.paid ELSE 0 END) d90
       FROM invoices i JOIN customers c ON c.id = i.customer_id
       WHERE i.status='issued' AND i.branch_id = ? AND i.total - i.paid > 0.0005 GROUP BY c.id ORDER BY balance DESC`, [ctx.branch]
    );
    return rows.map((x) => ({ ...x, balance: round3(x.balance), d30: round3(x.d30), d60: round3(x.d60), d90: round3(x.d90), overLimit: x.credit_limit > 0 && x.balance > x.credit_limit }));
  });

  r.get('/api/payments', perm('finance.view'), (ctx) => {
    const { fromTs, toTs } = dateRange(ctx.query, 30);
    return all(
      `SELECT p.*, i.number, c.name customer_name, u.name user_name FROM payments p LEFT JOIN invoices i ON i.id = p.invoice_id
       LEFT JOIN customers c ON c.id = p.customer_id LEFT JOIN users u ON u.id = p.user_id
       WHERE p.branch_id = ? AND p.received_at BETWEEN ? AND ? ORDER BY p.id DESC LIMIT 2000`, [ctx.branch, fromTs, toTs]
    );
  });

  // ---- cash closing (مطابقة الصندوق) ----
  r.get('/api/finance/cash', perm('finance.view', 'invoices.issue'), (ctx) => {
    const date = ctx.query.date || today();
    return { date, ...expectedCash(date, ctx.branch), closings: all(`SELECT c.*, u.name user_name FROM cash_closings c LEFT JOIN users u ON u.id = c.user_id WHERE c.branch_id = ? AND c.date = ? ORDER BY c.id DESC`, [ctx.branch, date]) };
  });
  r.get('/api/finance/closings', perm('finance.view'), (ctx) =>
    all(`SELECT c.*, u.name user_name, u2.name reviewed_by_name FROM cash_closings c LEFT JOIN users u ON u.id = c.user_id LEFT JOIN users u2 ON u2.id = c.reviewed_by WHERE c.branch_id = ? ORDER BY c.id DESC LIMIT 200`, [ctx.branch]));
  r.post('/api/finance/closings', perm('finance.manage', 'invoices.issue'), (ctx) => {
    const date = ctx.body.date || today();
    const counted = round3(num(ctx.body.counted_cash));
    const { expected } = expectedCash(date, ctx.branch);
    const difference = round3(counted - expected);
    const threshold = getSetting('alerts').cash_diff || 5;
    const id = insert('cash_closings', { branch_id: ctx.branch,
      date, dept: ctx.body.dept || null, expected_cash: expected, counted_cash: counted, difference, note: str(ctx.body.note, 500),
      status: Math.abs(difference) > threshold ? 'needs_review' : 'ok', user_id: ctx.user.id,
    });
    audit(ctx, 'create', 'cash_closing', id, { summary: `إغلاق صندوق ${date}: المتوقع ${expected} — المعدود ${counted} — الفرق ${difference}` });
    return { id, expected, difference };
  });
  r.post('/api/finance/closings/:id/review', perm('finance.manage'), (ctx) => {
    const c = ownRow('cash_closings', ctx.params.id, ctx);
    run(`UPDATE cash_closings SET status='reviewed', reviewed_by=?, note=COALESCE(note,'') || ? WHERE id=?`, [ctx.user.id, ctx.body.note ? `\n[مراجعة] ${ctx.body.note}` : '', c.id]);
    audit(ctx, 'review', 'cash_closing', c.id, { summary: `مراجعة فرق صندوق ${c.date} (${c.difference})`, reason: str(ctx.body.note) });
    return { ok: true };
  });
};
