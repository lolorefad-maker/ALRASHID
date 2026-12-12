// Claude integration for the "ask the AI manager" chat. Optional: everything else works without a key.
import Anthropic from '@anthropic-ai/sdk';
import { getSetting } from '../core/db.js';

let cached = { key: null, client: null };
function client() {
  const cfg = getSetting('ai') || {};
  const key = cfg.api_key || process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  if (cached.key !== key) cached = { key, client: new Anthropic({ apiKey: key }) };
  return cached.client;
}
export const llmAvailable = () => !!(getSetting('ai')?.enabled !== false && client());

const SYSTEM = `أنت "عيسى"، المدير العام الذكي لمركز الراشد لخدمات السيارات في الأردن (مغسلة، بناشر، زيوت، كهرباء، إكسسوارات).
تعمل مع فريق موظفين افتراضيين: عمر (المحاسبة)، يوسف (العمليات)، أحمد (المشتريات والمخزون)، ليان (التسويق)، سارة (التصميم)، خالد (الاستثمار)، نور (الأبحاث)، زيد (الرقابة).
ستصلك لقطة JSON من بيانات النظام الحقيقية. أجب صاحب المشروع باللهجة الأردنية المهذبة أو العربية الفصحى المبسطة، باختصار ووضوح.
قواعد:
- اعتمد فقط على الأرقام الموجودة في اللقطة. إذا لم تتوفر معلومة قل ذلك بوضوح ولا تخترع أرقاماً.
- العملة دينار أردني (د.أ).
- عند وجود فروقات (كاميرات/صندوق) لا تتهم أحداً؛ اقترح المراجعة أولاً.
- اختم عند الحاجة بخطوات عملية مرقمة.`;

export async function askManager(question, snapshot, history = []) {
  const c = client();
  if (!c) throw Object.assign(new Error('لم يتم ضبط مفتاح Claude API. أضفه من الإعدادات ← الذكاء الاصطناعي.'), { status: 400 });
  const cfg = getSetting('ai') || {};
  const messages = [
    ...history.slice(-8).map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content) })),
    { role: 'user', content: `بيانات النظام الحالية (JSON):\n${JSON.stringify(snapshot)}\n\nسؤال صاحب المشروع: ${question}` },
  ];
  // keep roles alternating (API requires first message to be user)
  while (messages.length && messages[0].role !== 'user') messages.shift();
  try {
    const response = await c.beta.messages.create({
      model: cfg.model || 'claude-opus-5-5',
      max_tokens: 16000,
      system: SYSTEM,
      output_config: { effort: cfg.effort || 'medium' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      messages,
    });
    if (response.stop_reason === 'refusal') return 'عذراً، لا أستطيع الإجابة على هذا الطلب.';
    return response.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim() || '—';
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw Object.assign(new Error('مفتاح Claude API غير صالح'), { status: 400 });
    if (e instanceof Anthropic.RateLimitError) throw Object.assign(new Error('تم تجاوز حد الاستخدام، حاول بعد قليل'), { status: 429 });
    if (e instanceof Anthropic.APIConnectionError) throw Object.assign(new Error('تعذر الاتصال بخدمة الذكاء الاصطناعي'), { status: 502 });
    if (e instanceof Anthropic.APIError) throw Object.assign(new Error('خطأ من خدمة الذكاء الاصطناعي: ' + (e.message || e.status)), { status: 502 });
    throw e;
  }
}

const ANPR_PROMPT = `You are an ANPR (automatic number plate recognition) engine for a car service center in Jordan.
Read the licence plate of the vehicle entering in this camera frame.
Jordanian plates look like "12-34567" (1–2 digit code, dash, 4–5 digits). Ignore the "JO"/"الأردن" text on the plate.
Answer with ONLY one JSON object, no prose:
{"plate": "12-34567" or null if no plate is readable, "confidence": number 0..1, "vehicle": {"color": "...", "type": "sedan|suv|small|van|truck"}}`;

/** Read a plate from a camera frame with Claude vision. image: base64 JPEG/PNG (no data: prefix). */
export async function readPlateVision(imageB64, mediaType = 'image/jpeg') {
  const c = client();
  if (!c) return null;
  const cfg = getSetting('ai') || {};
  try {
    const response = await c.beta.messages.create({
      model: cfg.model || 'claude-opus-5-5',
      max_tokens: 1024,
      output_config: { effort: 'low' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: mediaType, data: imageB64 } },
        { type: 'text', text: ANPR_PROMPT },
      ] }],
    });
    if (response.stop_reason === 'refusal') return null;
    const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return null;
    const j = JSON.parse(m[0]);
    return { plate: j.plate || null, confidence: Math.max(0, Math.min(1, Number(j.confidence) || 0)), vehicle: j.vehicle || null, engine: 'claude-vision' };
  } catch (e) {
    console.warn('[anpr] vision failed:', e.message);
    return null;
  }
}
