// General ledger: chart of accounts + automatic double-entry posting from operational documents.
// Posting is idempotent (one journal entry per source document) so it can run any time.
import { all, one, run, insert, tx, round3, getSetting, val } from '../core/db.js';

const DEPTS = [['wash', 'المغسلة'], ['tires', 'البناشر'], ['oil', 'الزيوت'], ['electric', 'الكهرباء'], ['accessories', 'الإكسسوارات']];
export const EXPENSE_ACCOUNTS = {
  'إيجار': '6110', 'كهرباء ومياه': '6120', 'صيانة معدات': '6130', 'مواد تنظيف': '6140', 'تسويق وإعلان': '6150', 'نقل': '6160',
  'ضيافة': '6170', 'رسوم حكومية': '6180', 'رواتب': '6100', 'رواتب مدفوعة': '6100',
};
const PAY_ACC = { cash: '1100', card: '1110', cliq: '1120' };

export function seedChart() {
  // idempotent: new departments get their revenue / cost accounts on upgrade
  const A = (code, name, type, system_key = null, dept = null) =>
    run('INSERT OR IGNORE INTO accounts(code,name,type,system_key,dept) VALUES(?,?,?,?,?)', [code, name, type, system_key, dept]);
  A('1100', 'الصندوق (النقد)', 'asset', 'cash');
  A('1110', 'البنك — مقبوضات البطاقات', 'asset', 'card');
  A('1120', 'كليك والمحافظ الإلكترونية', 'asset', 'cliq');
  A('1200', 'ذمم العملاء', 'asset', 'ar');
  A('1300', 'المخزون', 'asset', 'inventory');
  A('2100', 'ذمم الموردين', 'liability', 'ap');
  A('2200', 'ضريبة المبيعات المستحقة', 'liability', 'vat_out');
  A('3100', 'رأس المال والأرصدة الافتتاحية', 'equity', 'equity');
  DEPTS.forEach(([d, n], i) => A(`41${i + 1}0`, `إيرادات ${n}`, 'income', `rev_${d}`, d));
  DEPTS.forEach(([d, n], i) => A(`51${i + 1}0`, `تكلفة مبيعات ${n}`, 'expense', `cogs_${d}`, d));
  A('4160', 'إيرادات الكافيتيريا (نظام منفصل مرتبط)', 'income', 'rev_cafe_ext', 'cafe');
  A('5200', 'فروقات وتسويات المخزون', 'expense', 'inv_adjust');
  A('6100', 'الرواتب والأجور', 'expense', 'salaries');
  for (const [cat, code] of Object.entries(EXPENSE_ACCOUNTS)) if (!['6100'].includes(code)) A(code, cat, 'expense', 'exp_' + code);
  A('6190', 'مصاريف أخرى', 'expense', 'exp_other');
}
const acc = (key) => one('SELECT code FROM accounts WHERE system_key = ?', [key])?.code;
const revAcc = (d) => acc('rev_' + d) || '4110';
const cogsAcc = (d) => acc('cogs_' + d) || '5110';

function post(branchId, date, refType, refId, memo, lines) {
  const clean = lines.map((l) => ({ ...l, debit: round3(l.debit || 0), credit: round3(l.credit || 0) })).filter((l) => l.debit > 0.0004 || l.credit > 0.0004);
  if (!clean.length) return null;
  const dr = round3(clean.reduce((a, l) => a + l.debit, 0));
  const cr = round3(clean.reduce((a, l) => a + l.credit, 0));
  const diff = round3(dr - cr);
  if (Math.abs(diff) > 0.0004) {
    // absorb rounding (fils) into the largest line on the short side so every entry balances exactly
    const side = diff > 0 ? 'credit' : 'debit';
    const target = clean.filter((l) => l[side] > 0).sort((a, b) => b[side] - a[side])[0];
    if (!target || Math.abs(diff) > 0.05) throw new Error(`قيد غير متوازن ${refType}#${refId}: ${dr} ≠ ${cr}`);
    target[side] = round3(target[side] + Math.abs(diff));
  }
  const id = insert('journal_entries', { branch_id: branchId, date: date.slice(0, 10), ref_type: refType, ref_id: refId, memo, total: Math.max(dr, cr) });
  for (const l of clean) insert('journal_lines', { entry_id: id, account_code: l.account, debit: l.debit, credit: l.credit, dept: l.dept || null, label: l.label || memo });
  return id;
}

/** revenue & cost per department for one invoice (tax-exclusive, invoice discount spread pro-rata) */
export function invoiceSplit(inv) {
  const lines = all('SELECT * FROM invoice_lines WHERE invoice_id = ?', [inv.id]);
  const cons = all('SELECT lc.qty, lc.unit_cost, l.dept FROM line_consumables lc JOIN invoice_lines l ON l.id = lc.line_id WHERE l.invoice_id = ?', [inv.id]);
  const net = round3(inv.total - inv.tax);
  const gross = {};
  const cost = {};
  for (const l of lines) {
    gross[l.dept] = (gross[l.dept] || 0) + l.line_total;
    if (l.item_id) cost[l.dept] = (cost[l.dept] || 0) + l.qty * l.unit_cost;
  }
  for (const c of cons) cost[c.dept] = (cost[c.dept] || 0) + c.qty * c.unit_cost;
  const totalGross = Object.values(gross).reduce((a, v) => a + v, 0) || 1;
  const rev = Object.fromEntries(Object.entries(gross).map(([d, g]) => [d, round3((net * g) / totalGross)]));
  return { rev, cost, net };
}

function postInvoice(inv) {
  const { rev, cost } = invoiceSplit(inv);
  const atIssue = all(`SELECT method, SUM(amount) a FROM payments WHERE invoice_id = ? AND kind = 'issue' GROUP BY method`, [inv.id]);
  const paidAtIssue = atIssue.reduce((a, p) => a + p.a, 0);
  const lines = [
    ...atIssue.map((p) => ({ account: PAY_ACC[p.method] || '1100', debit: p.a, label: `قبض فاتورة ${inv.number}` })),
    { account: acc('ar'), debit: inv.total - paidAtIssue, label: `ذمم فاتورة ${inv.number}` },
    ...Object.entries(rev).map(([d, v]) => ({ account: revAcc(d), credit: v, dept: d })),
    { account: acc('vat_out'), credit: inv.tax, label: 'ضريبة مبيعات' },
    ...Object.entries(cost).map(([d, v]) => ({ account: cogsAcc(d), debit: v, dept: d, label: 'تكلفة المواد والقطع' })),
    { account: acc('inventory'), credit: Object.values(cost).reduce((a, v) => a + v, 0), label: 'صرف من المخزون' },
  ];
  return post(inv.branch_id, inv.issued_at, 'invoice', inv.id, `فاتورة مبيعات ${inv.number}`, lines);
}

function postVoid(inv) {
  const { rev, cost } = invoiceSplit(inv);
  const refunds = all(`SELECT method, -SUM(amount) a FROM payments WHERE invoice_id = ? AND (kind = 'refund' OR amount < 0) AND COALESCE(note, '') NOT LIKE 'مرتجع #%' GROUP BY method`, [inv.id]);
  const refunded = refunds.reduce((a, p) => a + p.a, 0);
  const lines = [
    ...Object.entries(rev).map(([d, v]) => ({ account: revAcc(d), debit: v, dept: d })),
    { account: acc('vat_out'), debit: inv.tax },
    ...refunds.map((p) => ({ account: PAY_ACC[p.method] || '1100', credit: p.a, label: 'استرداد للعميل' })),
    { account: acc('ar'), credit: inv.total - refunded, label: 'إلغاء ذمة' },
    { account: acc('inventory'), debit: Object.values(cost).reduce((a, v) => a + v, 0), label: 'إرجاع للمخزون' },
    ...Object.entries(cost).map(([d, v]) => ({ account: cogsAcc(d), credit: v, dept: d })),
  ];
  return post(inv.branch_id, inv.voided_at, 'invoice_void', inv.id, `إلغاء فاتورة ${inv.number}: ${inv.void_reason || ''}`, lines);
}

function postReturn(r) {
  const net = round3(r.amount - r.tax);
  const inv = one('SELECT number FROM invoices WHERE id = ?', [r.invoice_id]);
  return post(r.branch_id, r.created_at, 'invoice_return', r.id, `مرتجع #${r.id} من الفاتورة ${inv?.number || r.invoice_id}: ${r.reason || ''}`, [
    { account: revAcc(r.dept), debit: net, dept: r.dept, label: 'مرتجع مبيعات' },
    { account: acc('vat_out'), debit: r.tax, label: 'ضريبة مرتجع' },
    { account: PAY_ACC[r.method] || '1100', credit: r.amount, label: 'استرداد للعميل' },
    { account: acc('inventory'), debit: r.cost, label: 'إرجاع للمخزون' },
    { account: cogsAcc(r.dept), credit: r.cost, dept: r.dept },
  ]);
}

/** Post every operational document that has no journal entry yet. Returns number of new entries. */
/** an amendment adds lines to an issued invoice: post only the difference (the original entry stays untouched) */
function postAmend(a) {
  const rev = JSON.parse(a.rev_delta || '{}'), cost = JSON.parse(a.cost_delta || '{}');
  const inv = one('SELECT number, issued_at FROM invoices WHERE id = ?', [a.invoice_id]);
  const side = (account, amount, label, dept, creditWhenPositive) => (amount >= 0 === creditWhenPositive ? { account, credit: Math.abs(amount), label, dept } : { account, debit: Math.abs(amount), label, dept });
  const lines = [
    side(acc('ar'), a.total_after - a.total_before, `إضافة على فاتورة ${inv.number}`, null, false),
    ...Object.entries(rev).map(([d, v]) => side(revAcc(d), v, 'إضافة على فاتورة', d, true)),
    side(acc('vat_out'), a.tax_delta, 'ضريبة مبيعات (إضافة)', null, true),
    ...Object.entries(cost).map(([d, v]) => side(cogsAcc(d), v, 'تكلفة المواد (إضافة)', d, false)),
    side(acc('inventory'), Object.values(cost).reduce((s, v) => s + v, 0), 'صرف من المخزون (إضافة)', null, true),
  ];
  return post(a.branch_id, a.created_at, 'invoice_amend', a.id, `تعديل فاتورة ${inv.number}: ${a.reason}`, lines);
}

export function postPending(branchId = null) {
  const B = (col) => (branchId ? ` AND ${col} = ${Number(branchId)}` : '');
  let n = 0;
  tx(() => {
    for (const inv of all(`SELECT * FROM invoices i WHERE status IN ('issued','void') AND issued_at IS NOT NULL ${B('i.branch_id')}
                           AND NOT EXISTS (SELECT 1 FROM journal_entries j WHERE j.ref_type='invoice' AND j.ref_id=i.id) ORDER BY issued_at`)) n += postInvoice(inv) ? 1 : 0;
    for (const inv of all(`SELECT * FROM invoices i WHERE status = 'void' ${B('i.branch_id')}
                           AND NOT EXISTS (SELECT 1 FROM journal_entries j WHERE j.ref_type='invoice_void' AND j.ref_id=i.id)`)) n += postVoid(inv) ? 1 : 0;
    for (const x of all(`SELECT * FROM invoice_amendments a WHERE base_posted = 1 ${B('a.branch_id')} AND NOT EXISTS (SELECT 1 FROM journal_entries j WHERE j.ref_type='invoice_amend' AND j.ref_id=a.id)`)) n += postAmend(x) ? 1 : 0;
    for (const x of all(`SELECT * FROM invoice_returns r WHERE 1=1 ${B('r.branch_id')} AND NOT EXISTS (SELECT 1 FROM journal_entries j WHERE j.ref_type='invoice_return' AND j.ref_id=r.id)`)) n += postReturn(x) ? 1 : 0;
    for (const p of all(`SELECT p.*, i.number FROM payments p LEFT JOIN invoices i ON i.id = p.invoice_id WHERE p.kind = 'collection' AND p.amount > 0 ${B('p.branch_id')}
                         AND NOT EXISTS (SELECT 1 FROM journal_entries j WHERE j.ref_type='payment' AND j.ref_id=p.id)`))
      n += post(p.branch_id, p.received_at, 'payment', p.id, `تحصيل ذمة ${p.number || ''}`, [
        { account: PAY_ACC[p.method] || '1100', debit: p.amount }, { account: acc('ar'), credit: p.amount }]) ? 1 : 0;
    for (const e of all(`SELECT * FROM expenses e WHERE 1=1 ${B('e.branch_id')} AND NOT EXISTS (SELECT 1 FROM journal_entries j WHERE j.ref_type='expense' AND j.ref_id=e.id)`)) {
      const code = EXPENSE_ACCOUNTS[e.category] || acc('exp_other');
      n += post(e.branch_id, e.date, 'expense', e.id, `${e.category}${e.description ? ' — ' + e.description : ''}`, [
        { account: code, debit: e.amount, dept: e.dept }, { account: PAY_ACC[e.method] || '1100', credit: e.amount }]) ? 1 : 0;
    }
    for (const p of all(`SELECT * FROM purchases p WHERE status = 'received' ${B('p.branch_id')} AND NOT EXISTS (SELECT 1 FROM journal_entries j WHERE j.ref_type='purchase' AND j.ref_id=p.id)`))
      n += post(p.branch_id, p.received_at, 'purchase', p.id, `استلام طلب شراء #${p.id}`, [
        { account: acc('inventory'), debit: p.total }, { account: PAY_ACC[p.paid_method] || acc('ap'), credit: p.total } /* paid on the spot → from the till / bank, otherwise owed to the supplier */]) ? 1 : 0;
    for (const x of all(`SELECT * FROM external_sales x WHERE 1=1 ${B('x.branch_id')} AND NOT EXISTS (SELECT 1 FROM journal_entries j WHERE j.ref_type='external' AND j.ref_id=x.id)`))
    {
      // each linked system has its own revenue account (registry); unknown systems fall back to the café account
      const sys = one('SELECT name, account_code FROM linked_systems WHERE code = ?', [x.system]);
      const nm = sys?.name || (x.system === 'cafe' ? 'الكافيتيريا' : x.system);
      n += post(x.branch_id, x.date, 'external', x.id, `مبيعات ${nm} (${x.ref}) — ${x.orders} طلب`, [
        { account: '1100', debit: x.cash, label: `نقد ${nm}` }, { account: '1110', debit: x.card }, { account: '1120', debit: x.cliq }, { account: acc('ar'), debit: x.credit || 0, label: `مبيعات آجلة ${nm}` },
        { account: sys?.account_code || acc('rev_cafe_ext') || '4160', credit: x.gross - x.tax, dept: x.system }, { account: acc('vat_out'), credit: x.tax, label: `ضريبة مبيعات ${nm}` },
        // collections that day on earlier credit sales: the receivable is settled (received into the bank)
        { account: '1110', debit: x.collected || 0, label: `تحصيلات ${nm}` }, { account: acc('ar'), credit: x.collected || 0, label: `تحصيلات ذمم ${nm}` },
      ]) ? 1 : 0;
    }
    for (const m of all(`SELECT m.*, i.branch_id, i.name FROM stock_moves m JOIN items i ON i.id = m.item_id WHERE m.type IN ('opening','adjust') ${B('i.branch_id')}
                         AND NOT EXISTS (SELECT 1 FROM journal_entries j WHERE j.ref_type='stock' AND j.ref_id=m.id)`)) {
      const v = round3(Math.abs(m.qty) * (m.unit_cost || 0));
      const other = m.type === 'opening' ? acc('equity') : acc('inv_adjust');
      const lines = m.qty > 0 ? [{ account: acc('inventory'), debit: v }, { account: other, credit: v }] : [{ account: other, debit: v }, { account: acc('inventory'), credit: v }];
      n += post(m.branch_id, m.created_at, 'stock', m.id, `${m.type === 'opening' ? 'رصيد افتتاحي' : 'تسوية مخزون'}: ${m.name}${m.note ? ' — ' + m.note : ''}`, lines) ? 1 : 0;
    }
  });
  return n;
}

/** Called when a source document is removed (e.g. expense deleted): drop the entry if never synced, else post a reversal. */
export function reverseRef(refType, refId) {
  const e = one('SELECT * FROM journal_entries WHERE ref_type = ? AND ref_id = ?', [refType, refId]);
  if (!e) return;
  if (e.sync_status !== 'synced') { run('DELETE FROM journal_entries WHERE id = ?', [e.id]); return; }
  const lines = all('SELECT * FROM journal_lines WHERE entry_id = ?', [e.id]);
  post(e.branch_id, new Date().toISOString(), refType + '_reversal', refId, `عكس قيد: ${e.memo}`, lines.map((l) => ({ account: l.account_code, debit: l.credit, credit: l.debit, dept: l.dept, label: l.label })));
}

export function trialBalance(branchId, from, to) {
  const B = branchId ? ` AND j.branch_id = ${Number(branchId)}` : '';
  const rows = all(
    `SELECT a.code, a.name, a.type,
            COALESCE(SUM(CASE WHEN j.date < :from THEN l.debit - l.credit END), 0) opening,
            COALESCE(SUM(CASE WHEN j.date BETWEEN :from AND :to THEN l.debit END), 0) debit,
            COALESCE(SUM(CASE WHEN j.date BETWEEN :from AND :to THEN l.credit END), 0) credit
     FROM accounts a LEFT JOIN journal_lines l ON l.account_code = a.code LEFT JOIN journal_entries j ON j.id = l.entry_id ${B}
     GROUP BY a.code ORDER BY a.code`, { from, to });
  return rows.map((r) => ({ ...r, opening: round3(r.opening), debit: round3(r.debit), credit: round3(r.credit), closing: round3(r.opening + r.debit - r.credit) }));
}

export function accountStatement(branchId, code, from, to) {
  const B = branchId ? ` AND j.branch_id = ${Number(branchId)}` : '';
  const opening = val(`SELECT COALESCE(SUM(l.debit - l.credit),0) FROM journal_lines l JOIN journal_entries j ON j.id = l.entry_id WHERE l.account_code = ? AND j.date < ? ${B}`, [code, from]);
  let bal = opening;
  const rows = all(`SELECT j.id entry_id, j.date, j.memo, j.ref_type, j.ref_id, l.debit, l.credit, l.label, l.dept FROM journal_lines l JOIN journal_entries j ON j.id = l.entry_id
                    WHERE l.account_code = ? AND j.date BETWEEN ? AND ? ${B} ORDER BY j.date, j.id LIMIT 5000`, [code, from, to])
    .map((r) => ({ ...r, balance: round3((bal += r.debit - r.credit)) }));
  return { opening: round3(opening), rows, closing: round3(bal) };
}

export function journal(branchId, from, to, { status, limit = 500 } = {}) {
  const B = branchId ? ` AND j.branch_id = ${Number(branchId)}` : '';
  const entries = all(`SELECT j.*, b.code branch_code FROM journal_entries j JOIN branches b ON b.id = j.branch_id WHERE j.date BETWEEN ? AND ? ${B} ${status ? 'AND j.sync_status = ?' : ''} ORDER BY j.date DESC, j.id DESC LIMIT ${Number(limit)}`,
    status ? [from, to, status] : [from, to]);
  if (!entries.length) return [];
  const lines = all(`SELECT l.*, a.name account_name, a.external_code FROM journal_lines l JOIN accounts a ON a.code = l.account_code WHERE l.entry_id IN (${entries.map((e) => e.id).join(',')})`);
  return entries.map((e) => ({ ...e, lines: lines.filter((l) => l.entry_id === e.id) }));
}
