import { decodeQR } from './qr-read.js';
// Camera barcode reader (EAN-13 / UPC-A / EAN-8 / Code 128, and QR from qr-read.js) — pure computer vision, no browser API needed (works on iPhone Safari too).
// Pipeline per frame: grayscale → many scan lines → adaptive threshold → run-length encoding → guard detection →
// digit matching by normalised bar widths (nearest pattern) → parity & checksum validation → multi-line vote.
const L = ['3211', '2221', '2122', '1411', '1132', '1231', '1114', '1312', '1213', '3112'].map((s) => [...s].map(Number));
const G = L.map((p) => [...p].reverse());
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

function matchDigit(runs, tables) {
  const sum = runs.reduce((a, b) => a + b, 0);
  const norm = runs.map((r) => (r * 7) / sum);
  let best = null, second = 9;
  for (const [type, table] of tables) table.forEach((p, d) => {
    const err = Math.abs(p[0] - norm[0]) + Math.abs(p[1] - norm[1]) + Math.abs(p[2] - norm[2]) + Math.abs(p[3] - norm[3]);
    if (!best || err < best.err) { second = best ? best.err : 9; best = { d, type, err }; } else if (err < second) second = err;
  });
  return best && best.err < 1.5 && second - best.err > 0.15 ? best : null;
}
// weight 3 for the data digit next to the check digit, then alternating 1/3 leftwards
const eanCheck = (digits) => { const s = digits.slice(0, -1).reduce((a, d, i) => a + d * ((digits.length - 1 - i) % 2 ? 3 : 1), 0); return (10 - (s % 10)) % 10 === digits[digits.length - 1]; };

/** decode one run-length row (array of widths) as EAN-13 / UPC-A / EAN-8 → [{ code, err }] */
function decodeRuns(runs, startBar) {
  const out = [];
  for (let i = startBar ? 0 : 1; i + 42 < runs.length; i += 2) {
    const m = (runs[i] + runs[i + 1] + runs[i + 2]) / 3;
    if (Math.max(runs[i], runs[i + 1], runs[i + 2]) > m * 1.9 || Math.min(runs[i], runs[i + 1], runs[i + 2]) < m * 0.35) continue;
    if (i > 0 && runs[i - 1] < m * 3.5) continue; // quiet zone before the start guard
    for (const n of [6, 4]) {
      const total = 3 + n * 4 + 5 + n * 4 + 3;
      if (i + total > runs.length) continue;
      const r = runs.slice(i, i + total), q = 3 + n * 4, end = total - 3;
      const mods = n === 6 ? 95 : 67, unit = r.reduce((a, b) => a + b, 0) / mods;
      if (i + total < runs.length && runs[i + total] < unit * 3) continue; // quiet zone after the code
      // thick or thin printing / over-exposure: the guards are all one module wide, so they tell how much bars grew
      const G5 = [0, 1, 2, q, q + 1, q + 2, q + 3, q + 4, end, end + 1, end + 2];
      const bar = G5.filter((k) => k % 2 === 0), sp = G5.filter((k) => k % 2), avg = (l) => l.reduce((a, k) => a + r[k], 0) / l.length;
      const ink = Math.max(-0.6 * unit, Math.min(0.6 * unit, (avg(bar) - avg(sp)) / 2));
      for (let k = 0; k < total; k++) r[k] = Math.max(unit * 0.2, r[k] + (k % 2 ? ink : -ink));
      if (G5.some((k) => r[k] > unit * 2 || r[k] < unit * 0.35)) continue;
      let digits = [], par = '', err = 0, ok = true;
      for (let k = 0; k < 2 * n && ok; k++) {
        const p = k < n ? 3 + k * 4 : q + 5 + (k - n) * 4, d = r.slice(p, p + 4), w = d[0] + d[1] + d[2] + d[3];
        const hit = Math.abs(w / unit - 7) < (n === 6 ? 2.5 : 1.3) && matchDigit(d, k < n ? [['L', L], ...(n === 6 ? [['G', G]] : [])] : [['R', L]]);
        if (!hit) ok = false; else { digits.push(hit.d); err += hit.err; if (k < n) par += hit.type; }
      }
      if (!ok || err / (2 * n) > (n === 6 ? 0.95 : 0.55)) continue;
      if (n === 6) { const first = PARITY.indexOf(par); if (first < 0) continue; digits.unshift(first); }
      if (eanCheck(digits)) out.push(digits.join(''));
    }
  }
  return out;
}

// ---------- Code 128 (letters and digits, common on spare-part boxes) ----------
const C128 = '212222,222122,222221,121223,121322,131222,122213,122312,132212,221213,221312,231212,112232,122132,122231,113222,123122,123221,223211,221132,221231,213212,223112,312131,311222,321122,321221,312212,322112,322211,212123,212321,232121,111323,131123,131321,112313,132113,132311,211313,231113,231311,112133,112331,132131,113123,113321,133121,313121,211331,231131,213113,213311,213131,311123,311321,331121,312113,312311,332111,314111,221411,431111,111224,111422,121124,121421,141122,141221,112214,112412,122114,122411,142112,142211,241211,221114,413111,241112,134111,111242,121142,121241,114212,124112,124211,411212,421112,421211,212141,214121,412121,111143,111341,131141,114113,114311,411113,411311,113141,114131,311141,411131,211412,211214,211232,2331112'.split(',').map((p) => [...p].map(Number));
function sym128(runs, p) { const r = runs.slice(p, p + 6), sum = r.reduce((a, b) => a + b, 0); let best = -1, err = 2.4, second = 9; for (let c = 0; c < 106; c++) { let e = 0; for (let i = 0; i < 6 && e < second; i++) e += Math.abs(C128[c][i] - (r[i] * 11) / sum); if (e < err) { second = err; err = e; best = c; } else if (e < second) second = e; } return second - err > 0.25 ? best : -1; }
function decode128(runs, startBar) {
  for (let i = startBar ? 0 : 1; i + 19 <= runs.length; i += 2) {
    const unit = runs.slice(i, i + 6).reduce((a, b) => a + b, 0) / 11; if (i > 0 && runs[i - 1] < unit * 5) continue;
    const start = sym128(runs, i); if (start < 103) continue;
    const v = [start]; let p = i + 6, ok = false;
    while (p + 6 < runs.length) { const s = runs.slice(p, p + 7), t = s.reduce((a, b) => a + b, 0); if (C128[106].every((x, k) => Math.abs(x - (s[k] * 13) / t) < 0.6)) { ok = true; break; } const c = sym128(runs, p); if (c < 0 || c > 102) break; v.push(c); p += 6; }
    if (!ok || v.length < 4 || (p + 7 < runs.length && runs[p + 7] < unit * 4)) continue; const chk = v.pop(); if ((v.reduce((a, c, k) => a + c * (k || 1), 0)) % 103 !== chk) continue;
    let set = 'ABC'[start - 103], out = '', shift = false;
    for (const c of v.slice(1)) {
      const S = shift ? (set === 'A' ? 'B' : 'A') : set; shift = false;
      if (S === 'C') { if (c < 100) out += String(c).padStart(2, '0'); else if (c === 100) set = 'B'; else if (c === 101) set = 'A'; continue; }
      if (c < 64) out += String.fromCharCode(c + 32); else if (c < 96) { if (S === 'B') out += String.fromCharCode(c + 32); } else if (c === 98) shift = true; else if (c === 99) set = 'C'; else if (c === 100 && S === 'A') set = 'B'; else if (c === 101 && S === 'B') set = 'A';
    }
    if (out.trim().length >= 3) return [out.trim()];
  }
  return [];
}
/** any code → bars as SVG: EAN-13 when it is one, otherwise Code 128 */
export function barsSvg(code) {
  const s = String(code); let bits = '';
  if (/^\d{13}$/.test(s) && eanCheck([...s].map(Number))) bits = ENC(s);
  else {
    if (!/^[ -~]{1,40}$/.test(s)) return ''; // other alphabets: the QR next to it carries the code
    const v = /^(\d\d){2,}$/.test(s) ? [105, ...s.match(/\d\d/g).map(Number)] : [104, ...[...s].map((c) => c.charCodeAt(0) - 32)]; v.push(v.reduce((a, c, k) => a + c * (k || 1), 0) % 103, 106);
    for (const c of v) C128[c].forEach((w, i) => { bits += String(i % 2 ? 0 : 1).repeat(w); });
  }
  let r = ''; for (let i = 0; i < bits.length;) { let j = i; while (bits[j] === bits[i]) j++; if (bits[i] === '1') r += `<rect x="${i + 10}" y="0" width="${j - i}" height="40"/>`; i = j; }
  return `<svg viewBox="0 0 ${bits.length + 20} 40" style="width:${(bits.length + 20) * 0.25}mm" preserveAspectRatio="none" shape-rendering="crispEdges">${r}</svg>`;
}

function rowSignal(gray, w, y, h) {
  // average 5 neighbouring rows (bars are vertical → noise drops, edges stay)
  const sig = new Float32Array(w);
  let n = 0;
  for (let dy = -2; dy <= 2; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue; n++; const o = yy * w; for (let x = 0; x < w; x++) sig[x] += gray[o + x]; }
  for (let x = 0; x < w; x++) sig[x] /= n;
  return sig;
}
/** unsharp mask on a scan line: undoes part of the optical blur before edge detection */
function sharpen(sig, w, sigma = 2, amount = 1.6) {
  const r = Math.ceil(sigma * 2.5), k = [];
  let ks = 0; for (let i = -r; i <= r; i++) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); k.push(v); ks += v; }
  const out = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    let acc = 0; for (let i = -r; i <= r; i++) acc += sig[Math.min(w - 1, Math.max(0, x + i))] * k[i + r];
    out[x] = Math.max(0, Math.min(255, sig[x] + amount * (sig[x] - acc / ks)));
  }
  return out;
}
function toRuns(edges) {
  if (edges.length < 20) return null;
  const runs = [1e6];
  for (let i = 1; i < edges.length; i++) runs.push(edges[i].x - edges[i - 1].x);
  runs.push(1e6);
  return { runs, startDark: edges[0].toDark };
}
/** largest |value| or min/max inside a sliding window, in one pass */
function slide(v, w, win, better) {
  const out = new Float32Array(w), q = new Int32Array(w); let h = 0, t = 0;
  for (let x = 0, r = 0; x < w; x++) { for (; r <= Math.min(w - 1, x + win); r++) { while (t > h && !better(v[q[t - 1]], v[r])) t--; q[t++] = r; } while (q[h] < x - win) h++; out[x] = v[q[h]]; }
  return out;
}
const gt = (a, b) => a > b, lt = (a, b) => a < b;
/** detector A: sub-pixel crossings of a local mid-level threshold (best for sharp / small codes) */
function edgesThreshold(sig, w) {
  const win = Math.max(10, Math.round(w / 48)), lo = slide(sig, w, win, lt), hi = slide(sig, w, win, gt);
  const edges = [];
  let prev = null;
  for (let x = 0; x < w; x++) {
    if (hi[x] - lo[x] < 18) { prev = null; continue; }
    const dd = sig[x] - (lo[x] + hi[x]) / 2, dark = dd < 0;
    if (prev && prev.dark !== dark) edges.push({ x: x - 1 + prev.d / (prev.d - dd), toDark: dark });
    prev = { d: dd, dark };
  }
  // where contrast vanished the colour may repeat: keep edges alternating
  return edges.filter((e, i) => !i || e.toDark !== edges[i - 1].toDark);
}
/** detector B: peaks of the intensity gradient (best for out-of-focus codes) */
function edgesGradient(sig, w) {
  const d = new Float32Array(w);
  for (let x = 1; x < w - 1; x++) d[x] = (sig[x + 1] - sig[x - 1]) / 2;
  const win = Math.max(12, Math.round(w / 40));
  const raw = [], top = slide(d.map(Math.abs), w, win, gt);
  for (let x = 2; x < w - 2; x++) {
    const a = Math.abs(d[x]);
    if (a < 1.5) continue;
    const ref = top[x];
    if (a < ref * 0.12 || a < Math.abs(d[x - 1]) || a <= Math.abs(d[x + 1])) continue;
    const y0 = Math.abs(d[x - 1]), y2 = Math.abs(d[x + 1]), den = y0 - 2 * a + y2;
    raw.push({ x: x + (den ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / den)) : 0), toDark: d[x] < 0, s: a });
  }
  const edges = [];
  for (const e of raw) { const last = edges[edges.length - 1]; if (last && last.toDark === e.toDark) { if (e.s > last.s) edges[edges.length - 1] = e; } else edges.push(e); }
  return edges;
}

// ---------- detector C: out-of-focus codes, where thin bars melt together ----------
// the outer edges and the quiet zones still show where the code is; each digit is then recognised by its whole shape
const TPL = [0.45, 0.8].map((sigma) => {
  const make = (p, first) => { // first: colour of the digit's first element; its neighbours always have the opposite colour
    const bits = [1 - first, 1 - first, 1 - first]; let c = first; for (const wd of p) { for (let i = 0; i < wd; i++) bits.push(c); c ^= 1; } for (let i = 0; i < 3; i++) bits.push(c);
    const v = []; for (let k = 0; k < 28; k++) { const at = 3 + (k + 0.5) / 4; let a = 0, n = 0; for (let j = 0; j < bits.length * 4; j++) { const e = Math.exp(-(((j + 0.5) / 4 - at) ** 2) / (2 * sigma * sigma)); a += e * bits[j >> 2]; n += e; } v.push(a / n); }
    const m = v.reduce((a, b) => a + b, 0) / 28, s = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0)); return v.map((x) => (x - m) / s);
  };
  return { left: [...L.map((p, d) => ({ d, t: 'L', v: make(p, 0) })), ...G.map((p, d) => ({ d, t: 'G', v: make(p, 0) }))], right: L.map((p, d) => ({ d, t: 'R', v: make(p, 1) })) };
});
function shapeRead(sig, w, edges) {
  const out = [];
  for (let i = 0; i < edges.length - 24; i++) {
    if (!edges[i].toDark) continue;
    const g1 = i ? edges[i].x - edges[i - 1].x : 1e6;
    for (let j = i + 23, tried = 0; j < edges.length && j < i + 62 && tried < 2; j++) {
      if (edges[j].toDark) continue;
      const u = (edges[j].x - edges[i].x) / 95, g2 = j + 1 < edges.length ? edges[j + 1].x - edges[j].x : 1e6;
      if (u < 1 || g1 < u * 5 || g2 < u * 5) continue;
      let gap = 0; for (let k = i + 1; k <= j; k++) gap = Math.max(gap, edges[k].x - edges[k - 1].x); if (gap > u * 5.2) continue;
      tried++; let best = null;
      for (const T of TPL) for (let bow = -1.6; bow <= 1.61; bow += 0.4) {
        const at = (m) => edges[i].x + u * (m + bow * 4 * (m / 95) * (1 - m / 95)), digits = []; let par = '', sum = 0, min = 1, mar = 0;
        for (let k = 0; k < 12; k++) {
          const m0 = k < 6 ? 3 + k * 7 : 50 + (k - 6) * 7, v = new Float32Array(28); let mean = 0;
          for (let q = 0; q < 28; q++) { const x = Math.max(0, Math.min(w - 1.001, at(m0 + (q + 0.5) / 4) - 0.5)), a = x | 0; v[q] = -(sig[a] + (sig[a + 1] - sig[a]) * (x - a)); mean += v[q] / 28; }
          let e = 1e-6; for (let q = 0; q < 28; q++) { v[q] -= mean; e += v[q] * v[q]; } e = Math.sqrt(e);
          let a = -2, b = -2, hit = null; for (const c of k < 6 ? T.left : T.right) { let d = 0; for (let q = 0; q < 28; q++) d += v[q] * c.v[q]; d /= e; if (d > a) { b = a; a = d; hit = c; } else if (d > b) b = d; }
          digits.push(hit.d); if (k < 6) par += hit.t; sum += a; mar += a - b; min = Math.min(min, a);
        }
        if (!best || sum > best.sum) best = { sum, mar, min, digits, par };
      }
      if (best.sum / 12 < 0.88 || best.min < 0.7 || best.mar / 12 < 0.06) continue;
      const first = PARITY.indexOf(best.par), d = [first, ...best.digits]; if (first >= 0 && eanCheck(d)) out.push(d.join(''));
    }
  }
  return out;
}

/** decode a canvas/ImageData frame → { code, votes, lines } or null. angles: scan directions in degrees */
export function decodeFrame(img, angles = [0]) {
  const { data, width: w, height: h } = img;
  const gray = new Float32Array(w * h), hist = new Uint32Array(256);
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) { gray[i] = (data[j] * 299 + data[j + 1] * 587 + data[j + 2] * 114) / 1000; hist[gray[i] | 0]++; }
  // dark shop or washed-out picture: stretch to the full range first
  let lo = 0, hi = 255; for (let n = 0; lo < 255 && (n += hist[lo]) < gray.length * 0.01;) lo++; for (let n = 0; hi > 0 && (n += hist[hi]) < gray.length * 0.01;) hi--;
  const gain = hi - lo > 140 ? 1 : 255 / Math.max(40, hi - lo); for (let i = 0; i < gray.length; i++) gray[i] = (gray[i] - (gain === 1 ? 0 : lo)) * gain;
  const votes = new Map(), soft = new Map();
  let lines = 0;
  const N = 41;
  for (const deg of angles) {
    const flat = deg === 0, ca = Math.cos(deg * Math.PI / 180), sa = Math.sin(deg * Math.PI / 180), len = flat ? w : Math.floor(Math.min(w / Math.max(1e-6, Math.abs(ca)), h / Math.max(1e-6, Math.abs(sa)))), across = flat ? h : Math.min(w, h);
    for (let k = 0; k < N; k++) {
      const off = across * (0.08 + (0.84 * k) / (N - 1));
      let sig;
      if (flat) sig = rowSignal(gray, w, Math.round(off), h);
      else { // the same 5-row average along a slanted line
        sig = new Float32Array(len); const o = off - across / 2;
        for (let i = 0; i < len; i++) { const t = i - len / 2; let v = 0; for (let j = -2; j <= 2; j++) { const x = Math.min(w - 1, Math.max(0, w / 2 + t * ca - (o + j) * sa)), y = Math.min(h - 1, Math.max(0, h / 2 + t * sa + (o + j) * ca)), x0 = Math.min(w - 2, x | 0), y0 = Math.min(h - 2, y | 0), fx = x - x0, fy = y - y0, q = y0 * w + x0; v += (gray[q] * (1 - fx) + gray[q + 1] * fx) * (1 - fy) + (gray[q + w] * (1 - fx) + gray[q + w + 1] * fx) * fy; } sig[i] = v / 5; }
      }
      lines++;
      const n = sig.length, sh = sharpen(sig, n), row = new Map(), et = edgesThreshold(sig, n), es = edgesThreshold(sh, n);
      for (const rr of [toRuns(et), toRuns(edgesGradient(sig, n)), toRuns(es), toRuns(edgesGradient(sh, n))]) {
        if (!rr) continue;
        const odd = rr.runs.length % 2 === 1; // runs[0] is the area before the first edge
        const back = [...rr.runs].reverse(), lastBar = odd ? !rr.startDark : rr.startDark;
        for (const code of new Set([...decodeRuns(rr.runs, !rr.startDark), ...decodeRuns(back, lastBar), ...decodeRuns(rr.runs, rr.startDark), ...decodeRuns(back, !lastBar), /* light bars on a dark box */ ...decode128(rr.runs, !rr.startDark), ...decode128(back, lastBar)])) row.set(code, (row.get(code) || 0) + 1);
      }
      if (!row.size) { const rev = Float32Array.from(sig).reverse(), flip = (e) => e.map((x) => ({ x: n - x.x, toDark: !x.toDark })).reverse(); for (const code of new Set([...shapeRead(sig, n, et), ...shapeRead(sig, n, es), ...shapeRead(rev, n, flip(et)), ...shapeRead(rev, n, flip(es))])) soft.set(code, (soft.get(code) || 0) + 1); }
      // one line = one vote for its best reading: four detectors on the same line are not four witnesses
      const best = [...row].sort((a, z) => z[1] - a[1]); if (best.length && (!best[1] || best[1][1] < best[0][1])) votes.set(best[0][0], (votes.get(best[0][0]) || 0) + 1);
    }
  }
  if (!votes.size) { // blurred: accept a shape reading only when many lines agree on it and none on another
    const s = [...soft].sort((a, z) => z[1] - a[1]); return s.length && s[0][1] >= 4 && (!s[1] || s[1][1] * 4 <= s[0][1]) ? { code: s[0][0], votes: s[0][1], lines } : null;
  }
  const ranked = [...votes.entries()].sort((a, b) => b[1] - a[1]);
  const [code, v] = ranked[0];
  // ambiguity guard: a competing valid code with comparable support → refuse rather than guess
  if (ranked[1] && ranked[1][1] >= v * 0.5) return null;
  // short codes carry less proof of their own, so they need more agreeing lines
  return v >= (/^\d{13}$/.test(code) ? 2 : 4) ? { code, votes: v, lines } : null;
}

// ---------- synthetic barcode renderer (for the self-test) ----------
const ENC = (digits) => {
  const d = [...digits].map(Number);
  const first = d[0], par = PARITY[first];
  let bits = '101';
  for (let i = 1; i <= 6; i++) { const p = par[i - 1] === 'L' ? L[d[i]] : G[d[i]]; let c = 0; for (const wd of p) { bits += String(c).repeat(wd); c ^= 1; } }
  bits += '01010';
  for (let i = 7; i <= 12; i++) { let c = 1; for (const wd of L[d[i]]) { bits += String(c).repeat(wd); c ^= 1; } }
  return bits + '101';
};
export function randomEAN13() {
  const d = Array.from({ length: 12 }, (_, i) => (i < 3 ? [6, 2, 5][i] : Math.floor(Math.random() * 10)));
  const s = d.reduce((a, x, i) => a + x * (i % 2 ? 3 : 1), 0);
  return d.join('') + ((10 - (s % 10)) % 10);
}
/** draw a photographed-looking barcode: scale, rotation, blur, uneven light, noise */
export function renderTest(canvas, code, { module = 3, angle = 0, blur = 0.6, noise = 18, light = 0.25 } = {}) {
  const x = canvas.getContext('2d', { willReadFrequently: true });
  const W = canvas.width, H = canvas.height;
  const g = x.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, `rgb(${235 - light * 120},${232 - light * 120},${225 - light * 120})`); g.addColorStop(1, 'rgb(250,248,242)');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  const bits = ENC(code);
  const bw = bits.length * module;
  x.save(); x.translate(W / 2, H / 2); x.rotate((angle * Math.PI) / 180); x.filter = blur ? `blur(${blur}px)` : 'none';
  x.fillStyle = '#fff'; x.fillRect(-bw / 2 - 14 * module, -H * 0.3, bw + 28 * module, H * 0.6);
  x.fillStyle = '#111';
  for (let i = 0; i < bits.length; i++) if (bits[i] === '1') x.fillRect(-bw / 2 + i * module, -H * 0.25, module, H * 0.45);
  x.font = `${Math.max(10, module * 5)}px monospace`; x.textAlign = 'center'; x.fillText(code, 0, H * 0.27);
  x.restore();
  if (noise) { const im = x.getImageData(0, 0, W, H); for (let i = 0; i < im.data.length; i += 4) { const r = (Math.random() - 0.5) * noise * 2; im.data[i] += r; im.data[i + 1] += r; im.data[i + 2] += r; } x.putImageData(im, 0, 0); }
}
/** accuracy self-test: n random codes under random conditions */
export async function selfTest(n = 120) {
  const c = document.createElement('canvas'); c.width = 640; c.height = 360;
  const x = c.getContext('2d', { willReadFrequently: true });
  let ok = 0, wrong = 0, miss = 0, ms = 0;
  for (let i = 0; i < n; i++) {
    const code = randomEAN13();
    renderTest(c, code, { module: 2 + Math.random() * 2.2, angle: (Math.random() - 0.5) * 10, blur: Math.random() * 1.1, noise: 8 + Math.random() * 26, light: Math.random() * 0.5 });
    const t0 = performance.now();
    const r = decodeFrame(x.getImageData(0, 0, c.width, c.height));
    ms += performance.now() - t0;
    if (!r) miss++; else if (r.code === code) ok++; else wrong++;
    if (i % 20 === 19) await new Promise((z) => setTimeout(z, 0));
  }
  return { n, ok, wrong, miss, accuracy: (ok / n) * 100, msPerFrame: ms / n };
}

let C1, C2;
const canvas = () => document.createElement('canvas');
const pixels = (c, src, sx, sy, sw, sh, w, h) => { c.width = w; c.height = h; const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(src, sx, sy, sw, sh, 0, 0, w, h); return x.getImageData(0, 0, w, h); };
/** one camera frame (or photo) → { code, sure } or null. step alternates between close-up sizes so that any code size gets its turn */
export async function readFrame(src, vw, vh, native, step = 0) {
  C1 ||= canvas(); C2 ||= canvas();
  // QR: a large centred square; it may fill the picture or be small, so the crop alternates
  const side = Math.round(Math.min(vw, vh) * (step % 2 ? 0.6 : 0.98)), qs = Math.min(720, side);
  const qr = decodeQR(pixels(C2, src, (vw - side) / 2, (vh - side) / 2, side, side, qs, qs));
  if (qr?.trim()) return { code: qr.trim(), sure: true }; // error correction already proves it
  // bars: the guide band at the camera's native resolution, so small or slightly out-of-focus codes keep their detail
  const sw = Math.round(vw * 0.96), sh = Math.round(vh * 0.6), k = Math.min(1, [1400, 800, 460][step % 3] / sw);
  const w = Math.round(sw * k), h = Math.round(sh * k), im = pixels(C1, src, (vw - sw) / 2, (vh - sh) / 2, sw, sh, w, h);
  if (native) { try { const v = (await native.detect(C1))[0]?.rawValue; if (v) return { code: v, sure: true }; } catch {} }
  const r = decodeFrame(im, [[0], [0, 90], [0, 22, -22], [0, 45, -45], [0, 68, -68]][step % 5]);
  return r ? { code: r.code, sure: false } : null;
}

/** live camera scanning: every frame goes through readFrame; a bar code must be seen on 2 frames, which stops single misreads */
export async function scanFromVideo(video, { onCode, stopSignal }) {
  const native = 'BarcodeDetector' in window ? new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'code_128', 'qr_code'] }) : null;
  const seen = new Map();
  for (let step = 0; !stopSignal.stopped; step++) {
    await new Promise((z) => setTimeout(z, 80));
    if (video.readyState < 2) continue;
    const r = await readFrame(video, video.videoWidth || 1280, video.videoHeight || 720, native, step);
    if (!r || stopSignal.stopped) continue;
    const n = (seen.get(r.code) || 0) + 1; seen.set(r.code, n);
    if (r.sure || n >= 2) return onCode(r.code);
  }
}
