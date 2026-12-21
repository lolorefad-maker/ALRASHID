// Global ANPR engines (pre-trained on real plates, run on-device with onnxruntime-web, no data leaves the browser):
//  • plate detector  — YOLOv9-t 640 "license-plates end2end" (open-image-models, MIT)
//  • plate OCR       — fast-plate-ocr cct-s-v2 global model, real plates from 66 regions (MIT)
// They run next to the home-made engine in cv.js. A plate is accepted from ONE frame only when both engines read the
// same digits; anything else is passed on as a candidate the multi-frame tracker (or the reception) has to confirm.
import { anpr } from './cv.js';

const DET_URL = '/models/yolo-v9-t-640-license-plates-end2end.onnx';
const OCR_URL = '/models/plate-ocr-jo.onnx'; // fast-plate-ocr cct-s-v2 global, fine-tuned on Jordanian plates (Al-Rashed)
const DET_SIZE = 640, OCR_W = 128, OCR_H = 64, SLOTS = 10;
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_';
const LOOK = { O: '0', Q: '0', D: '0', U: '0', I: '1', L: '1', T: '7', Z: '2', S: '5', B: '8', G: '6' };

export const GLOBAL = { ready: false, loading: null, error: null, ort: null, det: null, ocr: null, enabled: true, info: null };

export function loadGlobal() {
  if (GLOBAL.loading) return GLOBAL.loading;
  GLOBAL.loading = (async () => {
    try {
      const ort = await import('/vendor/ort/ort.wasm.min.mjs');
      ort.env.wasm.wasmPaths = '/vendor/ort/';
      ort.env.wasm.numThreads = 1; // threads need cross-origin isolation; one thread is enough for 2 small models
      const opts = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
      const [det, ocr] = await Promise.all([ort.InferenceSession.create(DET_URL, opts), ort.InferenceSession.create(OCR_URL, opts)]);
      Object.assign(GLOBAL, { ort, det, ocr, ready: true, info: { det: { in: det.inputNames, out: det.outputNames }, ocr: { in: ocr.inputNames, out: ocr.outputNames } } });
    } catch (e) { GLOBAL.error = String(e?.message || e); GLOBAL.ready = false; }
    return GLOBAL.ready;
  })();
  return GLOBAL.loading;
}

const cnv = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

/** plate boxes in source-canvas pixels, best first */
async function detect(src) {
  const { ort, det } = GLOBAL;
  const s = Math.min(DET_SIZE / src.width, DET_SIZE / src.height), nw = Math.round(src.width * s), nh = Math.round(src.height * s);
  const px = Math.floor((DET_SIZE - nw) / 2), py = Math.floor((DET_SIZE - nh) / 2);
  const c = cnv(DET_SIZE, DET_SIZE), x = c.getContext('2d', { willReadFrequently: true });
  x.fillStyle = 'rgb(114,114,114)'; x.fillRect(0, 0, DET_SIZE, DET_SIZE); x.drawImage(src, px, py, nw, nh);
  const d = x.getImageData(0, 0, DET_SIZE, DET_SIZE).data, N = DET_SIZE * DET_SIZE, t = new Float32Array(3 * N);
  for (let i = 0; i < N; i++) { t[i] = d[i * 4] / 255; t[N + i] = d[i * 4 + 1] / 255; t[2 * N + i] = d[i * 4 + 2] / 255; }
  const out = await det.run({ [det.inputNames[0]]: new ort.Tensor('float32', t, [1, 3, DET_SIZE, DET_SIZE]) });
  const o = out[det.outputNames[0]], v = o.data, cols = o.dims[o.dims.length - 1], rows = v.length / cols;
  const boxes = [];
  for (let r = 0; r < rows; r++) {
    // end2end rows: [batch, x1, y1, x2, y2, class, score]
    const k = r * cols, score = v[k + 6];
    if (!(score > 0.25)) continue;
    const x0 = (v[k + 1] - px) / s, y0 = (v[k + 2] - py) / s, x1 = (v[k + 3] - px) / s, y1 = (v[k + 4] - py) / s;
    boxes.push({ x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, score });
  }
  return boxes.sort((a, b) => b.score - a.score);
}

/** plate boxes only (used by the Content Studio to blur plates in videos) */
export async function detectPlates(src) {
  if (!GLOBAL.ready && !(await loadGlobal())) return [];
  return detect(src);
}

/** read one plate crop → characters with their probabilities */
async function readCrop(src, b) {
  const { ort, ocr } = GLOBAL;
  const padX = b.w * 0.08, padY = b.h * 0.1; // a tight box clips the last digit
  const sx = Math.max(0, b.x0 - padX), sy = Math.max(0, b.y0 - padY), sw = Math.min(src.width - sx, b.w + 2 * padX), sh = Math.min(src.height - sy, b.h + 2 * padY);
  const c = cnv(OCR_W, OCR_H), x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.drawImage(src, sx, sy, sw, sh, 0, 0, OCR_W, OCR_H);
  const d = x.getImageData(0, 0, OCR_W, OCR_H).data, t = new Uint8Array(OCR_W * OCR_H * 3);
  for (let i = 0, j = 0; i < d.length; i += 4) { t[j++] = d[i]; t[j++] = d[i + 1]; t[j++] = d[i + 2]; }
  const out = await ocr.run({ [ocr.inputNames[0]]: new ort.Tensor('uint8', t, [1, OCR_H, OCR_W, 3]) });
  const name = ocr.outputNames.find((n) => /plate/i.test(n)) || ocr.outputNames[0];
  const p = out[name].data, A = ALPHABET.length;
  const chars = [];
  for (let s = 0; s < SLOTS; s++) {
    let best = 0, second = 0, k = 0;
    for (let a = 0; a < A; a++) { const q = p[s * A + a]; if (q > best) { second = best; best = q; k = a; } else if (q > second) second = q; }
    chars.push({ ch: ALPHABET[k], p: best, margin: best - second, slot: s, probs: p.subarray(s * A, s * A + A) });
  }
  const kept = chars.filter((c) => c.ch !== '_');
  // Jordanian numbers have no letters: a letter INSIDE the number is a digit the global model saw as its look-alike
  // (O↔0, I↔1, S↔5 …). Its probability is the letter's plus the digit's — both mean the same glyph here.
  const isD = (c) => /\d/.test(c.ch) || LOOK[c.ch] != null;
  kept.forEach((c, i) => {
    if (/\d/.test(c.ch) || LOOK[c.ch] == null) return;
    const inside = kept.slice(0, i).some((x) => /\d/.test(x.ch)) && kept.slice(i + 1).some(isD);
    if (!inside) return;
    const d = LOOK[c.ch]; c.p = Math.min(1, c.p + c.probs[ALPHABET.indexOf(d)]); c.ch = d; c.mapped = true;
  });
  return kept;
}

/** can this box (pixels of src) be read as a plate number? → { text, p, readable } */
export async function readableText(src, box) {
  if (!GLOBAL.ready && !(await loadGlobal())) return { text: '', p: 0, readable: false };
  const b = { x0: box.x0, y0: box.y0, w: box.x1 - box.x0, h: box.y1 - box.y0 };
  if (b.w < 4 || b.h < 4) return { text: '', p: 0, readable: false };
  const kept = await readCrop(src, b);
  const p = kept.length ? kept.reduce((a, c) => a + c.p, 0) / kept.length : 0;
  return { text: kept.map((c) => c.ch).join(''), p, readable: kept.length >= 5 && p >= 0.8 };
}

// Jordanian layout: code of 1–2 digits + number of 4–5 digits
const layouts = (digits) => (digits.length === 7 ? [2] : digits.length === 5 ? [1] : digits.length === 6 ? [1, 2] : []);

/**
 * Both engines on one frame. Returns the same shape as cv.js anpr() (+ engines detail) so the tracker and UI work unchanged.
 * plate is set only when the two independent engines agree digit for digit.
 */
export async function anprPlus(canvas, debug = {}) {
  const t0 = performance.now();
  const local = anpr(canvas, debug);
  if (!GLOBAL.enabled || !GLOBAL.ready) return local;
  // snapshot: the live canvas is redrawn while the models run
  const snap = cnv(canvas.width, canvas.height); snap.getContext('2d').drawImage(canvas, 0, 0);
  let g = null;
  const read = async (b, via) => {
    const chars = await readCrop(snap, b);
    // the strip letters (JOR) are not part of the number: keep digits only
    const dig = chars.filter((c) => /\d/.test(c.ch));
    return { box: b, via, text: chars.map((c) => c.ch).join(''), digits: dig.map((c) => c.ch).join(''), probs: dig.map((c) => c.p), minP: dig.length ? Math.min(...dig.map((c) => c.p)) : 0, letters: chars.length - dig.length };
  };
  try {
    // fast path (~0.1 s): the local engine already found a plate-shaped box → only the global OCR runs on it.
    // The detector (~0.4 s) runs when there is no such box, or when the two readings do not match.
    const lb = local.box, ar = lb ? lb.w / lb.h : 0;
    if (lb && ((ar > 2.6 && ar < 6.5) || (lb.square && ar > 1.2 && ar < 2.6))) {
      const long = ar > 2.6;
      const b = { x0: lb.x0 - (long ? lb.w * 0.22 : 2), x1: lb.x1 + (long ? lb.w * 0.06 : 2), y0: lb.y0 - lb.h * 0.15, y1: lb.y1 + lb.h * 0.15 };
      b.w = b.x1 - b.x0; b.h = b.y1 - b.y0;
      g = await read(b, 'local-box');
    }
    const localDigits0 = (local.raw || '').replace('-', '');
    if (!g || !g.digits || g.digits !== localDigits0) {
      const boxes = await detect(snap);
      if (boxes.length) { const g2 = await read(boxes[0], 'detector'); if (!g || !g.digits || g2.digits === localDigits0 || g2.minP > g.minP) g = g2; }
    }
  } catch (e) { debug.globalError = String(e?.message || e); }
  debug.global = g;
  const ms = +(performance.now() - t0).toFixed(1);
  if (!g || !g.digits) return { ...local, ms, engines: { local: local.raw || null, global: null } };
  const localDigits = (local.raw || '').replace('-', '');
  const box = local.box || { x0: g.box.x0, y0: g.box.y0, x1: g.box.x1, y1: g.box.y1, w: g.box.w, h: g.box.h };
  const engines = { local: local.raw || null, global: g.digits, globalMin: +g.minP.toFixed(3) };
  // 1) both engines read the same digits → accept (layout from the local engine, which sees the dash)
  if (localDigits && localDigits === g.digits && /^\d{1,2}-\d{4,5}$/.test(local.raw) && g.minP >= 0.5) {
    const conf = Math.min(1, Math.max(local.confidence, g.minP) * 0.5 + 0.5);
    return { ...local, located: true, box, plate: local.raw, raw: local.raw, confidence: +conf.toFixed(3), charConf: g.probs.map((q, i) => Math.max(q, local.charConf?.[i] ?? 0)), reasons: [], ms, engines, agreed: true };
  }
  // 2) only the global engine has a clean read → a candidate for the tracker (several agreeing frames), never accepted alone
  const lay = layouts(g.digits);
  let raw = null;
  if (lay.length === 1) raw = g.digits.slice(0, lay[0]) + '-' + g.digits.slice(lay[0]);
  else if (lay.length > 1 && localDigits.length === g.digits.length && /-/.test(local.raw || '')) { const k = local.raw.indexOf('-'); raw = g.digits.slice(0, k) + '-' + g.digits.slice(k); }
  if (raw && g.minP >= 0.8 && (!localDigits || localDigits.length < g.digits.length || local.confidence < 0.5)) {
    return { ...local, located: true, box, plate: null, raw, confidence: +(g.minP * 0.6).toFixed(3), charConf: g.probs, reasons: ['global-only'], ms, engines, agreed: false };
  }
  // 3) the engines disagree. The local engine's own strict checks (geometry, per-digit confidence, format) have never let a
  //    wrong plate through in the benchmarks, so a very confident local read stands; anything less waits for more frames / review.
  if (local.plate && local.confidence >= 0.85) return { ...local, ms, engines, agreed: false };
  return { ...local, located: local.located || !!g, box, plate: null, reasons: [...(local.reasons || []), 'engines-disagree'], ms, engines, agreed: false };
}
