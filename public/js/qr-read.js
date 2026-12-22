// QR code reader in plain JavaScript (versions 1–20): works where the browser has no reader of its own (iPhone Safari, Chrome on Windows).
// adaptive threshold → finder patterns (1:1:3:1:1) → perspective grid → format + mask → Reed–Solomon → text
const ECW = { L: [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28], M: [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26], Q: [13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30], H: [17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28] };
const BLK = { L: [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8], M: [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16], Q: [1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20], H: [1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25] };
const LEVEL = ['M', 'L', 'H', 'Q'];
const MASK = [(r, c) => (r + c) % 2, (r) => r % 2, (r, c) => c % 3, (r, c) => (r + c) % 3, (r, c) => ((r >> 1) + Math.floor(c / 3)) % 2, (r, c) => ((r * c) % 2) + ((r * c) % 3), (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2];

// ---------- arithmetic in GF(256) ----------
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0), inv = (a) => EXP[255 - LOG[a]];
/** corrects the block in place; null when it cannot be repaired */
function rs(block, nsym) {
  const n = block.length, syn = [];
  let clean = true;
  for (let i = 0; i < nsym; i++) { let s = 0; for (const b of block) s = mul(s, EXP[i]) ^ b; syn.push(s); if (s) clean = false; }
  if (clean) return block;
  let C = [1], B = [1], L = 0, m = 1, b = 1; // Berlekamp–Massey (coefficients low → high)
  for (let i = 0; i < nsym; i++) {
    let d = syn[i]; for (let j = 1; j <= L; j++) d ^= mul(C[j] || 0, syn[i - j]);
    if (!d) { m++; continue; }
    const T = [...C], k = mul(d, inv(b));
    for (let j = 0; j < B.length; j++) C[j + m] = (C[j + m] || 0) ^ mul(k, B[j]);
    if (2 * L <= i) { L = i + 1 - L; B = T; b = d; m = 1; } else m++;
  }
  for (let i = 0; i < C.length; i++) C[i] ||= 0;
  if (L * 2 > nsym) return null;
  const omega = []; for (let i = 0; i < nsym; i++) { let s = 0; for (let j = 0; j <= Math.min(i, L); j++) s ^= mul(C[j] || 0, syn[i - j]); omega.push(s); }
  let found = 0;
  for (let pos = 0; pos < n; pos++) { // Chien search + Forney
    const xi = (255 - (n - 1 - pos) % 255) % 255; // X^-1 = α^-(n-1-pos)
    let v = 0; for (let j = 0; j <= L; j++) v ^= mul(C[j] || 0, EXP[(xi * j) % 255]);
    if (v) continue;
    let num = 0, den = 0;
    for (let j = 0; j < nsym; j++) num ^= mul(omega[j], EXP[(xi * j) % 255]);
    for (let j = 1; j <= L; j += 2) den ^= mul(C[j] || 0, EXP[(xi * (j - 1)) % 255]);
    if (!den) return null;
    block[pos] ^= mul(mul(num, inv(den)), EXP[(n - 1 - pos) % 255]); found++;
  }
  if (found !== L) return null;
  for (let i = 0; i < nsym; i++) { let s = 0; for (const x of block) s = mul(s, EXP[i]) ^ x; if (s) return null; }
  return block;
}

// ---------- matrix → text ----------
const alignAt = (v) => { if (v < 2) return []; const size = v * 4 + 17, k = Math.floor(v / 7) + 2, step = Math.ceil((size - 13) / (k * 2 - 2)) * 2, r = [6]; for (let p = size - 7, i = 0; i < k - 1; i++, p -= step) r.splice(1, 0, p); return r; };
const FORMATS = Array.from({ length: 32 }, (_, d) => { let r = d; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >> 9) * 0x537); return ((d << 10) | r) ^ 0x5412; });
const bitsIn = (x) => { let n = 0; while (x) { x &= x - 1; n++; } return n; };
export function decodeMatrix(get, size) {
  const v = (size - 17) / 4;
  if (v < 1 || v > 20 || v % 1) return null;
  let f1 = 0, f2 = 0;
  const A = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  for (let i = 0; i < 15; i++) { f1 = (f1 << 1) | get(A[i][0], A[i][1]); f2 = (f2 << 1) | (i < 7 ? get(size - 1 - i, 8) : get(8, size - 15 + i)); }
  let best = 99, fmt = 0; FORMATS.forEach((f, d) => { const e = Math.min(bitsIn(f ^ f1), bitsIn(f ^ f2)); if (e < best) { best = e; fmt = d; } });
  if (best > 3) return null;
  const level = LEVEL[fmt >> 3], mask = MASK[fmt & 7], al = alignAt(v);
  const reserved = (r, c) => (r < 9 && c < 9) || (r < 9 && c >= size - 8) || (r >= size - 8 && c < 9) || r === 6 || c === 6 || (v >= 7 && ((r < 6 && c >= size - 11) || (c < 6 && r >= size - 11)))
    || al.some((y) => al.some((x) => Math.abs(r - y) < 3 && Math.abs(c - x) < 3 && !((y === 6 && x === 6) || (y === 6 && x === size - 7) || (y === size - 7 && x === 6))));
  const words = []; let w = 0, n = 0, up = true;
  for (let c = size - 1; c > 0; c -= 2) { if (c === 6) c--; for (let i = 0; i < size; i++) { const r = up ? size - 1 - i : i; for (const x of [c, c - 1]) if (!reserved(r, x)) { w = (w << 1) | (get(r, x) ^ (mask(r, x) === 0 ? 1 : 0)); if (++n === 8) { words.push(w); w = 0; n = 0; } } } up = !up; }
  const nb = BLK[level][v - 1], ec = ECW[level][v - 1], total = words.length, short = Math.floor(total / nb), long = total % nb, blocks = Array.from({ length: nb }, () => []);
  let p = 0; const ds = short - ec;
  for (let i = 0; i <= ds; i++) for (let b = 0; b < nb; b++) if (i < ds || b >= nb - long) blocks[b].push(words[p++]);
  for (let i = 0; i < ec; i++) for (let b = 0; b < nb; b++) blocks[b].push(words[p++]);
  const data = []; for (const b of blocks) { const ok = rs(b, ec); if (!ok) return null; data.push(...ok.slice(0, ok.length - ec)); }
  let at = 0; const left = () => data.length * 8 - at, take = (k) => { let x = 0; for (let i = 0; i < k; i++, at++) x = (x << 1) | ((data[at >> 3] >> (7 - (at & 7))) & 1); return x; };
  const big = v > 9 ? 1 : 0, AN = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:', bytes = [], push = (s) => { for (const c of s) bytes.push(c.charCodeAt(0)); };
  while (left() >= 4) {
    const mode = take(4); if (!mode) break;
    if (mode === 1) { let k = take(10 + big * 2); if (k * 3.3 > left() + 8) return null; while (k > 0) { const d = Math.min(3, k); push(String(take([0, 4, 7, 10][d])).padStart(d, '0')); k -= d; } }
    else if (mode === 2) { let k = take(9 + big * 2); if (k * 5.5 > left() + 8) return null; for (; k > 1; k -= 2) { const x = take(11); push((AN[Math.floor(x / 45)] || '?') + (AN[x % 45] || '?')); } if (k) push(AN[take(6)] || '?'); }
    else if (mode === 4) { const k = take(big ? 16 : 8); if (k * 8 > left()) return null; for (let i = 0; i < k; i++) bytes.push(take(8)); }
    else if (mode === 7) { const a = take(8); if (a & 128) take(a & 64 ? 16 : 8); }
    else if (mode === 5 || mode === 9) { if (mode === 9) take(8); } else return null;
  }
  const u = new Uint8Array(bytes); try { return new TextDecoder('utf-8', { fatal: true }).decode(u); } catch { return new TextDecoder('windows-1252').decode(u); }
}

// ---------- picture → matrix ----------
function binarize(gray, w, h, win) {
  const I = new Float64Array((w + 1) * (h + 1)), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) { let s = 0; for (let x = 0; x < w; x++) { s += gray[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + s; } }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.max(0, x - win), x1 = Math.min(w, x + win + 1), y0 = Math.max(0, y - win), y1 = Math.min(h, y + win + 1);
    const mean = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
    out[y * w + x] = gray[y * w + x] < mean * 0.93 - 2 ? 1 : 0;
  }
  return out;
}
const ratio = (r) => { const t = r[0] + r[1] + r[2] + r[3] + r[4], m = t / 7; return t >= 7 && Math.abs(r[0] - m) < m * 0.7 && Math.abs(r[1] - m) < m * 0.7 && Math.abs(r[2] - 3 * m) < m * 1.6 && Math.abs(r[3] - m) < m * 0.7 && Math.abs(r[4] - m) < m * 0.7 ? m : 0; };
function finders(b, w, h) {
  const px = (x, y) => (x >= 0 && y >= 0 && x < w && y < h ? b[y * w + x] : 0), found = [];
  // run lengths through (x, y) in one direction → [centre offset, module size]
  const cross = (x, y, dx, dy) => { const r = [0, 0, 0, 0, 0]; let a = 0, c = 0; const lim = Math.max(w, h); while (px(x + dx * (a + 1), y + dy * (a + 1))) a++; while (px(x - dx * (c + 1), y - dy * (c + 1))) c++; r[2] = a + c + 1; let i = a + 1, j = c + 1;
    while (!px(x + dx * i, y + dy * i) && r[3] < lim) { r[3]++; i++; } while (px(x + dx * i, y + dy * i)) { r[4]++; i++; } while (!px(x - dx * j, y - dy * j) && r[1] < lim) { r[1]++; j++; } while (px(x - dx * j, y - dy * j)) { r[0]++; j++; } const m = ratio(r); return m ? [(a - c) / 2, m] : null; };
  for (let y = 1; y < h; y += 2) {
    const o = y * w; let start = 0, runs = [];
    for (let x = 1; x <= w; x++) if (x === w || b[o + x] !== b[o + x - 1]) {
      runs.push([start, x - start, b[o + x - 1]]); start = x;
      const k = runs.length; if (k < 5 || !runs[k - 1][2]) continue;
      if (!ratio([runs[k - 5][1], runs[k - 4][1], runs[k - 3][1], runs[k - 2][1], runs[k - 1][1]])) continue;
      let cx = runs[k - 3][0] + (runs[k - 3][1] - 1) / 2, cy = y;
      const V = cross(Math.round(cx), y, 0, 1); if (!V) continue; cy += V[0];
      const H = cross(Math.round(cx), Math.round(cy), 1, 0); if (!H) continue; cx = Math.round(cx) + H[0];
      if (Math.max(V[1], H[1]) > Math.min(V[1], H[1]) * 1.8) continue;
      const m = (V[1] + H[1]) / 2, same = found.find((f) => Math.hypot(f.x - cx, f.y - cy) < m * 3);
      if (same) { const n = same.n; same.x = (same.x * n + cx) / (n + 1); same.y = (same.y * n + cy) / (n + 1); same.m = (same.m * n + m) / (n + 1); same.n++; } else found.push({ x: cx, y: cy, m, n: 1 });
    }
  }
  return found.sort((a, z) => z.n - a.n).slice(0, 9);
}
/** projective map unit coordinates → picture from 4 point pairs */
function homography(from, to) {
  const M = []; for (let i = 0; i < 4; i++) { const [x, y] = from[i], [u, v] = to[i]; M.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]); }
  for (let i = 0; i < 8; i++) { let p = i; for (let r = i; r < 8; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r; if (Math.abs(M[p][i]) < 1e-9) return null; [M[i], M[p]] = [M[p], M[i]]; for (let r = 0; r < 8; r++) if (r !== i) { const f = M[r][i] / M[i][i]; for (let c = i; c < 9; c++) M[r][c] -= f * M[i][c]; } }
  const a = M.map((r, i) => r[8] / r[i]);
  return (x, y) => { const d = a[6] * x + a[7] * y + 1; return [(a[0] * x + a[1] * y + a[2]) / d, (a[3] * x + a[4] * y + a[5]) / d]; };
}
/** crumpled paper, bottles, strong tilt: move the corners and bulge the sheet until the fixed squares of every QR fit best */
function bend(px, size, corners, unit) {
  const v = (size - 17) / 4, pts = [], add = (r, c, d) => pts.push([c + 0.5, r + 0.5, d]);
  for (const [R, C] of [[0, 0], [0, size - 7], [size - 7, 0]]) for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) { const y = R + r, x = C + c; if (x < 0 || y < 0 || x >= size || y >= size) continue; const k = Math.max(Math.abs(r - 3), Math.abs(c - 3)); add(y, x, k === 2 || k > 3 ? 0 : 1); }
  for (let i = 8; i < size - 8; i++) { add(6, i, i % 2 ? 0 : 1); add(i, 6, i % 2 ? 0 : 1); add(6, i, i % 2 ? 0 : 1); add(i, 6, i % 2 ? 0 : 1); }
  const al = alignAt(v); for (const y of al) for (const x of al) if (!((y === 6 && x === 6) || (y === 6 && x === size - 7) || (y === size - 7 && x === 6))) for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) { const d = Math.max(Math.abs(r), Math.abs(c)) !== 1 ? 1 : 0; add(y + r, x + c, d); add(y + r, x + c, d); }
  const far = size - 3.5, make = (a) => { const H = homography([[3.5, 3.5], [far, 3.5], [3.5, far], [far, far]], corners.map(([x, y], i) => [x + a[i * 2] * unit, y + a[i * 2 + 1] * unit])); if (!H) return null; return (x, y) => { const s = x / size, t = y / size, S = 4 * s * (1 - s) * unit, Q = 4 * t * (1 - t) * unit, p = H(x, y); return [p[0] + a[8] * S + a[9] * Q, p[1] + a[10] * S + a[11] * Q]; }; };
  const score = (a) => { const T = make(a); if (!T) return 0; let n = 0; for (const [x, y, d] of pts) { const p = T(x, y); if (px(p[0], p[1]) === d) n++; } return n; };
  let a = new Array(12).fill(0), best = score(a);
  // the far corner is the unknown one: look around widely first
  for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) { const c = [...a]; c[6] = i * 0.7; c[7] = j * 0.7; const n = score(c); if (n > best) { best = n; a = c; } }
  for (const st of [1.2, 0.6, 0.3, 0.15]) for (let round = 0, moved = true; moved && round < 6; round++) { moved = false; for (let k = 0; k < 12; k++) for (const d of [st, -st]) { const c = [...a]; c[k] += d; const n = score(c); if (n > best) { best = n; a = c; moved = true; } } }
  return best > pts.length * 0.8 ? make(a) : null;
}
function readTriple(b, w, h, tl, tr, bl) {
  const m = (tl.m + tr.m + bl.m) / 3, d1 = Math.hypot(tr.x - tl.x, tr.y - tl.y), d2 = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  // the measured module is along the picture axes: a turned code looks bigger, so correct by the angle
  const ang = Math.atan2(tr.y - tl.y, tr.x - tl.x), fix = Math.max(Math.abs(Math.cos(ang)), Math.abs(Math.sin(ang)));
  const guess = Math.round(((d1 + d2) / 2 / (m * fix) + 7 - 17) / 4), px = (x, y) => { x = Math.round(x); y = Math.round(y); return x >= 0 && y >= 0 && x < w && y < h ? b[y * w + x] : 0; };
  for (const v of [guess, guess - 1, guess + 1, guess - 2, guess + 2]) {
    if (v < 1 || v > 20) continue;
    const size = v * 4 + 17, far = size - 3.5, corner = [tr.x + bl.x - tl.x, tr.y + bl.y - tl.y], tries = [];
    const base = homography([[3.5, 3.5], [far, 3.5], [3.5, far], [far, far]], [[tl.x, tl.y], [tr.x, tr.y], [bl.x, bl.y], corner]); if (!base) continue;
    if (v > 1) { // look for the small alignment square near its expected place: it fixes perspective
      const c = size - 6.5, [ex, ey] = base(c, c), unit = (d1 + d2) / 2 / (size - 7), R = unit * Math.max(4, size / 7), ux = [(tr.x - tl.x) / (size - 7), (tr.y - tl.y) / (size - 7)], uy = [(bl.x - tl.x) / (size - 7), (bl.y - tl.y) / (size - 7)], st = Math.max(1, unit / 3), cand = [];
      for (let y = -R; y <= R; y += st) for (let x = -R; x <= R; x += st) {
        if (!px(ex + x, ey + y)) continue; let s = 0;
        for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) { const want = Math.max(Math.abs(i), Math.abs(j)) !== 1 ? 1 : 0; if (px(ex + x + ux[0] * j + uy[0] * i, ey + y + ux[1] * j + uy[1] * i) === want) s++; }
        if (s >= 22) cand.push([s - Math.hypot(x, y) / R, ex + x, ey + y]);
      }
      cand.sort((a, z) => z[0] - a[0]);
      if (cand.length) { const top = cand.filter((q) => Math.hypot(q[1] - cand[0][1], q[2] - cand[0][2]) < unit && q[0] > cand[0][0] - 1.5), ax = top.reduce((a, q) => a + q[1], 0) / top.length, ay = top.reduce((a, q) => a + q[2], 0) / top.length; tries.push(homography([[3.5, 3.5], [far, 3.5], [3.5, far], [c, c]], [[tl.x, tl.y], [tr.x, tr.y], [bl.x, bl.y], [ax, ay]])); }
    }
    tries.push(base);
    // small codes have no alignment square: when the camera is tilted, try where the missing corner may really be
    if (v < 4) { const unit = (d1 + d2) / 2 / (size - 7), at = []; for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) if (i || j) at.push([i * 0.8, j * 0.8]); at.sort((p, q) => Math.hypot(...p) - Math.hypot(...q)); for (const [i, j] of at) tries.push(homography([[3.5, 3.5], [far, 3.5], [3.5, far], [far, far]], [[tl.x, tl.y], [tr.x, tr.y], [bl.x, bl.y], [corner[0] + i * unit, corner[1] + j * unit]])); }
    const bent = bend(px, size, [[tl.x, tl.y], [tr.x, tr.y], [bl.x, bl.y], corner], (d1 + d2) / 2 / (size - 7)); if (bent) tries.push(bent);
    for (const T of tries) if (T) {
      const g = new Uint8Array(size * size); for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) { const [x, y] = T(c + 0.5, r + 0.5); g[r * size + c] = px(x, y); }
      let t = 0; for (let i = 8; i < size - 8; i++) { if (g[6 * size + i] === (i % 2 ? 0 : 1)) t++; if (g[i * size + 6] === (i % 2 ? 0 : 1)) t++; } if (t < (size - 16) * 2 * 0.75) continue; // the dotted timing lines must fit
      const s = decodeMatrix((r, c) => g[r * size + c], size); if (s) return s;
    }
  }
  return null;
}
/** ImageData → text or null */
export function decodeQR(img) {
  const { data, width: w, height: h } = img, gray = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) gray[i] = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29) >> 8;
  const M = Math.max(w, h);
  for (const [win, flip] of [[M / 16], [M / 6], [M / 40], [M / 10, 1]]) { // the last: light code on a dark surface
    const b = binarize(flip ? gray.map((x) => 255 - x) : gray, w, h, Math.max(6, Math.round(win))), f = finders(b, w, h), sets = [];
    for (let i = 0; i < f.length; i++) for (let j = 0; j < f.length; j++) for (let k = j + 1; k < f.length; k++) if (i !== j && i !== k) {
      const A = f[i], P = f[j], Q = f[k], a = [P.x - A.x, P.y - A.y], c = [Q.x - A.x, Q.y - A.y], la = Math.hypot(...a), lc = Math.hypot(...c), ms = [A.m, P.m, Q.m];
      if (Math.max(...ms) > Math.min(...ms) * 1.7 || Math.max(la, lc) > Math.min(la, lc) * 1.6 || Math.min(la, lc) < A.m * 9) continue;
      const cos = Math.abs((a[0] * c[0] + a[1] * c[1]) / la / lc); if (cos > 0.4) continue;
      const right = a[0] * c[1] - a[1] * c[0] > 0; sets.push([cos + Math.abs(la - lc) / Math.max(la, lc) + (Math.max(...ms) / Math.min(...ms) - 1) * 0.5, A, right ? P : Q, right ? Q : P]);
    }
    sets.sort((x, y) => x[0] - y[0]);
    for (const [, tl, tr, bl] of sets.slice(0, 6)) { const s = readTriple(b, w, h, tl, tr, bl); if (s) return s; }
  }
  return null;
}
