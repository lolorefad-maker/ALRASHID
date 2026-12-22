// QR reader against codes made by another library (qrcode-generator), then photographed-looking ones. No server needed.
import { createRequire } from 'node:module';
import { decodeQR, decodeMatrix } from '../public/js/qr-read.js';
const qrcode = createRequire(import.meta.url)('qrcode-generator');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else fail++; console.log(c ? '  ✓' : '  ✗', m); };
let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const make = (t, v = 0, l = 'M') => { const q = qrcode(v, l); q.addData(t); q.make(); return q; };
let bad = []; for (let v = 1; v <= 20; v++) for (const l of 'LMQH') { const t = 'S' + v + l + 'x'.repeat(Math.floor(v / 2)), q = make(t, v, l), n = q.getModuleCount(); if (decodeMatrix((r, c) => (q.isDark(r, c) ? 1 : 0), n) !== t) bad.push(v + l); }
ok(!bad.length, 'every version 1–20 and correction level ' + bad.join());
{ const t = '2900000000350', q = make(t, 2, 'M'), n = q.getModuleCount(); ok(decodeMatrix((r, c) => ((q.isDark(r, c) ? 1 : 0) ^ (r >= 12 && r < 15 && c >= 12 && c < 15 ? 1 : 0)), n) === t, 'a scratched code is repaired'); }
/** turned, tilted, blurred, unevenly lit, noisy */
function photo(q, { size = 420, w = 640, h = 480, ang = 0, tilt = 0, noise = 12, light = 0.3, blur = 1 }) {
  const n = q.getModuleCount() + 8, d = new Uint8ClampedArray(w * h * 4), g = new Float32Array(w * h), ca = Math.cos(ang), sa = Math.sin(ang);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (const [ox, oy] of [[-.3, -.3], [.3, -.3], [-.3, .3], [.3, .3]]) { const X = x + ox - w / 2, Y = y + oy - h / 2, k = 1 + tilt * Y / h, u = (X * ca + Y * sa) / (size * k) + .5, v = (-X * sa + Y * ca) / (size * k) + .5, c = Math.floor(u * n) - 4, r = Math.floor(v * n) - 4; s += u < 0 || v < 0 || u >= 1 || v >= 1 ? 150 : c >= 0 && r >= 0 && c < n - 8 && r < n - 8 && q.isDark(r, c) ? 25 : 235; } g[y * w + x] = s / 4 * (1 - light * x / w); }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, k = 0; for (let i = -blur; i <= blur; i++) for (let j = -blur; j <= blur; j++) if (y + i >= 0 && y + i < h && x + j >= 0 && x + j < w) { s += g[(y + i) * w + x + j]; k++; } const v = s / k + (rnd() - .5) * noise * 2, o = (y * w + x) * 4; d[o] = d[o + 1] = d[o + 2] = v; d[o + 3] = 255; }
  return { data: d, width: w, height: h };
}
let good = 0, wrong = 0, N = 120, ms = 0; const texts = () => ['29' + String(Math.floor(rnd() * 1e10)).padStart(10, '0') + '3', 'S0' + Math.floor(rnd() * 99999), 'https://example.com/p/' + Math.floor(rnd() * 1e9), '205/55R16 HF805 إطار'];
for (let i = 0; i < N; i++) { const t = texts()[i % 4], q = make(i % 4 === 3 ? unescape(encodeURIComponent(t)) : t), im = photo(q, { size: 170 + rnd() * 250, ang: (rnd() - .5) * 6.2, tilt: (rnd() - .5) * .35, noise: 6 + rnd() * 22, light: rnd() * .5, blur: rnd() < .6 ? 1 : 0 }), a = performance.now(), r = decodeQR(im); ms += performance.now() - a; if (r === t) good++; else if (r) wrong++; }
ok(good >= N * 0.9 && !wrong, `photographed codes at any angle: ${good}/${N} read, ${wrong} misread, ${(ms / N).toFixed(0)} ms each`);
let ghosts = 0; for (let i = 0; i < 10; i++) { const d = new Uint8ClampedArray(640 * 480 * 4); for (let j = 0; j < d.length; j++) d[j] = rnd() * 255; if (decodeQR({ data: d, width: 640, height: 480 })) ghosts++; } ok(!ghosts, 'nothing is read out of noise');
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
