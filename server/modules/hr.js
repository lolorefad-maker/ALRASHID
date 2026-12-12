// Employees, attendance, payroll
import { all, one, insert, update, run, tx, round3, today, nowLocal } from '../core/db.js';
import { bad, notFound, forbidden, num, str, required } from '../core/http.js';
import { perm, audit, can, canDept, userDepts, ownRow } from '../core/auth.js';
import { dateRange } from '../lib/util.js';
import { workerStats } from '../lib/analytics.js';

const empCols = ['name', 'phone', 'dept', 'position', 'base_salary', 'hourly_cost', 'hire_date', 'national_id', 'active', 'notes'];
function deptFilter(user, alias = 'e', branch) {
  const d = userDepts(user);
  return ` AND ${alias}.branch_id = ${Number(branch)}` + (d.length ? ` AND ${alias}.dept IN (${d.map((x) => `'${x.replace(/'/g, '')}'`).join(',')})` : '');
}

export default (r) => {
  r.get('/api/employees', perm('hr.view', 'invoices.create'), (ctx) => {
    const showSalary = can(ctx.user, 'payroll.manage') || can(ctx.user, 'finance.view');
    const rows = all(`SELECT e.* FROM employees e WHERE 1=1 ${deptFilter(ctx.user, 'e', ctx.branch)} ${ctx.query.all ? '' : 'AND e.active = 1'} ORDER BY e.dept, e.name`);
    if (!showSalary) rows.forEach((e) => { delete e.base_salary; delete e.hourly_cost; delete e.national_id; });
    return rows;
  });

  r.post('/api/employees', perm('hr.manage'), (ctx) => {
    const b = ctx.body;
    required(b, ['name']);
    if (b.dept && b.dept !== 'admin' && !canDept(ctx.user, b.dept)) throw forbidden();
    const o = {};
    empCols.forEach((k) => b[k] !== undefined && (o[k] = b[k]));
    if (!can(ctx.user, 'payroll.manage')) { delete o.base_salary; delete o.hourly_cost; }
    o.active = 1;
    const id = insert('employees', { ...o, branch_id: ctx.branch });
    audit(ctx, 'create', 'employee', id, { summary: `موظف جديد: ${b.name}` });
    return { id };
  });

  r.put('/api/employees/:id', perm('hr.manage'), (ctx) => {
    const id = Number(ctx.params.id);
    const before = ownRow('employees', id, ctx);
    if (before.dept && before.dept !== 'admin' && !canDept(ctx.user, before.dept)) throw forbidden();
    const o = {};
    empCols.forEach((k) => ctx.body[k] !== undefined && (o[k] = ctx.body[k]));
    if (o.active !== undefined) o.active = o.active ? 1 : 0;
    if (!can(ctx.user, 'payroll.manage')) { delete o.base_salary; delete o.hourly_cost; }
    update('employees', id, o);
    const after = one('SELECT * FROM employees WHERE id = ?', [id]);
    audit(ctx, 'update', 'employee', id, { summary: `تعديل موظف: ${before.name}${before.base_salary !== after.base_salary ? ` (الراتب ${before.base_salary} ← ${after.base_salary})` : ''}`, before, after });
    return { ok: true };
  });

  r.get('/api/employees/performance', perm('hr.view', 'reports.view'), (ctx) => {
    const { fromTs, toTs } = dateRange(ctx.query, 30);
    let rows = workerStats(fromTs, toTs, ctx.branch);
    if (!can(ctx.user, 'payroll.manage')) rows.forEach((w) => delete w.base_salary);
    if (userDepts(ctx.user).length) rows = rows.filter((w) => canDept(ctx.user, w.dept));
    return rows;
  });

  // ---- attendance ----
  r.get('/api/attendance', perm('hr.view'), (ctx) => {
    const date = ctx.query.date || today();
    return all(
      `SELECT e.id employee_id, e.name, e.dept, e.position, a.id, a.check_in, a.check_out, a.status, a.notes
       FROM employees e LEFT JOIN attendance a ON a.employee_id = e.id AND a.date = ?
       WHERE e.active = 1 ${deptFilter(ctx.user, 'e', ctx.branch)} ORDER BY e.dept, e.name`, [date]
    );
  });
  r.get('/api/attendance/summary', perm('hr.view'), (ctx) => {
    const month = ctx.query.month || today().slice(0, 7);
    return all(
      `SELECT e.id, e.name, e.dept, SUM(a.status='present') present, SUM(a.status='late') late, SUM(a.status='absent') absent,
              SUM(a.status='leave') leave, ROUND(SUM((julianday(a.check_out) - julianday(a.check_in)) * 24), 1) hours
       FROM employees e LEFT JOIN attendance a ON a.employee_id = e.id AND substr(a.date,1,7) = ?
       WHERE e.active = 1 ${deptFilter(ctx.user, 'e', ctx.branch)} GROUP BY e.id ORDER BY e.dept, e.name`, [month]
    );
  });
  r.post('/api/attendance', perm('hr.manage'), (ctx) => {
    const { employee_id, date = today(), action, status, check_in, check_out, notes } = ctx.body;
    const e = ownRow('employees', employee_id, ctx, 'الموظف غير موجود');
    if (e.dept && e.dept !== 'admin' && !canDept(ctx.user, e.dept)) throw forbidden();
    const ex = one('SELECT * FROM attendance WHERE employee_id = ? AND date = ?', [e.id, date]);
    const now = nowLocal();
    let patch = {};
    if (action === 'in') {
      const open = (ctx.body.open_time || '08:00');
      const late = now.slice(11, 16) > addMinutes(open, 15);
      patch = { check_in: now, status: late ? 'late' : 'present' };
    } else if (action === 'out') patch = { check_out: now };
    else patch = { status: status || 'present', check_in: check_in || null, check_out: check_out || null, notes: str(notes, 300) };
    if (ex) update('attendance', ex.id, patch);
    else insert('attendance', { employee_id: e.id, date, ...patch });
    audit(ctx, 'attendance', 'employee', e.id, { summary: `حضور ${e.name} ${date}: ${action === 'in' ? 'دخول' : action === 'out' ? 'خروج' : patch.status}` });
    return { ok: true };
  });

  // ---- payroll ----
  r.get('/api/payroll', perm('payroll.manage'), (ctx) => {
    const month = ctx.query.month || today().slice(0, 7);
    return all(`SELECT p.*, e.name, e.dept, e.position FROM payroll p JOIN employees e ON e.id = p.employee_id WHERE p.month = ? AND e.branch_id = ? ORDER BY e.dept, e.name`, [month, ctx.branch]);
  });
  r.post('/api/payroll/generate', perm('payroll.manage'), (ctx) => {
    const month = ctx.body.month || today().slice(0, 7);
    const n = tx(() => {
      let n = 0;
      for (const e of all('SELECT * FROM employees WHERE active = 1 AND branch_id = ?', [ctx.branch])) {
        if (one('SELECT id FROM payroll WHERE employee_id = ? AND month = ?', [e.id, month])) continue;
        const absent = one(`SELECT COUNT(*) n FROM attendance WHERE employee_id = ? AND substr(date,1,7) = ? AND status = 'absent'`, [e.id, month]).n;
        const deductions = round3((e.base_salary / 30) * absent);
        insert('payroll', { employee_id: e.id, month, base: e.base_salary, deductions, net: round3(e.base_salary - deductions), notes: absent ? `خصم غياب ${absent} يوم` : null });
        n++;
      }
      return n;
    });
    audit(ctx, 'create', 'payroll', month, { summary: `توليد رواتب شهر ${month} (${n} موظف)` });
    return { created: n };
  });
  r.put('/api/payroll/:id', perm('payroll.manage'), (ctx) => {
    const p = one('SELECT p.* FROM payroll p JOIN employees e ON e.id = p.employee_id WHERE p.id = ? AND e.branch_id = ?', [ctx.params.id, ctx.branch]);
    if (!p) throw notFound();
    if (p.status === 'paid') throw bad('لا يمكن تعديل راتب مدفوع');
    const b = ctx.body;
    const v = { base: num(b.base ?? p.base), bonus: num(b.bonus ?? p.bonus), overtime: num(b.overtime ?? p.overtime), deductions: num(b.deductions ?? p.deductions), advances: num(b.advances ?? p.advances) };
    v.net = round3(v.base + v.bonus + v.overtime - v.deductions - v.advances);
    update('payroll', p.id, { ...v, notes: b.notes });
    audit(ctx, 'update', 'payroll', p.id, { summary: `تعديل راتب #${p.id}: الصافي ${p.net} ← ${v.net}`, before: p, after: v });
    return { ok: true };
  });
  r.post('/api/payroll/:id/pay', perm('payroll.manage'), (ctx) => {
    const p = one('SELECT p.*, e.name, e.dept, e.branch_id FROM payroll p JOIN employees e ON e.id = p.employee_id WHERE p.id = ? AND e.branch_id = ?', [ctx.params.id, ctx.branch]);
    if (!p || p.status === 'paid') throw bad('غير قابل للدفع');
    tx(() => {
      run(`UPDATE payroll SET status='paid', paid_at=? WHERE id=?`, [nowLocal(), p.id]);
      // record as expense only if the P&L is not already prorating salaries (we post with category 'رواتب مدفوعة' for cash tracking)
      insert('expenses', { branch_id: p.branch_id, dept: p.dept && p.dept !== 'admin' ? p.dept : null, category: 'رواتب مدفوعة', amount: p.net, method: ctx.body.method || 'cash', date: today(), description: `راتب ${p.name} عن ${p.month}`, user_id: ctx.user.id });
    });
    audit(ctx, 'payment', 'payroll', p.id, { summary: `صرف راتب ${p.name} عن ${p.month}: ${p.net} د.أ` });
    return { ok: true };
  });
};

function addMinutes(hhmm, m) {
  const [h, mm] = hhmm.split(':').map(Number);
  const t = h * 60 + mm + m;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}
