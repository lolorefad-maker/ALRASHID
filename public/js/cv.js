// Al-Rashed ANPR edge engine — classical computer vision, runs in the browser on each camera frame.
// Pipeline: grayscale → bright-region mask → connected components → plate localisation (shape + character-transition score)
//           → crop & rescale → Otsu binarisation → character segmentation → template matching OCR → plate syntax check.
export const PLATE_FONT = 'bold 52px Arial, Helvetica, sans-serif';
const GW = 18, GH = 28; // normalised glyph size
const GLYPHS = '0123456789';

// ---------- glyph templates (rendered once with the plate font) ----------
let TEMPLATES = null;
function templates() {
  if (TEMPLATES) return TEMPLATES;
  TEMPLATES = [];
  const c = document.createElement('canvas');
  c.width = 80; c.height = 80;
  const x = c.getContext('2d', { willReadFrequently: true });
  for (const ch of GLYPHS) {
    x.fillStyle = '#fff'; x.fillRect(0, 0, 80, 80);
    x.fillStyle = '#000'; x.font = PLATE_FONT; x.textBaseline = 'middle'; x.textAlign = 'center';
    x.fillText(ch, 40, 42);
    const img = x.getImageData(0, 0, 80, 80);
    const bin = new Uint8Array(80 * 80);
    for (let i = 0; i < bin.length; i++) bin[i] = img.data[i * 4] < 128 ? 1 : 0;
    const bb = bbox(bin, 80, 80);
    TEMPLATES.push({ ch, vec: normalise(bin, 80, bb), aspect: (bb.x1 - bb.x0 + 1) / (bb.y1 - bb.y0 + 1) });
  }
  return TEMPLATES;
}
function bbox(bin, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (bin[y * w + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return { x0, y0, x1, y1 };
}
function normalise(bin, w, bb) {
  const out = new Uint8Array(GW * GH);
  const bw = bb.x1 - bb.x0 + 1, bh = bb.y1 - bb.y0 + 1;
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    // area sampling (majority of the source cell)
    const sx0 = bb.x0 + (x * bw) / GW, sx1 = bb.x0 + ((x + 1) * bw) / GW, sy0 = bb.y0 + (y * bh) / GH, sy1 = bb.y0 + ((y + 1) * bh) / GH;
    let on = 0, n = 0;
    for (let yy = Math.floor(sy0); yy < Math.max(Math.floor(sy0) + 1, Math.ceil(sy1)); yy++) for (let xx = Math.floor(sx0); xx < Math.max(Math.floor(sx0) + 1, Math.ceil(sx1)); xx++) { on += bin[yy * w + xx] || 0; n++; }
    out[y * GW + x] = on * 2 >= n ? 1 : 0;
  }
  return out;
}

// ---------- helpers ----------
export function toGray(img) {
  const { data, width, height } = img;
  const g = new Uint8ClampedArray(width * height);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (data[j] * 299 + data[j + 1] * 587 + data[j + 2] * 114) / 1000;
  return g;
}
function otsu(g) {
  const hist = new Array(256).fill(0);
  for (const v of g) hist[v]++;
  const total = g.length;
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; thr = t; }
  }
  return thr;
}
/** 4-connected components on a binary mask → [{x0,y0,x1,y1,area}] */
function components(mask, w, h, minArea = 8) {
  const lab = new Int32Array(w * h);
  const out = [];
  const stack = new Int32Array(w * h);
  let id = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || lab[i]) continue;
    id++;
    let sp = 0; stack[sp++] = i; lab[i] = id;
    let x0 = w, y0 = h, x1 = 0, y1 = 0, area = 0;
    while (sp) {
      const p = stack[--sp]; const x = p % w, y = (p / w) | 0; area++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && mask[p - 1] && !lab[p - 1]) { lab[p - 1] = id; stack[sp++] = p - 1; }
      if (x < w - 1 && mask[p + 1] && !lab[p + 1]) { lab[p + 1] = id; stack[sp++] = p + 1; }
      if (y > 0 && mask[p - w] && !lab[p - w]) { lab[p - w] = id; stack[sp++] = p - w; }
      if (y < h - 1 && mask[p + w] && !lab[p + w]) { lab[p + w] = id; stack[sp++] = p + w; }
    }
    if (area >= minArea) out.push({ id, x0, y0, x1, y1, area, w: x1 - x0 + 1, h: y1 - y0 + 1 });
  }
  return { comps: out, lab };
}

// ---------- 1. plate localisation ----------
export function locatePlate(gray, w, h) {
  // adaptive brightness threshold: plates are retro-reflective → among the brightest regions
  const sample = [];
  for (let i = 0; i < gray.length; i += 37) sample.push(gray[i]);
  sample.sort((a, b) => a - b);
  const p97 = sample[Math.floor(sample.length * 0.97)];
  const thr = Math.max(110, Math.min(225, p97 * 0.8));
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = gray[i] >= thr ? 1 : 0;
  const { comps } = components(mask, w, h, 200);
  let best = null;
  for (const c of comps) {
    const aspect = c.w / c.h;
    if (c.w < 50 || aspect < 2.2 || aspect > 6.5) continue;
    const fill = c.area / (c.w * c.h);
    if (fill < 0.4 || fill > 0.97) continue;
    // character evidence: dark/bright transitions along 3 scan lines inside the box
    let trans = 0;
    for (const fy of [0.4, 0.5, 0.6]) {
      const y = Math.round(c.y0 + c.h * fy);
      let prev = gray[y * w + c.x0] >= thr;
      for (let x = c.x0 + 1; x <= c.x1; x++) { const cur = gray[y * w + x] >= thr; if (cur !== prev) trans++; prev = cur; }
    }
    trans /= 3;
    if (trans < 8) continue;
    const score = Math.min(trans, 30) * fill * Math.min(1, c.w / 120) * (1 - Math.abs(aspect - 4) / 6);
    if (!best || score > best.score) best = { ...c, score, trans, fill, thr };
  }
  return { plate: best, mask, thr };
}

// ---------- 2–4. segmentation + OCR ----------
export function readPlateFromCanvas(srcCanvas, box, debug = {}) {
  const H = 72;
  const pad = 2;
  const sx = Math.max(0, box.x0 - pad), sy = Math.max(0, box.y0 - pad);
  const sw = Math.min(srcCanvas.width - sx, box.w + pad * 2), sh = Math.min(srcCanvas.height - sy, box.h + pad * 2);
  const W = Math.round((sw / sh) * H);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
  x.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, W, H);
  const g = toGray(x.getImageData(0, 0, W, H));
  const t = otsu(g);
  const bin = new Uint8Array(W * H);
  for (let i = 0; i < bin.length; i++) bin[i] = g[i] < t ? 1 : 0;
  debug.plate = { canvas: c, bin, W, H };
  const { comps: raw } = components(bin, W, H, 12);
  // split a dash that touches a neighbouring digit (e.g. "-4", "7-"): thin column runs at the left/right edge of a tall blob
  const comps = [];
  for (const cc of raw) {
    const hr = cc.h / H;
    if (!(hr > 0.42 && hr < 0.95 && cc.w > cc.h * 0.85)) { comps.push(cc); continue; }
    const ox = cc.x0;
    const colH = [];
    for (let x0 = cc.x0; x0 <= cc.x1; x0++) { let n = 0; for (let y = cc.y0; y <= cc.y1; y++) n += bin[y * W + x0]; colH.push(n); }
    const thin = (n) => n > 0 && n <= cc.h * 0.3;
    let l = 0; while (l < colH.length && thin(colH[l])) l++;
    let r = 0; while (r < colH.length && thin(colH[colH.length - 1 - r])) r++;
    const minRun = cc.h * 0.25;
    if (l >= minRun) {
      comps.push({ ...cc, x1: cc.x0 + l - 1, w: l, y0: cc.y0 + Math.round(cc.h * 0.4), y1: cc.y0 + Math.round(cc.h * 0.6), h: Math.round(cc.h * 0.2) + 1, split: 'dash' });
      cc.x0 += l; cc.w -= l;
    }
    if (r >= minRun) {
      comps.push({ ...cc, x0: cc.x1 - r + 1, w: r, y0: cc.y0 + Math.round(cc.h * 0.4), y1: cc.y0 + Math.round(cc.h * 0.6), h: Math.round(cc.h * 0.2) + 1, split: 'dash' });
      cc.x1 -= r; cc.w -= r;
    }
    // two digits glued together: split at the weakest column near the middle
    if (cc.w > cc.h * 1.05) {
      const from = Math.round(cc.w * 0.3), to = Math.round(cc.w * 0.7);
      let best = from;
      const off = cc.x0 - ox;
      for (let i = from; i <= to; i++) if (colH[i + off] < colH[best + off]) best = i;
      comps.push({ ...cc, x1: cc.x0 + best - 1, w: best }, { ...cc, x0: cc.x0 + best, w: cc.w - best });
    } else comps.push(cc);
  }
  // re-tighten vertical extents of split pieces
  for (const cc of comps) {
    if (!cc.split) {
      let y0 = cc.y1, y1 = cc.y0;
      for (let y = cc.y0; y <= cc.y1; y++) for (let x0 = cc.x0; x0 <= cc.x1; x0++) if (bin[y * W + x0]) { if (y < y0) y0 = y; if (y > y1) y1 = y; break; }
      if (y1 >= y0) { cc.y0 = y0; cc.y1 = y1; cc.h = y1 - y0 + 1; }
    }
  }
  const chars = [];
  let dash = null;
  for (const cc of comps) {
    if (cc.x0 <= 1 || cc.y0 <= 1 || cc.x1 >= W - 2 || cc.y1 >= H - 2) continue; // frame / border
    const cx = (cc.x0 + cc.x1) / 2, cy = (cc.y0 + cc.y1) / 2;
    if (cx < W * 0.16) continue; // country strip
    const hr = cc.h / H;
    if (hr > 0.42 && hr < 0.95 && cc.w < cc.h * 1.1) chars.push(cc);
    else if (hr < 0.22 && cc.w > cc.h * 1.4 && Math.abs(cy - H * 0.5) < H * 0.2) dash = cc;
  }
  chars.sort((a, b) => a.x0 - b.x0);
  // keep the dominant line (similar heights)
  const medH = chars.length ? chars.map((c) => c.h).sort((a, b) => a - b)[Math.floor(chars.length / 2)] : 0;
  const glyphs = chars.filter((c) => Math.abs(c.h - medH) < medH * 0.25);
  const T = templates();
  let text = '', confs = [];
  const boxes = [];
  for (const gl of glyphs) {
    if (dash && gl.x0 > dash.x1 && !text.includes('-') && text.length) text += '-';
    const vec = normalise(bin, W, { x0: gl.x0, y0: gl.y0, x1: gl.x1, y1: gl.y1 });
    const aspect = gl.w / gl.h;
    const scores = T.map((tp) => {
      let tp1 = 0, fp = 0, fn = 0;
      for (let i = 0; i < vec.length; i++) { const a = vec[i], b = tp.vec[i]; if (a && b) tp1++; else if (a) fp++; else if (b) fn++; }
      const iou = tp1 / Math.max(1, tp1 + fp + fn);
      return { ch: tp.ch, s: iou - Math.abs(aspect - tp.aspect) * 0.35 };
    }).sort((a, b) => b.s - a.s);
    const conf = Math.max(0, Math.min(1, scores[0].s * 0.75 + (scores[0].s - scores[1].s) * 1.6));
    text += scores[0].ch;
    confs.push(conf);
    boxes.push({ ...gl, ch: scores[0].ch, conf });
  }
  if (!text.includes('-') && /^\d{6,7}$/.test(text)) text = text.length === 7 ? text.slice(0, 2) + '-' + text.slice(2) : text.slice(0, 1) + '-' + text.slice(1);
  let valid = /^\d{1,2}-\d{4,5}$/.test(text);
  const conf = confs.length ? confs.reduce((a, b) => a + b, 0) / confs.length : 0;
  const minChar = confs.length ? Math.min(...confs) : 0;
  // geometry consistency: a hidden/dirty digit leaves a gap in the regular character pitch, or breaks the centring of the text block
  const reasons = [];
  if (boxes.length >= 3) {
    const centers = boxes.map((b) => (b.x0 + b.x1) / 2);
    const diffs = centers.slice(1).map((c, i) => c - centers[i]);
    const pitch = [...diffs].sort((a, b) => a - b)[Math.floor(diffs.length / 2)];
    diffs.forEach((d, i) => {
      const acrossDash = dash && centers[i] < dash.x0 && centers[i + 1] > dash.x1;
      if (d > pitch * (acrossDash ? 2.35 : 1.55)) reasons.push('gap');
    });
    const left = boxes[0].x0 - W * 0.16, right = W - boxes[boxes.length - 1].x1;
    // plate text is centred: a lost edge digit shifts the block by a whole pitch (normal plates stay within a few pixels)
    if (Math.abs(left - right) > pitch * 0.55) reasons.push('off-centre');
    // very short plates (1-digit code + 4 digits) are rare and look exactly like a plate that lost digits → always verify them
    if (boxes.length <= 5) reasons.push('short-plate-verify');
    debug.geo = { left: +left.toFixed(1), right: +right.toFixed(1), pitch: +pitch.toFixed(1), W, H, n: boxes.length, ws: boxes.map((b) => b.w), dash: dash ? [dash.x0, dash.x1] : null, xs: boxes.map((b) => b.x0) };
  }
  if (minChar < 0.55) reasons.push('low-char-confidence');
  if (valid && reasons.length) valid = false;
  debug.boxes = boxes; debug.dash = dash; debug.reasons = reasons;
  return { plate: valid ? text : null, raw: text, confidence: +(valid ? conf : conf * 0.4).toFixed(3), chars: boxes.length, minChar: +minChar.toFixed(3), reasons };
}

/** full pipeline on a canvas frame */
export function anpr(canvas, debug = {}) {
  const t0 = performance.now();
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const gray = toGray(img);
  debug.gray = gray; debug.w = canvas.width; debug.h = canvas.height;
  const loc = locatePlate(gray, canvas.width, canvas.height);
  debug.mask = loc.mask; debug.box = loc.plate;
  if (!loc.plate) return { plate: null, confidence: 0, located: false, ms: +(performance.now() - t0).toFixed(1) };
  const r = readPlateFromCanvas(canvas, loc.plate, debug);
  return { ...r, located: true, box: loc.plate, ms: +(performance.now() - t0).toFixed(1) };
}

// ---------- debug renderers ----------
export function drawGray(target, gray, w, h) {
  target.width = w / 4; target.height = h / 4;
  const x = target.getContext('2d'); const im = x.createImageData(target.width, target.height);
  for (let y = 0; y < target.height; y++) for (let xx = 0; xx < target.width; xx++) { const v = gray[(y * 4) * w + xx * 4]; const j = (y * target.width + xx) * 4; im.data[j] = im.data[j + 1] = im.data[j + 2] = v; im.data[j + 3] = 255; }
  x.putImageData(im, 0, 0);
}
export function drawMask(target, mask, w, h, box) {
  target.width = w / 4; target.height = h / 4;
  const x = target.getContext('2d'); const im = x.createImageData(target.width, target.height);
  for (let y = 0; y < target.height; y++) for (let xx = 0; xx < target.width; xx++) { const v = mask[(y * 4) * w + xx * 4] ? 255 : 0; const j = (y * target.width + xx) * 4; im.data[j] = v; im.data[j + 1] = v; im.data[j + 2] = v; im.data[j + 3] = 255; }
  x.putImageData(im, 0, 0);
  if (box) { x.strokeStyle = '#22c55e'; x.lineWidth = 2; x.strokeRect(box.x0 / 4, box.y0 / 4, box.w / 4, box.h / 4); }
}
export function drawPlateBin(target, dbg) {
  if (!dbg.plate) { target.width = 10; target.height = 10; return; }
  const { bin, W, H } = dbg.plate;
  target.width = W; target.height = H;
  const x = target.getContext('2d'); const im = x.createImageData(W, H);
  for (let i = 0; i < bin.length; i++) { const v = bin[i] ? 0 : 255; im.data[i * 4] = v; im.data[i * 4 + 1] = v; im.data[i * 4 + 2] = v; im.data[i * 4 + 3] = 255; }
  x.putImageData(im, 0, 0);
  x.lineWidth = 2;
  for (const b of dbg.boxes || []) { x.strokeStyle = b.conf > 0.6 ? '#22c55e' : '#f59e0b'; x.strokeRect(b.x0, b.y0, b.w, b.h); }
  if (dbg.dash) { x.strokeStyle = '#3b82f6'; x.strokeRect(dbg.dash.x0, dbg.dash.y0, dbg.dash.w, dbg.dash.h); }
}
