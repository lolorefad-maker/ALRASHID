// Unit tests (no server, no browser): multi-frame plate fusion, motion → direction, the trained OCR model file,
// and the robust statistics the AI agents use. Run: node test/vision.unit.mjs
import fs from 'node:fs';
import { PlateTracker, setModel, mlpForward, features, MODEL, GW, GH, CLASSES } from '../public/js/cv.js';
import { median, mad, robustZ, trimOutliers, decayMean, ewm, quantile } from '../server/lib/stats.js';

globalThis.atob ||= (s) => Buffer.from(s, 'base64').toString('binary');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  ✗', m); } };

// ---------- tracker: a car approaching (plate grows) read over several frames, some frames wrong ----------
const frame = (t, w, raw, conf = 0.9, sharp = 800) => ({ located: true, box: { x0: 400 - w / 2, x1: 400 + w / 2, y0: 300, y1: 300 + w / 4.3, w, h: w / 4.3 }, raw, plate: /^\d{1,2}-\d{4,5}$/.test(raw) ? raw : null, confidence: conf, minChar: conf, charConf: raw.replace('-', '').split('').map(() => conf), sharp });
{
  const tr = new PlateTracker({ maxGapMs: 300 });
  const reads = ['42-87794', '42-87794', '42-87194', '2-87794', '42-87794', '42-87794', '42-81794', '42-87794'];
  reads.forEach((r, i) => tr.push(frame(i * 66, 90 + i * 14, r, r === '42-87794' ? 0.92 : 0.6, r === '42-87794' ? 900 : 300), i * 66));
  const [f] = tr.flush(10000, true);
  ok(f.plate === '42-87794', `fusion picks the majority plate (got ${f.plate})`);
  ok(f.motion === 'approaching' && f.view === 'front', `growing plate = approaching / front (got ${f.motion})`);
  ok(f.frames === 8 && f.agree === 5, `frames ${f.frames}, agreeing ${f.agree}`);
}
// ---------- receding car (rear plate shrinks) ----------
{
  const tr = new PlateTracker();
  for (let i = 0; i < 10; i++) tr.push(frame(i * 66, 220 / Math.pow(1.07, i), '15-30442'), i * 66);
  const [f] = tr.flush(1e6, true);
  ok(f.motion === 'receding' && f.view === 'rear', `shrinking plate = receding / rear (got ${f.motion})`);
  ok(f.plate === '15-30442', 'rear plate fused');
}
// ---------- a parked car does not get a direction ----------
{
  const tr = new PlateTracker();
  for (let i = 0; i < 8; i++) tr.push(frame(i * 66, 150 + (i % 2), '20-11111'), i * 66);
  const [f] = tr.flush(1e6, true);
  ok(f.motion === 'static', `static plate (got ${f.motion})`);
}
// ---------- a short plate (1-digit code + 4 digits) needs more evidence than one frame ----------
{
  const tr = new PlateTracker();
  tr.push(frame(0, 160, '7-1234', 0.95), 0); tr.push(frame(66, 170, '7-1234', 0.95), 66);
  const [f] = tr.flush(1e6, true);
  ok(f.plate === null, 'short plate seen in only 2 frames → not accepted (verify instead)');
  const tr2 = new PlateTracker();
  for (let i = 0; i < 4; i++) tr2.push(frame(i * 66, 160 + i * 10, '7-1234', 0.95), i * 66);
  ok(tr2.flush(1e6, true)[0].plate === '7-1234', 'short plate confirmed by 4 frames');
}
// ---------- garbage never becomes a plate ----------
{
  const tr = new PlateTracker();
  for (let i = 0; i < 5; i++) tr.push(frame(i * 66, 160, ['1-2', '338', '-', '12-', '9'][i], 0.4), i * 66);
  ok(tr.flush(1e6, true)[0].plate === null, 'no valid read → unread (counted, reviewed)');
}
// ---------- two cars at once are tracked separately ----------
{
  const tr = new PlateTracker();
  for (let i = 0; i < 6; i++) {
    tr.push(frame(i * 66, 120 + i * 10, '11-22222'), i * 66);
    const r = frame(i * 66, 120 + i * 10, '33-44444'); r.box.x0 += 500; r.box.x1 += 500;
    tr.push(r, i * 66 + 1);
  }
  const done = tr.flush(1e6, true).map((x) => x.plate).sort();
  ok(done.length === 2 && done[0] === '11-22222' && done[1] === '33-44444', `two simultaneous cars → two tracks (${done.join(', ')})`);
}

// ---------- trained OCR model file ----------
{
  const json = JSON.parse(fs.readFileSync(new URL('../public/models/plate-ocr.json', import.meta.url), 'utf8'));
  setModel(json);
  ok(MODEL.net.nIn === GW * GH + 1 && MODEL.net.nOut === CLASSES.length, `model shape ${MODEL.net.nIn}→${MODEL.net.nH}→${MODEL.net.nOut}`);
  const p = mlpForward(MODEL.net, features(new Uint8Array(GW * GH), 0.6));
  ok(Math.abs(p.reduce((a, b) => a + b, 0) - 1) < 1e-4 && p.every((x) => x >= 0), 'softmax output is a probability distribution');
  const m = json.meta;
  ok(m && m.samples.train > 10000 && m.accuracy.cleanDigits >= 97 && m.accuracy.validation >= 85, `model card: ${m.samples.train} samples, clean ${m.accuracy.cleanDigits}%, hard ${m.accuracy.validation}%`);
  ok(m.heldOutFont && !m.fonts.includes(m.heldOutFont), `held-out font (${m.heldOutFont}) not used in training`);
  ok(/synthetic/.test(m.data), 'model card states the data is synthetic');
}

// ---------- robust statistics ----------
ok(median([5, 1, 3]) === 3 && median([1, 2, 3, 4]) === 2.5, 'median');
ok(Math.abs(mad([1, 2, 3, 4, 100]) - 1.4826) < 1e-9, 'MAD ignores the outlier');
ok(robustZ(100, [10, 11, 9, 10, 12, 10]) > 10 && Math.abs(robustZ(10, [10, 11, 9, 10, 12, 10])) < 1, 'robust z-score');
ok(trimOutliers([20, 22, 21, 19, 2]).length === 4, 'holiday-like day removed from the forecast sample');
ok(trimOutliers([20, 2]).length === 2, 'too few days → nothing removed');
ok(decayMean([10, 0], 0.5) > 6, 'recent values weigh more');
ok(Math.abs(ewm([5, 5, 5, 5]).mean - 5) < 1e-9 && ewm([0, 0, 0, 10, 10, 10, 10, 10], 2).mean > 7, 'exponential smoothing follows a level change');
ok(quantile([1, 2, 3, 4, 5], 0.9) === 4.6, 'quantile');

console.log(`\n${pass} checks passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
