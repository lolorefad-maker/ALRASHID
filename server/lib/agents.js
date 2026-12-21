// The AI staff of Al-Rashed. Every agent works from real data through the analytics engine (deterministic,
// always available). When a Claude API key is configured, the general manager can also answer free questions.
import { gateReport } from './gate-stats.js';
import { cameraHealth } from './camera-health.js';
import { all, one, val, round3, today, addDays, getSetting } from '../core/db.js';
import {
  dayKpis, trafficForecast, stockForecast, weekOverWeek, cameraReconciliation, anomalies, profitability,
  customerInsights, workerStats, profitAndLoss, expectedCash, forecastAccuracy, deptWeeklyHistory, discountByUser,
} from './analytics.js';
import { median, mad, robustZ, trimOutliers, mean, std } from './stats.js';
import { postPending } from './ledger.js';
import { retentionReport } from './retention.js';
import { pipeline as contentPipeline } from './content.js';

const f = (n) => (n == null ? '—' : Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 }));
// Arabic number agreement: 1 → singular, 2 → dual, 3–10 → plural, 11+ → singular
export const cnt = (n, one, two, few) => { n = Math.round(n); return n === 1 ? one : n === 2 ? two : n >= 3 && n <= 10 ? `${n} ${few}` : `${f(n)} ${one}`; };
const days = (n) => cnt(Math.max(1, Math.round(n)), 'يوم واحد', 'يومين', 'أيام');
let B = null; // branch being analysed (set by runDailyCycle)
const bf = (col) => (B ? ` AND ${col} = ${Number(B)}` : '');
const deptName = (code) => one('SELECT name FROM departments WHERE code = ?', [code])?.name || (code === 'central' ? 'مركزي' : code);
const hr = (h) => (h === 0 ? '12 ليلاً' : h < 12 ? `${h} صباحاً` : h === 12 ? '12 ظهراً' : `${h - 12} ${h - 12 < 6 ? 'عصراً' : 'مساءً'}`);

export const AGENTS = [
  { id: 'issa', name: 'عيسى', role: 'المدير التنفيذي', title: 'المدير العام الذكي', color: '#C9A227', icon: 'crown',
    duty: 'يجمع تقارير كل الأقسام يومياً، يلخص الأداء ويقترح أهم القرارات ويتابع تنفيذها مع مدراء الأقسام.' },
  { id: 'omar', name: 'عمر', role: 'المحاسبة', title: 'المحاسب الذكي', color: '#059669', icon: 'calc',
    duty: 'يراجع المبيعات والمصاريف يومياً، يحسب صافي الربح لكل قسم، ويكشف الفروقات بين الفواتير والكاش والمخزون.' },
  { id: 'youssef', name: 'يوسف', role: 'العمليات', title: 'مدير العمليات', color: '#0891B2', icon: 'gauge',
    duty: 'يحلل عدد السيارات وساعات الذروة ومدة الخدمة وإنتاجية العمال، ويخبرك متى تحتاج موظفاً إضافياً.' },
  { id: 'ahmad', name: 'أحمد', role: 'المشتريات', title: 'مدير المخزون والمشتريات', color: '#2563EB', icon: 'box',
    duty: 'يتابع البضاعة الراكدة والأصناف الأكثر مبيعاً، ينبه قبل نفاد المخزون، ويجهز طلبات الشراء للمراجعة.' },
  { id: 'layan', name: 'ليان', role: 'التسويق', title: 'مديرة التسويق', color: '#DB2777', icon: 'megaphone',
    duty: 'تقترح عروضاً بناءً على ضعف المبيعات، تجهز نصوص الإعلانات وجدول النشر، وتتابع العملاء المنقطعين.' },
  { id: 'sara', name: 'سارة', role: 'التصميم', title: 'المصممة', color: '#9333EA', icon: 'palette',
    duty: 'تحوّل عروض التسويق إلى تصاميم جاهزة للنشر على فيسبوك وإنستغرام بهوية الراشد.' },
  { id: 'rana', name: 'رنا', role: 'عودة الزبائن', title: 'مديرة علاقات وعودة الزبائن', color: '#0EA5E9', icon: 'gift',
    duty: 'تحلل سلوك كل زبون وتتوقع زيارته القادمة، تكتشف المعرضين للانقطاع، تجهز تذكيرات وعروضاً مخصصة حسب ربحية الزبون بانتظار موافقتك، وتتابع الشكاوى.' },
  { id: 'khaled', name: 'خالد', role: 'الاستثمار', title: 'مدير الاستثمار', color: '#16A34A', icon: 'trend',
    duty: 'يحسب ربحية كل خدمة ومنتج، ويقترح أين تستثمر وقت العمال والمساحة لتحقيق أعلى عائد.' },
  { id: 'noor', name: 'نور', role: 'الأبحاث', title: 'مديرة تطوير الأعمال', color: '#EA580C', icon: 'search',
    duty: 'تدرس سلوك العملاء ونوع السيارات وفرص الخدمات الجديدة وتحسب جدواها قبل أن تدفع فيها.' },
  { id: 'zaid', name: 'زيد', role: 'الرقابة', title: 'مدير الرقابة', color: '#DC2626', icon: 'shield',
    duty: 'يطابق الكاميرات مع الفواتير، ويراقب الإلغاءات والخصومات والتسويات غير الطبيعية دون اتهام قبل المراجعة.' },
];

const finding = (level, text, extra = {}) => ({ level, text, ...extra }); // level: good | info | warn | alert

// ---------------- individual agents ----------------
function omar(date) {
  const k = dayKpis(date, B);
  const cash = expectedCash(date, B);
  const closing = one(`SELECT * FROM cash_closings WHERE date = ? ${bf('branch_id')} ORDER BY id DESC LIMIT 1`, [date]);
  const out = [];
  out.push(finding('info', `إيرادات اليوم ${f(k.gross)} د.أ (شامل الضريبة) من ${cnt(k.invoices, 'فاتورة', 'فاتورتين', 'فواتير')}، صافي الربح التقديري ${f(k.net)} د.أ بهامش ${f(k.margin)}%.`));
  for (const d of k.depts.filter((d) => d.gross > 0).sort((a, b) => b.net - a.net))
    out.push(finding(d.net >= 0 ? 'good' : 'warn', `${d.name}: إيراد ${f(d.gross)} — تكلفة مباشرة ${f(d.cost)} — صافي ${f(d.net)} د.أ.`, { dept: d.code }));
  if (closing) {
    if (Math.abs(closing.difference) > 0.0005)
      out.push(finding(Math.abs(closing.difference) > (getSetting('alerts').cash_diff || 5) ? 'alert' : 'warn',
        `يوجد فرق ${f(Math.abs(closing.difference))} دينار ${closing.difference < 0 ? 'عجز' : 'زيادة'} بين الكاش المعدود (${f(closing.counted_cash)}) والمتوقع من الفواتير (${f(closing.expected_cash)}). مطلوب مراجعة مدير القسم.`));
    else out.push(finding('good', `الصندوق مطابق تماماً: ${f(closing.counted_cash)} د.أ.`));
  } else if (cash.expected > 0) out.push(finding('info', `الكاش المتوقع في الصندوق ${f(cash.expected)} د.أ — لم يتم إغلاق الصندوق بعد.`));
  // expenses: robust outlier test per category (median + MAD over 60 days) — one big past bill doesn't hide a new one
  const hist = new Map();
  for (const e of all(`SELECT category, amount FROM expenses WHERE date >= ? AND date < ? ${bf('branch_id')}`, [addDays(date, -60), date])) { if (!hist.has(e.category)) hist.set(e.category, []); hist.get(e.category).push(e.amount); }
  for (const e of all(`SELECT * FROM expenses WHERE date = ? ${bf('branch_id')}`, [date])) {
    const h = hist.get(e.category) || [];
    if (h.length < 3) continue;
    const med = median(h), z = robustZ(e.amount, h);
    if (e.amount > med * 1.6 && (z > 3.5 || (!mad(h) && e.amount > med * 2)))
      out.push(finding('warn', `مصروف غير طبيعي: ${e.category} بقيمة ${f(e.amount)} د.أ (المعتاد ${f(med)}، أعلى من نمطه بـ${f(Math.min(99, z))} انحراف).`, { expense_id: e.id }));
  }
  // revenue vs the same weekday of the last 6 weeks (only for a finished day)
  if (date < today()) {
    const same = [1, 2, 3, 4, 5, 6].map((w) => val(`SELECT COALESCE(SUM(total),0) FROM invoices WHERE status='issued' AND date(issued_at) = ? ${bf('branch_id')}`, [addDays(date, -7 * w)])).filter((x) => x > 0);
    if (same.length >= 4) {
      const z = robustZ(k.gross, trimOutliers(same)), med = median(same);
      if ((z <= -2 && k.gross < med * 0.6) || k.gross < med * 0.4) out.push(finding('warn', `إيراد هذا اليوم ${f(k.gross)} د.أ أقل بوضوح من المعتاد لنفس اليوم (${f(med)} د.أ) — راجع إن كان هناك سبب (عطل، إغلاق، فواتير لم تُصدر).`));
      else if (z >= 2 && k.gross > med * 1.5) out.push(finding('good', `إيراد هذا اليوم ${f(k.gross)} د.أ أعلى بوضوح من المعتاد لنفس اليوم (${f(med)} د.أ).`));
    }
  }
  if (k.receivables > 0) out.push(finding('info', `إجمالي الذمم على العملاء ${f(k.receivables)} د.أ.`));
  // refunds of the day (each one must have its reversing journal entry, dated the day of the void)
  const refunds = all(`SELECT p.amount, p.method, p.invoice_id, i.number, i.void_reason, (SELECT j.id FROM journal_entries j WHERE (j.ref_type = 'invoice_void' AND j.ref_id = p.invoice_id) OR (j.ref_type = 'invoice_return' AND p.note LIKE 'مرتجع #%' AND j.ref_id = CAST(substr(p.note, 8, instr(p.note, ':') - 8) AS INTEGER)) LIMIT 1) entry_id
                       FROM payments p LEFT JOIN invoices i ON i.id = p.invoice_id WHERE p.amount < 0 AND date(p.received_at) = ? ${bf('p.branch_id')}`, [date]);
  const recon = { refunds: refunds.map((r) => ({ invoice: r.number, invoice_id: r.invoice_id, amount: round3(-r.amount), method: r.method, reason: r.void_reason, entry_id: r.entry_id })) };
  if (refunds.length) {
    const tot = round3(-refunds.reduce((s, r) => s + r.amount, 0));
    out.push(finding('warn', `${cnt(refunds.length, 'استرداد واحد', 'استردادان', 'استردادات')} اليوم بمجموع ${f(tot)} د.أ: ${refunds.slice(0, 5).map((r) => `${r.number} (${f(-r.amount)}${r.entry_id ? ` — قيد عكسي #${r.entry_id}` : ' — بلا قيد!'})`).join('، ')}. صافي المقبوض = ${f(round3(cash.byMethod.reduce((s, m) => s + m.amount, 0)))} د.أ.`, { refunds: recon.refunds }));
  }
  // payments in the register vs posted journal lines (cash / card / CliQ) for the same day
  try { postPending(B); } catch (e) { out.push(finding('alert', `تعذر ترحيل القيود: ${e.message}`)); }
  const ACC = { cash: '1100', card: '1110', cliq: '1120' };
  const ledger = Object.fromEntries(all(`SELECT l.account_code a, SUM(l.debit - l.credit) v FROM journal_lines l JOIN journal_entries j ON j.id = l.entry_id
     WHERE j.date = ? AND l.account_code IN ('1100','1110','1120') AND j.ref_type IN ('invoice','invoice_void','invoice_return','payment') ${bf('j.branch_id')} GROUP BY l.account_code`, [date]).map((r) => [r.a, r.v]));
  const methods = cash.byMethod.filter((m) => ACC[m.method]);
  recon.methods = methods.map((m) => ({ method: m.method, payments: round3(m.amount), journal: round3(ledger[ACC[m.method]] || 0), diff: round3(m.amount - (ledger[ACC[m.method]] || 0)) }));
  const bad = recon.methods.filter((m) => Math.abs(m.diff) > 0.005);
  const PAYN = { cash: 'نقد', card: 'بطاقة', cliq: 'كليك' };
  if (bad.length) out.push(finding('alert', `مطابقة يومية: الدفعات لا تطابق القيود — ${bad.map((m) => `${PAYN[m.method]} دفعات ${f(m.payments)} مقابل قيود ${f(m.journal)} (فرق ${f(m.diff)})`).join('، ')}. راجع صفحة المحاسبة ← اليومية.`, { reconciliation: recon }));
  else if (methods.length) out.push(finding('good', `مطابقة يومية: دفعات اليوم = القيود المرحّلة لكل طريقة دفع (${recon.methods.map((m) => `${PAYN[m.method]} ${f(m.payments)}`).join('، ')})${closing ? '، والإغلاق مسجّل' : ' — بانتظار إغلاق الصندوق'}.`, { reconciliation: recon }));
  return { summary: `صافي ربح تقديري ${f(k.net)} د.أ`, findings: out, reconciliation: recon };
}

function youssef(date) {
  const tf = trafficForecast(date, 6, B);
  const k = dayKpis(date, B);
  const ws = workerStats(addDays(date, -13) + ' 00:00:00', date + ' 23:59:59', B).filter((w) => w.jobs > 0);
  const out = [];
  if (tf.basedOnDays > 0 && tf.expectedCars > 0) {
    out.push(finding('info', `بناءً على بيانات آخر ${tf.basedOnDays} أسابيع لنفس اليوم، نتوقع حوالي ${cnt(tf.expectedCars, 'سيارة', 'سيارتين', 'سيارات')} اليوم${tf.high > tf.low ? ` (غالباً بين ${Math.round(tf.low)} و${Math.round(tf.high)})` : ''}، والازدحام الأكبر بين الساعة ${hr(tf.peak.from)} و${hr(tf.peak.to)} (≈${Math.round(tf.peak.cars)} سيارة).`, { chart: tf.hours }));
    const washWorkers = val(`SELECT COUNT(*) FROM attendance a JOIN employees e ON e.id = a.employee_id WHERE a.date = ? AND e.dept='wash' AND a.status IN ('present','late') ${bf('e.branch_id')}`, [date]) || val(`SELECT COUNT(*) FROM employees WHERE dept='wash' AND active=1 ${bf('branch_id')}`);
    const avgWash = val(`SELECT AVG(l.duration_min) FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE l.dept='wash' AND l.duration_min > 0 AND l.created_at >= ? ${bf('i.branch_id')}`, [addDays(date, -30)]) || 25;
    const capacityPerHour = (washWorkers * 60) / avgWash / 1.4; // ~1.4 workers per car on average
    // only cars that actually take a wash load the wash bay (not every car entering the centre)
    const mix = one(`SELECT COUNT(*) n, SUM(CASE WHEN EXISTS (SELECT 1 FROM invoice_lines l WHERE l.invoice_id = i.id AND l.dept = 'wash') THEN 1 ELSE 0 END) w FROM invoices i WHERE i.status = 'issued' AND i.issued_at >= ? ${bf('i.branch_id')}`, [addDays(date, -28)]);
    const washShare = mix?.n ? mix.w / mix.n : 1;
    const allPerHour = tf.peak.cars / 3;
    const peakPerHour = allPerHour * washShare;
    const wait = peakPerHour > capacityPerHour ? Math.round(((peakPerHour - capacityPerHour) / capacityPerHour) * 60) : 0;
    const basis = `طلب المغسلة وحدها في الذروة ≈${f(peakPerHour)} سيارة/ساعة (${Math.round(washShare * 100)}% من ${f(allPerHour)} سيارة/ساعة تدخل المركز)، والطاقة ≈${f(capacityPerHour)} سيارة/ساعة بـ${washWorkers} عمال ومتوسط غسيل ${Math.round(avgWash)} دقيقة`;
    if (peakPerHour > capacityPerHour * 0.9)
      out.push(finding('warn', `${basis}${wait ? ` — انتظار تقديري ≈${wait} دقيقة لكل ساعة ذروة` : ''}. أنصح بتوفير عامل إضافي من ${hr(tf.peak.from)} حتى ${hr(tf.peak.to)}.`, { wash: { peakPerHour: round3(peakPerHour), capacityPerHour: round3(capacityPerHour), washShare: round3(washShare), workers: washWorkers, avgWash: Math.round(avgWash), wait } }));
    else out.push(finding('good', `عدد العمال الحالي (${washWorkers} في المغسلة) يكفي لضغط الذروة المتوقع: ${basis}.`));
  } else out.push(finding('info', 'لا توجد بيانات كافية بعد للتنبؤ بالازدحام — يتحسن التنبؤ بعد أسبوعين من التشغيل.'));
  const acc = forecastAccuracy(date, B, 14);
  if (acc.accuracy != null) out.push(finding(acc.accuracy >= 85 ? 'good' : 'info', `${acc.naiveMape != null && acc.naiveMape > acc.mape ? `النموذج الذي اخترته تلقائياً لهذا الفرع (${tf.modelName || "متوسط نفس اليوم"}) أخطأ بمتوسط ${f(acc.mape)}% مقابل ${f(acc.naiveMape)}% لو اعتمدنا رقم الأسبوع الماضي فقط. ` : ''}دقة توقعاتي لعدد السيارات خلال آخر ${cnt(acc.days, 'يوم', 'يومين', 'أيام')} = ${f(acc.accuracy)}% (متوسط الخطأ ${f(acc.mape)}%) — مقارنة كل توقع مع العدد الفعلي.`, { accuracy: acc }));
  out.push(finding('info', `دخل اليوم ${cnt(k.cars, 'سيارة', 'سيارتان', 'سيارات')} (أمس ${k.carsY})، متوسط الفاتورة ${f(k.avgTicket)} د.أ.`));
  const slow = ws.filter((w) => w.speed_ratio && w.speed_ratio > 1.3 && w.jobs >= 5);
  for (const w of slow.slice(0, 2)) out.push(finding('warn', `${w.name} (${deptName(w.dept)}) يستغرق ${Math.round((w.speed_ratio - 1) * 100)}% أطول من الوقت القياسي للخدمة — يحتاج تدريب أو مراجعة.`));
  const top = ws.sort((a, b) => b.gross - a.gross)[0];
  if (top) out.push(finding('good', `الأعلى إنتاجية آخر أسبوعين: ${top.name} بـ${cnt(top.jobs, 'خدمة', 'خدمتين', 'خدمات')} و${f(top.gross)} د.أ.`));
  const idle = all(`SELECT e.name, e.dept FROM employees e WHERE e.active = 1 ${bf('e.branch_id')} AND e.dept NOT IN ('admin') AND e.id NOT IN (SELECT DISTINCT worker_id FROM invoice_lines WHERE worker_id IS NOT NULL AND created_at >= ?)`, [addDays(date, -7)]);
  if (idle.length) out.push(finding('info', `عمال بدون خدمات مسجلة آخر 7 أيام: ${idle.map((i) => i.name).join('، ')} — تأكد من تسجيل أعمالهم أو راجع الحاجة لهم.`));
  return { summary: tf.expectedCars ? `ذروة متوقعة ${hr(tf.peak.from)}–${hr(tf.peak.to)}` : `${k.cars} سيارة اليوم`, findings: out, forecast: tf };
}

function ahmad() {
  const fc = stockForecast(14, B);
  const out = [];
  const urgent = fc.filter((x) => ['out', 'critical', 'low'].includes(x.status)).sort((a, b) => (a.daysLeft ?? 999) - (b.daysLeft ?? 999));
  for (const x of urgent.slice(0, 6)) {
    const t = x.status === 'out' ? `نفد مخزون ${x.name}!` :
      x.daysLeft != null ? `مخزون ${x.name} متبقٍ منه ${f(x.qty)} ${x.unit}. حسب معدل الاستهلاك (${f(x.perDay)}/يوم) سينفد خلال ${days(x.daysLeft)}.` :
      `مخزون ${x.name} تحت حد الطلب (${f(x.qty)} ${x.unit}).`;
    out.push(finding(x.status === 'out' || x.status === 'critical' ? 'alert' : 'warn', t, { item_id: x.id }));
  }
  // quantities already on open (draft / approved) purchase orders are not ordered twice
  const open = new Map(all(`SELECT pl.item_id, SUM(pl.qty) q FROM purchase_lines pl JOIN purchases p ON p.id = pl.purchase_id WHERE p.status IN ('draft','approved') ${bf('p.branch_id')} GROUP BY pl.item_id`).map((r) => [r.item_id, r.q]));
  const openQty = urgent.reduce((s, x) => s + Math.min(x.suggest, open.get(x.id) || 0), 0);
  const toOrder = urgent.map((x) => ({ ...x, suggest: Math.max(0, Math.ceil(x.suggest - (open.get(x.id) || 0))) })).filter((x) => x.suggest > 0);
  if (toOrder.length) {
    const total = round3(toOrder.reduce((s, x) => s + x.suggest * x.cost, 0));
    const liquid = round3(val(`SELECT COALESCE(SUM(l.debit - l.credit), 0) FROM journal_lines l JOIN journal_entries j ON j.id = l.entry_id WHERE l.account_code IN ('1100','1110','1120') ${bf('j.branch_id')}`) || 0);
    const after = round3(liquid - total);
    const lead = toOrder[0].leadDays;
    out.push(finding(after < 0 ? 'warn' : 'info', `جهزت طلب شراء مقترحاً لـ${cnt(toOrder.length, 'صنف واحد', 'صنفين', 'أصناف')} بقيمة تقديرية ${f(total)} د.أ للمراجعة والاعتماد. الأساس: مهلة المورد ${days(lead)} + مخزون أمان لكل صنف (≈95% توفر)${openQty ? `، وخصمت ${f(openQty)} وحدة موجودة في طلبات شراء مفتوحة` : '، ولا توجد طلبات شراء مفتوحة لنفس الأصناف'}. السيولة المسجلة (نقد + بنك + كليك) ≈${f(liquid)} د.أ وبعد الشراء ≈${f(after)} د.أ${after < 0 ? ' — لا تكفي، قسّم الطلب أو أجّل الأقل أولوية' : ''}.`, { action: 'purchase', liquidity: { before: liquid, after }, lines: toOrder.map((x) => ({ item_id: x.id, name: x.name, qty: x.suggest, unit: x.unit, unit_cost: x.cost, supplier_id: x.supplier_id, safety: x.safety, lead_days: x.leadDays, open: open.get(x.id) || 0 })) }));
  }
  const stale = fc.filter((x) => x.status === 'stale' && x.qty > 0).sort((a, b) => b.stockValue - a.stockValue);
  const staleValue = stale.reduce((s, x) => s + x.stockValue, 0);
  if (stale.length) out.push(finding('warn', `بضاعة راكدة (بدون بيع +45 يوم): ${stale.slice(0, 4).map((x) => x.name).join('، ')}${stale.length > 4 ? ' وغيرها' : ''} — قيمتها ${f(staleValue)} د.أ. أقترح عرضاً لتصريفها.`));
  const best = all(`SELECT i.name, -SUM(m.qty) q, i.unit FROM stock_moves m JOIN items i ON i.id = m.item_id WHERE m.type='sale' AND m.created_at >= ? ${bf('i.branch_id')} GROUP BY i.id ORDER BY q DESC LIMIT 3`, [addDays(today(), -30)]);
  if (best.length) out.push(finding('good', `الأكثر مبيعاً هذا الشهر: ${best.map((b) => `${b.name} (${f(b.q)} ${b.unit})`).join('، ')}.`));
  if (!out.length) out.push(finding('good', 'المخزون بحالة جيدة ولا توجد أصناف حرجة.'));
  const value = fc.reduce((s, x) => s + x.stockValue, 0);
  return { summary: urgent.length ? `${cnt(urgent.length, 'صنف', 'صنفان', 'أصناف')} بحاجة لانتباه` : 'المخزون سليم', findings: out, stockValue: round3(value) };
}

/** the Content Studio pipeline in Lian's and Sara's daily reports */
function contentFindings(reports, date) {
  const branch = B || one('SELECT id FROM branches ORDER BY id LIMIT 1')?.id;
  let p;
  try { p = contentPipeline(branch, date); } catch { return; }
  const L = reports.layan, S = reports.sara;
  const by = p.by || {};
  if (p.awaiting) L.findings.push(finding('warn', `${p.awaiting} بوست جاهز بانتظار موافقتك في استوديو المحتوى.`, { action: 'content_approvals', count: p.awaiting }));
  if (p.paid_waiting) L.findings.push(finding('warn', `${p.paid_waiting} اقتراح حملة ممولة بانتظار قرارك (لا يُصرف شيء بدون موافقتك).`, { action: 'content_paid' }));
  if (p.published_7d) L.findings.push(finding('good', `نشرنا ${p.published_7d} بوست آخر 7 أيام.`));
  if (by.ready_to_publish) L.findings.push(finding('warn', `${by.ready_to_publish} بوست حان موعد نشره — انشره وسجّل الرابط.`));
  if (p.overdue_shoots) S.findings.push(finding('warn', `${p.overdue_shoots} تصوير متأخر — الفريق لم يرفع اللقطات بعد.`, { action: 'shoots' }));
  if (p.today_shoots.length) S.findings.push(finding('info', `مطلوب تصوير اليوم: ${p.today_shoots.slice(0, 3).map((x) => x.title).join('، ')}.`));
  if (by.editing) S.findings.push(finding('info', `${by.editing} فيديو قيد المونتاج.`));
  if (by.changes) S.findings.push(finding('warn', `${by.changes} بوست مطلوب تعديله بعد ملاحظاتك.`));
  S.content = p; L.content = p;
}

/** what the entrance shows, added to the reports of operations, control, marketing and business development */
function gateFindings(reports, date) {
  const branch = B || one('SELECT id FROM branches ORDER BY id LIMIT 1')?.id;
  let d, w;
  try { d = gateReport(branch, date, date); w = gateReport(branch, addDays(date, -6), date); } catch (e) { console.error('[agents] gate report:', e.message); return; }
  const Y = reports.youssef, Z = reports.zaid, L = reports.layan, N = reports.noor, hour = (h) => `${h % 12 || 12} ${h < 12 ? 'صباحاً' : 'مساءً'}`;
  if (d.entered) Y.findings.push(finding('info', `دخلت ${d.entered} سيارة اليوم: ${d.new_customers} لأول مرة و${d.returning} سبق أن زارتنا (${d.returning_pct}%).`));
  if (w.wait.measured >= 5) Y.findings.push(finding(w.wait.avg_minutes > 25 ? 'warn' : 'good', `متوسط الانتظار قبل بدء الخدمة آخر 7 أيام ${Math.round(w.wait.avg_minutes)} دقيقة${w.peak ? `، والذروة حوالي الساعة ${hour(w.peak.hour)}` : ''}.`));
  if (d.checkin.waiting_confirm) Y.findings.push(finding('warn', `${d.checkin.waiting_confirm} زبون سجّل نفسه على التابلت ولم يؤكده الاستقبال بعد.`));
  if (d.left_without_service.count) Y.findings.push(finding('warn', `${d.left_without_service.count} سيارة غادرت اليوم بدون خدمة — اسأل الاستقبال عن السبب.`));
  if (d.served_not_billed.count) Z.findings.push(finding('warn', `${d.served_not_billed.count} سيارة عليها خدمات وغادرت بدون إصدار فاتورة — للمراجعة قبل اعتبارها مخالفة.`));
  if (d.unread) Z.findings.push(finding('warn', `${d.unread} سيارة لم تُقرأ لوحتها اليوم — يلزم إدخال رقمها من صفحة الاستقبال.`));
  const cams = cameraHealth(branch).filter((c) => ['offline', 'silent'].includes(c.state));
  if (cams.length && date === today()) Z.findings.push(finding('alert', `مشكلة اتصال بالكاميرا: ${cams.map((c) => c.name).join('، ')}.`));
  if (w.sources.length) L.findings.push(finding('info', `أكثر مصدر للزبائن آخر 7 أيام: ${w.sources[0].name} (${w.sources[0].customers} زبون).`));
  const x = w.cross_sell.find((c) => c.share_pct < 50);
  if (x) N.findings.push(finding('info', `فرصة بيع: ${x.customers} زبون لقسم ${x.from} لم يجربوا ${x.to} آخر 90 يوماً (${x.share_pct}% فقط جرّبوا القسمين).`));
  Y.gate = d;
}

function ranaReport(date) {
  const branch = B || one('SELECT id FROM branches ORDER BY id LIMIT 1')?.id;
  try { return retentionReport(branch, date); } catch (e) { return { summary: 'تعذر التحليل', findings: [finding('info', 'تحليل الزبائن غير متاح حالياً: ' + e.message)] }; }
}

function layan(date) {
  const wow = weekOverWeek(date, B);
  const hist = deptWeeklyHistory(date, 4, B);
  const unusual = (d) => { const h = (hist[d.code] || []).concat(d.lastWeek).filter((x) => x > 0); return h.length < 3 || d.thisWeek < mean(h) - std(h); };
  const out = [];
  const offers = [];
  for (const d of wow) {
    if (d.lastWeek > 20 && d.change != null && d.change <= -15 && unusual(d)) {
      const offer = guardOffer({ ...(OFFER_IDEAS[d.code] || { title: `عرض ${d.name}`, body: 'خصم 10% هذا الأسبوع', discount: 10 }) }, d.code, date);
      out.push(finding('warn', `مبيعات ${d.name} منخفضة ${Math.abs(Math.round(d.change))}% هذا الأسبوع (${f(d.thisWeek)} مقابل ${f(d.lastWeek)} د.أ). جهزت عرضاً ترويجياً وتصميماً للنشر على فيسبوك وإنستغرام. ${offer.marginNote}`, { dept: d.code }));
      offers.push({ dept: d.code, deptName: d.name, ...offer });
    } else if (d.change != null && d.change <= -15 && d.lastWeek > 20) out.push(finding('info', `${d.name} أقل ${Math.abs(Math.round(d.change))}% من الأسبوع الماضي، لكنه ضمن التذبذب الطبيعي لآخر 5 أسابيع — لا حاجة لعرض الآن.`));
    else if (d.change != null && d.change >= 15 && d.thisWeek > 20) out.push(finding('good', `${d.name} مرتفعة ${Math.round(d.change)}% عن الأسبوع الماضي.`));
  }
  const ins = customerInsights(B);
  if (ins.lapsed.length) {
    out.push(finding('info', `${cnt(ins.lapsed.length, 'عميل دائم', 'عميلان دائمان', 'عملاء دائمين')} لم يزرنا منذ أكثر من 45 يوماً (أعلاهم إنفاقاً: ${ins.lapsed.slice(0, 3).map((c) => c.name).join('، ')}). أقترح رسالة "اشتقنالك" مع خصم 10%.`, { action: 'lapsed', customers: ins.lapsed.slice(0, 50) }));
  }
  const due = all(
    `SELECT COUNT(DISTINCT i.vehicle_id) n FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
     WHERE i.status='issued' AND l.dept='oil' AND json_extract(l.meta,'$.next_change_date') BETWEEN ? AND ?`, [date, addDays(date, 7)]
  )[0].n;
  if (due) out.push(finding('info', `${cnt(due, 'سيارة', 'سيارتان', 'سيارات')} موعد تغيير زيتها خلال 7 أيام — أرسل لهم تذكيراً (قائمة التذكير جاهزة في صفحة العملاء).`));
  if (!offers.length && wow.every((d) => !d.lastWeek)) out.push(finding('info', 'سأبدأ بمقارنة المبيعات أسبوعياً بعد توفر أسبوعين من البيانات.'));
  if (!offers.length && wow.some((d) => d.lastWeek)) {
    const weakest = [...wow].filter((d) => d.thisWeek > 0).sort((a, b) => (a.change ?? 0) - (b.change ?? 0))[0];
    if (weakest) offers.push({ dept: weakest.code, deptName: weakest.name, ...guardOffer({ ...(OFFER_IDEAS[weakest.code] || {}) }, weakest.code, date) });
  }
  return { summary: offers.length ? `${cnt(offers.length, 'عرض ترويجي جاهز', 'عرضان جاهزان', 'عروض جاهزة')}` : 'المبيعات مستقرة', findings: out, offers, wow };
}

/** margin of an offer after its discount and free labour; caps the discount so the margin never drops under 15%, and sets a stop rule + expiry */
function guardOffer(o, dept, date) {
  const s = one(`SELECT COALESCE(SUM(l.line_total), 0) rev, COALESCE(SUM(CASE WHEN l.item_id IS NOT NULL THEN l.qty * l.unit_cost ELSE 0 END), 0) cost, COUNT(*) n
                 FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE i.status = 'issued' AND l.dept = ? AND i.issued_at >= ? ${bf('i.branch_id')}`, [dept, addDays(date, -29)]);
  const labour = o.freeLabour ? (val(`SELECT AVG(labor_cost) FROM services WHERE dept = ? AND labor_cost > 0 ${bf('branch_id')}`, [dept]) || 1.5) : 0;
  const avgLine = s?.n ? s.rev / s.n : 0, avgCost = s?.n ? s.cost / s.n : 0;
  const before = avgLine ? (avgLine - avgCost) / avgLine * 100 : null;
  const marginAt = (disc) => { const p = avgLine * (1 - disc / 100); return p > 0 ? ((p - avgCost - labour) / p) * 100 : null; };
  let disc = o.discount || 0;
  while (disc > 0 && marginAt(disc) != null && marginAt(disc) < 15) disc -= 5;
  const after = marginAt(disc);
  const expires = addDays(date, 7);
  if (o.discount && disc !== o.discount) { o.title = o.title.replace(`${o.discount}%`, `${disc}%`); o.body = o.body.replace(`${o.discount}%`, `${disc}%`); o.caption = (o.caption || '').replace(`${o.discount}%`, `${disc}%`); }
  return {
    ...o, discount: disc, expires, marginBefore: before == null ? null : round3(before), marginAfter: after == null ? null : round3(after), labourCost: round3(labour),
    stop: `يتوقف العرض إذا نزل هامش الصنف عن 10% أو في ${expires}`,
    marginNote: after == null ? `ينتهي العرض في ${expires}.` : `الهامش قبل العرض ${f(before)}% وبعده ${f(after)}%${labour ? ` (بعد تكلفة تركيب ≈${f(labour)} د.أ)` : ''}${o.discount && disc !== o.discount ? ` — خفّضت الخصم من ${o.discount}% إلى ${disc}% حتى لا يبيع بخسارة` : ''}. حد الإيقاف: هامش أقل من 10% أو انتهاء العرض في ${expires}.`,
  };
}

const OFFER_IDEAS = {
  wash: { title: 'غسيل VIP بسعر العادي', body: 'غسيل داخلي وخارجي + تلميع إطارات بسعر الغسيل العادي — من الأحد للأربعاء', tag: 'لفترة محدودة', caption: '✨ سيارتك بتستاهل VIP! غسيل كامل داخلي وخارجي + تلميع إطارات بسعر الغسيل العادي. العرض من الأحد للأربعاء في مركز الراشد 🚗💦 #الراشد #غسيل_سيارات #عمان' },
  tires: { title: 'فحص وترصيص مجاني', body: 'مع كل تبديل إطارين: ترصيص + فحص ضغط وهواء نيتروجين مجاناً', tag: 'أمانك أولاً', caption: '🛞 بدّل إطارين واحصل على ترصيص وفحص كامل مجاناً! سلامتك على الطريق تبدأ من الراشد. #الراشد #إطارات #بناشر' },
  oil: { title: 'غيار زيت + فلتر هدية', body: 'غيّر زيتك عندنا واحصل على فلتر الزيت مجاناً وفحص 10 نقاط', tag: 'هذا الأسبوع فقط', caption: '🛢️ غيار زيت في الراشد = فلتر مجاني + فحص 10 نقاط لسيارتك. لا تأجل موعدك! #الراشد #غيار_زيت' },
  electric: { title: 'فحص كمبيوتر مجاني', body: 'فحص كمبيوتر وبطارية مجاني مع أي خدمة كهرباء', tag: 'قبل ما تعلق', caption: '⚡ لمبة المحرك ضاوية؟ فحص كمبيوتر وبطارية مجاني مع أي خدمة كهرباء في الراشد. #الراشد #كهرباء_سيارات' },
  accessories: { discount: 20, freeLabour: true, title: 'خصم 20% على الإكسسوارات', body: 'خصم 20% على الإكسسوارات مع تركيب مجاني', tag: 'دلّل سيارتك', caption: '🎁 خصم 20% على إكسسوارات السيارات مع تركيب مجاني! زورونا في الراشد. #الراشد #اكسسوارات_سيارات' },
};

function khaled(date) {
  const rows = profitability(addDays(date, -29) + ' 00:00:00', date + ' 23:59:59', B);
  const out = [];
  const services = rows.filter((r) => r.kind === 'service' && r.times >= 3);
  const byPPM = services.filter((s) => s.profit_per_min).sort((a, b) => b.profit_per_min - a.profit_per_min);
  if (byPPM.length) {
    const b = byPPM[0];
    out.push(finding('good', `أعلى خدمة ربحية لكل دقيقة عمل: ${b.name} (${f(b.profit_per_min)} د.أ/دقيقة، هامش ${f(b.margin)}%). ركّز التسويق عليها.`));
    const w = byPPM[byPPM.length - 1];
    // companion sales: what else the same invoices bought, and how many such jobs a day (demand) — a cheap service may bring the customer in
    const attach = (name) => one(`SELECT COUNT(DISTINCT l.invoice_id) n, COALESCE((SELECT SUM(o.line_total) FROM invoice_lines o WHERE o.invoice_id IN (SELECT l2.invoice_id FROM invoice_lines l2 JOIN invoices i2 ON i2.id = l2.invoice_id LEFT JOIN services s2 ON s2.id = l2.service_id
       WHERE i2.status = 'issued' AND i2.issued_at >= ? AND COALESCE(s2.name, l2.description) = ? ${bf('i2.branch_id')}) AND COALESCE((SELECT name FROM services WHERE id = o.service_id), o.description) != ?), 0) extra
       FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id LEFT JOIN services s ON s.id = l.service_id WHERE i.status = 'issued' AND i.issued_at >= ? AND COALESCE(s.name, l.description) = ? ${bf('i.branch_id')}`,
      [addDays(date, -29), name, name, addDays(date, -29), name]);
    if (byPPM.length > 2) {
      const a = attach(w.name);
      const perJob = a?.n ? a.extra / a.n : 0;
      out.push(finding('warn', `أقل خدمة ربحية لكل دقيقة: ${w.name} (${f(w.profit_per_min)} د.أ/دقيقة، ${f(w.times / 30)} مرة يومياً بالمتوسط، تكلفة فعلية ${f(w.cost / Math.max(1, w.times))} د.أ للمرة). ${perJob > 0.5 ? `لكن فواتيرها تجلب بيعاً مصاحباً بمتوسط ${f(perJob)} د.أ — احسبه قبل رفع السعر أو إلغائها.` : 'لا تجلب بيعاً مصاحباً يُذكر — راجع سعرها أو اختصر وقتها.'} المقارنة لا تشمل إشغال المسرب: أدخل عدد المسارب لكل قسم لتحسب ربح الساعة لكل مسرب.`));
    }
  }
  const lowMargin = rows.filter((r) => r.kind === 'item' && r.margin != null && r.margin < 12 && r.revenue > 30).slice(0, 3);
  for (const x of lowMargin) out.push(finding('warn', `هامش ربح ${x.name} ضعيف (${f(x.margin)}%). أقترح رفع السعر أو التفاوض مع المورد.`));
  const pl = profitAndLoss(addDays(date, -29), date, B);
  const bestDept = [...pl.depts].sort((a, b) => b.net - a.net)[0];
  const worstDept = [...pl.depts].filter((d) => d.revenue > 0).sort((a, b) => a.net - b.net)[0];
  if (bestDept?.revenue) out.push(finding('info', `آخر 30 يوم: الأكثر ربحاً ${bestDept.name} (صافي ${f(bestDept.net)} د.أ)${worstDept && worstDept !== bestDept ? `، والأضعف ${worstDept.name} (صافي ${f(worstDept.net)} د.أ)` : ''}.`));
  if (pl.total.revenue) out.push(finding('info', `صافي ربح المشروع آخر 30 يوم ${f(pl.total.net)} د.أ بهامش ${f(pl.total.margin)}% بعد الرواتب والمصاريف المركزية.`));
  if (!out.length) out.push(finding('info', 'أحتاج أسبوعين على الأقل من البيانات لتحليل الربحية بدقة.'));
  return { summary: pl.total.revenue ? `هامش 30 يوم ${f(pl.total.margin)}%` : 'بانتظار البيانات', findings: out, top: byPPM.slice(0, 8) };
}

function noor() {
  const ins = customerInsights(B);
  const out = [];
  const total = ins.mix.reduce((s, m) => s + m.n, 0) || 1;
  const suv = ins.mix.find((m) => m.size_class === 'suv')?.n || 0;
  if (suv / total > 0.3) out.push(finding('info', `${Math.round((suv / total) * 100)}% من سيارات عملائنا جيب/SUV — فرصة لدراسة خدمة "تلميع نانو سيراميك" وتغليف الحماية بتسعير خاص بالـSUV.`));
  if (ins.crossSell.multiPct < 25 && ins.crossSell.avgDepts)
    out.push(finding('warn', `${f(100 - ins.crossSell.multiPct)}% من الفواتير من قسم واحد فقط. اقتراح: موظف الاستقبال يعرض فحص زيت/إطارات مجاني لكل سيارة تدخل المغسلة — زيادة 5% في البيع المتقاطع = دخل إضافي ملحوظ شهرياً.`));
  else if (ins.crossSell.avgDepts) out.push(finding('good', `${f(ins.crossSell.multiPct)}% من الفواتير تشمل أكثر من قسم — البيع المتقاطع جيد.`));
  if (ins.makes.length) out.push(finding('info', `أكثر الماركات عندنا: ${ins.makes.slice(0, 4).map((m) => `${m.make} (${m.n})`).join('، ')} — خزّن الفلاتر والقطع الأكثر طلباً لها.`));
  const hybrid = val(`SELECT COUNT(*) FROM vehicles WHERE (lower(COALESCE(model,'') || ' ' || COALESCE(notes,'')) LIKE '%hybrid%' OR model LIKE '%هايبرد%') ${bf('branch_id')}`);
  if (hybrid) out.push(finding('info', `لدينا ${cnt(hybrid, 'سيارة هايبرد مسجلة', 'سيارتا هايبرد مسجلتان', 'سيارات هايبرد مسجلة')} —${val(`SELECT COUNT(*) FROM services WHERE active = 1 AND name LIKE '%هايبرد%' ${bf('branch_id')}`) ? 'خدمة فحص الهايبرد موجودة — طوّرها بعرضها على هذه السيارات.' : 'خدمة جديدة مقترحة: فحص بطاريات الهايبرد (احسب نقطة التعادل = سعر الجهاز ÷ ربح الفحص الواحد).'}`));
  const plans = all(`SELECT name FROM sub_plans WHERE active = 1 ${bf('branch_id')}`);
  const subs = val(`SELECT COUNT(*) FROM subscriptions WHERE status = 'active' ${bf('branch_id')}`);
  if (plans.length) out.push(finding('info', `اشتراكات الغسيل موجودة أصلاً (${[...new Set(plans.map((p) => p.name))].join('، ')}) و${cnt(subs, 'مشترك نشط', 'مشتركان نشطان', 'مشتركين نشطين')} — هذا تطوير لخدمة قائمة: اعرضها على كل عميل غسيل متكرر بدل إطلاق خدمة جديدة.`));
  const ideas = ['خدمة استلام وتسليم السيارة من البيت', 'باقة صيانة دورية للشركات والأساطيل'].concat(plans.length ? [] : ['اشتراك غسيل شهري (دخل ثابت)']);
  out.push(finding('info', `خدمات جديدة مقترحة للدراسة: ${ideas.join('، ')}. قبل الإطلاق: احسب الطلب المدفوع المتوقع ونقطة التعادل (التكلفة الثابتة ÷ ربح الخدمة الواحدة).`));
  return { summary: 'فرص نمو مقترحة', findings: out };
}

function zaid(date) {
  const rec = cameraReconciliation(date, B);
  const an = anomalies(addDays(date, -6) + ' 00:00:00', date + ' 23:59:59', B);
  const out = [];
  if (rec.cameraEntries) {
    if (rec.inService) out.push(finding('info', `${cnt(rec.inService, 'سيارة', 'سيارتان', 'سيارات')} ما زالت داخل المركز قيد الخدمة — لا تُحسب استثناءً قبل خروجها.`));
    if (rec.unmatched.length - rec.inService)
      out.push(finding(rec.pending ? 'warn' : 'info', `الكاميرات سجلت ${cnt(rec.cameraEntries, 'سيارة', 'سيارتين', 'سيارات')} مقابل ${cnt(rec.invoices, 'فاتورة', 'فاتورتين', 'فواتير')}. يوجد ${cnt(rec.unmatched.length - rec.inService, 'سيارة', 'سيارتان', 'سيارات')} بدون فاتورة بعد استبعاد السيارات قيد الخدمة (${rec.pending} بانتظار المراجعة: ${[rec.noVisit ? `${rec.noVisit} دون أمر عمل` : '', rec.leftUnbilled ? `${rec.leftUnbilled} خرجت دون فاتورة` : ''].filter(Boolean).join('، ') || 'راجع السبب'}). لا تُعتبر مخالفة قبل مراجعة السبب وتسجيل وقت المراجعة.`));
    if (rec.unmatched.length && rec.likelyMisreads) out.push(finding('info', `${cnt(rec.likelyMisreads, 'فرق واحد', 'فرقان', 'فروقات')} على الأغلب خطأ قراءة كاميرا: اللوحة المقروءة تختلف برقم واحد عن سيارة لها فاتورة — صحّح القراءة من صفحة المطابقة.`));
    if (!rec.unmatched.length) out.push(finding('good', `مطابقة كاملة: ${rec.cameraEntries} سيارة بالكاميرا و${rec.invoices} فاتورة.`));
  } else out.push(finding('info', 'لا توجد قراءات كاميرا اليوم — تأكد من اتصال الكاميرات.'));
  for (const v of an.voidsByUser.filter((v) => v.n >= 3)) out.push(finding('warn', `تم إلغاء ${cnt(v.n, 'فاتورة', 'فاتورتين', 'فواتير')} بواسطة ${v.name} خلال 7 أيام بقيمة ${f(v.t)} د.أ — راجع الأسباب في سجل التدقيق.`));
  const du = discountByUser(addDays(date, -29) + ' 00:00:00', date + ' 23:59:59', B).filter((u) => u.n >= 10);
  if (du.length >= 3) {
    const shares = du.map((u) => u.share), med = median(shares);
    for (const u of du) {
      const z = robustZ(u.share, shares);
      if (z > 3 && u.share > Math.max(10, med * 2)) out.push(finding('warn', `${u.name} يعطي خصماً في ${f(u.share)}% من فواتيره خلال 30 يوماً مقابل ${f(med)}% لبقية الزملاء (مجموع ${f(u.total)} د.أ) — يستحق المراجعة، وقد يكون له سبب مقبول.`, { user_id: u.id }));
    }
  }
  if (an.bigDiscounts.length) out.push(finding('warn', `${cnt(an.bigDiscounts.length, 'فاتورة', 'فاتورتان', 'فواتير')} بخصم مرتفع خلال الأسبوع (أعلاها ${an.bigDiscounts[0].number} بخصم ${f(an.bigDiscounts[0].discount)} د.أ، أصدرها: ${an.bigDiscounts[0].issued_by || '—'}).`));
  if (an.afterHours.length) out.push(finding('alert', `${cnt(an.afterHours.length, 'عملية حساسة', 'عمليتان حساستان', 'عمليات حساسة')} (إلغاء/حذف/تسوية) تمت خارج ساعات العمل.`));
  if (an.adjustments.length) out.push(finding('info', `${cnt(an.adjustments.length, 'تسوية مخزون', 'تسويتا مخزون', 'تسويات مخزون')} بالنقص هذا الأسبوع بقيمة ${f(Math.abs(an.adjustments.reduce((s, a) => s + a.value, 0)))} د.أ.`));
  if (an.unbilledExits.length) out.push(finding('warn', `${cnt(an.unbilledExits.length, 'سيارة خرجت', 'سيارتان خرجتا', 'سيارات خرجت')} بدون فاتورة هذا الأسبوع.`));
  if (out.length === 1 && out[0].level !== 'warn') out.push(finding('good', 'لا توجد مؤشرات غير طبيعية في الإلغاءات والخصومات هذا الأسبوع.'));
  return { summary: rec.pending ? `${cnt(rec.pending, 'فرق كاميرا', 'فرقا كاميرا', 'فروقات كاميرا')} للمراجعة` : 'لا مخالفات', findings: out, reconciliation: rec };
}

function sara(layanReport) {
  const biz = brandOf();
  const designs = (layanReport.offers || []).map((o) => ({ ...o, svg: posterSVG(o, biz) }));
  return {
    summary: designs.length ? `${cnt(designs.length, 'تصميم جاهز', 'تصميمان جاهزان', 'تصاميم جاهزة')} للنشر` : 'لا تصاميم مطلوبة اليوم',
    findings: designs.length ? [finding('good', `جهزت ${cnt(designs.length, 'تصميماً', 'تصميمين', 'تصاميم')} بمقاس إنستغرام (1080×1080) مع النص المقترح للنشر، وعليه هاتف الفرع (${biz.phone || 'غير مدخل'}) وتاريخ انتهاء العرض.`), finding('info', 'لا يُنشر أي تصميم قبل اعتماد العرض من المالك: تأكد من رقم الفرع والسعر وتاريخ الانتهاء أولاً.')] : [finding('info', 'بانتظار عروض من التسويق.')],
    designs,
  };
}

function esc(s) { return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
export function posterSVG(o, biz) {
  const colors = { wash: ['#0B3B4A', '#0891B2'], tires: ['#1E293B', '#64748B'], oil: ['#3B2306', '#D97706'], electric: ['#0B1F4A', '#2563EB'], accessories: ['#3F0A24', '#DB2777'] };
  const [c1, c2] = colors[o.dept] || ['#111827', '#C9A227'];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1080" width="1080" height="1080" direction="rtl">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>
  <pattern id="p" width="60" height="60" patternUnits="userSpaceOnUse"><path d="M0 60 L60 0" stroke="#ffffff" stroke-opacity=".05" stroke-width="2"/></pattern></defs>
  <rect width="1080" height="1080" fill="url(#g)"/><rect width="1080" height="1080" fill="url(#p)"/>
  <circle cx="900" cy="180" r="260" fill="#ffffff" fill-opacity=".06"/><circle cx="140" cy="960" r="200" fill="#ffffff" fill-opacity=".05"/>
  <text x="540" y="150" text-anchor="middle" font-family="IBM Plex Sans Arabic, Tahoma, sans-serif" font-size="46" font-weight="700" fill="#F5D76E">${esc(biz.logo_text || 'الراشد')}</text>
  <text x="540" y="200" text-anchor="middle" font-family="IBM Plex Sans Arabic, Tahoma, sans-serif" font-size="26" fill="#ffffff" fill-opacity=".75">${esc(o.deptName || '')} — ${esc(biz.name || '')}</text>
  <rect x="390" y="300" width="300" height="64" rx="32" fill="#F5D76E"/><text x="540" y="343" text-anchor="middle" font-family="IBM Plex Sans Arabic, Tahoma, sans-serif" font-size="30" font-weight="700" fill="${c1}">${esc(o.tag || 'عرض خاص')}</text>
  <text x="540" y="520" text-anchor="middle" font-family="IBM Plex Sans Arabic, Tahoma, sans-serif" font-size="86" font-weight="800" fill="#ffffff">${esc(o.title || '')}</text>
  ${wrap(o.body || '', 30).map((ln, i) => `<text x="540" y="${640 + i * 60}" text-anchor="middle" font-family="IBM Plex Sans Arabic, Tahoma, sans-serif" font-size="42" fill="#ffffff" fill-opacity=".9">${esc(ln)}</text>`).join('')}
  <rect x="0" y="930" width="1080" height="150" fill="#000000" fill-opacity=".28"/>
  ${o.expires ? `<text x="540" y="880" text-anchor="middle" font-family="IBM Plex Sans Arabic, Tahoma, sans-serif" font-size="30" fill="#F5D76E">العرض ساري حتى ${esc(o.expires)}</text>` : ''}
  <text x="540" y="1015" text-anchor="middle" font-family="IBM Plex Sans Arabic, Tahoma, sans-serif" font-size="36" fill="#ffffff">${esc(biz.phone || '')}  ${biz.phone && biz.city ? '•' : ''}  ${esc(biz.city || '')}</text>
</svg>`;
}
function wrap(text, n) {
  const words = String(text).split(' ');
  const lines = [];
  let cur = '';
  for (const w of words) { if ((cur + ' ' + w).trim().length > n) { lines.push(cur.trim()); cur = w; } else cur += ' ' + w; }
  if (cur.trim()) lines.push(cur.trim());
  return lines.slice(0, 3);
}

// ---------------- the daily cycle ----------------
export function runDailyCycle(date = today(), branchId = null) {
  B = branchId;
  const reports = {};
  reports.youssef = youssef(date);
  reports.ahmad = ahmad(date);
  reports.layan = layan(date);
  reports.sara = sara(reports.layan);
  contentFindings(reports, date);
  reports.omar = omar(date);
  reports.rana = ranaReport(date);
  reports.khaled = khaled(date);
  reports.noor = noor(date);
  reports.zaid = zaid(date);
  gateFindings(reports, date);
  reports.issa = issa(date, reports);
  const timeline = [
    { time: '08:00', agent: 'youssef', title: 'مدير العمليات', text: reports.youssef.findings[0]?.text },
    { time: '11:30', agent: 'ahmad', title: 'مدير المخزون', text: reports.ahmad.findings[0]?.text },
    { time: '14:00', agent: 'layan', title: 'مديرة التسويق', text: reports.layan.findings[0]?.text || 'المبيعات مستقرة هذا الأسبوع.' },
    { time: '18:00', agent: 'omar', title: 'المحاسب', text: reports.omar.findings.find((x) => x.level === 'alert' || x.level === 'warn')?.text || reports.omar.findings[0]?.text },
    { time: '22:00', agent: 'issa', title: 'المدير العام', text: reports.issa.findings[0]?.text },
  ];
  return { date, agents: AGENTS, reports, timeline };
}

function issa(date, reports) {
  const k = dayKpis(date, B);
  const decisions = [];
  const ahmadPO = reports.ahmad.findings.find((x) => x.action === 'purchase');
  if (ahmadPO) decisions.push({ agent: 'ahmad', title: 'اعتماد طلب الشراء المقترح', detail: ahmadPO.text, impact: 'منع توقف البيع بسبب نفاد المخزون', type: 'purchase', payload: { lines: ahmadPO.lines } });
  const staffing = reports.youssef.findings.find((x) => x.level === 'warn' && x.text.includes('عامل إضافي'));
  if (staffing) decisions.push({ agent: 'youssef', title: 'إضافة عامل في وقت الذروة', detail: staffing.text, impact: 'تقليل وقت الانتظار وعدم خسارة الزبائن', type: 'staffing' });
  const offer = reports.layan.offers?.[0];
  if (offer && reports.layan.findings.some((x) => x.level === 'warn')) decisions.push({ agent: 'layan', title: `إطلاق عرض: ${offer.title}`, detail: `${offer.body} — لرفع مبيعات ${offer.deptName}.`, impact: 'استعادة المبيعات المنخفضة', type: 'offer', payload: offer });
  const lapsed = reports.layan.findings.find((x) => x.action === 'lapsed');
  if (lapsed) decisions.push({ agent: 'layan', title: 'حملة استرجاع العملاء المنقطعين', detail: lapsed.text, impact: 'إعادة عملاء دائمين', type: 'campaign' });
  const comp = reports.rana.findings.find((x) => x.action === 'complaints');
  if (comp) decisions.push({ agent: 'rana', title: 'متابعة شكاوى الزبائن المفتوحة', detail: comp.text, impact: 'منع خسارة الزبون وتقييم سلبي', type: 'review' });
  const risk = reports.rana.findings.find((x) => x.action === 'at_risk');
  if (risk && risk.count >= 3) decisions.push({ agent: 'rana', title: `استرجاع ${risk.count} زبون معرّض للانقطاع`, detail: `${risk.text} العرض المقترح: ${reports.rana.offer?.text || 'تذكير ودّي'}.`, impact: 'الحفاظ على زبائن دائمين قبل خسارتهم', type: 'campaign' });
  const cap = reports.layan.findings.find((x) => x.action === 'content_approvals');
  if (cap) decisions.push({ agent: 'layan', title: `مراجعة ${cap.count} بوست بانتظار موافقتك`, detail: cap.text, impact: 'النشر في موعده حسب خطة المحتوى', type: 'review' });
  const cash = reports.omar.findings.find((x) => x.level === 'alert');
  if (cash) decisions.push({ agent: 'omar', title: 'مراجعة فرق الصندوق مع مدير القسم', detail: cash.text, impact: 'ضبط النقد', type: 'review' });
  const cam = reports.zaid.reconciliation;
  if (cam?.pending) decisions.push({ agent: 'zaid', title: `مراجعة ${cam.pending} فرق بين الكاميرات والفواتير`, detail: 'سيارات دخلت ولم تصدر لها فواتير — يجب معرفة السبب قبل اعتبارها مخالفة.', impact: 'منع تسرّب الإيرادات', type: 'review' });
  const kh = reports.khaled.findings.find((x) => x.level === 'warn');
  if (kh) decisions.push({ agent: 'khaled', title: 'مراجعة تسعير خدمة/منتج ضعيف الربحية', detail: kh.text, impact: 'رفع هامش الربح', type: 'pricing' });
  const OWN = { purchase: ['مسؤول المشتريات بعد اعتماد المالك', 1], staffing: ['مدير التشغيل', 1], offer: ['المالك (اعتماد) ثم التسويق', 1], campaign: ['الاستقبال / الكاشير', 2], review: ['المحاسب ومدير القسم', 0], pricing: ['المالك', 3] };
  for (const d of decisions) { const [owner, inDays] = OWN[d.type] || ['المالك', 1]; d.payload = { ...(d.payload || {}), owner, due: addDays(date, inDays) }; }
  const top3 = decisions.slice(0, 3);
  const deptBest = [...k.depts].sort((a, b) => b.gross - a.gross)[0];
  const inside = val(`SELECT COUNT(*) FROM visits WHERE status = 'open' AND date(entered_at) = ? ${bf('branch_id')}`, [date]);
  const closed = !!one(`SELECT 1 x FROM cash_closings WHERE date = ? ${bf('branch_id')} LIMIT 1`, [date]);
  const opener = inside ? `ملخص حتى الآن — الدوام لم ينتهِ (${cnt(inside, 'سيارة', 'سيارتان', 'سيارات')} داخل المركز ولم تصدر فواتيرها بعد).` : closed ? 'انتهى الدوام وأُغلق الصندوق.' : 'ملخص حتى الآن — الصندوق لم يُغلق بعد، والتقرير النهائي يصدر بعد الإغلاق.';
  const findings = [
    finding('info', `${opener} إيرادات اليوم ${f(k.gross)} د.أ${k.vsYesterday != null ? ` (${k.vsYesterday >= 0 ? '↑' : '↓'} ${Math.abs(Math.round(k.vsYesterday))}% عن أمس)` : ''}، صافي ربح تقديري ${f(k.net)} د.أ، ${cnt(k.cars, 'سيارة', 'سيارتان', 'سيارات')}. ${top3.length ? (top3.length === 1 ? 'هذا قرار مقترح لتحسين أرباح الغد.' : top3.length === 2 ? 'هذان قراران مقترحان لتحسين أرباح الغد.' : 'هذه ثلاثة قرارات مقترحة لتحسين أرباح الغد.') : ''}`),
  ];
  if (deptBest?.gross) findings.push(finding('good', `القسم الأقوى اليوم: ${deptBest.name} (${f(deptBest.gross)} د.أ).`));
  top3.forEach((d, i) => findings.push(finding('info', `${i + 1}. ${d.title} — ${d.impact}. المسؤول: ${d.payload.owner} · الموعد: ${d.payload.due}.`)));
  return { summary: top3.length ? cnt(top3.length, 'قرار مقترح', 'قراران مقترحان', 'قرارات مقترحة') : 'لا قرارات اليوم', findings, decisions, shift: { inside, closed, final: !inside && closed } };
}

export function snapshotForLLM(date = today(), branchId = null) {
  B = branchId;
  const k = dayKpis(date, B);
  const pl30 = profitAndLoss(addDays(date, -29), date, B);
  const cycle = runDailyCycle(date, branchId);
  return {
    date, business: brandOf().name,
    today: { gross: k.gross, net: k.net, margin: k.margin, cars: k.cars, invoices: k.invoices, avgTicket: k.avgTicket, vsYesterday: k.vsYesterday, receivables: k.receivables, depts: k.depts.map((d) => ({ name: d.name, gross: d.gross, net: d.net })) },
    last30: { revenue: pl30.total.revenue, net: pl30.total.net, margin: pl30.total.margin, depts: pl30.depts.map((d) => ({ name: d.name, revenue: d.revenue, net: d.net, margin: d.margin })) },
    agents: Object.fromEntries(Object.entries(cycle.reports).map(([id, r]) => [id, { summary: r.summary, findings: r.findings.map((x) => x.text) }])),
  };
}

/** branding used on posters / reports: the branch (or the group) */
export function brandOf(branchId = B) {
  const biz = getSetting('business');
  const b = branchId ? one('SELECT * FROM branches WHERE id = ?', [branchId]) : null;
  return b ? { ...biz, name: b.name, logo_text: b.short_name || biz.logo_text, phone: b.phone || biz.phone, city: b.city || biz.city } : biz;
}
