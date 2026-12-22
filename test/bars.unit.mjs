// Bar reader: what we print must be read back, turned and unevenly lit. No server needed.
import { barsSvg, decodeFrame } from '../public/js/barcode.js';
import { internalCode } from '../server/lib/util.js';
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else fail++; console.log(c ? '  ✓' : '  ✗', m); };
let seed = 11; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const bits = (code) => { const s = barsSvg(code), n = Number(/viewBox="0 0 (\d+)/.exec(s)[1]), b = new Uint8Array(n); for (const m of s.matchAll(/x="(\d+)" y="0" width="(\d+)"/g)) b.fill(1, +m[1], +m[1] + +m[2]); return b; };
function photo(code, { mod = 2.6, ang = 0, noise = 10, dark = 1, ink = 0, w = 640, h = 420 } = {}) {
  const b = bits(code), W = b.length * mod, d = new Uint8ClampedArray(w * h * 4), ca = Math.cos(ang), sa = Math.sin(ang);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (const o of [-0.33, 0, 0.33]) { const X = x + o - w / 2, Y = y - h / 2, u = (X * ca + Y * sa + W / 2) / mod, v = -X * sa + Y * ca, i = Math.floor(u); s += Math.abs(v) > 90 || u < 0 || u >= b.length ? 225 : b[i] || (ink && (b[Math.floor(u - ink)] || b[Math.floor(u + ink)])) ? 30 : 225; } const g = (s / 3) * dark * (1 - 0.3 * x / w) + (rnd() - 0.5) * noise * 2 * dark, o = (y * w + x) * 4; d[o] = d[o + 1] = d[o + 2] = g; d[o + 3] = 255; }
  return { data: d, width: w, height: h };
}
const run = (name, codes, opt, angles) => { let good = 0, wrong = 0; for (const c of codes) { const r = decodeFrame(photo(c, opt()), angles); if (r?.code === c) good++; else if (r) wrong++; } ok(good >= codes.length * 0.95 && !wrong, `${name}: ${good}/${codes.length} read, ${wrong} misread`); };
const own = Array.from({ length: 25 }, (_, i) => internalCode(1 + i * 37)), parts = Array.from({ length: 25 }, (_, i) => ['HF' + (800 + i), 'S0' + (1000 + i * 7), 'CNK81' + i + 'G2C', '1009' + String(1000 + i), '0986-AF-' + i][i % 5]);
run('our own product codes', own, () => ({ ang: (rnd() - 0.5) * 0.2 }));
run('part-number codes (Code 128)', parts, () => ({ ang: (rnd() - 0.5) * 0.2 }));
run('dark shop', own, () => ({ dark: 0.22, noise: 12 }));
run('thick printing', own, () => ({ ink: 0.3, mod: 3 }));
run('held sideways', own, () => ({ ang: Math.PI / 2, mod: 2.4 }), [0, 90]);
run('held at 45°', own.slice(0, 10), () => ({ ang: Math.PI / 4 }), [0, 45, -45]);
{ let g = 0; for (let i = 0; i < 12; i++) { const d = new Uint8ClampedArray(640 * 300 * 4); const st = 2 + i; for (let y = 0; y < 300; y++) { for (let x = 0; x < 640; x++) { const v = i % 2 ? rnd() * 255 : (Math.sin(x / st + Math.sin(x / 31) * 3) > 0 ? 220 : 40) + rnd() * 20, o = (y * 640 + x) * 4; d[o] = d[o + 1] = d[o + 2] = v; d[o + 3] = 255; } } if (decodeFrame({ data: d, width: 640, height: 300 })) g++; } ok(!g, 'stripes and noise give no code'); }
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
