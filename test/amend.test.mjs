// Amending issued invoices + per-user extra permissions. Needs a running server on a demo database.
// Run: node test/amend.test.mjs   (BASE=http://localhost:4100)
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.env.BASE || 'http://localhost:4100';
const PW = process.env.DEMO_PASSWORD || 'Rashed@2026';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const db = new DatabaseSync(process.env.DB_PATH || path.join(ROOT, 'data', 'alrashed.db'), { readOnly: true });
const one = (s, p = []) => db.prepare(s).get(...p);
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) { pass++; console.log('  ✓', msg); } else { fail++; console.log('  ✗', msg); } };
const near = (a, b, t = 0.002) => Math.abs(a - b) <= t;

async function raw(p, body, method, headers = {}) {
  const r = await fetch(BASE + '/api' + p, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
async function session(username, password = PW) {
  const r = await raw('/auth/login', { username, password });
  if (!r.data.token) throw new Error('login failed ' + username + ' ' + JSON.stringify(r.data));
  const h = { Authorization: 'Bearer ' + r.data.token, 'X-Branch': '1' };
  const f = (p, body, method) => raw(p, body, method, h);
  f.user = r.data.user;
  return f;
}
const admin = await session('admin');
const tb = () => one(`SELECT ROUND(SUM(l.debit),3) d, ROUND(SUM(l.credit),3) c FROM journal_lines l JOIN journal_entries j ON j.id=l.entry_id WHERE j.branch_id=1`);

console.log('\nAmend an issued invoice');
const inv = one(`SELECT * FROM invoices WHERE branch_id=1 AND status='issued' AND paid >= total - 0.001 AND (einv_status IS NULL OR einv_status='demo')
  AND NOT EXISTS (SELECT 1 FROM invoice_returns r WHERE r.invoice_id=invoices.id) ORDER BY id DESC LIMIT 1`);
const item = one(`SELECT * FROM items WHERE branch_id=1 AND active=1 AND dept='oil' AND qty >= 5 ORDER BY id LIMIT 1`);
ok(inv && item, `picked invoice ${inv?.number} (${inv?.total}) and item ${item?.name}`);
const stock0 = item.qty;
let r = await admin(`/invoices/${inv.id}/amend`, { dept: 'oil', entries: [{ kind: 'item', item_id: item.id, qty: 1 }] });
ok(r.status === 400, 'reason is required');
r = await admin(`/invoices/${inv.id}/amend`, { dept: 'oil', entries: [{ kind: 'item', item_id: item.id, qty: 2 }], reason: 'نسينا نضيف الصنف' });
ok(r.status === 200, 'amend accepted ' + (r.data.error || ''));
const after = one('SELECT * FROM invoices WHERE id=?', [inv.id]);
ok(after.status === 'issued' && after.number === inv.number, 'same number, still issued');
ok(after.total > inv.total, `total grew ${inv.total} → ${after.total}`);
ok(near(r.data.due, after.total - inv.paid), `due to collect = ${r.data.due}`);
ok(near(one('SELECT qty FROM items WHERE id=?', [item.id]).qty, stock0 - 2), 'stock deducted for the added item');
const am = one('SELECT * FROM invoice_amendments WHERE invoice_id=? ORDER BY id DESC', [inv.id]);
ok(am && am.reason && near(am.total_after - am.total_before, after.total - inv.total), 'amendment recorded with reason and totals');
const je = one(`SELECT * FROM journal_entries WHERE ref_type='invoice_amend' AND ref_id=?`, [am.id]);
ok(!!je, 'ledger entry posted for the difference');
const bal = one('SELECT ROUND(SUM(debit),3) d, ROUND(SUM(credit),3) c FROM journal_lines WHERE entry_id=?', [je.id]);
ok(near(bal.d, bal.c), `amend entry balanced (${bal.d} = ${bal.c})`);
const ar = one(`SELECT ROUND(SUM(debit - credit),3) v FROM journal_lines WHERE entry_id=? AND account_code=(SELECT code FROM accounts WHERE system_key='ar')`, [je.id]);
ok(near(ar?.v ?? 0, after.total - inv.total), 'receivable increased by exactly the difference');
const orig = one(`SELECT COUNT(*) n FROM journal_entries WHERE ref_type='invoice' AND ref_id=?`, [inv.id]);
ok(orig.n === 1, 'original sale entry untouched (not reposted)');
let t = tb(); ok(near(t.d, t.c, 0.01), `trial balance still balanced (${t.d} / ${t.c})`);

const inv2 = (await admin(`/invoices/${inv.id}`)).data;
ok(inv2.amendments?.length >= 1 && inv2.balance > 0, 'invoice shows the amendment and the balance');
r = await admin(`/invoices/${inv.id}/pay`, { amount: inv2.balance, method: 'cash' });
ok(r.status === 200 && near(r.data.balance, 0), 'difference collected');

console.log('\nRules');
const draft = one(`SELECT id FROM invoices WHERE branch_id=1 AND status='draft' LIMIT 1`);
if (draft) { r = await admin(`/invoices/${draft.id}/amend`, { dept: 'oil', entries: [{ kind: 'item', item_id: item.id, qty: 1 }], reason: 'x test' }); ok(r.status === 400, 'drafts are edited directly, not amended'); }
const voided = one(`SELECT id FROM invoices WHERE branch_id=1 AND status='void' LIMIT 1`);
if (voided) { r = await admin(`/invoices/${voided.id}/amend`, { dept: 'oil', entries: [{ kind: 'item', item_id: item.id, qty: 1 }], reason: 'x test' }); ok(r.status === 400, 'void invoices cannot be amended'); }
r = await admin(`/invoices/${inv.id}/amend`, { dept: 'oil', entries: [{ kind: 'item', item_id: item.id, qty: 99999 }], reason: 'كمية كبيرة' });
ok(r.status === 400 && /المخزون/.test(r.data.error || ''), 'stock shortage refused');
const cashier = await session('cashier');
ok(cashier.user.perms.includes('invoices.amend'), 'cashier can amend (new default)');
const wash = await session('wash');
r = await wash(`/invoices/${inv.id}/amend`, { dept: 'oil', entries: [{ kind: 'item', item_id: item.id, qty: 1 }], reason: 'test' });
ok(r.status === 403, 'department user outside oil cannot amend oil');

console.log('\nVoid after amendment');
const stockBeforeVoid = one('SELECT qty FROM items WHERE id=?', [item.id]).qty;
r = await admin(`/invoices/${inv.id}/void`, { reason: 'اختبار إلغاء بعد التعديل' });
ok(r.status === 200, 'amended invoice can be voided ' + (r.data.error || ''));
ok(near(one('SELECT qty FROM items WHERE id=?', [item.id]).qty, stockBeforeVoid + 2), 'void returns the amended stock too');
await admin('/accounting/post', {});
t = tb(); ok(near(t.d, t.c, 0.01), 'trial balance balanced after void');

console.log('\nExtra permissions per user');
const uname = 'xp_test_' + Date.now().toString(36);
r = await admin('/users', { username: uname, name: 'اختبار صلاحيات', password: PW, role: 'cashier', branches: [1], extra_perms: ['reports.view', 'users.manage', 'invoices.void', 'nonsense'] });
ok(r.status === 200, 'user created');
const row = one('SELECT extra_perms FROM users WHERE username=?', [uname]);
const xp = JSON.parse(row.extra_perms);
ok(xp.includes('reports.view') && xp.includes('invoices.void'), 'granted extras stored');
ok(!xp.includes('users.manage') && !xp.includes('nonsense'), 'owner-level / unknown permissions dropped');
const xu = await session(uname);
ok(xu.user.perms.includes('reports.view') && xu.user.perms.includes('invoices.void') && !xu.user.perms.includes('users.manage'), 'user gets role + extras only');
r = await cashier('/users/' + r.data.id, { extra_perms: ['users.manage'] }, 'PUT');
ok(r.status === 403, 'a cashier cannot grant permissions');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
