// Al-Rashed ANPR edge engine v2 — runs in the browser on each camera frame.
// Pipeline per frame: grayscale → bright-region mask → connected components → plate localisation (long 1-line or square 2-line)
//   → crop & rescale → Otsu binarisation → character segmentation → OCR (trained neural network + template matcher ensemble)
//   → plate syntax + geometry checks.
// Across frames (PlateTracker): the same plate is followed while the car moves; reads are fused by per-character voting
//   weighted by confidence and image sharpness, and the plate's size over time gives the motion:
//   growing = approaching (front plate, usually entering), shrinking = moving away (rear plate, usually leaving).
export const PLATE_FONT = 'bold 52px Arial, Helvetica, sans-serif';
export const GW = 18, GH = 28; // normalised glyph size
const GLYPHS = '0123456789';
export const CLASSES = '0123456789x'; // x = not a digit (dirt, border, country strip, dash fragment)

// ---------- glyph templates (rendered once with the plate font) — the fallback / second opinion ----------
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
export function bbox(bin, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (bin[y * w + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return { x0, y0, x1, y1 };
}
export function normalise(bin, w, bb) {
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

// ---------- trained OCR network (public/models/plate-ocr.json, produced by ocr-train.js) ----------
export const MODEL = { net: null, meta: null, enabled: true, loading: null };
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
/** int8 rows with a float scale per row → Float32 matrix */
function deq(m) {
  const q = new Int8Array(b64(m.q).buffer), sc = new Float32Array(b64(m.scale).buffer), out = new Float32Array(q.length);
  const cols = q.length / sc.length;
  for (let r = 0; r < sc.length; r++) for (let c = 0; c < cols; c++) out[r * cols + c] = q[r * cols + c] * sc[r];
  return out;
}
export function setModel(json) {
  MODEL.net = { nIn: json.input, nH: json.hidden, nOut: json.classes.length, W1: deq(json.W1), b1: Float32Array.from(json.b1), W2: deq(json.W2), b2: Float32Array.from(json.b2) };
  MODEL.meta = json.meta || null;
  return MODEL;
}
export function loadModel(url = '/models/plate-ocr.json') {
  return (MODEL.loading ||= fetch(url).then((r) => (r.ok ? r.json() : null)).then((j) => (j ? setModel(j) : MODEL)).catch(() => MODEL));
}
/** glyph features: 504 binary cells + aspect ratio (the grid is stretched, so the aspect tells "1" from "7"/"4") */
export function features(vec, aspect) {
  const f = new Float32Array(GW * GH + 1);
  for (let i = 0; i < vec.length; i++) f[i] = vec[i];
  f[GW * GH] = Math.min(1.5, aspect) - 0.6;
  return f;
}
export function mlpForward(net, f, hidden = null) {
  const h = hidden || new Float32Array(net.nH);
  for (let j = 0; j < net.nH; j++) {
    let s = net.b1[j]; const o = j * net.nIn;
    for (let i = 0; i < net.nIn; i++) if (f[i] !== 0) s += net.W1[o + i] * f[i];
    h[j] = s > 0 ? s : 0;
  }
  const z = new Float32Array(net.nOut);
  let mx = -Infinity;
  for (let k = 0; k < net.nOut; k++) { let s = net.b2[k]; const o = k * net.nH; for (let j = 0; j < net.nH; j++) s += net.W2[o + j] * h[j]; z[k] = s; if (s > mx) mx = s; }
  let sum = 0;
  for (let k = 0; k < net.nOut; k++) { z[k] = Math.exp(z[k] - mx); sum += z[k]; }
  for (let k = 0; k < net.nOut; k++) z[k] /= sum;
  return z;
}
/** one glyph → { ch, conf, junk } — network and template matcher vote together */
export function classify(vec, aspect) {
  const T = templates();
  const tpl = T.map((tp) => {
    let tp1 = 0, fp = 0, fn = 0;
    for (let i = 0; i < vec.length; i++) { const a = vec[i], b = tp.vec[i]; if (a && b) tp1++; else if (a) fp++; else if (b) fn++; }
    return tp1 / Math.max(1, tp1 + fp + fn) - Math.abs(aspect - tp.aspect) * 0.35;
  });
  if (MODEL.net && MODEL.enabled) {
    const p = mlpForward(MODEL.net, features(vec, aspect));
    const junk = p[10];
    const s = GLYPHS.split('').map((ch, k) => ({ ch, s: 0.8 * (p[k] / Math.max(1e-6, 1 - junk)) + 0.2 * Math.max(0, tpl[k]) })).sort((a, b) => b.s - a.s);
    const conf = Math.max(0, Math.min(1, s[0].s * (1 - junk) * 0.85 + (s[0].s - s[1].s) * 0.5));
    // the same reading if the glyph is known to be a digit (used when its place in the line proves it)
    const asDigit = Math.max(0, Math.min(1, s[0].s * 0.85 + (s[0].s - s[1].s) * 0.5));
    return { ch: s[0].ch, conf, junk, second: s[1].ch, asDigit };
  }
  const s = GLYPHS.split('').map((ch, k) => ({ ch, s: tpl[k] })).sort((a, b) => b.s - a.s);
  return { ch: s[0].ch, conf: Math.max(0, Math.min(1, s[0].s * 0.75 + (s[0].s - s[1].s) * 1.6)), junk: 0, second: s[1].ch };
}

// ---------- helpers ----------
export function toGray(img) {
  const { data, width, height } = img;
  const g = new Uint8ClampedArray(width * height);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (data[j] * 299 + data[j + 1] * 587 + data[j + 2] * 114) / 1000;
  return g;
}
export function otsu(g) {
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
/** image sharpness: variance of the Laplacian (motion-blurred frames score low and count less in the vote) */
export function sharpness(g, w, h) {
  let s = 0, s2 = 0, n = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w];
    s += l; s2 += l * l; n++;
  }
  return n ? s2 / n - (s / n) ** 2 : 0;
}
/** 4-connected components on a binary mask → [{x0,y0,x1,y1,area}] */
export function components(mask, w, h, minArea = 8) {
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

// ---------- 1. plate localisation: long Jordanian plate (≈4.3:1) or square two-line plate (≈1.6–2:1, rear of some cars) ----------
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
    const square = aspect >= 1.25 && aspect < 2.4;
    if (aspect < 1.25 || aspect > 6.5 || (square ? c.w < 40 : c.w < 50)) continue;
    if (c.x0 <= 0 || c.y0 <= 0 || c.x1 >= w - 1 || c.w > w * 0.6 || c.h > h * 0.4) continue; // sky, walls, lit signs: a plate never fills the frame
    const fill = c.area / (c.w * c.h);
    if (fill < 0.4 || fill > 0.97) continue;
    // character evidence: dark/bright transitions along scan lines inside the box (two text rows on a square plate)
    const lines = square ? [0.3, 0.38, 0.62, 0.7] : [0.4, 0.5, 0.6];
    let trans = 0;
    for (const fy of lines) {
      const y = Math.round(c.y0 + c.h * fy);
      let prev = gray[y * w + c.x0] >= thr;
      for (let x = c.x0 + 1; x <= c.x1; x++) { const cur = gray[y * w + x] >= thr; if (cur !== prev) trans++; prev = cur; }
    }
    trans /= lines.length;
    if (trans < (square ? 4 : 8)) continue;
    const shape = square ? 1 - Math.abs(aspect - 1.8) / 2.2 : 1 - Math.abs(aspect - 4) / 6;
    const score = Math.min(trans * (square ? 2 : 1), 30) * fill * Math.min(1, c.w / (square ? 70 : 120)) * shape;
    if (!best || score > best.score) best = { ...c, score, trans, fill, thr, square };
  }
  return { plate: best, mask, thr };
}

// ---------- 2–3. segmentation of one text line ----------
function segmentLine(bin, W, H, { allowDash = true, refH = H, midY = H / 2, bar = false } = {}) {
  const { comps: raw } = components(bin, W, H, Math.max(6, Math.round(refH * 0.17)));
  const comps = [];
  for (const cc of raw) {
    const hr = cc.h / refH;
    if (!(hr > 0.42 && hr < 1.1 && cc.w > cc.h * 0.85)) { comps.push(cc); continue; }
    // a wide blob = several glyphs stuck together (dash between digits, blur, dirt). Cut out runs of thin columns
    // (a dash anywhere: "-4", "7-", "0-6"), then split what is still too wide for one digit at its weakest columns.
    const colH = [];
    const colY = [];
    for (let x0 = cc.x0; x0 <= cc.x1; x0++) { let n = 0, sy = 0; for (let y = cc.y0; y <= cc.y1; y++) if (bin[y * W + x0]) { n++; sy += y; } colH.push(n); colY.push(n ? (sy / n - cc.y0) / cc.h : 0); }
    // a dash column: few pixels, all around the middle height (the top bar of a 7 or the foot of a 2 is not a dash)
    const thin = (n, k) => n > 0 && n <= cc.h * 0.3 && colY[k] > 0.3 && colY[k] < 0.7;
    const minRun = cc.h * 0.25;
    const segs = [];
    let i = 0;
    while (i < colH.length) {
      const t = allowDash && thin(colH[i], i);
      let j = i; while (j < colH.length && (allowDash && thin(colH[j], j)) === t) j++;
      if (t && j - i >= minRun) segs.push({ dash: true, a: i, b: j - 1 });
      else if (segs.length && !segs[segs.length - 1].dash) segs[segs.length - 1].b = j - 1;
      else segs.push({ dash: false, a: i, b: j - 1 });
      i = j;
    }
    const cut = (a2, b2) => {
      const w = b2 - a2 + 1;
      if (w > cc.h * 1.05) { // glued digits: weakest column in the middle part
        let best = a2 + Math.round(w * 0.3);
        for (let k = a2 + Math.round(w * 0.3); k <= a2 + Math.round(w * 0.7); k++) if (colH[k] < colH[best]) best = k;
        cut(a2, best - 1); cut(best, b2); return;
      }
      if (w >= 2) comps.push({ ...cc, x0: cc.x0 + a2, x1: cc.x0 + b2, w });
    };
    for (const sg of segs) {
      if (sg.dash) comps.push({ ...cc, x0: cc.x0 + sg.a, x1: cc.x0 + sg.b, w: sg.b - sg.a + 1, y0: cc.y0 + Math.round(cc.h * 0.4), y1: cc.y0 + Math.round(cc.h * 0.6), h: Math.round(cc.h * 0.2) + 1, split: 'dash' });
      else cut(sg.a, sg.b);
    }
  }
  for (const cc of comps) {
    if (!cc.split) { // re-tighten vertical extents of split pieces
      let y0 = cc.y1, y1 = cc.y0;
      for (let y = cc.y0; y <= cc.y1; y++) for (let x0 = cc.x0; x0 <= cc.x1; x0++) if (bin[y * W + x0]) { if (y < y0) y0 = y; if (y > y1) y1 = y; break; }
      if (y1 >= y0) { cc.y0 = y0; cc.y1 = y1; cc.h = y1 - y0 + 1; }
    }
  }
  const chars = [];
  let dash = null, sep = null;
  const dashes = [];
  for (const cc of comps) {
    if (cc.x0 <= 1 || cc.y0 <= 1 || cc.x1 >= W - 2 || cc.y1 >= H - 2) continue; // frame / border
    const cx = (cc.x0 + cc.x1) / 2, cy = (cc.y0 + cc.y1) / 2;
    if (Math.abs(cy - midY) > refH * 0.32) continue; // outside the plate's text band (car body, bumper, lights)
    const hr = cc.h / refH;
    // the country-strip separator: a tall, very thin bar in the left part of the plate
    if (bar && hr > 0.5 && cc.w < cc.h * 0.16 && cx < W * 0.5) { if (!sep || cc.x1 > sep.x1) sep = cc; continue; }
    if (hr > 0.42 && hr < 1.1 && cc.w < cc.h * 1.1) chars.push(cc);
    else if (allowDash && hr < 0.26 && cc.w > cc.h * 1.15 && Math.abs(cy - midY) < refH * 0.2) dashes.push(cc);
  }
  if (sep) for (let i = chars.length - 1; i >= 0; i--) if ((chars[i].x0 + chars[i].x1) / 2 < sep.x1) chars.splice(i, 1);
  // the dash: the biggest flat mark right of the strip that sits between two digits
  dash = dashes.filter((d) => (!sep || d.x0 > sep.x1) && chars.some((c) => c.x1 <= d.x0 + 2) && chars.some((c) => c.x0 >= d.x1 - 2)).sort((a, b) => b.w * b.h - a.w * a.h)[0] || null;
  chars.sort((a, b) => a.x0 - b.x0);
  const medH = chars.length ? chars.map((c) => c.h).sort((a, b) => a - b)[Math.floor(chars.length / 2)] : 0;
  const glyphs = chars.filter((c) => Math.abs(c.h - medH) < medH * 0.25);
  const boxes = [], rejected = [];
  for (const gl of glyphs) {
    const vec = normalise(bin, W, { x0: gl.x0, y0: gl.y0, x1: gl.x1, y1: gl.y1 });
    const aspect = gl.w / gl.h;
    const c = classify(vec, aspect);
    if (c.junk > 0.6) { rejected.push({ ...gl, c, vec, aspect }); continue; } // the network says: not a digit (smudge, screw, strip letter)
    boxes.push({ ...gl, ch: c.ch, conf: c.conf, junk: c.junk, second: c.second, vec, aspect });
  }
  // A glyph the network called "not a digit" can still be one: a plain "0" looks like the O of JORDAN and a plain "1"
  // (no flag, no foot) like the strip's separator bar. When it sits INSIDE the number — between two digits, same height,
  // on the same (possibly tilted) text line — it can only be a digit. Smudges are not rescued: they break the height/line test.
  if (rejected.length && boxes.length >= 3) {
    const cx = (b) => (b.x0 + b.x1) / 2, cyOf = (b) => (b.y0 + b.y1) / 2;
    const xs = boxes.map(cx), ys = boxes.map(cyOf), n = xs.length, mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
    let sxy = 0, sxx = 0; for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
    const slope = sxx ? sxy / sxx : 0, lineY = (x) => my + slope * (x - mx);
    const hs = boxes.map((b) => b.h).sort((a, b) => a - b), hMed = hs[Math.floor(hs.length / 2)];
    for (const r of rejected) {
      const x = cx(r);
      const inside = boxes.some((b) => cx(b) < x) && boxes.some((b) => cx(b) > x);
      const sameH = Math.abs(r.h - hMed) <= hMed * 0.12, onLine = Math.abs(cyOf(r) - lineY(x)) <= hMed * 0.15;
      if (!inside || !sameH || !onLine) continue;
      const bar = r.aspect < 0.24; // a solid upright bar of full digit height inside the number = "1"
      let fill = 0; for (let y = r.y0; y <= r.y1; y++) for (let x2 = r.x0; x2 <= r.x1; x2++) fill += bin[y * W + x2];
      if (bar && fill / (r.w * r.h) < 0.6) continue;
      const ch = bar ? '1' : r.c.ch, conf = bar ? 0.8 : Math.min(0.85, r.c.asDigit ?? 0);
      if (!bar && conf < 0.6) continue;
      boxes.push({ ...r, ch, conf, junk: r.c.junk, second: r.c.second, rescued: true });
    }
    boxes.sort((a, b) => a.x0 - b.x0);
  }
  return { boxes, dash, sep };
}

// ---------- reading one located plate ----------
export function readPlateFromCanvas(srcCanvas, box, debug = {}) {
  const square = box.square ?? box.w / box.h < 2.4;
  // long plates: margins left (country strip / cut-off digits) and around; square plates: tight crop
  const padL = square ? 2 : Math.round(box.w * 0.3), padR = square ? 2 : Math.round(box.w * 0.12), padY = square ? 2 : Math.round(box.h * 0.3);
  const sx = Math.max(0, box.x0 - padL), sy = Math.max(0, box.y0 - padY);
  const sw = Math.min(srcCanvas.width - sx, box.x1 + padR + 1 - sx), sh = Math.min(srcCanvas.height - sy, box.y1 + padY + 1 - sy);
  const scale = (square ? 112 : 72) / (square ? sh : box.h);
  const H = Math.round(sh * scale), W = Math.round(sw * scale);
  const refH = square ? H : 72, midY = square ? H / 2 : (box.y0 - sy) * scale + 36;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
  x.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, W, H);
  const g = toGray(x.getImageData(0, 0, W, H));
  const sharp = sharpness(g, W, H);
  const t = otsu(g);
  const bin = new Uint8Array(W * H);
  for (let i = 0; i < bin.length; i++) bin[i] = g[i] < t ? 1 : 0;
  debug.plate = { canvas: c, bin, W, H };
  let boxes, dash = null, sep = null, text = '';
  if (!square) {
    ({ boxes, dash, sep } = segmentLine(bin, W, H, { refH, midY, bar: true }));
    if (!sep) boxes = boxes.filter((b) => (b.x0 + b.x1) / 2 > (box.x0 - sx) * scale + box.w * scale * 0.16 || b.junk < 0.2); // no bar seen → assume the strip is the box's left 16%
    const dashC = dash ? (dash.x0 + dash.x1) / 2 : null;
    for (const b of boxes) { if (dashC != null && (b.x0 + b.x1) / 2 > dashC && !text.includes('-') && text.length) text += '-'; text += b.ch; }
    if (!text.includes('-') && /^\d{6,7}$/.test(text)) text = text.length === 7 ? text.slice(0, 2) + '-' + text.slice(2) : text.slice(0, 1) + '-' + text.slice(1);
  } else {
    // two rows: find the emptiest row band in the middle → top = code, bottom = number
    const rows = [];
    for (let y = 0; y < H; y++) { let n = 0; for (let xx = 2; xx < W - 2; xx++) n += bin[y * W + xx]; rows.push(n); }
    let split = Math.round(H * 0.45);
    for (let y = Math.round(H * 0.3); y <= Math.round(H * 0.62); y++) if (rows[y] < rows[split]) split = y;
    const part = (y0, y1) => { const h = y1 - y0, b2 = new Uint8Array(W * h); b2.set(bin.subarray(y0 * W, y1 * W)); return { b2, h }; };
    const top = part(0, split), bot = part(split, H);
    // a small "JORDAN / الأردن" line on the top row is far shorter than the code digits → filtered by height
    const T1 = segmentLine(top.b2, W, top.h, { allowDash: false }), B1 = segmentLine(bot.b2, W, bot.h, { allowDash: false });
    T1.boxes.forEach((b) => { b.row = 0; }); B1.boxes.forEach((b) => { b.row = 1; b.y0 += split; b.y1 += split; });
    boxes = [...T1.boxes, ...B1.boxes];
    text = T1.boxes.map((b) => b.ch).join('') + '-' + B1.boxes.map((b) => b.ch).join('');
    debug.split = split;
  }
  // dirt / occlusion: the plate background behind a digit should be as bright as the rest of the plate.
  // A darker local background means something covers part of that digit → its reading can't be trusted.
  if (boxes.length >= 3) {
    // 75th percentile of the background behind the digit: dirt darkens all of it, blur only the pixels next to the ink
    const bgOf = (b) => { const v = []; for (let y = b.y0; y <= b.y1; y++) for (let x2 = b.x0; x2 <= b.x1; x2++) { const i = y * W + x2; if (!bin[i]) v.push(g[i]); } if (!v.length) return 255; v.sort((p, q) => p - q); return v[Math.floor(v.length * 0.9)]; };
    let ink = 0, nInk = 0;
    for (const b of boxes) for (let y = b.y0; y <= b.y1; y++) for (let x2 = b.x0; x2 <= b.x1; x2++) { const i = y * W + x2; if (bin[i]) { ink += g[i]; nInk++; } }
    ink = nInk ? ink / nInk : 0;
    const bgs = boxes.map(bgOf), bgRef = [...bgs].sort((a, b) => a - b)[Math.floor(bgs.length * 0.75)];
    boxes.forEach((b, i) => { if (bgRef - bgs[i] > (bgRef - ink) * 0.15) { b.occluded = true; b.conf *= 0.45; } });
  }
  const confs = boxes.map((b) => b.conf);
  let valid = /^\d{1,2}-\d{4,5}$/.test(text);
  const conf = confs.length ? confs.reduce((a, b) => a + b, 0) / confs.length : 0;
  const minChar = confs.length ? Math.min(...confs) : 0;
  // geometry consistency: a hidden/dirty digit leaves a gap in the regular pitch, or breaks the centring of the text block
  const reasons = [];
  const lineGeo = (bs, left0, right0 = W) => {
    if (bs.length < 3) return;
    const centers = bs.map((b) => (b.x0 + b.x1) / 2);
    const diffs = centers.slice(1).map((cc, i) => cc - centers[i]);
    const pitch = [...diffs].sort((a, b) => a - b)[Math.floor(diffs.length / 2)];
    diffs.forEach((d, i) => {
      const acrossDash = dash && centers[i] < dash.x0 && centers[i + 1] > dash.x1;
      if (d > pitch * (acrossDash ? 2.35 : 1.55)) reasons.push('gap');
    });
    const left = bs[0].x0 - left0, right = right0 - bs[bs.length - 1].x1;
    if (left0 != null && right0 != null && Math.abs(left - right) > pitch * 0.55) reasons.push('off-centre');
    // one margin alone already tells a hidden first/last digit: the text starts right after the strip and ends near the frame
    // (only when the other side is unknown — a shorter plate number is centred, so both margins grow together)
    if (left0 != null && right0 == null && left > pitch * 0.9) reasons.push('lead-gap');
    if (right0 != null && left0 == null && right > pitch * 0.9) reasons.push('trail-gap');
    debug.geo = { left: +left.toFixed(1), right: +right.toFixed(1), pitch: +pitch.toFixed(1), W, H, n: bs.length };
  };
  if (!square) {
    // right reference: the plate's dark frame on the text row, searched just right of the last digit
    let frame = null;
    if (boxes.length) {
      const last = boxes[boxes.length - 1], y = Math.round(midY), pitchGuess = last.w * 1.6;
      for (let xx = last.x1 + 2; xx < Math.min(W - 1, last.x1 + pitchGuess * 2); xx++) {
        let dark = 0; for (let yy = y - 6; yy <= y + 6; yy++) dark += bin[yy * W + xx] || 0;
        if (dark >= 11) { frame = xx; break; }
      }
    }
    // fall back to the located box when the strip bar / frame are hidden (dirt), if the box itself looks like a whole plate
    const boxL = (box.x0 - sx) * scale, boxRr = (box.x1 + 1 - sx) * scale, whole = box.w / box.h > 3.7 && box.w / box.h < 5;
    const bw = boxRr - boxL, stripEnd = boxL + bw * 0.17;
    // right: a dark line well inside the box is a smudge next to the last digit, not the frame → use the box edge
    const right = frame != null && frame > boxRr - bw * 0.05 ? frame : whole ? boxRr - bw * 0.015 : frame;
    // left: digits found left of where the box says the strip ends → the box was cut short (blur/glare) → no left reference
    const truncated = boxes.length && boxes[0].x0 < stripEnd - bw * 0.02;
    lineGeo(boxes, sep ? sep.x1 + 1 : whole && !truncated ? stripEnd : null, truncated && !sep ? null : right);
  } else lineGeo(boxes.filter((b) => b.row === 1), 0);
  // very short plates (1-digit code + 4 digits) look exactly like a plate that lost digits → always verify (or confirm over frames)
  if (boxes.length <= 5) reasons.push('short-plate-verify');
  if (minChar < 0.55) reasons.push('low-char-confidence');
  // a digit the network first called 'not a digit' is never trusted from one frame: the plate needs several agreeing frames
  if (boxes.some((b) => b.rescued)) reasons.push('rescued-digit');
  if (valid && reasons.length) valid = false;
  debug.boxes = boxes; debug.dash = dash; debug.reasons = reasons;
  return {
    plate: valid ? text : null, raw: text, confidence: +(valid ? conf : conf * 0.4).toFixed(3), chars: boxes.length, minChar: +minChar.toFixed(3), reasons,
    format: square ? 'square' : 'long', sharp: +sharp.toFixed(1), charConf: boxes.map((b) => +b.conf.toFixed(3)),
  };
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

// ---------- 4. multi-frame tracking, fusion and motion ----------
const iou = (a, b) => {
  const ix = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)), iy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const i = ix * iy; return i / (a.w * a.h + b.w * b.h - i || 1);
};
/** least-squares slope + R² of y over x */
function fit(xs, ys) {
  const n = xs.length; if (n < 2) return { slope: 0, r2: 0 };
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  const slope = sxx ? sxy / sxx : 0;
  return { slope, r2: sxx && syy ? (sxy * sxy) / (sxx * syy) : 0 };
}
export class PlateTracker {
  constructor({ maxGapMs = 450, onTrack = null } = {}) { this.tracks = []; this.maxGapMs = maxGapMs; this.onTrack = onTrack; this.seq = 0; }
  /** feed every processed frame (r = anpr result, t = ms timestamp); returns the tracks that just ended (fused) */
  push(r, t) {
    if (r?.located && r.box) {
      const b = r.box;
      let tr = null, bestS = 0;
      for (const k of this.tracks) {
        const last = k.obs[k.obs.length - 1].box;
        const d = Math.hypot((b.x0 + b.x1) / 2 - (last.x0 + last.x1) / 2, (b.y0 + b.y1) / 2 - (last.y0 + last.y1) / 2);
        const ratio = b.w / last.w;
        if (ratio < 0.6 || ratio > 1.65) continue; // a plate can't change size that fast between frames
        const s = Math.max(iou(b, last), d < Math.max(last.w, b.w) * 0.9 ? 0.15 : 0);
        if (s > bestS) { bestS = s; tr = k; }
      }
      if (!tr || bestS < 0.1) { tr = { id: ++this.seq, obs: [] }; this.tracks.push(tr); }
      tr.obs.push({ t, box: b, raw: r.raw, plate: r.plate, conf: r.confidence, minChar: r.minChar, charConf: r.charConf || [], sharp: r.sharp || 0, format: r.format, reasons: r.reasons });
      tr.lastT = t;
    }
    return this.flush(t);
  }
  /** end the tracks not seen for a while (or all of them with force) */
  flush(t, force = false) {
    const done = [];
    this.tracks = this.tracks.filter((k) => { if (force || t - k.lastT > this.maxGapMs) { done.push(PlateTracker.fuse(k)); return false; } return true; });
    if (this.onTrack) done.forEach(this.onTrack);
    return done;
  }
  static fuse(track) {
    const obs = track.obs;
    const sharps = obs.map((o) => o.sharp).sort((a, b) => a - b);
    const sMed = sharps[Math.floor(sharps.length / 2)] || 1;
    const out = { id: track.id, frames: obs.length, plate: null, confidence: 0, agree: 0, format: null, ...PlateTracker.motion(obs), best: null, widths: obs.map((o) => Math.round(o.box.w)), span: obs.length ? Math.round(obs[obs.length - 1].t - obs[0].t) : 0 };
    const cands = obs.filter((o) => /^\d{1,2}-\d{4,5}$/.test(o.raw || ''));
    if (!cands.length) return out;
    // weight of a frame: engine confidence × sharpness × resolution (a distant plate has ~8 px per digit and misleads easily)
    const w = (o) => Math.max(0.05, o.conf) * (0.35 + 0.65 * Math.min(1.5, o.sharp / sMed)) * (o.plate ? 1 : 0.6) * Math.min(1, o.box.w / 150) ** 1.5;
    // 1) most supported layout (code length / number length)
    const byFmt = {};
    for (const o of cands) { const k = o.raw.split('-').map((s) => s.length).join('/'); (byFmt[k] ||= []).push(o); }
    const [fmt, group] = Object.entries(byFmt).sort((a, b) => b[1].reduce((s, o) => s + w(o), 0) - a[1].reduce((s, o) => s + w(o), 0))[0];
    // 2) per-character weighted vote inside that layout
    const L = group[0].raw.replace('-', '').length;
    const votes = Array.from({ length: L }, () => ({}));
    for (const o of group) {
      const digits = o.raw.replace('-', '');
      for (let i = 0; i < L; i++) votes[i][digits[i]] = (votes[i][digits[i]] || 0) + w(o) * (o.charConf[i] ?? o.conf);
    }
    let fused = '', margin = 1;
    for (const v of votes) {
      const s = Object.entries(v).sort((a, b) => b[1] - a[1]);
      fused += s[0][0];
      const tot = s.reduce((a, x) => a + x[1], 0);
      margin = Math.min(margin, tot ? (s[0][1] - (s[1]?.[1] || 0)) / tot : 0);
    }
    const code = Number(fmt.split('/')[0]);
    fused = fused.slice(0, code) + '-' + fused.slice(code);
    const agreeObs = group.filter((o) => o.raw === fused);
    const totalW = cands.reduce((s, o) => s + w(o), 0), agreeW = agreeObs.reduce((s, o) => s + w(o), 0);
    const confidence = Math.min(1, (agreeW / totalW) * 0.55 + margin * 0.45);
    const short = fused.replace('-', '').length <= 5;
    // accept: several frames agree, or one very strong read; short plates need more evidence (they look like a plate missing digits)
    const need = short ? 3 : 2;
    // every character must be clearly decided (margin) — otherwise the plate goes to review / AI vision instead of opening the wrong car
    const accepted = margin >= 0.3 && ((agreeObs.length >= need && confidence >= (short ? 0.75 : 0.65)) || (!short && agreeObs.length >= 1 && obs.length <= 2 && agreeObs.some((o) => o.plate && o.conf >= 0.9)));
    Object.assign(out, { plate: accepted ? fused : null, raw: fused, confidence: +confidence.toFixed(3), agree: agreeObs.length, margin: +margin.toFixed(3), format: group[0].format, candidates: cands.length,
      best: [...agreeObs].sort((a, b) => w(b) - w(a))[0] || null });
    return out;
  }
  /** the plate grows when the car comes towards the camera (front plate) and shrinks when it drives away (rear plate) */
  static motion(obs) {
    if (obs.length < 3) return { motion: 'unknown', view: null, motionConf: 0, growthPerSec: 0 };
    const t0 = obs[0].t, ts = obs.map((o) => (o.t - t0) / 1000);
    const a = fit(ts, obs.map((o) => Math.log(o.box.w * o.box.h)));
    const span = ts[ts.length - 1] || 1;
    const change = Math.abs(a.slope * span); // total log-area change over the track
    if (change < 0.12) return { motion: 'static', view: null, motionConf: +(a.r2).toFixed(2), growthPerSec: +a.slope.toFixed(3) };
    const approaching = a.slope > 0;
    return { motion: approaching ? 'approaching' : 'receding', view: approaching ? 'front' : 'rear', motionConf: +Math.min(1, a.r2 * Math.min(1, change / 0.4)).toFixed(2), growthPerSec: +a.slope.toFixed(3) };
  }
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
