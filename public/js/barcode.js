// Camera barcode reader (EAN-13 / UPC-A / EAN-8) — pure computer vision, no browser API needed (works on iPhone Safari too).
// Pipeline per frame: grayscale → many scan lines → adaptive threshold → run-length encoding → guard detection →
// digit matching by normalised bar widths (nearest pattern) → parity & checksum validation → multi-line vote.
const L = ['3211', '2221', '2122', '1411', '1132', '1231', '1114', '1312', '1213', '3112'].map((s) => [...s].map(Number));
const G = L.map((p) => [...p].reverse());
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

function matchDigit(runs, tables) {
  const sum = runs.reduce((a, b) => a + b, 0);
  const norm = runs.map((r) => (r * 7) / sum);
  let best = null;
  for (const [type, table] of tables) table.forEach((p, d) => {
    const err = p.reduce((a, v, i) => a + Math.abs(v - norm[i]), 0);
    if (!best || err < best.err) best = { d, type, err };
  });
  return best && best.err < 1.6 ? best : null;
}
// weight 3 for the data digit next to the check digit, then alternating 1/3 leftwards
const eanCheck = (digits) => { const s = digits.slice(0, -1).reduce((a, d, i) => a + d * ((digits.length - 1 - i) % 2 ? 3 : 1), 0); return (10 - (s % 10)) % 10 === digits[digits.length - 1]; };

/** decode one run-length row (array of widths, first run is a bar) */
function decodeRuns(runs, startBar) {
  // runs alternate colours; index parity tells colour: bar at even index when startBar === true
  const isBar = (i) => (i % 2 === 0) === startBar;
  const out = [];
  for (let i = 0; i + 2 < runs.length; i++) {
    if (!isBar(i)) continue;
    const m = (runs[i] + runs[i + 1] + runs[i + 2]) / 3;
    if (Math.max(runs[i], runs[i + 1], runs[i + 2]) > m * 1.8 || Math.min(runs[i], runs[i + 1], runs[i + 2]) < m * 0.45) continue;
    // quiet zone before the start guard
    if (i > 0 && runs[i - 1] < m * 4) continue;
    for (const kind of ['ean13', 'ean8']) {
      const n = kind === 'ean13' ? 6 : 4;
      const total = 3 + n * 4 + 5 + n * 4 + 3;
      if (i + total > runs.length) continue;
      let p = i + 3, digits = [], par = '', ok = true;
      for (let k = 0; k < n && ok; k++) { const r = matchDigit(runs.slice(p, p + 4), [['L', L], ['G', G]]); if (!r) ok = false; else { digits.push(r.d); par += r.type; } p += 4; }
      if (!ok) continue;
      const mid = runs.slice(p, p + 5); const mm = mid.reduce((a, b) => a + b, 0) / 5;
      if (mid.some((x) => x > mm * 1.9 || x < mm * 0.4)) continue;
      p += 5;
      for (let k = 0; k < n && ok; k++) { const r = matchDigit(runs.slice(p, p + 4), [['R', L]]); if (!r) ok = false; else digits.push(r.d); p += 4; }
      if (!ok) continue;
      if (kind === 'ean13') {
        const first = PARITY.indexOf(par);
        if (first < 0) continue;
        digits.unshift(first);
      } else if (par !== 'LLLL') continue;
      if (eanCheck(digits)) out.push(digits.join(''));
    }
  }
  return out;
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
/** detector A: sub-pixel crossings of a local mid-level threshold (best for sharp / small codes) */
function edgesThreshold(sig, w) {
  const win = Math.max(10, Math.round(w / 48));
  const edges = [];
  let prev = null;
  for (let x = 0; x < w; x++) {
    let lo = 255, hi = 0;
    for (let k = Math.max(0, x - win); k <= Math.min(w - 1, x + win); k++) { const v = sig[k]; if (v < lo) lo = v; if (v > hi) hi = v; }
    if (hi - lo < 18) { prev = null; continue; }
    const dd = sig[x] - (lo + hi) / 2, dark = dd < 0;
    if (prev && prev.dark !== dark) edges.push({ x: x - 1 + prev.d / (prev.d - dd), toDark: dark });
    prev = { d: dd, dark };
  }
  return edges;
}
/** detector B: peaks of the intensity gradient (best for out-of-focus codes) */
function edgesGradient(sig, w) {
  const d = new Float32Array(w);
  for (let x = 1; x < w - 1; x++) d[x] = (sig[x + 1] - sig[x - 1]) / 2;
  const win = Math.max(12, Math.round(w / 40));
  const raw = [];
  for (let x = 2; x < w - 2; x++) {
    const a = Math.abs(d[x]);
    if (a < 3) continue;
    let ref = 0; for (let k = Math.max(0, x - win); k <= Math.min(w - 1, x + win); k++) { const v = Math.abs(d[k]); if (v > ref) ref = v; }
    if (a < ref * 0.12 || a < Math.abs(d[x - 1]) || a <= Math.abs(d[x + 1])) continue;
    const y0 = Math.abs(d[x - 1]), y2 = Math.abs(d[x + 1]), den = y0 - 2 * a + y2;
    raw.push({ x: x + (den ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / den)) : 0), toDark: d[x] < 0, s: a });
  }
  const edges = [];
  for (const e of raw) { const last = edges[edges.length - 1]; if (last && last.toDark === e.toDark) { if (e.s > last.s) edges[edges.length - 1] = e; } else edges.push(e); }
  return edges;
}

/** decode a canvas/ImageData frame → { code, votes, lines } or null */
export function decodeFrame(img) {
  const { data, width: w, height: h } = img;
  const gray = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) gray[i] = (data[j] * 299 + data[j + 1] * 587 + data[j + 2] * 114) / 1000;
  const votes = new Map();
  let lines = 0;
  const N = 41;
  for (let k = 0; k < N; k++) {
    const y = Math.round(h * (0.2 + (0.6 * k) / (N - 1)));
    lines++;
    const sig = rowSignal(gray, w, y, h);
    const sh = sharpen(sig, w);
    for (const rr of [toRuns(edgesThreshold(sig, w)), toRuns(edgesGradient(sig, w)), toRuns(edgesThreshold(sh, w)), toRuns(edgesGradient(sh, w))]) {
      if (!rr) continue;
      for (const reverse of [false, true]) {
        const runs = reverse ? [...rr.runs].reverse() : rr.runs;
        // colour phase is tried both ways; guard + parity + checksum reject wrong phases
        const found = new Set([...decodeRuns(runs, true), ...decodeRuns(runs, false)]);
        for (const code of found) votes.set(code, (votes.get(code) || 0) + 1);
      }
    }
  }
  if (!votes.size) return null;
  const ranked = [...votes.entries()].sort((a, b) => b[1] - a[1]);
  const [code, v] = ranked[0];
  // ambiguity guard: a competing valid code with comparable support → refuse rather than guess
  if (ranked[1] && ranked[1][1] >= v * 0.5) return null;
  return v >= 2 ? { code, votes: v, lines } : null;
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

/** live camera scanning modal helper: uses the native detector when present, our decoder otherwise (or both) */
export async function scanFromVideo(video, { onCode, stopSignal }) {
  const c = document.createElement('canvas');
  const native = 'BarcodeDetector' in window ? new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'code_128', 'qr_code'] }) : null;
  const confirm = new Map();
  while (!stopSignal.stopped) {
    await new Promise((z) => setTimeout(z, 120));
    if (video.readyState < 2) continue;
    // read the guide box (centre band) at the camera's native resolution — no downscaling, so small or slightly
    // out-of-focus barcodes keep their detail
    const vw = video.videoWidth || 1280, vh = video.videoHeight || 720;
    const sx = Math.round(vw * 0.06), sy = Math.round(vh * 0.28), sw = Math.round(vw * 0.88), sh = Math.round(vh * 0.44);
    const scale = Math.min(1, 1400 / sw);
    const w = Math.round(sw * scale), h = Math.round(sh * scale);
    c.width = w; c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(video, sx, sy, sw, sh, 0, 0, w, h);
    let code = null;
    if (native) { try { const r = await native.detect(c); code = r[0]?.rawValue || null; } catch {} }
    if (!code) { const r = decodeFrame(x.getImageData(0, 0, w, h)); code = r?.code || null; }
    if (code) {
      // require the same code on 2 frames → protects against a single misread
      const n = (confirm.get(code) || 0) + 1; confirm.set(code, n);
      if (n >= 2 || native) { onCode(code); return; }
    }
  }
}
