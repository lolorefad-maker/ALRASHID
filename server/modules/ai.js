// Virtual AI office: daily cycle, decisions workflow, chat with the AI manager, designs
import { all, one, insert, run, tx, today, nowLocal, parseJSON, getSetting, round3 } from '../core/db.js';
import { bad, notFound, str, send } from '../core/http.js';
import { perm, audit, ownRow } from '../core/auth.js';
import { runDailyCycle, snapshotForLLM, AGENTS, posterSVG, brandOf } from '../lib/agents.js';
import { askManager, llmAvailable } from '../lib/llm.js';

function persistDecisions(date, decisions, branch) {
  for (const d of decisions) {
    // same decision with an updated count (e.g. 'review 3 gaps' → 'review 5 gaps') updates the open one instead of piling up
    const key = (t) => String(t).replace(/[\d.,]+/g, '#');
    const same = all('SELECT id, title, status FROM ai_decisions WHERE date = ? AND agent = ? AND branch_id = ?', [date, d.agent, branch]).find((x) => key(x.title) === key(d.title));
    if (same) { if (same.status === 'proposed' && same.title !== d.title) run('UPDATE ai_decisions SET title = ?, detail = ? WHERE id = ?', [d.title, d.detail, same.id]); continue; }
    insert('ai_decisions', { branch_id: branch, date, agent: d.agent, title: d.title, detail: d.detail, impact: d.impact, payload: JSON.stringify({ type: d.type, ...(d.payload || {}) }) });
  }
}

export default (r) => {
  r.get('/api/ai/office', perm('ai.use'), (ctx) => {
    const date = ctx.query.date || today();
    const cycle = runDailyCycle(date, ctx.branch);
    persistDecisions(date, cycle.reports.issa.decisions || [], ctx.branch);
    cycle.decisions = all('SELECT * FROM ai_decisions WHERE date = ? AND branch_id = ? ORDER BY id', [date, ctx.branch]).map((d) => ({ ...d, payload: parseJSON(d.payload, {}) }));
    cycle.llm = llmAvailable();
    return cycle;
  });

  r.get('/api/ai/agents', perm('ai.use'), () => AGENTS);

  r.get('/api/ai/decisions', perm('ai.use'), (ctx) =>
    all(`SELECT d.*, u.name decided_by_name FROM ai_decisions d LEFT JOIN users u ON u.id = d.decided_by WHERE d.branch_id = ? ORDER BY d.id DESC LIMIT 200`, [ctx.branch]).map((d) => ({ ...d, payload: parseJSON(d.payload, {}) })));

  r.post('/api/ai/decisions/:id/:action', perm('ai.decide'), (ctx) => {
    const d = ownRow('ai_decisions', ctx.params.id, ctx);
    if (d.status !== 'proposed') throw bad('تم اتخاذ قرار مسبقاً');
    const action = ctx.params.action;
    if (!['approve', 'reject', 'done'].includes(action)) throw bad('إجراء غير معروف');
    const payload = parseJSON(d.payload, {});
    let purchaseId = null;
    tx(() => {
      if (action === 'approve' && payload.type === 'purchase' && Array.isArray(payload.lines) && payload.lines.length) {
        // group suggestion by supplier → one draft PO each
        const bySupplier = new Map();
        for (const l of payload.lines) {
          const k = l.supplier_id || 0;
          if (!bySupplier.has(k)) bySupplier.set(k, []);
          bySupplier.get(k).push(l);
        }
        for (const [sid, lines] of bySupplier) {
          const id = insert('purchases', { branch_id: d.branch_id, supplier_id: sid || null, source: 'ai', note: `مقترح من أحمد (المشتريات) — قرار #${d.id}`, created_by: ctx.user.id });
          let total = 0;
          for (const l of lines) {
            const it = one('SELECT cost FROM items WHERE id = ? AND branch_id = ?', [l.item_id, d.branch_id]);
            if (!it) continue;
            insert('purchase_lines', { purchase_id: id, item_id: l.item_id, qty: l.qty, unit_cost: it.cost });
            total += l.qty * it.cost;
          }
          run('UPDATE purchases SET total = ? WHERE id = ?', [round3(total), id]);
          purchaseId = purchaseId || id;
        }
      }
      const outcome = { ...payload, result: { action, note: str(ctx.body.note, 300) || null, purchase_id: purchaseId, at: nowLocal() } };
      run('UPDATE ai_decisions SET status = ?, decided_by = ?, decided_at = ?, payload = ? WHERE id = ?', [
        action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'done', ctx.user.id, nowLocal(), JSON.stringify(outcome), d.id,
      ]);
    });
    audit(ctx, 'ai_decision', 'ai_decision', d.id, { summary: `${action === 'approve' ? 'اعتماد' : action === 'reject' ? 'رفض' : 'إنجاز'} قرار: ${d.title}`, reason: str(ctx.body.note) });
    return { ok: true, purchaseId };
  });

  r.post('/api/ai/ask', perm('ai.use'), async (ctx) => {
    const q = str(ctx.body.question, 2000);
    if (!q) throw bad('اكتب سؤالك');
    const history = all('SELECT role, content FROM ai_chats WHERE user_id = ? ORDER BY id DESC LIMIT 8', [ctx.user.id]).reverse();
    const answer = await askManager(q, snapshotForLLM(undefined, ctx.branch), history);
    insert('ai_chats', { user_id: ctx.user.id, agent: 'issa', role: 'user', content: q });
    insert('ai_chats', { user_id: ctx.user.id, agent: 'issa', role: 'assistant', content: answer });
    return { answer };
  });

  r.get('/api/ai/chat', perm('ai.use'), (ctx) => all('SELECT role, content, created_at FROM ai_chats WHERE user_id = ? ORDER BY id DESC LIMIT 30', [ctx.user.id]).reverse());

  r.get('/api/ai/design/:dept', perm('ai.use'), (ctx) => {
    const cycle = runDailyCycle(today(), ctx.branch);
    const d = cycle.reports.sara.designs.find((x) => x.dept === ctx.params.dept);
    if (!d) throw notFound('لا يوجد تصميم لهذا القسم');
    send(ctx.res, 200, d.svg, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Content-Disposition': `attachment; filename="alrashed-offer-${d.dept}.svg"` });
  });

  r.post('/api/ai/design/preview', perm('ai.use'), (ctx) => ({ svg: posterSVG(ctx.body, brandOf(ctx.branch)) }));
};
