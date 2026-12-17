// Trainer for the plate OCR network used by cv.js.
// Generates synthetic digit crops the way a gate camera sees them (many fonts, distance, blur, motion, perspective, rotation,
// night/low contrast, sensor noise, dirt) and pushes each one through the SAME binarise → component → normalise steps the
// live engine uses, then trains a small neural network (505 → 96 → 11, ReLU, softmax) with mini-batch Adam.
// One font is kept out of training entirely and used only to test how the model generalises to an unseen typeface.
import { GW, GH, normalise, otsu, toGray, components, features, mlpForward, CLASSES } from './cv.js';

export const TRAIN_FONTS = ['Arial', 'Bahnschrift', 'Bahnschrift SemiCondensed', 'Bahnschrift Condensed', 'Tahoma', 'Verdana', 'Segoe UI', 'Segoe UI Semibold', 'Calibri', 'Trebuchet MS', 'Arial Narrow', 'Microsoft Sans Serif', 'Helvetica', 'Consolas', 'Lucida Console', 'Gill Sans MT', 'Century Gothic'];
export const HOLDOUT_FONT = 'Franklin Gothic Medium';
const JUNK_TEXT = ['J', 'R', 'A', 'N', 'ا', 'ل', 'أ', 'ر', 'د', 'ن', '•', '/', '(', ')'];

let seed = 1;
const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const R = (a, b) => a + rand() * (b - a);
const P = (a) => a[Math.floor(rand() * a.length)];

/** fonts that really exist on this machine (an unknown font silently falls back, which would only add duplicates) */
export function availableFonts(list) {
  const c = document.createElement('canvas').getContext('2d');
  const probe = '0123456789';
  const width = (f) => { c.font = `bold 40px ${f}`; return c.measureText(probe).width; };
  const base = [width('monospace'), width('serif'), width('sans-serif')];
  return list.filter((f) => {
    const w = [`"${f}", monospace`, `"${f}", serif`, `"${f}", sans-serif`].map(width);
    return w.some((x, i) => Math.abs(x - base[i]) > 0.5);
  });
}

const S = 96;
let cv1, x1, cv2, x2;
function canvases() {
  if (cv1) return;
  cv1 = document.createElement('canvas'); cv1.width = S; cv1.height = S; x1 = cv1.getContext('2d', { willReadFrequently: true });
  cv2 = document.createElement('canvas'); x2 = cv2.getContext('2d', { willReadFrequently: true });
}

/**
 * one synthetic glyph as the camera engine would see it.
 * cls 0–9 = digit, 10 = junk (strip letters, smudges, screws, half digits, bars)
 */
export function makeSample(cls, font, hard = 1) {
  canvases();
  const night = rand() < 0.3 * hard;
  const bg = night ? R(120, 200) : R(190, 255), ink = night ? R(20, 80) : R(0, 60);
  x1.setTransform(1, 0, 0, 1, 0, 0);
  x1.fillStyle = `rgb(${bg},${bg},${bg})`; x1.fillRect(0, 0, S, S);
  // uneven lighting across the plate
  if (rand() < 0.5 * hard) { const g = x1.createLinearGradient(0, 0, S, S); g.addColorStop(0, `rgba(0,0,0,${R(0, 0.25)})`); g.addColorStop(1, 'rgba(255,255,255,0)'); x1.fillStyle = g; x1.fillRect(0, 0, S, S); }
  const size = R(50, 62);
  // perspective-ish: shear + anisotropic scale + rotation (camera above / to the side of the lane)
  const rot = R(-0.09, 0.09) * hard, shx = R(-0.22, 0.22) * hard, sxs = R(0.82, 1.18), sys = R(0.9, 1.08);
  x1.setTransform(sxs * Math.cos(rot), Math.sin(rot) * sys, -Math.sin(rot) * sxs + shx, sys * Math.cos(rot), S / 2 + R(-3, 3), S / 2 + R(-3, 3));
  x1.fillStyle = `rgb(${ink},${ink},${ink})`; x1.textAlign = 'center'; x1.textBaseline = 'middle';
  x1.font = `${rand() < 0.85 ? 'bold' : '600'} ${size.toFixed(1)}px "${font}", sans-serif`;
  if (cls === 1 && rand() < 0.35) { const bw = size * R(0.1, 0.17); x1.fillRect(-bw / 2, -size * 0.36, bw, size * 0.72); } // plain bar "1" (no flag, no foot)
  else if (cls === 0 && rand() < 0.3) { const ow = size * R(0.36, 0.48), oh = size * 0.72, lw = size * R(0.1, 0.15), rr = ow / 2; // stadium "0"
    x1.lineWidth = lw; x1.strokeStyle = x1.fillStyle; x1.beginPath(); x1.roundRect(-ow / 2, -oh / 2, ow, oh, rr); x1.stroke(); }
  else if (cls < 10) x1.fillText(String(cls), 0, 2);
  else {
    const k = rand();
    if (k < 0.3) { x1.font = `bold ${(size * R(0.4, 0.9)).toFixed(1)}px "${font}", Tahoma, sans-serif`; x1.fillText(P(JUNK_TEXT), 0, 0); }
    else if (k < 0.5) { x1.beginPath(); x1.ellipse(0, 0, R(8, 24), R(10, 26), R(0, 3), 0, Math.PI * 2); x1.fill(); } // smudge / screw
    else if (k < 0.75) { // half / clipped digit
      x1.save(); x1.beginPath(); const half = rand() < 0.5; x1.rect(half ? -40 : 0, -40, half ? 40 : 40, 80); if (rand() < 0.5) { x1.rect(-40, half ? 4 : -40, 80, 36); } x1.clip();
      x1.fillText(String(Math.floor(R(0, 10))), 0, 2); x1.restore();
    } else if (k < 0.88) { x1.fillRect(-1, -size * 0.5, R(1.5, 2.5), size * R(0.95, 1.2)); } // country-strip separator: hair-line, taller than a digit
    else { x1.lineWidth = R(3, 7); x1.strokeStyle = x1.fillStyle; x1.beginPath(); x1.arc(0, 0, R(10, 20), R(0, 3), R(3, 6)); x1.stroke(); } // dirt streak
  }
  x1.setTransform(1, 0, 0, 1, 0, 0);
  // dirt on the digit
  if (rand() < 0.3 * hard) for (let i = 0, n = 1 + Math.floor(rand() * 2); i < n; i++) {
    x1.fillStyle = `rgba(${R(60, 120)},${R(50, 90)},${R(30, 60)},${R(0.2, 0.55)})`;
    x1.beginPath(); x1.ellipse(R(25, 70), R(20, 76), R(4, 12), R(4, 14), R(0, 3), 0, Math.PI * 2); x1.fill();
  }
  // distance: the digit is only `h` pixels tall in the camera frame (rear plates of cars driving away get small)
  const h = Math.round(R(hard > 0.5 ? 11 : 18, 44));
  const w = Math.max(6, Math.round(h * 0.95));
  cv2.width = w; cv2.height = h;
  x2.imageSmoothingEnabled = true; x2.imageSmoothingQuality = 'high';
  const blur = rand() < 0.6 * hard ? R(0, 1.3) * (44 / h) * 0.5 : 0;
  x2.filter = blur > 0.15 ? `blur(${blur.toFixed(2)}px)` : 'none';
  x2.clearRect(0, 0, w, h);
  // motion blur: average of shifted copies (the car moves while the shutter is open)
  const mb = rand() < 0.45 * hard ? Math.round(R(1, 4)) : 0;
  const ang = rand() < 0.7 ? Math.PI / 2 + R(-0.4, 0.4) : R(0, Math.PI);
  const crop = [12, 12, S - 24, S - 24];
  if (!mb) x2.drawImage(cv1, ...crop, 0, 0, w, h);
  else for (let i = 0; i <= mb * 2; i++) { const t = (i / (mb * 2) - 0.5) * mb * 2 * (S / h) * 0.6; x2.globalAlpha = 1 / (i + 1); x2.drawImage(cv1, crop[0] + Math.cos(ang) * t, crop[1] + Math.sin(ang) * t, crop[2], crop[3], 0, 0, w, h); }
  x2.globalAlpha = 1; x2.filter = 'none';
  // sensor noise + jpeg-ish quantisation at camera resolution
  const im = x2.getImageData(0, 0, w, h), d = im.data, nz = R(0, night ? 40 : 22) * hard;
  for (let i = 0; i < d.length; i += 4) { const v = d[i] + (rand() - 0.5) * nz; d[i] = d[i + 1] = d[i + 2] = v; }
  x2.putImageData(im, 0, 0);
  // the engine rescales every plate crop to a fixed height before binarising
  const UH = 52, UW = Math.round((w / h) * UH);
  const up = document.createElement('canvas'); up.width = UW; up.height = UH;
  const ux = up.getContext('2d', { willReadFrequently: true }); ux.imageSmoothingEnabled = true; ux.imageSmoothingQuality = 'high';
  ux.drawImage(cv2, 0, 0, UW, UH);
  const g = toGray(ux.getImageData(0, 0, UW, UH));
  const t = otsu(g);
  const bin = new Uint8Array(UW * UH);
  for (let i = 0; i < bin.length; i++) bin[i] = g[i] < t ? 1 : 0;
  const { comps } = components(bin, UW, UH, 6);
  if (!comps.length) return null;
  // the engine keeps the biggest blob near the centre
  const c = comps.sort((a, b) => b.area - a.area)[0];
  if (cls < 10 && c.h < UH * 0.35) return null; // digit destroyed by augmentation → not a fair sample
  return { vec: normalise(bin, UW, c), aspect: c.w / c.h, cls };
}

function dataset(n, fonts, hard, onProgress) {
  const X = [], Y = [];
  const per = Math.ceil(n / CLASSES.length);
  for (let cls = 0; cls < CLASSES.length; cls++) {
    let made = 0, tries = 0;
    while (made < per && tries < per * 3) {
      tries++;
      const s = makeSample(cls, P(fonts), hard);
      if (!s) continue;
      X.push(features(s.vec, s.aspect)); Y.push(cls); made++;
    }
    onProgress?.((cls + 1) / CLASSES.length);
  }
  return { X, Y };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

/** train; returns { json, report }. Runs in ~30–90 s on a laptop. */
export async function train({ samples = 26000, hidden = 96, epochs = 14, lr = 0.0015, batch = 32, seed: s0 = 20261212, log = () => {} } = {}) {
  seed = s0;
  const fonts = availableFonts(TRAIN_FONTS);
  const holdout = availableFonts([HOLDOUT_FONT]);
  log(`fonts: ${fonts.join(', ')} | held out: ${holdout.join(', ') || 'none'}`);
  const t0 = performance.now();
  const tr = dataset(samples, fonts, 1, (p) => log(`train data ${Math.round(p * 100)}%`));
  await tick();
  const va = dataset(Math.round(samples * 0.12), fonts, 1);
  const ho = holdout.length ? dataset(2200, holdout, 1) : null;
  const clean = dataset(1100, fonts, 0.15);
  log(`data: ${tr.X.length} train / ${va.X.length} val / ${ho?.X.length || 0} unseen-font, ${((performance.now() - t0) / 1000).toFixed(1)}s`);
  const nIn = GW * GH + 1, nOut = CLASSES.length;
  // He init
  const W1 = new Float32Array(hidden * nIn).map(() => (rand() * 2 - 1) * Math.sqrt(6 / nIn));
  const b1 = new Float32Array(hidden);
  const W2 = new Float32Array(nOut * hidden).map(() => (rand() * 2 - 1) * Math.sqrt(6 / hidden));
  const b2 = new Float32Array(nOut);
  const P1 = [W1, b1, W2, b2];
  const M = P1.map((p) => new Float32Array(p.length)), V = P1.map((p) => new Float32Array(p.length)), G = P1.map((p) => new Float32Array(p.length));
  const net = { nIn, nH: hidden, nOut, W1, b1, W2, b2 };
  const h = new Float32Array(hidden), dh = new Float32Array(hidden);
  let step = 0;
  const idx = Array.from(tr.X.keys());
  const evaluate = (set) => { if (!set) return null; let ok = 0; const per = Array.from({ length: nOut }, () => [0, 0]); for (let i = 0; i < set.X.length; i++) { const p = mlpForward(net, set.X[i]); let k = 0; for (let j = 1; j < nOut; j++) if (p[j] > p[k]) k = j; per[set.Y[i]][1]++; if (k === set.Y[i]) { ok++; per[set.Y[i]][0]++; } } return { acc: ok / set.X.length, per: per.map(([a, n]) => (n ? a / n : null)) }; };
  const history = [];
  for (let ep = 0; ep < epochs; ep++) {
    for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
    const lrE = lr * (ep < epochs * 0.6 ? 1 : ep < epochs * 0.85 ? 0.35 : 0.1);
    let loss = 0;
    for (let s = 0; s < idx.length; s += batch) {
      G.forEach((g) => g.fill(0));
      const end = Math.min(idx.length, s + batch);
      for (let q = s; q < end; q++) {
        const x = tr.X[idx[q]], y = tr.Y[idx[q]];
        // input dropout-ish noise: flip a few cells (robustness to binarisation errors)
        const p = mlpForward(net, x, h);
        loss -= Math.log(Math.max(1e-9, p[y]));
        for (let k = 0; k < nOut; k++) {
          const dz = p[k] - (k === y ? 1 : 0);
          G[3][k] += dz;
          const o = k * hidden;
          for (let j = 0; j < hidden; j++) G[2][o + j] += dz * h[j];
        }
        for (let j = 0; j < hidden; j++) {
          if (h[j] <= 0) { dh[j] = 0; continue; }
          let s2 = 0; for (let k = 0; k < nOut; k++) s2 += (p[k] - (k === y ? 1 : 0)) * W2[k * hidden + j];
          dh[j] = s2;
        }
        for (let j = 0; j < hidden; j++) {
          const d = dh[j]; if (!d) continue;
          G[1][j] += d; const o = j * nIn;
          for (let i = 0; i < nIn; i++) if (x[i] !== 0) G[0][o + i] += d * x[i];
        }
      }
      // Adam + L2 weight decay
      step++;
      const bs = end - s, c1 = 1 - 0.9 ** step, c2 = 1 - 0.999 ** step;
      for (let pi = 0; pi < 4; pi++) {
        const p = P1[pi], g = G[pi], m = M[pi], v = V[pi], wd = pi % 2 === 0 ? 1e-4 : 0;
        for (let i = 0; i < p.length; i++) {
          const gi = g[i] / bs + wd * p[i];
          m[i] = 0.9 * m[i] + 0.1 * gi; v[i] = 0.999 * v[i] + 0.001 * gi * gi;
          p[i] -= lrE * (m[i] / c1) / (Math.sqrt(v[i] / c2) + 1e-8);
        }
      }
      if ((s / batch) % 200 === 0) await tick();
    }
    const ev = evaluate(va);
    history.push({ epoch: ep + 1, loss: +(loss / idx.length).toFixed(4), val: +(ev.acc * 100).toFixed(2) });
    log(`epoch ${ep + 1}/${epochs} loss ${(loss / idx.length).toFixed(4)} val ${(ev.acc * 100).toFixed(2)}%`);
    await tick();
  }
  const val = evaluate(va), unseen = evaluate(ho), easy = evaluate(clean);
  const q = (W, rows) => {
    const cols = W.length / rows, qa = new Int8Array(W.length), sc = new Float32Array(rows);
    for (let r = 0; r < rows; r++) { let mx = 1e-9; for (let c = 0; c < cols; c++) mx = Math.max(mx, Math.abs(W[r * cols + c])); sc[r] = mx / 127; for (let c = 0; c < cols; c++) qa[r * cols + c] = Math.round(W[r * cols + c] / sc[r]); }
    const enc = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode(...u8.subarray(i, i + 8192)); return btoa(s); };
    return { q: enc(new Uint8Array(qa.buffer)), scale: enc(new Uint8Array(sc.buffer)) };
  };
  const r4 = (a) => Array.from(a, (v) => +v.toFixed(5));
  const meta = {
    version: 3, trainedAt: new Date().toISOString(), seconds: Math.round((performance.now() - t0) / 1000),
    architecture: `MLP ${nIn}→${hidden}→${nOut} (ReLU, softmax), int8 weights`,
    samples: { train: tr.X.length, validation: va.X.length, unseenFont: ho?.X.length || 0 },
    fonts, heldOutFont: holdout[0] || null,
    augmentations: ['distance 11–44 px digit height', 'perspective shear ±0.22', 'rotation ±5°', 'motion blur 1–4 px (mostly vertical)', 'focus blur', 'night / low contrast', 'sensor noise', 'uneven lighting', 'dirt & smudges'],
    junkClass: 'country-strip letters (J/R/A/N, الأردن), hair-line separator, screws, smudges, half digits — not O or a plain bar (they are 0 and 1 on plates)',
    plateGlyphs: 'plain bar 1 and stadium 0 as drawn on Jordanian plates; condensed DIN-style faces',
    accuracy: { validation: +(val.acc * 100).toFixed(2), unseenFont: unseen ? +(unseen.acc * 100).toFixed(2) : null, cleanDigits: +(easy.acc * 100).toFixed(2) },
    perClassValidation: Object.fromEntries(CLASSES.split('').map((c, i) => [c === 'x' ? 'junk' : c, val.per[i] == null ? null : +(val.per[i] * 100).toFixed(1)])),
    history,
    data: 'synthetic only — generated by public/js/ocr-train.js; no real camera footage',
  };
  const json = { input: nIn, hidden, classes: CLASSES, W1: q(W1, hidden), b1: r4(b1), W2: q(W2, nOut), b2: r4(b2), meta };
  return { json, report: meta };
}
